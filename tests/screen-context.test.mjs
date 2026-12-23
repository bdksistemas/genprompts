import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeScreen, screenBlock } from "../server/screen-context.mjs";

test("sin pantalla o con basura no hay bloque", () => {
  for (const value of [undefined, null, "x", 5, {}, { text: "", fields: "no" }]) {
    assert.equal(screenBlock(value), "");
  }
});

test("la pantalla se recorta y los campos se listan", () => {
  const screen = { name: "Actividad", text: "a".repeat(20000), fields: Array.from({ length: 200 }, (_, i) => ({ label: `L${i}`, value: "v".repeat(2000) })) };
  const clean = sanitizeScreen(screen);
  assert.equal(clean.text.length, 8000);
  assert.equal(clean.fields.length, 80);
  assert.equal(clean.fields[0].value.length, 600);
  const block = screenBlock({ name: "Actividad", text: "Cargo real: 12.7 créditos", fields: [{ label: "Duración", value: "5" }] });
  assert.match(block, /view "Actividad"/);
  assert.match(block, /Cargo real: 12\.7 créditos/);
  assert.match(block, /- Duración: 5/);
});
