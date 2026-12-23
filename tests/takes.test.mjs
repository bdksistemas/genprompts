import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { listTakes, setApproval } from "../server/takes.mjs";
import { skip } from "./helpers/db.mjs";
import { harness } from "./helpers/harness.mjs";

const seedance = (params = {}, refs = []) => ({ modelId: "seedance-2.5", params: { duration: 8, resolution: "720p", aspect: "16:9", ...params }, refs });

describe("tomas de una escena", { skip }, () => {
  let h;
  before(async () => { h = await harness(); });
  beforeEach(async () => { await h.reset(); });
  after(async () => { await h?.close(); });

  // Genera una toma más sobre la escena (misma revisión) y espera a que termine.
  const generate = async (scene) => {
    const { job } = await h.videoJob(await h.videoQuote(scene));
    assert.equal(await h.run(job.id), "available");
    return job;
  };
  const takesOf = async (scene) => (await listTakes(h.pool, scene.id)).takes;

  test("dos trabajos sobre la misma escena conservan las dos tomas, la más reciente primero", async () => {
    const scene = await h.scene(seedance());
    await generate(scene);
    h.clock.advance(1000);
    await generate(scene);
    const takes = await takesOf(scene);
    assert.equal(takes.length, 2);
    assert.ok(takes[0].createdAt >= takes[1].createdAt);
    const take = takes[0];
    assert.deepEqual([take.simulated, take.approvedAt, take.stale, take.width, take.height, take.modelId], [true, null, false, 320, 180, "seedance-2.5"]);
    assert.ok(take.assetId && take.jobId && take.bytes > 0 && take.durationMs > 0);
    assert.equal(take.params.duration, 8);
  });

  test("cada toma lleva el cargo real de su trabajo (créditos, USD)", async () => {
    const scene = await h.scene(seedance());
    const job = await generate(scene);
    const [take] = await takesOf(scene);
    const [[charge]] = await h.pool.query("SELECT amount FROM cost_entries WHERE job_id = ? AND kind = 'charge'", [job.id]);
    assert.equal(take.cost.usd, Number(charge.amount).toFixed(4));
    assert.match(take.cost.credits, /^\d+\.\d{4}$/);
  });

  test("aprobar es exclusivo por escena y una toma nueva no toca la aprobada", async () => {
    const scene = await h.scene(seedance());
    await generate(scene);
    await generate(scene);
    const [b, a] = await takesOf(scene);
    const approvedA = await setApproval(h.pool, a.id, true);
    assert.ok(approvedA.approvedAt);
    await setApproval(h.pool, b.id, true);
    const afterB = await takesOf(scene);
    assert.deepEqual(afterB.filter((t) => t.approvedAt).map((t) => t.id), [b.id]);
    assert.equal(afterB.find((t) => t.id === a.id).approvedAt, null);

    await generate(scene); // una tercera toma
    const afterThird = await takesOf(scene);
    assert.equal(afterThird.length, 3);
    assert.deepEqual(afterThird.filter((t) => t.approvedAt).map((t) => t.id), [b.id]);

    const removed = await setApproval(h.pool, b.id, false);
    assert.equal(removed.approvedAt, null);
    assert.equal((await takesOf(scene)).filter((t) => t.approvedAt).length, 0);
  });

  test("aprobar una toma inexistente: 404; las tomas de otra escena no se tocan", async () => {
    await assert.rejects(setApproval(h.pool, "no-existe", true), { statusCode: 404 });
    const one = await h.scene(seedance());
    const two = await h.scene(seedance());
    await generate(one);
    await generate(two);
    const [takeOne] = await takesOf(one);
    const [takeTwo] = await takesOf(two);
    await setApproval(h.pool, takeOne.id, true);
    await setApproval(h.pool, takeTwo.id, true);
    assert.equal((await takesOf(one))[0].approvedAt !== null, true); // aprobar en la otra escena no la desaprueba
  });

  test("«basada en otra versión»: cambia el prompt, la referencia o el modelo; renombrar no", async () => {
    const frame = await h.asset("image");
    const other = await h.asset("image");
    let scene = await h.scene(seedance({ aspect: "adaptive" }, [{ assetId: frame.id, role: "first_frame" }]));
    await generate(scene);
    await generate(scene);
    await generate(scene);
    assert.ok((await takesOf(scene)).every((t) => !t.stale));

    scene = await h.setScene(scene, { name: "Otro nombre" });
    assert.ok((await takesOf(scene)).every((t) => !t.stale), "renombrar no invalida");

    const withOtherRef = await h.setScene(scene, { production: seedance({ aspect: "adaptive" }, [{ assetId: other.id, role: "first_frame" }]) });
    assert.ok((await takesOf(withOtherRef)).every((t) => t.stale), "otra referencia");
    const back = await h.setScene(withOtherRef, { production: seedance({ aspect: "adaptive" }, [{ assetId: frame.id, role: "first_frame" }]) });
    assert.ok((await takesOf(back)).every((t) => !t.stale), "volver a lo mismo las deja vigentes");

    const otherModel = await h.setScene(back, { production: { ...seedance({ aspect: "adaptive" }, [{ assetId: frame.id, role: "first_frame" }]), modelId: "seedance-2.5-flash" } });
    assert.ok((await takesOf(otherModel)).every((t) => t.stale), "otro modelo");

    const restored = await h.setScene(otherModel, { production: seedance({ aspect: "adaptive" }, [{ assetId: frame.id, role: "first_frame" }]) });
    const changedPrompt = await h.setScene(restored, { prompt: "Un prompt totalmente distinto" });
    const takes = await takesOf(changedPrompt);
    assert.equal(takes.length, 3); // siguen existiendo
    assert.ok(takes.every((t) => t.stale), "otro prompt");
  });

  test("escena sin producción válida: todas desactualizadas; escena inexistente: 404", async () => {
    const scene = await h.scene(seedance());
    await generate(scene);
    const noProduction = await h.setScene(scene, { settings: {} });
    assert.ok((await takesOf(noProduction)).every((t) => t.stale));
    await assert.rejects(listTakes(h.pool, "no-existe"), { statusCode: 404 });
  });
});
