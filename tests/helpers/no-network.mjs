// Importar PRIMERO en cada prueba. Garantiza que ninguna prueba salga a un proveedor pagado ni a la base del servidor.
import "../../server/env.mjs";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

// .env se carga también en pruebas: quitar la clave real y forzar el modo simulado.
delete process.env.APIMART_API_KEY;
process.env.ENABLE_LIVE_GENERATION = "false";
process.env.NODE_ENV = "test";

const localHosts = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", ""]);

function hostOf(args) {
  const first = args[0];
  if (typeof first === "object" && first !== null) {
    if (first.path && !first.host && !first.hostname) {
      return ""; // socket de dominio local
    }
    return String(first.hostname || first.host || "");
  }
  if (typeof first === "string" && /^https?:/.test(first)) {
    return new URL(first).hostname;
  }
  return typeof args[1] === "string" ? args[1] : "";
}

function guard(label, original, getHost) {
  return function guarded(...args) {
    const host = getHost(args);
    if (!localHosts.has(host)) {
      throw new Error(`Prueba bloqueada: salida de red a "${host}" (${label}).`);
    }
    return original.apply(this, args);
  };
}

net.connect = guard("net.connect", net.connect, (args) =>
  typeof args[0] === "number" ? String(args[1] || "") : hostOf(args)
);
net.createConnection = net.connect;
tls.connect = guard("tls.connect", tls.connect, hostOf);
http.request = guard("http.request", http.request, hostOf);
https.request = guard("https.request", https.request, hostOf);
globalThis.fetch = async (input) => {
  const url = typeof input === "string" ? input : input.url;
  if (!localHosts.has(new URL(url).hostname)) {
    throw new Error(`Prueba bloqueada: fetch a ${new URL(url).hostname}.`);
  }
  throw new Error("fetch no está permitido en pruebas.");
};

// Que también los imports con nombre (import { request } from "node:https") vean las versiones protegidas.
syncBuiltinESMExports();
