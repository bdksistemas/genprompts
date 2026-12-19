import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";
import { createProvider, modeInfo } from "../server/providers/index.mjs";

const KEY = "KEY-CENTINELA-SEND";
const PASSWORD = "PASS-CENTINELA-SEND-123";
const liveEnv = {
  ENABLE_LIVE_GENERATION: "true", APIMART_API_KEY: KEY, APP_PASSWORD: PASSWORD, TRUSTED_PROXY: "false",
  DB_HOST: "127.0.0.1", DB_USER: "root", DB_NAME: "x"
};

describe("envío: referencias, Idempotency-Key y elección de proveedor", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  test("el worker espera referenceUrl (async) y pasa el Idempotency-Key = id del trabajo", async () => {
    const seen = [];
    const provider = {
      ...h.provider,
      referenceUrl: async (assetId) => `https://upload.test/${assetId}.png`,
      submit: (body, ctx) => { seen.push({ body, ctx }); return h.provider.submit(body, ctx); }
    };
    const asset = await h.asset("image");
    const image = await h.image("café");
    const quote = await h.quote(image, { referenceAssetIds: [asset.id] });
    const { job } = await h.job(quote);
    assert.equal(await h.run(job.id, { worker: h.worker({ provider }) }), "available");
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].body.image_urls, [`https://upload.test/${asset.id}.png`]);
    assert.deepEqual(seen[0].ctx, { idempotencyKey: job.id });
  });

  test("si la subida de la referencia falla: el trabajo falla SIN envío y se libera la reserva", async () => {
    let submits = 0;
    const provider = {
      ...h.provider,
      referenceUrl: async () => { throw new Error("No se pudo subir la referencia: HTTP 500"); },
      submit: () => { submits += 1; throw new Error("no debía enviarse"); }
    };
    const asset = await h.asset("image");
    const image = await h.image("café");
    const quote = await h.quote(image, { referenceAssetIds: [asset.id] });
    const { job } = await h.job(quote);
    assert.equal(await h.run(job.id, { worker: h.worker({ provider }) }), "failed");
    const row = await h.row("jobs", job.id);
    assert.equal(row.failure_code, "reference_upload_failed");
    assert.equal(row.cost_state, "released");
    assert.equal(submits, 0);
    assert.deepEqual(await h.costs(job.id), ["reserve:0.04", "release:0.04"]);
  });

  test("mode_mismatch sigue vigente: un trabajo sim no se envía con un proveedor live", async () => {
    let submits = 0;
    const provider = { ...h.provider, mode: "live", submit: () => { submits += 1; } };
    const { job } = await h.start("café");
    assert.equal(await h.run(job.id, { worker: h.worker({ provider }), steps: 3 }), "failed");
    assert.equal((await h.row("jobs", job.id)).failure_code, "mode_mismatch");
    assert.equal(submits, 0);
  });
});

describe("createProvider y modeInfo", () => {
  test("sin modo real pedido (o en pruebas) es el simulador", () => {
    assert.equal(createProvider({ pool: null }).mode, "sim");
    assert.equal(createProvider({ pool: null, env: {} }).mode, "sim");
    assert.equal(createProvider({ pool: null, env: { ...liveEnv, NODE_ENV: "test" } }).mode, "sim");
    assert.equal(modeInfo({}).mode, "sim");
    assert.equal(modeInfo({ ...liveEnv, NODE_ENV: "test" }).mode, "sim");
  });

  test("modo real incompleto: lanza nombrando variables y sin imprimir valores", () => {
    const incomplete = { ...liveEnv };
    delete incomplete.TRUSTED_PROXY;
    assert.throws(
      () => createProvider({ pool: null, env: incomplete }),
      (error) => /TRUSTED_PROXY/.test(error.message) && !error.message.includes(KEY) && !error.message.includes(PASSWORD)
    );
  });

  test("modo real completo: proveedor live con la unidad configurada; modeInfo no contiene la clave", () => {
    const provider = createProvider({ pool: null, storage: null, env: { ...liveEnv, APIMART_COST_UNIT: "credits", APIMART_CREDIT_USD: "0.1" } });
    assert.equal(provider.mode, "live");
    assert.equal(provider.name, "apimart");
    assert.equal(provider.costUnit, "credits");
    assert.equal(provider.creditUsd, "0.1");
    const info = modeInfo(liveEnv);
    assert.equal(info.mode, "live");
    assert.ok(!JSON.stringify(info).includes(KEY));
  });
});
