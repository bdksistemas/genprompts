import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { adapterFor } from "../server/adapters/index.mjs";
import { buildRequest, parseSubmit, parseTask, requestHash } from "../server/adapters/apimart-video.mjs";
import * as imageAdapter from "../server/adapters/apimart-image.mjs";
import { getModel } from "../server/catalog.mjs";
import { normalizeVideoParams } from "../server/video-rules.mjs";

const url = (name) => `https://refs.test/${name}`;
const ref = (role, name = role) => ({ role, url: url(name) });
const build = (id, raw, refs = [], prompt = "Un café humeante") => {
  const model = getModel(id);
  return buildRequest(model, normalizeVideoParams(model, raw), prompt, refs);
};

describe("buildRequest de video", () => {
  test("Seedance: solo texto", () => {
    assert.deepEqual(build("seedance-2.5", { duration: 8, aspect: "16:9" }), {
      model: "seedance-2.5", prompt: "Un café humeante", size: "16:9", resolution: "720p", duration: 8, generate_audio: true, watermark: false
    });
  });

  test("Seedance: primer fotograma usa image_with_roles; sin fotogramas, image_urls", () => {
    const withFrame = build("seedance-2.5", { duration: 6 }, [ref("first_frame", "a"), ref("reference_image", "b"), ref("reference_video", "v"), ref("reference_audio", "s")]);
    assert.equal(withFrame.size, "adaptive");
    assert.deepEqual(withFrame.image_with_roles, [{ url: url("a"), role: "first_frame" }, { url: url("b"), role: "reference_image" }]);
    assert.deepEqual(withFrame.video_urls, [url("v")]);
    assert.deepEqual(withFrame.audio_urls, [url("s")]);
    assert.equal("image_urls" in withFrame, false);
    const refsOnly = build("seedance-2.5-flash", { duration: 5, aspect: "9:16" }, [ref("reference_image", "a"), ref("reference_image", "b")]);
    assert.deepEqual(refsOnly.image_urls, [url("a"), url("b")]);
    assert.equal("image_with_roles" in refsOnly, false);
    assert.equal(refsOnly.model, "seedance-2-5-flash");
  });

  test("Seedance 2.6: remoteId seedance-2-6, mismo cuerpo que 2.5; fotogramas con imágenes de referencia por image_with_roles", () => {
    const body = build("seedance-2.6", { duration: 6, resolution: "1080p", aspect: "adaptive" }, [ref("first_frame", "a"), ref("reference_image", "b")]);
    assert.equal(body.model, "seedance-2-6");
    assert.equal(body.resolution, "1080p");
    assert.deepEqual(body.image_with_roles, [{ url: url("a"), role: "first_frame" }, { url: url("b"), role: "reference_image" }]);
    assert.equal("draft" in body, false);
  });

  test("Veo: 4k se envía como 4K; fotogramas por campo propio; sin campos de referencia", () => {
    assert.deepEqual(build("veo3.1-quality", { duration: 6, resolution: "4k", aspect: "9:16" }), {
      model: "veo3.1-quality-official", prompt: "Un café humeante", duration: 6, aspect_ratio: "9:16", resolution: "4K", generate_audio: false
    });
    const frames = build("veo3.1-fast", {}, [ref("first_frame", "a"), ref("last_frame", "b")]);
    assert.equal(frames.first_frame_image, url("a"));
    assert.equal(frames.last_frame_image, url("b"));
  });

  test("Muse: sin generation_type (selección automática)", () => {
    const body = build("muse-video-2-ext", { duration: 10 }, [ref("reference_image", "a"), ref("reference_video", "v"), ref("reference_audio", "s")]);
    assert.deepEqual(body, {
      model: "muse-video-2-ext", prompt: "Un café humeante", aspect_ratio: "16:9", duration: 10, resolution: "720p", generate_audio: true,
      image_urls: [url("a")], video_urls: [url("v")], audio_urls: [url("s")]
    });
    assert.equal("generation_type" in body, false);
    const frames = build("muse-video-2-ext", {}, [ref("first_frame", "a")]);
    assert.equal(frames.first_frame_image, url("a"));
  });

  test("Kling: sin campo de audio; sin aspect_ratio con fotogramas; referencias marcan omni_reference_task_type", () => {
    assert.deepEqual(build("kling-v4", { duration: 5 }), { model: "kling-v4", prompt: "Un café humeante", duration: 5, resolution: "720p", aspect_ratio: "16:9" });
    const frames = build("kling-v4", {}, [ref("first_frame", "a"), ref("last_frame", "b")]);
    assert.deepEqual(frames, { model: "kling-v4", prompt: "Un café humeante", duration: 5, resolution: "720p", first_frame_image: url("a"), last_frame_image: url("b") });
    const refs = build("kling-v4", { aspect: "9:16" }, [ref("reference_image", "a"), ref("reference_video", "v"), ref("reference_audio", "s")]);
    assert.equal(refs.omni_reference_task_type, "reference");
    assert.equal(refs.aspect_ratio, "9:16");
    assert.deepEqual(refs.image_urls, [url("a")]);
    assert.equal("generate_audio" in refs, false);
    assert.equal("omni_reference_task_type" in frames, false);
  });

  test("el hash de la petición es estable", () => {
    const body = build("kling-v4", {});
    assert.equal(requestHash(body), requestHash({ ...body }));
    assert.notEqual(requestHash(body), requestHash({ ...body, duration: 6 }));
  });
});

describe("parseTask de video", () => {
  const ok = (data, extra = {}) => JSON.stringify({ code: 200, data, ...extra });

  test("completada: url como arreglo o texto, con vigencia y costo", () => {
    const task = parseTask(200, ok({ status: "completed", result: { videos: [{ url: ["https://x/v.mp4"], expires_at: 1 }] }, cost: 0.8 }));
    assert.equal(task.kind, "task");
    assert.equal(task.status, "completed");
    assert.deepEqual(task.outputs, [{ url: "https://x/v.mp4", expiresAt: 1 }]);
    assert.equal(task.cost, 0.8);
    const text = parseTask(200, ok({ status: "completed", result: { videos: [{ url: "https://x/w.mp4" }] } }));
    assert.deepEqual(text.outputs, [{ url: "https://x/w.mp4", expiresAt: null }]);
    assert.equal(text.cost, null); // sin costo informado NO es cero
  });

  test("vocabulario de estados y «unknown» de Muse", () => {
    const status = (raw) => parseTask(200, ok({ status: raw })).status;
    assert.equal(status("pending"), "accepted");
    assert.equal(status("processing"), "running");
    assert.equal(status("completed"), "completed");
    assert.equal(status("failed"), "failed");
    assert.equal(status("cancelled"), "cancelled");
    assert.equal(status("unknown"), "unknown");
    assert.equal(parseTask(404, "").kind, "not_found");
    assert.equal(parseTask(502, "<html>").kind, "transient");
  });

  test("envío y hash se comparten con el adaptador de imagen", () => {
    assert.equal(parseSubmit, imageAdapter.parseSubmit);
    assert.equal(requestHash, imageAdapter.requestHash);
  });
});

describe("adapterFor", () => {
  test("video → adaptador de video; imagen → adaptador de imagen", () => {
    assert.equal(adapterFor(getModel("kling-v4")).buildRequest, buildRequest);
    assert.equal(adapterFor(getModel("gpt-image-2")).buildRequest, imageAdapter.buildRequest);
    assert.equal(adapterFor(getModel("gpt-image-2")).parseTask, imageAdapter.parseTask);
  });
});
