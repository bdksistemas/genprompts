import { createHttpError } from "./http-error.mjs";

// Tipo y dimensiones por CONTENIDO (no por extensión ni Content-Type). Solo PNG, JPEG y WebP estáticos.
export const maxSidePx = 8192;
export const maxPixels = 50_000_000;

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function reject(message) {
  return createHttpError(415, message);
}

function sniffPng(buffer) {
  // 8 firma + 25 IHDR + 12 IEND como mínimo
  if (buffer.length < 45 || buffer.toString("latin1", 12, 16) !== "IHDR") {
    throw reject("PNG dañado.");
  }
  if (buffer.toString("latin1", buffer.length - 8, buffer.length - 4) !== "IEND") {
    throw reject("PNG truncado.");
  }
  // APNG (animado): chunk acTL antes de IDAT.
  for (let offset = 8; offset + 8 <= buffer.length; ) {
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    if (type === "acTL") {
      throw reject("No se admiten imágenes animadas.");
    }
    if (type === "IDAT") {
      break;
    }
    offset += 12 + buffer.readUInt32BE(offset);
  }
  return { mime: "image/png", width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sniffJpeg(buffer) {
  if (buffer.length < 4 || buffer[buffer.length - 2] !== 0xff || buffer[buffer.length - 1] !== 0xd9) {
    throw reject("JPEG truncado.");
  }
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      throw reject("JPEG dañado.");
    }
    const marker = buffer[offset + 1];
    if (marker === 0xff) {
      offset += 1; // relleno
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      if (offset + 9 > buffer.length) {
        throw reject("JPEG dañado.");
      }
      return { mime: "image/jpeg", height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  throw reject("JPEG sin cabecera de imagen.");
}

function sniffWebp(buffer) {
  if (buffer.length < 30 || buffer.readUInt32LE(4) + 8 !== buffer.length) {
    throw reject("WebP truncado o dañado.");
  }
  const kind = buffer.toString("latin1", 12, 16);
  if (kind === "VP8 ") {
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) {
      throw reject("WebP dañado.");
    }
    return { mime: "image/webp", width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  if (kind === "VP8L") {
    if (buffer[20] !== 0x2f) {
      throw reject("WebP dañado.");
    }
    const bits = buffer.readUInt32LE(21);
    return { mime: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8X") {
    if (buffer[20] & 0x02) {
      throw reject("No se admiten imágenes animadas.");
    }
    return {
      mime: "image/webp",
      width: (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)) + 1,
      height: (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)) + 1
    };
  }
  throw reject("WebP no reconocido.");
}

export function sniffImage(buffer) {
  let info;
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(pngSignature)) {
    info = sniffPng(buffer);
  } else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    info = sniffJpeg(buffer);
  } else if (buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") {
    info = sniffWebp(buffer);
  } else {
    throw reject("Formato no admitido. Usa PNG, JPEG o WebP.");
  }

  const { width, height } = info;
  if (!width || !height) {
    throw reject("Dimensiones invalidas.");
  }
  if (width > maxSidePx || height > maxSidePx || width * height > maxPixels) {
    throw createHttpError(422, `La imagen excede el máximo (${maxSidePx}px por lado o ${maxPixels / 1e6} MP).`);
  }
  return info;
}

export const extensionFor = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
  "video/mp4": "mp4", "video/quicktime": "mov", "audio/wav": "wav", "audio/mpeg": "mp3"
};

// --- Video (MP4/MOV) y audio (WAV/MP3) por contenido, sin dependencias ---
const kindLabel = { image: "una imagen (PNG, JPEG o WebP)", video: "un video (MP4 o MOV)", audio: "un audio (WAV o MP3)" };

// Cajas ISO-BMFF dentro de [start, end). Tolera cajas truncadas: la última se recorta al final del buffer.
function* boxes(buffer, start, end) {
  let offset = start;
  while (offset + 8 <= end) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) return;
      size = Number(buffer.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header) return;
    yield { type, start: offset + header, end: Math.min(offset + size, end) };
    offset += size;
  }
}

// Marcas ftyp que NO son video (imágenes HEIF/AVIF, audio M4A/M4B, JPEG 2000, RAW).
const notVideoBrands = new Set(["heic", "heix", "heim", "heis", "hevm", "hevs", "mif1", "msf1", "avif", "avis", "M4A ", "M4B ", "M4P ", "jp2 ", "crx "]);

function sniffMp4(buffer) {
  const brand = buffer.toString("latin1", 8, 12);
  if (notVideoBrands.has(brand)) {
    throw createHttpError(422, "El archivo no es un video MP4/MOV (marca de contenedor de imagen o audio).");
  }
  if (![...boxes(buffer, 0, buffer.length)].some((box) => box.type === "moov" || box.type === "moof")) {
    throw createHttpError(422, "El archivo parece un MP4 pero no trae la información de video (moov). Puede estar dañado o truncado.");
  }
  const info = { mediaKind: "video", mime: brand === "qt  " ? "video/quicktime" : "video/mp4", width: null, height: null, durationMs: null };
  for (const top of boxes(buffer, 0, buffer.length)) {
    if (top.type !== "moov") continue;
    let fragmented = false;
    for (const child of boxes(buffer, top.start, top.end)) {
      if (child.type === "mvex") {
        fragmented = true;
      } else if (child.type === "mvhd") {
        const version = buffer[child.start];
        const need = version === 1 ? 32 : 20;
        if (child.end - child.start >= need) {
          const timescale = buffer.readUInt32BE(child.start + (version === 1 ? 20 : 12));
          const duration = version === 1 ? Number(buffer.readBigUInt64BE(child.start + 24)) : buffer.readUInt32BE(child.start + 16);
          if (timescale > 0 && duration > 0) {
            info.durationMs = Math.round((duration / timescale) * 1000);
          }
        }
      } else if (child.type === "trak" && !info.width) {
        for (const inner of boxes(buffer, child.start, child.end)) {
          if (inner.type !== "tkhd") continue;
          const at = inner.start + (buffer[inner.start] === 1 ? 88 : 76);
          if (at + 8 <= inner.end) {
            const width = buffer.readUInt32BE(at) >>> 16;
            const height = buffer.readUInt32BE(at + 4) >>> 16;
            if (width > 0 && height > 0) {
              info.width = width;
              info.height = height;
            }
          }
        }
      }
    }
    if (fragmented) info.durationMs = null; // mvhd de un MP4 fragmentado no refleja la duración real
  }
  return info;
}

function sniffWav(buffer) {
  let byteRate = 0;
  for (let offset = 12; offset + 8 <= buffer.length; ) {
    const id = buffer.toString("latin1", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "fmt " && offset + 20 <= buffer.length) {
      byteRate = buffer.readUInt32LE(offset + 16);
    } else if (id === "data") {
      const data = Math.min(size, buffer.length - offset - 8);
      return { mediaKind: "audio", mime: "audio/wav", width: null, height: null, durationMs: byteRate > 0 ? Math.round((data / byteRate) * 1000) : null };
    }
    offset += 8 + size + (size % 2);
  }
  throw createHttpError(422, "WAV dañado o sin datos de audio.");
}

// MP3 (capa III) de verdad: tras un ID3v2 opcional debe venir una cabecera de trama MPEG válida. Un texto UTF-16 (BOM FF FE) o
// un archivo que solo empieza con "ID3" no pasa.
function checkMp3(buffer) {
  let at = 0;
  if (buffer.toString("latin1", 0, 3) === "ID3") {
    if (buffer.length < 10 || [6, 7, 8, 9].some((i) => buffer[i] & 0x80)) throw createHttpError(422, "MP3 dañado (etiqueta ID3 inválida).");
    at = 10 + ((buffer[6] << 21) | (buffer[7] << 14) | (buffer[8] << 7) | buffer[9]);
  }
  const [b0, b1, b2] = [buffer[at], buffer[at + 1], buffer[at + 2]];
  const valid = at + 4 <= buffer.length && b0 === 0xff && (b1 & 0xe0) === 0xe0
    && ((b1 >> 3) & 3) !== 1 // versión reservada
    && ((b1 >> 1) & 3) === 1 // solo capa III
    && (b2 >> 4) !== 15 && ((b2 >> 2) & 3) !== 3; // bitrate y frecuencia no reservados
  if (!valid) throw createHttpError(422, "El archivo no es un MP3 válido (no se encontró una trama de audio MPEG capa III).");
}

function detectKind(buffer) {
  if (buffer.length >= 12 && buffer.toString("latin1", 4, 8) === "ftyp") return "video";
  if (buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WAVE") return "audio";
  if (buffer.length >= 4 && (buffer.toString("latin1", 0, 3) === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0))) return "audio";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(pngSignature)) return "image";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image";
  if (buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return "image";
  return null;
}

// Tipo por CONTENIDO. Lo que no esté entre `kinds` se rechaza (422); basura con kinds=["image"] conserva el 415 de la Etapa 1.
export function sniffMedia(buffer, kinds = ["image"]) {
  const detected = detectKind(buffer);
  if (!detected && kinds.length === 1 && kinds[0] === "image") {
    sniffImage(buffer); // lanza el 415 de siempre
  }
  if (!detected || !kinds.includes(detected)) {
    throw createHttpError(422, `Formato no admitido. Se esperaba ${kinds.map((kind) => kindLabel[kind]).join(" o ")}.`);
  }
  if (detected === "image") {
    return { mediaKind: "image", ...sniffImage(buffer), durationMs: null };
  }
  if (detected === "audio" && buffer.toString("latin1", 0, 4) !== "RIFF") checkMp3(buffer);
  const info = detected === "audio" && buffer.toString("latin1", 0, 4) === "RIFF"
    ? sniffWav(buffer)
    : detected === "audio"
      ? { mediaKind: "audio", mime: "audio/mpeg", width: null, height: null, durationMs: null } // ponytail: MP3 sin duración (VBR); aviso en la validación
      : sniffMp4(buffer);
  if ((info.width ?? 0) > maxSidePx || (info.height ?? 0) > maxSidePx) {
    throw createHttpError(422, `El video excede el máximo (${maxSidePx}px por lado).`);
  }
  return info;
}
