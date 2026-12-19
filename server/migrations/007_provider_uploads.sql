-- Caché de subidas de referencias al proveedor (modo real): una URL remota por contenido (sha256) y retención.
-- No es un cobro; si se pierde la fila, solo se vuelve a subir.
CREATE TABLE provider_uploads (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  asset_sha256 CHAR(64) NOT NULL,
  retention_days TINYINT UNSIGNED NOT NULL,
  remote_url VARCHAR(1000) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_provider_upload (asset_sha256, retention_days)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
