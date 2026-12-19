import dns from "node:dns";
import net from "node:net";

// Anti-SSRF puro: decide si una URL de descarga y las direcciones a las que resuelve son aceptables.
// Sin red propia (la resolución DNS es inyectable) y sin estado.

function blocked(message) {
  const error = new Error(message);
  error.code = "SSRF_BLOCKED";
  return error;
}

// Rangos IPv4 no públicos: [base, bits].
const privateV4 = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]
];

const v4ToInt = (ip) => ip.split(".").reduce((acc, part) => acc * 256 + Number(part), 0);

function inRange(int, [base, bits]) {
  const size = 2 ** (32 - bits);
  const start = v4ToInt(base);
  return int >= start && int < start + size;
}

// Ocho grupos de 16 bits de una IPv6 válida (admite "::" y v4 incrustada al final).
function v6Groups(ip) {
  let text = ip.split("%")[0];
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const int = v4ToInt(tail[1]);
    text = text.slice(0, -tail[1].length) + ((int >>> 16) & 0xffff).toString(16) + ":" + (int & 0xffff).toString(16);
  }
  const [head, rest] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = rest === undefined ? [] : rest ? rest.split(":") : [];
  const fill = rest === undefined ? [] : Array(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].map((group) => parseInt(group, 16));
}

export function isPublicIp(ip) {
  if (typeof ip !== "string") {
    return false;
  }
  if (net.isIPv4(ip)) {
    const int = v4ToInt(ip);
    return !privateV4.some((range) => inRange(int, range));
  }
  if (!net.isIPv6(ip)) {
    return false;
  }
  const g = v6Groups(ip);
  if (g.every((group) => group === 0) || (g.slice(0, 7).every((group) => group === 0) && g[7] === 1)) {
    return false; // :: y ::1
  }
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00) {
    return false; // fc00::/7, fe80::/10, multicast
  }
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff) {
    return isPublicIp(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`); // ::ffff:a.b.c.d
  }
  if (g[0] === 0x64 && g[1] === 0xff9b) {
    return false; // NAT64: no se acepta (podría apuntar a una v4 privada)
  }
  return !(g[0] === 0x2001 && g[1] === 0x0db8);
}

const isLoopback = (ip) => net.isIPv4(ip) && ip.startsWith("127.");

function hostMatches(hostname, allowedHosts) {
  return allowedHosts.some((entry) => {
    const rule = String(entry).trim().toLowerCase();
    if (!rule) {
      return false;
    }
    return rule.startsWith(".") ? hostname.endsWith(rule) : hostname === rule;
  });
}

// Devuelve la URL ya normalizada o lanza SSRF_BLOCKED. allowLoopback solo existe para pruebas con un servidor local.
export function assertDownloadUrl(urlString, { allowedHosts = [], allowLoopback = false } = {}) {
  let url;
  try {
    url = new URL(String(urlString));
  } catch {
    throw blocked("URL de descarga no válida.");
  }
  if (url.username || url.password) {
    throw blocked("La URL de descarga no puede llevar usuario ni contraseña.");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const literalIp = net.isIP(hostname.replace(/^\[|\]$/g, ""));
  const loopbackOk = allowLoopback && isLoopback(hostname);

  if (loopbackOk) {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw blocked("Protocolo de descarga no permitido.");
    }
  } else {
    if (url.protocol !== "https:") {
      throw blocked("La descarga debe ser https.");
    }
    if (url.port && url.port !== "443") {
      throw blocked("Puerto de descarga no permitido.");
    }
    if (literalIp || hostname === "localhost") {
      throw blocked("No se descarga de una IP ni de localhost.");
    }
  }
  if (!hostMatches(hostname, allowedHosts)) {
    throw blocked("Host de descarga no permitido.");
  }
  return url;
}

// Para la opción `lookup` de https.request: resuelve y rechaza si ALGUNA dirección no es pública.
export function guardedLookup({ allowLoopback = false, resolve } = {}) {
  const resolver = resolve ?? ((host) => dns.promises.lookup(host, { all: true }));
  return (hostname, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    const wantsAll = typeof options === "object" && options?.all === true;
    resolver(hostname).then(
      (addresses) => {
        const bad = addresses.find(({ address }) => !isPublicIp(address) && !(allowLoopback && isLoopback(address)));
        if (!addresses.length || bad) {
          done(blocked("El host resuelve a una dirección no permitida."));
          return;
        }
        if (wantsAll) {
          done(null, addresses);
        } else {
          done(null, addresses[0].address, addresses[0].family);
        }
      },
      (error) => done(error)
    );
  };
}
