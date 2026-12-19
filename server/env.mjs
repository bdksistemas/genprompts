import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Carga .env sin pisar variables ya definidas. Se importa primero, antes que cualquier otro módulo.
const root = fileURLToPath(new URL("..", import.meta.url));

try {
  const env = readFileSync(join(root, ".env"), "utf8");
  for (const line of env.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
      continue;
    }
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const value = trimmed
      .slice(index + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
} catch {
  // Sin .env la app arranca igual; faltarán las variables DB_* y se avisará con un error claro.
}
