# Transporte real a APIMart (solo imagen) · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (el usuario pidió implementación en la sesión principal, sin subagentes de implementación). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Proveedor `live` de imagen contra APIMart con el mismo contrato que el simulador, más guarda de arranque, anti-SSRF, limitador detrás de proxy y liquidación de costo segura.

**Architecture:** `server/providers/apimart-live.mjs` implementa `{ name, mode, costUnit, creditUsd, calls, submit, getTask, download, referenceUrl }`; `createProvider` lo elige solo si la guarda pasa. El worker cambia lo mínimo (`await referenceUrl`, `Idempotency-Key`, liquidación por unidad). La red usa `node:http`/`node:https` (en pruebas `fetch` está bloqueado; loopback sí se permite) con `baseUrl` y `allowLoopback` inyectables.

**Tech Stack:** Node nativo (`node:https`, `node:dns`, `node:net`), `mysql2` 3.27.0 (sin dependencias nuevas), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-19-transporte-real-imagen-design.md` (incluye «Decisiones tras la revisión del constructor»).

## Global Constraints

- Sin dependencias npm nuevas. Indentación 2 espacios, ES modules, punto y coma, camelCase.
- **Nada de `commit` ni `push`** sin que el usuario lo pida (regla del proyecto); cada tarea cierra con `npm run check` y `npm test` en verde, no con commit.
- Regla central intacta: un solo POST por trabajo; ante la duda, «Envío por verificar», jamás reenviar.
- `.env` no se imprime; la clave `APIMART_API_KEY` nunca aparece en logs, errores, eventos ni respuestas HTTP.
- Pruebas: importar `./helpers/no-network.mjs` primero; solo loopback. `DATABASE_URL_TEST` debe estar definida (MySQL local Laragon 5.7: ver memoria `reference-mysql-local`).
- `app.js` es CRLF; `PROGRESO.md`, `README`, `AGENTS.md`, docs y `.mjs` nuevos en LF.
- Migraciones: 007 solo a local/pruebas; al servidor únicamente con permiso del usuario y respaldo previo (`mysqldump` 5.7 del PATH, `--ssl-mode=REQUIRED`, `MYSQL_PWD` por entorno).
- Valores del spec: reintentos de subida 2 (esperas 1 s y 3 s, solo red/5xx), subida ≤ 60 s total, `retention_days=3`, caché de subida reutilizable si faltan > 1 h, ≤ 3 redirecciones de descarga, cuerpo de API ≤ 1 MB, `APP_PASSWORD` ≥ 12 caracteres y distinto de `change_this_password_before_production`.

## Review Focus

1. Cuerpo de respuesta de la API enorme, HTML o cortado a medias → «ambiguo» (nunca reenviar, nunca fallar sin dinero reconocido). Tarea 5.
2. URL de descarga con usuario/contraseña, IP en forma decimal (`http://2130706433/`), IPv6 mapeado a IPv4 privado, o DNS que resuelve a IP privada → bloqueada. Tarea 1.
3. `X-Forwarded-For` vacío, con espacios, con más o menos saltos que `TRUSTED_PROXY`, o falsificado con `TRUSTED_PROXY=false` → cubeta por `remoteAddress` correcta. Tarea 2.
4. Costo remoto exactamente 0 en fallo reembolsado vs. costo ausente vs. costo > 0 con unidad `unverified`. Tarea 8.
5. La clave aparece en un error de red, un 401 o un redirect a otro host (la cabecera `Authorization` no debe viajar al CDN). Tareas 5 y 6.

---

### Task 0: Releer la ficha oficial y contrastar el adaptador

**Files:**
- Modify: `docs/proveedores.md` (sección imagen), `server/adapters/apimart-image.mjs` y `tests/` del adaptador solo si hay discrepancia.

- [ ] **Step 1:** Leer `https://docs.apimart.ai/es/api-reference/images/gpt-image-2/generation.md` y `.../official.md` (agente `web-fetch`; solo lectura). Anotar: ID remoto correcto, valores de `size`, `resolution`, `quality`, `n`, `output_format`, forma de la respuesta de tarea y de `cost`/`credits_cost`.
- [ ] **Step 2:** Contrastar con `buildRequest` y `parseTask`. Si algo difiere, escribir primero una prueba en el archivo de pruebas del adaptador que falle (`tests/jobs.test.mjs` cubre el adaptador de imagen; añadir caso ahí) y corregir el adaptador y `catalog.mjs` (`remoteId`, `params`).
- [ ] **Step 3:** Actualizar `docs/proveedores.md` con fecha de lectura y lo confirmado. Verificar: `npm run check && npm test` en verde.

### Task 1: `net-guard.mjs` (anti-SSRF puro)

**Files:**
- Create: `server/providers/net-guard.mjs`
- Test: `tests/net-guard.test.mjs`

**Interfaces — Produces:**
- `isPublicIp(ip: string): boolean` — false para privadas, loopback, link-local, CGNAT, multicast, reservadas v4; v6: `::`, `::1`, `fc00::/7`, `fe80::/10`, `::ffff:a.b.c.d` evaluado como v4.
- `assertDownloadUrl(urlString: string, opts: { allowedHosts: string[], allowLoopback?: boolean }): URL` — lanza `Error` con `code = "SSRF_BLOCKED"`.
- `guardedLookup(opts: { allowLoopback?: boolean, resolve?: (host) => Promise<{address, family}[]> }): (hostname, options, callback) => void` — apto para la opción `lookup` de `https.request`; rechaza si **alguna** dirección resuelta no es pública.

- [ ] **Step 1: Write the failing tests** (`tests/net-guard.test.mjs`, importa `./helpers/no-network.mjs`): `isPublicIp` falso para `10.0.0.1`, `172.16.0.1`, `192.168.1.1`, `127.0.0.1`, `169.254.169.254`, `100.64.0.1`, `0.0.0.0`, `::1`, `fe80::1`, `fd00::1`, `::ffff:10.0.0.1`; verdadero para `8.8.8.8`, `2606:4700:4700::1111`. `assertDownloadUrl` bloquea: `http://cdn.ok.com/x`, host fuera de lista, `https://cdn.ok.com:8443/x`, `https://user:pw@cdn.ok.com/x`, `https://127.0.0.1/x`, `https://2130706433/x`, `https://[::1]/x`, `https://cdn.ok.com.evil.com/x`; acepta `https://cdn.ok.com/x` y `https://a.cdn.ok.com/x` con lista `["cdn.ok.com", ".cdn.ok.com"]`; con `allowLoopback: true` acepta `http://127.0.0.1:PORT/x` solo si `127.0.0.1` está en la lista. `guardedLookup` con `resolve` simulado: rechaza host que resuelve a `10.0.0.5` y a `[8.8.8.8, 10.0.0.5]`, acepta `8.8.8.8`; con `allowLoopback` acepta `127.0.0.1`.
- [ ] **Step 2:** `node --test tests/net-guard.test.mjs` → FAIL (módulo no existe).
- [ ] **Step 3:** Implementar. Coincidencia de host: exacta o sufijo que empiece con punto. `new URL` ya normaliza IPs decimales/hex a forma punteada; rechazar cualquier hostname que sea literal IP (v4 o `[v6]`) salvo loopback con `allowLoopback`.
- [ ] **Step 4:** Mismo comando → PASS.

### Task 2: `client-ip.mjs` y limitador (#4)

**Files:**
- Create: `server/client-ip.mjs`
- Modify: `server.mjs:209-211` (`clientKey`)
- Test: `tests/client-ip.test.mjs`

**Interfaces — Produces:**
- `parseTrustedProxy(value: string | undefined): { defined: boolean, hops: number }` — `"false"`/`undefined` → hops 0 (`defined` true solo si la variable existe y es válida); entero 1–5 → hops; cualquier otra cosa → `defined: false`.
- `clientIp(request: { socket: { remoteAddress?: string }, headers: object }, hops: number): string` — con `hops = N > 0` toma la N-ésima entrada desde la derecha de `X-Forwarded-For` (recortada, validada con `net.isIP`); si falta, está vacía, tiene menos de N entradas o la entrada no es IP válida → `remoteAddress` (o `"unknown"`).

- [ ] **Step 1: Write the failing tests:** hops 0 ignora la cabecera falsificada; hops 1 con `"9.9.9.9, 1.2.3.4"` → `1.2.3.4`; hops 2 → `9.9.9.9`; hops 1 con cabecera vacía, `"  "`, `"basura"` o ausente → `remoteAddress`; hops 3 con solo 2 entradas → `remoteAddress`; IPv6 válida se acepta; `parseTrustedProxy("false")` → `{defined:true,hops:0}`, `"1"` → hops 1, `"0"`/`"abc"`/`"9"`/`undefined` → `defined:false` (y `undefined` equivale a hops 0 para uso fuera de live).
- [ ] **Step 2:** `node --test tests/client-ip.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar y usar en `server.mjs`: `const trustedHops = parseTrustedProxy(process.env.TRUSTED_PROXY).hops;` y `clientKey = (request) => clientIp(request, trustedHops)`.
- [ ] **Step 4:** PASS; `npm run check`.

### Task 3: `live-guard.mjs` (configuración y guarda de arranque)

**Files:**
- Create: `server/live-guard.mjs`
- Modify: `server.mjs` (antes de `createProvider`, ~línea 625), `server/worker-main.mjs`, `.env.example` (reemplazar el comentario «NO está implementado» y documentar variables)
- Test: `tests/live-guard.test.mjs`

**Interfaces — Produces:**
- `liveEnabled(env = process.env): boolean` — `ENABLE_LIVE_GENERATION === "true"` y `NODE_ENV !== "test"` y sin `NODE_TEST_CONTEXT`.
- `liveProblems(env: object): string[]` — puro; mensajes con **nombres** de variables, nunca valores. Problemas: falta `APIMART_API_KEY`; `APP_PASSWORD` ausente, igual al valor de ejemplo o < 12 caracteres; `TRUSTED_PROXY` no definido o inválido; `APIMART_COST_UNIT` fuera de `unverified|usd|credits` (ausente = `unverified` válido); `credits` sin `APIMART_CREDIT_USD` decimal > 0; faltan `DB_*` (`DB_HOST`, `DB_USER`, `DB_NAME`).
- `liveConfig(env): { apiKey: string, resultHosts: string[], costUnit: "unverified"|"usd"|"credits", creditUsd: string|null, unverifiedOk: string[] }` — `resultHosts` de `APIMART_RESULT_HOSTS` (coma, recortado, minúsculas), `unverifiedOk` de `APIMART_UNVERIFIED_OK`.
- `assertLiveStartup(env = process.env): void` — si `liveEnabled(env)` y hay problemas: imprime cada problema a `console.error` y `process.exit(1)`.

- [ ] **Step 1: Write the failing tests:** entorno completo válido → `[]`; cada una de las variables obligatorias omitida (una por prueba) → el problema nombra la variable y **ninguna salida contiene el valor de la clave ni de `APP_PASSWORD`** (usar valores centinela); `APP_PASSWORD="change_this_password_before_production"` y `"corta"` → problema; `credits` sin factor → problema; `liveEnabled` false con `NODE_ENV=test`; `liveConfig` parsea listas con espacios y mayúsculas.
- [ ] **Step 2:** `node --test tests/live-guard.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar. Llamar `assertLiveStartup()` en `server.mjs` y `worker-main.mjs` justo antes de crear el proveedor. `.env.example`: documentar `ENABLE_LIVE_GENERATION`, `APIMART_API_KEY`, `APIMART_RESULT_HOSTS`, `APIMART_COST_UNIT`, `APIMART_CREDIT_USD`, `APIMART_UNVERIFIED_OK`, `TRUSTED_PROXY` (valor `false` por omisión sugerido en local).
- [ ] **Step 4:** PASS; `npm run check`.

### Task 4: Migración 007 `provider_uploads`

**Files:**
- Create: `server/migrations/007_provider_uploads.sql`
- Modify: `tests/helpers/db.mjs` (añadir `provider_uploads` a `tables`)
- Test: `tests/migration-007.test.mjs` (mismo estilo que `tests/migration-006.test.mjs`)

**Interfaces — Produces:** tabla `provider_uploads(id BIGINT UNSIGNED AUTO_INCREMENT PK, asset_sha256 CHAR(64) NOT NULL, retention_days TINYINT UNSIGNED NOT NULL, remote_url VARCHAR(1000) NOT NULL, expires_at DATETIME(3) NOT NULL, created_at DATETIME(3) NOT NULL, UNIQUE (asset_sha256, retention_days))`, InnoDB utf8mb4 como las demás.

- [ ] **Step 1:** Prueba que la tabla existe con la clave única y que una segunda inserción igual falla con `ER_DUP_ENTRY`. FAIL.
- [ ] **Step 2:** Escribir la migración; `npm run migrate` contra la base **local** y la de pruebas (nunca el servidor). PASS.

### Task 5: `apimart-live.mjs` — `submit` y `getTask`

**Files:**
- Create: `server/providers/apimart-live.mjs`, `tests/helpers/fake-apimart.mjs`
- Test: `tests/live-transport.test.mjs`

**Interfaces — Produces:**
- `createLiveProvider(opts: { pool, storage, config: ReturnType<liveConfig>, baseUrl?: string = "https://api.apimart.ai", allowLoopback?: boolean = false, sleep?: (ms) => Promise<void>, timeouts?: { requestMs?: number, idleMs?: number } }): Provider` con `name: "apimart"`, `mode: "live"`, `costUnit`, `creditUsd`, `calls: { submit, poll, download }`, y:
  - `submit(body: object, ctx?: { idempotencyKey?: string }): Promise<{ httpStatus: number, bodyText: string }>` — `POST {baseUrl}/v1/images/generations` (el worker solo manda imagen en esta entrega; la ruta sale de `ctx.path ?? "/v1/images/generations"`), `Authorization: Bearer`, `Content-Type: application/json`, `Idempotency-Key` si viene, sin reintentos, sin seguir redirecciones (devuelve el 3xx tal cual), cuerpo de respuesta ≤ 1 MB, timeout propio (`requestMs`, 55 s por omisión).
  - `getTask(taskId: string, ctx?: { pollPath?: string }): Promise<{ httpStatus, bodyText }>` — `GET` a `pollPath ?? "/v1/tasks/{id}"` con `{id}` reemplazado por `encodeURIComponent(taskId)` y `?language=es`.
- Errores de red: se lanza `Error` con `.code` de Node (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`…); si el cuerpo supera el límite, `.code = "EBODY"`. **Ningún mensaje de error incluye la clave** (se construyen mensajes propios, no se propaga `error.message` con cabeceras).
- `fake-apimart.mjs`: `startFakeApimart(handler?): Promise<{ baseUrl, calls: { method, url, headers, body }[], close() }>` (servidor `node:http` en `127.0.0.1:0`; permite programar respuesta por ruta/escenario: 200 con `task_id`, 4xx con `error`, 5xx, 302, cuerpo gigante, corte de socket, demora).

- [ ] **Step 1: Write the failing tests:** POST llega con `Authorization: Bearer KEY-CENTINELA`, `Idempotency-Key` igual al pasado y cuerpo JSON idéntico; exactamente **un** request por `submit` incluso con 500 y con corte de socket; 302 devuelto como `httpStatus: 302` sin seguirlo (el fake cuenta una sola llamada); cuerpo > 1 MB → lanza con `code "EBODY"`; timeout (`requestMs` 100 ms, fake demora 500) → `code "ETIMEDOUT"`; conexión rechazada → `code "ECONNREFUSED"`; **la clave centinela no aparece** en `error.message`, `error.stack` ni `JSON.stringify` de ningún resultado de error; `getTask` pide `/v1/tasks/abc%2F1?language=es` para id con barra y usa `pollPath` cuando se da; `provider.calls.submit` y `.poll` cuentan.
- [ ] **Step 2:** `node --test tests/live-transport.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar con `node:https` (o `node:http` si `baseUrl` empieza por `http:` **y** `allowLoopback` es true y el host es loopback; en cualquier otro caso `http:` lanza al crear el proveedor). Helper interno `request({ method, path, headers, body })` compartido por `submit` y `getTask`.
- [ ] **Step 4:** PASS; `npm run check`.

### Task 6: `apimart-live.mjs` — `download` con redirecciones revisadas

**Files:**
- Modify: `server/providers/apimart-live.mjs`
- Test: `tests/live-download.test.mjs`

**Interfaces — Produces:** `download(url: string): Promise<Readable>` — usa `assertDownloadUrl` en la URL inicial y en **cada** salto (≤ 3), `lookup: guardedLookup(...)`, **sin** cabecera `Authorization`, timeout de inactividad `idleMs` (30 s). 2xx → devuelve el stream de respuesta; otro estado → lanza `Error` con `statusCode` (el worker ya trata 403/404/410 como URL vencida). Más de 3 redirecciones → `SSRF_BLOCKED`.

- [ ] **Step 1: Write the failing tests** (fake con `allowLoopback: true` y `config.resultHosts = ["127.0.0.1"]`): descarga feliz devuelve los bytes; el fake **no** recibe `Authorization`; lista vacía → lanza `SSRF_BLOCKED` sin conectar (0 llamadas al fake); redirección a host fuera de lista → bloqueada y 0 llamadas al destino; redirección relativa dentro de lista → sigue; 4 redirecciones → bloqueada; 410 → error con `statusCode 410`; stream inactivo > `idleMs` → error; el `Readable` entregado funciona con `storage.storeStream` (cuerpo PNG de `tests/helpers/media.mjs` → se guarda).
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS.

### Task 7: `apimart-live.mjs` — `referenceUrl` (subida con caché y reintentos)

**Files:**
- Modify: `server/providers/apimart-live.mjs`
- Test: `tests/live-upload.test.mjs`

**Interfaces — Produces:** `referenceUrl(assetId: string): Promise<string>` — lee `assets` (`storage_key`, `sha256`, `mime`); busca en `provider_uploads` por `(sha256, 3)` con `expires_at > now + 1 h` y la reutiliza; si no, `POST {baseUrl}/v1/uploads/images?retention_days=3` multipart (campo `file`, nombre derivado del sha256 y extensión del mime), JSON de respuesta con `url` (string `https:`) y `expires_at` (Unix) en la raíz; inserta/actualiza la caché (`ON DUPLICATE KEY UPDATE`). Reintenta hasta 2 veces (esperas 1000 y 3000 ms vía `sleep` inyectable) **solo** ante errores de red o 5xx; 4xx, JSON inválido o `url` no válida → lanza sin reintentar. Tiempo total ≤ 60 s. No se escribe nada de la clave en errores.

- [ ] **Step 1: Write the failing tests** (necesitan `DATABASE_URL_TEST`; usar `skip` de `tests/helpers/db.mjs`; asset creado con `uploadAsset`/helpers de `harness.mjs`): primera llamada sube y guarda; segunda con mismo sha256 **no** llama al fake (0 requests nuevos); entrada de caché con `expires_at` a 30 min → vuelve a subir; 500 luego 200 → 2 requests y `sleep` llamado con 1000; 500, 500, 500 → lanza tras 3 intentos con `sleep` 1000 y 3000; 400 → un solo intento y lanza; respuesta sin `url` → lanza; el multipart contiene los bytes exactos del asset y `retention_days=3` en la query.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar (multipart armado a mano con `Buffer`; archivo leído completo, ≤ 30 MB ya garantizado por el tope de subida de 20 MB). **Step 4:** PASS.

### Task 8: Proveedor, worker y liquidación por unidad

**Files:**
- Modify: `server/providers/index.mjs`, `server/providers/sim-transport.mjs`, `server/worker.mjs` (`sendJob` ~151-165 y ~204; `settleRemoteCost` ~276-294; `downloadJob` ~489), `server.mjs` y `server/worker-main.mjs` (pasar `storage` a `createProvider`)
- Test: `tests/live-cost.test.mjs`, `tests/live-send.test.mjs`

**Interfaces:**
- Consumes: `createLiveProvider`, `liveEnabled`, `liveConfig`, `liveProblems` (tareas 3–7); `mul`, `fromDb` de `server/money.mjs`; `releaseReserve`, `settleCharge` de `server/costs.mjs`.
- Produces:
  - `createProvider({ pool, storage, env = process.env, live?: object }): Provider` — sim salvo `liveEnabled(env)`; en live, si `liveProblems(env).length` lanza `Error` (sin valores). `modeInfo(env)` devuelve `mode: "live"` solo si `liveEnabled(env)`; nota sin secretos.
  - El simulador expone `costUnit: "usd"` y `creditUsd: null`, y un escenario nuevo `[[sim:remote_failed_zero_cost]]` (tarea `failed` con `cost: 0, credits_cost: 0`).
  - Worker: `await provider.referenceUrl(...)` dentro de `try`; error (no `Crash`) → `failBeforeSend(job, "reference_upload_failed", now)` sin POST. `provider.submit(body, { idempotencyKey: job.id })`.
  - `settleRemoteCost` según `provider.costUnit`: `usd` = comportamiento actual con `remote_cost`; `credits` = `remote_credits × creditUsd` en USD (si `snapshot.currency !== "USD"` o falta el crédito → «sin confirmar»); `unverified` = **nunca** liquida con costo remoto salvo el caso fallo/cancelado con `remote_cost === 0` (y créditos 0 o nulos) en **todas** las tareas → `releaseReserve`; en los demás casos `cost_state = 'unconfirmed'`, `attention = 1` y evento `cost_unconfirmed` con `detail: { remoteCost, remoteCredits }`.
  - `downloadJob`: al pasar a `available`, `attention` queda en 1 si `cost_state = 'unconfirmed'` (leer la fila fresca), 0 en otro caso.

- [ ] **Step 1: Write the failing tests** (harness con proveedor sim envuelto: `{ ...provider, costUnit: "unverified" }`): `unverified` + tarea completada con costo → reserva retenida, `cost_state 'unconfirmed'`, job `available` **con `attention = 1`** tras la descarga; `unverified` + `remote_failed_zero_cost` → reserva liberada (`cost_state 'released'`); `unverified` + `remote_failed_with_cost` y `remote_failed_no_cost` → `unconfirmed`; `usd` → liquida igual que hoy (las pruebas existentes siguen verdes); `credits` con `creditUsd: "0.1"` y tarea sim (credits_cost 0.4) → cargo 0.04 USD; `credits` sin factor → `unconfirmed`; `referenceUrl` que lanza → trabajo `failed` con `failure_code 'reference_upload_failed'`, 0 llamadas a `submit`, reserva liberada; el `submit` recibe `{ idempotencyKey: job.id }`; `createProvider({ pool })` → sim; `createProvider` con `env` live incompleto → lanza sin imprimir valores; `modeInfo` en live no contiene la clave.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** `npm test` completo en verde (154 previas + nuevas).

### Task 9: Cotización en modo `live` (compuertas)

**Files:**
- Modify: `server/catalog.mjs` (`livePermitted: true` solo en `gpt-image-2`; incluirlo en `publicModels`), `server/quotes.mjs` (tras validar modelo, ~línea 88), `server/video-quotes.mjs` (~línea 89)
- Test: `tests/live-quote.test.mjs`

**Interfaces — Produces:** `createQuote(pool, input, { mode, now, ttlSeconds, unverifiedOk?: string[] })` — en `mode === "live"`: 422 «sin transporte real verificado» si `!model.livePermitted`; 422 si `!model.remoteIdVerified` y `model.remoteId` ∉ `unverifiedOk` (por omisión `liveConfig(process.env).unverifiedOk`); 422 si alguna referencia es un asset con `is_simulated = 1`. `createVideoQuote` en `live` → 422 por `livePermitted`. Sin efecto en `sim`.

- [ ] **Step 1: Write the failing tests:** live + `gpt-image-2` + `unverifiedOk: []` → 422 (ID sin verificar); con `unverifiedOk: ["gpt-image-2-official"]` → cotización creada, `mode "live"`, costo desconocido que exige cota (`costStatus "unknown"`); referencia `is_simulated=1` → 422; cualquier modelo de video en live → 422; `sim` sin cambios.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** `npm test` en verde.

### Task 10: Revisión de Fable (dinero y seguridad) — compuerta antes de saldo real

- [ ] **Step 1:** Lanzar un subagente `fable` de solo lectura (no implementa). Pasarle: el spec, las rutas de `server/providers/apimart-live.mjs`, `net-guard.mjs`, `live-guard.mjs`, `client-ip.mjs`, `server/worker.mjs` y `server/quotes.mjs`, y la pregunta «¿qué permite este código gastar, filtrar la clave, descargar de un destino no permitido o reenviar un POST?». **No** pasarle mi conclusión.
- [ ] **Step 2:** Por cada hallazgo Critical/Important: prueba que falla → arreglo → verde. Menores al ledger (`docs/superpowers/plans/2026-12-19-transporte-real-imagen.ledger.md`).
- [ ] **Step 3:** `npm run check` y `npm test` en verde.

### Task 11: Documentación

**Files:**
- Modify: `docs/proveedores.md` (variables, unidades, pendiente de validación), `PROGRESO.md` (sección nueva arriba), `AGENTS.md` (quitar «no real transport exists yet», añadir `apimart-live.mjs`, `net-guard.mjs`, `live-guard.mjs`, `client-ip.mjs`), `.env.example` (revisar), memoria del proyecto.

- [ ] **Step 1:** Escribir las secciones (LF). Registrar qué quedó sin validar contra APIMart real. **Step 2:** `npm run check` y `npm test` finales con conteos en `PROGRESO.md`.

### Task 12: Validación real manual (con el usuario presente; NO la ejecuta el plan por sí solo)

- [ ] **Step 1 (usuario):** crear clave APIMart dedicada con saldo bajo; ponerla en `.env` (`APIMART_API_KEY`), con `ENABLE_LIVE_GENERATION=true`, `APP_PASSWORD` fuerte, `TRUSTED_PROXY=false`, `APIMART_COST_UNIT=unverified`, `APIMART_UNVERIFIED_OK=gpt-image-2-official`, `APIMART_RESULT_HOSTS=` vacío. Arrancar en local contra la base local.
- [ ] **Step 2:** Una imagen 1k, `quality: low`, `n: 1`, cota manual mínima, texto→imagen. Esperado: POST aceptado, tarea completa, la descarga falla con `host no permitido` (a propósito). Anotar el host del resultado y la forma de `cost`/`credits_cost` en el evento `cost_unconfirmed` y en `remote_payload`.
- [ ] **Step 3:** Añadir el host a `APIMART_RESULT_HOSTS`, usar «Recuperar» para descargar. Comparar el cobro con el panel de APIMart → fijar `APIMART_COST_UNIT` (`usd` o `credits` + `APIMART_CREDIT_USD`).
- [ ] **Step 4:** Segunda imagen con una referencia (valida `uploads/images` + `image_urls`).
- [ ] **Step 5:** Marcar `remoteIdVerified: true` en `catalog.mjs`, vaciar `APIMART_UNVERIFIED_OK`, anotar todo en `docs/proveedores.md` y `PROGRESO.md`. Cerrar #4 y #5 en PROGRESO.md. Aplicar migración 007 al servidor solo con permiso y respaldo.

---

## Self-review (hecho)

- **Cobertura del spec:** proveedor real (5–7), selección y modo (8), guarda de arranque (3), unidad de costo y cero (8), `TRUSTED_PROXY` (2), hosts permitidos (1, 6), migración 007 (4), compuertas por modelo/ID/simulados (9), alcance por modelo (9), pruebas listadas (1–9), validación real (12), decisiones del constructor 1–8 (8, 0, 12, 7, 6, 2, 5, 3), revisión de Fable (10), documentación (11).
- **Consistencia de tipos:** `liveConfig` produce `{apiKey, resultHosts, costUnit, creditUsd, unverifiedOk}` y las tareas 5–9 usan esos nombres; `provider.costUnit`/`creditUsd` los lee el worker; `submit(body, { idempotencyKey })` y `getTask(id, { pollPath })` coinciden con la interfaz del simulador.
- **Proporción:** plan más corto que el código que describe; sin cuerpos de función.
