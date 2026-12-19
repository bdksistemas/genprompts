-- Etapa 1 · tarifas, tipo de cambio, topes y libro de costos (solo inserciones).
-- Sin tarifa publicada: el costo real es "desconocido" (NULL), nunca 0.

CREATE TABLE rates (
  id VARCHAR(100) NOT NULL,
  mode VARCHAR(8) NOT NULL,
  model_id VARCHAR(60) NOT NULL,
  catalog_version VARCHAR(30) NOT NULL,
  rule JSON NOT NULL,
  currency CHAR(3) NOT NULL,
  source VARCHAR(12) NOT NULL,
  source_url VARCHAR(300) NULL,
  evidence_note TEXT NULL,
  valid_from DATETIME(3) NOT NULL,
  valid_to DATETIME(3) NULL,
  active_key VARCHAR(100) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rates_active (active_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fx_rates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  from_currency CHAR(3) NOT NULL,
  to_currency CHAR(3) NOT NULL,
  rate DECIMAL(18,8) NOT NULL,
  source VARCHAR(100) NOT NULL,
  as_of DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_fx_pair (from_currency, to_currency, as_of)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- scope_type: request (por trabajo) | project | global (mensual). scope_id '*' = valor por omisión del tipo.
-- La fila global/'*' de cada modo sirve además de mutex al dar de alta trabajos.
CREATE TABLE budgets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  scope_type VARCHAR(10) NOT NULL,
  scope_id VARCHAR(100) NOT NULL,
  period VARCHAR(8) NOT NULL,
  mode VARCHAR(8) NOT NULL,
  limit_amount DECIMAL(18,6) NOT NULL,
  currency CHAR(3) NOT NULL,
  strict TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_budgets_scope (scope_type, scope_id, period, mode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cost_entries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  job_id VARCHAR(100) NOT NULL,
  provider_task_id VARCHAR(100) NULL,
  brand_id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100) NULL,
  image_id VARCHAR(100) NULL,
  mode VARCHAR(8) NOT NULL,
  kind VARCHAR(10) NOT NULL,
  amount DECIMAL(18,6) NOT NULL,
  currency CHAR(3) NOT NULL,
  fx_rate DECIMAL(18,8) NULL,
  amount_mxn DECIMAL(18,6) NULL,
  source VARCHAR(16) NOT NULL,
  evidence TEXT NULL,
  dedupe_key VARCHAR(190) NOT NULL,
  period_key CHAR(7) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cost_dedupe (dedupe_key),
  KEY idx_cost_scope (mode, project_id, period_key),
  KEY idx_cost_job (job_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Topes iniciales (USD, estrictos): 2 por trabajo, 10 por proyecto, 20 al mes. Editables.
INSERT INTO budgets (scope_type, scope_id, period, mode, limit_amount, currency, strict) VALUES
  ('request', '*', 'total', 'sim', 2, 'USD', 1),
  ('project', '*', 'total', 'sim', 10, 'USD', 1),
  ('global',  '*', 'month', 'sim', 20, 'USD', 1),
  ('request', '*', 'total', 'live', 2, 'USD', 1),
  ('project', '*', 'total', 'live', 10, 'USD', 1),
  ('global',  '*', 'month', 'live', 20, 'USD', 1);

-- Tarifa FICTICIA del modo simulado. En modo real no hay tarifa hasta que el operador la capture con evidencia.
INSERT INTO rates (id, mode, model_id, catalog_version, rule, currency, source, source_url, evidence_note, valid_from, active_key) VALUES
  ('rate-sim-gpt-image-2', 'sim', 'gpt-image-2', '2026-12-18.1', '{"perImage":"0.04"}', 'USD', 'simulated',
   NULL, 'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:gpt-image-2');
