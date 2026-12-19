-- Etapa 2 · video por escena. Generaliza medios, cotizaciones, trabajos y libro de costos de "imagen" a "imagen o escena".
-- Sin FK de quotes/jobs hacia scenes: lo generado nunca se borra en cascada y no hay rutas de borrado.
-- Compatible con MySQL 5.7 y 8.4 (sin CHECK, sin IF NOT EXISTS en columnas).

ALTER TABLE assets
  MODIFY width INT UNSIGNED NULL,
  MODIFY height INT UNSIGNED NULL,
  ADD COLUMN media_kind VARCHAR(8) NOT NULL DEFAULT 'image' AFTER kind,
  ADD COLUMN duration_ms INT UNSIGNED NULL AFTER height;

ALTER TABLE quotes
  MODIFY image_id VARCHAR(100) NULL,
  MODIFY image_revision INT UNSIGNED NULL,
  ADD COLUMN kind VARCHAR(8) NOT NULL DEFAULT 'image' AFTER mode,
  ADD COLUMN scene_id VARCHAR(100) NULL AFTER image_revision,
  ADD COLUMN scene_revision INT UNSIGNED NULL AFTER scene_id,
  ADD COLUMN content_hash CHAR(64) NULL AFTER input_hash,
  ADD KEY idx_quotes_scene (scene_id, status);

ALTER TABLE jobs
  MODIFY image_id VARCHAR(100) NULL,
  ADD COLUMN kind VARCHAR(8) NOT NULL DEFAULT 'image' AFTER mode,
  ADD COLUMN scene_id VARCHAR(100) NULL AFTER image_id,
  ADD KEY idx_jobs_scene (scene_id, status);

ALTER TABLE cost_entries
  ADD COLUMN scene_id VARCHAR(100) NULL AFTER image_id;

-- Toma = resultado de un trabajo de video para una escena. Todas se conservan; a lo más una aprobada por escena.
CREATE TABLE takes (
  id VARCHAR(100) NOT NULL,
  scene_id VARCHAR(100) NOT NULL,
  asset_id VARCHAR(100) NOT NULL,
  job_id VARCHAR(100) NOT NULL,
  job_output_id VARCHAR(100) NOT NULL,
  model_id VARCHAR(60) NOT NULL,
  params JSON NOT NULL,
  content_hash CHAR(64) NOT NULL,
  input_hash CHAR(64) NOT NULL,
  prompt_sha256 CHAR(64) NOT NULL,
  scene_revision INT UNSIGNED NOT NULL,
  is_simulated TINYINT(1) NOT NULL DEFAULT 0,
  approved_at DATETIME(3) NULL,
  origin JSON NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_takes_output (job_output_id),
  KEY idx_takes_scene (scene_id, created_at),
  CONSTRAINT fk_takes_asset FOREIGN KEY (asset_id) REFERENCES assets (id) ON DELETE RESTRICT,
  CONSTRAINT fk_takes_job FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE RESTRICT,
  CONSTRAINT fk_takes_output FOREIGN KEY (job_output_id) REFERENCES job_outputs (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tarifas FICTICIAS del simulador (USD por segundo de salida, por resolución). Solo las resoluciones que cada modelo admite.
-- Costo desconocido NUNCA es cero: en modo real no hay tarifa hasta que el operador la capture con evidencia.
INSERT INTO rates (id, mode, model_id, catalog_version, rule, currency, source, source_url, evidence_note, valid_from, active_key) VALUES
  ('rate-sim-seedance-2.5', 'sim', 'seedance-2.5', '2026-12-18.2',
   '{"perSecond":{"480p":"0.05","720p":"0.10","1080p":"0.20","4k":"0.40"}}', 'USD', 'simulated', NULL,
   'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:seedance-2.5'),
  ('rate-sim-seedance-2.5-flash', 'sim', 'seedance-2.5-flash', '2026-12-18.2',
   '{"perSecond":{"480p":"0.05","720p":"0.10"}}', 'USD', 'simulated', NULL,
   'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:seedance-2.5-flash'),
  ('rate-sim-veo3.1-fast', 'sim', 'veo3.1-fast', '2026-12-18.2',
   '{"perSecond":{"720p":"0.10","1080p":"0.20","4k":"0.40"}}', 'USD', 'simulated', NULL,
   'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:veo3.1-fast'),
  ('rate-sim-veo3.1-quality', 'sim', 'veo3.1-quality', '2026-12-18.2',
   '{"perSecond":{"720p":"0.10","1080p":"0.20","4k":"0.40"}}', 'USD', 'simulated', NULL,
   'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:veo3.1-quality'),
  ('rate-sim-muse-video-2-ext', 'sim', 'muse-video-2-ext', '2026-12-18.2',
   '{"perSecond":{"720p":"0.10"}}', 'USD', 'simulated', NULL,
   'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:muse-video-2-ext'),
  ('rate-sim-kling-v4', 'sim', 'kling-v4', '2026-12-18.2',
   '{"perSecond":{"720p":"0.10","1080p":"0.20"}}', 'USD', 'simulated', NULL,
   'Costo ficticio del simulador; no corresponde a ningún cobro real.', UTC_TIMESTAMP(3), 'sim:kling-v4');
