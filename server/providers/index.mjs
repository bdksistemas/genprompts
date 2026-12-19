import { liveConfig, liveEnabled, liveProblems } from "../live-guard.mjs";
import { createLiveProvider } from "./apimart-live.mjs";
import { createSimTransport } from "./sim-transport.mjs";

// El modo real se pide con ENABLE_LIVE_GENERATION=true y nunca corre en pruebas. Si se pide y falta algo,
// NO se cae al simulador en silencio: createProvider lanza (los mensajes nombran variables, jamás valores).
export function modeInfo(env = process.env) {
  const live = liveEnabled(env);
  return {
    mode: live ? "live" : "sim",
    liveRequested: live,
    note: live
      ? "Modo real: se genera y se COBRA contra APIMart."
      : "Modo simulado: no se genera ni se cobra nada real."
  };
}

// `live` permite inyectar baseUrl / allowLoopback / sleep (solo pruebas).
export function createProvider({ pool, storage, env = process.env, live = {} }) {
  if (!liveEnabled(env)) {
    return createSimTransport({ pool });
  }
  const problems = liveProblems(env);
  if (problems.length) {
    throw new Error(`Modo real incompleto: ${problems.join(" ")}`);
  }
  return createLiveProvider({ pool, storage, config: liveConfig(env), ...live });
}
