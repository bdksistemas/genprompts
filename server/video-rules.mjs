import { createHttpError } from "./http-error.mjs";

// Reglas de validación de video, leídas del perfil del modelo (video-profiles.mjs). Nada se corrige en silencio:
// lo incompatible se rechaza (422) con TODOS los motivos juntos y antes de reservar dinero.
export const roles = ["first_frame", "last_frame", "reference_image", "reference_video", "reference_audio"];
const roleKind = { first_frame: "image", last_frame: "image", reference_image: "image", reference_video: "video", reference_audio: "audio" };
const roleLabel = {
  first_frame: "primer fotograma", last_frame: "último fotograma", reference_image: "imágenes de referencia",
  reference_video: "videos de referencia", reference_audio: "audios de referencia"
};
const groups = { frames: ["first_frame", "last_frame"], references: ["reference_image", "reference_video", "reference_audio"], media: ["reference_video", "reference_audio"] };
const groupLabel = { frames: "fotogramas", references: "referencias", media: "videos o audios de referencia" };
const autoReserveSeconds = 30;

function fail(model, problems) {
  return createHttpError(422, `Parámetros incompatibles con ${model.label}: ${problems.join(" ")}`);
}

const list = (values) => values.length > 1 ? `${values.slice(0, -1).join(", ")} u ${values[values.length - 1]}` : String(values[0]);

function durationText(d) {
  if (d.allowed) return `${list(d.allowed)} s`;
  return `de ${d.min} a ${d.max} s${d.auto === undefined ? "" : `, o ${d.auto} (automática, reserva ${autoReserveSeconds} s)`}`;
}

export function normalizeVideoParams(model, raw = {}) {
  const { video } = model;
  const problems = [];
  const given = Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const value = { ...video.defaults, ...given };

  const aspect = String(value.aspect);
  if (!video.aspects.includes(aspect)) {
    problems.push(`"aspect" = ${JSON.stringify(aspect)} no es válido (${video.aspects.join(", ")}).`);
  }
  const resolution = String(value.resolution).toLowerCase();
  if (!video.resolutions.includes(resolution)) {
    problems.push(`"resolution" = ${JSON.stringify(value.resolution)} no es válido (${video.resolutions.join(", ")}).`);
  }
  const duration = Number(value.duration);
  const d = video.durations;
  const durationOk = d.auto !== undefined && duration === d.auto
    || (Number.isInteger(duration) && (d.allowed ? d.allowed.includes(duration) : duration >= d.min && duration <= d.max));
  if (!durationOk) {
    problems.push(`La duración ${JSON.stringify(value.duration)} no es válida (admite ${durationText(d)}).`);
  }
  let audio = value.audio === true || value.audio === "true";
  if (value.audio !== true && value.audio !== false && value.audio !== "true" && value.audio !== "false") {
    problems.push('"audio" debe ser verdadero o falso.');
  }
  if (video.audio === "always") {
    if (given.audio === false || given.audio === "false") {
      problems.push("Este modelo siempre genera audio; no se puede apagar.");
    }
    audio = true;
  }
  if (problems.length) {
    throw fail(model, problems);
  }
  return { aspect, resolution, duration, audio };
}

const seconds = (ref) => ref.durationMs / 1000;

// Análisis puro: { problems, warnings }. Con params = null no evalúa reglas que dependen de la proporción.
function analyzeRefs(model, params, refs) {
  const { video } = model;
  const problems = [];
  const warnings = [];
  const count = Object.fromEntries(roles.map((role) => [role, 0]));

  for (const ref of refs) {
    if (!roleKind[ref.role]) {
      problems.push(`Rol de referencia desconocido: ${JSON.stringify(ref.role)}.`);
      continue;
    }
    if (ref.mediaKind !== roleKind[ref.role]) {
      problems.push(`Para ${roleLabel[ref.role]} se necesita ${{ image: "una imagen", video: "un video", audio: "un audio" }[roleKind[ref.role]]}, no ${ref.mediaKind === "image" ? "una imagen" : ref.mediaKind === "video" ? "un video" : "un audio"}.`);
    }
    count[ref.role] += 1;
  }

  for (const role of roles) {
    const max = video.slots[role] ?? 0;
    if (count[role] > max) {
      problems.push(max === 0
        ? `${model.label} no admite ${roleLabel[role]}.`
        : `${model.label} admite máximo ${max} ${roleLabel[role]} (se enviaron ${count[role]}).`);
    }
  }
  if (count.last_frame && !count.first_frame) {
    problems.push("El último fotograma necesita también el primer fotograma.");
  }
  const images = count.first_frame + count.last_frame + count.reference_image;
  if (video.caps.imagesTotal && images > video.caps.imagesTotal) {
    problems.push(`${model.label} admite máximo ${video.caps.imagesTotal} imágenes en total (los fotogramas cuentan); se enviaron ${images}.`);
  }
  const attachments = roles.reduce((sum, role) => sum + count[role], 0);
  if (video.caps.attachmentsTotal && attachments > video.caps.attachmentsTotal) {
    problems.push(`${model.label} admite máximo ${video.caps.attachmentsTotal} adjuntos en total; se enviaron ${attachments}.`);
  }
  for (const pair of video.exclusive) {
    if (pair.every((name) => groups[name].some((role) => count[role] > 0))) {
      problems.push(`${model.label} no admite combinar ${pair.map((name) => groupLabel[name]).join(" con ")} (${video.exclusiveSource ?? "la ficha no lo documenta"}).`);
    }
  }

  if (params && video.aspectWithFrames && (count.first_frame || count.last_frame) && params.aspect !== video.aspectWithFrames) {
    problems.push(`Con fotogramas la proporción debe ser "${video.aspectWithFrames}" (se eligió "${params.aspect}"); elige "${video.aspectWithFrames}".`);
  }

  for (const [role, key, noun] of [["reference_video", "videoSeconds", "video"], ["reference_audio", "audioSeconds", "audio"]]) {
    const rule = video.media[key];
    const items = refs.filter((ref) => ref.role === role);
    if (!rule || !items.length) continue;
    let total = 0;
    let unverified = false;
    for (const ref of items) {
      if (ref.durationMs === null || ref.durationMs === undefined) {
        unverified = true;
        continue;
      }
      total += seconds(ref);
      if (rule.min !== undefined && seconds(ref) < rule.min || rule.max !== undefined && seconds(ref) > rule.max) {
        problems.push(`Un ${noun} de referencia dura ${Number(seconds(ref).toFixed(1))} s; ${model.label} lo admite de ${rule.min ?? 0} a ${rule.max ?? "sin límite"} s.`);
      }
    }
    if (rule.total !== undefined && total > rule.total) {
      problems.push(`Los ${noun}s de referencia suman ${Number(total.toFixed(1))} s; el máximo es ${rule.total} s.`);
    }
    if (unverified) {
      warnings.push(`Duración no verificada de un ${noun} de referencia: el proveedor la valida y, según la ficha, rechaza sin cobrar si no cumple.`);
    }
  }

  if (video.aspectFromFrames && (count.first_frame || count.last_frame)) {
    warnings.push(`Con fotogramas ${model.label} ignora la proporción elegida (${params?.aspect ?? "—"}): la fija el primer fotograma.`);
  }
  if (model.payload === "seedance" && (count.reference_video || count.reference_audio) && (count.first_frame || count.last_frame)) {
    warnings.push("Con video o audio de referencia, el proveedor convierte los fotogramas en imágenes de referencia.");
  }
  if (refs.length && !video.formatsDocumented) {
    warnings.push("La ficha no documenta formatos ni tamaños de archivo de las referencias; el proveedor puede rechazarlas.");
  }
  if (count.reference_video && video.billing.inputVideoSeconds === null) {
    warnings.push("La ficha no documenta el cobro del video de entrada; la cotización cuenta solo los segundos de salida.");
  }
  return { problems, warnings };
}

export function checkVideoRefs(model, params, refs = []) {
  const { problems, warnings } = analyzeRefs(model, params, refs);
  if (problems.length) {
    throw fail(model, problems);
  }
  return { warnings };
}

export function billableSeconds(model, params, refs = []) {
  const outputSeconds = params.duration === model.video.durations.auto ? autoReserveSeconds : params.duration;
  const mode = model.video.billing.inputVideoSeconds;
  const videos = refs.filter((ref) => ref.role === "reference_video");
  let inputSeconds = 0;
  if (mode && videos.length) {
    // Duración ilegible = peor caso (30 s): costo incierto nunca se trata como cero.
    const sum = videos.reduce((total, ref) => total + (ref.durationMs === null || ref.durationMs === undefined ? autoReserveSeconds : seconds(ref)), 0);
    const rounded = Math.min(autoReserveSeconds, Math.ceil(sum - 1e-9));
    inputSeconds = mode === "add" ? rounded : Math.max(outputSeconds, rounded);
  }
  return { outputSeconds, inputSeconds, reservedSeconds: outputSeconds + inputSeconds };
}

const counted = (counts) => Object.entries(counts ?? {}).flatMap(([role, n]) =>
  roleKind[role] ? Array.from({ length: Number(n) || 0 }, () => ({ role, mediaKind: roleKind[role], durationMs: null })) : []);

// Motivos por los que el modelo NO sirve para lo que pide la escena (vacío = cumple). Lo usa Lía director.
export function explainVideoFit(model, needs = {}) {
  const { video } = model;
  const reasons = [];
  if (needs.durationSeconds) {
    const d = video.durations;
    const seconds = Number(needs.durationSeconds);
    const ok = d.allowed ? d.allowed.includes(seconds) : seconds >= d.min && seconds <= d.max;
    if (!ok) reasons.push(`Duración: admite ${durationText(d)}; la escena pide ${seconds} s.`);
  }
  if (needs.aspect && !video.aspects.includes(needs.aspect)) {
    reasons.push(`No admite la proporción ${needs.aspect}.`);
  }
  if (needs.audio === "no" && video.audio === "always") {
    reasons.push("Siempre genera audio; no se puede dejar en silencio.");
  }
  reasons.push(...analyzeRefs(model, null, counted(needs.counts)).problems);
  return reasons;
}
