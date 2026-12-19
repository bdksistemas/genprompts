import "./helpers/no-network.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { isPublicIp, assertDownloadUrl, guardedLookup } from "../server/providers/net-guard.mjs";

test("isPublicIp: privadas, loopback, link-local, CGNAT y reservadas son falsas", () => {
  for (const ip of [
    "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "127.0.0.1", "169.254.169.254", "100.64.0.1",
    "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::", "::1", "fe80::1", "fd00::1", "fc00::1", "ff02::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe"
  ]) {
    assert.equal(isPublicIp(ip), false, ip);
  }
});

test("isPublicIp: públicas son verdaderas y lo que no es IP es falso", () => {
  for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(isPublicIp(ip), true, ip);
  }
  for (const value of ["", "localhost", "999.1.1.1", "1.2.3", undefined, null]) {
    assert.equal(isPublicIp(value), false, String(value));
  }
});

const hosts = ["cdn.ok.com", ".cdn.ok.com"];

test("assertDownloadUrl bloquea lo que no es https público de la lista", () => {
  for (const url of [
    "http://cdn.ok.com/x",
    "https://otro.com/x",
    "https://cdn.ok.com:8443/x",
    "https://user:pw@cdn.ok.com/x",
    "https://user@cdn.ok.com/x",
    "https://127.0.0.1/x",
    "https://2130706433/x",
    "https://0x7f.1/x",
    "https://[::1]/x",
    "https://[::ffff:10.0.0.1]/x",
    "https://cdn.ok.com.evil.com/x",
    "https://evilcdn.ok.com.evil.com/x",
    "https://localhost/x",
    "ftp://cdn.ok.com/x",
    "no es url",
    ""
  ]) {
    assert.throws(() => assertDownloadUrl(url, { allowedHosts: hosts }), (error) => error.code === "SSRF_BLOCKED", url);
  }
  assert.throws(() => assertDownloadUrl("https://cdn.ok.com/x", { allowedHosts: [] }), (error) => error.code === "SSRF_BLOCKED");
});

test("assertDownloadUrl acepta host exacto y subdominios de la lista", () => {
  assert.equal(assertDownloadUrl("https://cdn.ok.com/x", { allowedHosts: hosts }).hostname, "cdn.ok.com");
  assert.equal(assertDownloadUrl("https://a.cdn.ok.com/x?y=1", { allowedHosts: hosts }).hostname, "a.cdn.ok.com");
  assert.equal(assertDownloadUrl("https://CDN.OK.COM:443/x", { allowedHosts: hosts }).hostname, "cdn.ok.com");
  // Un subdominio no entra si la lista solo trae el host exacto.
  assert.throws(() => assertDownloadUrl("https://a.cdn.ok.com/x", { allowedHosts: ["cdn.ok.com"] }), (error) => error.code === "SSRF_BLOCKED");
});

test("assertDownloadUrl con allowLoopback acepta loopback solo si está en la lista", () => {
  const url = "http://127.0.0.1:45123/x";
  assert.throws(() => assertDownloadUrl(url, { allowedHosts: hosts }), (error) => error.code === "SSRF_BLOCKED");
  assert.throws(() => assertDownloadUrl(url, { allowedHosts: hosts, allowLoopback: true }), (error) => error.code === "SSRF_BLOCKED");
  assert.equal(assertDownloadUrl(url, { allowedHosts: ["127.0.0.1"], allowLoopback: true }).port, "45123");
  // Sin allowLoopback, aunque esté en la lista, se bloquea.
  assert.throws(() => assertDownloadUrl(url, { allowedHosts: ["127.0.0.1"] }), (error) => error.code === "SSRF_BLOCKED");
  // Con allowLoopback solo vale loopback: una IP privada sigue bloqueada.
  assert.throws(() => assertDownloadUrl("http://10.0.0.5/x", { allowedHosts: ["10.0.0.5"], allowLoopback: true }), (error) => error.code === "SSRF_BLOCKED");
});

function lookup(options, addresses) {
  const resolve = async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  return new Promise((done) => guardedLookup({ ...options, resolve })("host.test", {}, (...args) => done(args)));
}

test("guardedLookup rechaza si alguna dirección resuelta no es pública", async () => {
  for (const list of [["10.0.0.5"], ["8.8.8.8", "10.0.0.5"], ["::1"], ["169.254.169.254"]]) {
    const [error] = await lookup({}, list);
    assert.equal(error?.code, "SSRF_BLOCKED", list.join());
  }
});

test("guardedLookup acepta públicas y, con allowLoopback, loopback", async () => {
  const [error, address, family] = await lookup({}, ["8.8.8.8"]);
  assert.equal(error, null);
  assert.equal(address, "8.8.8.8");
  assert.equal(family, 4);
  const [error2, address2] = await lookup({ allowLoopback: true }, ["127.0.0.1"]);
  assert.equal(error2, null);
  assert.equal(address2, "127.0.0.1");
  const [error3] = await lookup({ allowLoopback: true }, ["10.0.0.5"]);
  assert.equal(error3?.code, "SSRF_BLOCKED");
});

test("guardedLookup con options.all devuelve la lista y un fallo del resolvedor llega como error", async () => {
  const all = await new Promise((done) =>
    guardedLookup({ resolve: async () => [{ address: "8.8.8.8", family: 4 }] })("h", { all: true }, (...args) => done(args))
  );
  assert.equal(all[0], null);
  assert.deepEqual(all[1], [{ address: "8.8.8.8", family: 4 }]);
  const failed = await new Promise((done) =>
    guardedLookup({ resolve: async () => { throw new Error("ENOTFOUND"); } })("h", {}, (...args) => done(args))
  );
  assert.match(failed[0].message, /ENOTFOUND/);
});
