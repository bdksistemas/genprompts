// Genera server/providers/fixtures/sim-clip.mp4 (2 s, 320×180, sin audio) para el simulador de video.
// Se corre UNA vez a mano y el resultado se versiona; ffmpeg NO es dependencia de ejecución.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const out = fileURLToPath(new URL("../server/providers/fixtures/sim-clip.mp4", import.meta.url));
const args = [
  "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=2",
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", out
];
const run = spawnSync("ffmpeg", args, { stdio: "inherit" });
process.exit(run.status ?? 1);
