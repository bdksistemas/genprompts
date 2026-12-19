import { openTestDb, resetDb, skip } from "./helpers/db.mjs";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { loadStudio, saveEntity } from "../server/studio.mjs";

describe("estudio en MySQL", { skip }, () => {
  let pool;

  before(async () => {
    pool = await openTestDb();
  });

  beforeEach(async () => {
    await resetDb(pool);
    await saveEntity(pool, "brands", "b1", { name: "Marca uno" });
  });

  after(async () => {
    await pool?.end();
  });

  const project = (extra = {}) => ({ brandId: "b1", name: "Marca ñandú", description: "Línea 1\nLínea 2", ...extra });

  test("guarda y recupera proyecto, video y escena sin alterar el contenido", async () => {
    const settings = { idea: "Hola\ncon salto", campoFuturo: { a: [1, 2] }, targetModel: "seedance" };
    await saveEntity(pool, "projects", "p1", project());
    await saveEntity(pool, "videos", "v1", { projectId: "p1", title: "Video áéíóú", plan: "E1: texto" });
    await saveEntity(pool, "scenes", "s1", { videoId: "v1", name: "Escena 1", settings, prompt: "prompt" });

    const { projects } = await loadStudio(pool);
    assert.equal(projects[0].description, "Línea 1\nLínea 2");
    assert.equal(projects[0].videos[0].title, "Video áéíóú");
    assert.deepEqual(projects[0].videos[0].scenes[0].settings, settings);
  });

  test("revisión vieja devuelve 409 y no pisa el dato", async () => {
    const created = await saveEntity(pool, "projects", "p1", project());
    const saved = await saveEntity(pool, "projects", "p1", project({ name: "Nuevo", revision: created.revision }));
    assert.equal(saved.revision, created.revision + 1);

    await assert.rejects(
      saveEntity(pool, "projects", "p1", project({ name: "Pisado", revision: created.revision })),
      { statusCode: 409 }
    );
    const { projects } = await loadStudio(pool);
    assert.equal(projects[0].name, "Nuevo");
  });

  test("un texto demasiado largo se rechaza sin guardar ni recortar", async () => {
    await assert.rejects(
      saveEntity(pool, "projects", "p1", project({ audience: "x".repeat(3001) })),
      { statusCode: 422 }
    );
    assert.equal((await loadStudio(pool)).projects.length, 0);
  });

  test("crear con un id repetido da 409 y un padre inexistente da 404", async () => {
    await saveEntity(pool, "projects", "p1", project());
    await assert.rejects(saveEntity(pool, "projects", "p1", project()), { statusCode: 409 });
    await assert.rejects(
      saveEntity(pool, "videos", "v1", { projectId: "no-existe", title: "X" }),
      { statusCode: 404 }
    );
  });

  test("un proyecto sin marca o con marca inexistente se rechaza", async () => {
    await assert.rejects(saveEntity(pool, "projects", "p1", { name: "X" }), { statusCode: 400 });
    await assert.rejects(saveEntity(pool, "projects", "p1", project({ brandId: "no-existe" })), {
      statusCode: 404
    });
  });

  test("las marcas se devuelven con sus proyectos asociados por brandId", async () => {
    await saveEntity(pool, "brands", "b2", { name: "Marca dos", description: "Ñ" });
    await saveEntity(pool, "projects", "p1", project({ brandId: "b2" }));
    const { brands, projects } = await loadStudio(pool);
    assert.deepEqual(brands.map((item) => item.id), ["b1", "b2"]);
    assert.equal(projects[0].brandId, "b2");
  });

  test("conserva el orden de creación", async () => {
    await saveEntity(pool, "projects", "b", project({ name: "B" }));
    await saveEntity(pool, "projects", "a", project({ name: "A" }));
    const { projects } = await loadStudio(pool);
    assert.deepEqual(projects.map((item) => item.id), ["b", "a"]);
  });
});
