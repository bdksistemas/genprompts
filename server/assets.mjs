import { randomUUID } from "node:crypto";
import { createHttpError } from "./http-error.mjs";

const idPattern = /^[A-Za-z0-9_-]{1,100}$/;

export function safeFileName(name) {
  const base = String(name || "archivo").split(/[\\/]/).pop();
  return base.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "archivo";
}

// Node rechaza cabeceras con caracteres > U+00FF: `filename` va en ASCII y el nombre real en `filename*` (RFC 5987).
export function contentDisposition(name, attachment = false) {
  const ascii = String(name).replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "");
  return `${attachment ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// Referencia subida por el operador. Se guarda bajo la marca (y proyecto si lo hay); nunca se comparte entre marcas.
export async function uploadAsset(pool, storage, { brandId, projectId, name, stream, maxBytes, kinds = ["image"] }) {
  if (!idPattern.test(String(brandId ?? ""))) {
    throw createHttpError(400, 'Valor "brandId" invalido.');
  }
  const [brands] = await pool.query("SELECT id FROM brands WHERE id = ?", [brandId]);
  if (!brands.length) {
    throw createHttpError(404, "La marca no existe.");
  }
  if (projectId) {
    const [projects] = await pool.query("SELECT id FROM projects WHERE id = ? AND brand_id = ?", [projectId, brandId]);
    if (!projects.length) {
      throw createHttpError(404, "El proyecto no existe en esa marca.");
    }
  }

  const stored = await storage.storeStream(stream, { area: "uploads", maxBytes, kinds });
  const id = randomUUID();
  await pool.query(
    `INSERT INTO assets (id, brand_id, project_id, kind, media_kind, is_simulated, storage_key, sha256, mime, width, height, duration_ms, bytes, original_name, created_at)
     VALUES (?, ?, ?, 'upload', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
    [id, brandId, projectId || null, stored.mediaKind, stored.storageKey, stored.sha256, stored.mime, stored.width, stored.height, stored.durationMs, stored.bytes, safeFileName(name)]
  );
  return { id, ...describe({ ...stored, media_kind: stored.mediaKind, duration_ms: stored.durationMs, original_name: safeFileName(name), kind: "upload", is_simulated: 0 }) };
}

function describe(row) {
  return {
    sha256: row.sha256,
    mime: row.mime,
    width: row.width,
    height: row.height,
    mediaKind: row.media_kind,
    durationMs: row.duration_ms ?? null,
    bytes: Number(row.bytes),
    name: row.original_name,
    kind: row.kind,
    simulated: Boolean(row.is_simulated)
  };
}

export async function getAsset(pool, id) {
  if (!idPattern.test(String(id ?? ""))) {
    throw createHttpError(400, 'Valor "id" invalido.');
  }
  const [rows] = await pool.query("SELECT * FROM assets WHERE id = ?", [id]);
  if (!rows.length) {
    throw createHttpError(404, "El archivo no existe.");
  }
  return { id, brandId: rows[0].brand_id, projectId: rows[0].project_id, storageKey: rows[0].storage_key, ...describe(rows[0]) };
}

const mediaKinds = ["image", "video", "audio"];

// Biblioteca de medios de una marca (referencias subidas y archivos generados). Sin storageKey. Paginada hacia atrás.
// Con projectId: los de ese proyecto y los de la marca sin proyecto. ponytail: cursor created_at|id; sin índice propio hasta que haya miles.
export async function listAssets(pool, { brandId, projectId, mediaKind, limit = 60, before } = {}) {
  if (!idPattern.test(String(brandId ?? ""))) {
    throw createHttpError(400, 'Valor "brandId" invalido.');
  }
  if (mediaKind && !mediaKinds.includes(mediaKind)) {
    throw createHttpError(400, 'Valor "mediaKind" invalido.');
  }
  const size = Math.min(Math.max(Number(limit) || 60, 1), 100);
  const args = [brandId];
  let where = "brand_id = ? AND archived_at IS NULL";
  if (projectId) {
    where += " AND (project_id = ? OR project_id IS NULL)";
    args.push(projectId);
  }
  if (mediaKind) {
    where += " AND media_kind = ?";
    args.push(mediaKind);
  }
  if (before) {
    const [at, id = ""] = String(before).split("|");
    where += " AND (created_at < ? OR (created_at = ? AND id < ?))";
    args.push(new Date(at), new Date(at), id);
  }
  const [rows] = await pool.query(`SELECT * FROM assets WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ?`, [...args, size + 1]);
  const page = rows.slice(0, size);
  const last = page[page.length - 1];
  return {
    assets: page.map((row) => ({ id: row.id, brandId: row.brand_id, projectId: row.project_id, createdAt: row.created_at.toISOString(), ...describe(row) })),
    nextBefore: rows.length > size ? `${last.created_at.toISOString()}|${last.id}` : null
  };
}
