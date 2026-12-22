import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { openTestDb, skip } from "./helpers/db.mjs";

describe("migración 006 (esquema de video)", { skip }, () => {
  let pool;
  before(async () => { pool = await openTestDb(); });
  after(async () => { await pool?.end(); });

  const column = async (table, name) => {
    const [rows] = await pool.query(
      "SELECT IS_NULLABLE AS nullable FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?",
      [table, name]
    );
    return rows[0] || null;
  };

  test("existen tabla y columnas nuevas", async () => {
    const [tables] = await pool.query("SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'takes'");
    assert.equal(tables.length, 1);
    for (const [table, name] of [["assets", "duration_ms"], ["assets", "media_kind"], ["quotes", "scene_id"], ["quotes", "content_hash"], ["jobs", "kind"], ["jobs", "scene_id"], ["cost_entries", "scene_id"]]) {
      assert.ok(await column(table, name), `${table}.${name}`);
    }
  });

  test("las columnas atadas a imagen admiten NULL", async () => {
    for (const [table, name] of [["quotes", "image_id"], ["quotes", "image_revision"], ["jobs", "image_id"], ["assets", "width"], ["assets", "height"]]) {
      assert.equal((await column(table, name)).nullable, "YES", `${table}.${name}`);
    }
  });

  test("tarifas simuladas: 1 de imagen + 7 de video (6 de la 006 + Seedance 2.6 de la 009)", async () => {
    const [[row]] = await pool.query("SELECT COUNT(*) AS n FROM rates WHERE active_key LIKE 'sim:%'");
    assert.equal(Number(row.n), 8);
  });
});
