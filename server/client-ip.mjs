import net from "node:net";

// TRUSTED_PROXY: "false" (sin proxy) o 1-5 saltos. Cualquier otra cosa (o ausente) = no definido.
export function parseTrustedProxy(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "false") {
    return { defined: true, hops: 0 };
  }
  if (/^[1-5]$/.test(text)) {
    return { defined: true, hops: Number(text) };
  }
  return { defined: false, hops: 0 };
}

// IP del cliente para los limitadores. Con `hops` > 0 se toma la entrada N desde la derecha de X-Forwarded-For
// (las de la izquierda las puede falsificar el cliente); si no es utilizable, cae a la IP del socket.
export function clientIp(request, hops) {
  const socketIp = request.socket?.remoteAddress || "unknown";
  if (!(hops > 0)) {
    return socketIp;
  }
  const header = request.headers?.["x-forwarded-for"];
  const entries = String(Array.isArray(header) ? header.join(",") : header ?? "").split(",").map((item) => item.trim());
  const entry = entries.length >= hops ? entries[entries.length - hops] : "";
  return net.isIP(entry) ? entry : socketIp;
}
