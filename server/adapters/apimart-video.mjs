import { parseSubmit, parseTaskBody, pickResultUrls, requestHash } from "./apimart-image.mjs";

// Adaptador PURO de video APIMart: traduce parámetros y referencias validados al cuerpo de cada familia de modelo.
// Contrato campo por campo: docs/proveedores.md, sección Video. Los campos sin uso NO se envían (ni null).
// Las reglas (qué combinaciones son válidas) viven en video-rules.mjs; aquí solo se traduce.
export { parseSubmit, requestHash };

const urlsOf = (refs, role) => refs.filter((ref) => ref.role === role).map((ref) => ref.url);
const firstOf = (refs, role) => refs.find((ref) => ref.role === role)?.url;

function put(body, key, value) {
  if (Array.isArray(value) ? value.length : value !== undefined) {
    body[key] = value;
  }
}

const translators = {
  seedance(model, params, prompt, refs) {
    const body = {
      model: model.remoteId, prompt, size: params.aspect, resolution: params.resolution,
      duration: params.duration, generate_audio: params.audio, watermark: false
    };
    if (firstOf(refs, "first_frame") || firstOf(refs, "last_frame")) {
      body.image_with_roles = refs
        .filter((ref) => ["first_frame", "last_frame", "reference_image"].includes(ref.role))
        .map((ref) => ({ url: ref.url, role: ref.role }));
    } else {
      put(body, "image_urls", urlsOf(refs, "reference_image"));
    }
    put(body, "video_urls", urlsOf(refs, "reference_video"));
    put(body, "audio_urls", urlsOf(refs, "reference_audio"));
    return body;
  },

  veo(model, params, prompt, refs) {
    const body = {
      model: model.remoteId, prompt, duration: params.duration, aspect_ratio: params.aspect,
      resolution: params.resolution === "4k" ? "4K" : params.resolution, generate_audio: params.audio
    };
    put(body, "first_frame_image", firstOf(refs, "first_frame"));
    put(body, "last_frame_image", firstOf(refs, "last_frame"));
    return body;
  },

  // Sin generation_type: el proveedor elige el modo según lo que se adjunte (decisión del spec).
  muse(model, params, prompt, refs) {
    const body = {
      model: model.remoteId, prompt, aspect_ratio: params.aspect, duration: params.duration,
      resolution: params.resolution, generate_audio: params.audio
    };
    put(body, "first_frame_image", firstOf(refs, "first_frame"));
    put(body, "last_frame_image", firstOf(refs, "last_frame"));
    put(body, "image_urls", urlsOf(refs, "reference_image"));
    put(body, "video_urls", urlsOf(refs, "reference_video"));
    put(body, "audio_urls", urlsOf(refs, "reference_audio"));
    return body;
  },

  // Kling: el audio de salida siempre se genera (sin campo); con fotogramas la proporción la fija el primero.
  kling(model, params, prompt, refs) {
    const body = { model: model.remoteId, prompt, duration: params.duration, resolution: params.resolution };
    const hasFrames = Boolean(firstOf(refs, "first_frame") || firstOf(refs, "last_frame"));
    if (!hasFrames) {
      body.aspect_ratio = params.aspect;
    }
    put(body, "first_frame_image", firstOf(refs, "first_frame"));
    put(body, "last_frame_image", firstOf(refs, "last_frame"));
    put(body, "image_urls", urlsOf(refs, "reference_image"));
    put(body, "video_urls", urlsOf(refs, "reference_video"));
    put(body, "audio_urls", urlsOf(refs, "reference_audio"));
    if (refs.some((ref) => ref.role.startsWith("reference_"))) {
      body.omni_reference_task_type = "reference";
    }
    return body;
  }
};

// refs: [{ role, url }] con URLs ya públicas (la subida a APIMart es de una etapa posterior).
export function buildRequest(model, params, prompt, refs = []) {
  const translate = translators[model.payload];
  if (!translate) {
    throw new Error(`Sin traductor de video para "${model.payload}".`);
  }
  return translate(model, params, prompt, refs);
}

export const parseTask = (httpStatus, bodyText) => parseTaskBody(httpStatus, bodyText, pickResultUrls("videos"));
