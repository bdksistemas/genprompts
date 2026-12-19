import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { formatMoney, fromDb, mul, parseMoney, sum, toDb } from "../server/money.mjs";

describe("dinero", () => {
  test("ejemplo del documento: 5 s + 8 s a 0.10 USD/s = 1.30 USD = 23.40 MXN", () => {
    const rate = parseMoney("0.10");
    const total = sum([mul(rate, parseMoney(5)), mul(rate, parseMoney(8))]);
    assert.equal(formatMoney(total), "1.30");
    const mxn = mul(total, parseMoney("18"));
    assert.equal(formatMoney(mxn), "23.40");
    assert.equal(formatMoney(mul(parseMoney("1.20"), parseMoney("18"))), "21.60");
  });

  test("no arrastra error binario de coma flotante", () => {
    assert.equal(formatMoney(parseMoney("0.1") + parseMoney("0.2")), "0.30");
    assert.equal(toDb(parseMoney("0.3")), "0.300000");
    assert.equal(fromDb("12.345678"), 12345678n);
  });

  test("redondea half-up al mostrar y al convertir", () => {
    assert.equal(formatMoney(parseMoney("0.005")), "0.01");
    assert.equal(formatMoney(parseMoney("0.004999")), "0.00");
    assert.equal(formatMoney(parseMoney("2.675")), "2.68");
  });

  test("rechaza negativos, notación científica y texto", () => {
    for (const bad of ["-1", "1e3", "abc", "", "1,5", null, undefined, NaN]) {
      assert.throws(() => parseMoney(bad), TypeError, String(bad));
    }
  });
});
