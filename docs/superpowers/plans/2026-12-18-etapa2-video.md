# Etapa 2 · Video por escena — plan de implementación

> **Para quien ejecute:** usar `superpowers:executing-plans` (ejecución nativa en la sesión principal; CLAUDE.md prohíbe delegar la implementación a subagentes). Los pasos usan casillas `- [ ]`. **No hacer commit ni push** (regla del proyecto): al cerrar cada tarea basta con `npm.cmd test` y `npm.cmd run check` en verde.

**Meta:** una escena produce clips de video simulados con cualquiera de 5 modelos (Seedance 2.5, Seedance 2.5 Flash, Veo 3.1 Fast/Quality, Muse Video 2.0 Ext, Kling V4), con referencias por rol, tomas comparables y aprobables, y Lía recomendando modelo como director de video.

**Arquitectura:** perfiles de modelo como datos (`server/video-profiles.mjs`) + reglas de validación (`server/video-rules.mjs`) + un adaptador puro de video (`server/adapters/apimart-video.mjs`) con cuatro traductores de cuerpo. El flujo de cotización → trabajo → worker → libro de costos de la Etapa 1 se generaliza de "imagen" a "imagen o escena" (migración 006). El resultado de un trabajo de video es una fila en `takes`. El simulador sirve un MP4 real y diminuto generado una sola vez con ffmpeg.

**Tecnología:** Node ESM, `mysql2` (única dependencia, sin agregar otras), `node:test`, JS puro en el frontend.

**Spec:** `docs/superpowers/specs/2026-12-18-etapa2-video-design.md` (leerlo primero). Contrato de proveedores: `docs/proveedores.md`, sección "Video". Código de Etapa 1 que se extiende: `server/quotes.mjs`, `jobs.mjs`, `worker.mjs`, `costs.mjs`, `providers/sim-transport.mjs`, `adapters/apimart-image.mjs`, `storage.mjs`, `assets.mjs`, `media-sniff.mjs`, `routes.mjs`, `public/images.js`.

## Restricciones globales

- Solo simulación: no existe transporte real y no se escribe. Las pruebas importan `tests/helpers/no-network.mjs` (vía el harness) y requieren `DATABASE_URL_TEST`.
- Toda cadena del servidor entra al DOM con `textContent`, nunca `innerHTML`. La CSP no permite estilos en línea: usar CSSOM (`node.style.prop = …`) o clases.
- Estilo: ES modules, 2 espacios, punto y coma, camelCase, mensajes de error al usuario en español, ids de opciones cortos y estables.
- Lo que la ficha no dice se trata como **no admitido** (rechazo 422 antes de reservar dinero, con motivo).
- Nada cambia en silencio: duración, proporción, audio y resolución se rechazan con opciones compatibles, no se corrigen solos.
- Costo desconocido jamás es 0 (regla de la Etapa 1: exige cota manual y confirmación).
- Topes iniciales (USD 2/trabajo, 10/proyecto, 20/mes) no se tocan. No aplicar la migración 006 a la base del servidor sin permiso del usuario y respaldo previo.
- Kling: los fotogramas intermedios (`keyframe`, hasta 8) quedan fuera de esta etapa (la tabla del spec los menciona; no se implementan).
- Una toma simulada **sí** puede aprobarse (a diferencia de las variantes de imagen) porque si no el criterio de salida no se puede probar sin gastar; la etiqueta "SIMULADA" permanece y la Etapa 3 deberá negarse a exportar tomas simuladas.
- Cada tarea termina con `npm.cmd test` (las 60 pruebas de la Etapa 1 siguen verdes) y `npm.cmd run check`.

## Qué falla aunque el spec no lo diga (Review Focus)

1. **Referencia que cambia entre cotizar y enviar** (archivada, otra marca, archivo distinto con el mismo id): el trabajo se rechaza con `quote_invalidated`, no se envía. → prueba en Tarea 6.
2. **Duración `-1` (auto) o 30 s a 4k rebasa un tope**: se rechaza con `budget_exceeded` antes de reservar. → Tarea 6.
3. **Referencia de video/audio con duración ilegible** (MP3 VBR, MP4 fragmentado): aviso "duración no verificada", nunca excepción. → Tareas 2 y 3.
4. **Archivo que miente** (un `.mp4` subido con `Content-Type: image/png`, o texto disfrazado): se decide por contenido, 422/415. → Tarea 2.
5. **Aprobar una toma ajena o inexistente / dos tomas aprobadas a la vez en una escena** y **respuesta de Lía con JSON roto o un modelo inventado**: solo una aprobada por escena; lo inventado se descarta y se cae al orden por reglas. → Tareas 7 y 8.

---

### Tarea 1: Migración 006 (esquema de video)

**Archivos:** crear `server/migrations/006_video.sql`; modificar `tests/helpers/db.mjs`; crear `tests/migration-006.test.mjs`.

**Produce (lo que usan las demás tareas):**
- `assets`: `width`/`height` pasan a `NULL`; columnas nuevas `media_kind VARCHAR(8) NOT NULL DEFAULT 'image'` (`image|video|audio`) y `duration_ms INT UNSIGNED NULL`.
- `quotes`: `image_id`/`image_revision` pasan a `NULL`; nuevas `kind VARCHAR(8) NOT NULL DEFAULT 'image'`, `scene_id VARCHAR(100) NULL`, `scene_revision INT UNSIGNED NULL`, `content_hash CHAR(64) NULL`, índice `idx_quotes_scene (scene_id, status)`. Sin FK a `scenes` (decisión: lo generado nunca se borra en cascada y no hay rutas de borrado).
- `jobs`: `image_id` pasa a `NULL`; nuevas `kind VARCHAR(8) NOT NULL DEFAULT 'image'`, `scene_id VARCHAR(100) NULL`, índice `idx_jobs_scene (scene_id, status)`.
- `cost_entries`: nueva `scene_id VARCHAR(100) NULL`.
- Tabla `takes`: `id` PK, `scene_id`, `asset_id` (FK RESTRICT a `assets`), `job_id` (FK RESTRICT a `jobs`), `job_output_id` UNIQUE (FK RESTRICT a `job_outputs`), `model_id`, `params` JSON, `content_hash CHAR(64)`, `input_hash CHAR(64)`, `prompt_sha256 CHAR(64)`, `scene_revision`, `is_simulated`, `approved_at DATETIME(3) NULL`, `origin` JSON, `revision`, `created_at`, `updated_at`; índice `(scene_id, created_at)`.
- Tarifas simuladas ficticias (`rates`, `mode='sim'`, `source='simulated'`, `active_key='sim:<modelId>'`, `catalog_version='2026-12-18.2'`) para `seedance-2.5`, `seedance-2.5-flash`, `veo3.1-fast`, `veo3.1-quality`, `muse-video-2-ext`, `kling-v4` con regla `{"perSecond":{"480p":"0.05","720p":"0.10","1080p":"0.20","4k":"0.40"}}` (solo las resoluciones que cada modelo admite; Veo usa la clave `4k` en minúsculas).

- [x] **Paso 1: prueba que falla** — `tests/migration-006.test.mjs` (usa `openTestDb`, `skip`): afirma con `information_schema` que existen `takes`, `assets.duration_ms`, `quotes.scene_id`, `jobs.kind`, `cost_entries.scene_id`; que `quotes.image_id` y `jobs.image_id` son `IS_NULLABLE='YES'`; y que `SELECT COUNT(*) FROM rates WHERE active_key LIKE 'sim:%'` vale 7 (1 imagen + 6 video).
- [x] **Paso 2:** correr `npm.cmd test -- tests/migration-006.test.mjs` y ver el fallo.
- [x] **Paso 3:** escribir `006_video.sql` (MySQL 5.7 local y 8.4 servidor: sin CHECK, sin `IF NOT EXISTS` en columnas). Añadir `"takes"` al arreglo `tables` de `tests/helpers/db.mjs` antes de `"jobs"` (FK RESTRICT) y ampliar `resetDb` para que `DELETE FROM rates WHERE id <> 'rate-sim-gpt-image-2'` no borre las 6 tarifas nuevas (excluirlas por prefijo `rate-sim-`).
- [x] **Paso 4:** `npm.cmd test` completo: 60 anteriores + la nueva en verde.

---

### Tarea 2: Medios de video y audio (detección, almacenamiento, subida, listado)

**Archivos:** modificar `server/media-sniff.mjs`, `server/storage.mjs`, `server/assets.mjs`, `server/routes.mjs`, `server.mjs` (límites); crear `scripts/make-sim-clip.mjs`, `server/providers/fixtures/sim-clip.mp4`, `tests/helpers/media.mjs`; ampliar `tests/media-sniff.test.mjs`; crear `tests/assets-video.test.mjs`.

**Interfaces:**
- `sniffMedia(buffer: Buffer, kinds: Array<"image"|"video"|"audio"> = ["image"]): { mediaKind, mime, width: number|null, height: number|null, durationMs: number|null }` en `media-sniff.mjs`. `sniffImage` se conserva (mismo comportamiento y mismas pruebas).
  - MP4/MOV: recorrer cajas; `ftyp` con marca `qt  ` ⇒ `video/quicktime`, otra ⇒ `video/mp4`; duración desde `mvhd` (versiones 0 y 1: duración/escala de tiempo); dimensiones desde el `tkhd` de la primera pista con ancho y alto > 0 (punto fijo 16.16). Fragmentado (`mvex`) o duración 0 ⇒ `durationMs: null`.
  - WAV (`RIFF…WAVE`, cajas `fmt `/`data`): `durationMs = data / byteRate`. MP3 (`ID3` o sincronía `0xFFEx`): `audio/mpeg`, `durationMs: null`. Sin dimensiones (`null`).
  - Un tipo detectado fuera de `kinds` o desconocido ⇒ `createHttpError(422, "Formato no admitido…")`. Límites de lado/píxeles de imagen siguen igual; video con lado > 8192 ⇒ 422.
- `extensionFor` suma `"video/mp4":"mp4"`, `"video/quicktime":"mov"`, `"audio/wav":"wav"`, `"audio/mpeg":"mp3"`.
- `storage.storeStream(stream, { area, maxBytes, signal, kinds = ["image"] })` devuelve además `mediaKind` y `durationMs`. `// ponytail: lee el archivo completo para detectar; si los videos reales pesan cientos de MB, leer solo cabecera y cola`.
- `uploadAsset(pool, storage, { …, kinds })` guarda `media_kind` y `duration_ms`; `describe` agrega `mediaKind` y `durationMs` (y `width`/`height` pueden ser `null`).
- `listAssets(pool, { brandId, projectId?, mediaKind?, limit = 60, before? }): Promise<{ assets: AssetSummary[], nextBefore: string|null }>` en `assets.mjs` (sin `storageKey`), ruta `GET /api/assets?brandId=&projectId=&mediaKind=&limit=&before=`. Declarar esta ruta **antes** de `GET /api/assets/:id` y sin colisionar con él.
- `POST /api/assets` acepta `Content-Type` `image/*`, `video/*` o `audio/*`; `kinds = [ese tipo]`; límites por tipo: imagen `MAX_UPLOAD_BYTES` (20 MiB), audio 15 MiB, video `MAX_UPLOAD_VIDEO_BYTES` (200 MiB). Si el contenido real no corresponde al tipo declarado ⇒ 422.
- `tests/helpers/media.mjs`: `fixtureMp4(): Buffer` (lee el fixture), `makeWav(seconds: number, sampleRate = 8000): Buffer`, `makeMp3Like(): Buffer` (cabecera `ID3` mínima + sincronía), `makePng(): Buffer` (reusar `makeSimPng` de `server/providers/sim-png.mjs`).

- [x] **Paso 1:** `scripts/make-sim-clip.mjs` ejecuta ffmpeg (`spawnSync`, argumentos separados, sin shell) para producir `server/providers/fixtures/sim-clip.mp4`: `testsrc` 320×180, 24 fps, 2 s, `libx264`, `yuv420p`, `-movflags +faststart`, sin audio. Correrlo una vez (ffmpeg local ya existe) y verificar con `ffprobe` que mide 2 s y 320×180. El fixture se versiona; ffmpeg NO es dependencia de ejecución.
- [x] **Paso 2: pruebas que fallan** (`tests/media-sniff.test.mjs`): el fixture ⇒ `{mediaKind:"video", mime:"video/mp4", width:320, height:180, durationMs: ≈2000 (±50)}`; el mismo con `ftyp` cambiado a `qt  ` ⇒ `video/quicktime`; WAV de 3 s ⇒ `audio/wav`, `durationMs 3000`; MP3 ⇒ `audio/mpeg`, `durationMs null`; MP4 con `moov` truncado o con `mvex` ⇒ `durationMs null` sin lanzar; texto plano y un PNG pedido con `kinds:["video"]` ⇒ 422; un MP4 pedido con `kinds:["image"]` ⇒ 422. En `tests/assets-video.test.mjs` (con harness): subir el fixture por `uploadAsset` con `kinds:["video"]` guarda `media_kind='video'`, `duration_ms`, `width 320`; `listAssets` filtra por `mediaKind`; subir un MP4 con kinds `["audio"]` ⇒ 422 y no deja archivo en `tmp/`.
- [x] **Paso 3:** correr y ver fallar; implementar `sniffMedia`, `storeStream`, `uploadAsset`, `listAssets`, rutas y límites hasta verde. `server.mjs`: leer `MAX_UPLOAD_VIDEO_BYTES` y pasarlo a `createRoutes` junto con `maxUploadBytes`; agregar `.env.example` la variable con su valor por omisión.
- [x] **Paso 4:** `npm.cmd test` y `npm.cmd run check` en verde.

---

### Tarea 3: Perfiles de modelo y reglas de validación

**Archivos:** crear `server/video-profiles.mjs`, `server/video-rules.mjs`; modificar `server/catalog.mjs`; crear `tests/video-rules.test.mjs`; ajustar pruebas existentes que citen `catalogVersion` o los modelos Seedance antiguos (`tests/units.test.mjs`).

**Interfaces:**
- `video-profiles.mjs` exporta `videoModels: Model[]` con **6 entradas**. IDs internos → remotos: `seedance-2.5`→`seedance-2.5`; `seedance-2.5-flash`→`seedance-2-5-flash`; `veo3.1-fast`→`veo3.1-fast-official`; `veo3.1-quality`→`veo3.1-quality-official`; `muse-video-2-ext`→`muse-video-2-ext`; `kling-v4`→`kling-v4`. Todas: `kind:"video"`, `provider:"apimart"`, `status:"enabled"`, `adapter:"apimart-video"`, `remoteIdVerified:false`, `docUrl`, `verifiedAt:"2026-12-18"`, `promptStyle` (`seedance|veo|kling|generic`), `payload` (`"seedance"|"veo"|"muse"|"kling"`) y el bloque:
  ```
  video: {
    durations: { min, max, allowed?: number[], auto?: number },   // Veo allowed [4,6,8]; Seedance auto -1
    resolutions: string[], aspects: string[], aspectWithFrames?: string, // Seedance "adaptive"
    audio: "optional" | "always",            // Kling "always"
    defaults: { aspect, resolution, duration, audio },
    slots: { first_frame, last_frame, reference_image, reference_video, reference_audio }, // máximos; 0 = no admitido
    caps: { imagesTotal?, attachmentsTotal? },   // Flash imagesTotal 10 (cuenta fotogramas); Muse attachmentsTotal 10; Kling attachmentsTotal 15
    media: { videoSeconds?: { min, max, total }, audioSeconds?: { min, max, total } },
    exclusive: string[][],                   // [["frames","references"]] en Muse y Kling
    pollPath: "/v1/tasks/{id}" | "/v1/videos/generations/{id}",   // Kling V4 usa la segunda
    billing: { inputVideoSeconds: "add" | "max" | null },          // Seedance add, Kling max, resto null
    notes: string[]                          // hechos de la ficha (los lee Lía director)
  }
  ```
  Valores exactos de cada perfil: tabla del spec y sección Video de `docs/proveedores.md` (Seedance 2.5: slots 1/1/30/10/10, videos 2–30 s total 30, audios 2–30 s total 30, resoluciones 480p–4k; Flash: imagesTotal 10, videos 5, audios 5, hasta 720p; Veo: solo fotogramas, duraciones [4,6,8], audio opcional con default `false`; Muse: attachmentsTotal 10, duración 4–30, solo 720p, 8 proporciones; Kling: duración 3–30, 720p/1080p, proporciones 16:9 9:16 1:1 21:9, audio siempre, audios 5–30 s máx 3). Muse no tiene `aspectWithFrames`.
- `catalog.mjs`: `catalogVersion = "2026-12-18.2"`; `models` = `gpt-image-2`, `veo3.1-lite` (sin adaptador, queda `unverified`) + `videoModels`; se eliminan las dos entradas Seedance de relleno. `publicModels` incluye `video` y `payload`; `goals` suma `text_to_video`, `first_frame`, `multi_reference` (etiquetas en español). `normalizeParams` (imagen) no cambia.
- `video-rules.mjs` (todas lanzan `createHttpError(422, "Parámetros incompatibles con ${label}: …")` con **todos** los problemas juntos):
  - `normalizeVideoParams(model, raw): { aspect, resolution, duration, audio }` — aplica `defaults`, valida contra `durations/resolutions/aspects`; `audio:false` con `audio:"always"` ⇒ problema ("este modelo siempre genera audio").
  - `checkVideoRefs(model, params, refs: Array<{ role, mediaKind, durationMs: number|null }>): { warnings: string[] }` — máximos por slot, `caps`, `exclusive`, `last_frame` sin `first_frame`, roles/tipos incoherentes (`reference_video` exige `mediaKind:"video"`, etc.), tiempos de video/audio (cada uno y total; `durationMs null` ⇒ aviso "duración no verificada", no rechazo), fotogramas con proporción distinta de `aspectWithFrames` ⇒ problema que ofrece `adaptive`. Avisos (no rechazos): Seedance con video/audio de referencia convierte los fotogramas en referencias; Kling/Muse sin `billing` documentado para video de entrada; formatos de archivo no documentados.
  - `billableSeconds(model, params, refs): { outputSeconds, inputSeconds, reservedSeconds }` — `duration:-1` reserva 30 s; `inputSeconds` según `billing.inputVideoSeconds` (`add`: suma segundos de video de entrada hasta 30; `max`: `max(salida, entrada)` con entrada redondeada hacia arriba y tope 30; `null`: 0).
  - `explainVideoFit(model, needs: { durationSeconds?, aspect?, audio?: "yes"|"no"|"any", counts?: Record<role, number> }): string[]` — motivos de exclusión (vacío = cumple); lo usa Lía director.

- [x] **Paso 1: pruebas que fallan** en `tests/video-rules.test.mjs` (sin base de datos): para **cada** uno de los 6 modelos, un cuerpo mínimo válido (sin referencias) pasa `normalizeVideoParams`+`checkVideoRefs`. Casos de rechazo: Veo `duration 5`; Kling `duration 2`; Seedance `duration 31` pero `-1` pasa y `reservedSeconds 30`; Kling `audio:false`; Flash `resolution:"1080p"`; Seedance `3:2`; Seedance con `first_frame` y `aspect:"16:9"` (el mensaje menciona `adaptive`); Veo con `reference_image`; Flash con 9 referencias + 2 fotogramas (11 > 10); Muse con 11 adjuntos; Kling con `first_frame`+`reference_image` (exclusive); `last_frame` sin `first_frame`; video de referencia de 20 s + otro de 15 s en Seedance (45 > 30); `durationMs:null` ⇒ aviso y no rechazo. Aceptado con aviso: Seedance con fotograma + imagen + video + audio. `billableSeconds`: Seedance 8 s salida + 10 s de video de entrada = 18; Kling 8 s + video 10 s ⇒ 8 + max(8,10) = 18; Kling con video 3.2 s ⇒ entrada redondeada a 4.
- [x] **Paso 2:** ver fallar; implementar perfiles, reglas y catálogo hasta verde; actualizar `tests/units.test.mjs` donde cambie `catalogVersion` o la lista de modelos (el recomendador de imagen debe seguir igual).
- [x] **Paso 3:** `npm.cmd test` completo en verde.

---

### Tarea 4: Adaptador de video (puro) y selector de adaptador

**Archivos:** crear `server/adapters/apimart-video.mjs`, `server/adapters/index.mjs`; modificar `server/adapters/apimart-image.mjs` (extraer el análisis común); crear `tests/video-adapter.test.mjs`.

**Interfaces:**
- En `apimart-image.mjs`: exportar `parseTaskBody(httpStatus, bodyText, pickOutputs)` (el cuerpo actual de `parseTask` con la extracción de salidas inyectada); `parseTask` imagen = `parseTaskBody(…, imagesExtractor)` sin cambiar su resultado (las pruebas de la Etapa 1 son la red de seguridad).
- `apimart-video.mjs`: `buildRequest(model, params, prompt, refs: Array<{ role: string, url: string }>): object`, `requestHash` y `parseSubmit` (reexportados del adaptador de imagen), `parseTask(httpStatus, bodyText)` (salidas desde `data.result.videos[].url`, ítem `url` string o arreglo; `expires_at` opcional por ítem; `cost`/`credits_cost` como imagen).
- Traducción por `model.payload` (los nombres de campo salen de `docs/proveedores.md`):
  - `seedance`: `model, prompt, size (aspect), resolution, duration, generate_audio, watermark:false`; con fotogramas ⇒ `image_with_roles:[{url,role}]` (roles `first_frame|last_frame|reference_image`), sin fotogramas ⇒ `image_urls`; `video_urls`, `audio_urls`.
  - `veo`: `model, prompt, duration (número), aspect_ratio, resolution` (`"4k"`→`"4K"`), `generate_audio`, `first_frame_image`, `last_frame_image`.
  - `muse`: `model, prompt, aspect_ratio, duration, resolution, generate_audio, first_frame_image, last_frame_image, image_urls, video_urls, audio_urls`; **sin** `generation_type` (selección automática, decisión del spec).
  - `kling`: `model, prompt, duration, resolution`, `aspect_ratio` solo si no hay fotogramas, `first_frame_image`, `last_frame_image`, `image_urls`, `video_urls`, `audio_urls`, `omni_reference_task_type:"reference"` si hay cualquier referencia; **sin** campo de audio.
  - Campos no usados no se envían (no `null`).
- `adapters/index.mjs`: `adapterFor(model): { buildRequest, requestHash, parseSubmit, parseTask }` — `model.kind === "video"` ⇒ video, si no imagen.

- [x] **Paso 1: pruebas que fallan** (`tests/video-adapter.test.mjs`): por perfil, payload mínimo (solo texto) y payload con referencias, comparados con objetos esperados exactos (p. ej. Seedance con `first_frame`: `size:"adaptive"`, `image_with_roles` con el rol; Veo 4k ⇒ `"4K"`; Muse sin `generation_type`; Kling con fotogramas sin `aspect_ratio`, con referencias `omni_reference_task_type:"reference"`; Kling sin `generate_audio`). `parseTask` con `{data:{status:"completed",result:{videos:[{url:["https://x/v.mp4"],expires_at:1}]},cost:0.8}}` ⇒ 1 salida; vocabulario `pending/processing/completed/failed/cancelled` y `unknown` (Muse) ⇒ `status:"unknown"`.
- [x] **Paso 2:** ver fallar; implementar; `npm.cmd test` completo (incluye las de imagen) y `check` en verde.

---

### Tarea 5: Cotización de escena

**Archivos:** crear `server/video-quotes.mjs`; modificar `server/quotes.mjs` (exportar `resolveReferences` ampliado), `server/routes.mjs`, `tests/helpers/harness.mjs`; crear `tests/video-quotes.test.mjs`.

**Interfaces:**
- La escena guarda sus elecciones en `scene.settings.production = { modelId: string, params: { aspect?, resolution?, duration?, audio? }, refs: Array<{ assetId: string, role: string }> }`.
- `resolveReferences(db, owner, assetIds)` (de `quotes.mjs`) pasa a devolver también `mediaKind` y `durationMs`; `owner` es cualquier objeto con `brand_id` y `project_id` (imagen o escena). Sin cambio de comportamiento para imágenes.
- `createVideoQuote(pool, { sceneId, sceneRevision, costCap? }, { mode, now = new Date(), ttlSeconds = 900 }): Promise<Quote>` — forma de respuesta idéntica a `createQuote` más `sceneId`, `production`, `billable: { outputSeconds, inputSeconds, reservedSeconds }`. Orden: escena existe (404) y `sceneRevision` coincide (409 `revision_changed`); `scene.prompt` no vacío (422); directiva `[[sim:` solo en modo sim; `production` presente con modelo de video producible (422); referencias resueltas (misma marca; si el archivo es de un proyecto, el de la escena; no archivadas); `normalizeVideoParams`; `checkVideoRefs`; tarifa `activeRate(pool, mode, modelId)`; precio = `rule.perSecond[resolution]` (clave en minúsculas) × `reservedSeconds`; `null` ⇒ costo desconocido (cota manual); conversión a MXN con `latestFx`; avisos de las reglas más los de la Etapa 1 (simulación, ID remoto no verificado, tarifa manual) y: `duration -1` reserva 30 s.
  - `contentHash = sha256(canonical({ promptSha256, modelId, params, refs: [{role, sha256}] }))` (refs ordenadas por rol y luego sha) se guarda en `quotes.content_hash`; `inputHash` es el de la Etapa 1 (incluye modo, catálogo y tarifa). INSERT con `kind='video'`, `image_id` y `image_revision` en NULL, `scene_id`, `scene_revision`; `brand_id`/`project_id` salen de escena → video → proyecto → marca.
- Exportar `contentHashOf({ promptSha256, modelId, params, refs }): string` y `sceneContentHash(db, sceneRow): Promise<string|null>` (calcula el hash de lo que se enviaría hoy; `null` si la escena no tiene `production` válido).
- `routes.mjs`: `POST /api/quotes` usa `createVideoQuote` si el cuerpo trae `sceneId`, si no `createQuote`.
- Harness: `h.scene(production?, extra?)` (crea video y escena con `saveEntity`; devuelve `{ id, revision }`), `h.asset(kind, { brandId?, projectId? })` (sube a `storage` el fixture/WAV/PNG y registra el asset), `h.videoQuote(scene, input?)`, `h.videoJob(quote, extra?)` (misma forma que `h.job`) y `h.start` ampliado con `h.startVideo(production)` ⇒ `{ scene, quote, job }`. Leer `server/studio.mjs` para la forma exacta del cuerpo de `saveEntity("videos"|"scenes", …)`.

- [x] **Paso 1: pruebas que fallan** (`tests/video-quotes.test.mjs`): Seedance 8 s 720p solo texto ⇒ `total "0.80"`, 1 línea, `costStatus "known"`; con `duration -1` ⇒ `reservedSeconds 30`, total `3.00` y aviso; 4k 30 s ⇒ `12.00`; sin tarifa activa (borrarla en la prueba) ⇒ `costStatus "unknown"`, `total null`; con `costCap` ⇒ `reserveAmount` igual a la cota; parámetro incompatible (Veo 5 s) ⇒ 422 **y 0 filas nuevas en `quotes`**; referencia de otra marca ⇒ 422; asset archivado ⇒ 404; `sceneRevision` viejo ⇒ 409 `revision_changed`; `[[sim:` en modo `live` ⇒ 422; el mismo contenido da el mismo `contentHash` aunque cambie el nombre de la escena y distinto si cambia una referencia o el prompt.
- [x] **Paso 2:** ver fallar; implementar; `npm.cmd test` y `check` en verde.

---

### Tarea 6: Trabajos de video de punta a punta (simulados)

**Archivos:** modificar `server/jobs.mjs`, `server/worker.mjs`, `server/costs.mjs`, `server/providers/sim-transport.mjs`, `server/storage.mjs` (solo si hace falta), `server/routes.mjs`; crear `tests/video-jobs.test.mjs`.

**Cambios (la Etapa 1 es la referencia; el invariante "un solo POST por trabajo" no se toca):**
- `jobs.mjs` `createJob`: ramificar por `quote.kind`. Imagen = código actual. Video: revalidar escena (`scenes.revision === quote.scene_revision` ⇒ si no, 409 `revision_changed`), `sceneContentHash(c, scene) === quote.content_hash` y referencias vigentes (`resolveReferences` con las del quote y mismos `sha256`) ⇒ si no, `quote_invalidated`; duplicado activo por `(scene_id, input_hash)`; topes y reserva idénticos; `INSERT` con `kind='video'`, `scene_id`, `image_id NULL`, `expected_outputs = 1`; el `snapshot` agrega `kind:"video"`, `sceneId`, `contentHash`, `model.pollPath` y `refs` con `role`. `toJob` suma `kind` y `sceneId`; `listJobs` acepta `sceneId`.
- `costs.mjs` `addCost`: guardar `job.scene_id` en la columna nueva (`job.image_id` ya puede ser `undefined`/`null`).
- `worker.mjs`: usar `adapterFor(model)`; en `sendJob`, jobs de video arman `refs = snapshot.refs.map(r => ({ role: r.role, url: provider.referenceUrl(r.assetId) }))` y los de imagen siguen con las URLs; `provider.getTask(remoteId, { pollPath })` toma `pollPath` del snapshot; `parseTask` del adaptador correcto en sondeo y en `refreshOutputUrl`; `fetchAndStore` pasa `kinds` (`["video"]` / `["image"]`) y `maxBytes` (`config.maxVideoDownloadBytes`, 200 MiB; imagen 25 MiB); `downloadOutput` inserta el `assets` con `media_kind`, `duration_ms`, dimensiones (nombre `SIMULADO-…​.mp4` en modo sim) y, para video, una fila en `takes` (`content_hash`, `input_hash`, `prompt_sha256`, `scene_revision`, `model_id`, `params`, `origin` con `jobId`, `quoteId`, `model`, `outputIndex`, `simulated`) en la misma transacción; para imagen sigue `image_variants`.
- `sim-transport.mjs`: detectar video por `models.find(m => m.remoteId === payload.model)?.kind === "video"`; `getTask(taskId, { pollPath } = {})` registra `calls.lastPollPath`; respuesta de video `result.videos:[{ url:[`https://sim.invalid/vid/<task>/0.mp4?v=<n>`], expires_at }]`, `cost = tarifa simulada por segundo × segundos de salida` (misma tabla que la migración; `duration -1` ⇒ 30); `download` reconoce `/vid/` y devuelve `Readable.from([fixtureBytes])` (leer el fixture una sola vez al cargar el módulo). Todas las directivas `[[sim:…]]` existentes funcionan igual para video (`partial` no aplica: 1 salida).
- El nombre de modo y `modeInfo` no cambian.

- [x] **Paso 1: pruebas que fallan** (`tests/video-jobs.test.mjs`, harness): (a) camino feliz Seedance 8 s 720p: estado `available`, `provider.calls.submit === 1`, una fila `takes` con `is_simulated 1`, `content_hash` igual al del quote, asset `media_kind 'video'` legible con `sniffMedia` ⇒ 320×180, costos `["reserve:0.80","release:0.80","charge:0.80"]`; (b) una prueba parametrizada por los 6 modelos con payload mínimo ⇒ `available`; Kling deja `provider.calls.lastPollPath === "/v1/videos/generations/{id}"`, los demás `"/v1/tasks/{id}"`; (c) `lose_response_accepted` ⇒ `unverified`, **un solo POST**, sin `takes`; `http_402` ⇒ `failed` y reserva liberada; `remote_failed_with_cost` ⇒ cargo registrado; `url_expired_then_fresh` ⇒ `available` sin regenerar; `url_expired_forever` ⇒ `partial`/`result_expired` y `recoverJob` no genera ni cobra; (d) doble alta con la misma `Idempotency-Key` y dos cotizaciones iguales ⇒ `duplicate_active` sin `confirmDuplicate`; (e) la escena cambia después de cotizar ⇒ 409 `revision_changed`; el archivo de referencia se archiva ⇒ `quote_invalidated`; (f) Seedance 30 s 4k (12.00) ⇒ `budget_exceeded` sin reserva; `duration -1` a 1080p (6.00) ⇒ `budget_exceeded`; dos altas simultáneas que juntas rebasan el tope mensual ⇒ solo una entra; (g) costo desconocido sin `acknowledgeUnknownCost` ⇒ 422 `unknown_cost_unacknowledged`.
- [x] **Paso 2:** ver fallar; implementar; correr **toda** la suite: las 60 pruebas de imagen y las nuevas en verde.
- [x] **Paso 3 (revisión crítica, regla del usuario):** lanzar un subagente Fable para revisar el diff de `jobs.mjs`, `worker.mjs`, `costs.mjs` y `sim-transport.mjs` contra el invariante "un trabajo = un POST, dinero nunca se pierde ni se duplica". Pasarle el código y el requisito, no la conclusión. Resolver lo que encuentre antes de seguir.

---

### Tarea 7: Tomas (listar, obsolescencia, aprobar)

**Archivos:** crear `server/takes.mjs`; modificar `server/routes.mjs`; crear `tests/takes.test.mjs`.

**Interfaces:**
- `listTakes(pool, sceneId): Promise<{ takes: Take[] }>` — `Take = { id, assetId, jobId, modelId, params, createdAt, simulated, approvedAt: string|null, stale: boolean, width, height, durationMs, bytes, origin, revision }`, más recientes primero. `stale = (take.content_hash !== await sceneContentHash(pool, scene))` (escena sin `production` válido ⇒ `stale: true`).
- `setApproval(pool, takeId, approved: boolean): Promise<Take>` — transacción con `SELECT … FOR UPDATE` sobre las tomas de la escena: aprobar desaprueba las demás; toma inexistente ⇒ 404. Una toma nueva **nunca** toca `approved_at`.
- Rutas: `GET /api/scenes/:id/takes`, `POST /api/takes/:id/approve` con cuerpo `{ approved: boolean }`. El contenido se reproduce con la ruta existente `GET /api/assets/:id/content` (ya tiene `Range`).

- [x] **Paso 1: pruebas que fallan** (`tests/takes.test.mjs`): dos trabajos sobre la misma escena ⇒ 2 tomas conservadas; aprobar A ⇒ A aprobada; aprobar B ⇒ solo B (A vuelve a `null`); una tercera toma generada no cambia la aprobada; cambiar `scene.prompt` ⇒ las 3 `stale:true` y siguen existiendo; renombrar la escena ⇒ `stale:false`; cambiar una referencia o el modelo ⇒ `stale:true`; aprobar un id inexistente ⇒ 404; desaprobar ⇒ `approvedAt null`.
- [x] **Paso 2:** ver fallar; implementar; suite completa y `check` en verde.

---

### Tarea 8: Lía director (servidor)

**Archivos:** crear `server/director.mjs`; modificar `server/routes.mjs` (recibe `askClaude` y `pickModel`) y `server.mjs` (los inyecta); crear `tests/director.test.mjs`.

**Interfaces:**
- `needsOfScene(scene): { sceneId, name, durationSeconds: number|null, aspect: string|null, audio: "yes"|"no"|"any", counts: Record<role, number> }` — `settings.duration` (`"8 seconds"` ⇒ 8) y `settings.aspectRatio` (`"9:16 vertical"` ⇒ `"9:16"`); `audio`: `"no"` si `production.params.audio === false`, `"yes"` si hay voz distinta de `none` o música distinta de `none`, si no `"any"`; `counts` desde `production.refs`.
- `eligibleModels(needs): { eligible: Model[], excluded: Array<{ modelId, label, reasons: string[] }> }` usando `explainVideoFit` (Tarea 3).
- `recommendModels({ scenes, askClaude, model }): Promise<{ source: "lia"|"rules", model: string|null, summary: string, scenes: Array<{ sceneId, name, source, picks: Array<{ modelId, label, reason, tradeoff }>, excluded }> }>` — una sola llamada a Claude con las escenas (máx. 40) y, por escena, **solo** los candidatos elegibles con sus `video.notes` (hechos de la ficha). El `system` exige JSON `{ summary, scenes:[{ sceneId, picks:[{ modelId, reason, tradeoff }] }] }`, separar hechos de opinión (prefijo "Opinión:") y no proponer fuera de los candidatos. `parseDirectorReply` descarta IDs que no estén entre los candidatos de esa escena; si una escena se queda sin picks válidos, o si falta `ANTHROPIC_API_KEY`, o el JSON es ilegible, esa escena (o todas) usa el orden del catálogo con `source:"rules"` y `reason: "Cumple lo pedido (orden del catálogo, sin IA)."`.
- Ruta `POST /api/director/recommend` con `{ videoId } | { sceneId }` (y `model` opcional para `pickModel`) ⇒ la respuesta de `recommendModels`. No crea cotizaciones, trabajos ni costos; no guarda la respuesta.
- `createRoutes` recibe `{ …, askClaude, pickModel }`.

- [x] **Paso 1: pruebas que fallan** (`tests/director.test.mjs`, `askClaude` falso): `needsOfScene` con `"8 seconds"`/`"9:16 vertical"`; una escena de 20 s excluye a Veo con el motivo de duración; una que pide silencio excluye a Kling; 12 referencias de imagen excluyen a Flash y a Veo; una respuesta falsa válida produce picks con `source:"lia"`; un `modelId` inventado se descarta y esa escena cae a reglas; JSON roto ⇒ todo en reglas; sin `ANTHROPIC_API_KEY` ⇒ reglas y **no** se llama a `askClaude` (contador); tras llamar, `quotes`, `jobs` y `cost_entries` siguen con 0 filas.
- [x] **Paso 2:** ver fallar; implementar; suite completa y `check` en verde.

---

### Tarea 9: Interfaz de producción (pestaña "Producción")

**Archivos:** crear `public/video.js`; modificar `public/index.html` (pestaña, vista y `<script>`), `public/app.js` (enganche de vista y `saveActiveScene`), `public/styles.css`. Seguir `DESIGN.md` (línea BDK Suite: rojo solo en fila activa del menú, una primaria por zona, títulos en Barlow Condensed mayúsculas).

**Interfaces:**
- `video.js` es un script clásico que se carga **después** de `images.js` y antes de `app.js`; reutiliza `imgEl`, `imgApi`, `putChildren`, `money`, `shortDate` e `imagesState`. Declara `renderProductionView()`; `app.js` la llama junto a `renderImagesView()` al entrar en la vista `production`.
- `app.js` `saveActiveScene`: `scene.settings = { ...state, production: scene.settings?.production }` para no perder `production`; `video.js` escribe `scene.settings.production` y llama `saveActiveScene({ quiet: true })` antes de cotizar.
- Contenido de la vista: encabezado con escena activa (vacío informativo si no hay escena o no hay prompt); selector de modelo (solo `producible && kind==="video"`; avisa que es **simulado**); parámetros (duración según `video.durations`, resolución, proporción, audio —deshabilitado y explicado para Kling—); **casillas por rol** que solo aparecen si `video.slots[rol] > 0` (primer fotograma, último fotograma, imágenes de referencia, video de referencia, audio de referencia) con contador `n/máx`, quitar, y selección desde la biblioteca (`GET /api/assets?brandId&mediaKind`) o subida (`POST /api/assets` binario con `Content-Type` real); "Cotizar" ⇒ panel de cotización (reutilizar el patrón de `renderQuotePanel`: desglose, avisos, vigencia, cota para costo desconocido, confirmación de duplicado con el diálogo existente) y una sola primaria "Generar" con el total; errores 422 se muestran con el motivo del servidor.
- Tomas de la escena: lista con reproductor `<video controls src="/api/assets/:id/content">`, insignia "SIMULADA", modelo, duración, "basada en otra versión" si `stale`, favorito no (fuera de alcance), "Aprobar"/"Quitar aprobación", y "Comparar": elegir dos y verlas lado a lado.

- [x] **Paso 1:** maquetar vista, pestaña y casillas; estados vacíos y de error redactados en español claro; sin `innerHTML`.
- [x] **Paso 2: verificación manual en navegador** (MySQL local según la memoria `reference-mysql-local`; `PORT=3105`, `npm.cmd start`; Playwright MCP): crear marca/proyecto/video/escena con prompt; elegir cada modelo y comprobar que las casillas cambian (Veo solo fotogramas; Kling sin audio; Flash tope 10); subir un MP4 y un WAV de prueba como referencia; cotizar, generar, ver la toma simulada reproducirse, generar una segunda y compararlas, aprobar una y luego la otra; cambiar el prompt y ver "basada en otra versión"; recargar y confirmar que todo persiste. Capturas a 1440 px y 1180 px en `.impeccable/review/`. Sin errores en consola.
- [x] **Paso 3:** `npm.cmd run check` y `npm.cmd test` en verde.

---

### Tarea 10: Lía director en la interfaz y "Usar como primer fotograma"

**Archivos:** modificar `public/video.js`, `public/images.js` (diálogo de la imagen), `public/index.html`, `public/styles.css`.

- [x] **Paso 1:** botón "Recomendar modelos" en Producción (escena activa) y en la vista de video (todas sus escenas): llama a `POST /api/director/recommend`; muestra por escena los picks con motivo y concesión, distinguiendo "Dato de la ficha" de "Opinión de Lía" (el servidor ya las separa por prefijo), los excluidos con su motivo y la fuente (`lia`/`reglas`). Cada pick tiene "Usar este modelo" que solo rellena el selector de la escena (no guarda sin que el operador cotice/guarde y jamás genera).
- [x] **Paso 2:** en `openImageDialog` agregar "Usar como primer fotograma" (también para variantes simuladas, con aviso) que, si hay escena activa, escribe `{ assetId: variant.assetId, role: "first_frame" }` en `scene.settings.production.refs` (reemplazando el primer fotograma previo), guarda y cambia a la pestaña Producción; sin escena activa muestra el motivo y no hace nada.
- [x] **Paso 3: verificación manual** (mismo entorno): recomendar con y sin `ANTHROPIC_API_KEY` (sin clave, mensaje claro y orden por reglas); usar una imagen simulada como primer fotograma y generar un clip con Seedance; comprobar que ningún clic de Lía crea cotización, trabajo ni costo (Actividad vacía).
- [x] **Paso 4:** `npm.cmd run check` y `npm.cmd test` en verde.

---

### Tarea 11: Cierre y documentación

**Archivos:** modificar `AGENTS.md`, `README.md`, `PROGRESO.md`, `ETAPAS.md`, `docs/proveedores.md`; actualizar la memoria `project-nuevo-despliegue.md`.

- [x] **Paso 1:** `AGENTS.md`: agregar a la estructura `server/video-profiles.mjs`, `video-rules.mjs`, `video-quotes.mjs`, `takes.mjs`, `director.mjs`, `adapters/apimart-video.mjs`, `adapters/index.mjs`, `providers/fixtures/sim-clip.mp4`, `scripts/make-sim-clip.mjs`, `public/video.js`. `README.md`: sección breve de Producción de video y de `MAX_UPLOAD_VIDEO_BYTES`.
- [x] **Paso 2:** `PROGRESO.md` (sección más reciente arriba; **conservar CRLF**: editar con un script que normalice, no con inserciones LF): qué se hizo, qué quedó simulado, riesgos (Kling sin respuesta/ruta de resultado documentadas, Veo sin ruta de resultado, formatos no documentados, subida de referencias a APIMart pendiente, tarifas sin pantalla, topes a revisar al activar modo real, tomas simuladas aprobables) y cómo revertir (`git checkout` de archivos tocados, borrar los nuevos; la 006 queda en la base local, tablas/columnas a mano). `ETAPAS.md`: etapa 2 `[~]` "hecha con proveedor SIMULADO". `docs/proveedores.md`: nota de lo que falta verificar en real por modelo.
- [x] **Paso 3:** corrida final: `npm.cmd run check`, `npm.cmd test` (todo verde), y el recorrido manual completo de las Tareas 9 y 10 una vez más. Informar con evidencia (comandos y resultados), no con afirmaciones.
- [x] **Paso 4:** actualizar la memoria del proyecto (Etapa 2 hecha simulada; migración 006 **no** aplicada al servidor; siguiente: transporte real + subida de referencias, o Etapa 3). No aplicar 006 al servidor sin pedir permiso y hacer respaldo.
