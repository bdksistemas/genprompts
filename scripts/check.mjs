// Revisión de sintaxis de todo el código (servidor, módulos, cliente y pruebas).
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const dirs = ["server", "server/adapters", "server/providers", "public", "scripts", "tests", "tests/helpers"];
const files = ["server.mjs", ...dirs.flatMap((dir) => readdirSync(dir).filter((f) => /\.m?js$/.test(f)).map((f) => join(dir, f)))];
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    failed += 1;
    console.error(`${file}\n${result.stderr}`);
  }
}
console.log(failed ? `${failed} archivo(s) con errores.` : `Sintaxis correcta en ${files.length} archivos.`);
process.exitCode = failed ? 1 : 0;
