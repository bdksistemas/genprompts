import { createHttpError } from "./http-error.mjs";
import { videoModels } from "./video-profiles.mjs";
import { explainVideoFit } from "./video-rules.mjs";

// Catálogo versionado de modelos de PRODUCCIÓN (distinto del "estilo de redacción del prompt" de la UI).
// Cada cotización copia catalogVersion. Para cambiar un valor o añadir un modelo: editar aquí y subir la versión.
// Fuente de los datos del proveedor: docs/proveedores.md (leído 2026-12-18).
export const catalogVersion = "2026-12-18.2";

const imageAspects = [
  "auto", "1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "3:1", "1:3", "21:9", "9:21"
];

export const goals = {
  general: "Imagen desde texto",
  reference_edit: "Editar o variar con referencias",
  exact_text: "Texto exacto dentro de la imagen",
  product: "Producto",
  portrait: "Retrato de persona",
  background_only: "Solo fondo (el logo y el texto se componen encima)",
  short_clip: "Clip corto de video",
  video_with_audio: "Video con audio",
  image_to_video: "Imagen a video",
  text_to_video: "Texto a video",
  first_frame: "Video desde un primer fotograma",
  multi_reference: "Video con varias referencias (imágenes, video o audio)"
};

export const models = [
  {
    id: "gpt-image-2",
    label: "GPT Image 2",
    kind: "image",
    provider: "apimart",
    remoteId: "gpt-image-2-official",
    remoteIdVerified: false, // el documento de requisitos decía "gpt-image-2"; la ficha usa "-official". Confirmar en la cuenta.
    livePermitted: true, // único modelo con adaptador y transporte real (Etapa 1 real); el resto se niega en modo live
    status: "enabled",
    adapter: "apimart-image",
    promptStyle: "generic",
    capabilities: { textToImage: true, referenceEdit: true, maxReferences: 16, maxN: 4 },
    params: {
      size: imageAspects,
      resolution: ["1k", "2k", "4k"],
      quality: ["auto", "low", "medium", "high"],
      outputFormat: ["png", "jpeg", "webp"]
    },
    defaults: { size: "1:1", resolution: "1k", quality: "auto", n: 1, outputFormat: "png" },
    // Puntaje 0-3 solo donde hay base. Sin evaluar = 1 ("sin evaluar"). Criterio editable por el operador.
    strengths: {
      reference_edit: { score: 3, basis: "La ficha documenta imagen→imagen con hasta 16 referencias." },
      general: { score: 2, basis: "La ficha documenta texto→imagen." }
    },
    docUrl: "https://docs.apimart.ai/es/api-reference/images/gpt-image-2/official.md",
    verifiedAt: "2026-12-18"
  },
  {
    id: "veo3.1-lite",
    label: "Veo 3.1 Lite",
    kind: "video",
    provider: "apimart",
    remoteId: "veo3.1-lite",
    remoteIdVerified: false,
    status: "unverified",
    adapter: null,
    promptStyle: "veo",
    capabilities: { textToVideo: true, fixedSeconds: 8, referenceEdit: false },
    params: { aspect_ratio: ["16:9", "9:16"], resolution: ["720p", "1080p", "4k"] },
    strengths: {},
    docUrl: "https://docs.apimart.ai/es/api-reference/videos/veo3/generation.md",
    verifiedAt: "2026-12-18"
  }
  ,...videoModels
];

export function getModel(id) {
  return models.find((model) => model.id === id);
}

// Lo que ve la interfaz: sin campos internos.
export function publicModels(kind) {
  return models
    .filter((model) => !kind || model.kind === kind)
    .map(({ id, label, kind: modelKind, remoteIdVerified, livePermitted, status, adapter, promptStyle, capabilities, params, defaults, docUrl, verifiedAt, video, payload }) => ({
      id, label, kind: modelKind, remoteIdVerified, livePermitted: Boolean(livePermitted), status, producible: Boolean(adapter), promptStyle,
      capabilities, params, defaults: defaults ?? null, docUrl, verifiedAt, video: video ?? null, payload: payload ?? null
    }));
}

// Relación de aspecto ("4:5") más cercana de las permitidas para un tamaño de entrega en píxeles.
export function nearestAspect(width, height, allowed) {
  const target = width / height;
  let best = null;
  for (const aspect of allowed) {
    const [w, h] = aspect.split(":").map(Number);
    if (!w || !h) {
      continue;
    }
    const distance = Math.abs(Math.log((w / h) / target));
    if (!best || distance < best.distance) {
      best = { aspect, distance };
    }
  }
  return best?.aspect ?? "1:1";
}

// Valida y normaliza parámetros contra el modelo. Un parámetro incompatible se rechaza (422) ANTES de reservar dinero.
export function normalizeParams(model, raw = {}, referenceCount = 0) {
  if (!model || model.kind !== "image" || !model.adapter) {
    throw createHttpError(422, "Ese modelo no tiene adaptador de producción.");
  }
  const problems = [];
  const value = { ...model.defaults, ...Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined && v !== null && v !== "")) };

  for (const key of ["size", "resolution", "quality", "outputFormat"]) {
    if (!model.params[key].includes(value[key])) {
      problems.push(`"${key}" = ${JSON.stringify(value[key])} no es válido (${model.params[key].join(", ")}).`);
    }
  }
  const n = Number(value.n);
  if (!Number.isInteger(n) || n < 1 || n > model.capabilities.maxN) {
    problems.push(`"n" debe ser un entero de 1 a ${model.capabilities.maxN}.`);
  }
  if (referenceCount > model.capabilities.maxReferences) {
    problems.push(`Máximo ${model.capabilities.maxReferences} referencias (se enviaron ${referenceCount}).`);
  }
  if (problems.length) {
    throw createHttpError(422, `Parámetros incompatibles con ${model.label}: ${problems.join(" ")}`);
  }
  return { size: value.size, resolution: value.resolution, quality: value.quality, n, outputFormat: value.outputFormat };
}

// Recomendador por reglas, sin IA y explicable. SOLO sugiere: el modelo elegido es explícito y va en la cotización.
//   1) filtros duros por capacidades (con el motivo de cada exclusión)
//   2) puntaje 0-3 por objetivo (strengths); sin evaluar = 1
//   3) desempate: modelo verificado primero
export function recommend({ kind = "image", goal = "general", needs = {} } = {}) {
  const ranked = [];
  const excluded = [];

  for (const model of models.filter((item) => item.kind === kind)) {
    const reasons = [];
    if (!model.adapter) {
      reasons.push("Sin adaptador de producción todavía (solo sirve para redactar prompts).");
    }
    if (model.adapter && model.kind === "video") {
      reasons.push(...explainVideoFit(model, needs));
    } else if (model.adapter) {
      if (Number(needs.references) > model.capabilities.maxReferences) {
        reasons.push(`Admite máximo ${model.capabilities.maxReferences} referencias.`);
      }
      if (Number(needs.references) > 0 && !model.capabilities.referenceEdit) {
        reasons.push("No admite referencias.");
      }
      if (Number(needs.n) > model.capabilities.maxN) {
        reasons.push(`Máximo ${model.capabilities.maxN} imágenes por solicitud.`);
      }
      if (needs.aspect && !model.params.size.includes(needs.aspect)) {
        reasons.push(`No admite la proporción ${needs.aspect}.`);
      }
    }
    if (reasons.length) {
      excluded.push({ id: model.id, label: model.label, reasons });
      continue;
    }
    const strength = model.strengths[goal];
    ranked.push({
      id: model.id,
      label: model.label,
      score: strength?.score ?? 1,
      verified: model.remoteIdVerified,
      reasons: [strength ? `${strength.basis}` : "Sin evaluar para este objetivo (puntaje base)."]
    });
  }

  ranked.sort((a, b) => b.score - a.score || Number(b.verified) - Number(a.verified) || a.id.localeCompare(b.id));
  const only = ranked.length === 1;
  return {
    goal,
    recommended: ranked[0]?.id ?? null,
    explanation: !ranked.length
      ? "Ningún modelo con adaptador cumple lo pedido."
      : only
        ? `${ranked[0].label} es el único modelo con adaptador que cumple lo pedido; no hay con qué compararlo todavía.`
        : `${ranked[0].label} tiene el puntaje más alto para "${goals[goal] ?? goal}".`,
    ranked,
    excluded
  };
}
