import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { catalogVersion, getModel, publicModels, recommend } from "../server/catalog.mjs";
import { videoModels } from "../server/video-profiles.mjs";
import { billableSeconds, checkVideoRefs, explainVideoFit, normalizeVideoParams } from "../server/video-rules.mjs";

const m = (id) => getModel(id);
const img = (role) => ({ role, mediaKind: "image", durationMs: null });
const vid = (seconds) => ({ role: "reference_video", mediaKind: "video", durationMs: seconds === null ? null : seconds * 1000 });
const aud = (seconds) => ({ role: "reference_audio", mediaKind: "audio", durationMs: seconds === null ? null : seconds * 1000 });
const many = (role, n) => Array.from({ length: n }, () => img(role));
const full = (model, raw = {}, refs = []) => {
  const params = normalizeVideoParams(model, raw);
  return { params, ...checkVideoRefs(model, params, refs) };
};

describe("catálogo de video", () => {
  test("siete perfiles con adaptador y la versión de catálogo nueva", () => {
    assert.equal(catalogVersion, "2026-12-18.2");
    assert.deepEqual(videoModels.map((x) => x.id), ["seedance-2.5", "seedance-2.5-flash", "seedance-2.6", "veo3.1-fast", "veo3.1-quality", "muse-video-2-ext", "kling-v4"]);
    assert.deepEqual(videoModels.map((x) => x.remoteId), ["seedance-2.5", "seedance-2-5-flash", "seedance-2-6", "veo3.1-fast-official", "veo3.1-quality-official", "muse-video-2-ext", "kling-v4"]);
    assert.ok(videoModels.every((x) => x.kind === "video" && x.adapter === "apimart-video" && x.status === "enabled" && /^2026-12-/.test(x.verifiedAt)));
    assert.equal(m("veo3.1-lite").adapter, null); // Lite sigue sin adaptador
    assert.equal(m("seedance-2.5").status, "enabled");
  });

  test("Seedance 2.6: sin 480p, fotogramas no se combinan con videos/audios pero sí con imágenes de referencia", () => {
    assert.throws(() => normalizeVideoParams(m("seedance-2.6"), { resolution: "480p" }), { statusCode: 422 });
    assert.equal(normalizeVideoParams(m("seedance-2.6"), { resolution: "4k" }).resolution, "4k");
    const adaptive = { aspect: "adaptive" };
    assert.throws(() => full(m("seedance-2.6"), adaptive, [img("first_frame"), vid(10)]), { statusCode: 422, message: /no admite combinar fotogramas con videos o audios de referencia \(la ficha lo prohíbe\)/ });
    assert.throws(() => full(m("seedance-2.6"), adaptive, [img("first_frame"), aud(10)]), { statusCode: 422 });
    assert.doesNotThrow(() => full(m("seedance-2.6"), adaptive, [img("first_frame"), img("reference_image")]));
    assert.doesNotThrow(() => full(m("seedance-2.6"), {}, [vid(10), aud(10), img("reference_image")]));
    assert.doesNotThrow(() => full(m("seedance-2.5"), adaptive, [img("first_frame"), vid(10)])); // 2.5 sí lo admite
  });

  test("la vista pública incluye el bloque video y producible", () => {
    const kling = publicModels("video").find((x) => x.id === "kling-v4");
    assert.equal(kling.producible, true);
    assert.equal(kling.video.audio, "always");
    assert.equal(kling.payload, "kling");
    assert.equal(publicModels("video").find((x) => x.id === "veo3.1-lite").producible, false);
  });

  test("el recomendador de video explica exclusiones con las reglas del perfil", () => {
    const out = recommend({ kind: "video", goal: "text_to_video", needs: { durationSeconds: 20 } });
    assert.ok(out.ranked.length >= 3);
    assert.ok(out.excluded.some((x) => x.id === "veo3.1-fast" && /4, 6 u 8/.test(x.reasons.join(" "))));
    assert.ok(out.excluded.some((x) => x.id === "veo3.1-lite" && /adaptador/.test(x.reasons.join(" "))));
  });
});

describe("normalizeVideoParams", () => {
  test("cada modelo acepta un cuerpo mínimo sin referencias", () => {
    for (const model of videoModels) {
      const { params, warnings } = full(model);
      assert.equal(typeof params.duration, "number", model.id);
      assert.deepEqual(warnings, [], model.id);
    }
  });

  test("rechazos de parámetros, con el motivo", () => {
    assert.throws(() => normalizeVideoParams(m("veo3.1-fast"), { duration: 5 }), { statusCode: 422, message: /4, 6 u 8/ });
    assert.throws(() => normalizeVideoParams(m("kling-v4"), { duration: 2 }), { statusCode: 422 });
    assert.throws(() => normalizeVideoParams(m("seedance-2.5"), { duration: 31 }), { statusCode: 422 });
    assert.throws(() => normalizeVideoParams(m("kling-v4"), { audio: false }), { statusCode: 422, message: /siempre genera audio/ });
    assert.throws(() => normalizeVideoParams(m("seedance-2.5-flash"), { resolution: "1080p" }), { statusCode: 422 });
    assert.throws(() => normalizeVideoParams(m("seedance-2.5"), { aspect: "3:2" }), { statusCode: 422 });
  });

  test("todos los problemas llegan juntos", () => {
    assert.throws(() => normalizeVideoParams(m("veo3.1-fast"), { duration: 5, aspect: "1:1", resolution: "480p" }), (error) =>
      error.statusCode === 422 && /duración/i.test(error.message) && /aspect/i.test(error.message) && /resolution/i.test(error.message));
  });

  test("duración -1 (auto) solo en Seedance; audio por omisión según el modelo", () => {
    assert.equal(normalizeVideoParams(m("seedance-2.5"), { duration: -1 }).duration, -1);
    assert.throws(() => normalizeVideoParams(m("kling-v4"), { duration: -1 }), { statusCode: 422 });
    assert.equal(normalizeVideoParams(m("veo3.1-fast"), {}).audio, false);
    assert.equal(normalizeVideoParams(m("kling-v4"), {}).audio, true);
    assert.equal(normalizeVideoParams(m("veo3.1-fast"), { duration: "6", resolution: "4K" }).resolution, "4k");
  });
});

describe("checkVideoRefs", () => {
  test("máximos por casilla y totales", () => {
    assert.throws(() => full(m("veo3.1-fast"), {}, [img("reference_image")]), { statusCode: 422, message: /imágenes de referencia/i });
    assert.throws(() => full(m("seedance-2.5-flash"), {}, [...many("reference_image", 9), img("first_frame"), img("last_frame")]), { statusCode: 422, message: /10/ });
    assert.doesNotThrow(() => full(m("seedance-2.5-flash"), {}, many("reference_image", 10)));
    assert.throws(() => full(m("muse-video-2-ext"), {}, [...many("reference_image", 9), vid(5), aud(5)]), { statusCode: 422, message: /10/ });
    assert.throws(() => full(m("seedance-2.5"), {}, many("reference_image", 31)), { statusCode: 422 });
  });

  test("exclusiones de Kling y Muse; último fotograma exige el primero", () => {
    assert.throws(() => full(m("kling-v4"), {}, [img("first_frame"), img("reference_image")]), { statusCode: 422, message: /no admite combinar/i });
    assert.throws(() => full(m("muse-video-2-ext"), {}, [img("first_frame"), img("reference_image")]), { statusCode: 422 });
    assert.throws(() => full(m("veo3.1-fast"), {}, [img("last_frame")]), { statusCode: 422, message: /primer fotograma/i });
    assert.doesNotThrow(() => full(m("kling-v4"), {}, [img("first_frame"), img("last_frame")]));
  });

  test("Seedance con fotogramas exige adaptive y lo ofrece", () => {
    assert.throws(() => full(m("seedance-2.5"), { aspect: "16:9" }, [img("first_frame")]), { statusCode: 422, message: /adaptive/ });
    assert.doesNotThrow(() => full(m("seedance-2.5"), { aspect: "adaptive" }, [img("first_frame")]));
    assert.doesNotThrow(() => full(m("veo3.1-fast"), { aspect: "16:9" }, [img("first_frame")])); // Veo no tiene esa regla
  });

  test("tiempos de video y audio de referencia", () => {
    assert.throws(() => full(m("seedance-2.5"), {}, [vid(20), vid(15)]), { statusCode: 422, message: /30 s/ });
    assert.throws(() => full(m("seedance-2.5"), {}, [vid(1)]), { statusCode: 422, message: /2/ });
    assert.throws(() => full(m("kling-v4"), {}, [aud(3)]), { statusCode: 422, message: /5/ });
    assert.throws(() => full(m("kling-v4"), {}, [aud(10), aud(10), aud(10), aud(10)]), { statusCode: 422 });
  });

  test("duración ilegible: aviso y nunca rechazo", () => {
    const { warnings } = full(m("seedance-2.5"), {}, [vid(null), aud(null)]);
    assert.ok(warnings.some((w) => /duración no verificada/i.test(w)));
  });

  test("Seedance con fotograma + imagen + video + audio: aceptado con aviso", () => {
    const { warnings } = full(m("seedance-2.5"), { aspect: "adaptive" }, [img("first_frame"), img("reference_image"), vid(10), aud(10)]);
    assert.ok(warnings.some((w) => /fotogramas/i.test(w) && /referencia/i.test(w)));
  });

  test("roles y tipos incoherentes se rechazan", () => {
    assert.throws(() => full(m("seedance-2.5"), {}, [{ role: "reference_video", mediaKind: "image", durationMs: null }]), { statusCode: 422 });
    assert.throws(() => full(m("seedance-2.5"), {}, [{ role: "banana", mediaKind: "image", durationMs: null }]), { statusCode: 422 });
  });

  test("formatos no documentados: aviso", () => {
    assert.ok(full(m("kling-v4"), {}, [img("first_frame")]).warnings.some((w) => /formatos/i.test(w)));
    assert.ok(full(m("muse-video-2-ext"), {}, [vid(10)]).warnings.some((w) => /cobro/i.test(w)));
  });
});

describe("billableSeconds", () => {
  test("Seedance suma el video de entrada; Kling usa max(salida, entrada)", () => {
    const p = (model, raw) => normalizeVideoParams(m(model), raw);
    assert.deepEqual(billableSeconds(m("seedance-2.5"), p("seedance-2.5", { duration: 8 }), [vid(10)]), { outputSeconds: 8, inputSeconds: 10, reservedSeconds: 18 });
    assert.deepEqual(billableSeconds(m("kling-v4"), p("kling-v4", { duration: 8 }), [vid(10)]), { outputSeconds: 8, inputSeconds: 10, reservedSeconds: 18 });
    assert.deepEqual(billableSeconds(m("kling-v4"), p("kling-v4", { duration: 3 }), [vid(3.2)]), { outputSeconds: 3, inputSeconds: 4, reservedSeconds: 7 });
    assert.deepEqual(billableSeconds(m("veo3.1-fast"), p("veo3.1-fast", {}), []), { outputSeconds: 8, inputSeconds: 0, reservedSeconds: 8 });
  });

  test("duración -1 reserva 30 s; el video de entrada tiene tope de 30; duración desconocida cuenta 30", () => {
    const p = normalizeVideoParams(m("seedance-2.5"), { duration: -1 });
    assert.equal(billableSeconds(m("seedance-2.5"), p, []).reservedSeconds, 30);
    const eight = normalizeVideoParams(m("seedance-2.5"), { duration: 8 });
    assert.equal(billableSeconds(m("seedance-2.5"), eight, [vid(30), vid(30)]).inputSeconds, 30);
    assert.equal(billableSeconds(m("seedance-2.5"), eight, [vid(null)]).inputSeconds, 30);
  });
});

describe("explainVideoFit", () => {
  test("motivos de exclusión; vacío = cumple", () => {
    assert.deepEqual(explainVideoFit(m("seedance-2.5"), { durationSeconds: 8 }), []);
    assert.match(explainVideoFit(m("veo3.1-fast"), { durationSeconds: 20 }).join(" "), /4, 6 u 8/);
    assert.match(explainVideoFit(m("kling-v4"), { audio: "no" }).join(" "), /siempre genera audio/i);
    assert.match(explainVideoFit(m("seedance-2.5"), { aspect: "3:2" }).join(" "), /3:2/);
    const twelve = { counts: { reference_image: 12 } };
    assert.ok(explainVideoFit(m("seedance-2.5-flash"), twelve).length > 0);
    assert.ok(explainVideoFit(m("veo3.1-fast"), twelve).length > 0);
    assert.deepEqual(explainVideoFit(m("seedance-2.5"), twelve), []);
  });

  test("Kling con fotogramas avisa que la proporción elegida no se envía (la fija el primer fotograma); sin fotogramas no avisa", () => {
    const withFrame = full(m("kling-v4"), { aspect: "9:16" }, [img("first_frame")]);
    assert.ok(withFrame.warnings.some((text) => /proporción/.test(text) && /primer fotograma/.test(text)), withFrame.warnings.join(" | "));
    const without = full(m("kling-v4"), { aspect: "9:16" }, []);
    assert.ok(!without.warnings.some((text) => /proporción/.test(text)));
  });
});
