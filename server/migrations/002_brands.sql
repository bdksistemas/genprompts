-- Nivel Marca por encima de Proyecto: Marca -> Proyecto -> Video -> Escena.
-- brand_id queda NULL-able para no romper filas anteriores; el servidor lo exige en altas nuevas.

CREATE TABLE brands (
  id VARCHAR(100) NOT NULL,
  name VARCHAR(160) NOT NULL,
  description MEDIUMTEXT NOT NULL,
  position INT UNSIGNED NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_brands_position (position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE projects
  ADD COLUMN brand_id VARCHAR(100) NULL AFTER id,
  ADD KEY idx_projects_brand (brand_id, position),
  ADD CONSTRAINT fk_projects_brand FOREIGN KEY (brand_id) REFERENCES brands (id) ON DELETE CASCADE;
