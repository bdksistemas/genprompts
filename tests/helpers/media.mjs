import { readFileSync } from "node:fs";
import { makeSimPng } from "../../server/providers/sim-png.mjs";

const fixtureUrl = new URL("../../server/providers/fixtures/sim-clip.mp4", import.meta.url);

export const fixtureMp4 = () => readFileSync(fixtureUrl);
export const makePng = (width = 64, height = 48) => makeSimPng({ width, height, seed: 7, label: "T" });

// WAV PCM 8 bits mono: byteRate = sampleRate.
export function makeWav(seconds, sampleRate = 8000) {
  const data = Buffer.alloc(Math.round(seconds * sampleRate), 128);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "latin1");
  header.write("fmt ", 12, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate, 28); // byteRate
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// ID3v2 mínimo + una cabecera de trama MPEG: basta para reconocerlo (la duración no se puede leer: VBR).
export function makeMp3Like() {
  const id3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  return Buffer.concat([id3, Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413)]);
}

export function box(type, ...payloads) {
  const body = Buffer.concat(payloads);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
}

// MP4 mínimo sintético: ftyp + moov(mvhd [+ mvex]). Sirve para el caso "fragmentado" y "duración 0".
export function makeSyntheticMp4({ brand = "isom", fragmented = false, durationUnits = 2000, timescale = 1000 } = {}) {
  const ftyp = box("ftyp", Buffer.from(brand.padEnd(4, " "), "latin1"), Buffer.alloc(4));
  const mvhdBody = Buffer.alloc(100);
  mvhdBody.writeUInt32BE(timescale, 12);
  mvhdBody.writeUInt32BE(durationUnits, 16);
  const children = [box("mvhd", mvhdBody)];
  if (fragmented) children.push(box("mvex", box("trex", Buffer.alloc(24))));
  return Buffer.concat([ftyp, box("moov", ...children)]);
}
