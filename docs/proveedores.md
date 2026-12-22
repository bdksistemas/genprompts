# Proveedores · APIMart

Documentación oficial (portal, español): https://docs.apimart.ai/es
Índice para agentes: https://docs.apimart.ai/llms.txt · Manual: https://docs.apimart.ai/_llms/es/manual-de-la-api.txt
Cada página tiene versión `.md` (añadir `.md` a la ruta). Clave: https://apimart.ai/keys (solo en `.env`, nunca en el cliente).

Última lectura: 2026-12-18 (imagen releída el 2026-12-19). Nada de esto se ha probado contra la API real.

## Transporte real de imagen (implementado 2026-12-19, SIN validar contra APIMart)

`server/providers/apimart-live.mjs` implementa el mismo contrato que el simulador, solo para `gpt-image-2-official`. Un POST por trabajo (`Idempotency-Key` = id del trabajo; sin reintentos; sin seguir redirecciones), cuerpo de API ≤ 1 MB, timeout 55 s. Sondeo `GET /v1/tasks/{id}?language=es`. Descarga solo `https`, host en `APIMART_RESULT_HOSTS` (se revisa en cada redirección, ≤ 3), sin cabecera `Authorization`, DNS validado contra IP privadas. Referencias: `POST /v1/uploads/images?retention_days=3` (multipart `file`), caché por sha256 en `provider_uploads` (migración 007), 2 reintentos solo red/5xx.

Variables (`.env.example`): `ENABLE_LIVE_GENERATION`, `APIMART_API_KEY`, `APIMART_RESULT_HOSTS` (vacía = toda descarga se niega), `APIMART_COST_UNIT` (`unverified` por omisión | `usd` | `credits`), `APIMART_CREDIT_USD`, `APIMART_UNVERIFIED_OK` (IDs sin verificar que se permiten cotizar; vaciar tras validar), `TRUSTED_PROXY` (`false` o 1-5). Con live pedido, servidor y worker NO arrancan si falta la clave, `APP_PASSWORD` (≥ 12 y distinta del ejemplo), `TRUSTED_PROXY` explícito, `DB_*` o si la unidad es inválida.

Unidad del costo: con `unverified` nunca se liquida con el costo remoto (la reserva se retiene, `cost_state = unconfirmed`, `attention = 1`); única excepción: tarea fallida/cancelada con costo exactamente 0, que libera la reserva. `usd` carga `cost` (solo si la cotización es USD); `credits` carga `credits_cost × APIMART_CREDIT_USD`.

**Pendiente de validar con saldo real (Tarea 12 del plan):** host real del CDN de resultados, unidad real de `cost`/`credits_cost`, forma de la tarea `failed`, si acepta `Idempotency-Key`, forma real de la subida de referencias, ID remoto `gpt-image-2-official` (`remoteIdVerified` sigue en false).

## Contrato verificado (páginas leídas)

- Base `https://api.apimart.ai/v1`, `Authorization: Bearer <clave>`.
- Crear: `POST /v1/images/generations`, `POST /v1/videos/generations`. 200: `{"code":200,"data":[{"status":"submitted","task_id":"..."}]}`.
- Consultar: `GET /v1/tasks/{task_id}` (`?language=es`). Campos: `id`, `status`, `progress` (0-100), `created`, `completed`, `estimated_time`, `actual_time`, `cost`, `credits_cost`, `error{code,message,type}`.
- Estados: la página de estado lista `pending, processing, completed, failed, cancelled`; la de imagen dice `submitted → in_progress → completed/failed`. No coinciden: el adaptador tolera ambos.
- Resultado imagen: `data.result.images[0].url[0]`, con `expires_at` (Unix, ~24 h). Video: `result.videos` (estructura sin verificar), enlaces 24 h.
- Errores `{"error":{"code","message","type"}}`: 400, 401, 402 (saldo), 403, 429, 500, 502.
- Sin `Idempotency-Key` remoto documentado. Sin tabla de precios ni cifras de rate limit en lo leído.

## Imagen: `gpt-image-2-official`

Ficha: https://docs.apimart.ai/es/api-reference/images/gpt-image-2/official.md
(El documento de requisitos decía `gpt-image-2`; la ficha usa `gpt-image-2-official`. Verificar contra la cuenta.)
Texto→imagen, imagen→imagen (`image_urls`, hasta 16, por URL pública), inpainting (`mask_url`).
`size`: auto, 1:1, 3:2, 2:3, 4:3, 3:4, 5:4, 4:5, 16:9, 9:16, 2:1, 1:2, 3:1, 1:3, 21:9, 9:21 o píxeles (`3840x2160`). `resolution`: 1k/2k/4k. `quality`: auto/low/medium/high. `n`: 1-4. `output_format`: png/jpeg/webp. También `output_compression`, `moderation`, `nsfw_check`.

**Releída el 2026-12-19 (Tarea 0 del transporte real; `generation.md` y `official.md`): el adaptador coincide, sin cambios.** Confirmado en `official.md`: `model` = `gpt-image-2-official`; `POST /v1/images/generations`; creación 200 `{code, data:[{status:"submitted", task_id}]}`; tarea completada: `data.result.images[0].url[0]`, `expires_at` (Unix, ~24 h en el ejemplo), `cost` (ej. 0.004792), `credits_cost` (ej. 0.04792 = 10× `cost`), más `usage` de tokens. Errores `{error:{code,message,type}}`: 400/401/402/403/429/500/502. `image_urls`: hasta 16, 20 MB c/u, URL pública estable (sin base64 en este canal). `generation.md` es el canal estándar (`gpt-image-2`/`-ext`, `n` = 1, hasta 15 referencias, acepta base64): **no se usa**.
**Sigue sin documentarse:** unidad/moneda de `cost` y `credits_cost` (el ratio 10:1 sugiere `cost` en USD y créditos a 0.1 USD, sin confirmar ⇒ `APIMART_COST_UNIT=unverified` hasta comparar con el panel), forma de la tarea `failed` (no hay ejemplo), reembolso en fallo, idempotencia, plazo exacto de `expires_at`, host del CDN (el ejemplo de generation.md usa `upload.apimart.ai`, sin confirmar). Página `tasks/status.md` sin leer.

## Video

- `veo3.1-lite` (alias `veo3.1-lite-ext`): solo texto→video, 8 s fijos, 16:9 o 9:16, 720p/1080p/4k. Ficha: https://docs.apimart.ai/es/api-reference/videos/veo3/generation.md
- Resto de modelos de video (Wan, Hailuo, Vidu, Pixverse, SkyReels, Grok Imagine, Kling v3/O1, Seedance 1.0/2.0/2.6, otros): listados en el índice, ficha sin leer. Imagen adicional: Nano Banana, Seedream, FLUX, Qwen Image, Midjourney, Muse Image, entre otros.

## Pendiente de leer antes de integrar en real

- Webhook: https://docs.apimart.ai/es/api-reference/tasks/webhook.md
- Cuenta: `.../account/usage.md`, `.../account/request-logs.md`, `.../account/user-balance.md`, `.../account/token-balance.md`
- Subida de imágenes (30 MB): `.../uploads/images.md`
- Lista de modelos de la cuenta: `.../texts/models/list.md` (`GET /v1/models`)
- Fichas de gpt-image-2 `generation.md` y subida de video/audio (`uploads/videos.md`, `uploads/audios.md`). Las de Seedance, Muse, Kling V4 y Veo ya se leyeron (sección Video).

## Video: contrato leído el 2026-12-18 (Etapa 2; nada probado contra la API real)

Común: `POST /v1/videos/generations`, Bearer. Creación: `{"code":200,"data":[{"status":"submitted","task_id":"..."}]}`. Consulta `GET /v1/tasks/{id}` (excepto Kling V4, ver abajo). Estados: pending, processing, completed, failed, cancelled (Muse añade `unknown`: incierto, no es éxito). Video: `data.result.videos[0].url[0]` (url es arreglo). Fallo = reembolso completo y `cost` 0. Dejar de consultar NO cancela. Sin precios en ninguna ficha (remiten a https://apimart.ai/pricing). Sin cifras de rate/concurrencia. Sondeo sugerido 5–15 s.

### Seedance 2.5 · `seedance-2.5` (https://docs.apimart.ai/es/api-reference/videos/seedance-2-5/generation.md)
`prompt` (refs `@图片1`, `@视频1`, `@音频1`, desde 1), `size`/`aspect_ratio` (16:9 4:3 1:1 3:4 9:16 21:9 adaptive; def. adaptive), `resolution` (480p 720p 1080p 4k; def. 720p; "2k" y "2160p" dan 400), `duration` (4–30 o -1 = auto, reserva 30 s; def. 5), `generate_audio` (alias `audio`; def. true), `watermark`, `seed`, `output_format` (mp4|mov), `omni_reference_task_type` (auto|reference|edit|extend), `image_urls` (≤30, todas reference_image), `image_with_roles[{url,role}]` (roles first_frame ×1, last_frame ×1, reference_image; total ≤30), `video_urls` (≤10, 2–30 s c/u, total ≤30 s), `audio_urls` (≤10, 2–30 s, total ≤30 s; se admite solo audio), `return_last_frame`, `nsfw_check`, `tools[{type:"web_search"}]`, `draft`/`draft_task_id` (solo 2.5, mutuamente excluyentes; con `draft_task_id` casi todo lo demás se prohíbe).
- URLs públicas https o `asset://ID` (biblioteca `POST /v1/seedance2/private-avatar/assets`; rostros reales SOLO por biblioteca).
- first_frame/last_frame exigen size `adaptive`; con video_urls/audio_urls se convierten en reference_image. edit: ≥1 video, duration -1 u omitido. extend: ≥1 video.
- Imagen: jpeg png webp bmp tiff gif heic heif, 300–6000 px, proporción 0.4–2.5, <30 MB. Video: mp4/mov, H.264/H.265, 24–60 fps, ≤200 MB. Audio: wav/mp3, ≤15 MB.
- Cobro por segundos × resolución; con video de referencia suma segundos de entrada (≤30). Resultado: `expires_at` "solo por compatibilidad" (URL re-alojada de larga vida).

### Seedance 2.5 Flash · `seedance-2-5-flash` (alias `doubao-seedance-2-5-flash`; con punto NO existe) (.../videos/seedance-2-5-flash/generation.md)
Igual que 2.5 salvo: `resolution` solo 480p/720p; imágenes ≤10 (image_urls + image_with_roles); videos ≤5; audios ≤5; sin `draft`/`draft_task_id` (400); añade `web_search` boolean. Tarifa con video de referencia usa el nivel "token-input". La ficha no menciona `expires_at`; "descarga y guarda pronto".

### Muse Video 2.0 Ext · `muse-video-2-ext` (alias `muse-video-ext`) (.../videos/muse-video-ext/generation.md)
`prompt` (obligatorio siempre; la ficha dice chino o inglés), `generation_type`/`video_mode` (text_to_video|t2v, frame|first_frame [exactamente 1 imagen], first_last|transition [≥2], frames, image_to_video|i2v, reference|r2v [≥1 adjunto; admite solo audio o PDF], video_to_video, edit, extend; omitido = automático), `image_urls`, `image_with_roles` (NO lista los valores de `role`), `first_frame_image`, `last_frame_image`, `video_urls` (mp4 mov webm 3gp; ≤120 s c/u), `audio_urls` (mp3 wav m4a ogg flac aac), `document_urls` (PDF), `extend_from_task_id`, `aspect_ratio` (1:1 16:9 9:16 4:3 3:4 3:2 2:3 21:9; auto), `size` (compatibilidad), `n` (solo 1), `duration` (4–30; def. 10), `resolution` (720p|auto), `output_format` (solo mp4), `generate_audio` (alias with_audio/audio; def. true), `webhook`, `nsfw_check`.
- Límites globales: ≤10 adjuntos en total y 100 MiB; adjuntos no-imagen ≤40 MiB c/u. Referencias `@Image1`, `@Video1`, `@Audio1`, `@File1`. Locales: subir antes (`/uploads/images|videos|audios`).
- `Idempotency-Key` recomendada (1–191 ASCII). Con cabecera `X-APIMart-Response-Version: 2026-07-27` el POST devuelve 202 con `data.id` y `data.poll_url`. Sondeo 5–10 s, sin consultas simultáneas de la misma tarea.
- NO dice: formatos/tamaños de imagen, roles válidos, combinaciones prohibidas entre `image_urls` y `first_frame_image`, precios.

### Kling V4 · `kling-v4` (.../videos/kling-v4/generation.md)
`prompt` (opcional solo en imagen→video), `duration` (3–30; def. 5), `resolution` (720p|1080p; def. 720p; sin `mode`), `aspect_ratio` (16:9 9:16 1:1 21:9; `auto` solo en referencias; texto def. 16:9; en imagen→video sigue el primer fotograma), `image_urls` (imagen→video: 1.ª inicio, 2.ª fin, máx. 2; referencias/edición: ≤10), `image_with_roles` (first_frame ×1, last_frame, keyframe/middle_frame ≤8, reference_image), `first_frame_image`, `last_frame_image`, `video_urls` (≤5, ≤30 s usados), `video_url` (edit/extend), `audio_urls` (≤3, 5–30 s c/u), imágenes+videos+audios ≤15 en total, `omni_reference_task_type` (auto|reference|edit|extend), `audio_setting` (origin|auto), `nsfw_check`.
- Audio de salida: siempre estéreo; no se apaga (`audio:false` da 400).
- **Consulta distinta:** `GET /v1/videos/generations/{task_id}`. La ficha NO muestra la respuesta de creación ni la ruta del video (se asume la común; verificar).
- Cobro por segundo y resolución; edición y referencias con video: salida + max(salida, entrada) (entrada redondeada hacia arriba, tope 30 s). Formatos/tamaños de archivo no indicados.
- Variantes no habilitadas: `kling-v4-flash` (consulta `/v1/tasks`; 720p, 3–20 s, 1 imagen, sin audio de entrada, medios ≥300 px / video 700–4553 px) y `kling-v4.5-preview` (3–45 s, 480p|1080p, solo texto/imagen; error 403 `model_price_not_configured`).

### Veo 3.1
- Lite `veo3.1-lite` (alias `-ext`): solo texto, 8 s, 16:9|9:16, 720p/1080p/4k, `enable_gif`; sin campos de imagen ni audio documentados. URLs 24 h.
- Oficial (.../videos/veo3/generation-official.md): `veo3.1-fast-official` y `veo3.1-quality-official` (NO figuran `veo3.1` ni `veo3.1-fast`). `prompt` (inglés), `negative_prompt`, `duration` (4|6|8 como número; def. 8), `aspect_ratio` (16:9|9:16), `resolution` (720p|1080p|4K), `first_frame_image` (URL pública sin anti-hotlink), `last_frame_image` (solo con el primero), `seed`, `sample_count` (1–4), `generate_audio` (def. false), `person_generation` (allow_adult|disallow), `resize_mode` (pad|crop), `enhance_prompt` (solo true). Sin referencias de imagen/video/audio. Ruta del video no indicada.

### Subida de imágenes (.../uploads/images.md)
`POST /v1/uploads/images?retention_days=3|7|15|30`, multipart campo `file`, JPEG/PNG/GIF/WebP, ≤30 MB (40 MP). Respuesta en la raíz: `url`, `expires_at` (Unix; después 404). 3 días gratis dentro de una cuota compartida con video/audio; 7/15/30 cobran. 1000 solicitudes por clave cada 60 s. Las páginas de subida de video y audio no se han leído.

## Video: qué falta verificar en real, por modelo (Etapa 2, 2026-12-19)

La Etapa 2 corre solo con el simulador; ninguno de estos puntos se ha probado contra APIMart. Lo que la ficha no dice se trata como no admitido (422 antes de reservar).

- **Todos:** unidad y moneda de `cost`/`credits_cost`; tarifas por segundo y resolución (hoy sin tarifa = costo desconocido con cota manual); cadencia de sondeo; hosts del CDN de resultados (anti-SSRF) y redirecciones; subida de referencias (`uploads/images` leída; `uploads/videos` y `uploads/audios` sin leer) o URL pública firmada; `Idempotency-Key` remota.
- **Seedance 2.5 / Flash:** imágenes con rostros reales solo por biblioteca `asset://`; formato real de `image_with_roles`; duración `-1` (se reservan 30 s); alias `seedance-2-5-flash`. Flash no menciona `expires_at`.
- **Muse Video 2.0 Ext:** valores válidos de `role` en `image_with_roles`; combinaciones prohibidas entre `image_urls` y `first_frame_image`; formatos y tamaños de imagen; precios; versión de respuesta 202 (`X-APIMart-Response-Version`).
- **Kling V4:** respuesta de creación y ruta del video no documentadas (se asume la común); consulta distinta (`GET /v1/videos/generations/{task_id}`); formatos y tamaños de archivo; `keyframe` fuera de esta etapa.
- **Veo 3.1 (Fast/Quality oficial):** ruta del resultado de video no documentada; `sample_count`; URL pública de `first_frame_image` sin anti-hotlink.

## Validación real de imagen (2026-12-19, Tarea 12)

Modelo `gpt-image-2-official`, 2 tareas reales con clave dedicada (ver PROGRESO.md):
- `POST /v1/images/generations` aceptado; `GET /v1/tasks/{id}` devuelve `status`, `progress`, `cost`, `credits_cost`, `billing_status` (`settled`), `usage` (tokens) y `result.images[].url[]`.
- **Host del CDN de resultados: `getapib.org`** (`/image/…png`, sin query). `expires_at` ≈ 3 días; el panel indica 72 h de retención.
- **Unidad:** `credits_cost` coincide con «Precio (Credits)» del panel; `cost` = `credits_cost` ÷ 10. Facturación: 100 créditos = 10 USD ⇒ 1 crédito = 0.10 USD (lista, sin descuentos) ⇒ `APIMART_COST_UNIT=credits`, `APIMART_CREDIT_USD=0.1`.
- Costos observados: texto→imagen 0.04776 créditos; con 1 referencia 0.2394 créditos (≈0.024 USD).
- Subida de referencias (`uploads/images` + `image_urls`) funciona.
- `remoteIdVerified: true` para `gpt-image-2-official` en `catalog.mjs` desde 2026-12-21 (Paso 5): ya se cotiza en modo real sin `APIMART_UNVERIFIED_OK`.
- Sin validar: forma de tarea `failed`, reembolso en fallo, respeto de `Idempotency-Key`.
- El Playground del panel puede usar la misma clave y gastar su cuota.
