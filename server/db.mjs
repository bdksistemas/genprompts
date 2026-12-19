import mysql from "mysql2/promise";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const migrationsDir = fileURLToPath(new URL("./migrations/", import.meta.url));
const baseOptions = { charset: "utf8mb4", timezone: "Z" };

const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);

// Sin `url` (la app y `npm run migrate`) lee DB_*; con `url` (solo las pruebas) usa esa URL.
function connectionConfig(url) {
  if (url) {
    return { uri: url };
  }
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_HOST || !DB_USER || !DB_NAME) {
    throw new Error("Configura DB_HOST, DB_PORT, DB_USER, DB_PASSWORD y DB_NAME en .env.");
  }
  return {
    host: DB_HOST,
    port: Number(DB_PORT || 3306),
    user: DB_USER,
    password: DB_PASSWORD,
    database: DB_NAME,
    // MySQL 8 exige TLS para autenticar fuera de localhost. ponytail: cifra pero no verifica el
    // certificado (autofirmado); si el puerto queda expuesto a internet, fijar la CA del servidor.
    ssl: localHosts.has(DB_HOST) ? undefined : { rejectUnauthorized: false }
  };
}

// ¿La base configurada en DB_* es de esta máquina? (las pruebas usan una URL aparte)
export function isLocalDatabase() {
  return localHosts.has(process.env.DB_HOST || "");
}

// Nombres de migraciones sin aplicar, sin aplicarlas.
export async function pendingMigrations(url) {
  const connection = await mysql.createConnection({ ...baseOptions, ...connectionConfig(url) });
  try {
    let done = new Set();
    try {
      const [rows] = await connection.query("SELECT name FROM schema_migrations");
      done = new Set(rows.map((row) => row.name));
    } catch (error) {
      if (error.code !== "ER_NO_SUCH_TABLE") {
        throw error;
      }
    }
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();
    return files.filter((file) => !done.has(file));
  } finally {
    await connection.end();
  }
}

export function createPool(url) {
  return mysql.createPool({ ...baseOptions, ...connectionConfig(url), connectionLimit: 10 });
}

let sharedPool;
export function getPool() {
  sharedPool ??= createPool();
  return sharedPool;
}

// ponytail: las migraciones corren al arrancar y asumen una sola instancia del servidor.
// Si algún día hay varias, usar GET_LOCK() alrededor de este bucle.
export async function migrate(url) {
  const connection = await mysql.createConnection({
    ...baseOptions,
    ...connectionConfig(url),
    multipleStatements: true
  });
  const applied = [];

  try {
    await connection.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(190) NOT NULL PRIMARY KEY,
        applied_at DATETIME(3) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    );
    const [rows] = await connection.query("SELECT name FROM schema_migrations");
    const done = new Set(rows.map((row) => row.name));
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();

    for (const file of files) {
      if (done.has(file)) {
        continue;
      }
      await connection.query(await readFile(join(migrationsDir, file), "utf8"));
      await connection.query(
        "INSERT INTO schema_migrations (name, applied_at) VALUES (?, UTC_TIMESTAMP(3))",
        [file]
      );
      applied.push(file);
    }
  } finally {
    await connection.end();
  }

  return applied;
}

export async function ping(pool = getPool()) {
  await pool.query("SELECT 1");
  return true;
}
