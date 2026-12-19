import * as image from "./apimart-image.mjs";
import * as video from "./apimart-video.mjs";

// Selector de adaptador por tipo de modelo. Todos exponen { buildRequest, requestHash, parseSubmit, parseTask }.
export function adapterFor(model) {
  const adapter = model?.kind === "video" ? video : image;
  return { buildRequest: adapter.buildRequest, requestHash: adapter.requestHash, parseSubmit: adapter.parseSubmit, parseTask: adapter.parseTask };
}
