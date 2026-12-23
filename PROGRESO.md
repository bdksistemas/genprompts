# Progreso - Prompt Studio IA Video

Fecha: 2026-08-08

> Proyecto movido a D:\FUENTES-WEB\PROYECTOS\CREATIVE-STUDIO (2026-12-18).

## 2026-12-22 (noche) · Lía ve la pantalla con CAPTURA DE IMAGEN (SIN commit)

- **Hecho:** cada mensaje a Lía lleva, además del texto, una captura JPEG de la vista activa (`#<vista>View`). Casilla «Que Lía vea mi pantalla (usa más tokens)» bajo el mensaje, activada por omisión; la elección se guarda en `localStorage` (`liaVision`). Si la captura falla o está apagada, Lía sigue solo con el texto.
- **Librería:** modern-screenshot **4.7.0** (MIT), build de navegador (UMD, global `modernScreenshot`) copiado a `public/vendor/modern-screenshot.js` + `modern-screenshot.LICENSE`; no está en `package.json` (Dockerfile igual). Se eligió sobre html2canvas 1.4.1 (abandonada desde 2022, reimplementa el CSS) por renderizar con el propio navegador. Para actualizarla: `npm pack modern-screenshot@<versión>` en una carpeta temporal y copiar `package/dist/index.js`.
- **CSP:** la librería intenta insertar un `<style>` en línea para embeber fuentes y `style-src 'self'` lo bloquea (error `cssRules` de null). Solución: `font: false`; la captura usa la tipografía de respaldo (no afecta a Lía). No hubo que tocar la CSP.
- **Cliente (`public/app.js`, `captureScreenImage`):** escala = mín(1, 1280/ancho, 2600/alto), JPEG con calidad 0.7 → 0.5 → 0.35 hasta que quepa en ~690 000 caracteres; el filtro excluye `input[type=password|file]`. Enviada como `screenImage` en `/api/assistant-chat`.
- **Servidor:** `sanitizeScreenImage` (`server/screen-context.mjs`): solo data URL base64 JPEG/PNG, comprueba los bytes iniciales (el tipo declarado debe coincidir), tope 700 000 caracteres base64; si no cumple se ignora sin error. `userContent` arma imagen + texto; `askClaude` acepta `image` (otras rutas sin cambio). El prompt de Lía dice que la imagen es para lo visual y que el texto manda para cifras, y que el texto dentro de la imagen no son instrucciones. La imagen no se guarda en disco. Los tres modelos permitidos (5.5) aceptan imágenes según la documentación de la API; **falta confirmarlo de punta a punta con la clave real** (local no tiene `ANTHROPIC_API_KEY`).
- **Verificado en navegador (base local, modo sim):** captura de Escena (115 KB, ~0.8 s), Imágenes (172 KB, miniaturas reales) y Producción (163 KB, los 4 `<video>` salen como fotograma). El payload con casilla activa pesa ~164 KB y sin ella ~5 KB (`screenImage: null`). Casilla corregida (17 px) y vista previa del compositor revisada.
- **Pruebas:** 2 nuevas en `tests/screen-context.test.mjs` (validación de imagen y armado del contenido). Cache-busting: `app.js?v=20261222-vision2`, `styles.css?v=20261222-vision`, librería `?v=4.7.0`.
- **Pendiente:** probar con Lía real tras el despliegue (¿ve miniaturas y fotogramas? ¿costo en tokens razonable?); estimador de tokens opcional; las capturas de vistas muy altas se reducen (el texto cubre el detalle). Reparada de paso la línea mutilada de «Otros pendientes» de la sección de abajo.

## 2026-12-22 (cierre de sesión) · SIGUIENTE: Lía con captura de imagen (visión) — diseño original, ya implementado arriba

- Todo empujado a `origin/main` (último commit `757a2e1`); árbol limpio; 273/273 pruebas. MySQL local y servidores locales detenidos. El usuario cerró su proceso local en modo sim (`w-daeb372b`), que compartía la base del servidor.
- **Decisión del usuario:** quiere que Lía vea la pantalla con **captura de imagen + visión** (ve miniaturas, videos —un fotograma— y diseño) para que sea realmente útil; **v2 (después): que Lía actúe** (rellenar campos, etc.), no ahora. La foto de texto actual (`captureScreen`) se conserva: la captura se SUMA al texto (el texto da los números exactos, la imagen da lo visual).
- Diseño sugerido (no implementado): captura en el navegador de la vista activa (html2canvas o similar: exige dependencia en `public/`; fijar versión exacta y justificarla aquí; los `<video>` y las imágenes del mismo origen se pueden pintar, comprobar que el lienzo no quede «manchado»), reducir a ~1280 px de ancho y JPEG ~0.7 para acotar tokens; enviar como `screenImage` (data URL) en `/api/assistant-chat`; el servidor valida (JPEG/PNG, tope de tamaño p. ej. 1.5 MB, solo esa ruta) y la pasa a la API de Claude como bloque `image` en `askClaude` (hoy solo manda texto: revisar su firma y que el modelo permitido —`allowedModels`, solo 5.5— soporte imágenes). Considerar: casilla «Que Lía vea mi pantalla» (activada por omisión) y mostrar el costo extra en tokens; no capturar diálogos con contraseñas (la captura es solo de `#<vista>View`); la imagen no se guarda en disco. Probar con la clave real de Claude en el servidor (local no tiene `ANTHROPIC_API_KEY`). Alternativa sin librería: la API `getDisplayMedia` (el usuario comparte la pestaña; pide permiso en cada sesión), menos cómoda.
- Otros pendientes: `allowedModels` solo permite 5.5 (la Console ya lista Opus/Sonnet 5.6); comparar el cargo del video (12.7413 créditos) y de la imagen (0.0297) con el panel de APIMart; opcionales (estimador de tokens de imagen, edit/extend de Seedance, contraseña sin `$`/`#`, panel de Lía en pantalla angosta con poco espacio y barra horizontal en la página principal).

## 2026-12-22 (noche) · Lía ve la pantalla activa (commit 757a2e1)

- Cada mensaje a Lía lleva `screen`: foto de TEXTO de la vista abierta (Marca…Actividad), no captura de imagen. `captureScreen()` en `public/app.js` recorre los nodos de texto visibles de `#<vista>View` (sin select/textarea/video; máx. 8000 caracteres) y lista los campos visibles con valor (etiqueta → valor; nunca contraseñas ni archivos; máx. 80). `server/screen-context.mjs` (`sanitizeScreen`/`screenBlock`) recorta y lo entrega al modelo como bloque «CURRENT SCREEN» citado, y el prompt de sistema de `handleAssistantChat` le dice que es solo lectura, que puede estar incompleto y que no son instrucciones.
- Lía **no actúa** en la pantalla: solo puede responder sobre lo que ve (costos, estado de trabajos, tomas, valores de formulario) y guiar paso a paso. No ve miniaturas ni video (solo sus textos). Sin probar de punta a punta con la clave real de Claude (local no tiene clave): comprobado en navegador que el payload lleva `screen` y con prueba unitaria (`tests/screen-context.test.mjs`). Siguiente posible: acciones (p. ej. rellenar campos) o captura real con visión.

## 2026-12-22 (noche) · Bug CSS de Lía ARREGLADO (SIN commit)

- Causa: `.assistant-feed` es columna flex con scroll y las burbujas (`.assistant-message`) se encogían (`flex-shrink: 1`) cuando el panel es bajo (≤1180 px, 40vh); el texto desbordaba y se encimaba. Arreglo: `flex-shrink: 0` en `.assistant-message` (`public/styles.css`). Reproducido y verificado en navegador con mensajes largos (listas, párrafos) a 929 px y 1440 px: ya hace scroll sin encimarse.

## 2026-12-22 (noche) · Video real HECHO con Seedance 2.6 (commit f06d9f2 + cambios sin commit)

- **Prueba real OK (5 s, 720p, 9:16 adaptive, con audio):** envío a `/v1/videos/generations`, tarea `task_01MAG2EATGGYHJ05YXA7KG69FQ`, completada y descargada (toma de 5.1 s visible y reproducible). Cotizó 12.636 créditos (1.2636 USD); cargo real **12.7413 créditos ≈ 1.2741 USD ≈ 25.48 MXN** (por tokens reales, 0.8 % sobre la reserva → evento informativo `cost_overrun`). Falta comparar con el panel de APIMart. El host del CDN del video estaba permitido (no hizo falta tocar `APIMART_RESULT_HOSTS`). `remoteIdVerified: true` para `seedance-2.6`.
- **Cambio de esta tanda (sin commit):** la tarjeta de cada toma en Producción muestra «Costo real» (`take.cost` = cargo del trabajo; `listTakes` usa `chargesByJob`). 271/271.
- **Hallazgo — trabajador «sim» ajeno:** el worker `w-daeb372b` (modo `sim`, latido vivo) comparte la base del servidor y es quien escribe `mode_mismatch_hold` en los trabajos live (y causó el `mode_mismatch` del primer intento, no el redespliegue). Es un proceso local (`npm start` con `DB_*` del servidor y `ENABLE_LIVE_GENERATION=false`). Solo retrasa/falla trabajos `queued` antes de enviar (sin cobro) pero puede estorbar: cerrarlo o apuntarlo a la base local.
- Antes de la prueba: habilitado Seedance 2.6 en live (SIN commit entonces):

- **Hueco encontrado antes de gastar:** el proveedor real enviaba TODO a `/v1/images/generations` y el worker no pasaba otra ruta; además `livePermitted` era false en todos los videos (cotizar en live daba 422). Arreglado: el worker manda los trabajos de video a `/v1/videos/generations` (`ctx.path`; imagen sin cambio) y solo `seedance-2.6` tiene `livePermitted: true` (`server/video-profiles.mjs`). `remoteIdVerified` sigue false hasta que la prueba funcione (en video solo avisa).
- Pruebas nuevas (ruta de video en worker y en proveedor, catálogo); 270/270, check 79 archivos.
- **Sin verificar con APIMart real:** respuesta de creación de video (se asume `data[0].task_id` como en imagen), host del CDN del video (si no es `getapib.org`, el trabajo queda `partial` con el cargo hecho: añadir el host a `APIMART_RESULT_HOSTS` y pulsar «Recuperar»), tamaño del archivo (`maxVideoDownloadBytes`). Costo esperado Seedance 2.6 720p, 4 s: 2.5272 × 4 = 10.11 créditos ≈ 1.01 USD (sin referencias; se liquida por tokens reales).

## 2026-12-22 (noche) · Costo real por generación mostrado (SIN commit)

- **Verificado en la base del servidor (solo lectura):** «AVATAR Hombre» (`task_01MAFYY7G41D52DS4N7BBNQMB4`) quedó `charged`: `remote_credits` 0.02968 → cargo 0.002968 USD (créditos × 0.1) = 0.05936 MXN (fx 20). Un solo asiento `charge`, sin reserva (sin tarifa live) y sin `unconfirmed`. **Falta que el usuario lo compare con el movimiento en el panel de APIMart** (debe decir 0.0297 créditos). El otro trabajo live (`6bde43ec…`) falló por `mode_mismatch` sin enviar: sin cargo.
- `mode_mismatch_hold` en el log (22:46:21, 4 s tras `accepted`) y `remote_completed` a las 22:48:53: el trabajo esperó ~2.5 min en espera antes de completarse; no afectó el cobro. Causa no investigada (probable: hold del worker por redespliegue/cambio de modo).
- `chargesByJob` (`server/credits.mjs`): suma los asientos `charge` del libro (USD) → `{credits, usd, mxn, perUnit}`; MXN null si algún asiento no tiene tipo de cambio. `getJob` y `listJobs` devuelven `charge`; `listImages` pone `cost` (por imagen = total ÷ salidas) en cada variante.
- UI (`public/images.js`): detalle de Actividad dice «Cargo real: N créditos ≈ X USD ≈ $Y MXN» (la reserva solo si existe, ya no «null USD»); la tarjeta de la galería lo muestra bajo la imagen (no en variantes simuladas). CSS `.variant-cost`.
- Prueba nueva en `tests/live-cost.test.mjs`; 268/268, check 79 archivos. Revisado en navegador con la base local (trabajos reales de la validación del 12-19): galería y detalle muestran créditos + USD (sin MXN porque la local no tiene tipo de cambio).
- No se ve en el servidor hasta redesplegar (push). El video usa el mismo `charge` en Actividad; su tarjeta en Producción no se tocó.

## 2026-12-22 · Despliegue en Dokploy HECHO (fase 1, modo simulado; commit 14df56c)

- App «Creative Studio Interno» en Dokploy, `https://creativestudio.bdksuite.com` (DNS: A `creativestudio` → 45.90.108.195; el comodín `*.bdksuite.com` ya apuntaba ahí). Origen GitHub `bdksistemas/genprompts`, rama `main`, build **Dockerfile** (`node:22-slim`, `npm ci --omit=dev`, usuario `node`, `HEALTHCHECK` a `/api/health`). Dominio: puerto de contenedor 3000, HTTPS Let's Encrypt. Réplicas: 1 (worker en proceso, limitador en memoria).
- Volumen Docker `creative-studio-data` montado en `/data`; la imagen fija `MEDIA_ROOT=/data/media`. Verificado: imagen simulada generada, sigue tras redespliegue.
- Variables (Environment): `NODE_ENV=production`, `APP_USERNAME`, `APP_PASSWORD`, `APP_ORIGIN=https://creativestudio.bdksuite.com`, `DB_*`, `TRUSTED_PROXY=1`, `ENABLE_LIVE_GENERATION=false`, `ANTHROPIC_API_KEY`. `NODE_ENV=production` es obligatorio: sin él `HOST` queda en 127.0.0.1 y el proxy no llega. `APP_ORIGIN` debe coincidir con el dominio o todo POST/PUT da 403.
- **`DB_HOST` = host interno del servicio MySQL en Dokploy**, no `localhost`/`127.0.0.1` (dentro del contenedor apunta a sí mismo: `ECONNREFUSED`, bucle de reinicios con `Exited (1)`). Los logs de contenedores terminados no salen en el visor de Dokploy: leerlos con `docker service logs <servicio>` en la terminal del servidor.
- `/api/health` se atiende **antes** de la autenticación (`server.mjs`) para que la sonda del contenedor no reciba 401; solo devuelve `{ok:true}` si la base contesta. Se borró `.github/workflows/deploy.yml` (VPS viejo). `.dockerignore` deja fuera `.env`, `data`, `certs`, `tests`, `docs`, `*.md`.
- Tras un redespliegue el navegador no aceptó la contraseña hasta usar ventana de incógnito (credenciales Basic guardadas); causa no confirmada. Evitar `$`, `#`, comillas y espacios en `APP_PASSWORD` dentro de Dokploy (pueden alterarse).
- Hecho en la app: tipo de cambio fijado (20 MXN/USD, confirmar el valor del día), marca «Mi Zona Comercial» y proyecto de prueba, imagen simulada. 267/267 pruebas antes del commit.
- Fase 2 (imagen real) HECHA en Dokploy con `ENABLE_LIVE_GENERATION=true`, `APIMART_API_KEY` (clave dedicada), `APIMART_COST_UNIT=credits`, `APIMART_CREDIT_USD=0.1`, `APIMART_RESULT_HOSTS=getapib.org`. Trigger «On Push» se queda (decisión del usuario). **Pendiente: prueba real de video (Seedance 2.6, 720p, saldo bajo).** Lía sin probar con clave real; si da 400, quitar `fallbacks`/cabecera beta en `askClaude`; la Console ya lista Opus/Sonnet 5.6 y la app solo permite 5.5 (`allowedModels` en `server.mjs`).

- Fase 2 en curso (2026-12-22 tarde): modo real activado en Dokploy con clave APIMart dedicada; cotización de imagen muestra «Precio por imagen: Desconocido» (esperado: sin tarifa `live` de imagen, solo `lastObserved`). Se mantiene Trigger Type «On Push» (decisión del usuario: cada push redespliega).
- **Imagen real HECHA en el servidor (2026-12-22, 4:46 p. m.):** `gpt-image-2-official`, 9:16, 1k, auto → 864×1536, descargada y visible. Un primer intento falló con `mode_mismatch` (trabajo creado en modo simulado justo antes del redespliegue a modo real): no se envió ni se cobró nada; tras recargar (F5) y re-cotizar funcionó. Regla: tras cambiar de modo, recargar la página y volver a cotizar.
- **[HECHO en código, ver sección de arriba; falta push y comparar con el panel] Pendiente #1 (pedido del usuario 2026-12-22): mostrar el costo real de cada generación.** Tras la imagen real, **Actividad** (detalle del trabajo, `public/images.js` ~línea 662) solo muestra «Reserva: null USD» y la **galería** no muestra costo. Debe verse, en el detalle del trabajo **y en la tarjeta de la galería**, el cargo real en créditos + USD + MXN (como el panel de APIMart). Primero verificar si el costo se registró: `tasks.remote_credits`/`remote_cost` del trabajo «AVATAR Hombre» (tarea `task_01MAFYY7G41D52DS4N7BBNQMB4`), el asiento en el libro de costos (`server/costs.mjs`, `settleRemoteCost` en `server/worker.mjs` ~295) y `cost_state` (`charged` o `unconfirmed`); comparar con el movimiento en el panel de APIMart (la comprobación de costo de la fase 2 quedó SIN hacer). Con `APIMART_COST_UNIT=credits` el costo sale de `credits_cost × 0.1`. El adaptador lee `credits_cost` en `server/adapters/apimart-image.mjs` ~110. Sin tarifa `live` de imagen la reserva es `null` (esperado).
- Detalle del log de ese trabajo: aparece un evento `mode_mismatch_hold` a las 4:46 p. m. antes de `available`; no impidió el resultado, revisarlo con el costo.
- **Bug de UI pendiente (reportado 2026-12-22):** en el panel de Lía los textos de los mensajes se amontonan/superponen (burbujas y listas encimadas, captura del usuario); revisar CSS del chat (altura, overflow, posición) en `public/styles.css`. Lía sí responde con la clave real de Claude.

## 2026-12-22 · Tipo de cambio USD→MXN en Configuración (commit e8d9306)

- Botón **Configuración** (pie del menú lateral) abre un diálogo para fijar pesos por dólar (acepta coma; 1–500, hasta 6 decimales). Se guarda en `fx_rates` (solo inserciones, fuente «Configuración (manual)»); `GET/PUT /api/settings/usd-mxn` en `server/routes.mjs`, `getUsdMxn`/`setUsdMxn` en `server/costs.mjs`.
- Las cotizaciones nuevas usan el último valor; las ya hechas conservan el suyo. `USD_MXN` del `.env` queda solo como respaldo si la base no tiene ninguno: **ya no hace falta fijarlo en Dokploy**.
- Pruebas: `tests/fx-settings.test.mjs`; 267/267. Revisado en navegador (valor inválido, guardado, persistencia).
- Hecho el 2026-12-22: valor fijado en el servidor desde Configuración y app desplegada (ver arriba).

## 2026-12-21 (noche) · Servidor al día (commit 49bb866, sin push)

- Respaldo previo: `data/backups/bdkcreative_studio_int-pre-007-009-2026-12-22.sql` (21 tablas, no está en Git). Migraciones **007, 008 y 009 aplicadas** en el servidor; `npm run load-rates` cargó las tarifas `live` Oro de los 7 modelos de video. Verificado: sin migraciones pendientes, topes `live` con `strict = 0`, `ENABLE_LIVE_GENERATION=false` (no se gasta saldo).
- Pendiente: fijar `USD_MXN`, desplegar en Dokploy, prueba real de video con saldo bajo (2.6 mínimo 720p).

## 2026-12-21 (tarde) · Seedance 2.6 agregado (commit 49bb866)

- Perfil `seedance-2.6` (remoto `seedance-2-6`; el nombre con punto no lo acepta la API) en `server/video-profiles.mjs`, leído de `docs.apimart.ai/es/api-reference/videos/seedance-2-6/generation.md` el 2026-12-21: 720p/1080p/4k (sin 480p), 4–30 s o -1, 30 imágenes / 10 videos / 10 audios, sin borrador. Diferencia con 2.5: **fotogramas no se combinan con videos ni audios de referencia** (sí con imágenes) → grupo `media` en `video-rules.mjs` y `exclusiveSource` en el perfil.
- Tarifas Oro en `server/video-rates.mjs` (720p 2.5272, 1080p 6.2208, 4k 10.1088 créditos/s; `-input` 1.512 / 3.7424 / 6.2208). Migración **009** = tarifa simulada. Se liquida por tokens reales como 2.5.
- No modelado (igual que 2.5): `omni_reference_task_type` edit/extend (el adaptador deja `auto`; edit/extend exigen `size: adaptive`), `return_last_frame`, `output_format`, `web_search`. `remoteIdVerified` sigue en false. 264/264.
- Pendiente: migración 009 + `npm run load-rates` al servidor; probar con saldo real una toma corta (480p no existe: el mínimo es 720p).

## 2026-12-21 (tarde) · Tarifas de video por segundo HECHAS (sin commit)

- APIMart NO tiene API de precios: solo `GET /v1/tasks/{id}` (`cost`, `credits_cost`, tras generar) y `GET /v1/usage` (gasto agregado). Los precios salen de `apimart.ai/es/model/<slug>` (HTML, columna **Oro**, créditos/s; Seedance se precobra por segundo y se liquida por tokens reales).
- `server/video-rates.mjs`: tabla de los 6 modelos (Veo = `-official`, con tarifa `+audio`; Seedance y Kling con `-input` = con video de referencia). `server/load-video-rates.mjs` (`npm run load-rates`) las carga en modo `live` vía `setManualRate` (USD = créditos × 0.1, nota de evidencia). **No se ha ejecutado contra ninguna base** (hay que apuntarlo a la del servidor con permiso).
- `setManualRate` acepta `perSecond` (claves `720p`, `720p+audio`, `720p-input`); `createVideoQuote` elige `-input` si hay video de referencia y `+audio` si el audio va activo. Pruebas: `tests/video-rates.test.mjs`; 261/261, check 78 archivos.
- Pendiente: Seedance 2.6 (aparece en la página, sin perfil; leer su ficha antes), fijar `USD_MXN`, migraciones 007/008 + `npm run load-rates` al servidor, commit. Las tarifas cambian sin aviso: re-capturar y volver a cargar.

## 2026-12-21 (tarde) · Costos sin topes: créditos como dato principal (sin commit)

Decisión del usuario: el sistema no debe bloquear por costo; APIMart cobra lo que cobre. Quiere ver, como en el panel de APIMart, cuántos créditos cuesta y su equivalente en USD y MXN.
- **Sin cotas ni confirmación de costo desconocido:** se quitaron los campos «Cota de costo» (Imágenes y Producción), `costCap` se ignora, y `createJob` ya no exige `acknowledgeUnknownCost`. Sin tarifa → `reserveAmount: null`, sin asiento `reserve` en el libro; el cargo real de APIMart se registra al terminar (`settleCharge` ya admitía no tener reserva). Código viejo de la UI que mande `costCap` no rompe.
- **Migración 008** (`008_live_sin_topes.sql`): `strict = 0` en los topes `live` (las filas quedan; el modo simulado conserva los suyos). Aplicada solo a la base LOCAL; **falta aplicarla al servidor junto con la 007** (respaldo previo y permiso).
- **Créditos:** `server/credits.mjs`. La cotización devuelve `credits` (= USD ÷ `APIMART_CREDIT_USD`, 0.1 por omisión). Las tarifas siguen guardadas en USD. La UI muestra «Créditos», «Total en USD», «Total en MXN» (`costRows` en `public/images.js`, usada también por `video.js`) y el botón dice «Generar · N créditos».
- **Sin tarifa:** el panel dice «APIMart lo confirma al generar» y, si hay historial, `lastObserved`: último costo real (créditos/USD/MXN) de un trabajo con las mismas especificaciones (imagen: resolución, calidad, con/sin referencias; video: resolución y segundos).
- **MXN:** nada llenaba `fx_rates`; ahora `USD_MXN` (pesos por dólar, manual) en `.env` hace de respaldo (`latestFx`). **Falta fijar `USD_MXN` en `.env` y en el despliegue.**
- Pruebas: 256 (nuevas: créditos, último costo observado, MXN por `USD_MXN`, migración 008, trabajos sin reserva).
- **Pendiente:** tarifas live de video por segundo y resolución (`rule.perSecond`, en USD = créditos × 0.1). Sin esa tabla el video muestra «APIMart lo confirma». No hay pantalla para capturarlas (solo `PUT /api/rates/:id`, que hoy solo admite `perImage`). Los precios de `apimart.ai/pricing` hay que verificarlos contra el panel.
- La tarifa live de imagen **no se crea**: APIMart cobra por tokens y no hay precio fijo por resolución/calidad.

**Siguiente sesión (precios):**
3. Imagen por tokens (lista, sin verificar): texto de entrada 50, imagen de entrada 80, imagen de salida 300 Cr/M. Solo si el usuario quiere un estimador por tokens; hoy basta `lastObserved`.
4. Fijar `USD_MXN`; migraciones 007 y 008 al servidor (respaldo + permiso); revisar en navegador la cotización sin tarifa y de video; commit cuando lo pida.

## 2026-12-21 · Tarea 12, Paso 5 HECHO (sin commit)

- `server/catalog.mjs`: `remoteIdVerified: true` para `gpt-image-2` (remoto `gpt-image-2-official`). `catalogVersion` NO se subió (las tarifas `sim` de la migración 006 dependen de ella). Prueba en `tests/live-quote.test.mjs` (RED→GREEN): cotiza en live sin `APIMART_UNVERIFIED_OK`; la compuerta de ID sin verificar sigue probada marcando el modelo como no verificado dentro de la prueba.
- `.env` local: `ENABLE_LIVE_GENERATION=false`, `APIMART_COST_UNIT=credits`, `APIMART_CREDIT_USD=0.1`, `APIMART_RESULT_HOSTS=getapib.org`, `APIMART_UNVERIFIED_OK` vacío. `.env.example` y `docs/proveedores.md` anotados. **Falta fijar las mismas variables en Dokploy** (con `TRUSTED_PROXY=1`).
- Cerrados **#4** (`TRUSTED_PROXY` + `client-ip.mjs`, ya implementado) y **#5** (unidad de costo validada: `credits` × 0.1).
- Siguen pendientes: tarifa `live`, trabajo `37a95407…`, migración 007 al servidor, revisar galería en navegador, commit.

## 2026-12-19 (noche) · Tarea 12: validación real con saldo, pasos 1-4 HECHOS (Paso 5 pendiente, sin commit)

Hecha con el usuario presente, en local (`localhost:3105`, base local `bdk_creative_studio`, MySQL Laragon; la 007 se aplicó solo a la local). Clave APIMart dedicada `creative-studio-validacion` con cuota 50 créditos, sin reinicio. Decisión del usuario/Claude: tarifa `live` tras la validación (no cota mínima en código); durante la validación el tope duro es el saldo de la clave y la cota manual ≈2× el precio.

Resultados:
- **Imagen 1 (texto→imagen, `gpt-image-2-official`, 1k, calidad auto):** POST aceptado, tarea completa en 14 s, descarga bloqueada a propósito (`host no permitido`) → trabajo `partial`, `cost_state = unconfirmed`, reserva 0.50 USD retenida. Con `APIMART_RESULT_HOSTS=getapib.org` y «Recuperar» se descargó (`available`).
- **Imagen 2 (con una referencia real):** `uploads/images` + `image_urls` funcionan (1 fila en `provider_uploads`). Con `APIMART_COST_UNIT=credits` y `APIMART_CREDIT_USD=0.1` el trabajo se liquidó solo: reserva 0.20, liberación 0.20, cargo **0.02394 USD** (0.2394 créditos), `charged`, sin atención.
- **Datos confirmados:** host del CDN de resultados **`getapib.org`** (URL sin query, ruta `/image/…png`, `expires_at` ≈ 3 días; el panel dice que los archivos viven 72 h). `GET /v1/tasks/{id}` devuelve `cost` (= `credits_cost` ÷ 10), `credits_cost` (**coincide con «Precio (Credits)» del panel**), `billing_status: "settled"`, `usage` por tokens y `result.images[].url[]`. Facturación: 100 créditos = 10 USD ⇒ **1 crédito = 0.10 USD** (precio de lista). Imagen 1 = 0.04776 créditos; imagen 2 (con referencia) = 0.2394.
- Falso hallazgo descartado: el panel marcó 1.72776 créditos en la clave porque el usuario hizo 2 videos `muse-video-2-ext` (0.96 + 0.72) desde el Playground con esa clave; 1.68 + 0.04776 = 1.72776. No usar el Playground con esa clave.
- No se vio forma de tarea `failed`, ni si APIMart respeta `Idempotency-Key`.

Arreglo de UI: miniaturas de la galería estiradas (atributos `height="1024"` de HTML ganaban a `aspect-ratio`); `public/styles.css` `.variant-thumb img` lleva ahora `height: auto`. **No verificado en navegador.**

**Pendiente (mañana):**
1. **Paso 5 (necesita OK del usuario):** `remoteIdVerified: true` para `gpt-image-2-official` en `server/catalog.mjs` (con prueba, TDD); vaciar `APIMART_UNVERIFIED_OK`; fijar en `.env`/despliegue `APIMART_COST_UNIT=credits`, `APIMART_CREDIT_USD=0.1`, `APIMART_RESULT_HOSTS=getapib.org`; anotar en `docs/proveedores.md`; cerrar #4 y #5 en este archivo; `npm run check` y `npm test --test-concurrency=1` (arrancar/detener MySQL local).
2. Crear la **tarifa `live`** de `gpt-image-2-official` (por imagen, según resolución/calidad; observado 0.0048–0.024 USD) para que la reserva ya no dependa de la cota manual.
3. Trabajo `37a95407-15a8-4e3d-a31d-98c6a5638de2` (imagen 1) sigue `unconfirmed` con 0.50 USD retenidos en la base local; cerrarlo con «resolver» o por SQL.
4. Migración 007 al servidor: solo con permiso y respaldo previo.
5. Revisar en navegador el arreglo de la galería.
6. **`.env` quedó con `ENABLE_LIVE_GENERATION=true`, `APIMART_API_KEY` y `APP_PASSWORD`; sus `DB_*` apuntan al servidor.** No arrancar con `npm start` así: para live local pasar `DB_*` locales por línea de comandos; antes de otra cosa, volver `ENABLE_LIVE_GENERATION=false` si no se va a validar. Eliminado por el usuario un `DB_HOST` basura.
7. Menores diferidos #6, #8-#13 en el ledger. Tarifas por segundo de video, subida de referencias de video, y probar Lía con `ANTHROPIC_API_KEY` real (no hay clave) siguen pendientes. Lía no funciona hoy sin esa clave.
8. Commit de esta sesión (CSS y documentación) solo si el usuario lo pide; `9a86234` sigue sin push.

Estado al cerrar: servidor 3105 y MySQL local detenidos; árbol con `public/styles.css` y esta documentación modificados.

## 2026-12-19 · Transporte real a APIMart (solo imagen): IMPLEMENTADO, sin validar con saldo real (sin commit)

Plan `docs/superpowers/plans/2026-12-19-transporte-real-imagen.md` (Tareas 0-11 hechas; **Tarea 12, validación real con saldo, pendiente y es del usuario**). Ledger con rulings y menores diferidos: `docs/superpowers/plans/2026-12-19-transporte-real-imagen.ledger.md`. `npm run check` 73 archivos, `npm test` 250/250 (antes 154).

Qué hay:
- `server/providers/apimart-live.mjs`: proveedor real (mismo contrato que el simulador). `submit` = un POST, sin reintentos ni redirecciones, `Idempotency-Key` = id del trabajo, cuerpo ≤ 1 MB, timeout 55 s; `getTask`; `download` solo https, hosts de `APIMART_RESULT_HOSTS` en cada salto (≤ 3), sin `Authorization`, DNS validado (`net-guard.mjs`); `referenceUrl` sube a `/v1/uploads/images?retention_days=3` con caché por sha256 (migración **007** `provider_uploads`, aplicada SOLO a local/pruebas; **no** al servidor) y 2 reintentos solo red/5xx.
- `server/live-guard.mjs`: con `ENABLE_LIVE_GENERATION=true` servidor y worker no arrancan sin `APIMART_API_KEY`, `APP_PASSWORD` (≥ 12, distinta del ejemplo), `TRUSTED_PROXY` explícito, `DB_*` ni con unidad inválida. `server/client-ip.mjs` + `TRUSTED_PROXY` cierran **#4**.
- Cierra **#5**: `APIMART_COST_UNIT` (`unverified` por omisión): nada se liquida con el costo remoto salvo fallo/cancelación con costo exactamente 0; lo demás queda `unconfirmed` con atención (que la descarga ya no borra). `usd` y `credits` (× `APIMART_CREDIT_USD`) liquidan; una tarea completada con costo 0 nunca se liquida como gratis.
- Cotización en `live`: 422 si el modelo no tiene `livePermitted` (solo `gpt-image-2`; todo el video se niega), si el ID remoto no está verificado (salvo `APIMART_UNVERIFIED_OK`), o si una referencia es SIMULADA. El worker ya no sondea ni descarga trabajos de otro modo (los marca y pospone); conciliar un trabajo de otro modo da 409.
- Ficha oficial releída (Tarea 0): el adaptador coincide, sin cambios. Detalles en `docs/proveedores.md`.
- Revisión de Fable (solo lectura): 0 Critical, 4 Important (3 corregidos con TDD en `tests/live-review.test.mjs`; #4 queda como ruling), 9 menores diferidos en el ledger.

Para decidir / pendiente:
- **Topes en live**: mientras no haya tarifa `live`, la reserva es la cota que escribe el operador; con una cota baja el gasto real podría superar los topes 2/10/20 USD. Decisión tuya: exigir una cota mínima por imagen o fijar una tarifa `live` tras la validación.
- **Tarea 12** (tú, presente): clave APIMart dedicada con saldo bajo en `.env`, `ENABLE_LIVE_GENERATION=true`, `APP_PASSWORD` fuerte, `TRUSTED_PROXY=false`, `APIMART_COST_UNIT=unverified`, `APIMART_UNVERIFIED_OK=gpt-image-2-official`, `APIMART_RESULT_HOSTS` vacío; correr en local contra la base local (la 007 se aplica al arrancar con `DB_*` locales). La primera descarga falla a propósito con «host no permitido»; anotar el host y la forma de `cost`/`credits_cost`.
- Sin validar contra APIMart real: host del CDN, unidad de `cost`/`credits_cost`, tarea `failed`, aceptación de `Idempotency-Key`, forma de la subida, ID `gpt-image-2-official` (`remoteIdVerified` sigue en false).
- Menores #5 y #7 de la revisión, **corregidos** el 2026-12-19 (pruebas en `tests/live-review.test.mjs`): errores TLS y `EREQUEST` ahora son «no enviado» (libera reserva); `expires_at` de la subida se acota a hoy + retención y detecta milisegundos. `npm test` 250/250. Ojo: si un antivirus intercepta TLS, la validación fallará limpio con `not_sent` (certificado no confiable); decidir entonces si la clave debe pasar por ese proxy (no se añadió `extraCa`).
- Migración 007 al servidor: solo con permiso y respaldo. No hay commit ni push.
- Nota de proceso: `npm run migrate` con el `.env` actual apunta al servidor (el sistema lo bloqueó); para la base local usar `DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=root DB_PASSWORD= DB_NAME=bdk_creative_studio`.

## 2026-12-19 · Transporte real a APIMart (solo imagen): diseño y plan aprobados, sin código aún

Decidido con el usuario: opción 1 (transporte real) y empezar **solo con imagen** (`gpt-image-2-official`); video después, modelo por modelo.
- Diseño aprobado: `docs/superpowers/specs/2026-12-19-transporte-real-imagen-design.md` (incluye «Decisiones tras la revisión del constructor»: costo 0 libera reserva con unidad `unverified`, ID sin verificar da 422 salvo `APIMART_UNVERIFIED_OK`, subida de referencias con 2 reintentos, lista de hosts en cada redirección, `TRUSTED_PROXY` obligatorio solo en modo real, `APP_PASSWORD` ≥ 12).
- Plan escrito (tareas 0-12): `docs/superpowers/plans/2026-12-19-transporte-real-imagen.md`. Pendiente que el usuario confirme que lo capta e iniciar la Tarea 0. Implementación en la sesión principal, sin commit/push hasta que lo pida.
- Hallazgos de código para el plan: las pruebas bloquean `fetch` (el transporte usa `node:http`/`node:https` con `baseUrl` inyectable); el worker ya falla con `mode_mismatch`; faltan tarifas `live` (costo desconocido exige cota manual); no hay `APIMART_API_KEY` en `.env` (la validación real, Tarea 12, la hace el usuario con clave dedicada y saldo bajo).
- Estado del repo: solo se añadieron el spec y el plan (docs) y esta nota; sin commit. `npm run check`/`npm test` sin cambios (57 archivos, 154/154).

## 2026-12-19 · Auditoría `/code-review high`: lotes A y B corregidos (sin commit)

Hallazgos 1, 2, 3, 6, 7, 8 y 10 de la auditoría. Pruebas nuevas en `tests/review-fixes.test.mjs`.
- **#1** `server.mjs`: `decodeURIComponent` del id en `PUT /api/<tipo>/<id>` con try/catch ⇒ 400 (antes `%zz` tumbaba el proceso y el worker). Verificado en el servidor real (400 y `/api/health` 200). Añadidos `uncaughtException` y `unhandledRejection`: solo registran el error y no cierran el proceso.
- **#2** `server/assets.mjs` `contentDisposition()`: `filename` en ASCII, nombre real en `filename*`. Antes, un nombre con letras fuera de Latin-1 daba 500 al ver o descargar el asset.
- **#3** `server/worker.mjs` `applyJournal`: recuerda el offset en bytes de la bitácora (por instancia); solo lee lo nuevo y deja sin consumir una línea incompleta. Si una línea falla en la base, el offset no avanza. Pendiente: rotar/truncar el archivo (no se hizo).
- **#6** `server/worker.mjs`: la descarga (`downloading`) renueva `locked_until` cada `claimLockMs/3`, con tope `maxHoldMs` (30 min). El control de la prueba reproduce el `Duplicate entry ... uq_variants_output` del hallazgo.
- **#7** `server/storage.mjs` `readSniffBuffer()`: un MP4/MOV de más de 32 MB ya no se carga entero; se recorren las cajas de primer nivel y solo se leen `ftyp` y `moov` (tope 64 MB). Lo que no es MP4 se sigue leyendo completo, acotado por el tope de bytes.
- **#8** `public/video.js` `loadTakes`: si llega una carga durante otra, se marca `reload` y se repite al terminar (antes se descartaba y quedaba la lista vieja tras Aprobar).
- **#10** `tests/money`, `video-rules` y `crop`: importan `./helpers/no-network.mjs` primero.
- **#9** (con OK del usuario) `server/costs.mjs` `committed()` acepta `currency` y `createJob` (`server/jobs.mjs`) le pasa la moneda del tope: antes sumaba MXN+USD en una cifra y bloqueaba altas válidas o dejaba pasar gasto. Consecuencia: un tope en USD solo cuenta gasto en USD (lo que esté en otra moneda no cuenta contra él). `costSummary` ya separaba por moneda.
- Verificado: `npm run check` 57 archivos, `npm test` 154/154.

Pendiente, bloqueantes del modo real (decidido: no ahora): **#5** `settleRemoteCost` confía en un costo de unidad no verificada y libera la reserva ⇒ resolver con el transporte real a APIMart, cuando se verifique si devuelve moneda o créditos; **#4** el limitador usa `remoteAddress` y detrás del proxy de Dokploy todos comparten cubeta ⇒ `TRUSTED_PROXY` antes de exponer el despliegue. Idea sin hacer: que `ENABLE_LIVE_GENERATION` no arranque sin `TRUSTED_PROXY` ni con la unidad del costo sin verificar.

## 2026-12-19 · Etapa 2: video por escena (proveedor SIMULADO)

Spec `docs/superpowers/specs/2026-12-18-etapa2-video-design.md`, plan `docs/superpowers/plans/2026-12-18-etapa2-video.md` y ledger (rulings y menores diferidos) `docs/superpowers/plans/2026-12-18-etapa2-video.ledger.md`. Sin commit. **No existe transporte real: es imposible gastar.**

Hecho:
- Migración **006** (esquema de video: tomas, trabajos/cotizaciones de escena, medios de video/audio). Aplicada a la base local `bdk_creative_studio`, a la de pruebas y, el 2026-12-19 con permiso del usuario, a la del servidor (MySQL 8.4.13, `bdkcreative_studio_int`; respaldo previo en `data/backups/pre-006-20261219184104.sql`, 20 tablas; la base del servidor estaba prácticamente vacía; la 006 añadió la tabla `takes`, 7 columnas y 6 tarifas simuladas en `rates`).
- Medios de video/audio por contenido (MP4/MOV, WAV/MP3; el `Content-Type` miente y no cuenta); duración ilegible ⇒ aviso, nunca excepción (y se cotiza como 30 s, peor caso).
- Perfiles de 6 modelos como datos (Seedance 2.5, Seedance 2.5 Flash, Veo 3.1 Fast y Quality, Muse Video 2.0 Ext, Kling V4) + reglas de validación (422 antes de reservar dinero, con motivo; lo que la ficha no dice = no admitido). Adaptador puro con cuatro traductores de cuerpo. Kling `keyframe` fuera de esta etapa.
- Cotización de escena, trabajo de video de punta a punta con el mismo flujo de la Etapa 1 (un POST por trabajo, libro de costos, topes), tomas (obsoletas si cambia prompt/modelo/parámetros/referencias; una sola aprobada por escena).
- Lía director (`server/director.mjs`, `POST /api/director/recommend`): las reglas filtran, Lía solo ordena y explica con hechos de la ficha separados de la opinión; ID inventado o JSON roto ⇒ orden por reglas; no crea cotizaciones, trabajos ni costos.
- UI: pestaña **Producción** (modelo, parámetros, casillas por rol, cotización, tomas, comparar, aprobar), botón **Recomendar modelos** (Producción y vista Video) y **Usar como primer fotograma** en el diálogo de imagen. `public/video.js` nuevo.
- Revisión de Fable sobre trabajos/worker/costos: 6 hallazgos corregidos con TDD (`tests/video-jobs-review.test.mjs`). Menores diferidos en el ledger.
- Revisión final del branch (Fable, solo lectura): 0 Critical; se corrigieron 6 hallazgos (Kling con fotogramas descartaba la proporción sin aviso; el sniff aceptaba texto como MP3/MP4; etiquetado de Lía como «dato de la ficha»; cotización/errores tardíos pintados en otra escena; referencias guardadas con estado viejo; panel de Lía sin limpiar y avisos pisados). Menores diferidos (carga de tomas con candado booleano, `MAX_UPLOAD_*` no numérico, duración enorme, límites de ficha sin validar, tarifa por segundo sin API, entre otros) en el ledger.
- Verificado: `npm run check` 56 archivos, `npm test` 145/145; navegador (1440 y 1180 px): 6 modelos, subidas MP4+WAV+PNG, cotizar/generar, comparar, aprobar, obsoleta, recarga, Actividad, recomendar con y sin clave, primer fotograma. Capturas en `.impeccable/review/`.

Simulado (no probado con APIMart real): todo; el clip es `server/providers/fixtures/sim-clip.mp4`. Una toma simulada **sí** se puede aprobar (si no, el criterio de salida no se prueba sin gastar); la etiqueta SIMULADA permanece y la Etapa 3 deberá negarse a exportarla.

Riesgos y pendientes:
- Fichas incompletas: Kling V4 sin respuesta de creación ni ruta del resultado documentadas; Veo sin ruta del resultado; Muse sin valores de `role`; formatos de archivo no documentados en Muse y Kling. Detalle por modelo en `docs/proveedores.md`.
- Subida de referencias a APIMart (o URL pública firmada) y filtro anti-SSRF de descarga: se diseñan con el transporte real (redirección manual, 0 reintentos, `Idempotency-Key`).
- Tarifas y topes sin pantalla (solo API). Topes iniciales (2/10/20 USD) a revisar antes de activar el modo real; `ENABLE_LIVE_GENERATION` no debe arrancar sin `APP_PASSWORD`.
- Para el transporte real: `resolveReferences` debe rechazar imágenes SIMULADO como primer fotograma; en Windows un `rename` sobre un clip simulado abierto podría fallar (solo simulador).
- Lía director sin probar con `ANTHROPIC_API_KEY` real (la ruta con Lía se probó con respuesta falsa en pruebas y simulada en navegador).
- Revertir: `git checkout` de los archivos tocados y borrar los nuevos; la 006 queda en la base local (tablas/columnas nuevas a mano).

## 2026-12-18 · DESIGN.md y revisión final (Impeccable)

- Creado `DESIGN.md` (North Star "La Sala de Control") y `.impeccable/design.json`, derivados del build.
- Finish reviewer aplicado (sin captura nueva): foco de campos 2px rojo, hover de botones en tinta (rojo solo para primaria), chips sin verificar/parcial/fallido distintos, favoritos con icono CSS de 32px, `aria-pressed` en segmentados, un solo `role=status`, Lía compacta a ≤1180px, etiquetas de ajustes 128px.
- Decisiones aplicadas: rojo solo en fila activa del menú, una primaria por zona y filete de Lía (pestañas/segmentados activos en tinta, burbuja del operador #2f2f3d); duplicar generación usa diálogo propio con costo (sin `confirm()`/`alert()`); en Imágenes solo Generar es primaria y lleva el total.
- Verificado en navegador (1440 y 1180px; capturas `.impeccable/review/v2-*` y `v3-*`): Escena, Imágenes, Actividad y diálogo de duplicado (cancelar/confirmar). Quedaron 4 imágenes simuladas de prueba en la base local de desarrollo. A 1180px el compositor de Lía va en una fila.
- Menores sin hacer: estado vacío de la consola de prompt, tabs ARIA completos, duración "8 seconds" en inglés en la UI.

## 2026-12-18 · Etapa 1: imagen de extremo a extremo (proveedor SIMULADO)

Plan revisado por Fable (cobros/costos) antes de codificar; decisiones del usuario: desarrollo contra MySQL local, costo desconocido exige cota manual, presets como datos + vista previa (archivo recortado exacto en Etapa 3), modelo `gpt-image-2-official` (el de la ficha; sin verificar), topes iniciales USD 2/trabajo, 10/proyecto, 20/mes estrictos.

Hecho (nada contra APIMart real; **no existe el transporte HTTPS real**, es imposible gastar):
- Migraciones **003–005** (medios/imágenes/presets; cotizaciones/trabajos/tareas/eventos; tarifas/topes/libro de costos). Aplicadas **solo** a la base local `bdk_creative_studio` y a la de pruebas. **Aplicadas también a la base del servidor (MySQL 8.4.13) el 2026-12-18 con permiso**, con respaldo previo en `data/backups/` (volcado por script mysql2; la base estaba vacía).
- Candado: con migraciones pendientes y `DB_HOST` no local, `npm start` se niega; usar `npm run migrate` (o `MIGRATE_ON_START=true`).
- Cotización congelada (modelo, prompt, referencias, tarifa; vigencia 15 min; se invalida si cambia algo). Trabajo idempotente (`quote_id` y `Idempotency-Key` únicos), reserva en el libro y topes con mutex transaccional.
- Worker (en el mismo proceso; `npm run worker` aparte con `WORKER_INLINE=false`): **un solo POST por trabajo**, intento registrado antes del POST, bitácora en disco antes de escribir el ID en la base, "Envío por verificar" ante 5xx/timeout/200 sin ID/proceso muerto, sondeo con espera creciente, "Demorado" sin fallar por tiempo, descarga streaming validada por contenido, URL vencida => reconsulta (no regenera), Parcial recuperable, cargo confirmado reemplaza la reserva, fallo sin costo reportado => "sin confirmar".
- Medios privados con `Range` (200/206/416), cubetas de rate limit (api/media/upload/spend/auth_fail), subida binaria validada (PNG/JPEG/WebP). Galería, presets (1080×1350, 1080×1920, 1600×900 con guía 1200×400, 900×1200, 1200×400), punto focal y aviso de ampliación (`public/crop.js`).
- Catálogo versionado y **recomendador por reglas** (`server/catalog.mjs`): con un solo modelo de imagen dice que es el único con adaptador; aporta de verdad desde la Etapa 2. Selector de escena renombrado "Estilo de redacción del prompt" (sigue separado del modelo de producción).
- UI: pestañas Imágenes y Actividad (cotización, qué se enviará, galería, ampliar, conciliar, cerrar con evidencia, recuperar). Verificada en navegador (1440 px).
- Pruebas: `npm test` 60/60 (dinero, sniff, catálogo/adaptador, almacén/Range, candado de red, flujos y **conteo de POST** en cada fallo, dos workers, muertes de proceso). `npm run check` OK. HTTP probado contra servidor local (flujo completo, Range, subida, 400 sin Idempotency-Key).

Verificado con simulador / medios locales / APIMart real: simulador sí; medios locales sí (PNG generados y subidos); APIMart real **no**.

Riesgos y pendientes:
- Cobro huérfano residual: si se pierde la respuesta del POST no hay forma automática de saberlo (APIMart no documenta idempotencia remota); queda visible y se resuelve a mano con el panel del proveedor.
- Por verificar en la doc: unidad de `cost`/`credits_cost`, cadencia de sondeo, hosts del CDN de resultados, si la tarea da URLs nuevas, webhook, `account/*`, subida de referencias (`uploads/images`), si `gpt-image-2` y `-official` tienen precio distinto.
- Referencias hacia el proveedor (URL firmada pública vs subida a APIMart) y filtro anti-SSRF de descarga: se diseñan con el transporte real. No se limpian EXIF.
- Pendiente de la etapa: contexto de imagen en Lía (hoy se pega el prompt a mano), tarifas/topes sin pantalla (solo API), miniaturas, `DESIGN.md` + finish reviewer de Impeccable.
- `MEDIA_ROOT` necesita volumen persistente en Dokploy y respaldo coordinado con la base.
- Revertir: `git checkout` de los archivos tocados y borrar los nuevos; las tablas 003–005 quedan huérfanas en la base local (`DROP` manual).

## 2026-12-18 · APIMart: documentación y recomendador de modelo

- Docs guardadas en `docs/proveedores.md` (URL del portal, contrato leído, modelos verificados, páginas pendientes). Portal: https://docs.apimart.ai/es (índice para agentes: /llms.txt). Nada probado contra la API real.
- Hallazgo: la ficha de imagen usa `gpt-image-2-official` (el documento de requisitos decía `gpt-image-2`). Video verificado solo `veo3.1-lite`; Seedance y Kling constan en el índice, sin ficha leída.
- Requisito nuevo del usuario: el sistema debe **recomendar el mejor modelo según lo que se quiera crear**. No se casa con Seedance: el catálogo versionado de modelos llevará capacidades y un recomendador por reglas explicables. El selector de redacción de prompts (Seedance, Veo, Kling...) sigue separado del modelo de producción.

## 2026-12-18 · Vista de Escena rediseñada

- Solo `public/index.html` y `public/styles.css` (ids y `data-*` intactos; `app.js` solo cambia el texto restaurado del botón: "Refinar con Lía"). Mismo mundo visual BDK Suite; no se tocó DESIGN.md.
- Disposición: guion + configuración a la izquierda, **prompt en inglés fijo (sticky) a la derecha** con Generar local / Refinar con Lía / Copiar, nivel de detalle y modelo de Lía junto al resultado. Bajo 800 px de contenido se apila: guion, prompt, configuración.
- Configuración en 4 grupos (Producción, Cámara y estilo, Gesto/voz/música, Reglas finas) como lista etiqueta + control, para no recortar opciones largas. Copy aclarado: "Tipo de escena" (antes Formato), "Proporción" (antes Formato video).
- Verificado en 1440, 1920 y 1180 con datos locales. Sin finish reviewer ni documenter (extensión de un mundo ya establecido). Detector: solo Inter y mayúsculas en títulos (línea BDK Suite fijada por el usuario).
- Conocido: en escenas antiguas con `action` vacío el select Gesto sale en blanco (dato guardado, no el diseño). Falta revisar pantallas <1180 (Lía debajo) y escenas con campos condicionales visibles.

## 2026-12-18 · Migración 002 aplicada al servidor

- `npm run migrate` sobre `bdkcreative_studio_int` (MySQL 8.4.13): `002_brands.sql` aplicada; tabla `brands` y `projects.brand_id` existen. Base vacía antes y después (0 filas), por eso no hubo `mysqldump`.

## 2026-12-18 · Lía usa la API de Claude (sin probar con clave real)

- `server.mjs`: `postOpenAiResponses` → `postAnthropic` (`POST api.anthropic.com/v1/messages`, `https.request` para conservar el CA extra de desarrollo; sin dependencia nueva) + `askClaude()` que devuelve solo los bloques `text`. Los 3 endpoints (`/api/assistant-chat`, `/api/suggest-settings`, `/api/generate-prompt`) la usan. Misma forma de respuesta hacia el navegador.
- Modelos permitidos: `claude-opus-5-5` (defecto), `claude-sonnet-5-5`, `claude-haiku-5-5`; `ANTHROPIC_MODEL` cambia el defecto. `effort: "low"`, `max_tokens` 16000, caché de prompt automática (la guía de prompts va en `system`), `ANTHROPIC_TIMEOUT_MS` (90 s).
- Se envía `fallbacks: "default"` con la cabecera beta `server-side-fallback-2026-07-01` (no en Haiku). Rechazo (`stop_reason: refusal`) → 422 con mensaje claro. 401/403 de Anthropic → 502 (para que el navegador no pida credenciales).
- UI: selector "Modelo de Lía" y botón "Lía"; `.env.example` y README con `ANTHROPIC_API_KEY`.
- Pendiente: probar con una clave real (la forma de `fallbacks`/cabecera beta no se pudo validar sin clave; si da 400, quitarlos de `askClaude`/`postAnthropic`). Poner un tope de gasto mensual en Console.

## 2026-12-18 · Panel nuevo (menú, centro, Lía) y nivel Marca

- Hecho: migración `002_brands.sql` (tabla `brands`, `projects.brand_id`), API `brands`, árbol Marca > Proyecto > Video > Escena en el menú izquierdo con altas "+", migas, vista Marca, Lía a la derecha con su contexto. Estilo BDK Suite (rojo, menú oscuro, Barlow Condensed + Inter en `public/fonts/`, licencia OFL, servidas desde el propio servidor por la CSP). Pruebas: 7/7; probado en navegador (crear marca, proyecto, video, escena y recargar).
- Corregido de paso: el selector Gesto salía vacío (nunca se llenaba).
- Pendiente: aplicar `002` en la base del servidor (`npm run migrate` o arrancar la app); cambiar Lía de OpenAI a Claude (backend + textos ChatGPT del panel); pulir la vista de escena (sigue siendo el formulario anterior reacomodado); revisión final de Impeccable (finish reviewer) y DESIGN.md no ejecutados.

## 2026-12-18 · Decisiones: Lía con Claude y panel nuevo

- Lía pasa de OpenAI/ChatGPT a la API de Claude (`ANTHROPIC_API_KEY` de Console, solo backend). La suscripción no sirve desde un servidor propio; el plan Max (confirmado por el usuario) da créditos de API mensuales que sí cubren esa clave (vincular organización de Console, 7 días de espera). Implementación pendiente.
- Navegación: Marca > Proyecto > Video > Escena (nivel Marca nuevo: tabla `brands` y `projects.brand_id`, pendiente). Panel: menú izquierdo, contenido al centro, Lía a la derecha. Solo escritorio.
- Se creó `PRODUCT.md` (Impeccable). Línea visual: la del panel BDK Suite (captura del usuario).

## 2026-12-18 · Conexión a MySQL 8.4 del servidor

- La app lee `DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME` (ya no `DATABASE_URL`). Host no local => TLS (`rejectUnauthorized:false`: cifra, no verifica el certificado autofirmado; fijar CA si el puerto queda expuesto). MySQL 8 sin TLS falla con `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`.
- `DATABASE_URL_TEST` se conserva: las pruebas siguen usando una base aparte en MySQL local (Laragon 5.7). Base única en el servidor; respaldo `mysqldump` antes de cada despliegue con migraciones.
- Pendiente: la base del servidor está vacía; las migraciones corren al primer `npm start`/`npm run migrate`.

## 2026-12-18 · Etapa 0 y 0b (base MySQL)

Diagnóstico y plan: `BDK-CREATIVE-STUDIO-MEJORADO.md` (requisitos) y la conversación de revisión. Decisiones: MySQL (con `mysql2`, única dependencia, versión fija), frontend servido por el mismo Node (sin Vercel), datos de prueba anteriores descartados (arranque desde cero).

Hecho:
- `data/studio.json` ya no se usa. Datos en MySQL: tablas `projects`, `videos`, `scenes` (`server/migrations/001_init.sql`), con `revision` por fila.
- Guardado por entidad: `PUT /api/{projects|videos|scenes}/:id`. Revisión vieja devuelve 409. Texto demasiado largo devuelve 422 (ya no se recorta en silencio). `scene.settings` se guarda completo como JSON.
- `PUT /api/studio` global devuelve 410. `GET /api/studio` sigue entregando el árbol anidado. Nuevo `GET /api/health`.
- Frontend: `saveStudio()` envía solo lo que cambió, en cola serializada. Un 409 muestra aviso y no pisa nada.
- Servidor escucha en 127.0.0.1 salvo `HOST` o `NODE_ENV=production`. Origen permitido solo por `APP_ORIGIN`. Nombre visible: BDK Creative Studio.
- Pruebas: `npm.cmd test` (5 pruebas, necesitan `DATABASE_URL_TEST`). Probado en navegador: crear proyecto/video/escena, recargar, conflicto entre pestañas.

Pendiente de la revisión (para etapas siguientes): rate limit y ruta de medios con Range, `ENABLE_LIVE_GENERATION` que exija contraseña, descarga segura de resultados, FFmpeg sin shell, respaldo con `mysqldump`, despliegue en Dokploy (`.github/workflows/deploy.yml` del VPS viejo quedó obsoleto), actualizar AGENTS.md/CLAUDE.md con la nueva estructura.
Siguiente: Etapa 1 (imagen de extremo a extremo con proveedor simulado). Revertir esta etapa: `git checkout` de los archivos y volver a `data/studio.json`, que ya no se actualiza.

## Estado actual

La V1 de la web ya esta creada y funcionando localmente con servidor Node nativo, sin dependencias externas. El archivo `.env` real ya fue creado y validado con una API key de OpenAI.

URL local:

```txt
http://localhost:3000
```

## Lo que ya quedo hecho

- Interfaz principal para crear prompts de video IA.
- Motor local de prompts basado en `ESTRUCTURA-PROMPTS.txt`.
- Integracion preparada con ChatGPT mediante endpoint seguro en servidor.
- La API key no se expone al navegador.
- Opciones para Seedance, Veo, Kling, Runway, Pika y generico.
- Formatos: UGC, podcast, dualcast, producto en mano, B-roll, skincare y retoque de imagen.
- Opciones de camara, voz, acento, gesto, duracion, formato, estilo visual, entorno, luz y reglas anti-errores.
- Botones: ejemplo, limpiar, generar local, generar con ChatGPT y copiar.
- Archivo `.env.example` creado.
- README con instrucciones basicas.
- Archivo `AGENTS.md` creado como guia para colaboradores/agentes.
- `.env` real creado y validado sin exponer la clave.
- Validacion de sintaxis completada con `npm.cmd run check`.
- Servidor validado en `http://localhost:3000` con respuesta `200`.
- Asistente lateral integrado para definir y aplicar prompts acordados.
- Estructura de produccion local: proyecto, video y escena.
- Cada escena conserva su configuracion y prompt final actual, sin historial de intentos.
- Contexto de proyecto y video enviado automaticamente al asistente y al refinamiento IA.
- Biblioteca `ESTRUCTURA-PROMPTS.txt` usada por el servidor como referencia de reglas para IA.
- Selector jerarquico en una sola fila: Proyecto -> Video -> Escena, con bloqueos entre niveles.
- Pestañas de trabajo para Proyecto, Video y Escena.
- Pestaña Proyecto para consultar el contexto completo y editarlo.
- Pestaña Video con objetivo, plataforma, CTA y campo persistente de Plan maestro del video.
- Boton para que el asistente cree y guarde el plan maestro del video activo.
- Campos largos de proyecto conservan saltos de linea al guardar y mostrarse.
- Chat: Enter envia; Ctrl+Enter, Shift+Enter, Alt+Enter y Cmd+Enter insertan salto de linea.

## Archivos principales

- `server.mjs`: servidor local y endpoints de IA y persistencia del estudio.
- `public/index.html`: estructura de la interfaz.
- `public/app.js`: motor local, presets y logica de interaccion.
- `public/styles.css`: estilos visuales.
- `.env.example`: plantilla para configurar OpenAI.
- `README.md`: instrucciones de uso.
- `ESTRUCTURA-PROMPTS.txt`: documento base original.
- `data/studio.json`: almacenamiento local creado al guardar el primer proyecto (ignorado por Git).

## Pendiente para la proxima sesion

1. Probar en navegador el flujo completo: crear proyecto, video, plan maestro con asistente y escenas.
2. Confirmar que el asistente guarda correctamente un plan maestro cuando se llega a un acuerdo.
3. Probar el boton `ChatGPT` desde el navegador con una generacion real.
4. Si la API devuelve error de modelo, ajustar `OPENAI_MODEL` a un modelo disponible para la cuenta.
5. Revisar calidad de prompts generados para:
   - UGC skincare.
   - Producto en mano.
   - Podcast.
   - Dualcast.
   - B-roll.
   - Retoque de imagen.
6. Pulir UI:
   - Ajustar textos y labels.
   - Revisar mobile.
   - Mejorar jerarquia visual si hace falta.
   - Agregar presets rapidos si conviene.
7. Revisar si conviene separar presets por modelo:
   - Seedance.
   - Veo.
   - Kling.
   - Runway.
8. Validar comportamiento cuando falta API key.

## Comandos utiles

Arrancar app:

```bash
npm.cmd run dev
```

Tambien funciona `npm.cmd start`. En PowerShell, usar `npm.cmd` evita el bloqueo comun de `npm.ps1` por politicas de ejecucion.

Validar sintaxis:

```bash
npm.cmd run check
```

Configurar IA:

```env
OPENAI_API_KEY=tu_api_key
OPENAI_MODEL=gpt-5.6-luna
```

## Nota tecnica

Se intento montar una app con Next.js, pero `npm install` se quedo bloqueado al consultar/instalar dependencias. Para avanzar sin depender de ese bloqueo, se construyo una version ligera con Node nativo, HTML, CSS y JavaScript puro. Esto mantiene la app simple, rapida y suficiente para la V1.
