// Dinero con BigInt en micro-unidades (6 decimales). Nunca Number: 0.1 + 0.2 no debe ensuciar un cobro.
// "Costo desconocido" NO es 0: se representa con null y estas funciones no lo aceptan.

const SCALE = 6;
const ONE = 10n ** BigInt(SCALE);

function pow10(exp) {
  return 10n ** BigInt(exp);
}

// Cociente entero con redondeo half-up (valores no negativos).
function divRound(numerator, denominator) {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

// "0.10" | 3 | 1.5 -> BigInt en micro-unidades. Rechaza negativos, notación científica y basura.
export function parseMoney(value) {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d{1,12}(\.\d{1,12})?$/.test(text.trim())) {
    throw new TypeError(`Cantidad invalida: ${JSON.stringify(value)}`);
  }
  const [whole, fraction = ""] = text.trim().split(".");
  const kept = fraction.slice(0, SCALE).padEnd(SCALE, "0");
  let micros = BigInt(whole) * ONE + BigInt(kept);
  if (fraction.length > SCALE && fraction[SCALE] >= "5") {
    micros += 1n;
  }
  return micros;
}

// micro-unidades -> texto con `digits` decimales (half-up). Para mostrar y para columnas DECIMAL.
export function formatMoney(micros, digits = 2) {
  const drop = pow10(SCALE - digits);
  const rounded = digits >= SCALE ? micros : divRound(micros, drop) * drop;
  const text = rounded.toString().padStart(SCALE + 1, "0");
  const whole = text.slice(0, -SCALE);
  const fraction = text.slice(-SCALE).slice(0, digits);
  return digits > 0 ? `${whole}.${fraction}` : whole;
}

// Columna DECIMAL(18,6) <-> micro-unidades. mysql2 devuelve DECIMAL como cadena.
export const toDb = (micros) => formatMoney(micros, SCALE);
export const fromDb = (text) => parseMoney(String(text));

// a (micro-unidades) × b (micro-unidades, p. ej. segundos, cantidad o tipo de cambio) -> micro-unidades.
export function mul(a, b) {
  return divRound(a * b, ONE);
}

// a (micro-unidades) ÷ b (micro-unidades, > 0) -> micro-unidades.
export function div(a, b) {
  return divRound(a * ONE, b);
}

export const sum =(items) => items.reduce((total, item) => total + item, 0n);
