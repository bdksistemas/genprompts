import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { openTestDb, resetDb, skip } from "./helpers/db.mjs";

describe("migración 007 (caché de subidas al proveedor)", { skip }, () => {
  let pool;
  before(async () => { pool = await openTestDb(); await resetDb(pool); });
  after(async () => { await pool?.end(); });

  const insert = (sha, days) =>
    pool.query(
      "INSERT INTO provider_uploads (asset_sha256, retention_days, remote_url, expires_at, created_at) VALUES (?, ?, 'https://x.test/a.png', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [sha, days]
    );

  test("la tabla existe y la clave (sha256, retención) es única", async () => {
    const sha = "a".repeat(64);
    await insert(sha, 3);
    await assert.rejects(insert(sha, 3), (error) => error.code === "ER_DUP_ENTRY");
    await insert(sha, 7); // otra retención, otra fila
    await insert("b".repeat(64), 3);
  });
});
