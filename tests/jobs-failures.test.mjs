import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { reconcileJob, recoverJob, resolveJob } from "../server/jobs.mjs";
import { Crash } from "../server/worker.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

const lockExpiry = 4 * 60_000; // mayor que el bloqueo de envío (3 min)

describe("fallos, reinicios y cobros (proveedor simulado)", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  const remoteIds = async () => (await h.pool.query("SELECT task_id FROM sim_provider_tasks"))[0].map((r) => r.task_id);
  const status = async (id) => (await h.row("jobs", id)).status;

  test("respuesta perdida pero aceptada: Envío por verificar, UN solo POST, y se concilia con el ID", async () => {
    const { job } = await h.start("[[sim:lose_response_accepted]] café");
    assert.equal(await h.run(job.id), "unverified");
    assert.equal(h.provider.calls.submit, 1);

    // pasa el tiempo y el worker sigue corriendo: jamás reenvía
    for (let i = 0; i < 5; i += 1) { h.clock.advance(10 * 60_000); await h.worker().drain(); }
    assert.equal(h.provider.calls.submit, 1);
    assert.equal(await status(job.id), "unverified");
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04"]); // la reserva NO se libera

    const sinId = await reconcileJob(h.pool, h.provider, job.id, {}, { now: h.clock.now() });
    assert.equal(sinId.reconciled, false);
    await assert.rejects(reconcileJob(h.pool, h.provider, job.id, { remoteTaskId: "no-existe-123" }), { statusCode: 422 });

    const [remote] = await remoteIds();
    const done = await reconcileJob(h.pool, h.provider, job.id, { remoteTaskId: remote }, { now: h.clock.now() });
    assert.equal(done.job.status, "polling");
    assert.equal(await h.run(job.id), "available");
    assert.equal(h.provider.calls.submit, 1);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04", "charge:0.04"]);
  });

  test("respuesta perdida y no aceptada: se cierra con evidencia y solo entonces se libera la reserva", async () => {
    const { job } = await h.start("[[sim:lose_response_not_accepted]] café");
    assert.equal(await h.run(job.id), "unverified");
    await assert.rejects(resolveJob(h.pool, job.id, { resolution: "not_sent", note: "" }), { statusCode: 422 });
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04"]);

    const closed = await resolveJob(h.pool, job.id, { resolution: "not_sent", note: "Panel de APIMart sin tarea" }, { now: h.clock.now() });
    assert.equal(closed.status, "failed");
    assert.equal(closed.failureCode, "closed_not_sent");
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04"]);
    assert.equal(h.provider.calls.submit, 1);
  });

  test("5xx, cuerpo ilegible o 200 sin task_id son ambiguos: nunca se reenvían", async () => {
    for (const scenario of ["http_500", "http_502", "malformed_200", "ok_without_task_id"]) {
      const before = h.provider.calls.submit;
      const { job } = await h.start(`[[sim:${scenario}]] ${scenario}`);
      assert.equal(await h.run(job.id), "unverified", scenario);
      h.clock.advance(3600_000);
      await h.worker().drain();
      assert.equal(h.provider.calls.submit - before, 1, scenario);
      assert.deepEqual(await h.costs(job.id), ["reserve:0.04"], scenario);
    }
  });

  test("rechazos definitivos (400/401/402/429) y conexión rehusada liberan la reserva sin reenviar", async () => {
    const expected = { http_400: "invalid_request_error", http_401: "authentication_error", http_402: "payment_required", http_429: "rate_limit_error", connection_refused: "not_sent" };
    for (const [scenario, code] of Object.entries(expected)) {
      const before = h.provider.calls.submit;
      const { job } = await h.start(`[[sim:${scenario}]] ${scenario}`);
      assert.equal(await h.run(job.id), "failed", scenario);
      assert.equal((await h.row("jobs", job.id)).failure_code, code, scenario);
      h.clock.advance(3600_000);
      await h.worker().drain();
      assert.equal(h.provider.calls.submit - before, 1, scenario);
      assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04"], scenario);
    }
  });

  test("el proceso muere antes del POST: queda por verificar y no se envía nada", async () => {
    const { job } = await h.start("antes");
    const dying = h.worker({ hooks: { beforePost: () => { throw new Crash(); } } });
    await assert.rejects(dying.drain(), Crash);
    assert.equal(await status(job.id), "submitting");

    h.clock.advance(lockExpiry);
    await h.worker().drain();
    assert.equal(await status(job.id), "unverified");
    assert.equal(h.provider.calls.submit, 0);
    assert.equal((await h.row("provider_tasks", (await h.pool.query("SELECT id FROM provider_tasks WHERE job_id = ?", [job.id]))[0][0].id)).status, "unverified");
  });

  test("muere tras recibir la respuesta pero antes de la bitácora: por verificar, un solo POST", async () => {
    const { job } = await h.start("despues");
    const dying = h.worker({ hooks: { afterPostBeforeJournal: () => { throw new Crash(); } } });
    await assert.rejects(dying.drain(), Crash);
    h.clock.advance(lockExpiry);
    await h.worker().drain();
    assert.equal(await status(job.id), "unverified");
    assert.equal(h.provider.calls.submit, 1);
    // la tarea SÍ existe en el proveedor: el operador la encuentra y concilia
    const [remote] = await remoteIds();
    await reconcileJob(h.pool, h.provider, job.id, { remoteTaskId: remote }, { now: h.clock.now() });
    assert.equal(await h.run(job.id), "available");
    assert.equal(h.provider.calls.submit, 1);
  });

  test("muere tras la bitácora pero antes de guardar en la base: la bitácora completa el ID al reiniciar", async () => {
    const { job } = await h.start("bitacora");
    const dying = h.worker({ hooks: { afterJournalBeforeDb: () => { throw new Crash(); } } });
    await assert.rejects(dying.drain(), Crash);
    assert.equal(await status(job.id), "submitting");

    h.clock.advance(lockExpiry);
    assert.equal(await h.run(job.id), "available"); // submitting -> unverified -> (bitácora) polling -> available
    assert.equal(h.provider.calls.submit, 1);
    const events = (await h.pool.query("SELECT type FROM job_events WHERE job_id = ? ORDER BY id", [job.id]))[0].map((e) => e.type);
    assert.ok(events.includes("lock_expired_during_submit"));
    assert.ok(events.includes("recovered_from_journal"));
  });

  test("dos workers a la vez sobre un mismo trabajo envían una sola vez", async () => {
    const jobs = [];
    for (let i = 0; i < 4; i += 1) jobs.push((await h.start(`carrera ${i}`)).job);
    await Promise.all([h.worker().drain(), h.worker().drain(), h.worker().drain()]);
    assert.equal(h.provider.calls.submit, 4);
    const [rows] = await h.pool.query("SELECT job_id, COUNT(*) AS n FROM provider_tasks GROUP BY job_id");
    assert.ok(rows.every((r) => Number(r.n) === 1));
  });

  test("fallo remoto: con costo reportado se cobra ese costo; sin costo la reserva queda sin confirmar", async () => {
    const withCost = (await h.start("[[sim:remote_failed_with_cost]] a")).job;
    assert.equal(await h.run(withCost.id), "failed");
    assert.equal((await h.row("jobs", withCost.id)).failure_code, "remote_failed");
    assert.deepEqual(await h.costs(withCost.id), ["reserve:0.04", "release:0.04", "charge:0.02"]);

    const noCost = (await h.start("[[sim:remote_failed_no_cost]] b")).job;
    assert.equal(await h.run(noCost.id), "failed");
    const row = await h.row("jobs", noCost.id);
    assert.equal(row.cost_state, "unconfirmed"); // un fallo NO es costo cero
    assert.deepEqual(await h.costs(noCost.id), ["reserve:0.04"]);

    await assert.rejects(resolveJob(h.pool, noCost.id, { resolution: "confirm_cost", note: "ok bien", amount: "" }), { statusCode: 422 });
    await resolveJob(h.pool, noCost.id, { resolution: "confirm_cost", note: "Cargo visto en el panel", amount: "0.01" }, { now: h.clock.now() });
    assert.deepEqual(await h.costs(noCost.id), ["reserve:0.04", "release:0.04", "charge:0.01"]);
    assert.equal((await h.row("jobs", noCost.id)).cost_state, "charged");
  });

  test("resultado parcial: se conservan las imágenes recibidas y se marca Parcial", async () => {
    const parcial = (await h.start("[[sim:partial:2of4]] p", { params: { n: 4 } })).job;
    assert.equal(await h.run(parcial.id), "partial");
    assert.equal((await h.row("jobs", parcial.id)).failure_code, "remote_incomplete");
    const [[{ total }]] = await h.pool.query("SELECT COUNT(*) AS total FROM image_variants WHERE job_id = ?", [parcial.id]);
    assert.equal(Number(total), 2);

    const vacio = (await h.start("[[sim:completed_no_images]] v")).job;
    assert.equal(await h.run(vacio.id), "partial");
    assert.equal((await h.row("jobs", vacio.id)).failure_code, "remote_incomplete");
  });

  test("URL vencida: se vuelve a consultar la tarea y se descarga sin regenerar; si no se recupera, queda Parcial", async () => {
    const fresh = (await h.start("[[sim:url_expired_then_fresh]] f")).job;
    assert.equal(await h.run(fresh.id), "available");
    assert.equal(h.provider.calls.submit, 1);

    const submitsBefore = h.provider.calls.submit;
    const forever = (await h.start("[[sim:url_expired_forever]] e")).job;
    assert.equal(await h.run(forever.id), "partial");
    assert.equal((await h.row("jobs", forever.id)).failure_code, "result_expired");
    const recovered = await recoverJob(h.pool, forever.id, { now: h.clock.now() });
    assert.equal(recovered.status, "downloading");
    assert.equal(await h.run(forever.id), "partial");
    assert.equal(h.provider.calls.submit, submitsBefore + 1); // solo el envío del propio trabajo; recuperar no regenera
  });

  test("muere a media descarga: otro worker termina sin duplicar variantes", async () => {
    const { job } = await h.start("descarga", { params: { n: 2 } });
    const dying = h.worker({ hooks: { midDownload: () => { throw new Crash(); } } });
    let crashed = false;
    for (let i = 0; i < 20 && !crashed; i += 1) {
      try { await dying.drain(); } catch (error) { if (!(error instanceof Crash)) throw error; crashed = true; }
      h.clock.advance(70_000);
    }
    assert.ok(crashed);
    assert.equal(await status(job.id), "downloading");
    h.clock.advance(3 * 60_000);
    assert.equal(await h.run(job.id), "available");
    const [[{ total }]] = await h.pool.query("SELECT COUNT(*) AS total FROM image_variants WHERE job_id = ?", [job.id]);
    assert.equal(Number(total), 2);
    assert.equal(h.provider.calls.submit, 1);
  });

  test("demora: pasa a Demorado, sigue sondeando y NUNCA falla por tiempo local", async () => {
    const { job } = await h.start("[[sim:stuck]] lento");
    for (let i = 0; i < 12; i += 1) { await h.worker().drain(); h.clock.advance(6 * 60_000); }
    const row = await h.row("jobs", job.id);
    assert.equal(row.status, "polling");
    assert.ok(row.delayed_at);
    const { getJob } = await import("../server/jobs.mjs");
    assert.equal((await getJob(h.pool, job.id)).label, "Demorado");
    assert.equal(h.provider.calls.submit, 1);
  });

  test("los dos vocabularios de estado del proveedor y un estado desconocido se toleran", async () => {
    for (const scenario of ["vocab_a", "vocab_b", "unknown_status"]) {
      const { job } = await h.start(`[[sim:${scenario}]] ${scenario}`);
      assert.equal(await h.run(job.id), "available", scenario);
    }
  });

  test("tarea 404 en el proveedor: pide atención pero no se marca fallida", async () => {
    const { job } = await h.start("[[sim:task_404]] x");
    for (let i = 0; i < 6; i += 1) { await h.worker().drain(); h.clock.advance(70_000); }
    const row = await h.row("jobs", job.id);
    assert.equal(row.status, "polling");
    assert.equal(row.attention, 1);
  });

  test("un ID remoto no puede asignarse a dos trabajos", async () => {
    const a = (await h.start("[[sim:lose_response_accepted]] a")).job;
    await h.run(a.id);
    const [remote] = await remoteIds();
    await reconcileJob(h.pool, h.provider, a.id, { remoteTaskId: remote }, { now: h.clock.now() });
    const b = (await h.start("[[sim:lose_response_not_accepted]] b")).job;
    await h.run(b.id);
    await assert.rejects(reconcileJob(h.pool, h.provider, b.id, { remoteTaskId: remote }, { now: h.clock.now() }), { statusCode: 409 });
  });
});
