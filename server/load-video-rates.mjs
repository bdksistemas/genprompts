import "./env.mjs";
import { getPool } from "./db.mjs";
import { setManualRate } from "./costs.mjs";
import { usdPerSecond, videoCreditsPerSecond, videoRatesAsOf } from "./video-rates.mjs";

// Carga (o reemplaza) las tarifas de video del modo real. Uso: node server/load-video-rates.mjs
const pool = getPool();
try {
  for (const [modelId, table] of Object.entries(videoCreditsPerSecond)) {
    await setManualRate(pool, modelId, {
      mode: "live", perSecond: usdPerSecond(table), currency: "USD",
      sourceUrl: "https://apimart.ai/es/pricing",
      evidenceNote: `Precio Oro de la página de APIMart, capturado ${videoRatesAsOf} (créditos × 0.10 USD).`
    });
    console.log(`Tarifa cargada: ${modelId}`);
  }
} finally {
  await pool.end();
}
