import "./no-network.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStorage } from "../../server/storage.mjs";
import { createProvider } from "../../server/providers/index.mjs";
import { createWorker } from "../../server/worker.mjs";
import { createJob } from "../../server/jobs.mjs";
import { createQuote } from "../../server/quotes.mjs";
import { createVideoQuote } from "../../server/video-quotes.mjs";
import { uploadAsset } from "../../server/assets.mjs";
import { Readable } from "node:stream";
import { fixtureMp4, makePng, makeWav } from "./media.mjs";
import { saveEntity } from "../../server/studio.mjs";
import { openTestDb, resetDb } from "./db.mjs";

// Reloj falso: las pruebas avanzan el tiempo en lugar de esperar.
export function fakeClock(start = "2026-12-18T12:00:00.000Z") {
  let time = new Date(start).getTime();
  return { now: () => new Date(time), advance: (ms) => { time += ms; } };
}

export async function harness() {
  const pool = await openTestDb();
  const mediaRoot = mkdtempSync(join(tmpdir(), "bdk-media-"));
  const storage = createStorage(mediaRoot);
  const clock = fakeClock();
  const provider = createProvider({ pool, storage });
  let counter = 0;

  const api = {
    pool, storage, clock, provider, mediaRoot,
    worker: (extra = {}) => createWorker({ pool, provider, storage, clock, rand: () => 0.5, ...extra }),
    async reset() {
      await resetDb(pool);
      provider.calls.submit = provider.calls.poll = provider.calls.download = 0;
      await saveEntity(pool, "brands", "b1", { name: "Marca uno" });
      await saveEntity(pool, "projects", "p1", { brandId: "b1", name: "Proyecto uno" });
    },
    async image(prompt = "Un café en una mesa de madera", extra = {}) {
      counter += 1;
      const id = `img${counter}`;
      await saveEntity(pool, "images", id, { brandId: "b1", projectId: "p1", name: `Imagen ${counter}`, prompt, params: {}, ...extra });
      const [[row]] = await pool.query("SELECT revision FROM images WHERE id = ?", [id]);
      return { id, revision: row.revision };
    },
    async quote(image, input = {}, options = {}) {
      return createQuote(pool, { imageId: image.id, imageRevision: image.revision, modelId: "gpt-image-2", ...input }, { mode: "sim", now: clock.now(), ...options });
    },
    async job(quote, extra = {}, options = {}) {
      counter += 1;
      return createJob(pool, { quoteId: quote.id, idempotencyKey: `key-${counter}-${Math.random().toString(36).slice(2, 8)}`, ...extra }, { mode: "sim", now: clock.now(), ...options });
    },
    // Cotiza y da de alta en un paso. Devuelve { quote, job }.
    async start(prompt, input = {}, extra = {}) {
      const image = await api.image(prompt);
      const quote = await api.quote(image, input);
      const { job } = await api.job(quote, extra);
      return { image, quote, job };
    },
    // --- video ---
    // Escena de video con sus elecciones de producción en settings.production. Devuelve { id, revision }.
    async scene(production = undefined, extra = {}) {
      counter += 1;
      const videoId = `vid${counter}`;
      const id = `sc${counter}`;
      await saveEntity(pool, "videos", videoId, { projectId: "p1", title: `Video ${counter}` });
      const settings = { ...(extra.settings ?? {}), ...(production ? { production } : {}) };
      await saveEntity(pool, "scenes", id, { videoId, name: `Escena ${counter}`, prompt: "Un café humeante sobre una mesa de madera", ...extra, settings });
      const [[row]] = await pool.query("SELECT revision FROM scenes WHERE id = ?", [id]);
      return { id, videoId, revision: row.revision };
    },
    // Sube un archivo real (imagen, video o audio) a la biblioteca. Devuelve el resumen del asset.
    async asset(kind = "image", { brandId = "b1", projectId, buffer, seconds = 3 } = {}) {
      counter += 1;
      const data = buffer ?? (kind === "video" ? fixtureMp4() : kind === "audio" ? makeWav(seconds) : makePng(32 + (counter % 200), 48));
      return uploadAsset(pool, storage, { brandId, projectId, name: `${kind}-${counter}`, stream: Readable.from([data]), maxBytes: 50_000_000, kinds: [kind] });
    },
    async setScene(scene, patch) {
      const [[row]] = await pool.query("SELECT * FROM scenes WHERE id = ?", [scene.id]);
      const settings = typeof row.settings === "string" ? JSON.parse(row.settings) : row.settings;
      await saveEntity(pool, "scenes", scene.id, {
        videoId: row.video_id, name: patch.name ?? row.name, prompt: patch.prompt ?? row.prompt,
        settings: patch.settings ?? { ...settings, ...(patch.production ? { production: patch.production } : {}) }, revision: row.revision
      });
      const [[after]] = await pool.query("SELECT revision FROM scenes WHERE id = ?", [scene.id]);
      return { ...scene, revision: after.revision };
    },
    async videoQuote(scene, input = {}, options = {}) {
      return createVideoQuote(pool, { sceneId: scene.id, sceneRevision: scene.revision, ...input }, { mode: "sim", now: clock.now(), ...options });
    },
    async videoJob(quote, extra = {}, options = {}) {
      return api.job(quote, extra, options);
    },
    async startVideo(production, extra = {}, jobExtra = {}) {
      const scene = await api.scene(production, extra);
      const quote = await api.videoQuote(scene);
      const { job } = await api.videoJob(quote, jobExtra);
      return { scene, quote, job };
    },
    // Hace avanzar el reloj y procesa hasta que el trabajo llegue a un estado terminal o se agoten los pasos.
    async run(jobId, { worker = api.worker(), steps = 40, stepMs = 70_000 } = {}) {
      for (let i = 0; i < steps; i += 1) {
        await worker.drain();
        const [[row]] = await pool.query("SELECT status FROM jobs WHERE id = ?", [jobId]);
        if (["available", "failed", "cancelled", "partial", "unverified"].includes(row.status)) {
          return row.status;
        }
        clock.advance(stepMs);
      }
      const [[row]] = await pool.query("SELECT status FROM jobs WHERE id = ?", [jobId]);
      return row.status;
    },
    async row(table, id) {
      const [[row]] = await pool.query(`SELECT * FROM ${table} WHERE id = ?`, [id]);
      return row;
    },
    async costs(jobId) {
      const [rows] = await pool.query("SELECT kind, amount, currency, source FROM cost_entries WHERE job_id = ? ORDER BY id", [jobId]);
      return rows.map((r) => `${r.kind}:${Number(r.amount).toFixed(2)}`);
    },
    async close() {
      await pool.end();
      rmSync(mediaRoot, { recursive: true, force: true });
    }
  };
  return api;
}
