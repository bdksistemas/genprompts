import { videoModels } from "./video-profiles.mjs";
import { explainVideoFit } from "./video-rules.mjs";

// Lía como director de video: las REGLAS filtran qué modelos pueden hacer la escena y Lía solo ORDENA y explica entre
// los candidatos. Solo propone: nunca cotiza, genera ni gasta, y su respuesta no se guarda.
const maxScenes = 40;
const maxPicks = 3;
const rulesReason = "Cumple lo pedido (orden del catálogo, sin IA).";

const parse = (value, fallback = {}) => {
  if (typeof value !== "string") return value ?? fallback;
  try { return JSON.parse(value); } catch { return fallback; }
};

export function needsOfScene(scene) {
  const settings = parse(scene.settings);
  const production = settings.production ?? {};
  const counts = {};
  for (const ref of Array.isArray(production.refs) ? production.refs : []) {
    counts[ref.role] = (counts[ref.role] ?? 0) + 1;
  }
  const seconds = Number.parseInt(String(settings.duration ?? ""), 10);
  const aspect = /^\d+:\d+/.exec(String(settings.aspectRatio ?? ""))?.[0] ?? null;
  const voice = settings.voice && settings.voice !== "none";
  const music = settings.backgroundMusic && settings.backgroundMusic !== "none";
  return {
    sceneId: scene.id,
    name: scene.name,
    durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
    aspect,
    audio: production.params?.audio === false ? "no" : voice || music ? "yes" : "any",
    counts
  };
}

export function eligibleModels(needs) {
  const eligible = [];
  const excluded = [];
  for (const model of videoModels) {
    const reasons = explainVideoFit(model, needs);
    if (reasons.length) {
      excluded.push({ modelId: model.id, label: model.label, reasons });
    } else {
      eligible.push(model);
    }
  }
  return { eligible, excluded };
}

const system = `Eres Lía, directora de video de una agencia. Para cada escena recibes lo que se quiere crear y SOLO los modelos de generación que ya pasaron el filtro técnico (candidatos), con los hechos verificados de su ficha (notes). Ordena los candidatos de mejor a peor para esa escena (máximo ${maxPicks}) y explica por qué.
Reglas estrictas:
- Propón únicamente modelId que estén entre los candidatos de ESA escena. No inventes modelos ni capacidades.
- Separa hechos de opinión: lo que está en las notas de la ficha se dice tal cual; cualquier juicio de calidad, estilo o conveniencia debe empezar con "Opinión:".
- "tradeoff" es lo que se pierde o se arriesga al elegir ese modelo (una frase corta, en español).
- No hables de precios: no los conoces.
Responde SOLO con JSON válido, sin markdown: {"summary":"resumen breve para todo el video","scenes":[{"sceneId":"…","picks":[{"modelId":"…","reason":"…","tradeoff":"…"}]}]}`;

function readJson(text) {
  const trimmed = String(text ?? "").trim();
  for (const candidate of [trimmed, trimmed.match(/\{[\s\S]*\}/)?.[0]]) {
    if (!candidate) continue;
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch { /* se prueba el siguiente */ }
  }
  return null;
}

const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// Descarta todo lo que Lía proponga fuera de los candidatos de la escena. Devuelve { summary, picksByScene }.
export function parseDirectorReply(raw, candidatesByScene) {
  const data = readJson(raw);
  const picksByScene = new Map();
  if (!data || !Array.isArray(data.scenes)) return { summary: "", picksByScene };
  for (const entry of data.scenes) {
    const allowed = candidatesByScene.get(entry?.sceneId);
    if (!allowed || !Array.isArray(entry.picks) || picksByScene.has(entry.sceneId)) continue;
    const seen = new Set();
    const picks = [];
    for (const pick of entry.picks) {
      const model = allowed.get(pick?.modelId);
      if (!model || seen.has(model.id) || !text(pick.reason, 1)) continue;
      seen.add(model.id);
      picks.push({ modelId: model.id, label: model.label, reason: text(pick.reason, 700), tradeoff: text(pick.tradeoff, 400) });
      if (picks.length === maxPicks) break;
    }
    if (picks.length) picksByScene.set(entry.sceneId, picks);
  }
  return { summary: text(data.summary, 1200), picksByScene };
}

const rulesPicks = (eligible) => eligible.map((model) => ({ modelId: model.id, label: model.label, reason: rulesReason, tradeoff: "" }));

export async function recommendModels({ scenes, askClaude, model }) {
  const list = scenes.slice(0, maxScenes);
  const analyzed = list.map((scene) => ({ scene, needs: needsOfScene(scene), ...eligibleModels(needsOfScene(scene)) }));
  const toCandidates = (item) => new Map(item.eligible.map((candidate) => [candidate.id, candidate]));

  let summary = "";
  let notice = null;
  let picksByScene = new Map();
  const askable = analyzed.filter((item) => item.eligible.length);

  if (!process.env.ANTHROPIC_API_KEY) {
    notice = "Sin ANTHROPIC_API_KEY: orden por reglas, sin la opinión de Lía.";
  } else if (askable.length) {
    try {
      const reply = await askClaude({
        model,
        system,
        user: JSON.stringify({
          scenes: askable.map((item) => ({
            sceneId: item.scene.id,
            name: item.scene.name,
            prompt: String(item.scene.prompt ?? "").slice(0, 800),
            needs: item.needs,
            candidates: item.eligible.map((candidate) => ({ modelId: candidate.id, label: candidate.label, notes: candidate.video.notes }))
          }))
        }),
        effort: "low"
      });
      ({ summary, picksByScene } = parseDirectorReply(reply, new Map(askable.map((item) => [item.scene.id, toCandidates(item)]))));
      if (!picksByScene.size) notice = "Lía no devolvió una recomendación utilizable: orden por reglas.";
    } catch (error) {
      notice = `Lía no respondió (${String(error.message).slice(0, 120)}): orden por reglas.`;
    }
  }

  const results = analyzed.map((item) => {
    const lia = picksByScene.get(item.scene.id);
    return {
      sceneId: item.scene.id,
      name: item.scene.name,
      source: lia ? "lia" : "rules",
      picks: lia ?? rulesPicks(item.eligible),
      excluded: item.excluded,
      needs: item.needs
    };
  });
  const anyLia = results.some((item) => item.source === "lia");
  return {
    source: anyLia ? "lia" : "rules",
    model: anyLia ? model : null,
    summary: anyLia ? summary : "",
    ...(notice ? { notice } : {}),
    scenes: results
  };
}
