import { parseTrustedProxy } from "./client-ip.mjs";

// Guarda del modo real. Los mensajes nombran variables; JAMÁS imprimen sus valores.
const examplePassword = "change_this_password_before_production";
const costUnits = ["unverified", "usd", "credits"];

export function liveEnabled(env = process.env) {
  return env.ENABLE_LIVE_GENERATION === "true" && env.NODE_ENV !== "test" && !env.NODE_TEST_CONTEXT;
}

const list = (value, lower = true) =>
  String(value ?? "").split(",").map((item) => (lower ? item.trim().toLowerCase() : item.trim())).filter(Boolean);

export function liveConfig(env = process.env) {
  return {
    apiKey: env.APIMART_API_KEY || "",
    resultHosts: list(env.APIMART_RESULT_HOSTS),
    costUnit: env.APIMART_COST_UNIT || "unverified",
    creditUsd: env.APIMART_CREDIT_USD || null,
    unverifiedOk: list(env.APIMART_UNVERIFIED_OK, false)
  };
}

export function liveProblems(env) {
  const problems = [];
  if (!env.APIMART_API_KEY) {
    problems.push("Falta APIMART_API_KEY.");
  }
  const password = env.APP_PASSWORD || "";
  if (!password) {
    problems.push("Falta APP_PASSWORD (el modo real no arranca sin autenticación).");
  } else if (password === examplePassword || password.length < 12) {
    problems.push("APP_PASSWORD es el valor de ejemplo o tiene menos de 12 caracteres.");
  }
  if (!parseTrustedProxy(env.TRUSTED_PROXY).defined) {
    problems.push('TRUSTED_PROXY debe definirse explícitamente: "false" o el número de proxies (1-5).');
  }
  const unit = env.APIMART_COST_UNIT || "unverified";
  if (!costUnits.includes(unit)) {
    problems.push("APIMART_COST_UNIT debe ser unverified, usd o credits.");
  } else if (unit === "credits") {
    const factor = String(env.APIMART_CREDIT_USD ?? "");
    if (!/^\d+(\.\d+)?$/.test(factor) || Number(factor) <= 0) {
      problems.push("APIMART_COST_UNIT=credits exige APIMART_CREDIT_USD (USD por crédito, decimal mayor que 0).");
    }
  }
  for (const name of ["DB_HOST", "DB_USER", "DB_NAME"]) {
    if (!env[name]) {
      problems.push(`Falta ${name}.`);
    }
  }
  return problems;
}

export function assertLiveStartup(env = process.env) {
  if (!liveEnabled(env)) {
    return;
  }
  const problems = liveProblems(env);
  if (problems.length) {
    console.error("ENABLE_LIVE_GENERATION=true, pero la configuración del modo real está incompleta; no se inicia:");
    for (const problem of problems) {
      console.error(`- ${problem}`);
    }
    process.exit(1);
  }
}
