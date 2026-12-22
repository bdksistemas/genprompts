import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { listImages } from "../server/images.mjs";
import { getJob } from "../server/jobs.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

// Liquidación del costo remoto según la unidad del proveedor (#5). El simulador reporta cost = 0.04 y credits_cost = 0.4.
describe("costo remoto por unidad", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  const withUnit = (costUnit, creditUsd = null) => ({ ...h.provider, costUnit, creditUsd });
  const runWith = async (provider, prompt) => {
    const { job } = await h.start(prompt);
    const status = await h.run(job.id, { worker: h.worker({ provider }) });
    return { job, status, row: await h.row("jobs", job.id) };
  };
  const events = async (jobId, type) => (await h.pool.query("SELECT detail FROM job_events WHERE job_id = ? AND type = ?", [jobId, type]))[0];

  test("el simulador declara unidad usd", () => {
    assert.equal(h.provider.costUnit, "usd");
    assert.equal(h.provider.creditUsd, null);
  });

  test("unverified + tarea completada con costo: la reserva se retiene y queda sin confirmar con atención", async () => {
    const { job, status, row } = await runWith(withUnit("unverified"), "café");
    assert.equal(status, "available");
    assert.equal(row.cost_state, "unconfirmed");
    assert.equal(row.attention, 1, "la marca sigue visible tras la descarga");
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04"]);
    const [event] = await events(job.id, "cost_unconfirmed");
    const detail = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail;
    assert.deepEqual(detail.remoteCost, [0.04]);
    assert.deepEqual(detail.remoteCredits, [0.4]);
  });

  test("unverified + fallo con costo exactamente 0: libera la reserva", async () => {
    const { job, status, row } = await runWith(withUnit("unverified"), "[[sim:remote_failed_zero_cost]] café");
    assert.equal(status, "failed");
    assert.equal(row.cost_state, "released");
    assert.equal(row.attention, 0);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04"]);
  });

  test("unverified + fallo con costo > 0 o sin costo: retiene la reserva", async () => {
    for (const scenario of ["remote_failed_with_cost", "remote_failed_no_cost"]) {
      const { job, status, row } = await runWith(withUnit("unverified"), `[[sim:${scenario}]] ${scenario}`);
      assert.equal(status, "failed", scenario);
      assert.equal(row.cost_state, "unconfirmed", scenario);
      assert.equal(row.attention, 1, scenario);
      assert.deepEqual(await h.costs(job.id), ["reserve:0.04"], scenario);
    }
  });

  test("usd: liquida como siempre (cargo reemplaza reserva)", async () => {
    const { job, status, row } = await runWith(withUnit("usd"), "café");
    assert.equal(status, "available");
    assert.equal(row.cost_state, "charged");
    assert.equal(row.attention, 0);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04", "charge:0.04"]);
  });

  test("credits con factor: el cargo es créditos × USD por crédito", async () => {
    const { job, status, row } = await runWith(withUnit("credits", "0.05"), "café");
    assert.equal(status, "available");
    assert.equal(row.cost_state, "charged");
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04", "charge:0.02"]); // 0.4 créditos × 0.05
  });

  test("credits sin factor: sin confirmar", async () => {
    const { job, row } = await runWith(withUnit("credits", null), "café");
    assert.equal(row.cost_state, "unconfirmed");
    assert.equal(row.attention, 1);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04"]);
  });

  test("el cargo real sale en el detalle del trabajo y en la variante de la galería (créditos, USD, sin MXN si no hay tipo de cambio)", async () => {
    const { job } = await runWith(withUnit("usd"), "café");
    const expected = { credits: "0.4000", usd: "0.0400", mxn: null };
    const detail = await getJob(h.pool, job.id);
    assert.deepEqual({ credits: detail.charge.credits, usd: detail.charge.usd, mxn: detail.charge.mxn }, expected);
    const [image] = (await listImages(h.pool, { brandId: "b1" })).images;
    assert.deepEqual(image.variants[0].cost, expected);
  });
});
