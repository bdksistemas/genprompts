import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, createReadStream, createWriteStream, mkdirSync } from "node:fs";
import { open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { createHttpError } from "./http-error.mjs";
import { extensionFor, sniffMedia } from "./media-sniff.mjs";

const fullReadLimit = 32 * 1024 * 1024; // hasta aquí se lee el archivo entero para detectarlo (como siempre)
const maxMoovBytes = 64 * 1024 * 1024;

// Buffer para detectar el tipo. Un MP4/MOV grande no se carga entero: se recorren las cajas de primer nivel leyendo solo
// su cabecera y se conservan `ftyp` y `moov` (lo único que usa sniffMp4); `mdat` se omite. Todo lo demás se lee completo.
export async function readSniffBuffer(file, size, limit = fullReadLimit) {
  if (size <= limit) {
    return readFile(file);
  }
  const handle = await open(file, "r");
  try {
    const head = Buffer.alloc(16);
    await handle.read(head, 0, 16, 0);
    if (head.toString("latin1", 4, 8) !== "ftyp") {
      return readFile(file); // no es MP4/MOV: el tope de bytes ya acota el tamaño
    }
    const kept = [];
    for (let offset = 0; offset + 8 <= size; ) {
      const box = Buffer.alloc(16);
      await handle.read(box, 0, 16, offset);
      let boxSize = box.readUInt32BE(0);
      const type = box.toString("latin1", 4, 8);
      if (boxSize === 1) {
        boxSize = Number(box.readBigUInt64BE(8));
      } else if (boxSize === 0) {
        boxSize = size - offset;
      }
      if (boxSize < 8) {
        break;
      }
      const length = Math.min(boxSize, size - offset);
      if (type === "ftyp" || (type === "moov" && length <= maxMoovBytes)) {
        const data = Buffer.alloc(length);
        await handle.read(data, 0, length, offset);
        kept.push(data);
      }
      if (type === "moov") {
        break;
      }
      offset += boxSize;
    }
    return Buffer.concat(kept);
  } finally {
    await handle.close();
  }
}

// Almacén privado en disco local. Las rutas salen de assets.storage_key, nunca de una URL.
// ponytail: disco local; si se pasa a S3, solo cambia este módulo (storeStream / openFile).
export function createStorage(root) {
  const base = resolve(root);
  for (const dir of ["tmp", "originals", "uploads", "journal"]) {
    mkdirSync(join(base, dir), { recursive: true });
  }

  function absolute(storageKey) {
    const full = resolve(base, storageKey);
    if (!full.startsWith(`${base}${sep}`)) {
      throw createHttpError(400, "Ruta de archivo invalida.");
    }
    return full;
  }

  // Recibe un stream (descarga del proveedor o subida del operador). Valida por contenido antes de publicar.
  async function storeStream(stream, { area = "originals", maxBytes, signal, kinds = ["image"] } = {}) {
    const temp = join(base, "tmp", `${randomUUID()}.part`);
    const hash = createHash("sha256");
    let bytes = 0;
    const counter = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          callback(createHttpError(413, "El archivo excede el tamaño máximo."));
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      }
    });

    try {
      await pipeline(stream, counter, createWriteStream(temp, { flags: "wx" }), { signal });
      if (bytes === 0) {
        throw createHttpError(422, "El archivo está vacío.");
      }
      const info = sniffMedia(await readSniffBuffer(temp, bytes), kinds);
      const sha256 = hash.digest("hex");
      const storageKey = `${area}/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.${extensionFor[info.mime]}`;
      const target = absolute(storageKey);
      mkdirSync(dirname(target), { recursive: true });
      await rename(temp, target); // mismo contenido => mismo nombre; reemplazar es inocuo
      return { storageKey, sha256, bytes, ...info };
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  async function fileSize(storageKey) {
    return (await stat(absolute(storageKey))).size;
  }

  function openFile(storageKey, range) {
    return createReadStream(absolute(storageKey), range ? { start: range.start, end: range.end } : undefined);
  }

  // Bitácora de envíos: se escribe ANTES de tocar la base (que está en otro servidor).
  const journalFile = join(base, "journal", "provider-submits.ndjson");
  function journalAppend(entry) {
    appendFileSync(journalFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  }

  return { root: base, storeStream, fileSize, openFile, journalAppend, journalFile, absolute };
}

// Cabecera Range de un solo rango. Devuelve { kind: "full" | "partial" | "unsatisfiable", start, end }.
export function parseRange(header, size) {
  if (!header) {
    return { kind: "full" };
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim()); // multirrango o basura => respuesta completa
  if (!match || (match[1] === "" && match[2] === "")) {
    return { kind: "full" };
  }
  let start;
  let end;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix === 0) {
      return { kind: "unsatisfiable" };
    }
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || start > end) {
    return { kind: "unsatisfiable" };
  }
  return { kind: "partial", start, end };
}
