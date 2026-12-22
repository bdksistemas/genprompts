import { randomUUID } from "node:crypto";
import { catalogVersion, getModel } from "./catalog.mjs";
import { latestFx } from "./costs.mjs";
import { creditsOf, creditsText, lastObservedCost } from "./credits.mjs";
import { createHttpError } from "./http-error.mjs";
import { formatMoney, fromDb, mul, parseMoney, toDb } from "./money.mjs";
import { activeRate, canonical, resolveReferences, sha256 } from "./quotes.mjs";
import { billableSeconds, checkVideoRefs, normalizeVideoParams, roles } from "./video-rules.mjs";

const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
const maxRefs = 64;
const parse = (value, fallback = null) => (typeof value === "string" ? JSON.parse(value) : (value ?? fallback));

// Hash canónico de lo que se enviaría: prompt, modelo, parámetros y referencias con su rol. No depende del nombre de la escena
// ni de scenes.revision: sirve para saber si una toma quedó "basada en otra versión".
export function contentHashOf({ promptSha256, modelId, params, refs }) {
  const ordered = [...refs].map((ref) => ({ role: ref.role, sha256: ref.sha256 }))
    .sort((a, b) => a.role.localeCompare(b.role) || a.sha256.localeCompare(b.sha256));
  return sha256(canonical({ promptSha256, modelId, params, refs: ordered }));
}

export async function ownerOfScene(db, scene) {
  const [rows] = await db.query(
    "SELECT p.brand_id, v.project_id FROM videos v JOIN projects p ON p.id = v.project_id WHERE v.id = ?",
    [scene.video_id]
  );
  if (!rows[0]) {
    throw createHttpError(404, "El video de la escena no existe.");
  }
  return rows[0];
}

// Valida lo que la escena enviaría hoy. Lanza 4xx con el motivo; no escribe nada.
async function prepareScene(db, scene) {
  const prompt = String(scene.prompt ?? "").trim();
  if (!prompt) {
    throw createHttpError(422, "Escribe el prompt de la escena antes de cotizar.");
  }
  const production = parse(scene.settings, {})?.production;
  const model = getModel(production?.modelId);
  if (!model || model.kind !== "video" || !model.adapter || model.status === "disabled") {
    throw createHttpError(422, "Elige un modelo de video para la escena (Producción).");
  }
  const wanted = Array.isArray(production.refs) ? production.refs : [];
  for (const ref of wanted) {
    if (!ref || !idPattern.test(String(ref.assetId)) || !roles.includes(ref.role)) {
      throw createHttpError(422, "Una referencia de la escena no es válida.");
    }
  }
  const owner = await ownerOfScene(db, scene);
  const resolved = await resolveReferences(db, owner, wanted.map((ref) => ref.assetId), maxRefs);
  const byId = new Map(resolved.map((ref) => [ref.assetId, ref]));
  const refs = wanted.map((ref) => ({ ...byId.get(ref.assetId), role: ref.role }));

  const params = normalizeVideoParams(model, production.params);
  const { warnings } = checkVideoRefs(model, params, refs);
  const promptSha256 = sha256(prompt);
  return {
    prompt, promptSha256, model, params, refs, warnings, owner,
    billable: billableSeconds(model, params, refs),
    contentHash: contentHashOf({ promptSha256, modelId: model.id, params, refs })
  };
}

// Hash de lo que se enviaría hoy; null si la escena no tiene una producción válida (la toma se considera desactualizada).
export async function sceneContentHash(db, sceneRow) {
  try {
    return (await prepareScene(db, sceneRow)).contentHash;
  } catch (error) {
    if (error.statusCode) {
      return null;
    }
    throw error;
  }
}

export async function createVideoQuote(pool, input, { mode, now = new Date(), ttlSeconds = 900 }) {
  const { sceneId, sceneRevision } = input ?? {};
  if (!idPattern.test(String(sceneId ?? ""))) {
    throw createHttpError(400, 'Valor "sceneId" invalido.');
  }
  const [scenes] = await pool.query("SELECT * FROM scenes WHERE id = ?", [sceneId]);
  const scene = scenes[0];
  if (!scene) {
    throw createHttpError(404, "La escena no existe.");
  }
  if (Number(sceneRevision) !== scene.revision) {
    throw createHttpError(409, "La escena cambió. Recarga la página y vuelve a cotizar.", "revision_changed");
  }
  if (mode === "live" && /\[\[sim:/i.test(String(scene.prompt ?? ""))) {
    throw createHttpError(422, "Las directivas [[sim:...]] solo existen en modo simulado.");
  }

  const { prompt, promptSha256, model, params, refs, warnings: ruleWarnings, owner, billable, contentHash } = await prepareScene(pool, scene);
  if (mode === "live" && !model.livePermitted) {
    throw createHttpError(422, "Este modelo no tiene transporte real verificado.");
  }

  const rate = await activeRate(pool, mode, model.id);
  // Tarifa por resolución; con audio o con video de referencia APIMart publica otra ("720p+audio", "720p-input").
  const table = rate?.rule?.perSecond ?? {};
  const perSecond = (billable.inputSeconds && table[`${params.resolution}-input`]) || (params.audio && table[`${params.resolution}+audio`]) || table[params.resolution];
  const unit = perSecond == null ? null : parseMoney(String(perSecond));
  const currency = rate?.currency ?? "USD";
  const total = unit === null ? null : unit * BigInt(billable.reservedSeconds);
  const costStatus = unit === null ? "unknown" : rate.source === "manual" ? "manual" : "known";

  // Sin tarifa no hay reserva ni tope: APIMart cobra lo que cobre y el cargo real se registra al terminar.
  const reserve = total;
  const credits = creditsOf(total);
  const lastObserved = unit === null
    ? await lastObservedCost(pool, {
      mode, modelId: model.id,
      sameSpecs: (past) => past.resolution === params.resolution && past.billable?.reservedSeconds === billable.reservedSeconds
    })
    : null;
  const fx = (total === null && !lastObserved) || currency === "MXN" ? null : await latestFx(pool, currency, "MXN");
  const totalMxn = fx && total !== null ? mul(total, fromDb(String(fx.rate))) : null;
  if (lastObserved && fx) lastObserved.mxn = formatMoney(mul(parseMoney(lastObserved.usd), fromDb(String(fx.rate))));

  const warnings = [];
  if (mode === "sim") warnings.push("Simulación: el costo es ficticio y no se cobra nada.");
  if (costStatus === "unknown") warnings.push("Costo desconocido: no hay tarifa para esta resolución. APIMart lo cobra al generar y el cargo real se registra al terminar.");
  if (costStatus === "manual") warnings.push(`Tarifa manual (evidencia: ${rate.evidence_note ?? "sin nota"}).`);
  if (!model.remoteIdVerified) warnings.push(`El ID remoto "${model.remoteId}" no está verificado con la cuenta.`);
  if (params.duration === model.video.durations.auto) warnings.push("Duración automática: se reservan 30 s (el proveedor cobra lo que realmente dure).");
  if (refs.length && mode === "sim") warnings.push("Las referencias no salen de este equipo en modo simulado.");
  warnings.push(...ruleWarnings);

  const line = (label, quantity) => ({
    label, quantity,
    unit: unit === null ? null : formatMoney(unit, 4),
    subtotal: unit === null ? null : formatMoney(unit * BigInt(quantity)),
    currency
  });
  const lines = [line(`Video con ${model.label} · ${params.resolution} (segundos de salida)`, billable.outputSeconds)];
  if (billable.inputSeconds) lines.push(line("Video de referencia (segundos de entrada)", billable.inputSeconds));

  const inputHash = sha256(canonical({
    mode, brandId: owner.brand_id, projectId: owner.project_id, sceneId, modelId: model.id, remoteId: model.remoteId,
    catalogVersion, params, promptSha256, refs: refs.map((ref) => ({ role: ref.role, sha256: ref.sha256 })),
    rate: rate ? { id: rate.id, rule: rate.rule } : null
  }));

  const storedRefs = refs.map(({ assetId, role, sha256: refSha, name, width, height, mediaKind, durationMs }) => ({ assetId, role, sha256: refSha, name, width, height, mediaKind, durationMs }));
  const id = randomUUID();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  await pool.query(
    `INSERT INTO quotes (id, mode, kind, brand_id, project_id, image_id, image_revision, scene_id, scene_revision, model_id, remote_model_id,
        catalog_version, params, prompt_text, prompt_sha256, refs, input_hash, content_hash, rate_id, rate_snapshot, line_items,
        cost_status, total, reserve_amount, currency, cost_cap, fx_rate, fx_source, fx_as_of, total_mxn, warnings, status, expires_at, created_at)
     VALUES (?, ?, 'video', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    [
      id, mode, owner.brand_id, owner.project_id, sceneId, scene.revision, model.id, model.remoteId,
      catalogVersion, JSON.stringify({ ...params, billable }), prompt, promptSha256, JSON.stringify(storedRefs), inputHash, contentHash,
      rate?.id ?? null, rate ? JSON.stringify({ id: rate.id, source: rate.source, rule: rate.rule }) : null,
      JSON.stringify(lines), costStatus, total === null ? null : toDb(total), reserve === null ? null : toDb(reserve),
      currency, null, fx ? String(fx.rate) : null, fx?.source ?? null,
      fx?.as_of ?? null, totalMxn === null ? null : toDb(totalMxn), JSON.stringify(warnings), expiresAt, now
    ]
  );

  return {
    id,
    mode,
    kind: "video",
    simulated: mode === "sim",
    expiresAt: expiresAt.toISOString(),
    sceneId,
    modelId: model.id,
    remoteModelId: model.remoteId,
    catalogVersion,
    params,
    production: { modelId: model.id, params, refs: refs.map(({ assetId, role }) => ({ assetId, role })) },
    billable,
    costStatus,
    currency,
    total: total === null ? null : formatMoney(total),
    totalMxn: totalMxn === null ? null : formatMoney(totalMxn),
    credits: creditsText(credits),
    lastObserved,
    reserveAmount: reserve === null ? null : formatMoney(reserve),
    lines,
    warnings,
    willSend: { prompt, promptSha256, model: model.remoteId, references: storedRefs }
  };
}
