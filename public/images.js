// Imágenes y Actividad. Script clásico que se carga ANTES de app.js: solo declara funciones y usa los globales
// de app.js ($, studioState, currentBrand, setStatus) cuando se ejecutan, nunca al cargar.
// Todo texto del servidor entra con textContent (nunca innerHTML).

const imageGoalKeys = ["general", "reference_edit", "exact_text", "product", "portrait", "background_only"];
const activeJobStatuses = ["queued", "submitting", "polling", "downloading", "unverified"];

const imagesState = {
  brandId: "",
  ready: false,
  models: [],
  goals: {},
  modeNote: "",
  presets: [],
  images: [],
  nextBefore: null,
  imageId: "",
  imageRevision: 0,
  refs: [],
  modelTouched: false,
  quote: null,
  quoteBusy: false,
  generating: false,
  jobs: [],
  workerAlive: true,
  openJob: "",
  pollTimer: null,
  dialogVariant: null,
  countdown: null
};

function imgEl(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child != null && child !== false) node.append(child);
  }
  return node;
}

async function imgApi(method, path, body, headers = {}) {
  const response = await fetch(path, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Error ${response.status}`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

// replaceChildren convierte null en el texto "null": se filtran los vacíos.
function putChildren(node, ...items) {
  node.replaceChildren(...items.flat().filter((item) => item != null && item !== false));
}

const money = (value, currency) => (value == null ? "Costo desconocido" : `${value} ${currency}`);
// Filas de costo de una cotización (compartidas con video.js): créditos como el panel de APIMart, y su conversión a USD y MXN.
// Sin tarifa no se inventa un precio: se dice que APIMart lo confirma y se muestra el último costo real parecido, si lo hay.
function costRows(row, quote) {
  const rows = [];
  if (quote.total != null) {
    rows.push(row("Créditos", `${quote.credits} créditos`), row("Total en USD", `${quote.total} ${quote.currency}`));
    if (quote.totalMxn) rows.push(row("Total en MXN", `$${quote.totalMxn}`));
  } else {
    rows.push(row("Costo", "APIMart lo confirma al generar; el cargo real se registra al terminar."));
    const last = quote.lastObserved;
    if (last) rows.push(row("Último costo parecido", `${last.credits} créditos ≈ ${last.usd} USD${last.mxn ? ` ≈ $${last.mxn} MXN` : ""}`));
  }
  return rows;
}
// Cargo real de un trabajo o de una imagen ({credits, usd, mxn}), como el panel de APIMart. Sin cargo registrado: null.
const chargeText = (charge) => (charge ? `${charge.credits} créditos ≈ ${charge.usd} USD${charge.mxn ? ` ≈ ${charge.mxn} MXN` : ""}` : null);
const shortDate = (iso) => (iso ? new Date(iso).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" }) : "");

// ---------- carga ----------

async function ensureImagesContext() {
  const brand = currentBrand();
  if (!brand) return false;
  if (imagesState.brandId !== brand.id) {
    imagesState.brandId = brand.id;
    imagesState.images = [];
    imagesState.jobs = [];
    imagesState.quote = null;
    imagesState.refs = [];
    resetImageDraft();
    imagesState.ready = false;
  }
  if (imagesState.ready) return true;
  imagesState.ready = true;
  try {
    const [models, presets] = await Promise.all([
      imgApi("GET", "/api/models?kind=image"),
      imgApi("GET", `/api/presets?brandId=${encodeURIComponent(brand.id)}`)
    ]);
    imagesState.models = models.models.filter((model) => model.producible);
    imagesState.goals = models.goals;
    imagesState.modeNote = models.note;
    imagesState.presets = presets.presets;
    fillImageForm();
    await Promise.all([loadGallery(true), refreshJobs()]);
    schedulePoll();
  } catch (error) {
    imagesState.ready = false;
    setStatus(`No se pudo cargar Imágenes: ${error.message}`);
  }
  return true;
}

function resetImageDraft() {
  imagesState.imageId = "";
  imagesState.imageRevision = 0;
  imagesState.modelTouched = false;
  imagesState.quote = null;
  imagesState.refs = [];
  if ($("imageForm")) {
    $("imageForm").reset();
    $("imgProject").disabled = false;
  }
}

function renderImagesView() {
  void ensureImagesContext().then((ok) => {
    if (!ok) return;
    renderSimBanner();
    renderRefs();
    renderQuotePanel();
    renderGallery();
  });
}

function renderActivityView() {
  void ensureImagesContext().then((ok) => {
    if (!ok) return;
    renderSimBanner();
    renderJobs();
  });
}

function renderSimBanner() {
  for (const id of ["simBanner", "simBannerActivity"]) {
    const banner = $(id);
    banner.hidden = !imagesState.modeNote;
    banner.textContent = imagesState.modeNote;
  }
}

// ---------- formulario ----------

function fillImageForm() {
  const projects = studioState.data.projects.filter((project) => project.brandId === imagesState.brandId);
  const projectSelect = $("imgProject");
  projectSelect.replaceChildren(imgEl("option", { value: "", text: "Sin proyecto (imagen de la marca)" }));
  for (const project of projects) projectSelect.append(imgEl("option", { value: project.id, text: project.name }));
  projectSelect.value = projects.some((p) => p.id === studioState.activeProjectId) ? studioState.activeProjectId : "";

  $("imgGoal").replaceChildren(...imageGoalKeys.map((key) => imgEl("option", { value: key, text: imagesState.goals[key] || key })));
  $("imgModel").replaceChildren(
    ...imagesState.models.map((model) =>
      imgEl("option", { value: model.id, text: model.remoteIdVerified ? model.label : `${model.label} (ID remoto sin verificar)` })
    )
  );
  $("imgPreset").replaceChildren(
    imgEl("option", { value: "", text: "Sin tamaño de entrega" }),
    ...imagesState.presets.map((preset) => imgEl("option", { value: preset.id, text: `${preset.name} · ${preset.width}×${preset.height}` }))
  );
  void updateRecommendation();
}

async function updateRecommendation() {
  const hint = $("imgRecommend");
  try {
    const result = await imgApi("POST", "/api/models/recommend", {
      kind: "image",
      goal: $("imgGoal").value || "general",
      needs: { references: imagesState.refs.length, n: Number($("imgCount").value) || 1 }
    });
    if (result.recommended && !imagesState.modelTouched) $("imgModel").value = result.recommended;
    const names = Object.fromEntries(imagesState.models.map((model) => [model.id, model.label]));
    hint.textContent = result.recommended
      ? `Recomendado: ${names[result.recommended] || result.recommended}. ${result.explanation}`
      : result.explanation;
  } catch (error) {
    hint.textContent = `No se pudo calcular la recomendación: ${error.message}`;
  }
}

function invalidateQuote() {
  if (imagesState.quote) {
    imagesState.quote = null;
    renderQuotePanel();
  }
}

function renderRefs() {
  const list = $("imgRefList");
  list.replaceChildren(
    ...imagesState.refs.map((ref, index) =>
      imgEl("li", {},
        imgEl("img", { src: `/api/assets/${encodeURIComponent(ref.assetId)}/content`, alt: "", loading: "lazy" }),
        imgEl("span", { text: ref.name }),
        imgEl("button", { type: "button", "aria-label": `Quitar ${ref.name}`, text: "Quitar", onclick: () => {
          imagesState.refs.splice(index, 1);
          invalidateQuote();
          renderRefs();
          void updateRecommendation();
        } })
      )
    )
  );
}

async function uploadReferences(files) {
  for (const file of files) {
    try {
      setStatus(`Subiendo ${file.name}…`);
      const response = await fetch(`/api/assets?brandId=${encodeURIComponent(imagesState.brandId)}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
        body: file
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
      imagesState.refs.push({ assetId: data.id, name: data.name });
      setStatus(`Referencia lista: ${data.name}`);
    } catch (error) {
      setStatus(`No se pudo subir ${file.name}: ${error.message}`);
    }
  }
  $("imgRefs").value = "";
  invalidateQuote();
  renderRefs();
  void updateRecommendation();
}

async function saveImageDraft() {
  const prompt = $("imgPrompt").value.trim();
  if (!prompt) throw new Error("Escribe el prompt antes de cotizar.");
  if (!imagesState.imageId) imagesState.imageId = `img-${crypto.randomUUID()}`;
  const body = {
    brandId: imagesState.brandId,
    projectId: $("imgProject").value || undefined,
    name: $("imgName").value.trim() || "Imagen sin nombre",
    prompt,
    params: { goal: $("imgGoal").value, presetId: $("imgPreset").value || null, quality: $("imgQuality").value, resolution: $("imgResolution").value, n: Number($("imgCount").value) },
    revision: imagesState.imageRevision || undefined
  };
  const saved = await imgApi("PUT", `/api/images/${encodeURIComponent(imagesState.imageId)}`, body);
  imagesState.imageRevision = saved.revision;
  $("imgProject").disabled = true; // el proyecto se fija al crear
}

async function requestQuote(event) {
  event.preventDefault();
  if (imagesState.quoteBusy) return;
  imagesState.quoteBusy = true;
  imagesState.quote = null;
  renderQuotePanel("Cotizando…");
  try {
    await saveImageDraft();
    imagesState.quote = await imgApi("POST", "/api/quotes", {
      imageId: imagesState.imageId,
      imageRevision: imagesState.imageRevision,
      modelId: $("imgModel").value,
      presetId: $("imgPreset").value || undefined,
      referenceAssetIds: imagesState.refs.map((ref) => ref.assetId),
      params: { quality: $("imgQuality").value, resolution: $("imgResolution").value, n: Number($("imgCount").value) }
    });
    renderQuotePanel();
  } catch (error) {
    renderQuotePanel(error.message, true);
  } finally {
    imagesState.quoteBusy = false;
  }
}

// ---------- cotización y generación ----------

function idempotencyKey(quoteId) {
  const storageKey = `bdk-idem:${quoteId}`;
  let key = sessionStorage.getItem(storageKey);
  if (!key) {
    key = `ui-${crypto.randomUUID()}`;
    sessionStorage.setItem(storageKey, key);
  }
  return key; // misma acción => misma clave, aunque se recargue la página
}

function quoteSecondsLeft(quote) {
  return Math.max(0, Math.floor((new Date(quote.expiresAt).getTime() - Date.now()) / 1000));
}

function renderQuotePanel(message, isError = false) {
  clearInterval(imagesState.countdown);
  const panel = $("quotePanel");
  const quote = imagesState.quote;
  if (!quote) {
    $("imgQuoteBtn").classList.add("primary");
    putChildren(panel, 
      imgEl("div", { class: "panel-heading" }, imgEl("h2", { text: "Cotización" })),
      imgEl("p", { class: isError ? "form-error" : "view-empty", role: isError ? "alert" : "status", text: message || "Revisa el prompt, el modelo y las referencias, y pulsa Cotizar. Nada se genera ni se cobra hasta que pulses Generar." })
    );
    return;
  }

  $("imgQuoteBtn").classList.remove("primary"); // con cotización vigente, la única primaria es Generar
  const row = (label, value) => imgEl("div", { class: "quote-row" }, imgEl("dt", { text: label }), imgEl("dd", { text: value }));
  const left = imgEl("p", { class: "quote-expiry", "aria-live": "off" });
  const generate = imgEl("button", { class: "primary", type: "button", id: "imgGenerateBtn", text: quote.credits == null ? "Generar" : `Generar · ${quote.credits} créditos`, onclick: () => void generateImage() });

  function refreshGenerate() {
    const seconds = quoteSecondsLeft(quote);
    left.textContent = seconds ? `Vigente ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "La cotización venció. Cotiza de nuevo.";
    generate.disabled = imagesState.generating || !seconds;
  }

  putChildren(panel, 
    imgEl("div", { class: "result-header" },
      imgEl("div", { class: "panel-heading" }, imgEl("h2", { text: "Cotización" })),
      quote.simulated ? imgEl("span", { class: "badge badge-sim", text: "SIMULADO" }) : null
    ),
    imgEl("dl", { class: "quote-list" },
      row("Modelo", `${quote.remoteModelId} (catálogo ${quote.catalogVersion})`),
      row("Imágenes", String(quote.params.n)),
      row("Proporción · resolución · calidad", `${quote.params.size} · ${quote.params.resolution} · ${quote.params.quality}`),
      row("Tamaño de entrega", quote.preset ? `${quote.preset.name} ${quote.preset.width}×${quote.preset.height}` : "Sin recorte"),
      row("Precio por imagen", quote.lines[0].unit == null ? "Desconocido" : `${quote.lines[0].unit} ${quote.currency}`),
      costRows(row, quote)
    ),
    left,
    quote.warnings.length ? imgEl("ul", { class: "warn-list" }, quote.warnings.map((text) => imgEl("li", { text }))) : null,
    imgEl("details", { class: "will-send" },
      imgEl("summary", { text: "Qué se enviará exactamente" }),
      imgEl("pre", { text: quote.willSend.prompt }),
      imgEl("p", { text: quote.willSend.references.length ? `Referencias: ${quote.willSend.references.map((ref) => ref.name).join(", ")}` : "Sin referencias." })
    ),
    imgEl("div", { class: "form-actions" }, generate),
    message ? imgEl("p", { class: isError ? "form-error" : "view-empty", role: "alert", text: message }) : null
  );
  refreshGenerate();
  imagesState.countdown = setInterval(refreshGenerate, 1000);
}

// Diálogo propio (no confirm() nativo): muestra el costo antes de duplicar el gasto.
function confirmDuplicate(message, quote) {
  const dialog = $("dupDialog");
  $("dupMessage").textContent = message;
  $("dupCost").textContent = quote.credits == null ? "Costo desconocido" : `Costo de otra generación: ${quote.credits} créditos (${money(quote.total, quote.currency)})`;
  $("dupConfirmBtn").textContent = quote.credits == null ? "Generar otro" : `Generar otro · ${quote.credits} créditos`;
  return new Promise((resolve) => {
    dialog.returnValue = "";
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
    dialog.showModal();
  });
}

async function generateImage(duplicateConfirmed = false) {
  const quote = imagesState.quote;
  if (!quote || imagesState.generating) return;
  imagesState.generating = true;
  $("imgGenerateBtn").disabled = true;
  try {
    const { job, replay } = await imgApi(
      "POST",
      "/api/jobs",
      { quoteId: quote.id, imageRevision: imagesState.imageRevision, confirmDuplicate: duplicateConfirmed },
      { "Idempotency-Key": idempotencyKey(quote.id) }
    );
    imagesState.quote = null;
    renderQuotePanel(replay ? "Ese trabajo ya estaba en marcha." : "Trabajo en cola. Puedes cerrar la pestaña: el resultado queda en la Galería y en Actividad.");
    setStatus(`Trabajo ${job.label.toLowerCase()}.`);
    await refreshJobs();
    await loadGallery(true);
    schedulePoll(true);
  } catch (error) {
    if (error.code === "duplicate_active" && await confirmDuplicate(error.message, quote)) {
      imagesState.generating = false;
      return generateImage(true);
    }
    renderQuotePanel(error.message, true);
    imagesState.quote = quote;
    setStatus(error.message);
  } finally {
    imagesState.generating = false;
  }
}

// ---------- galería ----------

async function loadGallery(reset) {
  const before = reset ? "" : imagesState.nextBefore;
  const data = await imgApi("GET", `/api/images?brandId=${encodeURIComponent(imagesState.brandId)}${before ? `&before=${before}` : ""}`);
  imagesState.images = reset ? data.images : [...imagesState.images, ...data.images];
  imagesState.nextBefore = data.nextBefore;
  renderGallery();
}

function jobsForImage(imageId) {
  return imagesState.jobs.filter((job) => job.imageId === imageId && activeJobStatuses.includes(job.status));
}

function renderGallery() {
  const gallery = $("gallery");
  $("galleryMore").hidden = !imagesState.nextBefore;
  if (!imagesState.images.length) {
    gallery.replaceChildren(imgEl("p", { class: "view-empty", text: "Aún no hay imágenes. Escribe un prompt, cotiza y genera la primera." }));
    return;
  }
  const projectName = (id) => studioState.data.projects.find((project) => project.id === id)?.name;
  gallery.replaceChildren(
    ...imagesState.images.map((image) =>
      imgEl("article", { class: "image-card" },
        imgEl("header", {},
          imgEl("h3", { text: image.name }),
          imgEl("small", { text: [projectName(image.projectId), shortDate(image.updatedAt)].filter(Boolean).join(" · ") })
        ),
        imgEl("p", { class: "image-prompt", text: image.prompt }),
        imgEl("div", { class: "variants" },
          image.variants.map((variant) => variantFigure(image, variant)),
          jobsForImage(image.id).map((job) => imgEl("div", { class: "variant-pending", text: job.label + "…" }))
        ),
        imgEl("footer", {}, imgEl("button", { type: "button", text: "Usar este prompt", onclick: () => loadImageIntoForm(image) }))
      )
    )
  );
}

function variantFigure(image, variant) {
  const favorite = imgEl("button", { type: "button", class: "icon-toggle", "aria-pressed": String(variant.favorite), "aria-label": variant.favorite ? "Quitar de favoritos" : "Marcar favorita", text: "", onclick: async () => {
    try {
      await imgApi("PUT", `/api/variants/${encodeURIComponent(variant.id)}`, { favorite: !variant.favorite, revision: variant.revision });
      await loadGallery(true);
    } catch (error) { setStatus(error.message); }
  } });
  return imgEl("figure", { class: "variant" },
    imgEl("button", { type: "button", class: "variant-thumb", "aria-label": `Ampliar variante de ${image.name}`, onclick: () => openImageDialog(image, variant) },
      imgEl("img", { src: `/api/assets/${encodeURIComponent(variant.assetId)}/content`, alt: `${image.name}${variant.simulated ? " (simulada)" : ""}`, loading: "lazy", width: variant.width, height: variant.height })
    ),
    variant.simulated ? imgEl("span", { class: "badge badge-sim", text: "SIMULADO" }) : null,
    variant.approvedAt ? imgEl("span", { class: "badge badge-ok", text: "Aprobada" }) : null,
    imgEl("figcaption", {}, favorite, imgEl("span", { text: `${variant.width}×${variant.height}` }),
      variant.cost && !variant.simulated ? imgEl("small", { class: "variant-cost", text: chargeText(variant.cost) }) : null,
      imgEl("a", { href: `/api/assets/${encodeURIComponent(variant.assetId)}/download`, text: "Descargar" })
    )
  );
}

function loadImageIntoForm(image) {
  resetImageDraft();
  imagesState.imageId = image.id;
  imagesState.imageRevision = image.revision;
  $("imgName").value = image.name;
  $("imgPrompt").value = image.prompt;
  const params = image.params || {};
  if (params.goal) $("imgGoal").value = params.goal;
  if (params.presetId) $("imgPreset").value = params.presetId;
  if (params.quality) $("imgQuality").value = params.quality;
  if (params.resolution) $("imgResolution").value = params.resolution;
  if (params.n) $("imgCount").value = String(params.n);
  $("imgProject").value = image.projectId || "";
  $("imgProject").disabled = true;
  renderRefs();
  renderQuotePanel();
  void updateRecommendation();
  $("imageForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- ampliación y recorte ----------

function openImageDialog(image, variant) {
  const dialog = $("imageDialog");
  const stage = $("imageDialogStage");
  const presetSelect = $("cropPreset");
  const focal = { x: variant.cropSpec?.focal?.x ?? 0.5, y: variant.cropSpec?.focal?.y ?? 0.5 };
  presetSelect.replaceChildren(imgEl("option", { value: "", text: "Original sin recorte" }), ...imagesState.presets.map((preset) => imgEl("option", { value: preset.id, text: `${preset.name} · ${preset.width}×${preset.height}` })));
  presetSelect.value = variant.cropSpec?.presetId || "";
  $("cropFocalX").value = String(Math.round(focal.x * 100));
  $("cropFocalY").value = String(Math.round(focal.y * 100));
  $("imageDialogTitle").textContent = image.name;
  $("imageDialogMeta").textContent = `${variant.width}×${variant.height} · ${(variant.bytes / 1024).toFixed(0)} KB${variant.simulated ? " · SIMULADA: no es una generación real" : ""}`;
  $("imageDialogDownload").href = `/api/assets/${encodeURIComponent(variant.assetId)}/download`;
  imagesState.dialogVariant = { image, variant };
  $("imageDialogNote").textContent = variant.simulated ? "Esta variante es SIMULADA: como primer fotograma solo sirve para probar el flujo." : "";

  const approve = $("imageDialogApprove");
  approve.disabled = variant.simulated;
  approve.title = variant.simulated ? "Una variante simulada no se puede aprobar." : "";
  approve.textContent = variant.approvedAt ? "Quitar aprobación" : "Aprobar";
  approve.onclick = async () => {
    try {
      await imgApi("PUT", `/api/variants/${encodeURIComponent(variant.id)}`, { approved: !variant.approvedAt, revision: variant.revision });
      dialog.close();
      await loadGallery(true);
    } catch (error) { setStatus(error.message); }
  };

  function drawCrop() {
    const preset = imagesState.presets.find((item) => item.id === presetSelect.value);
    const url = `/api/assets/${encodeURIComponent(variant.assetId)}/content`;
    const note = $("cropNote");
    if (!preset) {
      stage.style.aspectRatio = `${variant.width} / ${variant.height}`;
      stage.replaceChildren(imgEl("img", { src: url, alt: image.name }));
      note.textContent = "Se descarga el original completo.";
      return;
    }
    const info = cropInfo(variant, preset, { x: Number($("cropFocalX").value) / 100, y: Number($("cropFocalY").value) / 100 });
    stage.style.aspectRatio = `${preset.width} / ${preset.height}`;
    const img = imgEl("img", { src: url, alt: image.name });
    img.style.objectFit = "cover";
    img.style.objectPosition = `${Number($("cropFocalX").value)}% ${Number($("cropFocalY").value)}%`;
    const guide = guidePercent(preset);
    let guideBox = null;
    if (guide) {
      // CSSOM (no el atributo style): la CSP del sitio no permite estilos en línea.
      guideBox = imgEl("div", { class: "crop-guide", title: guide.label }, imgEl("span", { text: `${guide.label} (solo guía, no se imprime)` }));
      Object.assign(guideBox.style, { left: `${guide.left}%`, top: `${guide.top}%`, width: `${guide.width}%`, height: `${guide.height}%` });
    }
    putChildren(stage, img, guideBox);
    note.textContent = `Vista previa de ${preset.width}×${preset.height}: se conserva el ${(info.keptFraction * 100).toFixed(0)} % del original.` +
      (info.enlarges ? ` ⚠ Se ampliaría ×${info.scale.toFixed(2)} (el archivo mide ${variant.width}×${variant.height}); puede verse suave.` : "") +
      " El archivo recortado de tamaño exacto llega en una etapa posterior; el original no se modifica.";
  }

  for (const control of [presetSelect, $("cropFocalX"), $("cropFocalY")]) control.oninput = drawCrop;
  $("cropSave").onclick = async () => {
    const preset = imagesState.presets.find((item) => item.id === presetSelect.value);
    const cropSpec = preset ? { presetId: preset.id, width: preset.width, height: preset.height, fit: "cover", focal: { x: Number($("cropFocalX").value) / 100, y: Number($("cropFocalY").value) / 100 } } : null;
    try {
      await imgApi("PUT", `/api/variants/${encodeURIComponent(variant.id)}`, { cropSpec, revision: variant.revision });
      setStatus("Encuadre guardado.");
      dialog.close();
      await loadGallery(true);
    } catch (error) { setStatus(error.message); }
  };
  drawCrop();
  dialog.showModal();
}

// ---------- actividad ----------

async function refreshJobs() {
  if (!imagesState.brandId) return;
  const [jobs, health] = await Promise.all([
    imgApi("GET", `/api/jobs?brandId=${encodeURIComponent(imagesState.brandId)}&limit=30`),
    imgApi("GET", "/api/worker/health")
  ]);
  const before = new Map(imagesState.jobs.map((job) => [job.id, job.status]));
  imagesState.jobs = jobs.jobs;
  imagesState.workerAlive = health.alive;
  imagesState.modeNote = health.note;
  renderSimBanner();
  renderJobs();
  const finished = jobs.jobs.some((job) => before.has(job.id) && activeJobStatuses.includes(before.get(job.id)) && !activeJobStatuses.includes(job.status));
  const unknownImage = jobs.jobs.some((job) => job.kind !== "video" && !imagesState.images.some((image) => image.id === job.imageId));
  if (finished || unknownImage) await loadGallery(true);
  else renderGallery();
  if (finished && typeof loadTakes === "function") await loadTakes();
}

function schedulePoll(fast = false) {
  clearTimeout(imagesState.pollTimer);
  const view = studioState.activeView;
  if (!imagesState.brandId || !["images", "activity", "production"].includes(view) || document.hidden) return;
  const anyActive = imagesState.jobs.some((job) => activeJobStatuses.includes(job.status));
  imagesState.pollTimer = setTimeout(async () => {
    try { await refreshJobs(); } catch { /* se reintenta en el siguiente ciclo */ }
    schedulePoll();
  }, fast ? 1500 : anyActive ? 3000 : 15000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) schedulePoll(true); });

const jobHelp = {
  queued: "Esperando turno. Aún no se ha enviado nada al proveedor.",
  submitting: "Enviando al proveedor…",
  unverified: "No sabemos si el proveedor recibió la solicitud. NO se reenvía sola: revisa el panel del proveedor.",
  polling: "El proveedor está generando. Puedes cerrar la pestaña.",
  downloading: "Guardando los archivos en el estudio…",
  partial: "Faltan archivos. Puedes recuperarlos sin volver a generar ni pagar.",
  available: "Listo. Las imágenes están en la Galería.",
  failed: "No se generó.",
  cancelled: "Cancelado antes del envío."
};
const videoJobHelp = {
  polling: "El proveedor está generando el video. Puedes cerrar la pestaña.",
  available: "Listo. La toma está en Producción, en la escena.",
  partial: "Falta el archivo de video. Puedes recuperarlo sin volver a generar ni pagar."
};
const failureText = {
  send_window_expired: "Pasó demasiado tiempo en cola y no se envió.",
  mode_mismatch: "Cambió el modo de generación; no se envió.",
  not_sent: "No se pudo conectar con el proveedor; no se envió nada.",
  payment_required: "El proveedor rechazó por saldo insuficiente.",
  rate_limit_error: "El proveedor pidió esperar (límite de solicitudes). Genera de nuevo en unos minutos.",
  authentication_error: "La clave del proveedor no es válida.",
  remote_failed: "El proveedor reportó un fallo.",
  remote_incomplete: "El proveedor devolvió menos archivos de los pedidos.",
  result_expired: "Los enlaces de descarga vencieron antes de guardarse.",
  closed_not_sent: "Cerrado: se comprobó que no se envió.",
  closed_sent_unrecoverable: "Cerrado: se envió pero no se pudo recuperar."
};

function renderJobs() {
  const list = $("jobList");
  if (!list) return;
  $("workerWarning").hidden = imagesState.workerAlive;
  if (!imagesState.jobs.length) {
    list.replaceChildren(imgEl("p", { class: "view-empty", text: "Todavía no hay trabajos." }));
    return;
  }
  const names = Object.fromEntries(imagesState.images.map((image) => [image.id, image.name]));
  const sceneName = (id) => studioState.data.projects.flatMap((project) => project.videos.flatMap((video) => video.scenes)).find((scene) => scene.id === id)?.name;
  list.replaceChildren(
    ...imagesState.jobs.map((job) => {
      const actions = [];
      const act = (label, handler, primary = false) => actions.push(imgEl("button", { type: "button", class: primary ? "primary" : "", text: label, onclick: () => void handler() }));
      if (job.actions.includes("cancel")) act("Cancelar", () => jobAction(job, "cancel"));
      if (job.actions.includes("poll_now")) act("Consultar ahora", () => jobAction(job, "poll"));
      if (job.actions.includes("reconcile")) act("Pegar ID del proveedor", () => reconcileJob(job), true);
      if (job.actions.includes("resolve")) act("Cerrar con evidencia", () => openResolve(job, "not_sent"));
      if (job.actions.includes("recover")) act("Recuperar archivos", () => jobAction(job, "recover"), true);
      if (job.actions.includes("confirm_cost")) act("Confirmar costo", () => openResolve(job, "confirm_cost"));
      const open = imagesState.openJob === job.id;
      return imgEl("article", { class: `job job-${job.status}${job.attention ? " job-attention" : ""}` },
        imgEl("div", { class: "job-head" },
          imgEl("span", { class: `chip chip-${job.status}`, text: job.label }),
          imgEl("strong", { text: job.kind === "video" ? `Video · ${sceneName(job.sceneId) || "Escena"}` : names[job.imageId] || "Imagen" }),
          job.simulated ? imgEl("span", { class: "badge badge-sim", text: "SIMULADO" }) : null,
          imgEl("small", { text: shortDate(job.createdAt) })
        ),
        imgEl("p", { text: failureText[job.failureCode] || (job.kind === "video" && videoJobHelp[job.status]) || jobHelp[job.status] || "" }),
        job.costState === "unconfirmed" ? imgEl("p", { class: "warn-inline", text: "Costo sin confirmar: revisa el cargo real en el panel de APIMart." }) : null,
        imgEl("div", { class: "job-actions" }, actions, imgEl("button", { type: "button", text: open ? "Ocultar detalle" : "Ver detalle", onclick: () => void toggleJob(job) })),
        open ? imgEl("div", { class: "job-detail", id: `detail-${job.id}` }) : null
      );
    })
  );
  const open = imagesState.openJob;
  if (open) void fillJobDetail(open);
}

async function toggleJob(job) {
  imagesState.openJob = imagesState.openJob === job.id ? "" : job.id;
  renderJobs();
}

async function fillJobDetail(id) {
  try {
    const job = await imgApi("GET", `/api/jobs/${encodeURIComponent(id)}`);
    const box = $(`detail-${id}`);
    if (!box) return;
    box.replaceChildren(
      imgEl("p", { text: `Modelo: ${job.model?.remoteId}${job.reserve != null ? ` · Reserva: ${job.reserve} ${job.currency}` : ""}` }),
      imgEl("p", { class: "job-cost", text: chargeText(job.charge) ? `Cargo real: ${chargeText(job.charge)}` : "Cargo real: aún sin registrar" }),
      ...job.tasks.map((task) => imgEl("p", {},
        imgEl("span", { text: `Tarea ${task.index + 1}: ${task.status}` }),
        task.remoteTaskId ? imgEl("span", {}, " · ID ", imgEl("code", { text: task.remoteTaskId }), imgEl("button", { type: "button", text: "Copiar", onclick: () => navigator.clipboard?.writeText(task.remoteTaskId) })) : imgEl("span", { text: " · sin ID remoto" }),
        task.lastError ? imgEl("span", { text: ` · ${task.lastError}` }) : null
      )),
      imgEl("ol", { class: "events" }, job.events.map((event) => imgEl("li", { text: `${shortDate(event.at)} · ${event.type}${event.to ? ` → ${event.to}` : ""}` })))
    );
  } catch (error) {
    setStatus(error.message);
  }
}

async function jobAction(job, action) {
  try {
    await imgApi("POST", `/api/jobs/${encodeURIComponent(job.id)}/${action}`, action === "recover" || action === "cancel" || action === "poll" ? undefined : {});
    await refreshJobs();
    schedulePoll(true);
  } catch (error) { setStatus(error.message); }
}

async function reconcileJob(job) {
  let hint = "";
  try {
    const sim = await imgApi("GET", "/api/sim/tasks");
    hint = `\n\nTareas del proveedor simulado:\n${sim.tasks.slice(0, 6).map((task) => task.taskId).join("\n")}`;
  } catch { /* en modo real no existe */ }
  const remoteTaskId = prompt(`Pega el ID de la tarea que ves en el panel del proveedor. Solo se consulta; nunca se vuelve a enviar.${hint}`);
  if (!remoteTaskId) return;
  try {
    await imgApi("POST", `/api/jobs/${encodeURIComponent(job.id)}/reconcile`, { remoteTaskId: remoteTaskId.trim() });
    await refreshJobs();
    schedulePoll(true);
  } catch (error) { setStatus(error.message); }
}

function openResolve(job, kind) {
  const dialog = $("resolveDialog");
  $("resolveNote").value = "";
  $("resolveAmount").value = "";
  $("resolveError").textContent = "";
  for (const option of $("resolveKind").options) {
    option.hidden = (kind === "confirm_cost") !== (option.value === "confirm_cost");
  }
  $("resolveKind").value = kind === "confirm_cost" ? "confirm_cost" : "not_sent";
  dialog.dataset.job = job.id;
  dialog.showModal();
}

async function submitResolve(event) {
  event.preventDefault();
  const dialog = $("resolveDialog");
  try {
    await imgApi("POST", `/api/jobs/${encodeURIComponent(dialog.dataset.job)}/resolve`, {
      resolution: $("resolveKind").value,
      note: $("resolveNote").value,
      amount: $("resolveAmount").value.trim() || undefined
    });
    dialog.close();
    await refreshJobs();
  } catch (error) {
    $("resolveError").textContent = error.message;
  }
}

// ---------- conexión con el HTML ----------

function bindImagesUi() {
  $("imageForm").addEventListener("submit", (event) => void requestQuote(event));
  $("imgRefs").addEventListener("change", (event) => void uploadReferences([...event.target.files]));
  $("imgResetBtn").addEventListener("click", () => { resetImageDraft(); renderRefs(); renderQuotePanel(); void updateRecommendation(); });
  $("galleryMore").addEventListener("click", () => void loadGallery(false));
  $("imgModel").addEventListener("change", () => { imagesState.modelTouched = true; invalidateQuote(); });
  for (const id of ["imgGoal", "imgCount"]) $(id).addEventListener("change", () => { invalidateQuote(); void updateRecommendation(); });
  for (const id of ["imgPrompt", "imgName", "imgPreset", "imgQuality", "imgResolution"]) $(id).addEventListener("input", invalidateQuote);
  $("closeImageDialog").addEventListener("click", () => $("imageDialog").close());
  $("resolveForm").addEventListener("submit", (event) => void submitResolve(event));
  $("closeResolveDialog").addEventListener("click", () => $("resolveDialog").close());
}
