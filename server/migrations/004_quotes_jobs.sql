-- Etapa 1 · cotizaciones, trabajos y tareas remotas. Un trabajo hace como máximo UN envío al proveedor en su vida:
-- UNIQUE(job_id, task_index) hace que insertar la fila "sending" sea el permiso para enviar.

CREATE TABLE quotes (
  id VARCHAR(100) NOT NULL,
  mode VARCHAR(8) NOT NULL,
  brand_id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100) NULL,
  image_id VARCHAR(100) NOT NULL,
  image_revision INT UNSIGNED NOT NULL,
  model_id VARCHAR(60) NOT NULL,
  remote_model_id VARCHAR(80) NOT NULL,
  catalog_version VARCHAR(30) NOT NULL,
  params JSON NOT NULL,
  prompt_text MEDIUMTEXT NOT NULL,
  prompt_sha256 CHAR(64) NOT NULL,
  refs JSON NOT NULL,
  input_hash CHAR(64) NOT NULL,
  rate_id VARCHAR(100) NULL,
  rate_snapshot JSON NULL,
  line_items JSON NOT NULL,
  cost_status VARCHAR(12) NOT NULL,
  total DECIMAL(18,6) NULL,
  reserve_amount DECIMAL(18,6) NULL,
  currency CHAR(3) NOT NULL,
  cost_cap DECIMAL(18,6) NULL,
  fx_rate DECIMAL(18,8) NULL,
  fx_source VARCHAR(100) NULL,
  fx_as_of DATETIME(3) NULL,
  total_mxn DECIMAL(18,6) NULL,
  warnings JSON NOT NULL,
  status VARCHAR(12) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_quotes_image (image_id, status),
  KEY idx_quotes_hash (input_hash),
  CONSTRAINT fk_quotes_image FOREIGN KEY (image_id) REFERENCES images (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE jobs (
  id VARCHAR(100) NOT NULL,
  quote_id VARCHAR(100) NOT NULL,
  idempotency_key VARCHAR(100) NOT NULL,
  mode VARCHAR(8) NOT NULL,
  brand_id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100) NULL,
  image_id VARCHAR(100) NOT NULL,
  status VARCHAR(24) NOT NULL,
  failure_code VARCHAR(60) NULL,
  attention TINYINT(1) NOT NULL DEFAULT 0,
  snapshot JSON NOT NULL,
  input_hash CHAR(64) NOT NULL,
  expected_outputs INT UNSIGNED NOT NULL,
  cost_state VARCHAR(16) NOT NULL,
  send_deadline_at DATETIME(3) NOT NULL,
  next_run_at DATETIME(3) NOT NULL,
  locked_by VARCHAR(64) NULL,
  locked_until DATETIME(3) NULL,
  delayed_at DATETIME(3) NULL,
  finished_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_jobs_quote (quote_id),
  UNIQUE KEY uq_jobs_idempotency (idempotency_key),
  KEY idx_jobs_queue (status, next_run_at),
  KEY idx_jobs_brand (brand_id, created_at),
  KEY idx_jobs_image (image_id, status),
  CONSTRAINT fk_jobs_quote FOREIGN KEY (quote_id) REFERENCES quotes (id) ON DELETE RESTRICT,
  CONSTRAINT fk_jobs_image FOREIGN KEY (image_id) REFERENCES images (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE provider_tasks (
  id VARCHAR(100) NOT NULL,
  job_id VARCHAR(100) NOT NULL,
  task_index INT UNSIGNED NOT NULL,
  provider VARCHAR(30) NOT NULL,
  mode VARCHAR(8) NOT NULL,
  status VARCHAR(16) NOT NULL,
  remote_task_id VARCHAR(190) NULL,
  remote_status_raw VARCHAR(60) NULL,
  request_sha256 CHAR(64) NOT NULL,
  sent_at DATETIME(3) NOT NULL,
  responded_at DATETIME(3) NULL,
  http_status INT NULL,
  poll_count INT UNSIGNED NOT NULL DEFAULT 0,
  last_polled_at DATETIME(3) NULL,
  consecutive_errors INT UNSIGNED NOT NULL DEFAULT 0,
  last_error TEXT NULL,
  remote_cost DECIMAL(18,6) NULL,
  remote_credits DECIMAL(18,6) NULL,
  remote_payload JSON NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tasks_job_index (job_id, task_index),
  UNIQUE KEY uq_tasks_remote (provider, remote_task_id),
  CONSTRAINT fk_tasks_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE job_outputs (
  id VARCHAR(100) NOT NULL,
  job_id VARCHAR(100) NOT NULL,
  provider_task_id VARCHAR(100) NOT NULL,
  output_index INT UNSIGNED NOT NULL,
  status VARCHAR(12) NOT NULL,
  remote_url TEXT NOT NULL,
  remote_expires_at DATETIME(3) NULL,
  asset_id VARCHAR(100) NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  last_error TEXT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_outputs_task_index (provider_task_id, output_index),
  KEY idx_outputs_job (job_id),
  CONSTRAINT fk_outputs_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE RESTRICT,
  CONSTRAINT fk_outputs_task FOREIGN KEY (provider_task_id) REFERENCES provider_tasks (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Solo inserciones: traza de cada transición.
CREATE TABLE job_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  job_id VARCHAR(100) NOT NULL,
  type VARCHAR(40) NOT NULL,
  from_status VARCHAR(24) NULL,
  to_status VARCHAR(24) NULL,
  actor VARCHAR(80) NOT NULL,
  detail JSON NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_events_job (job_id, id),
  CONSTRAINT fk_events_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE worker_heartbeats (
  worker_id VARCHAR(64) NOT NULL,
  last_seen_at DATETIME(3) NOT NULL,
  info JSON NULL,
  PRIMARY KEY (worker_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Estado del proveedor SIMULADO (persiste entre reinicios y lo comparten varios workers).
CREATE TABLE sim_provider_tasks (
  task_id VARCHAR(100) NOT NULL,
  scenario JSON NOT NULL,
  payload JSON NOT NULL,
  accepted_at DATETIME(3) NOT NULL,
  poll_count INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
