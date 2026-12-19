import { createSimTransport } from "./sim-transport.mjs";

// El modo real se pide con ENABLE_LIVE_GENERATION=true + APIMART_API_KEY, y nunca en pruebas.
// Etapa 1: el transporte HTTPS real NO existe en el código, así que es imposible gastar saldo. Aunque se pida
// el modo real, se usa el simulador y se avisa. Se escribe con la validación con saldo autorizada por el usuario.
export function liveRequested(env = process.env) {
  return (
    env.ENABLE_LIVE_GENERATION === "true" &&
    Boolean(env.APIMART_API_KEY) &&
    env.NODE_ENV !== "test" &&
    !env.NODE_TEST_CONTEXT
  );
}

export function modeInfo(env = process.env) {
  const requested = liveRequested(env);
  return {
    mode: "sim",
    liveRequested: requested,
    note: requested
      ? "Se pidió el modo real, pero el transporte real todavía no está implementado: todo es simulado."
      : "Modo simulado: no se genera ni se cobra nada real."
  };
}

export function createProvider({ pool }) {
  return createSimTransport({ pool });
}
