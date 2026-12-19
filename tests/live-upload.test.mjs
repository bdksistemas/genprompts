import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";
import { makePng } from "./helpers/media.mjs";
import { createLiveProvider } from "../server/providers/apimart-live.mjs";
import { sendJson, startFakeApimart } from "./helpers/fake-apimart.mjs";

const KEY = "KEY-CENTINELA-UPLOAD";
const config = { apiKey: KEY, resultHosts: [], costUnit: "unverified", creditUsd: null, unverifiedOk: [] };
const okReply = (res, seconds = 3 * 86400) =>
  sendJson(res, 200, { url: "https://upload.apimart.ai/f/image/abc.png", expires_at: Math.floor(Date.now() / 1000) + seconds });

describe("referenceUrl (subida con caché y reintentos)", { skip }, () => {
  let h;
  const open = [];
  before(async () => { h = await harness(); });
  after(async () => { await h?.close(); });
  beforeEach(async () => { await h.reset(); });
  afterEach(async () => {
    while (open.length) {
      await open.pop().close();
    }
  });

  async function setup(handler, extra = {}) {
    const fake = await startFakeApimart(handler);
    open.push(fake);
    const sleeps = [];
    const provider = createLiveProvider({
      pool: h.pool, storage: h.storage, config, baseUrl: fake.baseUrl, allowLoopback: true,
      sleep: async (ms) => { sleeps.push(ms); }, ...extra
    });
    return { fake, provider, sleeps };
  }

  test("primera llamada sube y guarda; la segunda con el mismo contenido no pide nada", async () => {
    const { fake, provider } = await setup((req, res) => okReply(res));
    const asset = await h.asset("image");
    assert.equal(await provider.referenceUrl(asset.id), "https://upload.apimart.ai/f/image/abc.png");
    assert.equal(fake.calls.length, 1);
    assert.equal(await provider.referenceUrl(asset.id), "https://upload.apimart.ai/f/image/abc.png");
    assert.equal(fake.calls.length, 1);
    const [rows] = await h.pool.query("SELECT * FROM provider_uploads");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].retention_days, 3);
    // Otro asset con el mismo contenido reutiliza la caché por sha256.
    const twin = await h.asset("image", { buffer: await (await import("node:fs/promises")).readFile(h.storage.absolute((await h.row("assets", asset.id)).storage_key)) });
    await provider.referenceUrl(twin.id);
    assert.equal(fake.calls.length, 1);
  });

  test("el multipart lleva los bytes exactos, el campo file y retention_days=3 en la URL", async () => {
    const { fake, provider } = await setup((req, res) => okReply(res));
    const png = makePng(40, 30);
    const asset = await h.asset("image", { buffer: png });
    await provider.referenceUrl(asset.id);
    const [call] = fake.calls;
    assert.equal(call.method, "POST");
    assert.equal(call.url, "/v1/uploads/images?retention_days=3");
    assert.equal(call.headers.authorization, `Bearer ${KEY}`);
    assert.match(call.headers["content-type"], /^multipart\/form-data; boundary=/);
    assert.match(call.text.slice(0, 300), /name="file"; filename="[0-9a-f]{16}\.png"/);
    assert.ok(call.body.includes(png), "los bytes del archivo viajan completos");
  });

  test("una entrada de caché que vence en menos de 1 h no se reutiliza", async () => {
    const { fake, provider } = await setup((req, res) => okReply(res));
    const asset = await h.asset("image");
    const sha = (await h.row("assets", asset.id)).sha256;
    await h.pool.query(
      "INSERT INTO provider_uploads (asset_sha256, retention_days, remote_url, expires_at, created_at) VALUES (?, 3, 'https://viejo.test/a.png', ?, UTC_TIMESTAMP(3))",
      [sha, new Date(Date.now() + 30 * 60_000)]
    );
    assert.equal(await provider.referenceUrl(asset.id), "https://upload.apimart.ai/f/image/abc.png");
    assert.equal(fake.calls.length, 1);
    const [rows] = await h.pool.query("SELECT remote_url FROM provider_uploads WHERE asset_sha256 = ?", [sha]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].remote_url, "https://upload.apimart.ai/f/image/abc.png");
  });

  test("una entrada con más de 1 h de vida se reutiliza", async () => {
    const { fake, provider } = await setup((req, res) => okReply(res));
    const asset = await h.asset("image");
    const sha = (await h.row("assets", asset.id)).sha256;
    await h.pool.query(
      "INSERT INTO provider_uploads (asset_sha256, retention_days, remote_url, expires_at, created_at) VALUES (?, 3, 'https://vigente.test/a.png', ?, UTC_TIMESTAMP(3))",
      [sha, new Date(Date.now() + 5 * 3600_000)]
    );
    assert.equal(await provider.referenceUrl(asset.id), "https://vigente.test/a.png");
    assert.equal(fake.calls.length, 0);
  });

  test("500 y luego 200: dos requests y una espera de 1000 ms", async () => {
    let n = 0;
    const { fake, provider, sleeps } = await setup((req, res) => (++n === 1 ? sendJson(res, 500, "boom") : okReply(res)));
    const asset = await h.asset("image");
    assert.equal(await provider.referenceUrl(asset.id), "https://upload.apimart.ai/f/image/abc.png");
    assert.equal(fake.calls.length, 2);
    assert.deepEqual(sleeps, [1000]);
  });

  test("corte de red y luego 200: se reintenta", async () => {
    let n = 0;
    const { fake, provider } = await setup((req, res) => {
      if (++n === 1) {
        req.socket.destroy();
        return true;
      }
      return okReply(res);
    });
    assert.ok(await provider.referenceUrl((await h.asset("image")).id));
    assert.equal(fake.calls.length, 2);
  });

  test("500 tres veces: lanza tras 3 intentos con esperas de 1000 y 3000", async () => {
    const { fake, provider, sleeps } = await setup((req, res) => sendJson(res, 500, "boom"));
    const asset = await h.asset("image");
    await assert.rejects(provider.referenceUrl(asset.id), (error) => error instanceof Error && !error.message.includes(KEY));
    assert.equal(fake.calls.length, 3);
    assert.deepEqual(sleeps, [1000, 3000]);
  });

  test("400, JSON inválido, sin url o url no https: un solo intento y lanza", async () => {
    const replies = [
      (res) => sendJson(res, 400, { error: { message: "formato no soportado", type: "invalid_request_error" } }),
      (res) => sendJson(res, 200, "<html>no es json</html>"),
      (res) => sendJson(res, 200, { expires_at: 1 }),
      (res) => sendJson(res, 200, { url: "http://inseguro.test/a.png", expires_at: 1 }),
      (res) => sendJson(res, 200, { url: 42 })
    ];
    for (const reply of replies) {
      const { fake, provider, sleeps } = await setup((req, res) => reply(res));
      await assert.rejects(provider.referenceUrl((await h.asset("image")).id));
      assert.equal(fake.calls.length, 1);
      assert.deepEqual(sleeps, []);
    }
  });

  test("el tiempo total de subida está acotado", async () => {
    const { provider } = await setup((req) => { req.on("close", () => {}); return true; }, { timeouts: { requestMs: 100, uploadMs: 250 } });
    const asset = await h.asset("image");
    const started = Date.now();
    await assert.rejects(provider.referenceUrl(asset.id));
    assert.ok(Date.now() - started < 1500);
  });

  test("un asset inexistente lanza sin llamar a la red", async () => {
    const { fake, provider } = await setup((req, res) => okReply(res));
    await assert.rejects(provider.referenceUrl("no-existe"));
    assert.equal(fake.calls.length, 0);
  });
});
