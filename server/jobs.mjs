import { randomUUID } from "node:crypto";
import { catalogVersion, getModel } from "./catalog.mjs";
import { addCost, budgetFor, committed, periodKey, releaseReserve, settleCharge } from "./costs.mjs";
import { createHttpError } from "./http-error.mjs";
import { formatMoney, fromDb, parseMoney } from "./money.mjs";
import { parseTask } from "./adapters/apimart-image.mjs";
import { resolveReferences } from "./quotes.mjs";
import { ownerOfScene, sceneContentHash } from "./video-quotes.mjs";

// Estados de un trabajo. Terminales: available, failed, cancelled.
//   queued -> submitting -> polling -> downloading -> available | partial
//   submitting -> unverified (envío por verificar: NUNCA vuelve a queued ni a submitting)
export const activeStatuses = ["queued", "submitting", "polling", "downloading", "unverified"];
const labels = {
  queued: "En cola", submitting: "Enviando", unverified: "Envío por verificar", polling: "En proceso",
  downloading: "Descargando", partial: "Parcial", available: "Disponible", failed: "Fallido", cancelled: "Cancelado"
};
const keyPattern = /^[A-Za-z0-9_.:-]{8,100}$/;
const remoteIdPattern = /^[A-Za-z0-9_.:-]{1,190}$/;
const sendGraceMs = 30 * 60_000;

const parse = (value, fallback = null) => (typeof value === "string" ? JSON.parse(value) : (value ?? fallback));
const iso = (date) => (date ? new Date(date).toISOString() : null);

export async function inTx(pool, fn) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await fn(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function addEvent(db, jobId, { type, from = null, to = null, actor, detail = null, now }) {
  await db.query(
    "INSERT INTO job_events (job_id, type, from_status, to_status, actor, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [jobId, type, from, to, actor, detail ? JSON.stringify(detail) : null, now]
  );
}

// ÚNICA vía para cambiar el estado: UPDATE condicionado + evento en la misma transacción.
// `set` son columnas internas (nunca datos del usuario). Devuelve false si el trabajo ya no estaba en `from`.
export async function transition(db, jobId, from, to, { actor, type, detail = null, set = {}, now }) {
  // Con una conexión ya en transacción se usa tal cual; con el pool abre la suya.
  const run = db.getConnection ? (fn) => inTx(db, fn) : (fn) => fn(db);
  return run(async (connection) => {
    const columns = ["status = ?", "updated_at = ?", ...Object.keys(set).map((key) => `${key} = ?`)];
    const [result] = await connection.query(
      `UPDATE jobs SET ${columns.join(", ")} WHERE id = ? AND status IN (?)`,
      [to, now, ...Object.values(set), jobId, Array.isArray(from) ? from : [from]]
    );
    if (!result.affectedRows) {
      return false;
    }
    await addEvent(connection, jobId, { type, from: Array.isArray(from) ? from.join("|") : from, to, actor, detail, now });
    return true;
  });
}

export function toJob(row, extra = {}) {
  const delayed = row.status === "polling" && Boolean(row.delayed_at);
  const actions = [];
  if (row.status === "queued") actions.push("cancel");
  if (row.status === "unverified") actions.push("reconcile", "resolve");
  if (row.status === "polling") actions.push("poll_now");
  if (row.status === "partial") actions.push("recover");
  if (row.cost_state === "unconfirmed") actions.push("confirm_cost");
  return {
    id: row.id,
    kind: row.kind ?? "image",
    imageId: row.image_id ?? null,
    sceneId: row.scene_id ?? null,
    status: row.status,
    label: delayed ? "Demorado" : labels[row.status] ?? row.status,
    failureCode: row.failure_code,
    attention: Boolean(row.attention),
    costState: row.cost_state,
    mode: row.mode,
    simulated: row.mode === "sim",
    expectedOutputs: row.expected_outputs,
    actions,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    finishedAt: iso(row.finished_at),
    ...extra
  };
}

function checkKey(key) {
  if (typeof key !== "string" || !keyPattern.test(key)) {
    throw createHttpError(400, "Falta la cabecera Idempotency-Key (8 a 100 caracteres: letras, números, _ - . :).", "idempotency_key_required");
  }
}

// Alta de un trabajo: idempotente, con reserva de presupuesto, en una sola transacción serializada por el tope global.
export async function createJob(pool, { quoteId, idempotencyKey, imageRevision, acknowledgeUnknownCost, confirmDuplicate }, { mode, now = new Date(), actor = "api" }) {
  checkKey(idempotencyKey);
  if (typeof quoteId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(quoteId)) {
    throw createHttpError(400, 'Valor "quoteId" invalido.');
  }

  return inTx(pool, async (c) => {
    // Mutex: serializa las altas para que dos solicitudes simultáneas no rebasen un tope compartido.
    await c.query("SELECT id FROM budgets WHERE scope_type = 'global' AND scope_id = '*' AND period = 'month' AND mode = ? FOR UPDATE", [mode]);

    const [sameKey] = await c.query("SELECT * FROM jobs WHERE idempotency_key = ?", [idempotencyKey]);
    if (sameKey[0]) {
      if (sameKey[0].quote_id !== quoteId) {
        throw createHttpError(409, "Esa Idempotency-Key ya se usó con otra cotización.", "key_reused");
      }
      return { job: toJob(sameKey[0]), replay: true };
    }

    const [quotes] = await c.query("SELECT * FROM quotes WHERE id = ? FOR UPDATE", [quoteId]);
    const quote = quotes[0];
    if (!quote) {
      throw createHttpError(404, "La cotización no existe.");
    }
    const [sameQuote] = await c.query("SELECT * FROM jobs WHERE quote_id = ?", [quoteId]);
    if (sameQuote[0]) {
      return { job: toJob(sameQuote[0]), replay: true };
    }
    if (quote.status !== "open") {
      throw createHttpError(409, "La cotización ya no es válida.", "quote_invalidated");
    }
    if (new Date(quote.expires_at) < now) {
      throw createHttpError(410, "La cotización venció. Vuelve a cotizar.", "quote_expired");
    }

    // Revalidar todo lo que la cotización congeló.
    const invalid = (reason) => createHttpError(409, `La cotización dejó de ser válida: ${reason}`, "quote_invalidated");
    if (quote.mode !== mode) throw invalid("cambió el modo de generación.");
    const isVideo = quote.kind === "video";
    let owner;
    if (isVideo) {
      // Escena: misma revisión y exactamente lo mismo que se cotizó (prompt, modelo, parámetros, referencias con su archivo).
      const [scenes] = await c.query("SELECT * FROM scenes WHERE id = ?", [quote.scene_id]);
      if (!scenes[0] || scenes[0].revision !== quote.scene_revision) {
        throw createHttpError(409, "La escena cambió. Vuelve a cotizar.", "revision_changed");
      }
      if ((await sceneContentHash(c, scenes[0])) !== quote.content_hash) {
        throw invalid("cambió el prompt, el modelo o una referencia de la escena.");
      }
      owner = await ownerOfScene(c, scenes[0]);
      if (owner.brand_id !== quote.brand_id || owner.project_id !== quote.project_id) {
        throw invalid("el video de la escena cambió de proyecto.");
      }
    } else {
      if (imageRevision !== undefined && Number(imageRevision) !== quote.image_revision) {
        throw createHttpError(409, "La imagen cambió. Vuelve a cotizar.", "revision_changed");
      }
      const [images] = await c.query("SELECT * FROM images WHERE id = ?", [quote.image_id]);
      if (!images[0] || images[0].revision !== quote.image_revision) {
        throw createHttpError(409, "La imagen cambió. Vuelve a cotizar.", "revision_changed");
      }
      owner = images[0];
    }
    const model = getModel(quote.model_id);
    if (!model || model.status === "disabled" || quote.catalog_version !== catalogVersion) {
      throw invalid("cambió el catálogo de modelos.");
    }
    const [rates] = await c.query("SELECT id FROM rates WHERE active_key = ?", [`${mode}:${quote.model_id}`]);
    if ((rates[0]?.id ?? null) !== quote.rate_id) throw invalid("cambió la tarifa.");
    const refs = parse(quote.refs, []);
    const current = await resolveReferences(c, owner, refs.map((ref) => ref.assetId), isVideo ? 64 : 16);
    // resolveReferences deduplica por archivo: se compara por id y sha, no por posición.
    const currentById = new Map(current.map((ref) => [ref.assetId, ref.sha256]));
    if (refs.some((ref) => currentById.get(ref.assetId) !== ref.sha256)) {
      throw invalid("cambió una referencia.");
    }

    // Costo desconocido: solo con confirmación explícita y una cota que se reserva.
    if (quote.cost_status === "unknown") {
      if (acknowledgeUnknownCost !== true) {
        throw createHttpError(422, "El costo es desconocido. Confirma que aceptas generar con una cota de costo.", "unknown_cost_unacknowledged");
      }
      if (quote.reserve_amount === null) {
        throw createHttpError(422, "Sin tarifa no hay cota verificable: indica una cota de costo al cotizar.", "cost_unbounded");
      }
    }
    const reserve = fromDb(quote.reserve_amount);

    // Doble cotización de lo mismo desde otra pestaña: la unicidad por quote_id no la cubre.
    const [duplicates] = await c.query(
      `SELECT id FROM jobs WHERE ${isVideo ? "scene_id" : "image_id"} = ? AND input_hash = ? AND status IN (?) LIMIT 1`,
      [isVideo ? quote.scene_id : quote.image_id, quote.input_hash, activeStatuses]
    );
    if (duplicates[0] && confirmDuplicate !== true) {
      throw createHttpError(409, "Ya hay un trabajo activo con exactamente lo mismo. Confirma si quieres otro.", "duplicate_active");
    }

    // Topes (comprometido = reservado + confirmado − reembolsado).
    const over = (scope, limit) =>
      createHttpError(422, `Se superaría el tope ${scope} (${formatMoney(fromDb(limit.limit_amount))} ${limit.currency}).`, "budget_exceeded");
    const checks = [
      { scope: "por trabajo", type: "request", id: "*", spent: async () => 0n },
      { scope: "del proyecto", type: "project", id: quote.project_id, spent: (currency) => committed(c, { mode, projectId: quote.project_id, currency }) },
      { scope: "del mes", type: "global", id: "*", spent: (currency) => committed(c, { mode, period: periodKey(now), currency }) }
    ];
    for (const check of checks) {
      if (check.type === "project" && !quote.project_id) continue;
      const limit = await budgetFor(c, { mode, scopeType: check.type, scopeId: check.id });
      if (!limit || !limit.strict) continue;
      if (limit.currency !== quote.currency) {
        throw createHttpError(422, `El tope ${check.scope} está en ${limit.currency} y la cotización en ${quote.currency}.`, "budget_currency");
      }
      if ((await check.spent(limit.currency)) + reserve > fromDb(limit.limit_amount)) {
        throw over(check.scope, limit);
      }
    }

    const params = parse(quote.params, {});
    const { preset = null, billable = null, ...nativeParams } = params;
    const id = randomUUID();
    const snapshot = {
      quoteId, mode, model: { id: quote.model_id, remoteId: quote.remote_model_id, catalogVersion: quote.catalog_version },
      params: nativeParams, preset, prompt: quote.prompt_text, promptSha256: quote.prompt_sha256, refs,
      currency: quote.currency, reserve: formatMoney(reserve, 6), costStatus: quote.cost_status
    };
    if (isVideo) {
      Object.assign(snapshot, { kind: "video", sceneId: quote.scene_id, sceneRevision: quote.scene_revision, contentHash: quote.content_hash, billable });
      snapshot.model.pollPath = model.video.pollPath;
    }
    const sendDeadline = new Date(Math.max(new Date(quote.expires_at).getTime(), now.getTime()) + sendGraceMs);
    await c.query(
      `INSERT INTO jobs (id, quote_id, idempotency_key, mode, kind, brand_id, project_id, image_id, scene_id, status, attention, snapshot, input_hash,
          expected_outputs, cost_state, send_deadline_at, next_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, 'reserved', ?, ?, ?, ?)`,
      [id, quoteId, idempotencyKey, mode, isVideo ? "video" : "image", quote.brand_id, quote.project_id, quote.image_id ?? null, quote.scene_id ?? null,
        JSON.stringify(snapshot), quote.input_hash, isVideo ? 1 : nativeParams.n, sendDeadline, now, now, now]
    );
    const jobRow = { id, brand_id: quote.brand_id, project_id: quote.project_id, image_id: quote.image_id ?? null, scene_id: quote.scene_id ?? null, mode };
    await addCost(c, jobRow, {
      kind: "reserve", amountMicros: reserve, currency: quote.currency, source: "quote",
      evidence: quote.cost_status === "unknown" ? "Cota de costo (tarifa desconocida)." : "Total de la cotización.",
      dedupeKey: `reserve:${id}`, now
    });
    await c.query("UPDATE quotes SET status = 'consumed' WHERE id = ?", [quoteId]);
    await addEvent(c, id, { type: "created", to: "queued", actor, detail: { quoteId, reserve: snapshot.reserve, currency: quote.currency }, now });

    const [[row]] = await c.query("SELECT * FROM jobs WHERE id = ?", [id]);
    return { job: toJob(row), replay: false };
  });
}

export async function listJobs(pool, { status, brandId, imageId, sceneId, limit = 30, before }) {
  const where = [];
  const args = [];
  if (status) { where.push("status = ?"); args.push(status); }
  if (brandId) { where.push("brand_id = ?"); args.push(brandId); }
  if (imageId) { where.push("image_id = ?"); args.push(imageId); }
  if (sceneId) { where.push("scene_id = ?"); args.push(sceneId); }
  if (before) { where.push("created_at < ?"); args.push(new Date(before)); }
  const size = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const [rows] = await pool.query(
    `SELECT * FROM jobs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...args, size + 1]
  );
  const page = rows.slice(0, size);
  return { jobs: page.map((row) => toJob(row)), nextBefore: rows.length > size ? iso(page[page.length - 1].created_at) : null };
}

export async function getJob(pool, id) {
  const [rows] = await pool.query("SELECT * FROM jobs WHERE id = ?", [id]);
  if (!rows[0]) {
    throw createHttpError(404, "El trabajo no existe.");
  }
  const [tasks] = await pool.query(
    `SELECT id, task_index, status, remote_task_id, remote_status_raw, http_status, poll_count, last_polled_at, last_error,
            remote_cost, remote_credits, sent_at FROM provider_tasks WHERE job_id = ? ORDER BY task_index`, [id]
  );
  const [outputs] = await pool.query(
    "SELECT id, output_index, status, remote_url, remote_expires_at, asset_id, attempts, last_error FROM job_outputs WHERE job_id = ? ORDER BY output_index",
    [id]
  );
  const [events] = await pool.query("SELECT type, from_status, to_status, actor, detail, created_at FROM job_events WHERE job_id = ? ORDER BY id DESC LIMIT 50", [id]);
  const snapshot = parse(rows[0].snapshot, {});
  return toJob(rows[0], {
    prompt: snapshot.prompt,
    model: snapshot.model,
    params: snapshot.params,
    reserve: snapshot.reserve,
    currency: snapshot.currency,
    tasks: tasks.map((task) => ({
      id: task.id, index: task.task_index, status: task.status, remoteTaskId: task.remote_task_id, remoteStatus: task.remote_status_raw,
      httpStatus: task.http_status, polls: task.poll_count, lastPolledAt: iso(task.last_polled_at), lastError: task.last_error,
      remoteCost: task.remote_cost === null ? null : String(task.remote_cost), sentAt: iso(task.sent_at)
    })),
    // Nunca se devuelve la URL remota completa (puede llevar firma): solo su host.
    outputs: outputs.map((output) => ({
      id: output.id, index: output.output_index, status: output.status, assetId: output.asset_id, attempts: output.attempts,
      remoteHost: (() => { try { return new URL(output.remote_url).host; } catch { return null; } })(), lastError: output.last_error
    })),
    events: events.map((event) => ({ type: event.type, from: event.from_status, to: event.to_status, actor: event.actor, detail: parse(event.detail), at: iso(event.created_at) }))
  });
}

async function loadJob(db, id) {
  const [rows] = await db.query("SELECT * FROM jobs WHERE id = ?", [id]);
  if (!rows[0]) {
    throw createHttpError(404, "El trabajo no existe.");
  }
  return rows[0];
}

// Cancelar: solo trabajos aún en cola. Un trabajo enviado no se puede cancelar desde aquí.
export async function cancelJob(pool, id, { now = new Date() } = {}) {
  const job = await loadJob(pool, id);
  const done = await inTx(pool, async (c) => {
    const ok = await transition(c, id, "queued", "cancelled", { actor: "operator", type: "cancelled", set: { finished_at: now, locked_by: null, locked_until: null }, now });
    if (ok) await releaseReserve(c, job, { evidence: "Cancelado antes del envío.", now });
    return ok;
  });
  if (!done) {
    throw createHttpError(409, "Solo se pueden cancelar trabajos en cola; este ya se envió o terminó.");
  }
  return toJob(await loadJob(pool, id));
}

// "Consultar ahora": adelanta el próximo sondeo. No envía nada.
export async function pollNow(pool, id, { now = new Date() } = {}) {
  const [result] = await pool.query(
    "UPDATE jobs SET next_run_at = ?, updated_at = ? WHERE id = ? AND status = 'polling'",
    [now, now, id]
  );
  if (!result.affectedRows) {
    throw createHttpError(409, "Solo se puede consultar un trabajo en proceso.");
  }
  return toJob(await loadJob(pool, id));
}

// Conciliar un "Envío por verificar": el operador pega el ID remoto que ve en el panel de APIMart.
// Solo hace GET al proveedor; JAMÁS vuelve a enviar.
export async function reconcileJob(pool, provider, id, { remoteTaskId }, { now = new Date() } = {}) {
  const job = await loadJob(pool, id);
  if (job.status !== "unverified") {
    throw createHttpError(409, "Solo se concilia un trabajo con envío por verificar.");
  }
  if (job.mode !== provider.mode) {
    throw createHttpError(409, `Este trabajo es del modo ${job.mode} y el servicio corre en modo ${provider.mode}; reinícialo en el modo del trabajo para conciliarlo.`);
  }
  if (!remoteTaskId) {
    return { reconciled: false, message: "No hay ID remoto. Pega el ID de la tarea que ves en el panel de APIMart, o cierra el caso con evidencia." };
  }
  if (typeof remoteTaskId !== "string" || !remoteIdPattern.test(remoteTaskId)) {
    throw createHttpError(400, "ID remoto invalido.");
  }
  const pollPath = parse(job.snapshot, {}).model?.pollPath; // Kling consulta en otra ruta
  const reply = await provider.getTask(remoteTaskId, { pollPath });
  if (parseTask(reply.httpStatus, reply.bodyText).kind !== "task") {
    throw createHttpError(422, "El proveedor no reconoce ese ID de tarea.");
  }
  try {
    await inTx(pool, async (c) => {
      const [update] = await c.query(
        `UPDATE provider_tasks SET remote_task_id = ?, status = 'accepted', responded_at = ?
          WHERE job_id = ? AND task_index = 0 AND remote_task_id IS NULL`,
        [remoteTaskId, now, id]
      );
      if (!update.affectedRows) {
        throw createHttpError(409, "Ese trabajo ya tiene un ID remoto.");
      }
      const moved = await transition(c, id, "unverified", "polling", {
        actor: "operator", type: "reconciled", detail: { remoteTaskId }, set: { attention: 0, next_run_at: now }, now
      });
      if (!moved) {
        throw createHttpError(409, "El trabajo cambió de estado.");
      }
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      throw createHttpError(409, "Ese ID remoto ya está asignado a otro trabajo.");
    }
    throw error;
  }
  return { reconciled: true, job: toJob(await loadJob(pool, id)) };
}

// Cierre manual con evidencia obligatoria.
//   not_sent            : el panel del proveedor confirma que NO hay tarea -> libera la reserva.
//   sent_unrecoverable  : sí se envió pero no se puede recuperar -> la reserva queda "sin confirmar" (o se cobra si hay monto).
//   confirm_cost        : fija el cargo real de un trabajo con costo sin confirmar.
export async function resolveJob(pool, id, { resolution, note, amount, currency }, { now = new Date() } = {}) {
  if (typeof note !== "string" || note.trim().length < 5) {
    throw createHttpError(422, "La nota de evidencia es obligatoria (mínimo 5 caracteres).");
  }
  const evidence = note.trim().slice(0, 1000);
  const job = await loadJob(pool, id);
  const snapshot = parse(job.snapshot, {});

  let charge = null;
  if (amount !== undefined && amount !== null && amount !== "") {
    try {
      charge = parseMoney(String(amount));
    } catch {
      throw createHttpError(422, "El monto no es válido.");
    }
  }

  return inTx(pool, async (c) => {
    if (resolution === "not_sent") {
      if (!(await transition(c, id, "unverified", "failed", { actor: "operator", type: "closed_not_sent", detail: { evidence }, set: { failure_code: "closed_not_sent", attention: 0, finished_at: now }, now }))) {
        throw createHttpError(409, "Solo se cierra así un trabajo con envío por verificar.");
      }
      await releaseReserve(c, job, { evidence, now });
    } else if (resolution === "sent_unrecoverable") {
      if (!(await transition(c, id, "unverified", "failed", { actor: "operator", type: "closed_sent_unrecoverable", detail: { evidence }, set: { failure_code: "closed_sent_unrecoverable", attention: 1, finished_at: now }, now }))) {
        throw createHttpError(409, "Solo se cierra así un trabajo con envío por verificar.");
      }
      if (charge !== null) {
        await settleCharge(c, job, [{ taskId: null, amountMicros: charge, currency: currency || snapshot.currency }], { source: "manual", evidence, now });
      } else {
        await c.query("UPDATE jobs SET cost_state = 'unconfirmed', updated_at = ? WHERE id = ?", [now, id]);
      }
    } else if (resolution === "confirm_cost") {
      if (job.cost_state !== "unconfirmed" && !(job.status === "failed" && job.cost_state === "released")) {
        throw createHttpError(409, "Este trabajo no tiene un costo pendiente de confirmar.");
      }
      if (charge === null) {
        throw createHttpError(422, "Indica el monto cobrado.");
      }
      await settleCharge(c, job, [{ taskId: null, amountMicros: charge, currency: currency || snapshot.currency }], { source: "manual", evidence, now });
      await addEvent(c, id, { type: "cost_confirmed", actor: "operator", detail: { evidence, amount: formatMoney(charge) }, now });
    } else {
      throw createHttpError(422, "Resolución desconocida (not_sent, sent_unrecoverable o confirm_cost).");
    }
    return toJob(await loadJob(c, id));
  });
}

// Recuperar archivos pendientes de un trabajo parcial. NO genera nada nuevo ni cuesta dinero.
export async function recoverJob(pool, id, { now = new Date() } = {}) {
  // Cobrada pero sin salidas en la respuesta (nunca hubo filas en job_outputs): se vuelve a CONSULTAR la tarea (solo GET).
  const [stateRows] = await pool.query(
    "SELECT j.failure_code, (SELECT COUNT(*) FROM job_outputs o WHERE o.job_id = j.id) AS outputs FROM jobs j WHERE j.id = ?", [id]
  );
  const state = stateRows[0];
  if (state?.failure_code === "remote_incomplete" && Number(state.outputs) === 0) {
    const repoll = await inTx(pool, async (c) => {
      const ok = await transition(c, id, "partial", "polling", { actor: "operator", type: "recover_repoll", set: { next_run_at: now, failure_code: null, attention: 0, finished_at: null }, now });
      if (ok) await c.query("UPDATE provider_tasks SET status = 'accepted' WHERE job_id = ? AND status = 'completed'", [id]);
      return ok;
    });
    if (repoll) return toJob(await loadJob(pool, id));
  }
  const moved = await inTx(pool, async (c) => {
    const ok = await transition(c, id, "partial", "downloading", { actor: "operator", type: "recover", set: { next_run_at: now, failure_code: null, attention: 0, finished_at: null }, now });
    if (ok) {
      await c.query("UPDATE job_outputs SET status = 'pending', last_error = NULL WHERE job_id = ? AND status IN ('failed','expired')", [id]);
    }
    return ok;
  });
  if (!moved) {
    throw createHttpError(409, "Solo se recupera un trabajo parcial.");
  }
  return toJob(await loadJob(pool, id));
}
