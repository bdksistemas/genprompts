import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { getUsdMxn, setUsdMxn } from "../server/costs.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

describe("tipo de cambio USD→MXN en Configuración", { skip }, () => {
  let h;
  const envBefore = process.env.USD_MXN;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); delete process.env.USD_MXN; });
  after(async () => {
    if (envBefore === undefined) delete process.env.USD_MXN; else process.env.USD_MXN = envBefore;
    await h?.close();
  });

  test("sin dato ni variable no hay tipo de cambio; el guardado manda sobre USD_MXN y el último gana", async () => {
    assert.equal(await getUsdMxn(h.pool), null);
    process.env.USD_MXN = "20";
    assert.equal((await getUsdMxn(h.pool)).rate, "20");
    assert.equal((await setUsdMxn(h.pool, { rate: "17,35" }, new Date("2026-12-21T12:00:00Z"))).rate, "17.35");
    assert.equal((await setUsdMxn(h.pool, { rate: 18 }, new Date("2026-12-22T12:00:00Z"))).rate, "18");
    const now = await getUsdMxn(h.pool);
    assert.deepEqual([now.rate, now.source], ["18", "Configuración (manual)"]);
  });

  test("valores inválidos: 422 y no se guarda nada", async () => {
    for (const rate of ["", "abc", "0", "0.5", "501", "-3", "17.1234567", "1e2", null]) {
      await assert.rejects(setUsdMxn(h.pool, { rate }), { statusCode: 422 }, String(rate));
    }
    assert.equal(await getUsdMxn(h.pool), null);
  });

  test("la cotización nueva usa el tipo de cambio guardado (sin tocar .env)", async () => {
    await setUsdMxn(h.pool, { rate: "17.5" });
    const quote = await h.videoQuote(await h.scene({ modelId: "seedance-2.5", params: { duration: 8, resolution: "720p", aspect: "16:9" }, refs: [] }));
    assert.equal(quote.total, "0.80");
    assert.equal(quote.totalMxn, "14.00"); // 0.80 USD × 17.5
  });
});
