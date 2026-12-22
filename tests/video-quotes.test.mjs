import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { saveEntity } from "../server/studio.mjs";
import { contentHashOf, sceneContentHash } from "../server/video-quotes.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

const seedance = (params = {}, refs = []) => ({ modelId: "seedance-2.5", params: { duration: 8, resolution: "720p", aspect: "16:9", ...params }, refs });

describe("cotización de escena (video)", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  const quotesCount = async () => Number((await h.pool.query("SELECT COUNT(*) AS n FROM quotes"))[0][0].n);

  test("Seedance 8 s 720p solo texto: total conocido, una línea", async () => {
    const quote = await h.videoQuote(await h.scene(seedance()));
    assert.equal(quote.total, "0.80");
    assert.equal(quote.costStatus, "known");
    assert.equal(quote.lines.length, 1);
    assert.deepEqual(quote.billable, { outputSeconds: 8, inputSeconds: 0, reservedSeconds: 8 });
    assert.equal(quote.modelId, "seedance-2.5");
    assert.ok(quote.sceneId);
    const row = await h.row("quotes", quote.id);
    assert.deepEqual([row.kind, row.image_id, row.image_revision, row.scene_id], ["video", null, null, quote.sceneId]);
    assert.match(row.content_hash, /^[0-9a-f]{64}$/);
  });

  test("duración -1 reserva 30 s y lo avisa; 4k a 30 s cuesta 12.00", async () => {
    const auto = await h.videoQuote(await h.scene(seedance({ duration: -1 })));
    assert.equal(auto.billable.reservedSeconds, 30);
    assert.equal(auto.total, "3.00");
    assert.ok(auto.warnings.some((w) => /30 s/.test(w)));
    const big = await h.videoQuote(await h.scene(seedance({ duration: 30, resolution: "4k" })));
    assert.equal(big.total, "12.00");
  });

  test("con video de referencia suma segundos de entrada", async () => {
    const video = await h.asset("video"); // ≈2 s: se redondea hacia arriba
    const quote = await h.videoQuote(await h.scene(seedance({}, [{ assetId: video.id, role: "reference_video" }])));
    assert.deepEqual(quote.billable, { outputSeconds: 8, inputSeconds: 2, reservedSeconds: 10 });
    assert.equal(quote.total, "1.00");
    assert.equal(quote.lines.length, 2);
  });

  test("con tarifa, la cotización de video muestra créditos", async () => {
    const quote = await h.videoQuote(await h.scene(seedance()));
    assert.equal(quote.total, "0.80");
    assert.equal(quote.credits, "8.0000");
  });

  test("sin tarifa activa el costo es desconocido (nunca 0) y no hay reserva", async () => {
    await h.pool.query("UPDATE rates SET active_key = NULL WHERE id = 'rate-sim-seedance-2.5'");
    const scene = await h.scene(seedance());
    const unknown = await h.videoQuote(scene);
    assert.equal(unknown.costStatus, "unknown");
    assert.equal(unknown.total, null);
    assert.equal(unknown.reserveAmount, null);
    assert.ok(unknown.warnings.some((w) => /desconocido/i.test(w)));
    assert.equal(unknown.credits, null);
  });

  test("parámetro incompatible: 422 y no se crea ninguna cotización", async () => {
    const before = await quotesCount();
    const scene = await h.scene({ modelId: "veo3.1-fast", params: { duration: 5 }, refs: [] });
    await assert.rejects(h.videoQuote(scene), { statusCode: 422, message: /4, 6 u 8/ });
    assert.equal(await quotesCount(), before);
  });

  test("referencias: otra marca 422, archivada 404, de otro proyecto 422", async () => {
    await saveEntity(h.pool, "brands", "b2", { name: "Otra marca" });
    const foreign = await h.asset("image", { brandId: "b2" });
    await assert.rejects(h.videoQuote(await h.scene(seedance({ aspect: "adaptive" }, [{ assetId: foreign.id, role: "first_frame" }]))), { statusCode: 422 });
    const mine = await h.asset("image");
    await h.pool.query("UPDATE assets SET archived_at = UTC_TIMESTAMP(3) WHERE id = ?", [mine.id]);
    await assert.rejects(h.videoQuote(await h.scene(seedance({ aspect: "adaptive" }, [{ assetId: mine.id, role: "first_frame" }]))), { statusCode: 404 });
    await saveEntity(h.pool, "projects", "p2", { brandId: "b1", name: "Otro proyecto" });
    const other = await h.asset("image", { projectId: "p2" });
    await assert.rejects(h.videoQuote(await h.scene(seedance({ aspect: "adaptive" }, [{ assetId: other.id, role: "first_frame" }]))), { statusCode: 422 });
  });

  test("una cotización de imagen no acepta video ni audio como referencia", async () => {
    const video = await h.asset("video");
    await assert.rejects(h.quote(await h.image(), { referenceAssetIds: [video.id] }), { statusCode: 422 });
  });

  test("un medio con el tipo equivocado para su rol se rechaza", async () => {
    const png = await h.asset("image");
    await assert.rejects(h.videoQuote(await h.scene(seedance({}, [{ assetId: png.id, role: "reference_video" }]))), { statusCode: 422 });
  });

  test("revisión vieja: 409 revision_changed; sin prompt o sin modelo: 422; directiva sim en modo live: 422", async () => {
    const scene = await h.scene(seedance());
    await h.setScene(scene, { name: "Otro nombre" });
    await assert.rejects(h.videoQuote(scene), { statusCode: 409, errorCode: "revision_changed" });
    await assert.rejects(h.videoQuote(await h.scene(seedance(), { prompt: "  " })), { statusCode: 422 });
    await assert.rejects(h.videoQuote(await h.scene(undefined)), { statusCode: 422, message: /modelo/i });
    await assert.rejects(h.videoQuote(await h.scene({ modelId: "gpt-image-2", params: {}, refs: [] })), { statusCode: 422 });
    await assert.rejects(h.videoQuote(await h.scene(seedance(), { prompt: "Hola [[sim:fail]]" }), {}, { mode: "live" }), { statusCode: 422 });
    await assert.rejects(h.videoQuote({ id: "no-existe", revision: 1 }), { statusCode: 404 });
  });

  test("contentHash: igual si solo cambia el nombre; distinto si cambia una referencia, el prompt o el modelo", async () => {
    const a = await h.asset("image");
    const b = await h.asset("image");
    const production = seedance({ aspect: "adaptive" }, [{ assetId: a.id, role: "first_frame" }]);
    let scene = await h.scene(production);
    const first = await h.videoQuote(scene);
    const hashOf = async (quote) => (await h.row("quotes", quote.id)).content_hash;
    scene = await h.setScene(scene, { name: "Renombrada" });
    assert.equal(await hashOf(await h.videoQuote(scene)), await hashOf(first));
    assert.equal(await sceneContentHash(h.pool, await h.row("scenes", scene.id)), await hashOf(first));

    const otherRef = await h.setScene(scene, { production: seedance({ aspect: "adaptive" }, [{ assetId: b.id, role: "first_frame" }]) });
    assert.notEqual(await hashOf(await h.videoQuote(otherRef)), await hashOf(first));
    const otherPrompt = await h.setScene(otherRef, { prompt: "Otro prompt distinto" });
    const promptHash = await hashOf(await h.videoQuote(otherPrompt));
    assert.notEqual(promptHash, await hashOf(first));
    const otherModel = await h.setScene(otherPrompt, { production: { ...production, modelId: "seedance-2.5-flash" } });
    assert.notEqual(await hashOf(await h.videoQuote(otherModel)), promptHash);
    assert.equal(contentHashOf({ promptSha256: "x", modelId: "m", params: { a: 1 }, refs: [{ role: "r", sha256: "2" }, { role: "q", sha256: "1" }] }),
      contentHashOf({ promptSha256: "x", modelId: "m", params: { a: 1 }, refs: [{ role: "q", sha256: "1" }, { role: "r", sha256: "2" }] }));
  });

  test("sceneContentHash: null si la escena no tiene producción válida", async () => {
    const scene = await h.scene(undefined);
    assert.equal(await sceneContentHash(h.pool, await h.row("scenes", scene.id)), null);
  });
});
