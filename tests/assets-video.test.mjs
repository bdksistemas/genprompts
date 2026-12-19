import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, beforeEach, describe, test } from "node:test";
import { listAssets, uploadAsset } from "../server/assets.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";
import { fixtureMp4, makePng, makeWav } from "./helpers/media.mjs";

describe("medios de video y audio", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  const upload = (buffer, kinds, extra = {}) =>
    uploadAsset(h.pool, h.storage, { brandId: "b1", name: "x", stream: Readable.from([buffer]), maxBytes: 5_000_000, kinds, ...extra });

  test("un MP4 se guarda con tipo, duración y dimensiones", async () => {
    const asset = await upload(fixtureMp4(), ["video"]);
    assert.equal(asset.mediaKind, "video");
    assert.equal(asset.width, 320);
    assert.ok(Math.abs(asset.durationMs - 2000) <= 50);
    const row = await h.row("assets", asset.id);
    assert.equal(row.media_kind, "video");
    assert.equal(row.duration_ms, asset.durationMs);
  });

  test("el audio queda sin dimensiones y la imagen conserva el comportamiento anterior", async () => {
    const wav = await upload(makeWav(3), ["audio"]);
    assert.deepEqual([wav.mediaKind, wav.width, wav.height, wav.durationMs], ["audio", null, null, 3000]);
    const png = await upload(makePng(), undefined);
    assert.deepEqual([png.mediaKind, png.width, png.durationMs], ["image", 64, null]);
  });

  test("un MP4 declarado como audio se rechaza con 422 y no deja archivos en tmp/", async () => {
    await assert.rejects(upload(fixtureMp4(), ["audio"]), { statusCode: 422 });
    assert.deepEqual(readdirSync(join(h.mediaRoot, "tmp")), []);
  });

  test("listAssets filtra por tipo de medio, excluye archivados y pagina", async () => {
    await upload(fixtureMp4(), ["video"]);
    await upload(makeWav(2), ["audio"]);
    const png = await upload(makePng(), ["image"]);
    await h.pool.query("UPDATE assets SET archived_at = UTC_TIMESTAMP(3) WHERE id = ?", [png.id]);

    const videos = await listAssets(h.pool, { brandId: "b1", mediaKind: "video" });
    assert.equal(videos.assets.length, 1);
    assert.equal(videos.assets[0].mediaKind, "video");
    assert.equal("storageKey" in videos.assets[0], false);
    assert.equal((await listAssets(h.pool, { brandId: "b1" })).assets.length, 2); // el archivado no sale
    const first = await listAssets(h.pool, { brandId: "b1", limit: 1 });
    assert.equal(first.assets.length, 1);
    assert.ok(first.nextBefore);
    const second = await listAssets(h.pool, { brandId: "b1", limit: 1, before: first.nextBefore });
    assert.equal(second.assets.length, 1);
    assert.notEqual(second.assets[0].id, first.assets[0].id);
    await assert.rejects(listAssets(h.pool, { brandId: "b1", mediaKind: "gif" }), { statusCode: 400 });
  });
});
