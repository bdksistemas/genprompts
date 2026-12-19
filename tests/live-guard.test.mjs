import "./helpers/no-network.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { assertLiveStartup, liveConfig, liveEnabled, liveProblems } from "../server/live-guard.mjs";

const KEY = "KEY-CENTINELA-123456";
const PASSWORD = "PASS-CENTINELA-123456";

const valid = () => ({
  ENABLE_LIVE_GENERATION: "true",
  APIMART_API_KEY: KEY,
  APP_PASSWORD: PASSWORD,
  TRUSTED_PROXY: "false",
  APIMART_COST_UNIT: "unverified",
  DB_HOST: "127.0.0.1",
  DB_USER: "root",
  DB_NAME: "bdk"
});

test("entorno completo válido no tiene problemas", () => {
  assert.deepEqual(liveProblems(valid()), []);
  const withoutUnit = valid();
  delete withoutUnit.APIMART_COST_UNIT;
  assert.deepEqual(liveProblems(withoutUnit), []); // ausente = unverified
});

for (const name of ["APIMART_API_KEY", "APP_PASSWORD", "TRUSTED_PROXY", "DB_HOST", "DB_USER", "DB_NAME"]) {
  test(`falta ${name}: el problema la nombra y no filtra valores`, () => {
    const env = valid();
    delete env[name];
    const problems = liveProblems(env);
    assert.equal(problems.length, 1);
    assert.match(problems[0], new RegExp(name));
    const text = problems.join("\n");
    assert.ok(!text.includes(KEY) && !text.includes(PASSWORD));
  });
}

test("APP_PASSWORD de ejemplo o corta es un problema y no se imprime", () => {
  for (const value of ["change_this_password_before_production", "corta", "12345678901"]) {
    const problems = liveProblems({ ...valid(), APP_PASSWORD: value });
    assert.equal(problems.length, 1, value);
    assert.match(problems[0], /APP_PASSWORD/);
    assert.ok(!problems[0].includes(value));
  }
  assert.deepEqual(liveProblems({ ...valid(), APP_PASSWORD: "123456789012" }), []);
});

test("TRUSTED_PROXY inválido y unidad de costo inválida son problemas", () => {
  assert.match(liveProblems({ ...valid(), TRUSTED_PROXY: "abc" }).join(), /TRUSTED_PROXY/);
  assert.match(liveProblems({ ...valid(), TRUSTED_PROXY: "0" }).join(), /TRUSTED_PROXY/);
  assert.deepEqual(liveProblems({ ...valid(), TRUSTED_PROXY: "1" }), []);
  assert.match(liveProblems({ ...valid(), APIMART_COST_UNIT: "euros" }).join(), /APIMART_COST_UNIT/);
});

test("credits exige APIMART_CREDIT_USD decimal mayor que 0", () => {
  const credits = { ...valid(), APIMART_COST_UNIT: "credits" };
  assert.match(liveProblems(credits).join(), /APIMART_CREDIT_USD/);
  for (const value of ["0", "-1", "abc", "0.1.2", ""]) {
    assert.match(liveProblems({ ...credits, APIMART_CREDIT_USD: value }).join(), /APIMART_CREDIT_USD/, value);
  }
  assert.deepEqual(liveProblems({ ...credits, APIMART_CREDIT_USD: "0.1" }), []);
});

test("liveEnabled exige el flag y no corre en pruebas", () => {
  assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "true" }), true);
  assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "TRUE" }), false);
  assert.equal(liveEnabled({}), false);
  assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "true", NODE_ENV: "test" }), false);
  assert.equal(liveEnabled({ ENABLE_LIVE_GENERATION: "true", NODE_TEST_CONTEXT: "child" }), false);
});

test("liveConfig parsea listas con espacios y mayúsculas", () => {
  const config = liveConfig({
    ...valid(),
    APIMART_RESULT_HOSTS: " CDN.Ok.com , .Files.Ok.com ,, ",
    APIMART_UNVERIFIED_OK: " gpt-image-2 ",
    APIMART_COST_UNIT: "credits",
    APIMART_CREDIT_USD: "0.1"
  });
  assert.deepEqual(config.resultHosts, ["cdn.ok.com", ".files.ok.com"]);
  assert.deepEqual(config.unverifiedOk, ["gpt-image-2"]);
  assert.equal(config.apiKey, KEY);
  assert.equal(config.costUnit, "credits");
  assert.equal(config.creditUsd, "0.1");
  const empty = liveConfig(valid());
  assert.deepEqual(empty.resultHosts, []);
  assert.deepEqual(empty.unverifiedOk, []);
  assert.equal(empty.costUnit, "unverified");
  assert.equal(empty.creditUsd, null);
});

test("assertLiveStartup: sale con 1 y sin imprimir valores; no hace nada si live está apagado", () => {
  const errors = [];
  const original = { error: console.error, exit: process.exit };
  let exitCode = null;
  console.error = (...args) => errors.push(args.join(" "));
  process.exit = (code) => { exitCode = code; };
  try {
    assertLiveStartup({ ENABLE_LIVE_GENERATION: "true", APIMART_API_KEY: KEY, APP_PASSWORD: PASSWORD });
    assert.equal(exitCode, 1);
    assert.ok(errors.join("\n").includes("TRUSTED_PROXY"));
    assert.ok(!errors.join("\n").includes(KEY) && !errors.join("\n").includes(PASSWORD));
    exitCode = null;
    errors.length = 0;
    assertLiveStartup({ ENABLE_LIVE_GENERATION: "false" });
    assertLiveStartup(valid());
    assert.equal(exitCode, null);
    assert.deepEqual(errors, []);
  } finally {
    Object.assign(console, { error: original.error });
    process.exit = original.exit;
  }
});
