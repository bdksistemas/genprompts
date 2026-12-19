import "./helpers/no-network.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStorage } from "../server/storage.mjs";
import { createLiveProvider } from "../server/providers/apimart-live.mjs";
import { makePng } from "./helpers/media.mjs";
import { startFakeApimart } from "./helpers/fake-apimart.mjs";

const KEY = "KEY-CENTINELA-555";
const open = [];
afterEach(async () => {
  while (open.length) {
    await open.pop().close();
  }
});

async function setup(handler, { hosts = ["127.0.0.1"], extra = {} } = {}) {
  const fake = await startFakeApimart(handler);
  open.push(fake);
  const config = { apiKey: KEY, resultHosts: hosts, costUnit: "unverified", creditUsd: null, unverifiedOk: [] };
  const provider = createLiveProvider({ pool: null, storage: null, config, baseUrl: fake.baseUrl, allowLoopback: true, ...extra });
  return { fake, provider, url: (path) => `${fake.baseUrl}${path}` };
}

async function readAll(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const png = makePng();
const servePng = (req, res) => {
  res.writeHead(200, { "content-type": "image/png" });
  res.end(png);
  return true;
};

test("descarga feliz: devuelve los bytes y NO manda Authorization", async () => {
  const { fake, provider, url } = await setup(servePng);
  const stream = await provider.download(url("/img/a.png"));
  assert.deepEqual(await readAll(stream), png);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].headers.authorization, undefined);
  assert.equal(provider.calls.download, 1);
});

test("el stream entregado lo acepta storage.storeStream", async () => {
  const { provider, url } = await setup(servePng);
  const storage = createStorage(mkdtempSync(join(tmpdir(), "bdk-live-dl-")));
  const stored = await storage.storeStream(await provider.download(url("/img/a.png")), { maxBytes: 1_000_000 });
  assert.ok(stored);
});

test("lista de hosts vacía: se niega sin conectar", async () => {
  const { fake, provider, url } = await setup(servePng, { hosts: [] });
  await assert.rejects(provider.download(url("/img/a.png")), (error) => error.code === "SSRF_BLOCKED");
  assert.equal(fake.calls.length, 0);
});

test("redirección a host fuera de la lista: bloqueada y el destino no recibe nada", async () => {
  const target = await startFakeApimart(servePng);
  open.push(target);
  const { provider, url } = await setup((req, res) => {
    res.writeHead(302, { location: `http://localhost:${new URL(target.baseUrl).port}/x.png` }); // host distinto de 127.0.0.1
    res.end();
    return true;
  });
  await assert.rejects(provider.download(url("/img/a.png")), (error) => error.code === "SSRF_BLOCKED");
  assert.equal(target.calls.length, 0);
});

test("redirección relativa dentro de la lista: se sigue y tampoco lleva Authorization", async () => {
  const { fake, provider, url } = await setup((req, res) => {
    if (req.url === "/img/a.png") {
      res.writeHead(302, { location: "/final/b.png" });
      res.end();
      return true;
    }
    return servePng(req, res);
  });
  assert.deepEqual(await readAll(await provider.download(url("/img/a.png"))), png);
  assert.equal(fake.calls.length, 2);
  assert.ok(fake.calls.every((call) => call.headers.authorization === undefined));
});

test("hasta 3 redirecciones se siguen; 4 se bloquean", async () => {
  const chain = (steps) => (req, res) => {
    const hop = Number(req.url.split("/").pop());
    if (hop < steps) {
      res.writeHead(302, { location: `/r/${hop + 1}` });
      res.end();
      return true;
    }
    return servePng(req, res);
  };
  const three = await setup(chain(3));
  assert.deepEqual(await readAll(await three.provider.download(three.url("/r/0"))), png);
  const four = await setup(chain(4));
  await assert.rejects(four.provider.download(four.url("/r/0")), (error) => error.code === "SSRF_BLOCKED");
});

test("una redirección sin Location es un error, no un bucle", async () => {
  const { provider, url } = await setup((req, res) => {
    res.writeHead(302);
    res.end();
    return true;
  });
  await assert.rejects(provider.download(url("/x")), (error) => error.statusCode === 302);
});

test("410 y 404: error con statusCode (el worker lo trata como URL vencida)", async () => {
  for (const status of [410, 404, 403, 500]) {
    const { provider, url } = await setup((req, res) => {
      res.writeHead(status);
      res.end("no");
      return true;
    });
    await assert.rejects(provider.download(url("/x")), (error) => error.statusCode === status, String(status));
  }
});

test("stream inactivo más de idleMs: el consumo falla", async () => {
  const { provider, url } = await setup(
    (req, res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.write(png.subarray(0, 10)); // y se queda callado
      return true;
    },
    { extra: { timeouts: { idleMs: 100 } } }
  );
  await assert.rejects(readAll(await provider.download(url("/x"))));
});

test("la clave no aparece en los errores de descarga", async () => {
  const { provider, url } = await setup((req, res) => {
    res.writeHead(403);
    res.end();
    return true;
  });
  const error = await provider.download(url("/x")).catch((e) => e);
  assert.ok(!`${error.message}\n${error.stack}\n${JSON.stringify(error)}`.includes(KEY));
});
