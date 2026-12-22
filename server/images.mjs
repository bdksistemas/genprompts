import { chargesByJob } from "./credits.mjs";
import { createHttpError } from "./http-error.mjs";

const idPattern = /^[A-Za-z0-9_-]{1,100}$/;

function parseJson(value, fallback = null) {
  if (value == null) {
    return fallback;
  }
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

const iso = (date) => (date ? new Date(date).toISOString() : null);

// Galería: imágenes de una marca (o de un proyecto) con sus variantes. Paginada hacia atrás por `position`.
export async function listImages(pool, { brandId, projectId, limit = 24, before } = {}) {
  if (!idPattern.test(String(brandId ?? ""))) {
    throw createHttpError(400, 'Valor "brandId" invalido.');
  }
  const size = Math.min(Math.max(Number(limit) || 24, 1), 50);
  const args = [brandId];
  let where = "brand_id = ?";
  if (projectId) {
    where += " AND project_id = ?";
    args.push(projectId);
  }
  if (before) {
    where += " AND position < ?";
    args.push(Number(before));
  }
  const [rows] = await pool.query(`SELECT * FROM images WHERE ${where} ORDER BY position DESC LIMIT ?`, [...args, size + 1]);
  const page = rows.slice(0, size);

  const variantsByImage = new Map();
  if (page.length) {
    const [variants] = await pool.query(
      `SELECT v.*, a.width, a.height, a.mime, a.bytes, a.sha256
         FROM image_variants v JOIN assets a ON a.id = v.asset_id
        WHERE v.image_id IN (?) ORDER BY v.created_at DESC, v.id`,
      [page.map((row) => row.id)]
    );
    const charges = await chargesByJob(pool, [...new Set(variants.map((row) => row.job_id).filter(Boolean))]);
    for (const row of variants) {
      const list = variantsByImage.get(row.image_id) ?? [];
      list.push({
        id: row.id,
        assetId: row.asset_id,
        jobId: row.job_id,
        cost: charges.get(row.job_id)?.perUnit ?? null,
        simulated: Boolean(row.is_simulated),
        favorite: Boolean(row.favorite),
        approvedAt: iso(row.approved_at),
        cropSpec: parseJson(row.crop_spec),
        origin: parseJson(row.origin, {}),
        width: row.width,
        height: row.height,
        mime: row.mime,
        bytes: Number(row.bytes),
        createdAt: iso(row.created_at),
        revision: row.revision
      });
      variantsByImage.set(row.image_id, list);
    }
  }

  return {
    images: page.map((row) => ({
      id: row.id,
      brandId: row.brand_id,
      projectId: row.project_id,
      name: row.name,
      prompt: row.prompt,
      params: parseJson(row.params, {}),
      revision: row.revision,
      updatedAt: iso(row.updated_at),
      variants: variantsByImage.get(row.id) ?? []
    })),
    nextBefore: rows.length > size ? page[page.length - 1].position : null
  };
}

// Favorito, aprobación y recorte de una variante. Una variante SIMULADA no puede aprobarse.
export async function saveVariant(pool, id, body) {
  if (!idPattern.test(id)) {
    throw createHttpError(400, 'Valor "id" invalido.');
  }
  const expected = Number(body?.revision);
  if (!Number.isInteger(expected) || expected < 1) {
    throw createHttpError(400, 'Valor "revision" invalido.');
  }
  const [rows] = await pool.query("SELECT * FROM image_variants WHERE id = ?", [id]);
  if (!rows.length) {
    throw createHttpError(404, "La variante no existe.");
  }
  const variant = rows[0];
  const sets = [];
  const args = [];

  if (body.favorite !== undefined) {
    sets.push("favorite = ?");
    args.push(body.favorite ? 1 : 0);
  }
  if (body.approved !== undefined) {
    if (body.approved && variant.is_simulated) {
      throw createHttpError(422, "Una variante simulada no se puede aprobar.");
    }
    sets.push(body.approved ? "approved_at = UTC_TIMESTAMP(3)" : "approved_at = NULL");
  }
  if (body.cropSpec !== undefined) {
    const spec = body.cropSpec;
    if (spec !== null && (typeof spec !== "object" || Array.isArray(spec) || JSON.stringify(spec).length > 2000)) {
      throw createHttpError(422, 'El campo "cropSpec" es invalido.');
    }
    sets.push("crop_spec = ?");
    args.push(spec === null ? null : JSON.stringify(spec));
  }
  if (!sets.length) {
    throw createHttpError(400, "No hay cambios que guardar.");
  }

  const [result] = await pool.query(
    `UPDATE image_variants SET ${sets.join(", ")}, revision = revision + 1, updated_at = UTC_TIMESTAMP(3)
      WHERE id = ? AND revision = ?`,
    [...args, id, expected]
  );
  if (!result.affectedRows) {
    throw createHttpError(409, "La variante cambió en otra pestaña. Recarga la página.");
  }
  return { id, revision: expected + 1 };
}

export async function listPresets(pool, brandId) {
  const [rows] = await pool.query(
    "SELECT * FROM size_presets WHERE brand_id IS NULL OR brand_id = ? ORDER BY position, id",
    [brandId ?? null]
  );
  return rows.map((row) => ({
    id: row.id,
    brandId: row.brand_id,
    name: row.name,
    width: row.width,
    height: row.height,
    guide: parseJson(row.guide),
    revision: row.revision
  }));
}

export async function savePreset(pool, id, body) {
  const expected = Number(body?.revision);
  const width = Number(body?.width);
  const height = Number(body?.height);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!Number.isInteger(expected) || expected < 1) {
    throw createHttpError(400, 'Valor "revision" invalido.');
  }
  if (!name || name.length > 100) {
    throw createHttpError(422, "El nombre es obligatorio (máximo 100 caracteres).");
  }
  for (const side of [width, height]) {
    if (!Number.isInteger(side) || side < 16 || side > 8192) {
      throw createHttpError(422, "Ancho y alto deben ser enteros entre 16 y 8192.");
    }
  }
  const [result] = await pool.query(
    `UPDATE size_presets SET name = ?, width = ?, height = ?, revision = revision + 1, updated_at = UTC_TIMESTAMP(3)
      WHERE id = ? AND revision = ?`,
    [name, width, height, id, expected]
  );
  if (!result.affectedRows) {
    throw createHttpError(409, "El preset cambió o no existe. Recarga la página.");
  }
  return { id, revision: expected + 1 };
}
