import { div, formatMoney, fromDb, mul, parseMoney } from "./money.mjs";

// APIMart cobra en créditos (100 créditos = 10 USD, validado 2026-12-19). Las tarifas se guardan en USD;
// aquí solo se convierte para mostrar créditos como en el panel del proveedor.
const defaultCreditUsd = "0.1";

export function creditUsdMicros(env = process.env) {
  const raw = String(env.APIMART_CREDIT_USD ?? "");
  const micros = /^\d+(\.\d+)?$/.test(raw) ? parseMoney(raw) : 0n;
  return micros > 0n ? micros : parseMoney(defaultCreditUsd);
}

export const creditsOf = (usdMicros, env = process.env) => (usdMicros === null ? null : div(usdMicros, creditUsdMicros(env)));
export const creditsText = (credits) => (credits === null ? null : formatMoney(credits, 4));

const parse = (value, fallback = null) => (typeof value === "string" ? JSON.parse(value) : (value ?? fallback));

// Último costo REAL (créditos de APIMart) de un trabajo parecido: mismo modo y modelo y los mismos parámetros que importan al precio.
// `sameSpecs(params, refs)` decide qué es "parecido". Devuelve créditos por unidad (imagen o trabajo) o null si no hay historial.
export async function lastObservedCost(db, { mode, modelId, sameSpecs, env = process.env }) {
  const [rows] = await db.query(
    `SELECT q.params, q.refs, j.expected_outputs, SUM(t.remote_credits) AS credits, MAX(j.updated_at) AS at
       FROM jobs j
       JOIN quotes q ON q.id = j.quote_id
       JOIN provider_tasks t ON t.job_id = j.id
      WHERE j.mode = ? AND q.model_id = ? AND t.status = 'completed' AND t.remote_credits IS NOT NULL
      GROUP BY j.id, q.params, q.refs, j.expected_outputs
      ORDER BY MAX(j.updated_at) DESC LIMIT 30`,
    [mode, modelId]
  );
  const found = rows.find((row) => sameSpecs(parse(row.params, {}), parse(row.refs, [])));
  if (!found) {
    return null;
  }
  const credits = fromDb(String(found.credits));
  const units = BigInt(Math.max(Number(found.expected_outputs) || 1, 1));
  const perUnit = div(credits, units * 1000000n);
  return {
    credits: creditsText(perUnit),
    usd: formatMoney(mul(perUnit, creditUsdMicros(env)), 4),
    at: new Date(found.at).toISOString()
  };
}
