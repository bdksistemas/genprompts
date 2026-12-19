import { createHash } from "node:crypto";

// Adaptador PURO de imagen APIMart: arma el cuerpo y entiende las respuestas. No hace red.
// Contrato: docs/proveedores.md. Lo que la documentación no aclara se tolera y queda registrado, nunca se inventa.

export function buildRequest(model, params, prompt, referenceUrls = []) {
  const body = {
    model: model.remoteId,
    prompt,
    size: params.size,
    resolution: params.resolution,
    quality: params.quality,
    n: params.n,
    output_format: params.outputFormat
  };
  if (referenceUrls.length) {
    body.image_urls = referenceUrls;
  }
  return body;
}

export const requestHash = (body) => createHash("sha256").update(JSON.stringify(body)).digest("hex");

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

const definitiveRejections = new Set([400, 401, 402, 403, 429]);

// Resultado del POST de creación:
//   accepted  -> hay al menos un task_id
//   rejected  -> el proveedor dijo NO con cuerpo de error propio (seguro: no se creó nada)
//   ambiguous -> 5xx, redirecciones, cuerpo ilegible, 200 sin task_id: pudo haberse aceptado. NUNCA se reenvía.
export function parseSubmit(httpStatus, bodyText) {
  const body = parseJson(bodyText);

  if (httpStatus === 200 && body) {
    const rows = Array.isArray(body.data) ? body.data : [];
    const taskIds = rows.map((row) => row?.task_id).filter((id) => typeof id === "string" && id);
    if (taskIds.length) {
      return { outcome: "accepted", taskIds };
    }
    return { outcome: "ambiguous", reason: "El proveedor respondió 200 sin task_id." };
  }

  if (definitiveRejections.has(httpStatus) && body?.error && typeof body.error === "object") {
    return {
      outcome: "rejected",
      httpStatus,
      code: String(body.error.type || body.error.code || httpStatus),
      message: String(body.error.message || "Rechazado por el proveedor.").slice(0, 500),
      retryAfter: null
    };
  }

  return { outcome: "ambiguous", reason: `Respuesta no concluyente (HTTP ${httpStatus}).` };
}

// El proveedor documenta dos vocabularios que no coinciden; se aceptan ambos.
const statusMap = {
  submitted: "accepted", pending: "accepted", queued: "accepted",
  in_progress: "running", processing: "running", running: "running",
  completed: "completed", succeeded: "completed", success: "completed",
  failed: "failed", error: "failed",
  cancelled: "cancelled", canceled: "cancelled"
};

function flattenUrls(value) {
  if (typeof value === "string") {
    return [value];
  }
  return Array.isArray(value) ? value.flatMap(flattenUrls) : [];
}

// Solo números finitos o decimales en texto simples: "" , "  ", "0x10" o "1e3" NO son cero, son desconocido (null).
function numberOrNull(value) {
  const number = typeof value === "string" ? (/^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : Number.NaN) : value;
  return typeof number === "number" && Number.isFinite(number) && number >= 0 ? number : null;
}

// Resultado del GET de tarea. status "unknown" = vocabulario nuevo: no es terminal, se registra y se sigue sondeando.
// pickOutputs(data, body) extrae las salidas según el tipo de resultado (imágenes o videos).
export function parseTaskBody(httpStatus, bodyText, pickOutputs) {
  if (httpStatus === 404) {
    return { kind: "not_found" };
  }
  const body = parseJson(bodyText);
  if (httpStatus !== 200 || !body) {
    return { kind: "transient", httpStatus };
  }

  const data = body.data && typeof body.data === "object" && !Array.isArray(body.data) ? body.data : body;
  const raw = typeof data.status === "string" ? data.status : "";
  const status = statusMap[raw.toLowerCase()] ?? "unknown";


  return {
    kind: "task",
    status,
    raw,
    progress: numberOrNull(data.progress),
    outputs: pickOutputs(data),
    // Costo reportado por el proveedor; null = no lo informó (NO es cero).
    cost: numberOrNull(data.cost ?? body.cost),
    credits: numberOrNull(data.credits_cost ?? body.credits_cost),
    error: data.error && typeof data.error === "object"
      ? { code: String(data.error.type || data.error.code || ""), message: String(data.error.message || "").slice(0, 500) }
      : null
  };
}

// Salidas de un resultado: lista `result[key]` de ítems con `url` (texto o arreglo) y `expires_at` opcional.
export const pickResultUrls = (key) => (data) => {
  const items = Array.isArray(data.result?.[key]) ? data.result[key] : [];
  return items.flatMap((item) =>
    flattenUrls(item?.url ?? item).map((url) => ({
      url,
      expiresAt: numberOrNull(item?.expires_at ?? data.result?.expires_at ?? data.expires_at)
    }))
  );
};

export const parseTask = (httpStatus, bodyText) => parseTaskBody(httpStatus, bodyText, pickResultUrls("images"));
