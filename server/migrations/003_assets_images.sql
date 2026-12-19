-- Etapa 1 · medios e imágenes. Una imagen cuelga de la marca (project_id opcional: no hace falta un video ficticio).
-- FK RESTRICT: nada de lo generado se borra en cascada. Sin CHECK (5.7 lo ignora, 8.4 lo aplica).

CREATE TABLE assets (
  id VARCHAR(100) NOT NULL,
  brand_id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100) NULL,
  kind VARCHAR(16) NOT NULL,
  is_simulated TINYINT(1) NOT NULL DEFAULT 0,
  storage_key VARCHAR(300) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  mime VARCHAR(60) NOT NULL,
  width INT UNSIGNED NOT NULL,
  height INT UNSIGNED NOT NULL,
  bytes BIGINT UNSIGNED NOT NULL,
  original_name VARCHAR(200) NOT NULL,
  source_job_id VARCHAR(100) NULL,
  archived_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_assets_scope (brand_id, project_id, created_at),
  KEY idx_assets_sha (sha256),
  CONSTRAINT fk_assets_brand FOREIGN KEY (brand_id) REFERENCES brands (id) ON DELETE RESTRICT,
  CONSTRAINT fk_assets_project FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE images (
  id VARCHAR(100) NOT NULL,
  brand_id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100) NULL,
  name VARCHAR(160) NOT NULL,
  prompt MEDIUMTEXT NOT NULL,
  params JSON NOT NULL,
  position INT UNSIGNED NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_images_scope (brand_id, project_id, position),
  CONSTRAINT fk_images_brand FOREIGN KEY (brand_id) REFERENCES brands (id) ON DELETE RESTRICT,
  CONSTRAINT fk_images_project FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE image_variants (
  id VARCHAR(100) NOT NULL,
  image_id VARCHAR(100) NOT NULL,
  asset_id VARCHAR(100) NOT NULL,
  job_id VARCHAR(100) NOT NULL,
  job_output_id VARCHAR(100) NOT NULL,
  is_simulated TINYINT(1) NOT NULL DEFAULT 0,
  favorite TINYINT(1) NOT NULL DEFAULT 0,
  approved_at DATETIME(3) NULL,
  crop_spec JSON NULL,
  origin JSON NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_variants_output (job_output_id),
  KEY idx_variants_image (image_id, created_at),
  CONSTRAINT fk_variants_image FOREIGN KEY (image_id) REFERENCES images (id) ON DELETE RESTRICT,
  CONSTRAINT fk_variants_asset FOREIGN KEY (asset_id) REFERENCES assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Presets de tamaño de entrega (editables). brand_id NULL = global.
CREATE TABLE size_presets (
  id VARCHAR(100) NOT NULL,
  brand_id VARCHAR(100) NULL,
  name VARCHAR(100) NOT NULL,
  width INT UNSIGNED NOT NULL,
  height INT UNSIGNED NOT NULL,
  guide JSON NULL,
  position INT UNSIGNED NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_presets_brand FOREIGN KEY (brand_id) REFERENCES brands (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO size_presets (id, brand_id, name, width, height, guide, position, revision, created_at, updated_at) VALUES
  ('preset-1080x1350', NULL, 'Feed vertical 4:5', 1080, 1350, NULL, 1, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
  ('preset-1080x1920', NULL, 'Reel / historia 9:16', 1080, 1920, NULL, 2, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
  ('preset-1600x900', NULL, 'Portada 16:9 (guía 1200×400)', 1600, 900,
    '{"label":"Zona visible 1200×400","x":200,"y":250,"width":1200,"height":400}', 3, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
  ('preset-900x1200', NULL, 'Vertical 3:4', 900, 1200, NULL, 4, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)),
  ('preset-1200x400', NULL, 'Banner 3:1', 1200, 400, NULL, 5, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3));
