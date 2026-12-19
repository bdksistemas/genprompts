// Producción de video por escena. Script clásico que se carga DESPUÉS de images.js y ANTES de app.js: reutiliza
// los ayudantes de images.js (imgEl, imgApi, putChildren, money, shortDate, idempotencyKey, confirmDuplicate, refreshJobs)
// y los globales de app.js ($, studioState, currentBrand, currentScene, setStatus) solo cuando se ejecutan.
// Todo texto del servidor entra con textContent (nunca innerHTML).

const slotRoles = ["first_frame", "last_frame", "reference_image", "reference_video", "reference_audio"];
const slotText = {
  first_frame: { title: "Primer fotograma", kind: "image" },
  last_frame: { title: "Último fotograma", kind: "image" },
  reference_image: { title: "Imágenes de referencia", kind: "image" },
  reference_video: { title: "Videos de referencia", kind: "video" },
  reference_audio: { title: "Audios de referencia", kind: "audio" }
};
const slotAccept = { image: "image/png,image/jpeg,image/webp", video: "video/mp4,video/quicktime", audio: "audio/wav,audio/mpeg,audio/mp3" };
const frameRoles = ["first_frame", "last_frame"];
const defaultVideoModel = "seedance-2.5";

const prodState = {
  sceneId: "",
  ready: false,
  models: [],
  library: {},
  quote: null,
  quoteBusy: false,
  generating: false,
  takes: [],
  compare: [],
  countdown: null,
  loading: false,
  reload: false,
  pendingModel: null
};

const prodModel = (id) => prodState.models.find((model) => model.id === id);

function prodChoice(scene) {
  const saved = scene.settings?.production;
  const model = prodModel(saved?.modelId) || prodModel(defaultVideoModel) || prodState.models[0];
  return {
    modelId: model?.id || "",
    params: { ...(model?.video?.defaults || {}), ...(saved?.modelId === model?.id ? saved?.params : {}) },
    refs: Array.isArray(saved?.refs) ? saved.refs : []
  };
}

const findScene = (id) => studioState.data.projects.flatMap((project) => project.videos).flatMap((video) => video.scenes).find((scene) => scene.id === id);

async function saveProduction(scene, choice) {
  scene.settings = { ...(scene.settings || {}), production: choice };
  prodState.quote = null;
  if (currentScene()?.id === scene.id) {
    await saveActiveSceneSettings({ quiet: true });
    if (currentScene()?.id === scene.id) renderProdForm(scene);
  } else {
    await saveStudio(); // la escena ya no es la activa: se guarda su elección sin repintar el formulario de otra
  }
}

// Cambia las referencias de UNA escena sobre su estado ACTUAL (no sobre la foto vieja del render): así una subida lenta o dos clics
// seguidos no restauran un modelo anterior ni pisan la referencia anterior.
async function updateRefs(sceneId, change) {
  const scene = findScene(sceneId);
  if (!scene) return;
  const choice = prodChoice(scene);
  await saveProduction(scene, { ...choice, refs: change(choice.refs) });
}

// ---------- carga ----------

let modelsLoad = null;

// Los modelos se cargan una sola vez y todos los llamadores esperan la misma promesa (nadie ve `ready` con la lista vacía).
function ensureModels() {
  if (prodState.ready) return Promise.resolve(true);
  modelsLoad ??= imgApi("GET", "/api/models?kind=video")
    .then((data) => {
      prodState.models = data.models.filter((model) => model.producible);
      imagesState.modeNote = data.note;
      prodState.ready = true;
      return true;
    })
    .catch((error) => {
      setStatus(`No se pudo cargar Producción: ${error.message}`);
      return false;
    })
    .finally(() => { modelsLoad = null; });
  return modelsLoad;
}

async function ensureProduction() {
  const scene = currentScene();
  if (!scene) return null;
  await ensureImagesContext(); // trabajos, avisos y sondeo comparten el contexto de la marca con Imágenes y Actividad
  if (prodState.sceneId !== scene.id) {
    prodState.sceneId = scene.id;
    prodState.quote = null;
    prodState.takes = [];
    prodState.compare = [];
    prodState.library = {};
    putChildren($("prodDirector")); // las recomendaciones eran de otra escena
  }
  if (!(await ensureModels())) return null;
  return currentScene()?.id === scene.id ? scene : null;
}

function renderProductionView() {
  void ensureProduction().then(async (scene) => {
    const empty = !scene || !prodState.ready;
    $("prodEmpty").hidden = !empty;
    $("prodMain").hidden = empty;
    if (empty) {
      $("prodEmptyText").textContent = "Elige o crea una escena para producir su video.";
      return;
    }
    const banner = $("simBannerProduction");
    banner.hidden = !imagesState.modeNote;
    banner.textContent = imagesState.modeNote || "";
    // El prompt escrito en la pestaña Escena se guarda al entrar aquí: así las tomas y la cotización ven lo mismo que se ve.
    if ($("output").value !== (scene.prompt || "")) await saveActiveScene({ quiet: true });
    renderProdForm(scene);
    const pending = prodState.pendingModel;
    prodState.pendingModel = null;
    if (pending && pending.sceneId === scene.id && prodChoice(scene).modelId !== pending.modelId) applyModel(scene, pending.modelId);
    await loadTakes();
  });
}

function renderProdForm(scene) {
  const choice = prodChoice(scene);
  const model = prodModel(choice.modelId);
  renderModelForm(scene, choice, model);
  renderSlots(scene, choice, model);
  renderProdQuote();
}

// ---------- modelo y parámetros ----------

function hasFrames(choice) {
  return choice.refs.some((ref) => frameRoles.includes(ref.role));
}

function renderModelForm(scene, choice, model) {
  const video = model.video;
  $("prodSceneLine").textContent = `${scene.name || "Escena"} · ${scene.prompt?.trim() ? "el prompt es el de la pestaña Escena." : "la escena aún no tiene prompt: escríbelo en la pestaña Escena."}`;
  $("prodModel").replaceChildren(...prodState.models.map((item) => imgEl("option", { value: item.id, text: item.remoteIdVerified ? item.label : `${item.label} (ID remoto sin verificar)` })));
  $("prodModel").value = model.id;
  putChildren($("prodModelNotes"), video.notes.map((text) => imgEl("li", { text })));

  const durations = video.durations.allowed
    || Array.from({ length: video.durations.max - video.durations.min + 1 }, (_, index) => video.durations.min + index);
  const durationOptions = durations.map((value) => imgEl("option", { value: String(value), text: `${value} s` }));
  if (video.durations.auto !== undefined) durationOptions.push(imgEl("option", { value: String(video.durations.auto), text: "Automática (se reservan 30 s)" }));
  $("prodDuration").replaceChildren(...durationOptions);
  $("prodDuration").value = String(choice.params.duration);
  $("prodResolution").replaceChildren(...video.resolutions.map((value) => imgEl("option", { value, text: value })));
  $("prodResolution").value = choice.params.resolution;

  // Con fotogramas, Seedance exige la proporción «adaptive»: se fija y se explica (no se cambia en silencio).
  const forced = video.aspectWithFrames && hasFrames(choice) ? video.aspectWithFrames : null;
  $("prodAspect").replaceChildren(...video.aspects.map((value) => imgEl("option", { value, text: value === "adaptive" ? "Adaptativa" : value })));
  $("prodAspect").value = forced || choice.params.aspect;
  const fromFrame = video.aspectFromFrames && hasFrames(choice);
  $("prodAspect").disabled = Boolean(forced) || fromFrame;
  const always = video.audio === "always";
  $("prodAudio").value = always ? "true" : String(Boolean(choice.params.audio));
  $("prodAudio").disabled = always;
  $("prodParamNote").textContent = [
    forced ? `La proporción queda en «${forced === "adaptive" ? "adaptativa" : forced}» porque la escena usa fotogramas.` : "",
    fromFrame ? `Con fotogramas ${model.label} toma la proporción del primer fotograma: la que elijas aquí no se envía.` : "",
    always ? "Este modelo siempre genera audio; no se puede apagar." : ""
  ].filter(Boolean).join(" ");
}

function readParams(scene) {
  const choice = prodChoice(scene);
  return {
    ...choice,
    modelId: $("prodModel").value,
    params: {
      duration: Number($("prodDuration").value),
      resolution: $("prodResolution").value,
      aspect: $("prodAspect").value,
      audio: $("prodAudio").value === "true"
    }
  };
}

// ---------- referencias ----------

function exclusiveBlocked(model, choice, role) {
  const group = frameRoles.includes(role) ? "frames" : "references";
  const other = group === "frames" ? "references" : "frames";
  const used = (name) => choice.refs.some((ref) => (name === "frames" ? frameRoles : ["reference_image", "reference_video", "reference_audio"]).includes(ref.role));
  const conflict = model.video.exclusive.some((pair) => pair.includes(group) && pair.includes(other));
  return conflict && used(other) ? (other === "frames" ? "fotogramas" : "referencias") : "";
}

async function loadLibrary(kind) {
  const brand = currentBrand();
  if (!brand) return [];
  const project = studioState.activeProjectId ? `&projectId=${encodeURIComponent(studioState.activeProjectId)}` : "";
  const data = await imgApi("GET", `/api/assets?brandId=${encodeURIComponent(brand.id)}&mediaKind=${kind}${project}&limit=40`);
  prodState.library[kind] = data.assets;
  return data.assets;
}

function assetThumb(asset, kind) {
  const url = `/api/assets/${encodeURIComponent(asset.assetId || asset.id)}/content`;
  if (kind === "image") return imgEl("img", { src: url, alt: "", loading: "lazy" });
  if (kind === "video") return imgEl("video", { src: url, preload: "metadata", muted: true });
  return imgEl("audio", { src: url, controls: true, preload: "none" });
}

function renderSlots(scene, choice, model) {
  const slots = model.video.slots;
  const nodes = [];
  const unsupported = [];
  for (const role of slotRoles) {
    const max = slots[role];
    if (!max) {
      unsupported.push(slotText[role].title.toLowerCase());
      continue;
    }
    const kind = slotText[role].kind;
    const mine = choice.refs.filter((ref) => ref.role === role);
    const blockedBy = exclusiveBlocked(model, choice, role);
    const items = imgEl("ul", { class: "slot-items" }, mine.map((ref) => {
      const known = prodState.library[kind]?.find((asset) => asset.id === ref.assetId);
      return imgEl("li", {},
        assetThumb(ref, kind),
        imgEl("span", { text: known?.name || ref.name || "Archivo" }),
        imgEl("button", { type: "button", "aria-label": `Quitar de ${slotText[role].title.toLowerCase()}`, text: "Quitar", onclick: () => {
          void updateRefs(scene.id, (refs) => refs.filter((item) => !(item.assetId === ref.assetId && item.role === ref.role)));
        } })
      );
    }));
    const full = mine.length >= max;
    const addRef = (asset) => void updateRefs(scene.id, (refs) => [
      ...(frameRoles.includes(role) ? refs.filter((item) => item.role !== role) : refs),
      { assetId: asset.id, role, name: asset.name }
    ]);
    const select = imgEl("select", { "aria-label": `Elegir de la biblioteca: ${slotText[role].title.toLowerCase()}`, disabled: Boolean(blockedBy) || (full && !frameRoles.includes(role)) },
      imgEl("option", { value: "", text: "Elegir de la biblioteca…" }),
      (prodState.library[kind] || []).map((asset) => imgEl("option", { value: asset.id, text: asset.name }))
    );
    select.addEventListener("focus", () => { if (!prodState.library[kind]) void loadLibrary(kind).then(() => renderSlots(scene, choice, model)); });
    select.addEventListener("change", () => {
      const asset = prodState.library[kind]?.find((item) => item.id === select.value);
      if (asset) addRef(asset);
    });
    const file = imgEl("input", { type: "file", accept: slotAccept[kind], "aria-label": `Subir archivo: ${slotText[role].title.toLowerCase()}`, disabled: Boolean(blockedBy) || (full && !frameRoles.includes(role)) });
    file.addEventListener("change", async () => {
      const chosen = file.files?.[0];
      if (!chosen) return;
      file.disabled = true; // una subida a la vez por casilla
      try {
        setStatus(`Subiendo ${chosen.name}…`);
        const brand = currentBrand();
        const project = studioState.activeProjectId ? `&projectId=${encodeURIComponent(studioState.activeProjectId)}` : "";
        const response = await fetch(`/api/assets?brandId=${encodeURIComponent(brand.id)}${project}`, {
          method: "POST",
          headers: { "Content-Type": chosen.type || "application/octet-stream", "X-File-Name": encodeURIComponent(chosen.name) },
          body: chosen
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
        delete prodState.library[kind];
        setStatus(`Referencia lista: ${data.name}`);
        addRef(data);
      } catch (error) {
        setStatus(`No se pudo subir ${chosen.name}: ${error.message}`);
        file.value = "";
        file.disabled = false;
      }
    });
    nodes.push(imgEl("fieldset", { class: "slot-box" },
      imgEl("legend", {}, `${slotText[role].title} `, imgEl("small", { text: `${mine.length} de ${max}` })),
      items,
      blockedBy ? imgEl("p", { class: "hint", text: `No se combina con ${blockedBy} en este modelo.` }) : null,
      imgEl("div", { class: "slot-add" }, select, file)
    ));
  }
  putChildren($("prodSlots"), nodes,
    unsupported.length ? imgEl("p", { class: "hint", text: `Este modelo no admite: ${unsupported.join(", ")}.` }) : null);
}

// ---------- cotización y generación ----------

function renderProdQuote(message, isError = false) {
  clearInterval(prodState.countdown);
  const panel = $("prodQuotePanel");
  const quote = prodState.quote;
  const quoteBtn = $("prodQuoteBtn");
  if (!quote) {
    quoteBtn.classList.add("primary");
    putChildren(panel,
      imgEl("div", { class: "panel-heading" }, imgEl("h2", { text: "Cotización" })),
      imgEl("p", { class: isError ? "form-error" : "view-empty", role: isError ? "alert" : "status", text: message || "Revisa el modelo, los parámetros y las referencias, y pulsa Cotizar. Nada se genera ni se cobra hasta que pulses Generar." })
    );
    return;
  }
  quoteBtn.classList.remove("primary");
  const unknown = quote.costStatus === "unknown";
  const row = (label, value) => imgEl("div", { class: "quote-row" }, imgEl("dt", { text: label }), imgEl("dd", { text: value }));
  const left = imgEl("p", { class: "quote-expiry" });
  const generate = imgEl("button", { class: "primary", type: "button", id: "prodGenerateBtn", text: quote.total == null ? "Generar" : `Generar · ${money(quote.total, quote.currency)}`, onclick: () => void generateScene() });
  const ack = imgEl("input", { type: "checkbox", id: "prodAck" });
  ack.addEventListener("change", () => { quote.acknowledged = ack.checked; refresh(); });
  function refresh() {
    const seconds = quoteSecondsLeft(quote);
    left.textContent = seconds ? `Vigente ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "La cotización venció. Cotiza de nuevo.";
    generate.disabled = prodState.generating || !seconds || (unknown && (!ack.checked || quote.reserveAmount == null));
  }
  putChildren(panel,
    imgEl("div", { class: "result-header" },
      imgEl("div", { class: "panel-heading" }, imgEl("h2", { text: "Cotización" })),
      quote.simulated ? imgEl("span", { class: "badge badge-sim", text: "SIMULADO" }) : null
    ),
    imgEl("dl", { class: "quote-list" },
      row("Modelo", `${quote.remoteModelId} (catálogo ${quote.catalogVersion})`),
      row("Parámetros", `${quote.params.duration === -1 ? "duración automática" : `${quote.params.duration} s`} · ${quote.params.resolution} · ${quote.params.aspect} · ${quote.params.audio ? "con audio" : "sin audio"}`),
      quote.lines.map((line) => row(line.label, `${line.quantity} s × ${line.unit == null ? "?" : line.unit} = ${line.subtotal == null ? "desconocido" : `${line.subtotal} ${line.currency}`}`)),
      row("Total", money(quote.total, quote.currency)),
      quote.totalMxn ? row("Total en MXN", `$${quote.totalMxn}`) : null,
      row("Se reservará", quote.reserveAmount == null ? "Nada (falta una cota de costo)" : `${quote.reserveAmount} ${quote.currency}`)
    ),
    left,
    quote.warnings.length ? imgEl("ul", { class: "warn-list" }, quote.warnings.map((text) => imgEl("li", { text }))) : null,
    unknown && quote.reserveAmount == null ? imgEl("p", { class: "form-error", role: "alert", text: "Sin tarifa conocida: indica una cota de costo arriba y vuelve a cotizar." }) : null,
    unknown && quote.reserveAmount != null ? imgEl("label", { class: "check-line" }, ack, imgEl("span", { text: `Acepto generar sin conocer el costo exacto; se reservan ${quote.reserveAmount} ${quote.currency}.` })) : null,
    imgEl("details", { class: "will-send" },
      imgEl("summary", { text: "Qué se enviará exactamente" }),
      imgEl("pre", { text: quote.willSend.prompt }),
      imgEl("p", { text: quote.willSend.references.length ? `Referencias: ${quote.willSend.references.map((ref) => `${ref.name} (${slotText[ref.role]?.title.toLowerCase() || ref.role})`).join(", ")}` : "Sin referencias." })
    ),
    imgEl("div", { class: "form-actions" }, generate),
    message ? imgEl("p", { class: isError ? "form-error" : "view-empty", role: "alert", text: message }) : null
  );
  refresh();
  prodState.countdown = setInterval(refresh, 1000);
}

async function requestProdQuote(event) {
  event.preventDefault();
  const scene = currentScene();
  if (!scene || prodState.quoteBusy) return;
  prodState.quoteBusy = true;
  prodState.quote = null;
  renderProdQuote("Cotizando…");
  try {
    scene.settings = { ...(scene.settings || {}), production: readParams(scene) };
    if (!(await saveActiveScene({ quiet: true }))) throw new Error("No se pudo guardar la escena antes de cotizar.");
    const quote = await imgApi("POST", "/api/quotes", {
      sceneId: scene.id,
      sceneRevision: scene.revision,
      costCap: $("prodCostCap").value.trim() || undefined
    });
    if (currentScene()?.id !== scene.id) return; // llegó tarde: ya se mira otra escena, la cotización no se muestra ni se puede generar
    prodState.quote = quote;
    prodState.quote.sceneId = scene.id;
    prodState.quote.acknowledged = false;
    renderProdQuote();
  } catch (error) {
    if (currentScene()?.id === scene.id) renderProdQuote(error.message, true); // un error tardío no se pinta en otra escena
  } finally {
    prodState.quoteBusy = false;
  }
}

async function generateScene(duplicateConfirmed = false) {
  const quote = prodState.quote;
  if (!quote || prodState.generating) return;
  if (quote.sceneId !== currentScene()?.id) {
    prodState.quote = null;
    renderProdQuote("Esa cotización era de otra escena. Cotiza de nuevo.", true);
    return;
  }
  prodState.generating = true;
  $("prodGenerateBtn").disabled = true;
  try {
    const { job, replay } = await imgApi(
      "POST",
      "/api/jobs",
      { quoteId: quote.id, acknowledgeUnknownCost: quote.acknowledged === true, confirmDuplicate: duplicateConfirmed },
      { "Idempotency-Key": idempotencyKey(quote.id) }
    );
    prodState.quote = null;
    renderProdQuote(replay ? "Ese trabajo ya estaba en marcha." : "Trabajo en cola. Puedes cerrar la pestaña: la toma aparecerá aquí y el estado queda en Actividad.");
    setStatus(`Trabajo ${job.label.toLowerCase()}.`);
    await refreshJobs();
    await loadTakes();
    schedulePoll(true);
  } catch (error) {
    if (error.code === "duplicate_active" && await confirmDuplicate(error.message, quote)) {
      prodState.generating = false;
      return generateScene(true);
    }
    renderProdQuote(error.message, true);
    prodState.quote = quote;
    setStatus(error.message);
  } finally {
    prodState.generating = false;
  }
}

// ---------- tomas ----------

async function loadTakes() {
  const scene = currentScene();
  if (!scene || !prodState.ready) return;
  if (prodState.loading) {
    prodState.reload = true; // la carga en curso pudo salir antes del cambio: se repite al terminar
    return;
  }
  prodState.loading = true;
  try {
    const data = await imgApi("GET", `/api/scenes/${encodeURIComponent(scene.id)}/takes`);
    if (currentScene()?.id === scene.id) {
      prodState.takes = data.takes;
      prodState.compare = prodState.compare.filter((id) => data.takes.some((take) => take.id === id));
    }
  } catch (error) {
    prodState.takes = [];
    setStatus(`No se pudieron cargar las tomas: ${error.message}`);
  } finally {
    prodState.loading = false;
  }
  renderTakes();
  if (prodState.reload) {
    prodState.reload = false;
    await loadTakes();
  }
}

function takeCard(take, index) {
  const model = prodModel(take.modelId);
  const chosen = prodState.compare.includes(take.id);
  const player = imgEl("video", { src: `/api/assets/${encodeURIComponent(take.assetId)}/content`, controls: true, preload: "metadata", playsinline: true, "aria-label": `Toma ${index}` });
  const approve = imgEl("button", { type: "button", class: take.approvedAt ? "" : "primary", text: take.approvedAt ? "Quitar aprobación" : "Aprobar", onclick: async () => {
    try {
      await imgApi("POST", `/api/takes/${encodeURIComponent(take.id)}/approve`, { approved: !take.approvedAt });
      await loadTakes();
    } catch (error) { setStatus(error.message); }
  } });
  const compare = imgEl("label", { class: "check-line" },
    imgEl("input", { type: "checkbox", checked: chosen, onchange: (event) => {
      prodState.compare = event.target.checked ? [...prodState.compare, take.id].slice(-2) : prodState.compare.filter((id) => id !== take.id);
      renderTakes();
    } }),
    imgEl("span", { text: "Comparar" })
  );
  return imgEl("article", { class: `take-card${take.approvedAt ? " take-approved" : ""}` },
    player,
    imgEl("div", { class: "take-badges" },
      take.simulated ? imgEl("span", { class: "badge badge-sim", text: "SIMULADO" }) : null,
      take.approvedAt ? imgEl("span", { class: "badge badge-ok", text: "Aprobada" }) : null,
      take.stale ? imgEl("span", { class: "badge badge-stale", title: "El prompt, el modelo, los parámetros o las referencias cambiaron desde esta toma.", text: "Basada en otra versión" }) : null
    ),
    imgEl("p", { class: "take-meta", text: [
      `Toma ${index}`, model?.label || take.modelId, take.params?.resolution, take.durationMs ? `${(take.durationMs / 1000).toFixed(1)} s` : "", shortDate(take.createdAt)
    ].filter(Boolean).join(" · ") }),
    imgEl("div", { class: "take-actions" }, approve, compare, imgEl("a", { href: `/api/assets/${encodeURIComponent(take.assetId)}/download`, text: "Descargar" }))
  );
}

function renderTakes() {
  const total = prodState.takes.length;
  const numbered = prodState.takes.map((take, index) => ({ take, number: total - index }));
  const grid = $("prodTakes");
  if (!total) {
    putChildren(grid, imgEl("p", { class: "view-empty", text: "Aún no hay tomas. Cotiza y genera la primera: cada generación suma una toma y las anteriores se conservan." }));
  } else {
    putChildren(grid, numbered.map(({ take, number }) => takeCard(take, number)));
  }
  const compare = $("prodCompare");
  const picked = numbered.filter(({ take }) => prodState.compare.includes(take.id));
  compare.hidden = picked.length < 2;
  if (picked.length === 2) {
    putChildren(compare, picked.map(({ take, number }) => imgEl("figure", {},
      imgEl("video", { src: `/api/assets/${encodeURIComponent(take.assetId)}/content`, controls: true, preload: "metadata", playsinline: true, "aria-label": `Comparar toma ${number}` }),
      imgEl("figcaption", { text: `Toma ${number}${take.approvedAt ? " · aprobada" : ""}` })
    )));
  }
}

// ---------- Lía director ----------

// Cambiar de modelo reinicia parámetros al valor por omisión del nuevo y conserva solo las referencias que sigan cabiendo.
function applyModel(scene, modelId) {
  const model = prodModel(modelId);
  if (!model) return;
  const refs = scene.settings?.production?.refs || [];
  const fits = refs.filter((ref) => model.video.slots[ref.role] > 0);
  void saveProduction(scene, { modelId: model.id, params: { ...model.video.defaults }, refs: fits });
  setStatus([
    `${model.label} elegido; duración, resolución, proporción y audio volvieron a sus valores por omisión.`,
    fits.length < refs.length ? `Se quitaron ${refs.length - fits.length} referencia(s) que no admite.` : "",
    "Nada se cotizó ni se generó."
  ].filter(Boolean).join(" "));
}

// El servidor separa hechos de opinión por el prefijo «Opinión:»: lo anterior es dato de la ficha, lo posterior es opinión de Lía.
function splitOpinion(text) {
  const at = String(text).indexOf("Opinión:");
  return at < 0 ? { fact: String(text).trim(), opinion: "" } : { fact: text.slice(0, at).trim(), opinion: text.slice(at + 8).trim() };
}

function directorLine(label, text) {
  return text ? imgEl("p", { class: "director-line" }, imgEl("strong", { text: `${label}: ` }), text) : null;
}

function renderDirector(container, data, onUse) {
  const fromLia = (source) => source === "lia";
  putChildren(container,
    imgEl("p", { class: "director-source" },
      imgEl("span", { class: `badge ${fromLia(data.source) ? "badge-ok" : "badge-stale"}`, text: fromLia(data.source) ? "Fuente: Lía" : "Fuente: reglas" }),
      data.notice ? ` ${data.notice}` : ""
    ),
    data.summary ? imgEl("p", { class: "director-summary", text: data.summary }) : null,
    data.scenes.map((scene) => imgEl("section", { class: "director-scene" },
      imgEl("h3", { text: scene.name || "Escena" }),
      scene.picks.length ? imgEl("ol", { class: "director-picks" }, scene.picks.map((pick) => {
        const reason = splitOpinion(pick.reason);
        const tradeoff = splitOpinion(pick.tradeoff);
        return imgEl("li", {},
          imgEl("strong", { text: pick.label }),
          // Lo que escribe Lía (aunque no lleve «Opinión:») se rotula como suyo; los datos verificados salen de la ficha del catálogo.
          fromLia(scene.source) ? directorLine("Motivo (Lía)", reason.fact) : directorLine("Motivo", reason.fact),
          directorLine("Opinión de Lía", reason.opinion),
          directorLine("Concesión", tradeoff.fact ? `${tradeoff.fact}${tradeoff.opinion ? ` Opinión: ${tradeoff.opinion}` : ""}` : tradeoff.opinion),
          prodModel(pick.modelId)?.video.notes.length ? imgEl("details", { class: "will-send" },
            imgEl("summary", { text: "Datos de la ficha" }),
            imgEl("ul", { class: "warn-list" }, prodModel(pick.modelId).video.notes.map((note) => imgEl("li", { text: note })))
          ) : null,
          onUse ? imgEl("button", { type: "button", text: onUse.label, onclick: () => onUse.run(scene, pick) }) : null
        );
      })) : imgEl("p", { class: "view-empty", text: "Ningún modelo cumple lo que pide esta escena." }),
      scene.excluded.length ? imgEl("details", { class: "will-send" },
        imgEl("summary", { text: `No disponibles para esta escena (${scene.excluded.length})` }),
        imgEl("ul", { class: "warn-list" }, scene.excluded.map((item) => imgEl("li", { text: `${item.label}: ${item.reasons.join(" ")}` })))
      ) : null
    ))
  );
}

async function runRecommend(button, container, body, onUse) {
  if (button.disabled) return;
  button.disabled = true;
  putChildren(container, imgEl("p", { class: "view-empty", role: "status", text: "Consultando a Lía… esto no cuesta ni genera nada." }));
  try {
    await ensureModels(); // los datos de la ficha salen del catálogo, no de Lía
    await saveActiveScene({ quiet: true }); // el servidor lee la escena guardada
    renderDirector(container, await imgApi("POST", "/api/director/recommend", body), onUse);
  } catch (error) {
    putChildren(container, imgEl("p", { class: "form-error", role: "alert", text: `No se pudo recomendar: ${error.message}` }));
  } finally {
    button.disabled = false;
  }
}

async function recommendForScene() {
  const scene = currentScene();
  if (!scene) return;
  await runRecommend($("prodRecommendBtn"), $("prodDirector"), { sceneId: scene.id }, {
    label: "Usar este modelo",
    run: (_entry, pick) => {
      const now = currentScene();
      if (!now) return;
      if (_entry.sceneId !== now.id) setStatus("Esas recomendaciones eran de otra escena. Vuelve a recomendar.");
      else if (prodChoice(now).modelId === pick.modelId) setStatus(`${pick.label} ya está elegido.`);
      else applyModel(now, pick.modelId);
    }
  });
}

async function recommendForVideo() {
  const video = currentVideo();
  if (!video) return;
  await runRecommend($("videoRecommendBtn"), $("videoDirector"), { videoId: video.id }, {
    label: "Abrir en Producción con este modelo",
    run: (entry, pick) => {
      prodState.pendingModel = { sceneId: entry.sceneId, modelId: pick.modelId };
      void goTo({ projectId: studioState.activeProjectId, videoId: video.id, sceneId: entry.sceneId, view: "production" });
    }
  });
}

// ---------- imagen → primer fotograma ----------

async function useAsFirstFrame() {
  const target = imagesState.dialogVariant;
  const note = $("imageDialogNote");
  const fail = (text) => { note.textContent = text; };
  const scene = currentScene();
  if (!target) return;
  if (!scene) return fail("No hay una escena activa. Elige o crea una escena para usar esta imagen como primer fotograma.");
  if (!(await ensureProduction())) return fail("No se pudo cargar Producción.");
  const choice = prodChoice(scene);
  const model = prodModel(choice.modelId);
  if (!model.video.slots.first_frame) return fail(`${model.label} no admite primer fotograma. Elige otro modelo en Producción.`);
  const blocked = exclusiveBlocked(model, choice, "first_frame");
  if (blocked) return fail(`${model.label} no combina el primer fotograma con ${blocked}. Quita las ${blocked} en Producción.`);
  const { image, variant } = target;
  const refs = [...choice.refs.filter((ref) => ref.role !== "first_frame"), { assetId: variant.assetId, role: "first_frame", name: image.name }];
  scene.settings = { ...(scene.settings || {}), production: { ...choice, refs } };
  prodState.quote = null;
  if (!(await saveActiveSceneSettings({ quiet: true }))) return fail("No se pudo guardar la escena.");
  $("imageDialog").close();
  switchWorkspaceView("production");
  setStatus(variant.simulated
    ? "Primer fotograma puesto (imagen SIMULADA: sirve para probar el flujo, no es una generación real). Nada se cotizó ni se generó."
    : "Primer fotograma puesto. Nada se cotizó ni se generó.");
}

// ---------- eventos ----------

function bindProductionUi() {
  $("prodForm").addEventListener("submit", requestProdQuote);
  $("prodModel").addEventListener("change", () => {
    const scene = currentScene();
    if (scene) applyModel(scene, $("prodModel").value);
  });
  $("prodRecommendBtn").addEventListener("click", () => void recommendForScene());
  $("videoRecommendBtn").addEventListener("click", () => void recommendForVideo());
  $("imageDialogFirstFrame").addEventListener("click", () => void useAsFirstFrame());
  for (const id of ["prodDuration", "prodResolution", "prodAspect", "prodAudio"]) {
    $(id).addEventListener("change", () => {
      const scene = currentScene();
      if (scene) void saveProduction(scene, readParams(scene));
    });
  }
}
