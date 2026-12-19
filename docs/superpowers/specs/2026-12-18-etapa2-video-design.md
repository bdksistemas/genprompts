# Etapa 2 · Video por escena — diseño

Fecha: 2026-12-18 · Estado: borrador para aprobación · Proveedor: SIMULADO (sin transporte real)

## Intención

Convertir una escena en clips de video con el modelo que mejor convenga, con referencias de imagen, primer/último fotograma, video y audio, y con **Lía actuando como director de video**: dado lo que se quiere crear, recomienda el mejor modelo (o los mejores) para cada escena. Se conservan todas las tomas, se compara y se aprueba una por escena. Es el segundo tramo del primer producto utilizable (Etapas 1 y 2 de `ETAPAS.md`).

Criterio de salida (de los requisitos): convertir una imagen aprobada en clip y comparar dos tomas sin perder la primera.

## Metas

1. Cinco modelos habilitados (simulados): **Seedance 2.5, Seedance 2.5 Flash, Veo 3.1, Muse Video 2.0 Ext, Kling V4**. Agregar uno nuevo después = una entrada de catálogo + sus pruebas, sin tocar el flujo.
2. Una escena acepta, según el modelo elegido: texto→video, primer fotograma, último fotograma, 1 o más imágenes de referencia, video de referencia y audio de referencia.
3. La pantalla de la escena muestra solo las casillas que el modelo elegido admite. Una combinación que el modelo no admite se rechaza **antes de reservar dinero**, con el motivo.
4. Cotización → trabajo → worker → toma, reutilizando el flujo de la Etapa 1 (idempotencia, un solo POST, libro de costos, topes).
5. Tomas: todas se conservan; una toma aprobada por escena; una toma nueva nunca cambia la aprobada; cambiar el prompt marca las tomas anteriores como "basadas en otra versión" sin borrarlas.
6. **Lía director**: recomienda modelo(s) por escena y para el video completo, con motivo y concesión (qué se pierde). Solo propone; nunca genera ni gasta.
7. "Usar como primer fotograma" desde la galería de imágenes hacia una escena.

## No metas (esta etapa)

- Transporte HTTPS real, subida de referencias a APIMart, anti-SSRF de descarga (etapa aparte, con clave de saldo bajo).
- Editar video, extender video, borradores (`draft`), `web_search`, documentos PDF, webhook, continuar con el último fotograma de otra toma.
- Montaje, exportación de anuncio completo, lote de escenas (Etapa 3). Una solicitud = una escena.
- Pantalla de tarifas (siguen por API), reportes por cliente.
- Otros proveedores (Meta directo, fal, etc.) y los ~45 modelos restantes de APIMart.
- Fotogramas intermedios de Kling V4 (`keyframe`, hasta 8): la ficha los admite, no se implementan ahora.

## Anti-metas (fallaría aunque "funcione")

- Que un mensaje o sugerencia de Lía inicie una generación o cambie modelo, duración, audio o resolución sin que el operador lo aplique.
- Cambiar en silencio un parámetro para que el modelo lo acepte (duración, proporción, audio). Se ofrecen opciones compatibles.
- Presentar como hecho del proveedor algo que es opinión de Lía. Capacidades = de la ficha (verificadas, con fecha). Calidad/estilo = "opinión de Lía".
- Costo desconocido tratado como cero.

## Restricciones

- Reglas vigentes: AGENTS.md/CLAUDE.md (JS puro, `mysql2` única dependencia, sin commit/push sin pedirlo, `.env` nunca impreso). Pruebas bajo `tests/helpers/no-network.mjs`.
- El flujo de la Etapa 1 está atado a imágenes (`quotes.image_id`, `jobs.image_id`, `job_outputs` de imagen, `normalizeParams` solo `kind: image`). Hay que generalizarlo sin romper las 60 pruebas.
- Migración nueva (006). Antes de aplicarla al servidor: `mysqldump`/respaldo y permiso del usuario.
- `media-sniff` solo reconoce PNG/JPEG/WebP; video y audio exigen ampliarlo (MP4/MOV, WAV/MP3 como mínimo).
- Lo no documentado por la ficha se trata como **no admitido** hasta probarlo en real.

## Enfoque elegido

**Perfiles de modelo como datos + un adaptador de video genérico.** Cada modelo declara: ID remoto, modos, casillas de referencia con máximos y formatos, duraciones, resoluciones, proporciones, audio, incompatibilidades, regla de tarifa, ruta de consulta y ruta del resultado. El adaptador valida y traduce según el perfil. Descartado: un adaptador de código por modelo (cada modelo nuevo = código nuevo); solo Seedance (no cubre lo pedido).

**Lía director = reglas filtran, Lía ordena.** Las reglas descartan los modelos que no pueden hacer la escena (referencias, duración, audio, resolución, proporción). Lía recibe la escena y solo los candidatos; responde JSON validado contra el catálogo (modelo, motivo, concesión); un ID fuera de los candidatos se descarta. Sin clave de Lía, se muestra el orden por reglas. Descartado: Lía con el catálogo completo (puede inventar capacidades, gasta más tokens).

## Perfiles (de las fichas, leídas 2026-12-18; detalle en `docs/proveedores.md`)

| | Seedance 2.5 | Seedance 2.5 Flash | Veo 3.1 (Fast / Quality oficial) | Muse Video 2.0 Ext | Kling V4 |
|---|---|---|---|---|---|
| ID remoto | `seedance-2.5` | `seedance-2-5-flash` | `veo3.1-fast-official`, `veo3.1-quality-official` | `muse-video-2-ext` | `kling-v4` |
| Duración | 4–30 o -1 (auto) | 4–30 o -1 | 4, 6, 8 | 4–30 | 3–30 |
| Resolución | 480p/720p/1080p/4k | 480p/720p | 720p/1080p/4K | 720p/auto | 720p/1080p |
| Proporción | 16:9 4:3 1:1 3:4 9:16 21:9 adaptive | igual | 16:9, 9:16 | 1:1 16:9 9:16 4:3 3:4 3:2 2:3 21:9 | 16:9 9:16 1:1 21:9 |
| Primer / último fotograma | sí / sí (exige `adaptive`) | sí / sí | sí / sí | sí / sí | sí / sí + hasta 8 intermedios |
| Imágenes de referencia | ≤30 | ≤10 (con fotogramas) | no | ≤10 adjuntos en total | ≤10 |
| Video de referencia | ≤10 (2–30 s, total ≤30 s) | ≤5 | no | ≤120 s c/u | ≤5 (total ≤30 s) |
| Audio de referencia | ≤10 (2–30 s) | ≤5 | no | sí | ≤3 (5–30 s) |
| Audio de salida | `generate_audio` (def. sí) | igual | `generate_audio` (def. no) | `generate_audio` (def. sí) | **siempre, no se apaga** |
| Consulta | `/v1/tasks/{id}` | igual | igual | igual | **`/v1/videos/generations/{id}`** |
| Respuesta creación / ruta del video | `data[0].task_id` / `data.result.videos[0].url[0]` | igual | sin ruta documentada | igual | **no documentadas** |

Notas: Veo Lite (`veo3.1-lite`) queda en el catálogo sin adaptador (solo texto, 8 s). Muse: sus `role` de `image_with_roles` no están documentados, se usan `first_frame_image`/`last_frame_image`. Kling V4 y Veo oficial: formatos y tamaños de archivo no documentados. Kling con audio siempre activo: si la escena pide silencio, se advierte y el recomendador lo descarta para ese caso. Tarifas: ninguna ficha da importes; todo arranca en "Costo desconocido" hasta cargar una tarifa manual (regla de la Etapa 1).

## Decisiones tomadas por el operador

- Solo simulación por ahora.
- Una escena admite 1 o más imágenes de referencia, primer y último fotograma, audio y video de referencia (según el modelo).
- Elegir el modelo de generación por escena; Lía sugiere según lo que se va a crear; Lía como director de video.
- Los cinco modelos listados.

## Mis llamadas (corregibles)

- Veo 3.1 = `veo3.1-fast-official` y `veo3.1-quality-official` (mismo contrato, dos entradas); Lite sin adaptador.
- Kling 4.0 = `kling-v4` (no Flash ni 4.5-preview).
- Combinación no documentada (p. ej. primer fotograma + referencias en Kling/Muse) = rechazada con aviso; se relaja en el perfil tras probar en real.
- Cada toma guarda modelo, parámetros, referencias, hash del prompt y revisión de la escena.
- El simulador de video produce un MP4 mínimo válido para que la descarga, el sniff y la reproducción (con `Range`) se prueben con archivos reales.
- Sugerencias de Lía no se guardan en la escena hasta que el operador pulsa "Usar este modelo".
- **Tomas simuladas aprobables:** a diferencia de las variantes de imagen, una toma simulada se puede aprobar (si no, el criterio de salida no se prueba sin gastar). Sigue marcada "SIMULADA"; la Etapa 3 no debe exportar tomas simuladas.
- **Contrato de campos:** ya volcado a `docs/proveedores.md` (sección Video). El adaptador se construye contra esa sección. Lo que ahí figure como "no dice" se trata como no admitido.
- **Dónde viven las elecciones de la escena:** en `scenes.settings` bajo una clave `production` (`modelId`, `params`, `refs: [{assetId, role}]`), validada en servidor al cotizar. Sin tabla nueva de referencias. Roles internos: `first_frame`, `last_frame`, `reference_image`, `reference_video`, `reference_audio`. Cualquier archivo de video de la misma marca (incluida una toma anterior) puede ser referencia de video.
- **Cuándo una toma queda "basada en otra versión":** cuando el hash canónico de lo que se enviaría hoy (prompt, referencias con sus roles, modelo, parámetros) difiere del `input_hash` de la toma. No depende de `scenes.revision`: renombrar la escena no invalida nada.
- **Matriz de combinaciones:** la aplica el constructor leyendo la sección Video: se permite lo que la ficha admite (Seedance: fotogramas + referencias + video + audio, con el aviso de que los fotogramas pasan a referencia cuando hay video o audio) y se rechaza lo que callan. Muse cuenta ≤10 adjuntos en total.
- **Lía director:** una llamada por clic en "Recomendar modelos" (por escena, o por video: una sola llamada con todas las escenas y una sugerencia por escena más un resumen). No se guarda la respuesta. No se registra en el libro de costos: es coherente con el resto de Lía hoy; el tope de gasto mensual de Anthropic se pone en Console (pendiente ya anotado).
- **Duración y formato de video/audio sin dependencias:** se leen MP4/MOV (átomo `mvhd`) y WAV (cabecera). Si no se puede determinar (MP3 VBR, MP4 fragmentado), se acepta con aviso "duración no verificada": el proveedor valida y, según las fichas, rechaza con 400 sin cobro.
- **Tarifas en simulación:** se siembran tarifas simuladas ficticias por modelo (segundo × resolución) para probar el cálculo; en modo real todo sigue como "Costo desconocido" hasta cargar una tarifa manual. Los topes (USD 2/trabajo, 10/proyecto, 20/mes) no se tocan ahora; se revisan al activar el modo real, porque 30 s a 1080p puede rebasar 2 USD.

## Para el constructor

- Cómo generalizar `quotes`/`jobs`/`job_outputs` (sujeto imagen o escena) y la migración 006, manteniendo verdes las pruebas de la Etapa 1.
- Esquema de `takes`, selección aprobada y "basada en otra versión".
- Regla de tarifa por segundo × resolución, con segundos de entrada donde el modelo los cobre (Seedance y Kling suman video de entrada; Muse no lo documenta para referencias) y reserva de 30 s con `duration: -1`.
- Sintaxis de mención de referencias dentro del prompt (`@Image1`, `@图片1`…): el prompt se envía tal cual; ayuda visual por modelo.
- Ampliación de `media-sniff` y de la subida a video/audio; duración y dimensiones leídas del contenedor.
- Interfaz: casillas dependientes del modelo, comparación de dos tomas, panel de Lía director (estilo existente, DESIGN.md).
- Pruebas: payload mínimo y con referencias por perfil, rechazo antes de reservar, un solo POST por trabajo, Lía sin gastar, ID de modelo inventado por Lía descartado.
