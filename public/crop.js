// Tamaño de entrega frente al archivo generado. Función pura (sin DOM): la usa la interfaz y se prueba en Node.
// Estrategia "cover": se escala hasta cubrir el tamaño de entrega y se recorta lo que sobra, sin deformar.
// El archivo original nunca se modifica: esto solo calcula y previsualiza el recorte.
function cropInfo(variant, preset, focal = { x: 0.5, y: 0.5 }) {
  const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
  const scale = Math.max(preset.width / variant.width, preset.height / variant.height);
  const width = preset.width / scale;
  const height = preset.height / scale;
  const x = clamp(focal.x * variant.width - width / 2, 0, variant.width - width);
  const y = clamp(focal.y * variant.height - height / 2, 0, variant.height - height);
  return {
    scale,
    enlarges: scale > 1.0001,
    region: { x, y, width, height },
    keptFraction: (width * height) / (variant.width * variant.height)
  };
}

// Guía opcional (p. ej. 1200×400 dentro de 1600×900) como porcentajes del marco, solo para superponer en pantalla.
function guidePercent(preset) {
  const guide = preset.guide;
  if (!guide) {
    return null;
  }
  return {
    left: (guide.x / preset.width) * 100,
    top: (guide.y / preset.height) * 100,
    width: (guide.width / preset.width) * 100,
    height: (guide.height / preset.height) * 100,
    label: guide.label
  };
}

globalThis.cropInfo = cropInfo;
globalThis.guidePercent = guidePercent;
