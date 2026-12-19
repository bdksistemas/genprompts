import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { contentDisposition, safeFileName } from "../server/assets.mjs";
import { sniffMedia } from "../server/media-sniff.mjs";
import { readSniffBuffer } from "../server/storage.mjs";
import { addCost, committed } from "../server/costs.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";
import { box, fixtureMp4, makeSyntheticMp4 } from "./helpers/media.mjs";

describe("Content-Disposition con nombres no latinos", () => {
  test("filename va en ASCII (Node rechaza > U+00FF) y filename* conserva el nombre real", () => {
    for (const original of ["Привет.png", "日本語.jpg", "café señor.png"]) {
      const header = contentDisposition(safeFileName(original), false);
      assert.ok([...header].every((char) => char.charCodeAt(0) <= 0xff), header);
      assert.match(header, /^inline; filename="[\x20-\x7E]+"; filename\*=UTF-8''/);
      assert.ok(header.includes(encodeURIComponent(safeFileName(original))));
    }
    assert.match(contentDisposition("a.png", true), /^attachment; filename="a\.png"/);
  });
});

describe("detección de tipo sin cargar el archivo entero", () => {
  const root = mkdtempSync(join(tmpdir(), "bdk-sniff-"));
  after(() => rmSync(root, { recursive: true, force: true }));

  test("MP4 con mdat enorme: solo se conservan ftyp y moov y el resultado es el mismo", async () => {
    const synthetic = makeSyntheticMp4({ durationUnits: 4000 });
    const ftyp = synthetic.subarray(0, 16);
    const moov = synthetic.subarray(16);
    const full = Buffer.concat([ftyp, box("mdat", Buffer.alloc(2_000_000, 7)), moov]); // moov al final, como un MP4 sin faststart
    const file = join(root, "big.mp4");
    writeFileSync(file, full);

    const small = await readSniffBuffer(file, full.length, 1000);
    assert.ok(small.length < 1000, `se leyeron ${small.length} bytes`);
    assert.deepEqual(sniffMedia(small, ["video"]), sniffMedia(full, ["video"]));
    assert.equal(sniffMedia(small, ["video"]).durationMs, 4000);
  });

  test("el clip simulado real da lo mismo por el camino parcial y por el completo", async () => {
    const clip = fixtureMp4();
    const file = join(root, "clip.mp4");
    writeFileSync(file, clip);
    assert.deepEqual(sniffMedia(await readSniffBuffer(file, clip.length, 100), ["video"]), sniffMedia(clip, ["video"]));
  });

  test("sin moov sigue rechazándose (422) y lo que no es MP4 se lee completo", async () => {
    const noMoov = Buffer.concat([box("ftyp", Buffer.from("isom"), Buffer.alloc(4)), box("mdat", Buffer.alloc(5000))]);
    const file = join(root, "nomoov.mp4");
    writeFileSync(file, noMoov);
    const partial = await readSniffBuffer(file, noMoov.length, 100);
    assert.throws(() => sniffMedia(partial, ["video"]), { statusCode: 422 });

    const text = Buffer.alloc(5000, 65);
    const other = join(root, "text.bin");
    writeFileSync(other, text);
    assert.equal((await readSniffBuffer(other, text.length, 100)).length, text.length);
  });
});

describe("worker: bitácora por offset y renovación del bloqueo", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  test("applyJournal solo procesa lo nuevo y deja la línea incompleta para después", async () => {
    const { job } = await h.start("bitácora");
    await h.pool.query("UPDATE jobs SET status = 'unverified' WHERE id = ?", [job.id]); // hay algo por verificar
    let joins = 0;
    const counted = Object.create(h.pool);
    counted.query = (sql, ...rest) => {
      if (String(sql).includes("JOIN provider_tasks")) joins += 1;
      return h.pool.query(sql, ...rest);
    };
    const worker = h.worker({ pool: counted });
    const entry = (n) => `${JSON.stringify({ jobId: "no-existe", taskRowId: `t${n}`, outcome: "accepted", taskIds: [`r${n}`] })}`;

    appendFileSync(h.storage.journalFile, `${entry(1)}\n${entry(2)}\n${entry(3)}\n${entry(4)}`); // la 4.ª sin salto de línea
    await worker.applyJournal(h.clock.now());
    assert.equal(joins, 3);
    await worker.applyJournal(h.clock.now());
    assert.equal(joins, 3, "no vuelve a leer lo ya procesado");

    appendFileSync(h.storage.journalFile, "\n");
    await worker.applyJournal(h.clock.now());
    assert.equal(joins, 4, "la línea completada se procesa una sola vez");
    await worker.applyJournal(h.clock.now());
    assert.equal(joins, 4);
    assert.ok(statSync(h.storage.journalFile).size > 0);
  });

  // Lleva un trabajo hasta que su descarga empiece y, a media descarga, hace que venza el bloqueo "de reloj" mientras otro worker intenta tomarlo.
  async function secondWorkerDuringDownload(config) {
    const { job } = await h.start("descarga larga");
    let second = null;
    const first = h.worker({
      config: { claimLockMs: 300, ...config },
      hooks: {
        midDownload: async () => {
          if (second !== null) return;
          h.clock.advance(1000); // el bloqueo original (300 ms) ya venció según el reloj
          await new Promise((resolve) => setTimeout(resolve, 250)); // da tiempo a que corra el latido de renovación
          const before = h.provider.calls.download;
          await h.worker().tick();
          second = h.provider.calls.download - before;
        }
      }
    });
    for (let i = 0; i < 40 && second === null; i += 1) {
      await first.drain();
      h.clock.advance(70_000);
    }
    return { job, second };
  }

  test("una descarga larga renueva su bloqueo: otro worker no la toma a medias", async () => {
    const { job, second } = await secondWorkerDuringDownload({});
    assert.equal(second, 0);
    assert.equal((await h.row("jobs", job.id)).status, "available");
    const [[{ total }]] = await h.pool.query("SELECT COUNT(*) AS total FROM image_variants WHERE job_id = ?", [job.id]);
    assert.equal(Number(total), 1);
  });

  test("control: sin renovación (tope agotado) el segundo worker sí la toma", async () => {
    const { second } = await secondWorkerDuringDownload({ maxHoldMs: -1 });
    assert.ok(second >= 1);
  });
});

describe("topes: el comprometido solo suma la moneda del tope", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  // Un gasto previo de 90 MXN en el mismo proyecto (p. ej. una tarifa manual en otra moneda).
  async function mxnReserve() {
    const { job } = await h.start("gasto previo en pesos");
    const row = await h.row("jobs", job.id);
    await addCost(h.pool, row, { kind: "reserve", amountMicros: 90_000_000n, currency: "MXN", source: "manual", dedupeKey: "test:mxn-reserve", now: h.clock.now() });
  }

  test("committed filtra por moneda cuando se pide", async () => {
    await mxnReserve();
    const all = await committed(h.pool, { mode: "sim", projectId: "p1" });
    const usd = await committed(h.pool, { mode: "sim", projectId: "p1", currency: "USD" });
    const mxn = await committed(h.pool, { mode: "sim", projectId: "p1", currency: "MXN" });
    assert.equal(mxn, 90_000_000n);
    assert.ok(usd > 0n && usd < 1_000_000n, `USD = ${usd}`);
    assert.equal(all, usd + mxn);
  });

  test("un gasto en MXN no bloquea ni cuenta contra un tope en USD", async () => {
    await mxnReserve(); // antes: 90 + reserva > tope de 10 USD ⇒ 422 aunque en USD apenas hay 0.04
    const image = await h.image("segunda imagen");
    const quote = await h.quote(image);
    const { job } = await h.job(quote);
    assert.equal((await h.row("jobs", job.id)).status, "queued");
  });
});
