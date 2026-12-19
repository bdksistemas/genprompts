import { deflateSync } from "node:zlib";

// PNG indexado REAL generado a mano (sin dependencias): franjas diagonales, la palabra "SIMULADO" y un
// chunk tEXt "BDK-SIMULADO". Una imagen simulada no puede confundirse con una generación real.

const crcTable = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c;
});

function crc32(buffer) {
  let c = -1;
  for (const byte of buffer) {
    c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

// Fuente 5x7: siete filas de cinco columnas por letra.
const font = {
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"]
};
const word = "SIMULADO";

export function makeSimPng({ width, height, seed = 0, label = "SIMULADO" }) {
  const hue = (seed * 47) % 360;
  const toRgb = (h, s, l) => {
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return [f(0), f(8), f(4)];
  };
  const palette = Buffer.from([
    ...toRgb(hue, 0.45, 0.55),
    ...toRgb(hue, 0.45, 0.45),
    255, 255, 255,
    24, 24, 24
  ]);

  const scale = Math.max(1, Math.floor(width / 60));
  const textWidth = (word.length * 6 - 1) * scale;
  const bandHeight = 11 * scale;
  const bandTop = Math.floor((height - bandHeight) / 2);
  const textLeft = Math.floor((width - textWidth) / 2);
  const stripe = Math.max(8, Math.floor(width / 24));
  const drawText = width >= 47 && height >= bandHeight;

  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width + 1);
    const inBand = drawText && y >= bandTop && y < bandTop + bandHeight;
    for (let x = 0; x < width; x += 1) {
      let index = Math.floor((x + y) / stripe) % 2;
      if (inBand) {
        index = 3;
        const tx = Math.floor((x - textLeft) / scale);
        const ty = Math.floor((y - bandTop) / scale) - 2;
        if (tx >= 0 && ty >= 0 && ty < 7 && tx < word.length * 6 - 1 && tx % 6 < 5) {
          if (font[word[Math.floor(tx / 6)]][ty][tx % 6] === "1") {
            index = 2;
          }
        }
      }
      raw[row + 1 + x] = index;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // profundidad
  ihdr[9] = 3; // indexado
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("PLTE", palette),
    chunk("tEXt", Buffer.from(`BDK-SIMULADO\0${label}`, "latin1")),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}
