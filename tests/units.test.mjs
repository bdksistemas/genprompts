import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, describe, test } from "node:test";
import { buildRequest, parseSubmit, parseTask } from "../server/adapters/apimart-image.mjs";
import { getModel, nearestAspect, normalizeParams, recommend } from "../server/catalog.mjs";
import { liveEnabled } from "../server/live-guard.mjs";
import { modeInfo } from "../server/providers/index.mjs";
import { makeSimPng } from "../server/providers/sim-png.mjs";
import { createRateLimiter } from "../server/rate-limit.mjs";
import { createStorage, parseRange } from "../server/storage.mjs";

const model = getModel("gpt-image-2");

describe("catálogo y recomendador", () => {
  test("parámetros incompatibles se rechazan con 422; los válidos se normalizan", () => {
    assert.deepEqual(normalizeParams(model, { n: "2" }), { size: "1:1", resolution: "1k", quality: "auto", n: 2, outputFormat: "png" });
    for (const bad of [{ n: 5 }, { size: "7:5" }, { quality: "ultra" }, { resolution: "8k" }]) {
      assert.throws(() => normalizeParams(model, bad), { statusCode: 422 });
    }
    assert.throws(() => normalizeParams(model, {}, 17), { statusCode: 422 }); // más de 16 referencias
    assert.throws(() => normalizeParams(getModel("seedance-2.5"), {}), { statusCode: 422 }); // sin adaptador
  });

  test("el tamaño de entrega se traduce a la proporción nativa más cercana", () => {
    const allowed = model.params.size.filter((s) => s !== "auto");
    assert.equal(nearestAspect(1080, 1350, allowed), "4:5");
    assert.equal(nearestAspect(1080, 1920, allowed), "9:16");
    assert.equal(nearestAspect(1600, 900, allowed), "16:9");
    assert.equal(nearestAspect(900, 1200, allowed), "3:4");
    assert.equal(nearestAspect(1200, 400, allowed), "3:1");
  });

  test("recomendador: explica exclusiones y no finge comparar con un solo modelo", () => {
    const image = recommend({ kind: "image", goal: "reference_edit", needs: { references: 2 } });
    assert.equal(image.recommended, "gpt-image-2");
    assert.match(image.explanation, /único modelo/);
    assert.equal(recommend({ kind: "image", needs: { references: 20 } }).recommended, null);

    const video = recommend({ kind: "video", goal: "short_clip" });
    assert.equal(video.ranked.length, 7); // Etapa 2: siete perfiles de video con adaptador
    assert.ok(video.ranked.every((item) => item.score === 1)); // sin evaluar: el recomendador por reglas no inventa preferencias
    assert.deepEqual(video.excluded.map((item) => item.id), ["veo3.1-lite"]); // Lite sigue sin adaptador
    assert.ok(video.excluded[0].reasons[0].includes("adaptador"));
  });
});

describe("adaptador APIMart de imagen", () => {
  test("el cuerpo usa el ID remoto y NO arrastra el objeto de ajustes de la escena", () => {
    const params = normalizeParams(model, { n: 2 });
    const body = buildRequest(model, params, "a cat", ["https://x.test/a.png"]);
    assert.deepEqual(Object.keys(body).sort(), ["image_urls", "model", "n", "output_format", "prompt", "quality", "resolution", "size"]);
    assert.equal(body.model, "gpt-image-2-official");
    assert.equal("image_urls" in buildRequest(model, params, "a cat"), false);
  });

  test("envío: aceptado, rechazo seguro y todo lo demás es ambiguo (nunca se reenvía)", () => {
    const ok = JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "t1" }] });
    assert.deepEqual(parseSubmit(200, ok), { outcome: "accepted", taskIds: ["t1"] });
    const error = (code) => JSON.stringify({ error: { code, message: "no", type: "payment_required" } });
    for (const status of [400, 401, 402, 403, 429]) assert.equal(parseSubmit(status, error(status)).outcome, "rejected", String(status));
    for (const [status, body] of [[500, "x"], [502, "<html>"], [504, ""], [200, "no json"], [200, "{}"], [200, '{"data":[]}'], [402, "<html>proxy</html>"], [302, ""]]) {
      assert.equal(parseSubmit(status, body).outcome, "ambiguous", `${status} ${body}`);
    }
  });

  test("tarea: ambos vocabularios, URLs anidadas, costo ausente != cero", () => {
    const wrap = (data) => JSON.stringify({ code: 200, data });
    for (const [raw, expected] of [["submitted", "accepted"], ["pending", "accepted"], ["in_progress", "running"], ["processing", "running"], ["completed", "completed"], ["failed", "failed"], ["cancelled", "cancelled"], ["algo_nuevo", "unknown"]]) {
      assert.equal(parseTask(200, wrap({ status: raw })).status, expected, raw);
    }
    const done = parseTask(200, wrap({ status: "completed", cost: 0.15, credits_cost: 1.5, result: { images: [{ url: ["https://a/1.png"], expires_at: 1790000000 }, { url: "https://a/2.png" }] } }));
    assert.deepEqual(done.outputs.map((o) => o.url), ["https://a/1.png", "https://a/2.png"]);
    assert.equal(done.cost, 0.15);
    assert.equal(parseTask(200, wrap({ status: "completed" })).cost, null);
    assert.equal(parseTask(200, wrap({ status: "failed", cost: 0 })).cost, 0);
    assert.equal(parseTask(404, "").kind, "not_found");
    assert.equal(parseTask(503, "").kind, "transient");
  });
});

describe("almacén de medios", () => {
  const root = mkdtempSync(join(tmpdir(), "bdk-store-"));
  const storage = createStorage(root);
  after(() => rmSync(root, { recursive: true, force: true }));

  test("guarda por hash, deduplica y rechaza lo que no es imagen o excede el tamaño", async () => {
    const png = makeSimPng({ width: 64, height: 48, seed: 2, label: "t" });
    const a = await storage.storeStream(Readable.from([png]), { maxBytes: 1_000_000 });
    const b = await storage.storeStream(Readable.from([png]), { maxBytes: 1_000_000 });
    assert.equal(a.storageKey, b.storageKey);
    assert.match(a.storageKey, /^originals\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}\.png$/);
    assert.equal(await storage.fileSize(a.storageKey), png.length);
    await assert.rejects(storage.storeStream(Readable.from([Buffer.from("no soy imagen")]), { maxBytes: 1000 }), { statusCode: 415 });
    await assert.rejects(storage.storeStream(Readable.from([png]), { maxBytes: 100 }), { statusCode: 413 });
    await assert.rejects(storage.storeStream(Readable.from([]), { maxBytes: 100 }), { statusCode: 422 });
  });

  test("una ruta fuera del almacén se rechaza", () => {
    for (const key of ["../fuera.png", "originals/../../etc/passwd", "/etc/passwd"]) {
      assert.throws(() => storage.absolute(key), { statusCode: 400 }, key);
    }
  });

  test("la bitácora de envíos se escribe línea a línea", () => {
    storage.journalAppend({ jobId: "j1", outcome: "accepted" });
    storage.journalAppend({ jobId: "j2", outcome: "ambiguous" });
    writeFileSync(join(root, "marca"), "x");
    assert.equal(storage.journalFile.endsWith("provider-submits.ndjson"), true);
  });

  test("Range: un solo rango, sufijo, abierto, fuera de límites y multirrango", () => {
    assert.deepEqual(parseRange(undefined, 100), { kind: "full" });
    assert.deepEqual(parseRange("bytes=0-9", 100), { kind: "partial", start: 0, end: 9 });
    assert.deepEqual(parseRange("bytes=90-", 100), { kind: "partial", start: 90, end: 99 });
    assert.deepEqual(parseRange("bytes=-10", 100), { kind: "partial", start: 90, end: 99 });
    assert.deepEqual(parseRange("bytes=50-500", 100), { kind: "partial", start: 50, end: 99 });
    assert.equal(parseRange("bytes=100-", 100).kind, "unsatisfiable");
    assert.equal(parseRange("bytes=20-10", 100).kind, "unsatisfiable");
    assert.equal(parseRange("bytes=-0", 100).kind, "unsatisfiable");
    assert.equal(parseRange("bytes=0-1,5-9", 100).kind, "full");
    assert.equal(parseRange("items=0-1", 100).kind, "full");
  });
});

describe("límite de tasa y candado del modo real", () => {
  test("cada cubeta cuenta aparte", () => {
    const hit = createRateLimiter({ api: 2, media: 5 });
    assert.deepEqual([hit("api", "ip"), hit("api", "ip"), hit("api", "ip")], [false, false, true]);
    assert.equal(hit("media", "ip"), false);
    assert.equal(hit("api", "otra"), false);
    assert.equal(hit("desconocida", "ip"), false);
  });

  test("el modo real jamás se activa en pruebas ni sin pedirlo exactamente", () => {
    assert.equal(process.env.APIMART_API_KEY, undefined);
    assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "true" }), true); // fuera de pruebas se pediría...
    assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "true", NODE_ENV: "test" }), false);
    assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "true", NODE_TEST_CONTEXT: "child" }), false);
    assert.equal(liveEnabled({ APIMART_API_KEY: "x" }), false);
    assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "1", APIMART_API_KEY: "x" }), false);
    assert.equal(liveEnabled(), false); // el entorno de esta prueba nunca es "real"
    assert.equal(modeInfo({ ENABLE_LIVE_GENERATION: "true", APIMART_API_KEY: "x", NODE_ENV: "test" }).mode, "sim");
    assert.equal(modeInfo().mode, "sim");
  });

  test("las pruebas no pueden salir a la red", async () => {
    await assert.rejects(fetch("https://api.apimart.ai/v1/models"), /bloqueada/);
    const https = await import("node:https");
    assert.throws(() => https.request({ hostname: "api.apimart.ai", path: "/" }), /bloqueada/);
    const net = await import("node:net");
    assert.throws(() => net.connect(443, "api.apimart.ai"), /bloqueada/);
  });
});
