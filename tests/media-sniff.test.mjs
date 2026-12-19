import "./helpers/no-network.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { sniffImage, sniffMedia } from "../server/media-sniff.mjs";
import { makeSimPng } from "../server/providers/sim-png.mjs";
import { fixtureMp4, makeMp3Like, makePng, makeSyntheticMp4, makeWav } from "./helpers/media.mjs";

function jpeg(width, height) {
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]), sof, Buffer.from([0xff, 0xd9])]);
}

function webpLossless(width, height) {
  const body = Buffer.alloc(14);
  body[0] = 0x2f;
  body.writeUInt32LE((width - 1) | ((height - 1) << 14), 1);
  const chunk = Buffer.concat([Buffer.from("VP8L"), Buffer.from([14, 0, 0, 0]), body]);
  const riff = Buffer.concat([Buffer.from("WEBP"), chunk]);
  return Buffer.concat([Buffer.from("RIFF"), Buffer.from([riff.length, 0, 0, 0]), riff]);
}

describe("sniffImage", () => {
  test("PNG, JPEG y WebP válidos devuelven tipo y dimensiones", () => {
    const png = makeSimPng({ width: 64, height: 48, seed: 1, label: "T" });
    assert.deepEqual(sniffImage(png), { mime: "image/png", width: 64, height: 48 });
    assert.deepEqual(sniffImage(jpeg(1600, 900)), { mime: "image/jpeg", width: 1600, height: 900 });
    assert.deepEqual(sniffImage(webpLossless(512, 256)), { mime: "image/webp", width: 512, height: 256 });
  });

  test("rechaza truncados, SVG, GIF y texto aunque lleven extensión de imagen", () => {
    const png = makeSimPng({ width: 64, height: 48, seed: 1, label: "T" });
    assert.throws(() => sniffImage(png.subarray(0, png.length - 20)), { statusCode: 415 });
    assert.throws(() => sniffImage(jpeg(10, 10).subarray(0, 12)), { statusCode: 415 });
    assert.throws(() => sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), { statusCode: 415 });
    assert.throws(() => sniffImage(Buffer.from("GIF89a....")), { statusCode: 415 });
    assert.throws(() => sniffImage(Buffer.from("hola")), { statusCode: 415 });
  });

  test("rechaza dimensiones excesivas con 422", () => {
    assert.throws(() => sniffImage(jpeg(9000, 100)), { statusCode: 422 });
    assert.throws(() => sniffImage(jpeg(8000, 8000)), { statusCode: 422 });
  });
});

describe("sniffMedia (video y audio por contenido)", () => {
  test("el clip del simulador es MP4 de 320×180 y ≈2 s", () => {
    const info = sniffMedia(fixtureMp4(), ["video"]);
    assert.equal(info.mediaKind, "video");
    assert.equal(info.mime, "video/mp4");
    assert.equal(info.width, 320);
    assert.equal(info.height, 180);
    assert.ok(Math.abs(info.durationMs - 2000) <= 50, `durationMs ${info.durationMs}`);
  });

  test("ftyp 'qt  ' se reconoce como QuickTime", () => {
    const mov = Buffer.from(fixtureMp4());
    assert.equal(mov.toString("latin1", 4, 8), "ftyp");
    mov.write("qt  ", 8, "latin1");
    assert.equal(sniffMedia(mov, ["video"]).mime, "video/quicktime");
  });

  test("WAV de 3 s da su duración; MP3 se acepta sin duración", () => {
    assert.deepEqual(sniffMedia(makeWav(3), ["audio"]), { mediaKind: "audio", mime: "audio/wav", width: null, height: null, durationMs: 3000 });
    assert.deepEqual(sniffMedia(makeMp3Like(), ["audio"]), { mediaKind: "audio", mime: "audio/mpeg", width: null, height: null, durationMs: null });
  });

  test("MP4 truncado, fragmentado o de duración 0: durationMs null y sin excepción", () => {
    const clip = fixtureMp4();
    const moovAt = clip.indexOf("moov") - 4;
    assert.equal(sniffMedia(clip.subarray(0, moovAt + 30), ["video"]).durationMs, null);
    assert.equal(sniffMedia(makeSyntheticMp4({ fragmented: true }), ["video"]).durationMs, null);
    assert.equal(sniffMedia(makeSyntheticMp4({ durationUnits: 0 }), ["video"]).durationMs, null);
    assert.equal(sniffMedia(makeSyntheticMp4(), ["video"]).durationMs, 2000);
  });

  test("lo que no corresponde al tipo pedido se rechaza con 422", () => {
    assert.throws(() => sniffMedia(Buffer.from("hola mundo, esto es texto"), ["video"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(makePng(), ["video"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(fixtureMp4(), ["image"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(fixtureMp4(), ["audio"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(makeWav(1), ["video"]), { statusCode: 422 });
  });

  test("imagen por sniffMedia = sniffImage; basura con kinds por omisión sigue siendo 415", () => {
    assert.deepEqual(sniffMedia(makePng(), ["image"]), { mediaKind: "image", mime: "image/png", width: 64, height: 48, durationMs: null });
    assert.throws(() => sniffMedia(Buffer.from("hola")), { statusCode: 415 });
  });

  test("texto disfrazado: BOM UTF-16, ID3 sin trama MP3, ftyp sin moov y marcas que no son video se rechazan con 422", () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("hola, esto es texto", "utf16le")]);
    assert.throws(() => sniffMedia(utf16, ["audio"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(Buffer.from("ID3 hola mundo, esto es texto plano"), ["audio"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(Buffer.concat([Buffer.from("abcd"), Buffer.from("ftypisom"), Buffer.alloc(40, 0x41)]), ["video"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(16)]), ["video"]), { statusCode: 422 });
    assert.throws(() => sniffMedia(makeSyntheticMp4({ brand: "M4A " }), ["video"]), { statusCode: 422 });
    // lo legítimo sigue pasando
    assert.equal(sniffMedia(makeMp3Like(), ["audio"]).mime, "audio/mpeg");
    assert.equal(sniffMedia(fixtureMp4(), ["video"]).mime, "video/mp4");
  });
});
