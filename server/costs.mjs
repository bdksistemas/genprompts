import { catalogVersion as catalogVersionOf } from "./catalog.mjs";
import { formatMoney, fromDb, mul, parseMoney, toDb } from "./money.mjs";

// Libro de costos de SOLO inserciones. Cuatro cantidades distintas, nunca se suman entre sí:
//   reservado   = Σreserve − Σrelease            (lo apartado mientras el trabajo no se concilia)
//   confirmado  = Σcharge                         (cobro real o manual con evidencia)
//   reembolsado = Σrefund
//   sin confirmar = reserva retenida de trabajos con cost_state = 'unconfirmed'
// Comprometido (para topes) = reservado + confirmado − reembolsado.

export const periodKey = (date) => date.toISOString().slice(0, 7);

export async function latestFx(db, from, to) {
  const [rows] = await db.query(
    "SELECT rate, source, as_of FROM fx_rates WHERE from_currency = ? AND to_currency = ? ORDER BY as_of DESC, id DESC LIMIT 1",
    [from, to]
  );
  if (rows[0] || from !== "USD" || to !== "MXN") {
    return rows[0] ?? null;
  }
  // Sin tipo de cambio guardado: el operador lo fija con USD_MXN (pesos por dólar). ponytail: manual, sin consulta a un servicio de cambio.
  const manual = Number(process.env.USD_MXN);
  return manual > 0 ? { rate: String(manual), source: "env USD_MXN", as_of: new Date() } : null;
}

// Tipo de cambio USD→MXN que el operador cambia a diario desde Configuración. Solo inserciones: cada cotización guarda el que usó.
export async function getUsdMxn(db) {
  const fx = await latestFx(db, "USD", "MXN");
  return fx ? { rate: String(fx.rate).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), source: fx.source, asOf: new Date(fx.as_of).toISOString() } : null;
}

export async function setUsdMxn(db, body, now = new Date()) {
  const text = String(body?.rate ?? "").trim().replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,6})?$/.test(text) || Number(text) < 1 || Number(text) > 500) {
    throw Object.assign(new Error('El tipo de cambio debe ser un número entre 1 y 500 (pesos por dólar), por ejemplo 17.35.'), { statusCode: 422 });
  }
  await db.query("INSERT INTO fx_rates (from_currency, to_currency, rate, source, as_of) VALUES ('USD', 'MXN', ?, 'Configuración (manual)', ?)", [text, now]);
  return getUsdMxn(db);
}

// INSERT idempotente por dedupe_key. Devuelve false si ya existía.
export async function addCost(db, job, { kind, amountMicros, currency, source, evidence = null, dedupeKey, providerTaskId = null, now }) {
  const fx = currency === "MXN" ? null : await latestFx(db, currency, "MXN");
  // Liberación y cargo caen en el MISMO mes que la reserva del trabajo: si no, el tope mensual (que suma por mes) se descuadra
  // (un mes con liberaciones sin su reserva da suma negativa y bloquea las altas).
  let period = periodKey(now);
  if (kind !== "reserve") {
    const [rows] = await db.query("SELECT period_key FROM cost_entries WHERE dedupe_key = ?", [`reserve:${job.id}`]);
    period = rows[0]?.period_key ?? period;
  }
  try {
    await db.query(
      `INSERT INTO cost_entries (job_id, provider_task_id, brand_id, project_id, image_id, scene_id, mode, kind, amount, currency,
                                 fx_rate, amount_mxn, source, evidence, dedupe_key, period_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        job.id, providerTaskId, job.brand_id, job.project_id, job.image_id ?? null, job.scene_id ?? null, job.mode, kind, toDb(amountMicros), currency,
        fx ? String(fx.rate) : null,
        fx ? toDb(mul(amountMicros, fromDb(String(fx.rate)))) : null,
        source, evidence, dedupeKey, period, now
      ]
    );
    return true;
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return false;
    }
    throw error;
  }
}

async function reservedFor(db, jobId) {
  const [rows] = await db.query(
    "SELECT amount, currency FROM cost_entries WHERE dedupe_key = ?",
    [`reserve:${jobId}`]
  );
  return rows[0] ? { micros: fromDb(rows[0].amount), currency: rows[0].currency } : null;
}

// Libera la reserva (rechazo definitivo, cancelación o cierre manual "no se envió").
export async function releaseReserve(db, job, { evidence, now }) {
  const reserve = await reservedFor(db, job.id);
  if (reserve) {
    await addCost(db, job, {
      kind: "release", amountMicros: reserve.micros, currency: reserve.currency, source: "quote",
      evidence, dedupeKey: `release:${job.id}`, now
    });
  }
  await db.query("UPDATE jobs SET cost_state = 'released', updated_at = ? WHERE id = ?", [now, job.id]);
}

// Un cargo confirmado REEMPLAZA la reserva: se libera por completo y se registra el cargo real.
// charges: [{ taskId|null, amountMicros, currency }]. Un cargo mayor a lo reservado se registra igual y se avisa.
export async function settleCharge(db, job, charges, { source, evidence, now }) {
  const reserve = await reservedFor(db, job.id);
  if (reserve) {
    await addCost(db, job, {
      kind: "release", amountMicros: reserve.micros, currency: reserve.currency, source: "quote",
      evidence: "Reemplazada por el cargo confirmado.", dedupeKey: `release:${job.id}`, now
    });
  }
  let total = 0n;
  for (const [index, charge] of charges.entries()) {
    total += charge.amountMicros;
    await addCost(db, job, {
      kind: "charge", amountMicros: charge.amountMicros, currency: charge.currency, source, evidence,
      dedupeKey: `charge:${charge.taskId ?? `manual:${job.id}:${index}`}`, providerTaskId: charge.taskId ?? null, now
    });
  }
  await db.query("UPDATE jobs SET cost_state = 'charged', updated_at = ? WHERE id = ?", [now, job.id]);
  return { overrun: reserve ? total > reserve.micros : false, reserved: reserve?.micros ?? 0n, charged: total };
}

// Σ(reserve+charge−release−refund) de un modo, opcionalmente de un proyecto, un mes y/o una moneda.
// Para topes SIEMPRE se pasa `currency` (la del tope): sumar monedas distintas en una sola cifra no tiene sentido.
export async function committed(db, { mode, projectId, period, currency }) {
  const where = ["mode = ?"];
  const args = [mode];
  if (currency) {
    where.push("currency = ?");
    args.push(currency);
  }
  if (projectId) {
    where.push("project_id = ?");
    args.push(projectId);
  }
  if (period) {
    where.push("period_key = ?");
    args.push(period);
  }
  const [rows] = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN kind IN ('reserve','charge') THEN amount ELSE -amount END), 0) AS total
       FROM cost_entries WHERE ${where.join(" AND ")}`,
    args
  );
  return fromDb(rows[0].total);
}

// Tope de un ámbito: el específico gana sobre el valor por omisión '*'.
export async function budgetFor(db, { mode, scopeType, scopeId }) {
  const [rows] = await db.query(
    `SELECT * FROM budgets WHERE scope_type = ? AND mode = ? AND scope_id IN (?, '*') ORDER BY scope_id = '*' LIMIT 1`,
    [scopeType, mode, scopeId ?? "*"]
  );
  return rows[0] ?? null;
}

export async function costSummary(pool, { brandId, projectId }) {
  const where = ["brand_id = ?"];
  const args = [brandId];
  if (projectId) {
    where.push("project_id = ?");
    args.push(projectId);
  }
  const [rows] = await pool.query(
    `SELECT mode, currency, kind, COALESCE(SUM(amount), 0) AS total FROM cost_entries WHERE ${where.join(" AND ")} GROUP BY mode, currency, kind`,
    args
  );
  const [unconfirmed] = await pool.query(
    `SELECT j.mode, e.currency, COALESCE(SUM(e.amount), 0) AS total, COUNT(*) AS jobs
       FROM jobs j JOIN cost_entries e ON e.dedupe_key = CONCAT('reserve:', j.id)
      WHERE j.${where[0]}${projectId ? " AND j.project_id = ?" : ""} AND j.cost_state = 'unconfirmed' GROUP BY j.mode, e.currency`,
    args
  );

  const result = {};
  for (const row of rows) {
    const key = `${row.mode}:${row.currency}`;
    const bucket = (result[key] ??= { mode: row.mode, currency: row.currency, reserved: 0n, confirmed: 0n, refunded: 0n, unconfirmed: 0n, unconfirmedJobs: 0 });
    const amount = fromDb(row.total);
    if (row.kind === "reserve") bucket.reserved += amount;
    if (row.kind === "release") bucket.reserved -= amount;
    if (row.kind === "charge") bucket.confirmed += amount;
    if (row.kind === "refund") bucket.refunded += amount;
  }
  for (const row of unconfirmed) {
    const bucket = result[`${row.mode}:${row.currency}`];
    if (bucket) {
      bucket.unconfirmed = fromDb(row.total);
      bucket.unconfirmedJobs = Number(row.jobs);
    }
  }
  return Object.values(result).map((bucket) => ({
    mode: bucket.mode,
    currency: bucket.currency,
    simulated: bucket.mode === "sim",
    reserved: formatMoney(bucket.reserved),
    confirmed: formatMoney(bucket.confirmed),
    refunded: formatMoney(bucket.refunded),
    unconfirmed: formatMoney(bucket.unconfirmed),
    unconfirmedJobs: bucket.unconfirmedJobs
  }));
}

// ---- Tarifas manuales y topes (el operador los captura; sin tarifa publicada el costo es "desconocido") ----

export async function setManualRate(pool, modelId, body, now = new Date()) {
  const mode = body?.mode;
  const note = typeof body?.evidenceNote === "string" ? body.evidenceNote.trim() : "";
  if (!["sim", "live"].includes(mode)) {
    throw Object.assign(new Error('El campo "mode" debe ser sim o live.'), { statusCode: 422 });
  }
  if (note.length < 5) {
    throw Object.assign(new Error("La nota de evidencia es obligatoria (mínimo 5 caracteres)."), { statusCode: 422 });
  }
  // Imagen: perImage. Video: perSecond { "720p": usd, "720p+audio": usd, "720p-input": usd } (USD por segundo; "-input" = con video de referencia).
  let rule;
  try {
    if (body?.perSecond) {
      const entries = Object.entries(body.perSecond);
      if (!entries.length || entries.some(([key]) => !/^(480p|720p|1080p|4k)(\+audio|-input)?$/.test(key))) throw new Error("clave");
      rule = { perSecond: Object.fromEntries(entries.map(([key, value]) => [key, formatMoney(parseMoney(String(value)), 6)])) };
    } else {
      rule = { perImage: formatMoney(parseMoney(String(body?.perImage)), 6) };
    }
  } catch {
    throw Object.assign(new Error('Debes enviar "perImage" (por imagen) o "perSecond" (por segundo, claves como 720p, 720p+audio, 720p-input) con cantidades válidas.'), { statusCode: 422 });
  }
  const currency = String(body?.currency || "USD").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw Object.assign(new Error('El campo "currency" debe ser un código de 3 letras.'), { statusCode: 422 });
  }
  const id = `rate-${mode}-${modelId}-${now.getTime()}`;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query("UPDATE rates SET valid_to = ?, active_key = NULL WHERE active_key = ?", [now, `${mode}:${modelId}`]);
    await connection.query(
      `INSERT INTO rates (id, mode, model_id, catalog_version, rule, currency, source, source_url, evidence_note, valid_from, active_key)
       VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)`,
      [id, mode, modelId, catalogVersionOf, JSON.stringify(rule), currency, body?.sourceUrl ? String(body.sourceUrl).slice(0, 300) : null, note.slice(0, 1000), now, `${mode}:${modelId}`]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return { id, mode, modelId, ...rule, currency };
}

export async function listBudgets(pool) {
  const [rows] = await pool.query("SELECT scope_type, scope_id, period, mode, limit_amount, currency, strict FROM budgets ORDER BY mode, scope_type, scope_id");
  return rows.map((row) => ({
    scopeType: row.scope_type, scopeId: row.scope_id, period: row.period, mode: row.mode,
    limitAmount: formatMoney(fromDb(row.limit_amount)), currency: row.currency, strict: Boolean(row.strict)
  }));
}

export async function saveBudget(pool, body) {
  const periods = { request: "total", project: "total", global: "month" };
  const { scopeType, mode } = body ?? {};
  if (!Object.hasOwn(periods, scopeType) || !["sim", "live"].includes(mode)) {
    throw Object.assign(new Error("scopeType (request, project, global) y mode (sim, live) son obligatorios."), { statusCode: 422 });
  }
  const scopeId = scopeType === "project" ? String(body.scopeId || "*") : "*";
  let limit;
  try {
    limit = parseMoney(String(body.limitAmount));
  } catch {
    throw Object.assign(new Error('El campo "limitAmount" debe ser una cantidad.'), { statusCode: 422 });
  }
  await pool.query(
    `INSERT INTO budgets (scope_type, scope_id, period, mode, limit_amount, currency, strict) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE limit_amount = VALUES(limit_amount), currency = VALUES(currency), strict = VALUES(strict)`,
    [scopeType, scopeId, periods[scopeType], mode, toDb(limit), String(body.currency || "USD").toUpperCase().slice(0, 3), body.strict === false ? 0 : 1]
  );
  return { scopeType, scopeId, mode, limitAmount: formatMoney(limit) };
}
