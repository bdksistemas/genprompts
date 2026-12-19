import "./no-network.mjs";
import http from "node:http";

// Servidor APIMart FALSO en loopback (127.0.0.1, puerto libre). Solo para pruebas del transporte real.
// handler(req, res, call) → devuelve true si escribió la respuesta; si no, responde el camino feliz.
// `calls` guarda cada petición recibida: { method, url, headers, body (Buffer), text }.
export async function startFakeApimart(handler) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const call = { method: req.method, url: req.url, headers: req.headers, body, text: body.toString("utf8") };
    calls.push(call);
    if (handler && (await handler(req, res, call)) === true) {
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "task_fake_1" }] }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const sockets = new Set();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    calls,
    close: () =>
      new Promise((done) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => done());
      })
  };
}

export const sendJson = (res, status, value) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof value === "string" ? value : JSON.stringify(value));
  return true;
};
