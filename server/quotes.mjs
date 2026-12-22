import { createHash, randomUUID } from "node:crypto";
import { catalogVersion, getModel, nearestAspect, normalizeParams } from "./catalog.mjs";
import { latestFx } from "./costs.mjs";
import { creditsOf, creditsText, lastObservedCost } from "./credits.mjs";
import { createHttpError } from "./http-error.mjs";
import { liveConfig } from "./live-guard.mjs";
import { formatMoney, fromDb, mul, parseMoney, toDb } from "./money.mjs";

const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
const nativeLongSide = { "1k": 1024, "2k": 2048, "4k": 3840 };

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

// JSON canónico (llaves ordenadas) para que el mismo contenido dé siempre el mismo hash.
export function canonical(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const parse = (value, fallback = null) => (typeof value === "string" ? JSON.parse(value) : (value ?? fallback));

export async function activeRate(db, mode, modelId) {
  const [rows] = await db.query("SELECT * FROM rates WHERE active_key = ?", [`${mode}:${modelId}`]);
  return rows[0] ? { ...rows[0], rule: parse(rows[0].rule, {}) } : null;
}

// Precio unitario (micro-unidades) según la regla; null = desconocido (NUNCA 0).
function unitPrice(rate, params) {
  if (!rate) {
    return null;
  }
  const amount = rate.rule.matrix?.[`${params.resolution}|${params.quality}`] ?? rate.rule.perImage;
  return amount == null ? null : parseMoney(String(amount));
}

// Referencias elegidas: misma marca y, si el archivo es de un proyecto, el mismo proyecto del dueño (imagen o escena).
// owner = cualquier objeto con brand_id y project_id.
export async function resolveReferences(db, owner, assetIds, max = 16) {
  if (!Array.isArray(assetIds) || assetIds.length > max) {
    throw createHttpError(422, `Las referencias deben ser una lista de hasta ${max} archivos.`);
  }
  const refs = [];
  for (const assetId of [...new Set(assetIds)]) {
    if (!idPattern.test(String(assetId))) {
      throw createHttpError(400, "Referencia invalida.");
    }
    const [rows] = await db.query("SELECT * FROM assets WHERE id = ?", [assetId]);
    const asset = rows[0];
    if (!asset || asset.archived_at) {
      throw createHttpError(404, "Una referencia no existe o está archivada.");
    }
    if (asset.brand_id !== owner.brand_id || (asset.project_id && asset.project_id !== owner.project_id)) {
      throw createHttpError(422, "Una referencia pertenece a otra marca o proyecto y no se puede usar aquí.");
    }
    refs.push({
      assetId, sha256: asset.sha256, name: asset.original_name, width: asset.width, height: asset.height,
      mediaKind: asset.media_kind, durationMs: asset.duration_ms ?? null
    });
  }
  return refs;
}

export async function createQuote(pool, input, { mode, now = new Date(), ttlSeconds = 900, unverifiedOk = liveConfig(process.env).unverifiedOk }) {
  const { imageId, imageRevision, modelId, presetId, referenceAssetIds = [] } = input ?? {};
  if (!idPattern.test(String(imageId ?? ""))) {
    throw createHttpError(400, 'Valor "imageId" invalido.');
  }
  const [images] = await pool.query("SELECT * FROM images WHERE id = ?", [imageId]);
  const image = images[0];
  if (!image) {
    throw createHttpError(404, "La imagen no existe.");
  }
  if (Number(imageRevision) !== image.revision) {
    throw createHttpError(409, "La imagen cambió. Recarga la página y vuelve a cotizar.", "revision_changed");
  }

  const model = getModel(modelId);
  if (!model || model.status === "disabled") {
    throw createHttpError(422, "Modelo desconocido o deshabilitado.");
  }
  if (mode === "live") {
    // Compuertas del modo real: antes de reservar dinero.
    if (!model.livePermitted) {
      throw createHttpError(422, "Este modelo no tiene transporte real verificado.");
    }
    if (!model.remoteIdVerified && !unverifiedOk.includes(model.remoteId)) {
      throw createHttpError(422, `El ID remoto "${model.remoteId}" no está verificado con la cuenta; no se cotiza en modo real.`);
    }
  }
  const prompt = String(image.prompt ?? "").trim();
  if (!prompt) {
    throw createHttpError(422, "Escribe el prompt antes de cotizar.");
  }
  if (mode === "live" && /\[\[sim:/i.test(prompt)) {
    throw createHttpError(422, "Las directivas [[sim:...]] solo existen en modo simulado.");
  }

  const refs = await resolveReferences(pool, image, referenceAssetIds);
  if (refs.some((ref) => ref.mediaKind !== "image")) {
    throw createHttpError(422, "Las referencias de una imagen deben ser imágenes.");
  }
  if (mode === "live" && refs.length) {
    const [simulated] = await pool.query("SELECT id FROM assets WHERE id IN (?) AND is_simulated = 1", [refs.map((ref) => ref.assetId)]);
    if (simulated.length) {
      throw createHttpError(422, "Una referencia es una imagen SIMULADA: no se puede enviar al proveedor real.");
    }
  }

  let preset = null;
  const rawParams = { ...(input.params ?? {}) };
  if (presetId) {
    const [rows] = await pool.query("SELECT * FROM size_presets WHERE id = ? AND (brand_id IS NULL OR brand_id = ?)", [presetId, image.brand_id]);
    if (!rows[0]) {
      throw createHttpError(404, "El preset de tamaño no existe.");
    }
    preset = { id: rows[0].id, name: rows[0].name, width: rows[0].width, height: rows[0].height };
    rawParams.size ??= nearestAspect(preset.width, preset.height, model.params?.size?.filter((s) => s !== "auto") ?? []);
  }
  const params = normalizeParams(model, rawParams, refs.length);

  const rate = await activeRate(pool, mode, model.id);
  const unit = unitPrice(rate, params);
  const currency = rate?.currency ?? "USD";
  const total = unit === null ? null : unit * BigInt(params.n);
  const costStatus = unit === null ? "unknown" : rate.source === "manual" ? "manual" : "known";

  // Sin tarifa no hay reserva ni tope: APIMart cobra lo que cobre y el cargo real se registra al terminar.
  const reserve = total;
  const credits = creditsOf(total);
  const lastObserved = unit === null
    ? await lastObservedCost(pool, {
      mode, modelId: model.id,
      sameSpecs: (past, pastRefs) => past.resolution === params.resolution && past.quality === params.quality && (pastRefs.length > 0) === (refs.length > 0)
    })
    : null;

  const fx = (total === null && !lastObserved) || currency === "MXN" ? null : await latestFx(pool, currency, "MXN");
  const totalMxn = fx && total !== null ? mul(total, fromDb(String(fx.rate))) : null;
  if (lastObserved && fx) lastObserved.mxn = formatMoney(mul(parseMoney(lastObserved.usd), fromDb(String(fx.rate))));

  const warnings = [];
  if (mode === "sim") warnings.push("Simulación: el costo es ficticio y no se cobra nada.");
  if (costStatus === "unknown") warnings.push("Costo desconocido: no hay tarifa. APIMart lo cobra al generar y el cargo real se registra al terminar.");
  if (costStatus === "manual") warnings.push(`Tarifa manual (evidencia: ${rate.evidence_note ?? "sin nota"}).`);
  if (!model.remoteIdVerified) warnings.push(`El ID remoto "${model.remoteId}" no está verificado con la cuenta.`);
  if (preset && Math.max(preset.width, preset.height) > nativeLongSide[params.resolution]) {
    warnings.push(`El tamaño de entrega ${preset.width}×${preset.height} supera la resolución nativa (~${nativeLongSide[params.resolution]} px): se ampliaría.`);
  }
  if (refs.length && mode === "sim") warnings.push("Las referencias no salen de este equipo en modo simulado.");

  const lines = [{
    label: `Imágenes con ${model.label}`,
    quantity: params.n,
    unit: unit === null ? null : formatMoney(unit, 4),
    subtotal: total === null ? null : formatMoney(total),
    currency
  }];

  const promptSha = sha256(prompt);
  const inputHash = sha256(canonical({
    mode, brandId: image.brand_id, projectId: image.project_id, imageId, imageRevision: image.revision,
    modelId: model.id, remoteId: model.remoteId, catalogVersion, params, preset, promptSha, refs,
    rate: rate ? { id: rate.id, rule: rate.rule } : null
  }));

  const id = randomUUID();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  await pool.query(
    `INSERT INTO quotes (id, mode, brand_id, project_id, image_id, image_revision, model_id, remote_model_id, catalog_version,
        params, prompt_text, prompt_sha256, refs, input_hash, rate_id, rate_snapshot, line_items, cost_status, total,
        reserve_amount, currency, cost_cap, fx_rate, fx_source, fx_as_of, total_mxn, warnings, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    [
      id, mode, image.brand_id, image.project_id, imageId, image.revision, model.id, model.remoteId, catalogVersion,
      JSON.stringify({ ...params, preset }), prompt, promptSha, JSON.stringify(refs), inputHash,
      rate?.id ?? null, rate ? JSON.stringify({ id: rate.id, source: rate.source, rule: rate.rule }) : null,
      JSON.stringify(lines), costStatus, total === null ? null : toDb(total), reserve === null ? null : toDb(reserve),
      currency, null, fx ? String(fx.rate) : null, fx?.source ?? null,
      fx?.as_of ?? null, totalMxn === null ? null : toDb(totalMxn), JSON.stringify(warnings), expiresAt, now
    ]
  );

  return {
    id,
    mode,
    simulated: mode === "sim",
    expiresAt: expiresAt.toISOString(),
    modelId: model.id,
    remoteModelId: model.remoteId,
    catalogVersion,
    params,
    preset,
    costStatus,
    currency,
    total: total === null ? null : formatMoney(total),
    totalMxn: totalMxn === null ? null : formatMoney(totalMxn),
    credits: creditsText(credits),
    lastObserved,
    reserveAmount: reserve === null ? null : formatMoney(reserve),
    lines,
    warnings,
    willSend: {
      prompt,
      promptSha256: promptSha,
      model: model.remoteId,
      references: refs
    }
  };
}
