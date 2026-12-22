import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { setManualRate } from "../server/costs.mjs";
import { usdPerSecond, videoCreditsPerSecond } from "../server/video-rates.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

describe("tarifas de video publicadas (por segundo, con audio y con referencia)", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  // Las tarifas manuales de modo sim se llaman «rate-sim-…» y reset() las confundiría con la siembra: se borran aparte.
  const cleanRates = () => h.pool.query("DELETE FROM rates WHERE source = 'manual'");
  beforeEach(async () => { await cleanRates(); await h.reset(); });
  after(async () => { await cleanRates(); await h.reset(); await h?.close(); });

  // Se carga como tarifa activa del modo simulado para ejercitar la misma cotización que usa el modo real.
  const load = (modelId) => setManualRate(h.pool, modelId, {
    mode: "sim", perSecond: usdPerSecond(videoCreditsPerSecond[modelId]), evidenceNote: "Prueba con precios Oro 2026-12-21"
  });

  test("créditos → USD: 0.9608 créditos/s son 0.09608 USD/s", () => {
    assert.equal(usdPerSecond({ "480p": 0.9608 })["480p"], "0.096080");
  });

  test("Veo fast: el audio usa su propia tarifa (8 s 720p: 0.64 vs 0.80 créditos/s)", async () => {
    await load("veo3.1-fast");
    const scene = (audio) => h.scene({ modelId: "veo3.1-fast", params: { duration: 8, resolution: "720p", aspect: "16:9", audio }, refs: [] });
    const mute = await h.videoQuote(await scene(false));
    const sound = await h.videoQuote(await scene(true));
    assert.equal(mute.credits, "5.1200");
    assert.equal(sound.credits, "6.4000");
    assert.equal(mute.costStatus, "manual");
  });

  test("Seedance con video de referencia: (entrada + salida) × tarifa «-input»", async () => {
    await load("seedance-2.5");
    const video = await h.asset("video"); // ≈2 s
    const quote = await h.videoQuote(await h.scene({
      modelId: "seedance-2.5", params: { duration: 8, resolution: "720p", aspect: "16:9" }, refs: [{ assetId: video.id, role: "reference_video" }]
    }));
    assert.equal(quote.billable.reservedSeconds, 10);
    assert.equal(quote.credits, "12.9600"); // 10 s × 1.296
  });

  test("resolución sin tarifa = costo desconocido, no cero", async () => {
    await load("seedance-2.5-flash");
    const quote = await h.videoQuote(await h.scene({ modelId: "seedance-2.5-flash", params: { duration: 8, resolution: "480p", aspect: "16:9" }, refs: [] }));
    assert.equal(quote.credits, "5.0496"); // 8 × 0.6312
    await setManualRate(h.pool, "seedance-2.5-flash", { mode: "sim", perSecond: { "720p": "0.1" }, evidenceNote: "solo 720p" });
    const unknown = await h.videoQuote(await h.scene({ modelId: "seedance-2.5-flash", params: { duration: 8, resolution: "480p", aspect: "16:9" }, refs: [] }));
    assert.equal(unknown.costStatus, "unknown");
  });

  test("Seedance 2.6: 1080p 5 s sin referencia = 5 × 6.2208 créditos; 480p no existe", async () => {
    await load("seedance-2.6");
    const quote = await h.videoQuote(await h.scene({ modelId: "seedance-2.6", params: { duration: 5, resolution: "1080p", aspect: "16:9" }, refs: [] }));
    assert.equal(quote.credits, "31.1040");
    assert.equal(quote.remoteModelId, "seedance-2-6");
    await assert.rejects(h.videoQuote(await h.scene({ modelId: "seedance-2.6", params: { duration: 5, resolution: "480p" }, refs: [] })), { statusCode: 422 });
  });

  test("claves inválidas o cantidades inválidas: 422", async () => {
    for (const perSecond of [{ "8k": "1" }, { "720p": "abc" }, {}]) {
      await assert.rejects(setManualRate(h.pool, "kling-v4", { mode: "live", perSecond, evidenceNote: "prueba" }), { statusCode: 422 });
    }
  });
});
