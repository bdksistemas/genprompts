-- Esquema inicial: Proyecto -> Video -> Escena.
-- Compatible con MySQL 5.7+ (JSON) y 8. Los límites de texto se validan en la aplicación, nunca se truncan.

CREATE TABLE projects (
  id VARCHAR(100) NOT NULL,
  name VARCHAR(160) NOT NULL,
  description MEDIUMTEXT NOT NULL,
  audience TEXT NOT NULL,
  offer TEXT NOT NULL,
  tone TEXT NOT NULL,
  restrictions TEXT NOT NULL,
  position INT UNSIGNED NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_projects_position (position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE videos (
  id VARCHAR(100) NOT NULL,
  project_id VARCHAR(100) NOT NULL,
  title VARCHAR(160) NOT NULL,
  objective TEXT NOT NULL,
  platform VARCHAR(300) NOT NULL,
  cta TEXT NOT NULL,
  plan MEDIUMTEXT NOT NULL,
  script MEDIUMTEXT NOT NULL,
  script_cost_pesos VARCHAR(100) NOT NULL,
  position INT UNSIGNED NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_videos_project (project_id, position),
  CONSTRAINT fk_videos_project FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE scenes (
  id VARCHAR(100) NOT NULL,
  video_id VARCHAR(100) NOT NULL,
  name VARCHAR(160) NOT NULL,
  settings JSON NOT NULL,
  prompt MEDIUMTEXT NOT NULL,
  position INT UNSIGNED NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_scenes_video (video_id, position),
  CONSTRAINT fk_scenes_video FOREIGN KEY (video_id) REFERENCES videos (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
