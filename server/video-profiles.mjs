// Perfiles de modelos de VIDEO como datos. Fuente: fichas de APIMart leídas el 2026-12-18 (detalle en docs/proveedores.md, sección Video).
// Lo que la ficha no dice se trata como NO admitido. Agregar un modelo = una entrada aquí + sus pruebas.
const base = {
  kind: "video",
  provider: "apimart",
  status: "enabled",
  adapter: "apimart-video",
  remoteIdVerified: false,
  verifiedAt: "2026-12-18",
  capabilities: null,
  params: {},
  strengths: {}
};

const docs = "https://docs.apimart.ai/es/api-reference/videos";
const seedanceAspects = ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"];
const seedanceMedia = { videoSeconds: { min: 2, max: 30, total: 30 }, audioSeconds: { min: 2, max: 30, total: 30 } };
const unknownFormats = "La ficha no documenta formatos ni tamaños de archivo de las referencias.";

const veo = {
  ...base,
  remoteIdVerified: false,
  promptStyle: "veo",
  payload: "veo",
  docUrl: `${docs}/veo3/generation-official.md`,
  video: {
    durations: { min: 4, max: 8, allowed: [4, 6, 8] },
    resolutions: ["720p", "1080p", "4k"],
    aspects: ["16:9", "9:16"],
    audio: "optional",
    defaults: { aspect: "16:9", resolution: "720p", duration: 8, audio: false },
    slots: { first_frame: 1, last_frame: 1, reference_image: 0, reference_video: 0, reference_audio: 0 },
    caps: {},
    media: {},
    exclusive: [],
    pollPath: "/v1/tasks/{id}",
    billing: { inputVideoSeconds: null },
    formatsDocumented: false,
    notes: [
      "Solo texto o fotogramas (primero y último); sin imágenes, video ni audio de referencia.",
      "Duraciones fijas: 4, 6 u 8 s. El prompt se escribe en inglés (la ficha lo indica).",
      "El audio de salida es opcional y viene apagado por omisión.",
      "La ficha no indica en qué ruta de la respuesta viene el video."
    ]
  }
};

export const videoModels = [
  {
    ...base,
    id: "seedance-2.5",
    label: "Seedance 2.5",
    remoteId: "seedance-2.5",
    promptStyle: "seedance",
    payload: "seedance",
    docUrl: `${docs}/seedance-2-5/generation.md`,
    video: {
      durations: { min: 4, max: 30, auto: -1 },
      resolutions: ["480p", "720p", "1080p", "4k"],
      aspects: seedanceAspects,
      aspectWithFrames: "adaptive",
      audio: "optional",
      defaults: { aspect: "adaptive", resolution: "720p", duration: 5, audio: true },
      slots: { first_frame: 1, last_frame: 1, reference_image: 30, reference_video: 10, reference_audio: 10 },
      caps: { imagesTotal: 30 },
      media: seedanceMedia,
      exclusive: [],
      pollPath: "/v1/tasks/{id}",
      billing: { inputVideoSeconds: "add" },
      formatsDocumented: true,
      notes: [
        "Admite texto, primer y último fotograma, hasta 30 imágenes, 10 videos (2–30 s, 30 s en total) y 10 audios (2–30 s) de referencia.",
        "Con fotogramas, la proporción debe ser «adaptive».",
        "Duración 4–30 s, o -1 (automática, se reservan 30 s).",
        "Resoluciones 480p, 720p, 1080p y 4k; audio de salida opcional (activo por omisión).",
        "El cobro es por segundo y resolución; el video de referencia suma segundos de entrada."
      ]
    }
  },
  {
    ...base,
    id: "seedance-2.5-flash",
    label: "Seedance 2.5 Flash",
    remoteId: "seedance-2-5-flash",
    promptStyle: "seedance",
    payload: "seedance",
    docUrl: `${docs}/seedance-2-5-flash/generation.md`,
    video: {
      durations: { min: 4, max: 30, auto: -1 },
      resolutions: ["480p", "720p"],
      aspects: seedanceAspects,
      aspectWithFrames: "adaptive",
      audio: "optional",
      defaults: { aspect: "adaptive", resolution: "720p", duration: 5, audio: true },
      slots: { first_frame: 1, last_frame: 1, reference_image: 10, reference_video: 5, reference_audio: 5 },
      caps: { imagesTotal: 10 },
      media: seedanceMedia,
      exclusive: [],
      pollPath: "/v1/tasks/{id}",
      billing: { inputVideoSeconds: "add" },
      formatsDocumented: true,
      notes: [
        "Versión rápida: hasta 720p; máximo 10 imágenes en total (los fotogramas cuentan), 5 videos y 5 audios de referencia.",
        "Con fotogramas, la proporción debe ser «adaptive».",
        "Duración 4–30 s, o -1 (automática, se reservan 30 s).",
        "La ficha no indica vigencia del enlace del resultado: conviene descargar pronto."
      ]
    }
  },
  {
    ...base,
    id: "seedance-2.6",
    label: "Seedance 2.6",
    remoteId: "seedance-2-6", // la ficha: el nombre con punto "seedance-2.6" no es compatible
    verifiedAt: "2026-12-21",
    livePermitted: true, // único video con transporte real habilitado
    remoteIdVerified: true, // verificado con saldo real 2026-12-22: "seedance-2-6" genera (5 s, 720p) y se liquida
    promptStyle: "seedance",
    payload: "seedance",
    docUrl: `${docs}/seedance-2-6/generation.md`,
    video: {
      durations: { min: 4, max: 30, auto: -1 },
      resolutions: ["720p", "1080p", "4k"],
      aspects: seedanceAspects,
      aspectWithFrames: "adaptive",
      audio: "optional",
      defaults: { aspect: "adaptive", resolution: "720p", duration: 5, audio: true },
      slots: { first_frame: 1, last_frame: 1, reference_image: 30, reference_video: 10, reference_audio: 10 },
      caps: { imagesTotal: 30 },
      media: seedanceMedia,
      exclusive: [["frames", "media"]],
      exclusiveSource: "la ficha lo prohíbe",
      pollPath: "/v1/tasks/{id}",
      billing: { inputVideoSeconds: "add" },
      formatsDocumented: true,
      notes: [
        "Sucesor de 2.5: 720p, 1080p y 4k (sin 480p); sin modo borrador (para borradores usa 2.5).",
        "Hasta 30 imágenes, 10 videos (2–30 s, 30 s en total) y 10 audios (2–30 s) de referencia.",
        "Los fotogramas (primero/último) no se combinan con videos ni audios de referencia; con fotogramas la proporción debe ser «adaptive».",
        "Duración 4–30 s, o -1 (automática, se reservan 30 s). Audio de salida opcional (activo por omisión).",
        "1080p y 4k salen en H.265 de 10 bits: la vista previa de algunos navegadores puede verse negra; conviene descargar el video.",
        "Se precobra por segundo y se liquida por tokens reales (el costo final puede diferir)."
      ]
    }
  },
  {
    ...veo,
    id: "veo3.1-fast",
    label: "Veo 3.1 Fast",
    remoteId: "veo3.1-fast-official"
  },
  {
    ...veo,
    id: "veo3.1-quality",
    label: "Veo 3.1 Quality",
    remoteId: "veo3.1-quality-official"
  },
  {
    ...base,
    id: "muse-video-2-ext",
    label: "Muse Video 2.0 Ext",
    remoteId: "muse-video-2-ext",
    promptStyle: "generic",
    payload: "muse",
    docUrl: `${docs}/muse-video-ext/generation.md`,
    video: {
      durations: { min: 4, max: 30 },
      resolutions: ["720p"],
      aspects: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"],
      audio: "optional",
      defaults: { aspect: "16:9", resolution: "720p", duration: 10, audio: true },
      slots: { first_frame: 1, last_frame: 1, reference_image: 10, reference_video: 10, reference_audio: 10 },
      caps: { attachmentsTotal: 10 },
      media: { videoSeconds: { max: 120 } },
      exclusive: [["frames", "references"]],
      pollPath: "/v1/tasks/{id}",
      billing: { inputVideoSeconds: null },
      formatsDocumented: false,
      notes: [
        "Admite hasta 10 adjuntos en total (imágenes, videos y audios; los fotogramas cuentan); videos de hasta 120 s cada uno.",
        "La ficha no dice si se pueden combinar fotogramas con referencias: aquí se rechaza.",
        "Duración 4–30 s; solo 720p; 8 proporciones. Audio de salida opcional (activo por omisión).",
        "Estado «unknown» del proveedor = incierto, no es éxito.",
        "La ficha no documenta cobro del video de entrada ni los roles de imagen."
      ]
    }
  },
  {
    ...base,
    id: "kling-v4",
    label: "Kling V4",
    remoteId: "kling-v4",
    promptStyle: "kling",
    payload: "kling",
    docUrl: `${docs}/kling-v4/generation.md`,
    video: {
      durations: { min: 3, max: 30 },
      resolutions: ["720p", "1080p"],
      aspects: ["16:9", "9:16", "1:1", "21:9"],
      aspectFromFrames: true, // con fotogramas el proveedor sigue al primero y no se envía la proporción elegida
      audio: "always",
      defaults: { aspect: "16:9", resolution: "720p", duration: 5, audio: true },
      slots: { first_frame: 1, last_frame: 1, reference_image: 10, reference_video: 5, reference_audio: 3 },
      caps: { attachmentsTotal: 15 },
      media: { videoSeconds: { total: 30 }, audioSeconds: { min: 5, max: 30 } },
      exclusive: [["frames", "references"]],
      pollPath: "/v1/videos/generations/{id}",
      billing: { inputVideoSeconds: "max" },
      formatsDocumented: false,
      notes: [
        "El audio de salida siempre se genera y no se puede apagar.",
        "Duración 3–30 s; 720p o 1080p; proporciones 16:9, 9:16, 1:1 y 21:9. Con fotogramas la proporción la fija el primer fotograma.",
        "Hasta 10 imágenes, 5 videos (30 s usados) y 3 audios (5–30 s) de referencia; máximo 15 adjuntos.",
        "La ficha no dice si se pueden combinar fotogramas con referencias: aquí se rechaza.",
        "Consulta de la tarea en una ruta distinta (/v1/videos/generations/{id}); la ficha no documenta la respuesta de creación ni la ruta del video."
      ]
    }
  }
];
