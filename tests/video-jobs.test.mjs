import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { getModel } from "../server/catalog.mjs";
import { recoverJob } from "../server/jobs.mjs";
import { sniffMedia } from "../server/media-sniff.mjs";
import { videoModels } from "../server/video-profiles.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

const seedance = (params = {}, refs = []) => ({ modelId: "seedance-2.5", params: { duration: 8, resolution: "720p", aspect: "16:9", ...params }, refs });

describe("trabajos de video (proveedor simulado)", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  const status = async (id) => (await h.row("jobs", id)).status;
  const count = async (table) => Number((await h.pool.query(`SELECT COUNT(*) AS n FROM ${table}`))[0][0].n);

  test("camino feliz: una toma simulada real, reserva reemplazada por el cargo", async () => {
    const { quote, job, scene } = await h.startVideo(seedance());
    assert.equal(job.kind, "video");
    assert.equal(job.sceneId, scene.id);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.80"]);

    assert.equal(await h.run(job.id), "available");
    assert.equal(h.provider.calls.submit, 1);
    const [takes] = await h.pool.query("SELECT t.*, a.storage_key, a.media_kind, a.is_simulated AS asset_sim FROM takes t JOIN assets a ON a.id = t.asset_id WHERE t.job_id = ?", [job.id]);
    assert.equal(takes.length, 1);
    assert.equal(takes[0].is_simulated, 1);
    assert.equal(takes[0].scene_id, scene.id);
    assert.equal(takes[0].content_hash, (await h.row("quotes", quote.id)).content_hash);
    assert.equal(takes[0].model_id, "seedance-2.5");
    assert.equal(takes[0].media_kind, "video");
    const info = sniffMedia(readFileSync(h.storage.absolute(takes[0].storage_key)), ["video"]);
    assert.deepEqual([info.width, info.height], [320, 180]);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.80", "release:0.80", "charge:0.80"]);
    assert.equal((await h.row("jobs", job.id)).image_id, null);
    const [costRows] = await h.pool.query("SELECT scene_id FROM cost_entries WHERE job_id = ?", [job.id]);
    assert.ok(costRows.every((row) => row.scene_id === scene.id));
  });

  test("los seis modelos llegan a «disponible»; la consulta usa la ruta de su perfil", async () => {
    for (const model of videoModels) {
      const { job } = await h.startVideo({ modelId: model.id, params: {}, refs: [] });
      assert.equal(await h.run(job.id), "available", model.id);
      assert.equal(h.provider.calls.lastPollPath, model.id === "kling-v4" ? "/v1/videos/generations/{id}" : "/v1/tasks/{id}", model.id);
      assert.equal((await h.pool.query("SELECT COUNT(*) AS n FROM takes WHERE job_id = ?", [job.id]))[0][0].n, 1, model.id);
    }
    assert.equal(getModel("kling-v4").video.pollPath, "/v1/videos/generations/{id}");
  });

  test("respuesta perdida pero aceptada: por verificar, un solo POST, sin tomas", async () => {
    const { job } = await h.startVideo(seedance(), { prompt: "[[sim:lose_response_accepted]] café" });
    assert.equal(await h.run(job.id), "unverified");
    h.clock.advance(3600_000);
    await h.worker().drain();
    assert.equal(h.provider.calls.submit, 1);
    assert.equal(await count("takes"), 0);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.80"]);
  });

  test("rechazo del proveedor libera la reserva; fallo remoto con costo cobra ese costo", async () => {
    const rejected = (await h.startVideo(seedance(), { prompt: "[[sim:http_402]] a" })).job;
    assert.equal(await h.run(rejected.id), "failed");
    assert.deepEqual(await h.costs(rejected.id), ["reserve:0.80", "release:0.80"]);
    const remote = (await h.startVideo(seedance(), { prompt: "[[sim:remote_failed_with_cost]] b" })).job;
    assert.equal(await h.run(remote.id), "failed");
    assert.deepEqual(await h.costs(remote.id), ["reserve:0.80", "release:0.80", "charge:0.02"]);
    assert.equal(await count("takes"), 0);
  });

  test("URL vencida y luego fresca: disponible sin regenerar; vencida para siempre: parcial y recuperar no cobra", async () => {
    const fresh = (await h.startVideo(seedance(), { prompt: "[[sim:url_expired_then_fresh]] a" })).job;
    assert.equal(await h.run(fresh.id), "available");
    assert.equal(h.provider.calls.submit, 1);

    const dead = (await h.startVideo(seedance(), { prompt: "[[sim:url_expired_forever]] b" })).job;
    assert.equal(await h.run(dead.id), "partial");
    assert.equal((await h.row("jobs", dead.id)).failure_code, "result_expired");
    const costsBefore = await h.costs(dead.id);
    const submits = h.provider.calls.submit;
    await recoverJob(h.pool, dead.id, { now: h.clock.now() });
    assert.equal(await h.run(dead.id), "partial");
    assert.equal(h.provider.calls.submit, submits);
    assert.deepEqual(await h.costs(dead.id), costsBefore);
  });

  test("misma Idempotency-Key = el mismo trabajo; lo mismo cotizado dos veces pide confirmación", async () => {
    const scene = await h.scene(seedance());
    const q1 = await h.videoQuote(scene);
    const first = await h.videoJob(q1, { idempotencyKey: "clave-repetida-1" });
    const again = await h.videoJob(q1, { idempotencyKey: "clave-repetida-1" });
    assert.equal(again.replay, true);
    assert.equal(again.job.id, first.job.id);
    assert.equal(await count("jobs"), 1);
    const q2 = await h.videoQuote(scene);
    await assert.rejects(h.videoJob(q2), { errorCode: "duplicate_active" });
    assert.equal((await h.videoJob(q2, { confirmDuplicate: true })).replay, false);
  });

  test("la escena o una referencia cambian después de cotizar: no se envía", async () => {
    const renamed = await h.scene(seedance());
    const q1 = await h.videoQuote(renamed);
    await h.setScene(renamed, { name: "Nuevo nombre" });
    await assert.rejects(h.videoJob(q1), { errorCode: "revision_changed" });

    const frame = await h.asset("image");
    const scene = await h.scene(seedance({ aspect: "adaptive" }, [{ assetId: frame.id, role: "first_frame" }]));
    const q2 = await h.videoQuote(scene);
    await h.pool.query("UPDATE assets SET archived_at = UTC_TIMESTAMP(3) WHERE id = ?", [frame.id]);
    await assert.rejects(h.videoJob(q2), { errorCode: "quote_invalidated" });

    const other = await h.asset("image");
    const scene3 = await h.scene(seedance({ aspect: "adaptive" }, [{ assetId: other.id, role: "first_frame" }]));
    const q3 = await h.videoQuote(scene3);
    await h.pool.query("UPDATE assets SET sha256 = REPEAT('b', 64) WHERE id = ?", [other.id]); // mismo id, otro archivo
    await assert.rejects(h.videoJob(q3), { errorCode: "quote_invalidated" });

    const scene4 = await h.scene(seedance());
    const q4 = await h.videoQuote(scene4);
    await h.pool.query("UPDATE scenes SET prompt = 'Otro prompt' WHERE id = ?", [scene4.id]); // sin cambiar la revisión
    await assert.rejects(h.videoJob(q4), { errorCode: "quote_invalidated" });
    assert.equal(await count("jobs"), 0);
    assert.equal(await count("cost_entries"), 0);
    assert.equal(h.provider.calls.submit, 0);
  });

  test("topes: 30 s a 4k y duración automática a 1080p se rechazan sin reservar", async () => {
    const big = await h.videoQuote(await h.scene(seedance({ duration: 30, resolution: "4k" })));
    assert.equal(big.total, "12.00");
    await assert.rejects(h.videoJob(big), { errorCode: "budget_exceeded" });
    const auto = await h.videoQuote(await h.scene(seedance({ duration: -1, resolution: "1080p" })));
    assert.equal(auto.total, "6.00");
    await assert.rejects(h.videoJob(auto), { errorCode: "budget_exceeded" });
    assert.equal(await count("cost_entries"), 0);
    assert.equal(await count("jobs"), 0);
  });

  test("dos altas simultáneas que juntas rebasan el tope mensual: solo una entra", async () => {
    await h.pool.query("UPDATE budgets SET limit_amount = 100 WHERE scope_type IN ('request', 'project')");
    const q1 = await h.videoQuote(await h.scene(seedance({ duration: 30, resolution: "4k" })));
    const q2 = await h.videoQuote(await h.scene(seedance({ duration: 30, resolution: "4k" })));
    const results = await Promise.allSettled([h.videoJob(q1), h.videoJob(q2)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal(results.find((r) => r.status === "rejected").reason.errorCode, "budget_exceeded");
    assert.equal(await count("jobs"), 1);
  });

  test("costo desconocido: exige confirmación y cota; con ambas reserva la cota", async () => {
    await h.pool.query("UPDATE rates SET active_key = NULL WHERE id = 'rate-sim-seedance-2.5'");
    const scene = await h.scene(seedance());
    const noCap = await h.videoQuote(scene);
    await assert.rejects(h.videoJob(noCap, { acknowledgeUnknownCost: true }), { errorCode: "cost_unbounded" });
    const quote = await h.videoQuote(scene, { costCap: "1.00" });
    await assert.rejects(h.videoJob(quote), { errorCode: "unknown_cost_unacknowledged" });
    const { job } = await h.videoJob(quote, { acknowledgeUnknownCost: true });
    assert.deepEqual(await h.costs(job.id), ["reserve:1.00"]);
  });
});
