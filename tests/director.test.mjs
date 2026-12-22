import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { eligibleModels, needsOfScene, recommendModels } from "../server/director.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

const scene = (id, settings = {}, extra = {}) => ({ id, name: `Escena ${id}`, prompt: "Un café humeante", settings: { voice: "none", backgroundMusic: "none", ...settings }, ...extra });
const ids = (list) => list.map((m) => m.id ?? m.modelId);
const reply = (value) => async () => (typeof value === "string" ? value : JSON.stringify(value));

describe("necesidades y modelos elegibles (reglas)", () => {
  test("needsOfScene lee duración, proporción, audio y casillas de la escena", () => {
    const needs = needsOfScene(scene("a", {
      duration: "8 seconds", aspectRatio: "9:16 vertical", voice: "female_25",
      production: { modelId: "seedance-2.5", params: {}, refs: [{ assetId: "x", role: "reference_image" }, { assetId: "y", role: "reference_image" }, { assetId: "z", role: "first_frame" }] }
    }));
    assert.deepEqual(needs, { sceneId: "a", name: "Escena a", durationSeconds: 8, aspect: "9:16", audio: "yes", counts: { reference_image: 2, first_frame: 1 } });
    assert.equal(needsOfScene(scene("b", { production: { params: { audio: false } } })).audio, "no");
    assert.equal(needsOfScene(scene("c")).audio, "any");
    assert.equal(needsOfScene(scene("d", { backgroundMusic: "ambient" })).audio, "yes");
    assert.deepEqual([needsOfScene(scene("e")).durationSeconds, needsOfScene(scene("e")).aspect], [null, null]);
    assert.equal(needsOfScene({ id: "f", name: "x", settings: JSON.stringify({ duration: "20 seconds" }) }).durationSeconds, 20);
  });

  test("20 s excluye a Veo con el motivo de duración", () => {
    const { eligible, excluded } = eligibleModels(needsOfScene(scene("a", { duration: "20 seconds" })));
    assert.ok(!ids(eligible).includes("veo3.1-fast") && !ids(eligible).includes("veo3.1-quality"));
    assert.ok(ids(eligible).includes("seedance-2.5"));
    const veo = excluded.find((x) => x.modelId === "veo3.1-fast");
    assert.match(veo.reasons.join(" "), /4, 6 u 8/);
  });

  test("pedir silencio excluye a Kling; 12 imágenes de referencia excluyen a Flash y a Veo", () => {
    const silent = eligibleModels(needsOfScene(scene("a", { production: { params: { audio: false } } })));
    assert.ok(ids(silent.excluded).includes("kling-v4"));
    const twelve = eligibleModels(needsOfScene(scene("b", { production: { refs: Array.from({ length: 12 }, (_, i) => ({ assetId: `a${i}`, role: "reference_image" })) } })));
    assert.ok(["seedance-2.5-flash", "veo3.1-fast", "veo3.1-quality"].every((id) => ids(twelve.excluded).includes(id)));
    assert.ok(ids(twelve.eligible).includes("seedance-2.5"));
  });
});

describe("Lía director", () => {
  let savedKey;
  beforeEach(() => { savedKey = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = "clave-de-prueba"; });
  afterEach(() => { if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = savedKey; });

  const counting = (answer) => { const fn = async (args) => { fn.calls.push(args); return reply(answer)(args); }; fn.calls = []; return fn; };

  test("una respuesta válida produce picks de Lía, y solo se le mandan los candidatos de cada escena", async () => {
    const ask = counting({ summary: "Resumen del video.", scenes: [
      { sceneId: "a", picks: [{ modelId: "seedance-2.5", reason: "Admite todas las referencias. Opinión: buena coherencia.", tradeoff: "Más lento." }] },
      { sceneId: "b", picks: [{ modelId: "kling-v4", reason: "Dato de la ficha: 3–30 s.", tradeoff: "Siempre con audio." }] }
    ] });
    const out = await recommendModels({ scenes: [scene("a", { duration: "20 seconds" }), scene("b")], askClaude: ask, model: "claude-sonnet-5-5" });
    assert.equal(ask.calls.length, 1);
    assert.equal(ask.calls[0].model, "claude-sonnet-5-5");
    const sent = JSON.parse(ask.calls[0].user);
    assert.ok(!sent.scenes.find((s) => s.sceneId === "a").candidates.some((c) => c.modelId.startsWith("veo")));
    assert.ok(sent.scenes[0].candidates[0].notes.length > 0);
    assert.equal(out.source, "lia");
    assert.equal(out.summary, "Resumen del video.");
    assert.equal(out.scenes[0].source, "lia");
    assert.deepEqual(out.scenes[0].picks[0], { modelId: "seedance-2.5", label: "Seedance 2.5", reason: "Admite todas las referencias. Opinión: buena coherencia.", tradeoff: "Más lento." });
    assert.ok(out.scenes[0].excluded.some((x) => x.modelId === "veo3.1-fast"));
    assert.match(ask.calls[0].system, /Opinión:/);
  });

  test("un modelId inventado o excluido se descarta y esa escena cae a las reglas", async () => {
    const ask = counting({ summary: "x", scenes: [
      { sceneId: "a", picks: [{ modelId: "sora-9", reason: "inventado", tradeoff: "" }, { modelId: "veo3.1-fast", reason: "excluido por duración", tradeoff: "" }] },
      { sceneId: "b", picks: [{ modelId: "seedance-2.5", reason: "ok", tradeoff: "" }] }
    ] });
    const out = await recommendModels({ scenes: [scene("a", { duration: "20 seconds" }), scene("b")], askClaude: ask, model: "m" });
    assert.equal(out.scenes[0].source, "rules");
    assert.ok(out.scenes[0].picks.length >= 3 && !ids(out.scenes[0].picks).some((id) => id === "sora-9" || id.startsWith("veo")));
    assert.equal(out.scenes[0].picks[0].reason, "Cumple lo pedido (orden del catálogo, sin IA).");
    assert.equal(out.scenes[1].source, "lia");
    assert.equal(out.source, "lia");
  });

  test("JSON roto: todo en reglas, sin lanzar", async () => {
    for (const bad of ["esto no es json", "{ roto", JSON.stringify({ scenes: "nada" }), JSON.stringify([1, 2])]) {
      const out = await recommendModels({ scenes: [scene("a"), scene("b")], askClaude: counting(bad), model: "m" });
      assert.equal(out.source, "rules");
      assert.ok(out.scenes.every((s) => s.source === "rules" && s.picks.length > 0));
    }
  });

  test("sin ANTHROPIC_API_KEY: reglas y NO se llama a Claude", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const ask = counting({});
    const out = await recommendModels({ scenes: [scene("a")], askClaude: ask, model: "m" });
    assert.equal(ask.calls.length, 0);
    assert.equal(out.source, "rules");
    assert.ok(out.notice && /ANTHROPIC_API_KEY|Lía/.test(out.notice));
  });

  test("si Claude falla (error de red o cuota) se cae a reglas con aviso", async () => {
    const out = await recommendModels({ scenes: [scene("a")], askClaude: async () => { throw new Error("boom"); }, model: "m" });
    assert.equal(out.source, "rules");
    assert.match(out.notice, /Lía no respondió/);
  });

  test("escena que ningún modelo cumple: sin picks y con todos los motivos; no se manda a Claude", async () => {
    const ask = counting({ summary: "", scenes: [] });
    const out = await recommendModels({ scenes: [scene("a", { aspectRatio: "4:5 social" })], askClaude: ask, model: "m" });
    assert.equal(out.scenes[0].picks.length, 0);
    assert.equal(out.scenes[0].excluded.length, 7);
    assert.equal(ask.calls.length, 0);
  });
});

describe("Lía director no gasta", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  test("recomendar no crea cotizaciones, trabajos ni costos", async () => {
    process.env.ANTHROPIC_API_KEY ||= "clave-de-prueba";
    const s = await h.scene({ modelId: "seedance-2.5", params: { duration: 8 }, refs: [] });
    const [[row]] = await h.pool.query("SELECT * FROM scenes WHERE id = ?", [s.id]);
    await recommendModels({ scenes: [row], askClaude: reply({ summary: "x", scenes: [{ sceneId: s.id, picks: [{ modelId: "seedance-2.5", reason: "ok", tradeoff: "" }] }] }), model: "m" });
    for (const table of ["quotes", "jobs", "cost_entries", "takes"]) {
      assert.equal(Number((await h.pool.query(`SELECT COUNT(*) AS n FROM ${table}`))[0][0].n), 0, table);
    }
    assert.equal(h.provider.calls.submit, 0);
  });
});
