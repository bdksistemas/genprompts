import "./env.mjs";
import { getPool } from "./db.mjs";
import { assertLiveStartup } from "./live-guard.mjs";
import { createProvider } from "./providers/index.mjs";
import { createStorage } from "./storage.mjs";
import { createWorker } from "./worker.mjs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Worker como proceso aparte (con WORKER_INLINE=false en el servidor). Mismo código, misma base: la corrección
// no depende del proceso. Las migraciones las aplica el servidor o `npm run migrate`.
const root = fileURLToPath(new URL("..", import.meta.url));
const pool = getPool();
assertLiveStartup();
const storage = createStorage(process.env.MEDIA_ROOT || join(root, "data", "media"));
const worker = createWorker({ pool, provider: createProvider({ pool, storage }), storage });
worker.start();
console.log(`Worker ${worker.workerId} en marcha.`);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await worker.stop();
    await pool.end();
    process.exit(0);
  });
}
