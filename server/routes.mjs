import { pipeline } from "node:stream/promises";
import { contentDisposition, getAsset, listAssets, safeFileName, uploadAsset } from "./assets.mjs";
import { goals, publicModels, recommend } from "./catalog.mjs";
import { costSummary, getUsdMxn, listBudgets, saveBudget, setManualRate, setUsdMxn } from "./costs.mjs";
import { recommendModels } from "./director.mjs";
import { createHttpError } from "./http-error.mjs";
import { listImages, listPresets, savePreset, saveVariant } from "./images.mjs";
import { cancelJob, createJob, getJob, listJobs, pollNow, reconcileJob, recoverJob, resolveJob } from "./jobs.mjs";
import { modeInfo } from "./providers/index.mjs";
import { createQuote } from "./quotes.mjs";
import { createVideoQuote } from "./video-quotes.mjs";
import { parseRange } from "./storage.mjs";
import { listTakes, setApproval } from "./takes.mjs";
import { workerHealth } from "./worker.mjs";

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return "referencia";
  }
}

// Rutas de producción de imágenes. Devuelve true si atendió la solicitud.
export function createRoutes({ pool, storage, provider, readJson, sendJson, sendError, responseHeaders, maxUploadBytes, maxUploadVideoBytes = 200 * 1024 * 1024, askClaude, pickModel }) {
  const maxAudioBytes = 15 * 1024 * 1024;
  const guard = (handler) => async (...args) => {
    try {
      await handler(...args);
    } catch (error) {
      sendError(args[1], error, "No se pudo completar la operación.");
    }
  };

  async function serveAsset(request, response, assetId, attachment) {
    const asset = await getAsset(pool, assetId);
    const size = await storage.fileSize(asset.storageKey);
    const etag = `"${asset.sha256}"`;
    const ifRange = request.headers["if-range"];
    const range = ifRange && ifRange !== etag ? { kind: "full" } : parseRange(request.headers.range, size);
    const name = safeFileName(asset.name);
    const headers = responseHeaders({
      "Content-Type": asset.mime,
      ETag: etag,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=31536000, immutable",
      "Content-Disposition": contentDisposition(name, attachment),
      ...(asset.simulated ? { "X-Simulated": "true" } : {})
    });

    if (range.kind === "unsatisfiable") {
      response.writeHead(416, { ...headers, "Content-Range": `bytes */${size}`, "Content-Length": 0 });
      response.end();
      return;
    }
    const partial = range.kind === "partial";
    const length = partial ? range.end - range.start + 1 : size;
    response.writeHead(partial ? 206 : 200, {
      ...headers,
      "Content-Length": length,
      ...(partial ? { "Content-Range": `bytes ${range.start}-${range.end}/${size}` } : {})
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    await pipeline(storage.openFile(asset.storageKey, partial ? range : undefined), response).catch(() => {});
  }

  return async function route(request, response, url) {
    const { pathname, searchParams } = url;
    const method = request.method;
    let match;

    if (method === "GET" && pathname === "/api/worker/health") {
      await guard(async () => sendJson(response, 200, { ...modeInfo(), ...(await workerHealth(pool)) }))(request, response);
      return true;
    }
    if (method === "GET" && pathname === "/api/models") {
      sendJson(response, 200, { models: publicModels(searchParams.get("kind") || undefined), goals, ...modeInfo() });
      return true;
    }
    if (method === "POST" && pathname === "/api/models/recommend") {
      await guard(async () => sendJson(response, 200, recommend(await readJson(request))))(request, response);
      return true;
    }
    if (method === "GET" && pathname === "/api/images") {
      await guard(async () => sendJson(response, 200, await listImages(pool, {
        brandId: searchParams.get("brandId"), projectId: searchParams.get("projectId") || undefined,
        limit: searchParams.get("limit"), before: searchParams.get("before")
      })))(request, response);
      return true;
    }
    if (method === "PUT" && (match = pathname.match(/^\/api\/variants\/([^/]+)$/))) {
      await guard(async () => sendJson(response, 200, await saveVariant(pool, decodeURIComponent(match[1]), await readJson(request))))(request, response);
      return true;
    }
    if (method === "GET" && pathname === "/api/presets") {
      await guard(async () => sendJson(response, 200, { presets: await listPresets(pool, searchParams.get("brandId")) }))(request, response);
      return true;
    }
    if (method === "PUT" && (match = pathname.match(/^\/api\/presets\/([^/]+)$/))) {
      await guard(async () => sendJson(response, 200, await savePreset(pool, decodeURIComponent(match[1]), await readJson(request))))(request, response);
      return true;
    }

    // --- medios ---
    if (method === "POST" && pathname === "/api/assets") {
      await guard(async () => {
        const declared = /^(image|video|audio)\//i.exec(request.headers["content-type"] || "");
        if (!declared) {
          throw createHttpError(415, "Sube el archivo como cuerpo binario con Content-Type image/*, video/* o audio/*.");
        }
        const kind = declared[1].toLowerCase();
        const limit = kind === "video" ? maxUploadVideoBytes : kind === "audio" ? maxAudioBytes : maxUploadBytes;
        const length = Number(request.headers["content-length"]);
        if (!Number.isFinite(length) || length <= 0) {
          throw createHttpError(411, "Falta Content-Length.");
        }
        if (length > limit) {
          throw createHttpError(413, `El archivo excede ${Math.round(limit / 1048576)} MB.`);
        }
        const asset = await uploadAsset(pool, storage, {
          brandId: searchParams.get("brandId"), projectId: searchParams.get("projectId") || undefined,
          name: safeDecode(request.headers["x-file-name"] || "referencia"), stream: request, maxBytes: limit, kinds: [kind]
        });
        sendJson(response, 201, asset);
      })(request, response);
      return true;
    }
    if (method === "GET" && pathname === "/api/assets") {
      await guard(async () => sendJson(response, 200, await listAssets(pool, {
        brandId: searchParams.get("brandId"), projectId: searchParams.get("projectId") || undefined,
        mediaKind: searchParams.get("mediaKind") || undefined, limit: searchParams.get("limit"), before: searchParams.get("before") || undefined
      })))(request, response);
      return true;
    }
    if ((method === "GET" || method === "HEAD") && (match = pathname.match(/^\/api\/assets\/([^/]+)\/(content|download)$/))) {
      await guard(() => serveAsset(request, response, decodeURIComponent(match[1]), match[2] === "download"))(request, response);
      return true;
    }
    if (method === "GET" && (match = pathname.match(/^\/api\/assets\/([^/]+)$/))) {
      await guard(async () => {
        const { storageKey, ...asset } = await getAsset(pool, decodeURIComponent(match[1]));
        sendJson(response, 200, asset);
      })(request, response);
      return true;
    }

    // --- cotizaciones y trabajos ---
    if (method === "POST" && pathname === "/api/quotes") {
      await guard(async () => {
        const body = await readJson(request);
        const quote = body?.sceneId ? createVideoQuote : createQuote;
        sendJson(response, 201, await quote(pool, body, { mode: modeInfo().mode }));
      })(request, response);
      return true;
    }
    if (method === "POST" && pathname === "/api/jobs") {
      await guard(async () => {
        const body = await readJson(request);
        const { job, replay } = await createJob(pool, { ...body, idempotencyKey: request.headers["idempotency-key"] }, { mode: modeInfo().mode });
        sendJson(response, replay ? 200 : 202, { job, replay });
      })(request, response);
      return true;
    }
    if (method === "GET" && pathname === "/api/jobs") {
      await guard(async () => sendJson(response, 200, await listJobs(pool, {
        status: searchParams.get("status") || undefined, brandId: searchParams.get("brandId") || undefined,
        imageId: searchParams.get("imageId") || undefined, sceneId: searchParams.get("sceneId") || undefined, limit: searchParams.get("limit"), before: searchParams.get("before")
      })))(request, response);
      return true;
    }
    if (method === "GET" && (match = pathname.match(/^\/api\/jobs\/([^/]+)$/))) {
      await guard(async () => sendJson(response, 200, await getJob(pool, decodeURIComponent(match[1]))))(request, response);
      return true;
    }
    if (method === "POST" && (match = pathname.match(/^\/api\/jobs\/([^/]+)\/(cancel|reconcile|resolve|recover|poll)$/))) {
      await guard(async () => {
        const id = decodeURIComponent(match[1]);
        const action = match[2];
        if (action === "cancel") return sendJson(response, 200, await cancelJob(pool, id));
        if (action === "recover") return sendJson(response, 200, await recoverJob(pool, id));
        if (action === "poll") return sendJson(response, 200, await pollNow(pool, id));
        const body = await readJson(request);
        if (action === "reconcile") return sendJson(response, 200, await reconcileJob(pool, provider, id, body));
        return sendJson(response, 200, await resolveJob(pool, id, body));
      })(request, response);
      return true;
    }

    // --- Lía director: solo propone; no crea cotizaciones, trabajos ni costos y no guarda la respuesta ---
    if (method === "POST" && pathname === "/api/director/recommend") {
      await guard(async () => {
        const body = (await readJson(request)) ?? {};
        const idOk = (value) => /^[A-Za-z0-9_-]{1,100}$/.test(String(value ?? ""));
        let scenes;
        if (idOk(body.sceneId)) {
          [scenes] = await pool.query("SELECT * FROM scenes WHERE id = ?", [body.sceneId]);
        } else if (idOk(body.videoId)) {
          [scenes] = await pool.query("SELECT * FROM scenes WHERE video_id = ? ORDER BY position, created_at, id", [body.videoId]);
        } else {
          throw createHttpError(400, "Indica sceneId o videoId.");
        }
        if (!scenes.length) {
          throw createHttpError(404, "No hay escenas que recomendar.");
        }
        sendJson(response, 200, await recommendModels({ scenes, askClaude, model: pickModel(body.model) }));
      })(request, response);
      return true;
    }

    // --- tomas de video ---
    if (method === "GET" && (match = pathname.match(/^\/api\/scenes\/([^/]+)\/takes$/))) {
      await guard(async () => sendJson(response, 200, await listTakes(pool, decodeURIComponent(match[1]))))(request, response);
      return true;
    }
    if (method === "POST" && (match = pathname.match(/^\/api\/takes\/([^/]+)\/approve$/))) {
      await guard(async () => sendJson(response, 200, { take: await setApproval(pool, decodeURIComponent(match[1]), (await readJson(request))?.approved) }))(request, response);
      return true;
    }

    // --- costos ---
    if (method === "GET" && pathname === "/api/costs/summary") {
      await guard(async () => {
        const brandId = searchParams.get("brandId");
        if (!brandId) throw createHttpError(400, 'Falta "brandId".');
        sendJson(response, 200, { summary: await costSummary(pool, { brandId, projectId: searchParams.get("projectId") || undefined }) });
      })(request, response);
      return true;
    }
    if (method === "GET" && pathname === "/api/settings/usd-mxn") {
      await guard(async () => sendJson(response, 200, { usdMxn: await getUsdMxn(pool) }))(request, response);
      return true;
    }
    if (method === "PUT" && pathname === "/api/settings/usd-mxn") {
      await guard(async () => sendJson(response, 200, { usdMxn: await setUsdMxn(pool, await readJson(request)) }))(request, response);
      return true;
    }
    if (method === "GET" && pathname === "/api/budgets") {
      await guard(async () => sendJson(response, 200, { budgets: await listBudgets(pool) }))(request, response);
      return true;
    }
    if (method === "PUT" && pathname === "/api/budgets") {
      await guard(async () => sendJson(response, 200, await saveBudget(pool, await readJson(request))))(request, response);
      return true;
    }
    if (method === "PUT" && (match = pathname.match(/^\/api\/rates\/([^/]+)$/))) {
      await guard(async () => sendJson(response, 200, await setManualRate(pool, decodeURIComponent(match[1]), await readJson(request))))(request, response);
      return true;
    }
    // Panel del proveedor SIMULADO (solo existe en modo simulado): sirve para probar la conciliación con ID manual.
    if (method === "GET" && pathname === "/api/sim/tasks" && provider.mode === "sim") {
      await guard(async () => {
        const [rows] = await pool.query("SELECT task_id, accepted_at, poll_count FROM sim_provider_tasks ORDER BY accepted_at DESC LIMIT 30");
        sendJson(response, 200, { tasks: rows.map((row) => ({ taskId: row.task_id, acceptedAt: row.accepted_at.toISOString(), polls: row.poll_count })) });
      })(request, response);
      return true;
    }
    return false;
  };
}
