import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, test } from "node:test";
import { openTestDb, resetDb, skip } from "./helpers/db.mjs";

describe("migración 008 (modo real sin topes)", { skip }, () => {
  let pool;
  before(async () => { pool = await openTestDb(); await resetDb(pool); });
  after(async () => { await pool?.end(); });

  test("apaga los topes del modo real y conserva los del simulado", async () => {
    await pool.query("UPDATE budgets SET strict = 1"); // estado previo a la migración
    await pool.query(await readFile(new URL("../server/migrations/008_live_sin_topes.sql", import.meta.url), "utf8"));
    const [rows] = await pool.query("SELECT mode, MIN(strict) AS lo, MAX(strict) AS hi FROM budgets GROUP BY mode");
    const byMode = Object.fromEntries(rows.map((row) => [row.mode, [Number(row.lo), Number(row.hi)]]));
    assert.deepEqual(byMode.live, [0, 0]);
    assert.deepEqual(byMode.sim, [1, 1]);
  });
});
