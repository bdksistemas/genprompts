import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { models } from "../catalog.mjs";
import { makeSimPng } from "./sim-png.mjs";

// Proveedor SIMULADO: habla con la misma forma que APIMart (POST de creación, GET de tarea, descarga) pero no sale a
// ninguna red. El adaptador de verdad (adapters/apimart-image.mjs) es el que interpreta estas respuestas.
//
// Escenario por directiva en el prompt: [[sim:nombre]] o [[sim:nombre:arg]]. Sin directiva, camino feliz.
//   Envío : http_400 http_401 http_402 http_429 http_500 http_502 connection_refused malformed_200 ok_without_task_id
//           lose_response_accepted lose_response_not_accepted
//   Tarea : delay:N stuck vocab_a vocab_b unknown_status remote_failed_with_cost remote_failed_no_cost remote_failed_zero_cost
//           completed_no_images (en video: sin videos) partial:2of4 (solo imagen) url_expired_then_fresh url_expired_forever task_404
const directive = /\[\[sim:([a-z0-9_]+)(?::([a-z0-9]+))?\]\]/i;
const simHost = "https://sim.invalid";
const defaultPollPath = "/v1/tasks/{id}";
// Clip real y diminuto (2 s, 320×180) generado una vez con scripts/make-sim-clip.mjs: así sniff, descarga y reproducción se prueban con un MP4 de verdad.
const simClip = readFileSync(new URL("./fixtures/sim-clip.mp4", import.meta.url));
const autoSeconds = 30;
const longSideByResolution = { "1k": 1024, "2k": 2048, "4k": 2048 }; // ponytail: el simulador no genera más de 2048 px

export function parseDirective(prompt) {
  const match = directive.exec(String(prompt || ""));
  return match ? { name: match[1].toLowerCase(), arg: match[2] ?? null } : { name: "ok", arg: null };
}

function dimensions(payload) {
  const long = longSideByResolution[payload.resolution] ?? 1024;
  let ratio = [1, 1];
  const size = String(payload.size || "1:1");
  if (/^\d+:\d+$/.test(size)) {
    ratio = size.split(":").map(Number);
  } else if (/^\d+x\d+$/.test(size)) {
    ratio = size.split("x").map(Number);
  }
  const [w, h] = ratio;
  return w >= h
    ? { width: long, height: Math.max(8, Math.round((long * h) / w)) }
    : { width: Math.max(8, Math.round((long * w) / h)), height: long };
}

function jsonError(status, type, message) {
  return { httpStatus: status, bodyText: JSON.stringify({ error: { code: status, message, type } }) };
}

function networkError(code) {
  const error = new Error(`${code} (simulado)`);
  error.code = code;
  return error;
}

export function createSimTransport({ pool }) {
  const calls = { submit: 0, poll: 0, download: 0 };

  async function createTask(payload, scenario) {
    const taskId = `sim_task_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    await pool.query(
      `INSERT INTO sim_provider_tasks (task_id, scenario, payload, accepted_at, poll_count)
       VALUES (?, ?, ?, UTC_TIMESTAMP(3), 0)`,
      [taskId, JSON.stringify({ ...scenario, state: {} }), JSON.stringify(payload)]
    );
    return taskId;
  }

  async function submit(payload) {
    calls.submit += 1;
    const scenario = parseDirective(payload.prompt);
    const { name } = scenario;

    if (name === "connection_refused") throw networkError("ECONNREFUSED");
    if (name === "lose_response_not_accepted") throw networkError("ECONNRESET");
    if (name === "lose_response_accepted") {
      await createTask(payload, scenario); // la tarea EXISTE en el proveedor, pero el cliente no lo sabe
      throw networkError("ECONNRESET");
    }
    if (name === "http_400") return jsonError(400, "invalid_request_error", "Solicitud inválida (simulado).");
    if (name === "http_401") return jsonError(401, "authentication_error", "Clave inválida (simulado).");
    if (name === "http_402") return jsonError(402, "payment_required", "Saldo insuficiente (simulado).");
    if (name === "http_429") return jsonError(429, "rate_limit_error", "Demasiadas solicitudes (simulado).");
    if (name === "http_500") return { httpStatus: 500, bodyText: "Internal Server Error" };
    if (name === "http_502") return { httpStatus: 502, bodyText: "<html>Bad Gateway</html>" };
    if (name === "malformed_200") return { httpStatus: 200, bodyText: "<html>no es json</html>" };
    if (name === "ok_without_task_id") return { httpStatus: 200, bodyText: JSON.stringify({ code: 200, data: [] }) };

    const taskId = await createTask(payload, scenario);
    return { httpStatus: 200, bodyText: JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: taskId }] }) };
  }

  async function loadTask(taskId) {
    const [rows] = await pool.query("SELECT * FROM sim_provider_tasks WHERE task_id = ?", [taskId]);
    if (!rows.length) {
      return null;
    }
    const row = rows[0];
    const parse = (value) => (typeof value === "string" ? JSON.parse(value) : value);
    return { ...row, scenario: parse(row.scenario), payload: parse(row.payload) };
  }

  const urlFor = (taskId, index, version) => `${simHost}/img/${taskId}/${index}.png?v=${version}`;
  const videoUrlFor = (taskId, index, version) => `${simHost}/vid/${taskId}/${index}.mp4?v=${version}`;
  const videoModelOf = (payload) => models.find((model) => model.kind === "video" && model.remoteId === payload.model) ?? null;

  // Costo ficticio por segundo de salida: sale de la misma tarifa simulada que sembró la migración (null = no informado).
  async function simVideoCost(model, payload) {
    const [rows] = await pool.query("SELECT rule FROM rates WHERE id = ?", [`rate-sim-${model.id}`]);
    const rule = typeof rows[0]?.rule === "string" ? JSON.parse(rows[0].rule) : rows[0]?.rule;
    const perSecond = rule?.perSecond?.[String(payload.resolution).toLowerCase()];
    if (perSecond === undefined) return null;
    const seconds = Number(payload.duration) === -1 ? autoSeconds : Number(payload.duration);
    return Number((Number(perSecond) * seconds).toFixed(6));
  }

  async function getTask(taskId, { pollPath } = {}) {
    calls.poll += 1;
    calls.lastPollPath = pollPath ?? defaultPollPath;
    const task = await loadTask(taskId);
    const { name, arg, state } = task?.scenario ?? {};
    const videoModel = task ? videoModelOf(task.payload) : null;
    // Como la API real: cada modelo de video solo se consulta en SU ruta.
    const wrongPath = videoModel && (pollPath ?? defaultPollPath) !== videoModel.video.pollPath;
    if (!task || name === "task_404" || wrongPath) {
      return { httpStatus: 404, bodyText: JSON.stringify({ error: { code: 404, message: "Tarea no encontrada", type: "not_found" } }) };
    }

    const polls = task.poll_count + 1;
    await pool.query("UPDATE sim_provider_tasks SET poll_count = ? WHERE task_id = ?", [polls, taskId]);

    const wanted = videoModel ? 1 : Math.min(Number(task.payload.n) || 1, 4);
    const delay = name === "delay" ? Number(arg) || 1 : 1;
    const vocabA = name === "vocab_a";
    const wrap = (data) => ({ httpStatus: 200, bodyText: JSON.stringify({ code: 200, data: { id: taskId, ...data } }) });

    if (name === "stuck") {
      return wrap({ status: vocabA ? "in_progress" : "processing" });
    }
    if (name === "unknown_status" && polls === 1) {
      return wrap({ status: "warming_up" });
    }
    if (polls <= delay) {
      return wrap({ status: vocabA ? (polls === 1 ? "submitted" : "in_progress") : polls === 1 ? "pending" : "processing", progress: 10 });
    }

    if (name === "remote_failed_with_cost" || name === "remote_failed_no_cost" || name === "remote_failed_zero_cost") {
      return wrap({
        status: "failed",
        ...(name === "remote_failed_with_cost" ? { cost: 0.02, credits_cost: 0.2 } : {}),
        ...(name === "remote_failed_zero_cost" ? { cost: 0, credits_cost: 0 } : {}),
        error: { code: 500, message: "Falló la generación (simulado).", type: "server_error" }
      });
    }

    const available = name === "partial" ? Math.min(Number(String(arg).split("of")[0]) || 1, wanted) : wanted;
    const count = name === "completed_no_images" ? 0 : available;
    if (name === "url_expired_then_fresh" && state.staleVersion === undefined) {
      state.staleVersion = polls; // la primera entrega de URLs caducará antes de descargarse
      await pool.query("UPDATE sim_provider_tasks SET scenario = ? WHERE task_id = ?", [JSON.stringify({ ...task.scenario, state }), taskId]);
    }
    const expiresAt = Math.floor(Date.now() / 1000) + 24 * 3600;
    if (videoModel) {
      const videoCost = await simVideoCost(videoModel, task.payload);
      return wrap({
        status: "completed",
        progress: 100,
        result: { videos: Array.from({ length: count }, (_, index) => ({ url: [videoUrlFor(taskId, index, polls)], expires_at: expiresAt })) },
        ...(videoCost === null ? {} : { cost: videoCost, credits_cost: videoCost * 10 }),
        simulated: true
      });
    }
    const cost = Number((0.04 * wanted).toFixed(2));
    return wrap({
      status: "completed",
      progress: 100,
      result: { images: Array.from({ length: count }, (_, index) => ({ url: [urlFor(taskId, index, polls)], expires_at: expiresAt })) },
      cost,
      credits_cost: cost * 10,
      simulated: true
    });
  }

  async function download(url) {
    calls.download += 1;
    const match = /^https:\/\/sim\.invalid\/(img|vid)\/([^/]+)\/(\d+)\.(?:png|mp4)\?v=(\d+)$/.exec(url);
    if (!match) {
      throw Object.assign(new Error("URL no simulada."), { statusCode: 400 });
    }
    const [, folder, taskId, indexText, versionText] = match;
    const task = await loadTask(taskId);
    if (!task) {
      throw Object.assign(new Error("No existe."), { statusCode: 404 });
    }
    const { name, state } = task.scenario;
    if (name === "url_expired_forever") {
      throw Object.assign(new Error("Enlace vencido (simulado)."), { statusCode: 410 });
    }
    if (name === "url_expired_then_fresh" && Number(versionText) === state.staleVersion) {
      throw Object.assign(new Error("Enlace vencido (simulado)."), { statusCode: 403 });
    }
    if (folder === "vid") {
      return Readable.from([simClip]);
    }
    const seed = createHash("sha256").update(`${taskId}:${indexText}`).digest().readUInt16BE(0);
    const png = makeSimPng({ ...dimensions(task.payload), seed, label: `${taskId}#${indexText}` });
    return Readable.from([png]);
  }

  // Las referencias no salen del equipo en modo simulado: se les da una URL ficticia.
  const referenceUrl = (assetId) => `${simHost}/ref/${assetId}`;

  // costUnit "usd": el simulador reporta cost en USD (ficticio); creditUsd no aplica.
  return { name: "apimart", mode: "sim", costUnit: "usd", creditUsd: null, calls, submit, getTask, download, referenceUrl };
}
