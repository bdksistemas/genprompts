import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { assertDownloadUrl, guardedLookup } from "./net-guard.mjs";

// Proveedor REAL de APIMart (imagen). Misma interfaz que el simulador: { name, mode, costUnit, creditUsd, calls, submit, getTask, ... }.
// Regla central: submit() hace UN solo POST, sin reintentos y sin seguir redirecciones; ante la duda el worker lo marca
// «Envío por verificar» y jamás reenvía. La clave nunca viaja en un mensaje de error: se construyen mensajes propios.

const maxApiBodyBytes = 1_000_000;
const maxRedirects = 3;
const defaultTimeouts = { requestMs: 55_000, idleMs: 30_000, uploadMs: 60_000 }; // requestMs < postTimeoutMs (60 s) del worker

const isLoopbackHost = (hostname) => hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";

// Error con código de Node y mensaje propio (nunca el original: podría arrastrar cabeceras).
function netError(code) {
  const error = new Error(`Fallo de red con el proveedor (${code}).`);
  error.code = code;
  return error;
}

export function createLiveProvider({ pool, storage, config, baseUrl = "https://api.apimart.ai", allowLoopback = false, sleep, timeouts = {} }) {
  const base = new URL(baseUrl);
  const plainHttp = base.protocol === "http:";
  if (base.protocol !== "https:" && !(plainHttp && allowLoopback && isLoopbackHost(base.hostname))) {
    throw new Error("El proveedor real solo se conecta por https (http únicamente a loopback en pruebas).");
  }
  const transport = plainHttp ? http : https;
  const limits = { ...defaultTimeouts, ...timeouts };
  const calls = { submit: 0, poll: 0, download: 0 };

  // Una petición a la API: devuelve { httpStatus, bodyText } para CUALQUIER estado (3xx incluido) o lanza con .code.
  function request({ method, path, headers = {}, body, timeoutMs = limits.requestMs }) {
    return new Promise((resolve, reject) => {
      let finished = false;
      let timer;
      const settle = (action, value) => {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          action(value);
        }
      };
      const payload = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(body);
      let req;
      try {
        req = transport.request(
          {
            hostname: base.hostname,
            port: base.port || undefined,
            path,
            method,
            headers: {
              accept: "application/json",
              ...headers,
              authorization: `Bearer ${config.apiKey}`,
              ...(payload ? { "content-length": payload.length } : {})
            }
          },
          (res) => {
            const chunks = [];
            let size = 0;
            res.on("data", (chunk) => {
              size += chunk.length;
              if (size > maxApiBodyBytes) {
                settle(reject, netError("EBODY"));
                req.destroy();
                return;
              }
              chunks.push(chunk);
            });
            res.on("end", () => settle(resolve, { httpStatus: res.statusCode, bodyText: Buffer.concat(chunks).toString("utf8") }));
            res.on("error", () => settle(reject, netError("ECONNRESET")));
            res.on("close", () => {
              if (!res.complete) {
                settle(reject, netError("ECONNRESET"));
              }
            });
          }
        );
      } catch {
        settle(reject, netError("EREQUEST"));
        return;
      }
      timer = setTimeout(() => {
        settle(reject, netError("ETIMEDOUT"));
        req.destroy();
      }, timeoutMs);
      req.on("error", (error) => settle(reject, netError(typeof error.code === "string" ? error.code : "ENETWORK")));
      req.end(payload ?? undefined);
    });
  }

  async function submit(body, ctx = {}) {
    calls.submit += 1;
    const path = ctx.path ?? "/v1/images/generations";
    return request({
      method: "POST",
      path,
      headers: { "content-type": "application/json", ...(ctx.idempotencyKey ? { "idempotency-key": ctx.idempotencyKey } : {}) },
      body: JSON.stringify(body)
    });
  }

  async function getTask(taskId, ctx = {}) {
    calls.poll += 1;
    const template = ctx.pollPath ?? "/v1/tasks/{id}";
    const path = template.replace("{id}", encodeURIComponent(taskId));
    return request({ method: "GET", path: `${path}${path.includes("?") ? "&" : "?"}language=es` });
  }

  // Un GET de descarga sin Authorization; devuelve la respuesta (stream) sin leerla. Timeout de inactividad del socket.
  function fetchOnce(target) {
    return new Promise((resolve, reject) => {
      const req = (target.protocol === "http:" ? http : https).request(
        {
          hostname: target.hostname.replace(/^\[|\]$/g, ""),
          port: target.port || undefined,
          path: `${target.pathname}${target.search}`,
          method: "GET",
          headers: { accept: "*/*" },
          lookup: guardedLookup({ allowLoopback })
        },
        resolve
      );
      req.setTimeout(limits.idleMs, () => req.destroy(netError("ETIMEDOUT")));
      req.on("error", (error) => reject(error.code === "SSRF_BLOCKED" ? error : netError(typeof error.code === "string" ? error.code : "ENETWORK")));
      req.end();
    });
  }

  // Descarga con la lista de hosts aplicada a la URL inicial y a CADA redirección (máx. 3). Devuelve el stream de la respuesta.
  async function download(url) {
    calls.download += 1;
    let current = url;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const target = assertDownloadUrl(current, { allowedHosts: config.resultHosts, allowLoopback });
      const res = await fetchOnce(target);
      const status = res.statusCode;
      if (status >= 200 && status < 300) {
        return res;
      }
      res.resume();
      const location = res.headers.location;
      if (status >= 300 && status < 400 && location) {
        if (hop === maxRedirects) {
          throw Object.assign(new Error("Demasiadas redirecciones en la descarga."), { code: "SSRF_BLOCKED" });
        }
        current = new URL(location, target).toString();
        continue;
      }
      throw Object.assign(new Error(`La descarga respondió HTTP ${status}.`), { statusCode: status });
    }
    throw Object.assign(new Error("Demasiadas redirecciones en la descarga."), { code: "SSRF_BLOCKED" });
  }

  // Referencias de imagen: el proveedor pide URL pública. Se sube el archivo (no es un cobro; se puede reintentar)
  // y se guarda en provider_uploads por contenido. Reintenta hasta 2 veces SOLO ante red/5xx; todo acotado a uploadMs.
  const wait = sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const retryDelays = [1000, 3000];
  const retention = 3;
  const extensionByMime = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
  const isTransient = (error) => error.transient === true || (typeof error.code === "string" && !["EBODY", "UPLOAD_FAILED"].includes(error.code));

  function uploadFailure(message) {
    return Object.assign(new Error(`No se pudo subir la referencia: ${String(message).slice(0, 500)}`), { code: "UPLOAD_FAILED" });
  }

  async function uploadOnce(file, deadline) {
    const boundary = `----bdk${randomBytes(12).toString("hex")}`;
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.mime}\r\n\r\n`;
    const reply = await request({
      method: "POST",
      path: `/v1/uploads/images?retention_days=${retention}`,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      body: Buffer.concat([Buffer.from(head), file.data, Buffer.from(`\r\n--${boundary}--\r\n`)]),
      timeoutMs: Math.max(1, Math.min(limits.requestMs, deadline - Date.now()))
    });
    if (reply.httpStatus >= 500) {
      throw Object.assign(uploadFailure(`HTTP ${reply.httpStatus}`), { transient: true });
    }
    let data = null;
    try {
      data = JSON.parse(reply.bodyText);
    } catch {
      // se informa abajo
    }
    if (reply.httpStatus !== 200 || !data || typeof data !== "object") {
      throw uploadFailure(data?.error?.message ?? `respuesta inesperada (HTTP ${reply.httpStatus})`);
    }
    if (typeof data.url !== "string" || !/^https:\/\//.test(data.url) || data.url.length > 1000) {
      throw uploadFailure("la respuesta no trae una url https válida");
    }
    // expires_at debería ser Unix en segundos; si viene en ms se respeta, y NUNCA se cree más allá de hoy + la retención pedida.
    const raw = Number(data.expires_at);
    const ms = raw > 1e11 ? raw : raw * 1000;
    const expiresAt = Number.isFinite(ms) && ms > 0 ? Math.min(ms, Date.now() + retention * 86_400_000) : Date.now();
    return { url: data.url, expiresAt: new Date(expiresAt) };
  }

  async function referenceUrl(assetId) {
    const [rows] = await pool.query("SELECT storage_key, sha256, mime FROM assets WHERE id = ?", [assetId]);
    if (!rows.length) {
      throw uploadFailure("el asset de referencia no existe");
    }
    const { storage_key: storageKey, sha256, mime } = rows[0];
    const [cached] = await pool.query(
      "SELECT remote_url FROM provider_uploads WHERE asset_sha256 = ? AND retention_days = ? AND expires_at > ?",
      [sha256, retention, new Date(Date.now() + 3600_000)]
    );
    if (cached.length) {
      return cached[0].remote_url;
    }
    const deadline = Date.now() + limits.uploadMs;
    const file = { name: `${sha256.slice(0, 16)}.${extensionByMime[mime] ?? "bin"}`, mime, data: await readFile(storage.absolute(storageKey)) };
    let uploaded;
    for (let attempt = 0; ; attempt += 1) {
      try {
        uploaded = await uploadOnce(file, deadline);
        break;
      } catch (error) {
        const retry = isTransient(error) && attempt < retryDelays.length && Date.now() + retryDelays[attempt] < deadline;
        if (!retry) {
          throw error.code === "UPLOAD_FAILED" ? error : uploadFailure(`error de red (${error.code ?? "desconocido"})`);
        }
        await wait(retryDelays[attempt]);
      }
    }
    await pool.query(
      `INSERT INTO provider_uploads (asset_sha256, retention_days, remote_url, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE remote_url = VALUES(remote_url), expires_at = VALUES(expires_at), created_at = VALUES(created_at)`,
      [sha256, retention, uploaded.url, uploaded.expiresAt, new Date()]
    );
    return uploaded.url;
  }

  return {
    name: "apimart",
    mode: "live",
    costUnit: config.costUnit,
    creditUsd: config.creditUsd,
    calls,
    submit,
    getTask,
    download,
    referenceUrl
  };
}
