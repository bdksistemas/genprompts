import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { sniffImage } from "../server/media-sniff.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

describe("trabajos de imagen (proveedor simulado)", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  test("camino feliz: cotiza, reserva, genera, descarga y reemplaza la reserva por el cargo", async () => {
    const { job, quote } = await h.start("Un café", { params: { n: 2 } });
    assert.equal(quote.total, "0.08");
    assert.equal(job.status, "queued");
    assert.deepEqual(await h.costs(job.id), ["reserve:0.08"]);

    assert.equal(await h.run(job.id), "available");
    assert.equal(h.provider.calls.submit, 1);
    const [variants] = await h.pool.query("SELECT v.*, a.storage_key, a.is_simulated FROM image_variants v JOIN assets a ON a.id = v.asset_id WHERE v.job_id = ?", [job.id]);
    assert.equal(variants.length, 2);
    assert.ok(variants.every((v) => v.is_simulated === 1));
    const file = readFileSync(h.storage.absolute(variants[0].storage_key));
    assert.deepEqual(sniffImage(file), { mime: "image/png", width: 1024, height: 1024 });
    assert.ok(file.includes("BDK-SIMULADO"));
    // la reserva se libera y se cobra lo confirmado: nunca se suman
    assert.deepEqual(await h.costs(job.id), ["reserve:0.08", "release:0.08", "charge:0.08"]);
  });

  test("doble clic, recarga y otra clave con la misma cotización devuelven el mismo trabajo", async () => {
    const image = await h.image();
    const quote = await h.quote(image);
    const first = await h.job(quote, { idempotencyKey: "clave-uno-123" });
    const again = await h.job(quote, { idempotencyKey: "clave-uno-123" });
    const other = await h.job(quote, { idempotencyKey: "clave-dos-456" });
    assert.equal(first.replay, false);
    assert.equal(again.replay, true);
    assert.equal(other.replay, true);
    assert.equal(again.job.id, first.job.id);
    assert.equal(other.job.id, first.job.id);
    assert.equal((await h.costs(first.job.id)).length, 1);

    const second = await h.quote(await h.image("otra imagen"));
    await assert.rejects(h.job(second, { idempotencyKey: "clave-uno-123" }), { errorCode: "key_reused" });
    await assert.rejects(h.job(second, { idempotencyKey: "corta" }), { errorCode: "idempotency_key_required" });
  });

  test("dos altas simultáneas de la misma cotización crean un solo trabajo y una sola reserva", async () => {
    const quote = await h.quote(await h.image());
    const results = await Promise.all([1, 2, 3, 4].map((n) => h.job(quote, { idempotencyKey: `carrera-clave-${n}` })));
    assert.equal(new Set(results.map((r) => r.job.id)).size, 1);
    const [[{ total }]] = await h.pool.query("SELECT COUNT(*) AS total FROM cost_entries WHERE kind = 'reserve'");
    assert.equal(Number(total), 1);
  });

  test("dos solicitudes simultáneas no rebasan el tope mensual compartido", async () => {
    await h.pool.query("UPDATE budgets SET limit_amount = 0.20 WHERE scope_type = 'global' AND mode = 'sim'");
    const a = await h.quote(await h.image("uno"), { params: { n: 3 } }); // 0.12
    const b = await h.quote(await h.image("dos"), { params: { n: 3 } }); // 0.12
    const settled = await Promise.allSettled([h.job(a), h.job(b)]);
    assert.equal(settled.filter((r) => r.status === "fulfilled").length, 1);
    const failed = settled.find((r) => r.status === "rejected");
    assert.equal(failed.reason.errorCode, "budget_exceeded");
  });

  test("topes por trabajo y por proyecto", async () => {
    await h.pool.query("UPDATE budgets SET limit_amount = 0.10 WHERE scope_type = 'request' AND mode = 'sim'");
    await assert.rejects(h.job(await h.quote(await h.image(), { params: { n: 4 } })), { errorCode: "budget_exceeded" }); // 0.16 > 0.10
    await h.pool.query("UPDATE budgets SET limit_amount = 2 WHERE scope_type = 'request'");
    await h.pool.query("UPDATE budgets SET limit_amount = 0.20 WHERE scope_type = 'project' AND mode = 'sim'");
    await h.job(await h.quote(await h.image("a"), { params: { n: 3 } })); // 0.12
    await assert.rejects(h.job(await h.quote(await h.image("b"), { params: { n: 3 } })), { errorCode: "budget_exceeded" });
  });

  test("costo desconocido no es cero ni bloquea: se genera sin reserva ni cota (el cargo real llega al terminar)", async () => {
    await h.pool.query("UPDATE rates SET active_key = NULL, valid_to = UTC_TIMESTAMP(3)");
    const image = await h.image();
    const quote = await h.quote(image, { costCap: "0.50" }); // la cota ya no existe: se ignora
    assert.equal(quote.costStatus, "unknown");
    assert.equal(quote.total, null);
    assert.equal(quote.credits, null);
    assert.equal(quote.reserveAmount, null);
    assert.ok(quote.warnings.some((w) => w.includes("Costo desconocido")));
    const { job } = await h.job(quote);
    assert.deepEqual(await h.costs(job.id), []);
    assert.equal(await h.run(job.id), "available"); // un trabajo sin reserva completa su ciclo
  });

  test("la cotización muestra créditos (1 crédito = 0.10 USD) además de USD", async () => {
    const quote = await h.quote(await h.image());
    assert.equal(quote.total, "0.04");
    assert.equal(quote.credits, "0.4000");
  });

  test("el total en MXN sale de la variable USD_MXN cuando no hay tipo de cambio guardado", async () => {
    const before = process.env.USD_MXN;
    try {
      delete process.env.USD_MXN;
      assert.equal((await h.quote(await h.image("a"))).totalMxn, null);
      process.env.USD_MXN = "17.5";
      const quote = await h.quote(await h.image("b"));
      assert.equal(quote.total, "0.04");
      assert.equal(quote.totalMxn, "0.70"); // 0.04 × 17.5
    } finally {
      if (before === undefined) delete process.env.USD_MXN; else process.env.USD_MXN = before;
    }
  });

  test("sin tarifa, la cotización muestra el último costo real observado con las mismas especificaciones", async () => {
    const first = await h.start("foto");
    assert.equal(await h.run(first.job.id), "available");
    await h.pool.query("UPDATE rates SET active_key = NULL, valid_to = UTC_TIMESTAMP(3)");
    const quote = await h.quote(await h.image("otra"));
    assert.equal(quote.costStatus, "unknown");
    assert.ok(quote.lastObserved, "debe haber referencia del trabajo anterior");
    assert.match(quote.lastObserved.credits, /^\d+\.\d{4}$/);
    assert.match(quote.lastObserved.usd, /^\d+\.\d{4}$/);
    const other = await h.quote(await h.image("otra más"), { params: { resolution: "4k" } });
    assert.equal(other.lastObserved, null, "otra resolución no se parece");
  });

  test("una cotización se invalida si cambia la imagen, vence o cambia el catálogo", async () => {
    const image = await h.image();
    const quote = await h.quote(image);
    await h.pool.query("UPDATE images SET revision = revision + 1 WHERE id = ?", [image.id]);
    await assert.rejects(h.job(quote), { errorCode: "revision_changed" });

    const image2 = await h.image("x");
    const q2 = await h.quote(image2);
    h.clock.advance(16 * 60_000);
    await assert.rejects(h.job(q2), { errorCode: "quote_expired" });

    const q3 = await h.quote(await h.image("y"));
    await h.pool.query("UPDATE quotes SET catalog_version = 'vieja' WHERE id = ?", [q3.id]);
    await assert.rejects(h.job(q3), { errorCode: "quote_invalidated" });
  });

  test("lo mismo cotizado dos veces: el segundo trabajo activo pide confirmación", async () => {
    const image = await h.image();
    await h.job(await h.quote(image));
    const again = await h.quote(image);
    await assert.rejects(h.job(again), { errorCode: "duplicate_active" });
    const { replay } = await h.job(again, { confirmDuplicate: true });
    assert.equal(replay, false);
  });

  test("un parámetro incompatible se rechaza antes de reservar dinero", async () => {
    const image = await h.image();
    await assert.rejects(h.quote(image, { params: { n: 9 } }), { statusCode: 422 });
    await assert.rejects(h.quote(image, { params: { size: "7:5" } }), { statusCode: 422 });
    await assert.rejects(h.quote(image, { modelId: "seedance-2.5" }), { statusCode: 422 });
    const [[{ total }]] = await h.pool.query("SELECT COUNT(*) AS total FROM cost_entries");
    assert.equal(Number(total), 0);
  });

  test("una referencia de otra marca no se puede usar", async () => {
    await h.pool.query("INSERT INTO brands (id, name, description, position, created_at, updated_at) VALUES ('b2','Otra','',2,NOW(3),NOW(3))");
    await h.pool.query(
      `INSERT INTO assets (id, brand_id, kind, storage_key, sha256, mime, width, height, bytes, original_name, created_at)
       VALUES ('a-ajena','b2','upload','uploads/x.png', REPEAT('a',64), 'image/png', 10, 10, 10, 'x.png', NOW(3))`
    );
    await assert.rejects(h.quote(await h.image(), { referenceAssetIds: ["a-ajena"] }), { statusCode: 422 });
  });

  test("cancelar: solo en cola, libera la reserva; ya enviado no se puede", async () => {
    const { cancelJob } = await import("../server/jobs.mjs");
    const queued = (await h.start("c1")).job;
    const cancelled = await cancelJob(h.pool, queued.id, { now: h.clock.now() });
    assert.equal(cancelled.status, "cancelled");
    assert.deepEqual(await h.costs(queued.id), ["reserve:0.04", "release:0.04"]);

    const sent = (await h.start("c2")).job;
    await h.run(sent.id);
    await assert.rejects(cancelJob(h.pool, sent.id), { statusCode: 409 });
  });

  test("ventana de envío vencida y modo distinto: no se envía nada y se libera la reserva", async () => {
    const expired = (await h.start("tarde")).job;
    h.clock.advance(3 * 3600_000);
    await h.worker().drain();
    assert.equal((await h.row("jobs", expired.id)).failure_code, "send_window_expired");
    assert.deepEqual(await h.costs(expired.id), ["reserve:0.04", "release:0.04"]);

    const image = await h.image("modo");
    const live = await h.quote(image, {}, { mode: "live", unverifiedOk: ["gpt-image-2-official"] });
    const { job } = await h.job(live, {}, { mode: "live" });
    await h.worker().drain();
    assert.equal((await h.row("jobs", job.id)).failure_code, "mode_mismatch");
    assert.equal(h.provider.calls.submit, 0);
  });

  test("las directivas [[sim:]] no se admiten al cotizar en modo real", async () => {
    await assert.rejects(h.quote(await h.image("[[sim:ok]] hola"), {}, { mode: "live", unverifiedOk: ["gpt-image-2-official"] }), { statusCode: 422, message: /sim:/ });
  });
});
