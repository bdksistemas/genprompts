import { createHttpError } from "./http-error.mjs";

const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
const maxSettingsBytes = 200_000;

// Campos de cada entidad: [nombre en el cliente, columna, máximo de caracteres, obligatorio].
// Un texto que excede el máximo se rechaza con 422; nunca se recorta en silencio.
const kinds = {
  brands: {
    table: "brands",
    label: "marcas",
    fields: [
      ["name", "name", 160, true],
      ["description", "description", 12000]
    ],
    maxRows: 100
  },
  projects: {
    table: "projects",
    label: "proyectos",
    parent: { key: "brandId", column: "brand_id", table: "brands" },
    fields: [
      ["name", "name", 160, true],
      ["description", "description", 12000],
      ["audience", "audience", 3000],
      ["offer", "offer", 3000],
      ["tone", "tone", 3000],
      ["restrictions", "restrictions", 5000]
    ],
    maxRows: 100
  },
  videos: {
    table: "videos",
    label: "videos",
    parent: { key: "projectId", column: "project_id", table: "projects" },
    fields: [
      ["title", "title", 160, true],
      ["objective", "objective", 3000],
      ["platform", "platform", 300],
      ["cta", "cta", 1000],
      ["plan", "plan", 30000],
      ["script", "script", 30000],
      ["scriptCostPesos", "script_cost_pesos", 100]
    ],
    maxRows: 300
  },
  // Imagen independiente: cuelga de la marca; el proyecto es opcional (no hace falta un video ficticio).
  images: {
    table: "images",
    label: "imágenes",
    parent: { key: "brandId", column: "brand_id", table: "brands" },
    optionalProject: true,
    fields: [
      ["name", "name", 160, true],
      ["prompt", "prompt", 30000]
    ],
    maxRows: 2000
  },
  scenes: {
    table: "scenes",
    label: "escenas",
    parent: { key: "videoId", column: "video_id", table: "videos" },
    fields: [
      ["name", "name", 160, true],
      ["prompt", "prompt", 30000]
    ],
    maxRows: 1000
  }
};

export function isKind(kind) {
  return Object.hasOwn(kinds, kind);
}

function readFields(spec, body) {
  const values = {};

  for (const [key, column, max, required] of spec.fields) {
    const raw = body[key];
    if (raw !== undefined && raw !== null && typeof raw !== "string") {
      throw createHttpError(422, `El campo "${key}" debe ser texto.`);
    }
    const value = raw ?? "";
    if (required && !value.trim()) {
      throw createHttpError(422, `El campo "${key}" es obligatorio.`);
    }
    if (value.length > max) {
      throw createHttpError(
        422,
        `El campo "${key}" excede ${max} caracteres (tiene ${value.length}). No se guardó nada.`
      );
    }
    values[column] = value;
  }

  if (spec.table === "scenes") {
    const settings = body.settings ?? {};
    if (typeof settings !== "object" || Array.isArray(settings)) {
      throw createHttpError(422, 'El campo "settings" debe ser un objeto.');
    }
    const json = JSON.stringify(settings);
    if (Buffer.byteLength(json) > maxSettingsBytes) {
      throw createHttpError(422, 'El campo "settings" es demasiado grande.');
    }
    values.settings = json;
  }

  if (spec.table === "images") {
    const params = body.params ?? {};
    if (typeof params !== "object" || Array.isArray(params)) {
      throw createHttpError(422, 'El campo "params" debe ser un objeto.');
    }
    const json = JSON.stringify(params);
    if (Buffer.byteLength(json) > 20_000) {
      throw createHttpError(422, 'El campo "params" es demasiado grande.');
    }
    values.params = json;
  }

  return values;
}

function checkId(id, label = "id") {
  if (typeof id !== "string" || !idPattern.test(id)) {
    throw createHttpError(400, `Valor "${label}" invalido.`);
  }
}

function toResult(row) {
  return { id: row.id, revision: row.revision, updatedAt: row.updated_at.toISOString() };
}

async function insertEntity(connection, spec, id, body, values) {
  let parentId = null;

  if (spec.parent) {
    parentId = body[spec.parent.key];
    checkId(parentId, spec.parent.key);
    // Bloquear al padre serializa altas simultáneas (posición y tope de filas).
    const [parents] = await connection.query(
      `SELECT id FROM ${spec.parent.table} WHERE id = ? FOR UPDATE`,
      [parentId]
    );
    if (!parents.length) {
      throw createHttpError(404, "No existe el elemento al que pertenece.");
    }
  }

  const extraColumns = [];
  const extraArgs = [];
  if (spec.optionalProject && body.projectId) {
    checkId(body.projectId, "projectId");
    const [owned] = await connection.query("SELECT id FROM projects WHERE id = ? AND brand_id = ?", [
      body.projectId,
      parentId
    ]);
    if (!owned.length) {
      throw createHttpError(404, "El proyecto no existe en esa marca.");
    }
    extraColumns.push("project_id");
    extraArgs.push(body.projectId);
  }

  const scope = spec.parent ? `WHERE ${spec.parent.column} = ?` : "";
  const scopeArgs = spec.parent ? [parentId] : [];
  const [[stats]] = await connection.query(
    `SELECT COUNT(*) AS total, COALESCE(MAX(position), 0) AS lastPosition FROM ${spec.table} ${scope}`,
    scopeArgs
  );
  if (Number(stats.total) >= spec.maxRows) {
    throw createHttpError(422, `Se alcanzó el límite de ${spec.maxRows} ${spec.label}.`);
  }

  const columns = ["id", ...(spec.parent ? [spec.parent.column] : []), ...extraColumns, ...Object.keys(values)];
  const args = [id, ...(spec.parent ? [parentId] : []), ...extraArgs, ...Object.values(values)];
  try {
    await connection.query(
      `INSERT INTO ${spec.table} (${columns.join(", ")}, position, revision, created_at, updated_at)
       VALUES (${columns.map(() => "?").join(", ")}, ?, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [...args, Number(stats.lastPosition) + 1]
    );
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      throw createHttpError(409, "Ese elemento ya existe. Recarga la página.");
    }
    throw error;
  }
}

async function updateEntity(connection, spec, id, expected, values) {
  const columns = Object.keys(values);
  const [result] = await connection.query(
    `UPDATE ${spec.table}
       SET ${columns.map((column) => `${column} = ?`).join(", ")},
           revision = revision + 1, updated_at = UTC_TIMESTAMP(3)
     WHERE id = ? AND revision = ?`,
    [...Object.values(values), id, expected]
  );

  if (result.affectedRows === 0) {
    const [rows] = await connection.query(`SELECT revision FROM ${spec.table} WHERE id = ?`, [id]);
    if (!rows.length) {
      throw createHttpError(404, "El elemento ya no existe. Recarga la página.");
    }
    throw createHttpError(
      409,
      "Este elemento cambió en otra pestaña o ventana. Recarga la página para ver la versión actual."
    );
  }
}

// Crea (revision ausente o 0) o actualiza (revision = la que tenía el cliente) una entidad.
export async function saveEntity(pool, kind, id, body) {
  if (!isKind(kind)) {
    throw createHttpError(404, "Recurso desconocido.");
  }
  checkId(id);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw createHttpError(400, "Cuerpo invalido.");
  }

  const spec = kinds[kind];
  const values = readFields(spec, body);
  const expected = body.revision == null ? 0 : Number(body.revision);
  if (!Number.isInteger(expected) || expected < 0) {
    throw createHttpError(400, 'Valor "revision" invalido.');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    if (expected === 0) {
      await insertEntity(connection, spec, id, body, values);
    } else {
      await updateEntity(connection, spec, id, expected, values);
    }
    const [[row]] = await connection.query(
      `SELECT id, revision, updated_at FROM ${spec.table} WHERE id = ?`,
      [id]
    );
    await connection.commit();
    return toResult(row);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

const ordering = "ORDER BY position, created_at, id";

function parseSettings(value) {
  if (typeof value !== "string") {
    return value ?? {};
  }
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

// Devuelve el estudio para la carga inicial: marcas (lista plana) y proyectos -> videos -> escenas.
// Cada proyecto lleva su brandId; el cliente los agrupa por marca.
export async function loadStudio(pool) {
  const [brands] = await pool.query(`SELECT * FROM brands ${ordering}`);
  const [projects] = await pool.query(`SELECT * FROM projects ${ordering}`);
  const [videos] = await pool.query(`SELECT * FROM videos ${ordering}`);
  const [scenes] = await pool.query(`SELECT * FROM scenes ${ordering}`);

  const scenesByVideo = new Map();
  for (const row of scenes) {
    const list = scenesByVideo.get(row.video_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      settings: parseSettings(row.settings),
      prompt: row.prompt,
      revision: row.revision,
      updatedAt: row.updated_at.toISOString()
    });
    scenesByVideo.set(row.video_id, list);
  }

  const videosByProject = new Map();
  for (const row of videos) {
    const list = videosByProject.get(row.project_id) ?? [];
    list.push({
      id: row.id,
      title: row.title,
      objective: row.objective,
      platform: row.platform,
      cta: row.cta,
      plan: row.plan,
      script: row.script,
      scriptCostPesos: row.script_cost_pesos,
      scenes: scenesByVideo.get(row.id) ?? [],
      revision: row.revision,
      updatedAt: row.updated_at.toISOString()
    });
    videosByProject.set(row.project_id, list);
  }

  return {
    version: 3,
    brands: brands.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      revision: row.revision,
      updatedAt: row.updated_at.toISOString()
    })),
    projects: projects.map((row) => ({
      id: row.id,
      brandId: row.brand_id,
      name: row.name,
      description: row.description,
      audience: row.audience,
      offer: row.offer,
      tone: row.tone,
      restrictions: row.restrictions,
      videos: videosByProject.get(row.id) ?? [],
      revision: row.revision,
      updatedAt: row.updated_at.toISOString()
    }))
  };
}
