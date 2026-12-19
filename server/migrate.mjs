import "./env.mjs";
import { migrate } from "./db.mjs";

try {
  const applied = await migrate();
  console.log(applied.length ? `Migraciones aplicadas: ${applied.join(", ")}` : "Base de datos al día.");
} catch (error) {
  console.error(`Migración fallida: ${error.message}`);
  process.exitCode = 1;
}
