import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import "../public/crop.js";

const { cropInfo, guidePercent } = globalThis;

test("recorte cover sin deformar: 1024×1024 hacia 1080×1350 amplía y conserva el alto completo", () => {
  const info = cropInfo({ width: 1024, height: 1024 }, { width: 1080, height: 1350 });
  assert.ok(info.enlarges);
  assert.ok(Math.abs(info.scale - 1350 / 1024) < 1e-9);
  assert.ok(Math.abs(info.region.height - 1024) < 1e-6);
  assert.ok(Math.abs(info.region.width - 1080 / info.scale) < 1e-6);
  assert.ok(Math.abs(info.region.x - (512 - info.region.width / 2)) < 1e-6); // centrado
});

test("el punto focal desplaza el recorte pero nunca lo saca del original", () => {
  const left = cropInfo({ width: 2000, height: 1000 }, { width: 900, height: 1200 }, { x: 0, y: 0.5 });
  assert.equal(left.region.x, 0);
  const right = cropInfo({ width: 2000, height: 1000 }, { width: 900, height: 1200 }, { x: 1, y: 0.5 });
  assert.ok(Math.abs(right.region.x + right.region.width - 2000) < 1e-6);
});

test("no hay aviso de ampliación si el original es mayor que la entrega", () => {
  const info = cropInfo({ width: 3840, height: 2160 }, { width: 1600, height: 900 });
  assert.equal(info.enlarges, false);
  assert.ok(info.scale < 1);
});

test("la guía 1200×400 sobre el lienzo 1600×900 es (200,250)-(1400,650) y es solo superposición", () => {
  const guide = guidePercent({ width: 1600, height: 900, guide: { label: "Zona visible", x: 200, y: 250, width: 1200, height: 400 } });
  assert.equal(guide.left, 12.5);
  assert.ok(Math.abs(guide.top - (250 / 900) * 100) < 1e-9);
  assert.equal(guide.width, 75);
  assert.equal(guidePercent({ width: 10, height: 10, guide: null }), null);
});
