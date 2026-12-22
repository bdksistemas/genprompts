// Tarifas de video de APIMart (modo real), capturadas a mano de apimart.ai/es/model/<slug> el 2026-12-21, columna «Oro».
// Están en CRÉDITOS por segundo de salida (1 crédito = 0.10 USD). Claves: "720p", "720p+audio" (Veo con audio),
// "720p-input" (con video de referencia: se cobra (referencia + salida) × esta tarifa). Cambian sin aviso: re-capturar y volver a cargar.
export const videoRatesAsOf = "2026-12-21";
export const videoCreditsPerSecond = {
  "seedance-2.5": { "480p": 0.9608, "720p": 2.16, "1080p": 5.346, "4k": 8.6088, "480p-input": 0.576, "720p-input": 1.296, "1080p-input": 3.192, "4k-input": 5.2768 },
  "seedance-2.6": { "720p": 2.5272, "1080p": 6.2208, "4k": 10.1088, "720p-input": 1.512, "1080p-input": 3.7424, "4k-input": 6.2208 },
  "seedance-2.5-flash": { "480p": 0.6312, "720p": 1.4192, "480p-input": 0.384, "720p-input": 0.864 },
  "veo3.1-fast": { "720p": 0.64, "1080p": 0.8, "4k": 2, "720p+audio": 0.8, "1080p+audio": 0.96, "4k+audio": 2.4 },
  "veo3.1-quality": { "720p": 1.6, "1080p": 1.6, "4k": 3.2, "720p+audio": 3.2, "1080p+audio": 3.2, "4k+audio": 4.8 },
  "muse-video-2-ext": { "720p": 0.12 },
  "kling-v4": { "720p": 1.4, "1080p": 2.1, "720p-input": 0.84, "1080p-input": 1.26 }
};

// Créditos → USD por segundo (texto, sin flotantes en el resultado guardado).
export const usdPerSecond = (table, creditUsd = 0.1) =>
  Object.fromEntries(Object.entries(table).map(([key, credits]) => [key, (credits * creditUsd).toFixed(6)]));
