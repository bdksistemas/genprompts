import "./helpers/no-network.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../server/providers/apimart-live.mjs";
import { sendJson, startFakeApimart } from "./helpers/fake-apimart.mjs";

const KEY = "KEY-CENTINELA-987654";
const config = { apiKey: KEY, resultHosts: [], costUnit: "unverified", creditUsd: null, unverifiedOk: [] };

const open = [];
afterEach(async () => {
  while (open.length) {
    await open.pop().close();
  }
});
async function setup(handler, extra = {}) {
  const fake = await startFakeApimart(handler);
  open.push(fake);
  const provider = createLiveProvider({ pool: null, storage: null, config, baseUrl: fake.baseUrl, allowLoopback: true, ...extra });
  return { fake, provider };
}

const body = { model: "gpt-image-2-official", prompt: "un gato", n: 1 };

test("submit: POST con Bearer, Idempotency-Key y el cuerpo JSON tal cual", async () => {
  const { fake, provider } = await setup();
  const reply = await provider.submit(body, { idempotencyKey: "job-123" });
  assert.equal(reply.httpStatus, 200);
  assert.match(reply.bodyText, /task_fake_1/);
  assert.equal(fake.calls.length, 1);
  const [call] = fake.calls;
  assert.equal(call.method, "POST");
  assert.equal(call.url, "/v1/images/generations");
  assert.equal(call.headers.authorization, `Bearer ${KEY}`);
  assert.equal(call.headers["idempotency-key"], "job-123");
  assert.match(call.headers["content-type"], /^application\/json/);
  assert.deepEqual(JSON.parse(call.text), body);
  assert.equal(provider.name, "apimart");
  assert.equal(provider.mode, "live");
  assert.equal(provider.costUnit, "unverified");
  assert.equal(provider.calls.submit, 1);
});

test("submit: con ctx.path (video) usa esa ruta y no la de imágenes", async () => {
  const { fake, provider } = await setup();
  await provider.submit({ model: "seedance-2-6", prompt: "un gato" }, { path: "/v1/videos/generations" });
  assert.equal(fake.calls[0].url, "/v1/videos/generations");
});

test("submit: sin Idempotency-Key no manda la cabecera", async () => {
  const { fake, provider } = await setup();
  await provider.submit(body);
  assert.equal(fake.calls[0].headers["idempotency-key"], undefined);
});

test("submit: exactamente un request con 500 y con corte de socket (jamás reenvía)", async () => {
  const five = await setup((req, res) => sendJson(res, 500, "Internal Server Error"));
  const reply = await five.provider.submit(body, { idempotencyKey: "k" });
  assert.equal(reply.httpStatus, 500);
  assert.equal(five.fake.calls.length, 1);

  const cut = await setup((req) => { req.socket.destroy(); return true; });
  await assert.rejects(cut.provider.submit(body, { idempotencyKey: "k" }), (error) => typeof error.code === "string");
  assert.equal(cut.fake.calls.length, 1);
});

test("submit: una redirección 302 se devuelve tal cual y no se sigue", async () => {
  const { fake, provider } = await setup((req, res) => {
    res.writeHead(302, { location: "/otra" });
    res.end();
    return true;
  });
  const reply = await provider.submit(body);
  assert.equal(reply.httpStatus, 302);
  assert.equal(fake.calls.length, 1);
});

test("submit: cuerpo de respuesta mayor de 1 MB → EBODY", async () => {
  const { provider } = await setup((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("x".repeat(1_100_000));
    return true;
  });
  await assert.rejects(provider.submit(body), (error) => error.code === "EBODY");
});

test("submit: respuesta cortada a medias → error de red, no cuerpo parcial", async () => {
  const { provider } = await setup((req, res) => {
    res.writeHead(200, { "content-type": "application/json", "content-length": "500" });
    res.write('{"code":200,');
    setTimeout(() => res.socket.destroy(), 20);
    return true;
  });
  await assert.rejects(provider.submit(body), (error) => typeof error.code === "string");
});

test("submit: timeout propio → ETIMEDOUT", async () => {
  const { provider } = await setup(
    (req, res) => {
      setTimeout(() => sendJson(res, 200, {}), 500);
      return true;
    },
    { timeouts: { requestMs: 100 } }
  );
  await assert.rejects(provider.submit(body), (error) => error.code === "ETIMEDOUT");
});

test("submit: conexión rechazada → ECONNREFUSED", async () => {
  const fake = await startFakeApimart();
  const provider = createLiveProvider({ pool: null, storage: null, config, baseUrl: fake.baseUrl, allowLoopback: true });
  await fake.close();
  await assert.rejects(provider.submit(body), (error) => error.code === "ECONNREFUSED");
});

test("la clave no aparece en ningún error (mensaje, pila ni JSON)", async () => {
  const errors = [];
  const refused = await startFakeApimart();
  const dead = createLiveProvider({ pool: null, storage: null, config, baseUrl: refused.baseUrl, allowLoopback: true });
  await refused.close();
  errors.push(await dead.submit(body).catch((error) => error));
  errors.push(await dead.getTask("t").catch((error) => error));

  const slow = await setup((req, res) => { setTimeout(() => sendJson(res, 200, {}), 300); return true; }, { timeouts: { requestMs: 50 } });
  errors.push(await slow.provider.submit(body).catch((error) => error));

  const huge = await setup((req, res) => { res.end("x".repeat(1_100_000)); return true; });
  errors.push(await huge.provider.submit(body).catch((error) => error));

  const cut = await setup((req) => { req.socket.destroy(); return true; });
  errors.push(await cut.provider.submit(body).catch((error) => error));

  assert.equal(errors.length, 5);
  for (const error of errors) {
    assert.ok(error instanceof Error);
    const dump = [error.message, error.stack, JSON.stringify(error), String(error.cause ?? "")].join("\n");
    assert.ok(!dump.includes(KEY), "la clave se filtró en un error");
  }
});

test("getTask: GET con idioma, id codificado y pollPath opcional", async () => {
  const { fake, provider } = await setup((req, res) => sendJson(res, 200, { code: 200, data: { status: "completed" } }));
  await provider.getTask("abc/1");
  await provider.getTask("t2", { pollPath: "/v1/videos/{id}" });
  assert.equal(fake.calls[0].method, "GET");
  assert.equal(fake.calls[0].url, "/v1/tasks/abc%2F1?language=es");
  assert.equal(fake.calls[0].headers.authorization, `Bearer ${KEY}`);
  assert.equal(fake.calls[1].url, "/v1/videos/t2?language=es");
  assert.equal(provider.calls.poll, 2);
});

test("getTask: 404 y 5xx se devuelven sin lanzar; sin reintentos", async () => {
  const { fake, provider } = await setup((req, res) => sendJson(res, 503, "no"));
  const reply = await provider.getTask("t");
  assert.equal(reply.httpStatus, 503);
  assert.equal(fake.calls.length, 1);
});

test("el proveedor se niega a http fuera de loopback de prueba", () => {
  assert.throws(() => createLiveProvider({ pool: null, storage: null, config, baseUrl: "http://127.0.0.1:1" }), /https/i);
  assert.throws(() => createLiveProvider({ pool: null, storage: null, config, baseUrl: "http://api.ejemplo.com", allowLoopback: true }), /https/i);
  assert.doesNotThrow(() => createLiveProvider({ pool: null, storage: null, config }));
});
