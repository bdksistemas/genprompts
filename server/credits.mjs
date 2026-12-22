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

// Cargo REAL ya registrado en el libro (cost_entries, kind = 'charge', USD): { credits, usd, mxn } por trabajo y por unidad
// (total ÷ salidas esperadas, para la tarjeta de cada imagen). Trabajos sin cargo no aparecen. mxn = null si algún asiento no tiene tipo de cambio.
export async function chargesByJob(db, jobIds, env = process.env) {
  const out = new Map();
  if (!jobIds.length) {
    return out;
  }
  const [rows] = await db.query(
    `SELECT e.job_id, j.expected_outputs, SUM(e.amount) AS usd, SUM(e.amount_mxn) AS mxn, COUNT(*) AS n, COUNT(e.amount_mxn) AS n_mxn
       FROM cost_entries e JOIN jobs j ON j.id = e.job_id
      WHERE e.kind = 'charge' AND e.currency = 'USD' AND e.job_id IN (?)
      GROUP BY e.job_id, j.expected_outputs`,
    [jobIds]
  );
  const show = (usd, mxn) => ({
    credits: creditsText(creditsOf(usd, env)),
    usd: formatMoney(usd, 4),
    mxn: mxn === null ? null : formatMoney(mxn, 4)
  });
  for (const row of rows) {
    const usd = fromDb(String(row.usd));
    const mxn = Number(row.n_mxn) === Number(row.n) ? fromDb(String(row.mxn)) : null;
    const units = BigInt(Math.max(Number(row.expected_outputs) || 1, 1));
    out.set(row.job_id, { ...show(usd, mxn), perUnit: show(usd / units, mxn === null ? null : mxn / units) });
  }
  return out;
}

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
