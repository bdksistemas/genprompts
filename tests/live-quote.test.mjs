import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { publicModels } from "../server/catalog.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

// Compuertas del modo real al cotizar: nada se reserva ni se envía si el modelo, el ID remoto o las referencias no están listos.
describe("cotización en modo live", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  const live = (extra = {}) => ({ mode: "live", ...extra });
  const quoteCount = async () => Number((await h.pool.query("SELECT COUNT(*) AS n FROM quotes"))[0][0].n);

  test("ID remoto sin verificar: 422 y no queda cotización", async () => {
    const image = await h.image("café");
    await assert.rejects(h.quote(image, {}, live({ unverifiedOk: [] })), { statusCode: 422, message: /verificad/i });
    assert.equal(await quoteCount(), 0);
  });

  test("con el ID en la lista de excepciones: cotiza, modo live, costo desconocido que exige cota", async () => {
    const image = await h.image("café");
    const quote = await h.quote(image, { costCap: "0.10" }, live({ unverifiedOk: ["gpt-image-2-official"] }));
    assert.equal(quote.mode, "live");
    assert.equal(quote.simulated, false);
    assert.equal(quote.costStatus, "unknown");
    assert.equal(quote.reserveAmount, "0.10");
  });

  test("referencia simulada en modo live: 422", async () => {
    const asset = await h.asset("image");
    await h.pool.query("UPDATE assets SET is_simulated = 1 WHERE id = ?", [asset.id]);
    const image = await h.image("café");
    await assert.rejects(
      h.quote(image, { referenceAssetIds: [asset.id], costCap: "0.10" }, live({ unverifiedOk: ["gpt-image-2-official"] })),
      { statusCode: 422, message: /simulad/i }
    );
    // La misma referencia real sí pasa.
    await h.pool.query("UPDATE assets SET is_simulated = 0 WHERE id = ?", [asset.id]);
    const ok = await h.quote(image, { referenceAssetIds: [asset.id], costCap: "0.10" }, live({ unverifiedOk: ["gpt-image-2-official"] }));
    assert.equal(ok.mode, "live");
  });

  test("un modelo sin livePermitted (video, o imagen sin adaptador real) se niega en live", async () => {
    const scene = await h.scene({ modelId: "seedance-2.5", params: {}, refs: [] });
    await assert.rejects(
      h.videoQuote(scene, {}, live({ unverifiedOk: ["seedance-2.5", "seedance-2.5-ext"] })),
      { statusCode: 422, message: /transporte real/i }
    );
    assert.equal(await quoteCount(), 0);
  });

  test("el modo simulado no cambia", async () => {
    const image = await h.image("café");
    const quote = await h.quote(image);
    assert.equal(quote.mode, "sim");
    assert.equal(quote.total, "0.04");
  });

  test("el catálogo público informa qué modelos admiten modo real", () => {
    const byId = Object.fromEntries(publicModels().map((model) => [model.id, model]));
    assert.equal(byId["gpt-image-2"].livePermitted, true);
    assert.ok(publicModels("video").every((model) => model.livePermitted === false));
  });
});
