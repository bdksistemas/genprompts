import "./helpers/no-network.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { clientIp, parseTrustedProxy } from "../server/client-ip.mjs";

const req = (xff, remoteAddress = "10.9.9.9") => ({
  socket: { remoteAddress },
  headers: xff === undefined ? {} : { "x-forwarded-for": xff }
});

test("hops 0 ignora una cabecera falsificada", () => {
  assert.equal(clientIp(req("1.2.3.4"), 0), "10.9.9.9");
});

test("hops N toma la N-ésima entrada desde la derecha", () => {
  assert.equal(clientIp(req("9.9.9.9, 1.2.3.4"), 1), "1.2.3.4");
  assert.equal(clientIp(req("9.9.9.9, 1.2.3.4"), 2), "9.9.9.9");
  assert.equal(clientIp(req("  9.9.9.9 ,   1.2.3.4  "), 1), "1.2.3.4");
});

test("cabecera ausente, vacía o inválida cae a remoteAddress", () => {
  for (const value of [undefined, "", "  ", "basura", "1.2.3.4, basura", "999.1.1.1", ","]) {
    assert.equal(clientIp(req(value), 1), "10.9.9.9", String(value));
  }
});

test("menos entradas que saltos cae a remoteAddress", () => {
  assert.equal(clientIp(req("9.9.9.9, 1.2.3.4"), 3), "10.9.9.9");
});

test("IPv6 válida se acepta; sin remoteAddress queda unknown", () => {
  assert.equal(clientIp(req("2606:4700::1111"), 1), "2606:4700::1111");
  assert.equal(clientIp({ socket: {}, headers: {} }, 0), "unknown");
  assert.equal(clientIp({ socket: {}, headers: { "x-forwarded-for": "basura" } }, 1), "unknown");
});

test("parseTrustedProxy", () => {
  assert.deepEqual(parseTrustedProxy("false"), { defined: true, hops: 0 });
  assert.deepEqual(parseTrustedProxy("1"), { defined: true, hops: 1 });
  assert.deepEqual(parseTrustedProxy("5"), { defined: true, hops: 5 });
  for (const value of ["0", "abc", "9", "", "-1", "1.5", undefined]) {
    assert.deepEqual(parseTrustedProxy(value), { defined: false, hops: 0 }, String(value));
  }
});
