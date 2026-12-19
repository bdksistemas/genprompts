import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { parseTask } from "../server/adapters/apimart-image.mjs";
import { reconcileJob } from "../server/jobs.mjs";
import { createLiveProvider } from "../server/providers/apimart-live.mjs";
import { sendJson, startFakeApimart } from "./helpers/fake-apimart.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

// Hallazgos Important de la revisión de Fable (Tarea 10).

const task = (extra) => JSON.stringify({ code: 200, data: { id: "t", status: "completed", result: { images: [] }, ...extra } });

describe("#1 un costo ilegible no es cero", () => {
  test("cadena vacía, espacios, hex o exponente → costo desconocido (null)", () => {
    for (const value of ["", "  ", "0x10", "1e3", "abc", "-1", "NaN", null, {}, []]) {
      const parsed = parseTask(200, task({ cost: value, credits_cost: value }));
      assert.equal(parsed.cost, null, JSON.stringify(value));
      assert.equal(parsed.credits, null, JSON.stringify(value));
    }
  });

  test("números y decimales en texto válidos se conservan; el cero real sigue siendo cero", () => {
    assert.equal(parseTask(200, task({ cost: 0 })).cost, 0);
    assert.equal(parseTask(200, task({ cost: "0" })).cost, 0);
    assert.equal(parseTask(200, task({ cost: " 0.05 " })).cost, 0.05);
    assert.equal(parseTask(200, task({ cost: 0.004792, credits_cost: "0.04792" })).credits, 0.04792);
  });
});

describe("#2 una tarea completada con costo 0 no se liquida como gratis; #3 modo distinto no se toca", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  // Proveedor que reporta costo 0 en las tareas completadas.
  const zeroCost = (extra) => ({
    ...h.provider,
    ...extra,
    getTask: async (...args) => {
      const reply = await h.provider.getTask(...args);
      const body = JSON.parse(reply.bodyText);
      if (body.data?.status === "completed") {
        body.data.cost = 0;
        body.data.credits_cost = 0;
      }
      return { ...reply, bodyText: JSON.stringify(body) };
    }
  });

  for (const [unit, creditUsd] of [["usd", null], ["credits", "0.1"]]) {
    test(`unidad ${unit}: completada con costo 0 → sin confirmar, reserva retenida, atención`, async () => {
      const { job } = await h.start("café");
      const status = await h.run(job.id, { worker: h.worker({ provider: zeroCost({ costUnit: unit, creditUsd }) }) });
      assert.equal(status, "available");
      const row = await h.row("jobs", job.id);
      assert.equal(row.cost_state, "unconfirmed");
      assert.equal(row.attention, 1);
      assert.deepEqual(await h.costs(job.id), ["reserve:0.04"]);
    });
  }

  test("un fallo con costo 0 en unidad unverified sigue liberando la reserva", async () => {
    const { job } = await h.start("[[sim:remote_failed_zero_cost]] café");
    assert.equal(await h.run(job.id, { worker: h.worker({ provider: { ...h.provider, costUnit: "unverified" } }) }), "failed");
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04"]);
  });

  test("#3 sondeo: un trabajo de otro modo no se consulta; queda marcado y sin cambios", async () => {
    const { job } = await h.start("café");
    await h.worker().drain(); // envía
    assert.equal((await h.row("jobs", job.id)).status, "polling");
    await h.pool.query("UPDATE jobs SET mode = 'live' WHERE id = ?", [job.id]);
    const polls = h.provider.calls.poll;
    h.clock.advance(10 * 60_000);
    await h.worker().drain();
    assert.equal(h.provider.calls.poll, polls, "no se consultó al proveedor");
    const row = await h.row("jobs", job.id);
    assert.equal(row.status, "polling");
    assert.equal(row.attention, 1);
    assert.equal(row.locked_by, null);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04"]);
  });

  test("#3 descarga: un trabajo de otro modo no se descarga ni se guarda como real", async () => {
    const { job } = await h.start("café");
    // Al terminar el sondeo el trabajo cambia de modo (como si se reiniciara el servicio en otro modo).
    const flipping = {
      ...h.provider,
      getTask: async (...args) => {
        const reply = await h.provider.getTask(...args);
        if (JSON.parse(reply.bodyText).data?.status === "completed") {
          await h.pool.query("UPDATE jobs SET mode = 'live' WHERE id = ?", [job.id]);
        }
        return reply;
      }
    };
    for (let i = 0; i < 6; i += 1) {
      await h.worker({ provider: flipping }).drain();
      h.clock.advance(70_000);
    }
    const row = await h.row("jobs", job.id);
    assert.equal(row.status, "downloading");
    assert.equal(h.provider.calls.download, 0);
    assert.equal(row.attention, 1);
    const [assets] = await h.pool.query("SELECT id FROM assets WHERE source_job_id = ?", [job.id]);
    assert.equal(assets.length, 0);
  });

  test("#3 conciliar: un ID de otro modo se rechaza con 409 y el trabajo no cambia", async () => {
    const { job } = await h.start("[[sim:lose_response_accepted]] café");
    assert.equal(await h.run(job.id), "unverified");
    const [[{ task_id: remote }]] = await h.pool.query("SELECT task_id FROM sim_provider_tasks");
    await h.pool.query("UPDATE jobs SET mode = 'live' WHERE id = ?", [job.id]);
    await assert.rejects(reconcileJob(h.pool, h.provider, job.id, { remoteTaskId: remote }, { now: h.clock.now() }), { statusCode: 409 });
    assert.equal((await h.row("jobs", job.id)).status, "unverified");
  });
});

// Menores #5 y #7 (se arreglan antes de la validación real).
describe("#5 fallos TLS y de armado de la petición: no se envió nada", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  for (const code of ["SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_NOT_YET_VALID", "EREQUEST"]) {
    test(`${code}: falla sin envío, una sola llamada y se libera la reserva`, async () => {
      let submits = 0;
      const provider = { ...h.provider, submit: async () => { submits += 1; throw Object.assign(new Error("tls"), { code }); } };
      const { job } = await h.start("café");
      assert.equal(await h.run(job.id, { worker: h.worker({ provider }) }), "failed");
      assert.equal((await h.row("jobs", job.id)).failure_code, "not_sent");
      assert.equal(submits, 1);
      assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04"]);
    });
  }

  test("una clave con carácter inválido falla al armar la petición con EREQUEST y sin tocar la red", async () => {
    const fake = await startFakeApimart();
    try {
      const config = { apiKey: "mala\nclave", resultHosts: [], costUnit: "unverified", creditUsd: null, unverifiedOk: [] };
      const provider = createLiveProvider({ pool: null, storage: null, config, baseUrl: fake.baseUrl, allowLoopback: true });
      await assert.rejects(provider.submit({ prompt: "x" }), (error) => error.code === "EREQUEST" && !error.message.includes("mala"));
      assert.equal(fake.calls.length, 0);
    } finally {
      await fake.close();
    }
  });
});

describe("#7 expires_at de la subida", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  async function uploadWith(expiresAt) {
    const fake = await startFakeApimart((req, res) => sendJson(res, 200, { url: "https://upload.apimart.ai/f/a.png", expires_at: expiresAt }));
    const config = { apiKey: "K", resultHosts: [], costUnit: "unverified", creditUsd: null, unverifiedOk: [] };
    const provider = createLiveProvider({ pool: h.pool, storage: h.storage, config, baseUrl: fake.baseUrl, allowLoopback: true });
    try {
      const asset = await h.asset("image");
      const url = await provider.referenceUrl(asset.id);
      const [[row]] = await h.pool.query("SELECT expires_at FROM provider_uploads");
      return { url, expires: new Date(row.expires_at).getTime() };
    } finally {
      await fake.close();
    }
  }
  const threeDays = 3 * 86400_000;

  test("en milisegundos se interpreta como milisegundos (no rompe el INSERT)", async () => {
    const { url, expires } = await uploadWith(Date.now() + 2 * 86400_000);
    assert.equal(url, "https://upload.apimart.ai/f/a.png");
    assert.ok(Math.abs(expires - (Date.now() + 2 * 86400_000)) < 60_000);
  });

  test("un vencimiento absurdo se acota a hoy + la retención", async () => {
    for (const value of [9e15, Math.floor(Date.now() / 1000) + 30 * 86400, Date.now() + 30 * 86400_000]) {
      await h.reset();
      const { expires } = await uploadWith(value);
      assert.ok(expires <= Date.now() + threeDays + 60_000, String(value));
      assert.ok(expires > Date.now() + threeDays - 3600_000, String(value));
    }
  });

  test("sin vencimiento, no numérico o en el pasado: no se reutiliza (expira ya)", async () => {
    for (const value of [undefined, "mañana", 0, -5, 1000, 253402300800]) { // 253402300800 s (año 9999) se lee como ms = 1978: vencido, lado seguro
      await h.reset();
      const { expires } = await uploadWith(value);
      assert.ok(expires <= Date.now() + 5000, String(value));
    }
  });
});
