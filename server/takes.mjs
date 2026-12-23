import { chargesByJob } from "./credits.mjs";
import { createHttpError } from "./http-error.mjs";
import { sceneContentHash } from "./video-quotes.mjs";

const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
const parse = (value, fallback = null) => (typeof value === "string" ? JSON.parse(value) : (value ?? fallback));
const iso = (date) => (date ? new Date(date).toISOString() : null);

function toTake(row, currentHash, charge = null) {
  return {
    id: row.id,
    assetId: row.asset_id,
    jobId: row.job_id,
    cost: charge?.perUnit ?? null,
    modelId: row.model_id,
    params: parse(row.params, {}),
    createdAt: iso(row.created_at),
    simulated: Boolean(row.is_simulated),
    approvedAt: iso(row.approved_at),
    // «Basada en otra versión»: lo que se enviaría hoy no es lo que produjo esta toma (null = sin producción válida).
    stale: currentHash === null || row.content_hash !== currentHash,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    bytes: Number(row.bytes),
    origin: parse(row.origin, {}),
    revision: row.revision
  };
}

const select = `SELECT t.*, a.width, a.height, a.duration_ms, a.bytes FROM takes t JOIN assets a ON a.id = t.asset_id`;

// Todas las tomas se conservan, la más reciente primero.
export async function listTakes(pool, sceneId) {
  if (!idPattern.test(String(sceneId ?? ""))) {
    throw createHttpError(400, 'Valor "sceneId" invalido.');
  }
  const [scenes] = await pool.query("SELECT * FROM scenes WHERE id = ?", [sceneId]);
  if (!scenes[0]) {
    throw createHttpError(404, "La escena no existe.");
  }
  const [rows] = await pool.query(`${select} WHERE t.scene_id = ? ORDER BY t.created_at DESC, t.id DESC`, [sceneId]);
  const hash = rows.length ? await sceneContentHash(pool, scenes[0]) : null;
  const charges = await chargesByJob(pool, [...new Set(rows.map((row) => row.job_id).filter(Boolean))]);
  return { takes: rows.map((row) => toTake(row, hash, charges.get(row.job_id))) };
}

// A lo más una toma aprobada por escena. Se serializa bloqueando las tomas de la escena.
export async function setApproval(pool, takeId, approved) {
  if (!idPattern.test(String(takeId ?? ""))) {
    throw createHttpError(404, "La toma no existe.");
  }
  if (typeof approved !== "boolean") {
    throw createHttpError(422, 'El campo "approved" debe ser verdadero o falso.');
  }
  const connection = await pool.getConnection();
  let sceneId;
  try {
    await connection.beginTransaction();
    const [found] = await connection.query("SELECT scene_id FROM takes WHERE id = ?", [takeId]);
    if (!found[0]) {
      throw createHttpError(404, "La toma no existe.");
    }
    sceneId = found[0].scene_id;
    await connection.query("SELECT id FROM takes WHERE scene_id = ? FOR UPDATE", [sceneId]);
    if (approved) {
      await connection.query(
        "UPDATE takes SET approved_at = NULL, revision = revision + 1, updated_at = UTC_TIMESTAMP(3) WHERE scene_id = ? AND id <> ? AND approved_at IS NOT NULL",
        [sceneId, takeId]
      );
      await connection.query(
        "UPDATE takes SET approved_at = COALESCE(approved_at, UTC_TIMESTAMP(3)), revision = revision + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?",
        [takeId]
      );
    } else {
      await connection.query("UPDATE takes SET approved_at = NULL, revision = revision + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [takeId]);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return (await listTakes(pool, sceneId)).takes.find((take) => take.id === takeId);
}
