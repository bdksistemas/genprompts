import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { committed } from "../server/costs.mjs";
import { cancelJob, recoverJob } from "../server/jobs.mjs";
import { saveEntity } from "../server/studio.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

const seedance = (params = {}) => ({ modelId: "seedance-2.5", params: { duration: 8, resolution: "720p", aspect: "16:9", ...params }, refs: [] });

// Hallazgos de la revisión crítica de la Tarea 6 (invariante: un trabajo = un POST; el dinero no se pierde ni se duplica).
describe("revisión crítica de trabajos de video", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  test("el tope mensual no se descuadra si la reserva y su liberación caen en meses distintos", async () => {
    const { job } = await h.startVideo(seedance());
    const january = new Date("2027-01-05T15:00:00.000Z");
    await cancelJob(h.pool, job.id, { now: january });
    assert.equal(await committed(h.pool, { mode: "sim", period: "2027-01" }), 0n); // la liberación sigue al mes de su reserva
    assert.equal(await committed(h.pool, { mode: "sim", period: "2026-12" }), 0n);
    const scene = await h.scene(seedance());
    const quote = await h.videoQuote(scene, {}, { now: january });
    const next = await h.videoJob(quote, {}, { now: january }); // antes: 500 por suma mensual negativa
    assert.equal(next.job.status, "queued");
  });

  test("el worker envía los trabajos de video a /v1/videos/generations y los de imagen a la ruta por omisión", async () => {
    const paths = [];
    const spy = { ...h.provider, submit: (body, ctx) => { paths.push(ctx.path); return h.provider.submit(body, ctx); } };
    const video = await h.startVideo(seedance());
    await h.run(video.job.id, { worker: h.worker({ provider: spy }) });
    const image = await h.start("café");
    await h.run(image.job.id, { worker: h.worker({ provider: spy }) });
    assert.deepEqual(paths, ["/v1/videos/generations", undefined]); // imagen: sin path, la ruta por omisión del proveedor
  });

  test("una cota de costo enviada por un cliente viejo se ignora: no reserva ni rechaza", async () => {
    await h.pool.query("UPDATE rates SET active_key = NULL WHERE id = 'rate-sim-seedance-2.5'");
    assert.equal((await h.videoQuote(await h.scene(seedance()), { costCap: "0" })).reserveAmount, null);
    await h.pool.query("UPDATE rates SET active_key = NULL WHERE id = 'rate-sim-gpt-image-2'");
    assert.equal((await h.quote(await h.image(), { costCap: "0.00" })).reserveAmount, null);
  });

  test("completada sin salidas: se guarda el cuerpo, pide atención y «recuperar» vuelve a consultar sin reenviar ni cobrar dos veces", async () => {
    const { job } = await h.startVideo(seedance(), { prompt: "[[sim:completed_no_images]] a" });
    assert.equal(await h.run(job.id), "partial");
    const row = await h.row("jobs", job.id);
    assert.deepEqual([row.failure_code, row.attention], ["remote_incomplete", 1]);
    const [[task]] = await h.pool.query("SELECT remote_payload FROM provider_tasks WHERE job_id = ?", [job.id]);
    assert.ok(JSON.stringify(task.remote_payload).includes('\\"videos\\":[]'), "guarda el cuerpo crudo de la respuesta");
    const costs = ["reserve:0.80", "release:0.80", "charge:0.80"];
    assert.deepEqual(await h.costs(job.id), costs);

    const polls = h.provider.calls.poll;
    await recoverJob(h.pool, job.id, { now: h.clock.now() });
    assert.equal(await h.run(job.id), "partial"); // el proveedor sigue sin devolver videos
    assert.ok(h.provider.calls.poll > polls, "se reconsultó la tarea");

    // el proveedor ya entrega el video: recuperar lo baja, sin reenviar y sin duplicar el cargo
    await h.pool.query("UPDATE sim_provider_tasks SET scenario = ?", [JSON.stringify({ name: "ok", arg: null, state: {} })]);
    await recoverJob(h.pool, job.id, { now: h.clock.now() });
    assert.equal(await h.run(job.id), "available");
    assert.equal(h.provider.calls.submit, 1);
    assert.deepEqual(await h.costs(job.id), costs);
    assert.equal(Number((await h.pool.query("SELECT COUNT(*) AS n FROM takes WHERE job_id = ?", [job.id]))[0][0].n), 1);
  });

  test("el adaptador sale del tipo del trabajo, no del catálogo vivo", async () => {
    const { job } = await h.startVideo(seedance());
    await h.worker().tick(); // envía
    assert.equal((await h.row("jobs", job.id)).status, "polling");
    await h.pool.query("UPDATE jobs SET snapshot = JSON_SET(snapshot, '$.model.id', 'modelo-retirado') WHERE id = ?", [job.id]);
    assert.equal(await h.run(job.id), "available"); // con el adaptador de imagen quedaría «parcial» sin salidas
  });

  test("si el video cambia de proyecto entre cotizar y dar de alta, la cotización se invalida", async () => {
    await saveEntity(h.pool, "projects", "p2", { brandId: "b1", name: "Otro proyecto" });
    const scene = await h.scene(seedance());
    const quote = await h.videoQuote(scene);
    await h.pool.query("UPDATE videos SET project_id = 'p2' WHERE id = ?", [scene.videoId]);
    await assert.rejects(h.videoJob(quote), { errorCode: "quote_invalidated" });
    assert.equal(Number((await h.pool.query("SELECT COUNT(*) AS n FROM cost_entries"))[0][0].n), 0);
  });

  test("un fallo remoto sin costo informado deja la marca de atención", async () => {
    const { job } = await h.startVideo(seedance(), { prompt: "[[sim:remote_failed_no_cost]] a" });
    assert.equal(await h.run(job.id), "failed");
    const row = await h.row("jobs", job.id);
    assert.deepEqual([row.cost_state, row.attention], ["unconfirmed", 1]);
  });
});
