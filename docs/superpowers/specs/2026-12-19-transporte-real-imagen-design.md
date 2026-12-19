# Transporte real a APIMart (solo imagen) · Diseño

Fecha: 2026-12-19. Estado: aprobado por el usuario (enfoque y diseño corto); este documento lo escribe completo.

## Intención

Hoy todo corre contra un proveedor simulado (`server/providers/sim-transport.mjs`). Hay que poder generar imágenes de verdad con APIMart, sin perder la garantía central del proyecto (**un solo POST por trabajo, jamás reenviar ante la duda**) y sin que el modo real pueda gastar por accidente. Es la condición previa para Etapa 3 y para el despliegue en Dokploy.

Uso interno de BDKSISTEMAS, un solo operador. No se prepara nada de licencias ni multi-cliente.

## Metas

1. Un proveedor `live` con la misma interfaz que el simulador (`name`, `mode`, `calls`, `submit`, `getTask`, `download`, `referenceUrl`), elegido por entorno.
2. Cerrar #5 (unidad del costo remoto sin verificar) y #4 (limitador por IP detrás del proxy).
3. Una validación real de bajo costo con `gpt-image-2-official`: texto→imagen, y una con una referencia.
4. Que el modo real sea imposible de activar a medias (guarda de arranque).

## No metas

- Video (los 6 modelos siguen simulados; en modo `live` se niegan, ver «Alcance por modelo»).
- Webhook, pantallas de tarifas/topes, `account/*`, biblioteca `asset://`.
- Rotar el journal `provider-submits.ndjson`.
- Cualquier cambio de la regla «un POST por trabajo».

## Anti-metas

- Un trabajo `sim` enviado a APIMart, o un trabajo `live` resuelto con el simulador.
- Reserva liberada por un costo remoto cuya unidad no se verificó.
- Descargar de un host no permitido, de una IP privada, o seguir una redirección sin revisarla.
- Imprimir la clave de APIMart en logs, errores, eventos o respuestas HTTP.

## Restricciones

- Node nativo, sin dependencias nuevas (`node:https`, `node:dns`, `node:net`).
- Pruebas: `tests/helpers/no-network.mjs` sigue bloqueando la red real; el transporte se prueba contra un servidor HTTP falso local con un `baseUrl` inyectable (loopback permitido solo en la prueba, nunca en producción).
- `.env` no se imprime. Clave solo en `APIMART_API_KEY`.
- Requisitos existentes: `docs/proveedores.md` (contrato APIMart, última lectura 2026-12-18). Re-leer la ficha del modelo antes de tocar el adaptador.
- Código de dinero y seguridad: revisión de Fable antes de la prueba con saldo (instrucción del usuario).

## Enfoques considerados

1. **Proveedor real con la misma interfaz que el simulador** — ELEGIDO. Cambio acotado a `server/providers/`, el worker casi no se toca y las 154 pruebas que garantizan el POST único siguen valiendo.
2. Reescribir el worker alrededor de un cliente HTTP nuevo. Más limpio en abstracto, pero rompe las garantías ya probadas.
3. Webhook en vez de sondeo. Exige URL pública antes de desplegar; el sondeo ya funciona.

## Diseño

### Archivos

- `server/providers/apimart-live.mjs` (nuevo): el proveedor real.
- `server/providers/net-guard.mjs` (nuevo, pequeño): validación de URL/IP para anti-SSRF, usada por `download` y por las pruebas.
- `server/providers/index.mjs`: `createProvider` elige; `modeInfo()` deja de mentir (`mode: "live"` real).
- `server/worker.mjs`: `referenceUrl` pasa a `await`, y `settleRemoteCost` respeta la unidad verificada.
- `server.mjs`: guarda de arranque, `clientKey` con `TRUSTED_PROXY`.
- `.env.example`, `docs/proveedores.md`, `PROGRESO.md`, `AGENTS.md`: documentar variables y resultado de la validación.

### Selección de modo

`createProvider` devuelve el real solo si `ENABLE_LIVE_GENERATION=true` **y** hay `APIMART_API_KEY` **y** no es entorno de prueba (misma condición de `liveRequested`). Si se pidió el modo real y falta algo, **no arranca** (error claro, sin caer al simulador en silencio). `modeInfo()` informa `mode: "live"` solo cuando el proveedor real está activo.

### Proveedor real

- `submit(body, { idempotencyKey })` → `POST https://api.apimart.ai/v1/images/generations`, JSON, `Authorization: Bearer`, `Idempotency-Key` = id del trabajo, `redirect: manual`, **sin reintentos**. Devuelve `{ httpStatus, bodyText }` tal cual (el adaptador interpreta). Cualquier 3xx, 5xx o error de red posterior a escribir la petición queda como ambiguo en el worker (ya implementado).
- `getTask(taskId, { pollPath })` → `GET /v1/tasks/{id}?language=es` (o `pollPath`), mismos límites. Tamaño de cuerpo acotado (1 MB).
- `download(url)` → solo `https:`, host en la lista permitida, resolución DNS validada en el momento de conectar (no se aceptan IPs privadas, loopback, link-local ni `localhost`), puerto 443, **sin seguir redirecciones por sí solo**: cada redirección (máx. 3) se revisa con las mismas reglas. Devuelve un `Readable`; el tope de bytes ya lo aplica `storage.storeStream`. Timeout de conexión y de inactividad.
- `referenceUrl(assetId)` (ahora async) → sube el archivo a `POST /v1/uploads/images?retention_days=3` (multipart, campo `file`), devuelve `url`. Caché por `sha256` del asset (tabla o columna nueva en migración 007; ver abajo) con `expires_at`: se reutiliza mientras falten >1 h. Si la subida falla antes de enviar, el trabajo falla **sin envío** (`failBeforeSend`, reserva liberada); la subida no es un POST de cobro y se puede reintentar. Cuerpo, URL y clave nunca se registran completos.
- Errores: se limpia cualquier cabecera `Authorization` de mensajes; los textos del proveedor se acotan a 500 caracteres.

### Hosts permitidos de descarga

`APIMART_RESULT_HOSTS` (lista separada por comas). **Vacía = toda descarga se niega** con un error claro. Se llena tras la primera validación con el host que APIMart devuelva realmente. Se acepta coincidencia exacta o sufijo con punto (`.cdn.ejemplo.com`).

### Unidad del costo remoto (#5)

Variable `APIMART_COST_UNIT`: `unverified` (por defecto) | `usd` | `credits`.
- `unverified`: `settleRemoteCost` **no** liquida con el costo remoto: marca el trabajo `cost_state = unconfirmed`, `attention = 1`, conserva la reserva y registra el costo remoto crudo en el evento. El operador concilia a mano (flujo ya existente: «conciliar»).
- `usd` / `credits`: se liquida; con `credits` hace falta `APIMART_CREDIT_USD` (USD por crédito, decimal) y se convierte; sin él, no arranca.
- Cambiarla de `unverified` a otra solo se hace después de comparar un trabajo real contra el panel de APIMart (documentado en `docs/proveedores.md`).
- Decisión mía: en vez de **negarse a arrancar** con unidad sin verificar (idea original), el modo real arranca pero todo trabajo queda «sin confirmar». Así la propia validación puede calibrar la unidad sin un modo especial, y no hay riesgo de liberar reserva.

### Limitador detrás del proxy (#4)

`TRUSTED_PROXY`: `false` | número de saltos (1 = un proxy, p. ej. Dokploy). Con número N, `clientKey` toma la entrada N desde la derecha de `X-Forwarded-For`; si no hay cabecera o está mal formada, cae a `remoteAddress`. Sin variable definida = valor inválido para la guarda (debe elegirse explícitamente).

### Guarda de arranque

Con `ENABLE_LIVE_GENERATION=true` el servidor **se niega a iniciar** si falta cualquiera de: `APP_PASSWORD` (no el valor de ejemplo), `APIMART_API_KEY`, `TRUSTED_PROXY` explícito, `APIMART_COST_UNIT` válida, `DB_*` de la base elegida. Aplica también a `npm run worker`.

### Modo y trabajos

- `quotes`/`jobs` ya registran `mode`; en `live` se rechazan prompts con `[[sim:`. El worker ya falla con `mode_mismatch` si el trabajo y el proveedor no coinciden.
- Tarifa: no existe tarifa `live:<modelo>`. Hasta que haya cifras reales, la cotización sale con costo desconocido y exige **cota manual** (comportamiento actual). Los topes 2/10/20 USD siguen y, mientras la unidad sea `unverified`, cuentan la reserva (no el costo remoto).
- Referencias en `live`: `resolveReferences` ya existe; añadir rechazo de assets con `is_simulated = 1` como referencia en modo `live` (pendiente anotado en PROGRESO.md).

### Alcance por modelo

Solo `gpt-image-2-official` tiene adaptador de imagen real validable. Los modelos de video, en modo `live`, devuelven 422 al cotizar («sin transporte real verificado»). La bandera sale del catálogo (`livePermitted`), no de un `if` suelto.

### Migración 007

Tabla `provider_uploads` (`asset_sha256`, `remote_url`, `expires_at`, `created_at`, clave única por sha256+retención). Se aplica primero en la base local/de pruebas; al servidor solo con permiso y respaldo previo (flujo habitual).

### Pruebas

Servidor HTTP falso local (sin red real) que reproduce: 200 normal, 4xx definitivos, 5xx, cuerpo roto, corte a medias, redirección, host no permitido, IP privada, respuesta enorme. Casos obligatorios:
- Un solo POST por trabajo en cada fallo (conteo en el servidor falso).
- `Idempotency-Key` presente y estable.
- La clave nunca aparece en logs, eventos ni errores.
- SSRF: `http:`, host fuera de lista, IP privada vía DNS, redirección a host/IP no permitido, puerto distinto de 443.
- `unverified` no libera reserva; `usd`/`credits` sí, con conversión correcta.
- `TRUSTED_PROXY`: cubetas por cliente real con cabecera válida; cabecera falsificada con `false` no cambia la cubeta.
- Guarda de arranque: cada variable faltante impide arrancar.
- `mode_mismatch` en ambos sentidos.

### Validación real (manual, una vez, con saldo bajo)

1. Clave APIMart dedicada, saldo bajo, tope bajo en Console si existe.
2. Una imagen 1k, `quality: low`, `n: 1`, con cota manual mínima, texto→imagen. Registrar: respuesta del POST, forma de `cost`/`credits_cost`, host del CDN, `expires_at`.
3. Comparar el cobro con el panel de APIMart → fijar `APIMART_COST_UNIT`, `APIMART_RESULT_HOSTS` y, si se puede, una tarifa `live`.
4. Una imagen con una referencia (subida) para validar `uploads/images` y `image_urls`.
5. Actualizar `docs/proveedores.md` con lo observado y marcar `remoteIdVerified` si el ID resultó correcto.

## Decisiones tras la revisión del constructor (2026-12-19; calls del autor, el usuario las revisa)

1. **Costo remoto 0 con `unverified`:** una tarea `failed`/`cancelled` que reporta costo exactamente 0 **sí** libera la reserva (0 vale igual en USD y en créditos; la ficha dice que un fallo se reembolsa completo). Cualquier costo > 0, o ausente, queda «sin confirmar» y retiene la reserva. Además, `downloadJob` no debe poner `attention = 0` si `cost_state = 'unconfirmed'`: la marca sigue visible hasta conciliar.
2. **ID remoto sin verificar:** paso 0 del plan = releer la ficha oficial de `gpt-image-2` (generation.md) y contrastar `size/resolution/quality/n` con el adaptador. En `live`, cotizar con `remoteIdVerified: false` da 422, salvo que el ID esté en `APIMART_UNVERIFIED_OK` (lista; se usa solo para la validación y se vacía después). La prueba real marca el ID como verificado.
3. **Alcance de la entrega:** código, pruebas y revisión de Fable. La validación real es un paso aparte y manual, con el usuario presente, corriendo en local (la migración 007 va primero a local/pruebas; al servidor solo con permiso y respaldo).
4. **Subida de referencia con error transitorio:** `referenceUrl` reintenta internamente hasta 2 veces (espera 1 s y 3 s) solo ante errores de red/5xx; 4xx no se reintenta. Si sigue fallando, el trabajo falla sin envío. Tiempo total de subida acotado a 60 s, menor que `claimLockMs`.
5. **Redirecciones de descarga:** la lista `APIMART_RESULT_HOSTS` se aplica en **cada salto** (más estricto). Si el CDN redirige a otro dominio, se añade a la lista tras verlo.
6. **`TRUSTED_PROXY` sin definir:** fuera de `live` equivale a `false`. Solo en `live` es obligatorio definirlo. Saltos en Dokploy: se documenta al desplegar.
7. **`Idempotency-Key`:** se envía siempre y se verifica en la validación real; si APIMart la rechazara con 400, se quita la cabecera (el 400 es rechazo definitivo y no gasta). Sin plan B adicional.
8. **`APP_PASSWORD`:** se rechaza el valor de ejemplo exacto y cualquiera de menos de 12 caracteres cuando `ENABLE_LIVE_GENERATION=true`.

## Lo que queda al constructor

Forma exacta de las columnas de `provider_uploads`; estructura interna de `net-guard`; mensajes de error; nombres de variables menores no listadas aquí; cómo inyectar `baseUrl` en pruebas.

## Riesgos conocidos

- Cobro huérfano si se pierde la respuesta del POST (APIMart no documenta idempotencia remota): queda «Envío por verificar» y se resuelve a mano con el panel.
- Formato real de `cost` desconocido hasta la validación.
- El host del CDN no se conoce hasta la primera respuesta; la primera descarga real fallará con «host no permitido» a propósito y habrá que añadirlo (decisión consciente: seguro por defecto).
