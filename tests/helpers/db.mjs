import "./no-network.mjs";
import { createPool, migrate } from "../../server/db.mjs";

// Base APARTE (DATABASE_URL_TEST): cada prueba la vacía.
export const testUrl = process.env.DATABASE_URL_TEST;
export const skip = testUrl ? false : "Define DATABASE_URL_TEST (base de pruebas vacía) para correr estas pruebas.";

// Orden inverso a las claves foráneas (todas RESTRICT).
const tables = [
  "cost_entries", "job_events", "takes", "job_outputs", "provider_tasks", "image_variants", "jobs", "quotes",
  "sim_provider_tasks", "provider_uploads", "worker_heartbeats", "images", "assets", "projects", "brands"
];

export async function openTestDb() {
  await migrate(testUrl);
  return createPool(testUrl);
}

export async function resetDb(pool) {
  for (const table of tables) {
    await pool.query(`DELETE FROM ${table}`);
  }
  // Tarifas y topes vuelven a la siembra de las migraciones; los presets propios de una marca ya se borraron.
  await pool.query("DELETE FROM fx_rates");
  await pool.query("DELETE FROM rates WHERE id NOT LIKE 'rate-sim-%'");
  await pool.query("UPDATE rates SET valid_to = NULL, active_key = CONCAT('sim:', model_id) WHERE id LIKE 'rate-sim-%'");
  await pool.query("DELETE FROM budgets WHERE scope_id <> '*'");
  await pool.query(
    `UPDATE budgets SET limit_amount = CASE scope_type WHEN 'request' THEN 2 WHEN 'project' THEN 10 ELSE 20 END, strict = 1`
  );
}
