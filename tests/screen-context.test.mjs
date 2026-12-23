import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeScreen, sanitizeScreenImage, screenBlock, userContent } from "../server/screen-context.mjs";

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

const jpeg = (bytes = 40) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(bytes)]).toString("base64");
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(40)]).toString("base64");

test("imagen de pantalla: solo JPEG/PNG reales y con tope", () => {
  const ok = sanitizeScreenImage(`data:image/jpeg;base64,${jpeg()}`);
  assert.equal(ok.mediaType, "image/jpeg");
  assert.equal(ok.data, jpeg());
  assert.equal(sanitizeScreenImage(`data:image/png;base64,${png()}`).mediaType, "image/png");
  for (const bad of [
    undefined, null, 5, "",
    `data:image/gif;base64,${jpeg()}`, // tipo no permitido
    `data:image/svg+xml;base64,${jpeg()}`,
    `data:image/png;base64,${jpeg()}`, // el tipo declarado no coincide con los bytes
    `data:image/jpeg;base64,${Buffer.from("<html>no es imagen</html>").toString("base64")}`,
    `data:image/jpeg;base64,${jpeg()}!!`, // no es base64
    `data:image/jpeg;base64,${jpeg(600_000)}` // pasa el tope
  ]) {
    assert.equal(sanitizeScreenImage(bad), null);
  }
});

test("el contenido del mensaje lleva la imagen antes del texto, o solo texto", () => {
  assert.equal(userContent("hola", null), "hola");
  const image = sanitizeScreenImage(`data:image/jpeg;base64,${jpeg()}`);
  assert.deepEqual(userContent("hola", image), [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg() } },
    { type: "text", text: "hola" }
  ]);
});
