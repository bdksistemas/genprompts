import { randomUUID } from "node:crypto";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { adapterFor } from "./adapters/index.mjs";
import { getModel } from "./catalog.mjs";
import { releaseReserve, settleCharge } from "./costs.mjs";
import { addEvent, inTx, transition } from "./jobs.mjs";
import { fromDb, mul, parseMoney } from "./money.mjs";

// Worker de trabajos. INVARIANTE: un trabajo hace como máximo UN envío (POST) al proveedor en toda su vida.
// "Reintentar" siempre es una cotización y un trabajo nuevos. Ante la duda, "Envío por verificar": jamás reenviar.
// Toda la corrección vive en la base (UPDATE condicionados + claves únicas), no en memoria: se prueba con dos instancias.

// Lo lanzan los hooks de prueba para simular que el proceso muere en ese punto.
export class Crash extends Error {}

const defaults = {
  claimLockMs: 120_000,
  maxHoldMs: 30 * 60_000, // tope de renovación del bloqueo de una descarga; pasado esto otro worker puede retomarla
  sendLockMs: 180_000,
  postTimeoutMs: 60_000,
  pollIntervalsSec: [3, 5, 8, 13, 20, 30, 60],
  delayedAfterMs: 10 * 60_000,
  delayedIntervalMs: 5 * 60_000,
  slowAfterMs: 24 * 3600_000, // ponytail: tras 24 h se sondea cada hora y se avisa; nunca pasa a "fallido" por tiempo local
  slowIntervalMs: 3600_000,
  maxDownloadBytes: 25 * 1024 * 1024,
  maxVideoDownloadBytes: 200 * 1024 * 1024
};

// Errores anteriores a escribir la solicitud: es seguro afirmar que NO se envió nada.
const preSendCodes = new Set([
  "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_NOT_YET_VALID",
  "EREQUEST" // la petición ni siquiera se pudo armar (p. ej. clave con carácter inválido)
]);
const expiredStatuses = new Set([403, 404, 410]);
const parse = (value, fallback = null) => (typeof value === "string" ? JSON.parse(value) : (value ?? fallback));
const microsOf = (number) => BigInt(Math.round(number * 1e6));

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Tiempo de espera agotado."), { code: "ETIMEDOUT" })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function createWorker({ pool, provider, storage, clock = { now: () => new Date() }, hooks = {}, workerId = `w-${randomUUID().slice(0, 8)}`, rand = Math.random, config = {} }) {
  const cfg = { ...defaults, ...config };
  const at = (ms) => new Date(clock.now().getTime() + ms);
  let timer = null;
  let running = false;
  let journalOffset = 0; // bytes de la bitácora ya procesados por esta instancia

  async function heartbeat(now) {
    await pool.query(
      `INSERT INTO worker_heartbeats (worker_id, last_seen_at, info) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE last_seen_at = VALUES(last_seen_at), info = VALUES(info)`,
      [workerId, now, JSON.stringify({ mode: provider.mode })]
    );
  }

  // Un trabajo en "enviando" cuyo bloqueo venció (el proceso murió o se colgó) pudo haber enviado: va a verificar.
  async function recoverStuck(now) {
    const [rows] = await pool.query("SELECT id FROM jobs WHERE status = 'submitting' AND (locked_until IS NULL OR locked_until < ?)", [now]);
    for (const { id } of rows) {
      await inTx(pool, async (c) => {
        const moved = await transition(c, id, "submitting", "unverified", {
          actor: `worker:${workerId}`, type: "lock_expired_during_submit",
          set: { attention: 1, locked_by: null, locked_until: null }, now
        });
        if (moved) {
          await c.query("UPDATE provider_tasks SET status = 'unverified' WHERE job_id = ? AND status = 'sending'", [id]);
        }
      });
    }
  }

  // La bitácora en disco guarda el ID remoto ANTES de escribirlo en la base. Si la base falló, se completa aquí.
  async function applyJournal(now) {
    const [pending] = await pool.query("SELECT id FROM jobs WHERE status IN ('unverified', 'submitting') LIMIT 1");
    if (!pending.length) {
      return;
    }
    // Solo se lee lo escrito desde la última vez (journalOffset); si una línea falla en la base, el offset no avanza y se reintenta.
    let chunk;
    try {
      const size = statSync(storage.journalFile).size;
      if (size < journalOffset) {
        journalOffset = 0; // archivo rotado o reemplazado
      }
      if (size === journalOffset) {
        return;
      }
      chunk = Buffer.alloc(size - journalOffset);
      const fd = openSync(storage.journalFile, "r");
      try {
        readSync(fd, chunk, 0, chunk.length, journalOffset);
      } finally {
        closeSync(fd);
      }
    } catch {
      return;
    }
    for (let start = 0, stop; (stop = chunk.indexOf(10, start)) !== -1; start = stop + 1) {
      let entry = null;
      try {
        entry = JSON.parse(chunk.toString("utf8", start, stop));
      } catch {
        // línea dañada: se salta
      }
      if (entry?.outcome === "accepted" && Array.isArray(entry.taskIds) && entry.taskIds.length) {
        const [rows] = await pool.query(
          `SELECT j.id, j.status FROM jobs j JOIN provider_tasks t ON t.job_id = j.id AND t.id = ?
            WHERE j.id = ? AND j.status IN ('unverified', 'submitting') AND t.remote_task_id IS NULL`,
          [entry.taskRowId, entry.jobId]
        );
        if (rows.length) {
          const job = (await pool.query("SELECT * FROM jobs WHERE id = ?", [entry.jobId]))[0][0];
          await persistOutcome(job, entry.taskRowId, { outcome: "accepted", taskIds: entry.taskIds }, 200, now, "journal");
        }
      }
      journalOffset += stop + 1 - start; // una línea incompleta (sin salto final) se deja para la próxima vuelta
    }
  }

  async function claim(now) {
    const token = `${workerId}:${randomUUID().slice(0, 8)}`;
    const [result] = await pool.query(
      `UPDATE jobs SET locked_by = ?, locked_until = ?
        WHERE status IN ('queued', 'polling', 'downloading') AND next_run_at <= ?
          AND (locked_until IS NULL OR locked_until < ?)
        ORDER BY next_run_at LIMIT 1`,
      [token, at(cfg.claimLockMs), now, now]
    );
    if (!result.affectedRows) {
      return null;
    }
    const [rows] = await pool.query("SELECT * FROM jobs WHERE locked_by = ?", [token]);
    return rows[0] ? { job: rows[0], token } : null;
  }

  // ---------- ENVÍO ----------
  async function failBeforeSend(job, code, now, detail = null) {
    await inTx(pool, async (c) => {
      const moved = await transition(c, job.id, "queued", "failed", {
        actor: `worker:${workerId}`, type: code, detail, set: { failure_code: code, finished_at: now, locked_by: null, locked_until: null }, now
      });
      if (moved) {
        await releaseReserve(c, job, { evidence: `Sin envío: ${code}.`, now });
      }
    });
  }

  async function sendJob(job, token) {
    const now = clock.now();
    const snapshot = parse(job.snapshot, {});
    const model = getModel(snapshot.model?.id);

    if (now > new Date(job.send_deadline_at)) return failBeforeSend(job, "send_window_expired", now);
    if (job.mode !== provider.mode) return failBeforeSend(job, "mode_mismatch", now);
    if (!model || model.status === "disabled" || !model.adapter) return failBeforeSend(job, "model_unavailable", now);

    const adapter = adapterFor(model);
    // Subir las referencias NO es un cobro: si falla, el trabajo falla sin envío y se libera la reserva.
    let refs;
    try {
      refs = [];
      for (const ref of snapshot.refs) {
        const url = await provider.referenceUrl(ref.assetId);
        refs.push(model.kind === "video" ? { role: ref.role, url } : url);
      }
    } catch (error) {
      if (error instanceof Crash) throw error;
      return failBeforeSend(job, "reference_upload_failed", now, { message: String(error.message).slice(0, 300) });
    }
    const body = adapter.buildRequest(model, snapshot.params, snapshot.prompt, refs);
    const taskRowId = randomUUID();

    // Registrar el intento ANTES del POST. UNIQUE(job_id, task_index) hace que esta inserción sea el permiso de enviar.
    try {
      const claimed = await inTx(pool, async (c) => {
        const [update] = await c.query(
          "UPDATE jobs SET status = 'submitting', locked_until = ?, updated_at = ? WHERE id = ? AND status = 'queued' AND locked_by = ?",
          [at(cfg.sendLockMs), now, job.id, token]
        );
        if (!update.affectedRows) {
          return false;
        }
        await c.query(
          `INSERT INTO provider_tasks (id, job_id, task_index, provider, mode, status, request_sha256, sent_at)
           VALUES (?, ?, 0, ?, ?, 'sending', ?, ?)`,
          [taskRowId, job.id, provider.name, provider.mode, adapter.requestHash(body), now]
        );
        await addEvent(c, job.id, { type: "submitting", from: "queued", to: "submitting", actor: `worker:${workerId}`, now });
        return true;
      });
      if (!claimed) {
        return;
      }
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        // Ya existe una fila de envío para este trabajo: nunca se envía otra vez.
        await transition(pool, job.id, ["queued", "submitting"], "unverified", {
          actor: `worker:${workerId}`, type: "duplicate_send_blocked", set: { attention: 1, locked_by: null, locked_until: null }, now
        });
        return;
      }
      throw error;
    }

    await hooks.beforePost?.(job);

    let reply = null;
    let outcome;
    try {
      reply = await withTimeout(provider.submit(body, model.kind === "video" ? { idempotencyKey: job.id, path: "/v1/videos/generations" } : { idempotencyKey: job.id }), cfg.postTimeoutMs);
      outcome = adapter.parseSubmit(reply.httpStatus, reply.bodyText);
    } catch (error) {
      if (error instanceof Crash) {
        throw error;
      }
      outcome = preSendCodes.has(error.code)
        ? { outcome: "rejected", code: "not_sent", message: `No se pudo conectar (${error.code}); no se envió nada.`, httpStatus: null }
        : { outcome: "ambiguous", reason: `Sin respuesta confiable (${error.code || error.message}).` };
    }

    await hooks.afterPostBeforeJournal?.(job, outcome);
    storage.journalAppend({ jobId: job.id, taskRowId, outcome: outcome.outcome, httpStatus: reply?.httpStatus ?? null, taskIds: outcome.taskIds ?? [] });
    await hooks.afterJournalBeforeDb?.(job, outcome);

    for (let attempt = 1; ; attempt += 1) {
      try {
        await persistOutcome(job, taskRowId, outcome, reply?.httpStatus ?? null, clock.now(), `worker:${workerId}`);
        return;
      } catch (error) {
        if (error instanceof Crash || attempt >= 3) {
          throw error; // la bitácora permite completarlo al reiniciar
        }
        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
  }

  // Única escritura que NO exige ser dueño del bloqueo: guardar el ID remoto recibido.
  async function persistOutcome(job, taskRowId, outcome, httpStatus, now, actor) {
    await inTx(pool, async (c) => {
      if (outcome.outcome === "accepted") {
        const [first, ...rest] = outcome.taskIds;
        const [update] = await c.query(
          `UPDATE provider_tasks SET status = 'accepted', remote_task_id = ?, remote_status_raw = 'submitted', http_status = ?, responded_at = ?
            WHERE id = ? AND remote_task_id IS NULL AND status IN ('sending', 'unverified')`,
          [first, httpStatus ?? 200, now, taskRowId]
        );
        if (!update.affectedRows) {
          return; // ya aplicado (bitácora repetida)
        }
        for (const [offset, remoteId] of rest.entries()) {
          await c.query(
            `INSERT INTO provider_tasks (id, job_id, task_index, provider, mode, status, remote_task_id, remote_status_raw, request_sha256, sent_at, responded_at, http_status)
             SELECT ?, job_id, ?, provider, mode, 'accepted', ?, 'submitted', request_sha256, sent_at, ?, ? FROM provider_tasks WHERE id = ?`,
            [randomUUID(), offset + 1, remoteId, now, httpStatus ?? 200, taskRowId]
          );
        }
        await transition(c, job.id, ["submitting", "unverified"], "polling", {
          actor, type: actor === "journal" ? "recovered_from_journal" : "accepted", detail: { taskIds: outcome.taskIds },
          set: { attention: 0, next_run_at: at(cfg.pollIntervalsSec[0] * 1000), locked_by: null, locked_until: null }, now
        });
      } else if (outcome.outcome === "rejected") {
        await c.query("UPDATE provider_tasks SET status = 'rejected', http_status = ?, responded_at = ?, last_error = ? WHERE id = ?", [outcome.httpStatus, now, `${outcome.code}: ${outcome.message}`, taskRowId]);
        const moved = await transition(c, job.id, "submitting", "failed", {
          actor, type: "rejected", detail: { code: outcome.code, httpStatus: outcome.httpStatus },
          set: { failure_code: String(outcome.code).slice(0, 60), finished_at: now, locked_by: null, locked_until: null }, now
        });
        if (moved) {
          await releaseReserve(c, job, { evidence: `Rechazo definitivo del proveedor: ${outcome.code}.`, now });
        }
      } else {
        await c.query("UPDATE provider_tasks SET status = 'unverified', http_status = ?, last_error = ? WHERE id = ?", [httpStatus, outcome.reason, taskRowId]);
        await transition(c, job.id, "submitting", "unverified", {
          actor, type: "unverified", detail: { reason: outcome.reason },
          set: { attention: 1, locked_by: null, locked_until: null }, now
        });
      }
    });
  }

  // ---------- SONDEO ----------
  // Liquida el costo que reporta el proveedor según SU unidad (provider.costUnit):
  //   usd        -> cost es USD: cargo real.
  //   credits    -> credits_cost × creditUsd (USD por crédito).
  //   unverified -> NO se liquida: la reserva se retiene y queda "sin confirmar", salvo un fallo/cancelación con costo
  //                 exactamente 0 (0 vale igual en cualquier unidad y la ficha dice que un fallo se reembolsa).
  // Devuelve true si el costo quedó resuelto (cargo o liberación) y false si quedó sin confirmar.
  async function settleRemoteCost(job, tasks, now) {
    const snapshot = parse(job.snapshot, {});
    const unit = provider.costUnit ?? "usd";
    const known = (value) => value !== null && value !== undefined;
    let charges = null;
    let evidence = "";

    // Un 0 en una tarea COMPLETADA no es creíble (campo aún sin poblar o cobro solo en la otra unidad): no se liquida como gratis.
    const freeCompleted = (field) => tasks.some((task) => task.status === "completed" && Number(task[field]) === 0);

    if (unit === "usd" && snapshot.currency === "USD" && tasks.every((task) => known(task.remote_cost)) && !freeCompleted("remote_cost")) {
      charges = tasks.map((task) => ({ taskId: task.id, amountMicros: fromDb(String(task.remote_cost)), currency: snapshot.currency }));
      evidence = "Costo reportado por la tarea (USD).";
    } else if (unit === "credits" && snapshot.currency === "USD" && tasks.every((task) => known(task.remote_credits)) && !freeCompleted("remote_credits")) {
      try {
        const perCredit = parseMoney(String(provider.creditUsd ?? ""));
        if (perCredit > 0n) {
          charges = tasks.map((task) => ({ taskId: task.id, amountMicros: mul(microsOf(Number(task.remote_credits)), perCredit), currency: "USD" }));
          evidence = `Créditos reportados por la tarea × ${provider.creditUsd} USD por crédito.`;
        }
      } catch {
        // factor inválido: queda sin confirmar
      }
    }

    if (charges) {
      const result = await settleCharge(pool, job, charges, { source: "provider_task", evidence, now });
      if (result.overrun) {
        await addEvent(pool, job.id, { type: "cost_overrun", actor: `worker:${workerId}`, now });
      }
      return true;
    }

    const zeroRefund = unit === "unverified" && tasks.length > 0 && tasks.every((task) =>
      ["failed", "cancelled"].includes(task.status) && known(task.remote_cost) && Number(task.remote_cost) === 0 && Number(task.remote_credits ?? 0) === 0
    );
    if (zeroRefund) {
      await releaseReserve(pool, job, { evidence: "La tarea falló y el proveedor reporta costo 0 (unidad sin verificar: 0 vale en cualquier unidad).", now });
      return true;
    }

    // Un fallo NO implica costo cero y una unidad sin verificar no libera nada: la reserva se retiene hasta confirmarlo.
    await pool.query("UPDATE jobs SET cost_state = 'unconfirmed', attention = 1, updated_at = ? WHERE id = ?", [now, job.id]);
    await addEvent(pool, job.id, {
      type: "cost_unconfirmed", actor: `worker:${workerId}`, now,
      detail: { unit, remoteCost: tasks.map((task) => (known(task.remote_cost) ? Number(task.remote_cost) : null)), remoteCredits: tasks.map((task) => (known(task.remote_credits) ? Number(task.remote_credits) : null)) }
    });
    return false;
  }

  async function pollJob(job) {
    const now = clock.now();
    const snapshot = parse(job.snapshot, {});
    const adapter = adapterFor({ kind: job.kind }); // por el tipo del TRABAJO: un modelo retirado del catálogo no cambia cómo se lee su respuesta
    const pollPath = snapshot.model?.pollPath; // solo video: Kling consulta en otra ruta
    const [tasks] = await pool.query("SELECT * FROM provider_tasks WHERE job_id = ? AND status IN ('accepted', 'running') ORDER BY task_index", [job.id]);

    for (const task of tasks) {
      let reply;
      try {
        reply = await provider.getTask(task.remote_task_id, { pollPath });
      } catch (error) {
        if (error instanceof Crash) throw error;
        await pool.query("UPDATE provider_tasks SET consecutive_errors = consecutive_errors + 1, last_error = ?, last_polled_at = ? WHERE id = ?", [String(error.code || error.message).slice(0, 200), now, task.id]);
        continue;
      }
      const result = adapter.parseTask(reply.httpStatus, reply.bodyText);

      if (result.kind === "transient" || result.kind === "not_found") {
        const note = result.kind === "not_found" ? "La tarea no se encontró (404)." : `Respuesta transitoria (HTTP ${result.httpStatus}).`;
        await pool.query("UPDATE provider_tasks SET consecutive_errors = consecutive_errors + 1, last_error = ?, last_polled_at = ? WHERE id = ?", [note, now, task.id]);
        const needsAttention = result.kind === "not_found" ? task.consecutive_errors + 1 >= 3 : result.httpStatus === 401 || task.consecutive_errors + 1 >= 10;
        if (needsAttention) {
          await pool.query("UPDATE jobs SET attention = 1 WHERE id = ?", [job.id]); // nunca "fallido" por esto
        }
        continue;
      }

      await pool.query("UPDATE provider_tasks SET consecutive_errors = 0, poll_count = poll_count + 1, last_polled_at = ?, remote_status_raw = ?, last_error = NULL WHERE id = ?", [now, result.raw.slice(0, 60), task.id]);

      if (result.status === "unknown") {
        await pool.query("UPDATE jobs SET attention = 1 WHERE id = ?", [job.id]);
        await addEvent(pool, job.id, { type: "unknown_status", actor: `worker:${workerId}`, detail: { raw: result.raw }, now });
      } else if (result.status === "accepted" || result.status === "running") {
        await pool.query("UPDATE provider_tasks SET status = ? WHERE id = ?", [result.status, task.id]);
      } else if (result.status === "completed") {
        await inTx(pool, async (c) => {
          await c.query(
            "UPDATE provider_tasks SET status = 'completed', remote_cost = ?, remote_credits = ?, remote_payload = ? WHERE id = ?",
            [result.cost === null ? null : (Number(microsOf(result.cost)) / 1e6).toFixed(6), result.credits, JSON.stringify({ progress: result.progress, outputs: result.outputs.length, ...(result.outputs.length ? {} : { raw: String(reply.bodyText).slice(0, 20_000) }) }), task.id]
          );
          for (const [index, output] of result.outputs.slice(0, job.expected_outputs).entries()) {
            await c.query(
              `INSERT INTO job_outputs (id, job_id, provider_task_id, output_index, status, remote_url, remote_expires_at, created_at)
               VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
              [randomUUID(), job.id, task.id, index, output.url, output.expiresAt ? new Date(output.expiresAt * 1000) : null, now]
            );
          }
        });
      } else {
        const status = result.status === "cancelled" ? "cancelled" : "failed";
        await pool.query(
          "UPDATE provider_tasks SET status = ?, remote_cost = ?, remote_credits = ?, last_error = ? WHERE id = ?",
          [status, result.cost === null ? null : (Number(microsOf(result.cost)) / 1e6).toFixed(6), result.credits, result.error ? `${result.error.code}: ${result.error.message}` : null, task.id]
        );
      }
    }

    const [all] = await pool.query("SELECT * FROM provider_tasks WHERE job_id = ? ORDER BY task_index", [job.id]);
    if (all.some((task) => ["accepted", "running", "sending", "unverified"].includes(task.status))) {
      return scheduleNextPoll(job, all, now);
    }

    const [[{ outputs }]] = await pool.query("SELECT COUNT(*) AS outputs FROM job_outputs WHERE job_id = ?", [job.id]);
    const completed = all.filter((task) => task.status === "completed");
    const clear = { locked_by: null, locked_until: null, attention: 0 };
    // Un costo sin confirmar deja la marca de atención (settleRemoteCost la puso; no se pisa).
    if (completed.length && Number(outputs) > 0) {
      const reported = await settleRemoteCost(job, all, now);
      await transition(pool, job.id, "polling", "downloading", { actor: `worker:${workerId}`, type: "remote_completed", set: { ...clear, attention: reported ? 0 : 1, next_run_at: now }, now });
    } else if (completed.length) {
      // Cobrada pero sin videos/imágenes en la respuesta: pide atención; "Recuperar" vuelve a consultar la tarea (remote_payload guarda el cuerpo crudo).
      await settleRemoteCost(job, all, now);
      await transition(pool, job.id, "polling", "partial", { actor: `worker:${workerId}`, type: "remote_incomplete", set: { ...clear, attention: 1, failure_code: "remote_incomplete", finished_at: now }, now });
    } else {
      const reported = await settleRemoteCost(job, all, now);
      const cancelled = all.every((task) => task.status === "cancelled");
      await transition(pool, job.id, "polling", "failed", {
        actor: `worker:${workerId}`, type: "remote_failed", set: { ...clear, attention: reported ? 0 : 1, failure_code: cancelled ? "remote_cancelled" : "remote_failed", finished_at: now }, now
      });
    }
  }

  async function scheduleNextPoll(job, tasks, now) {
    const polls = Math.max(...tasks.map((task) => task.poll_count + 1));
    const age = now.getTime() - new Date(job.created_at).getTime();
    let interval = cfg.pollIntervalsSec[Math.min(polls - 1, cfg.pollIntervalsSec.length - 1)] * 1000;
    interval *= 0.8 + rand() * 0.4; // variación aleatoria ±20 %
    let delayedAt = null;
    let attention = 0;
    if (age >= cfg.delayedAfterMs) {
      delayedAt = now;
      interval = Math.max(interval, cfg.delayedIntervalMs);
    }
    if (age >= cfg.slowAfterMs) {
      attention = 1;
      interval = cfg.slowIntervalMs;
    }
    // GREATEST/COALESCE: nunca pisar una atención o un "Demorado" ya marcados por otra parte.
    await pool.query(
      "UPDATE jobs SET next_run_at = ?, delayed_at = COALESCE(delayed_at, ?), attention = GREATEST(attention, ?), updated_at = ? WHERE id = ? AND status = 'polling'",
      [new Date(now.getTime() + interval), delayedAt, attention, now, job.id]
    );
  }

  // ---------- DESCARGA ----------
  async function fetchAndStore(job, output) {
    const stream = await provider.download(output.remote_url);
    await hooks.midDownload?.(job, output);
    return job.kind === "video"
      ? storage.storeStream(stream, { area: "originals", maxBytes: cfg.maxVideoDownloadBytes, kinds: ["video"] })
      : storage.storeStream(stream, { area: "originals", maxBytes: cfg.maxDownloadBytes });
  }

  async function refreshOutputUrl(job, output) {
    const [[task]] = await pool.query("SELECT remote_task_id FROM provider_tasks WHERE id = ?", [output.provider_task_id]);
    const snapshot = parse(job.snapshot, {});
    const reply = await provider.getTask(task.remote_task_id, { pollPath: snapshot.model?.pollPath });
    const result = adapterFor({ kind: job.kind }).parseTask(reply.httpStatus, reply.bodyText);
    const fresh = result.kind === "task" && result.status === "completed" ? result.outputs[output.output_index] : null;
    if (fresh) {
      await pool.query("UPDATE job_outputs SET remote_url = ?, remote_expires_at = ? WHERE id = ?", [fresh.url, fresh.expiresAt ? new Date(fresh.expiresAt * 1000) : null, output.id]);
      return fresh.url;
    }
    return null;
  }

  async function downloadOutput(job, output, snapshot) {
    const now = clock.now();
    let stored;
    try {
      try {
        stored = await fetchAndStore(job, output);
      } catch (error) {
        if (error instanceof Crash || !expiredStatuses.has(error.statusCode)) throw error;
        const url = await refreshOutputUrl(job, output); // URL vencida: volver a consultar la tarea, no regenerar
        if (!url) throw error;
        stored = await fetchAndStore(job, { ...output, remote_url: url });
      }
    } catch (error) {
      if (error instanceof Crash) throw error;
      const expired = expiredStatuses.has(error.statusCode);
      await pool.query(
        "UPDATE job_outputs SET status = ?, attempts = attempts + 1, last_error = ? WHERE id = ?",
        [expired ? "expired" : "failed", String(error.message).slice(0, 300), output.id]
      );
      return;
    }

    await inTx(pool, async (c) => {
      const assetId = randomUUID();
      await c.query(
        `INSERT INTO assets (id, brand_id, project_id, kind, media_kind, is_simulated, storage_key, sha256, mime, width, height, duration_ms, bytes, original_name, source_job_id, created_at)
         VALUES (?, ?, ?, 'generated', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [assetId, job.brand_id, job.project_id, stored.mediaKind, job.mode === "sim" ? 1 : 0, stored.storageKey, stored.sha256, stored.mime, stored.width, stored.height, stored.durationMs, stored.bytes,
          `${job.mode === "sim" ? "SIMULADO-" : ""}${job.id.slice(0, 8)}-${output.output_index + 1}.${stored.storageKey.split(".").pop()}`, job.id, now]
      );
      await c.query("UPDATE job_outputs SET status = 'stored', asset_id = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?", [assetId, output.id]);
      if (job.kind === "video") {
        // Toma: se conservan todas; aprobar es una acción aparte y una toma nueva jamás toca la aprobada.
        await c.query(
          `INSERT INTO takes (id, scene_id, asset_id, job_id, job_output_id, model_id, params, content_hash, input_hash, prompt_sha256,
              scene_revision, is_simulated, origin, revision, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [randomUUID(), job.scene_id, assetId, job.id, output.id, snapshot.model.id, JSON.stringify(snapshot.params), snapshot.contentHash, job.input_hash,
            snapshot.promptSha256, snapshot.sceneRevision, job.mode === "sim" ? 1 : 0,
            JSON.stringify({ jobId: job.id, quoteId: snapshot.quoteId, model: snapshot.model, outputIndex: output.output_index, simulated: job.mode === "sim" }), now, now]
        );
        return;
      }
      await c.query(
        `INSERT INTO image_variants (id, image_id, asset_id, job_id, job_output_id, is_simulated, favorite, crop_spec, origin, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?)`,
        [randomUUID(), job.image_id, assetId, job.id, output.id, job.mode === "sim" ? 1 : 0,
          snapshot.preset ? JSON.stringify({ presetId: snapshot.preset.id, width: snapshot.preset.width, height: snapshot.preset.height, fit: "cover", focal: { x: 0.5, y: 0.5 } }) : null,
          JSON.stringify({ jobId: job.id, quoteId: snapshot.quoteId, model: snapshot.model, promptSha256: snapshot.promptSha256, params: snapshot.params, outputIndex: output.output_index, simulated: job.mode === "sim" }),
          now, now]
      );
    });
  }

  async function downloadJob(job) {
    const snapshot = parse(job.snapshot, {});
    const [pending] = await pool.query("SELECT * FROM job_outputs WHERE job_id = ? AND status = 'pending' ORDER BY output_index", [job.id]);
    for (const output of pending) {
      await downloadOutput(job, output, snapshot);
    }

    const now = clock.now();
    const [outputs] = await pool.query("SELECT status FROM job_outputs WHERE job_id = ?", [job.id]);
    const stored = outputs.filter((output) => output.status === "stored").length;
    const clear = { locked_by: null, locked_until: null };
    if (stored >= job.expected_outputs) {
      // Un costo sin confirmar sigue marcado hasta conciliarlo: descargar bien no lo borra.
      const [[fresh]] = await pool.query("SELECT cost_state FROM jobs WHERE id = ?", [job.id]);
      await transition(pool, job.id, "downloading", "available", { actor: `worker:${workerId}`, type: "available", set: { ...clear, finished_at: now, attention: fresh?.cost_state === "unconfirmed" ? 1 : 0 }, now });
      return;
    }
    const code = outputs.some((output) => output.status === "expired") ? "result_expired" : outputs.length < job.expected_outputs ? "remote_incomplete" : "download_failed";
    await transition(pool, job.id, "downloading", "partial", { actor: `worker:${workerId}`, type: "partial", detail: { stored, expected: job.expected_outputs, code }, set: { ...clear, failure_code: code, finished_at: now, attention: 1 }, now });
  }

  // ---------- CICLO ----------
  // Un trabajo solo lo toca el proveedor de SU modo: ni sondeo ni descarga de un sim con proveedor live (ni al revés).
  // Se deja intacto, marcado para atención y pospuesto; nunca se falla ni se liquida desde aquí.
  async function holdForMode(job) {
    const now = clock.now();
    await pool.query("UPDATE jobs SET attention = 1, next_run_at = ?, updated_at = ? WHERE id = ?", [at(5 * 60_000), now, job.id]);
    if (!job.attention) {
      await addEvent(pool, job.id, { type: "mode_mismatch_hold", actor: `worker:${workerId}`, detail: { jobMode: job.mode, providerMode: provider.mode }, now });
    }
  }

  async function handle(job, token) {
    if (job.status !== "queued" && job.mode !== provider.mode) return holdForMode(job);
    if (job.status === "queued") return sendJob(job, token);
    if (job.status === "polling") return pollJob(job);
    if (job.status === "downloading") return downloadJob(job);
  }

  // Procesa a lo sumo un trabajo. Devuelve true si había algo que hacer.
  async function tick() {
    const now = clock.now();
    await heartbeat(now);
    await recoverStuck(now);
    await applyJournal(now);
    const claimed = await claim(now);
    if (!claimed) {
      return false;
    }
    // Una descarga larga renueva su bloqueo para que otro worker no la tome a medias (tope: maxHoldMs).
    let renew = null;
    if (claimed.job.status === "downloading") {
      const startedAt = Date.now();
      renew = setInterval(() => {
        if (Date.now() - startedAt > cfg.maxHoldMs) {
          return;
        }
        pool.query("UPDATE jobs SET locked_until = ? WHERE id = ? AND locked_by = ? AND status = 'downloading'", [at(cfg.claimLockMs), claimed.job.id, claimed.token]).catch(() => {});
      }, Math.max(50, cfg.claimLockMs / 3));
      renew.unref?.();
    }
    try {
      await handle(claimed.job, claimed.token);
    } catch (error) {
      if (error instanceof Crash) {
        throw error;
      }
      console.error(`worker ${workerId}: ${error.message}`);
      await pool.query("UPDATE jobs SET next_run_at = ?, attention = 1 WHERE id = ? AND locked_by = ? AND status <> 'submitting'", [at(30_000), claimed.job.id, claimed.token]);
      await addEvent(pool, claimed.job.id, { type: "worker_error", actor: `worker:${workerId}`, detail: { message: String(error.message).slice(0, 300) }, now }).catch(() => {});
    } finally {
      clearInterval(renew);
      await pool.query("UPDATE jobs SET locked_by = NULL, locked_until = NULL WHERE id = ? AND locked_by = ? AND status <> 'submitting'", [claimed.job.id, claimed.token]);
    }
    return true;
  }

  async function drain(max = 100) {
    let count = 0;
    while (count < max && (await tick())) {
      count += 1;
    }
    return count;
  }

  function start(intervalMs = 1500) {
    if (timer) return;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await drain(10);
      } catch (error) {
        console.error(`worker ${workerId}: ${error.message}`);
      } finally {
        running = false;
      }
    };
    timer = setInterval(run, intervalMs);
    timer.unref?.();
    void run();
  }

  async function stop() {
    clearInterval(timer);
    timer = null;
    while (running) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  return { tick, drain, start, stop, workerId, applyJournal };
}

export async function workerHealth(pool) {
  const [beats] = await pool.query("SELECT worker_id, last_seen_at FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1");
  const [queue] = await pool.query("SELECT status, COUNT(*) AS total FROM jobs WHERE status IN ('queued','submitting','unverified','polling','downloading','partial') GROUP BY status");
  const last = beats[0] ? new Date(beats[0].last_seen_at) : null;
  return {
    lastSeenAt: last?.toISOString() ?? null,
    alive: Boolean(last && Date.now() - last.getTime() < 60_000),
    queue: Object.fromEntries(queue.map((row) => [row.status, Number(row.total)]))
  };
}
