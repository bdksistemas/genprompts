# BDK Creative Studio | Instrucciones de implementación para Claude Code

**Punto de partida:** Prompt Studio IA Video 0.1.0, documentado el 18 de diciembre de 2026.  
**Objetivo:** convertir el proyecto existente en un estudio interno que produzca imágenes, clips y anuncios completos descargables, conservando el trabajo creativo y los datos actuales.

## 1. Encargo y forma de trabajar

Trabaja en el repositorio existente. Lee primero las instrucciones del repositorio, README, PROGRESO.md, ESTRUCTURA-PROMPTS.txt y el código real. El diagnóstico original describe una versión, no garantiza que el repositorio siga igual. Identifica cambios locales y respétalos. Anota en PROGRESO.md qué encontraste, qué reutilizarás y en qué orden. Continúa con la implementación por entregas funcionales. Evita una reescritura completa y mantén ejecutable el sistema entre entregas.

La persona que opera el estudio debe poder escribir una idea, usar o saltarse a Lía, revisar referencias, parámetros y costo, pulsar **Generar**, cerrar la pestaña y regresar a descargar el archivo. Para un anuncio de varias escenas, debe poder elegir una toma por escena y exportar un MP4 completo. Para una imagen independiente, debe poder empezar desde la marca sin crear un video ficticio.

Uso inicial privado, un operador, varias marcas y clientes. Interfaz en español de México. La operación diaria debe funcionar sin Claude Code, Codex ni MCP. APIMart produce los medios mediante HTTP desde el backend. **Decisión 2026-12-18: Lía usa la API de Claude (Anthropic) en lugar de OpenAI/ChatGPT**, con `ANTHROPIC_API_KEY` de Console solo en el backend (la suscripción de Claude Code no puede usarse desde un servidor propio; el plan Max incluye créditos de API mensuales que sí aplican a esa clave). Donde este documento dice OpenAI para Lía, léase Claude; los topes de gasto y el registro de uso aplican igual. Nivel superior de navegación: Marca > Proyecto > Video > Escena. Panel: menú izquierdo, contenido al centro, Lía a la derecha. Las consultas de estado, transferencias, validaciones, cálculos y montajes se resuelven con código convencional.

**Límite de ejecución:** desarrolla y prueba con respuestas simuladas por defecto. No gastes saldo real, publiques en producción ni sustituyas datos originales sin autorización expresa para esas acciones. Si faltan claves, completa el resto con pruebas locales y deja identificadas las verificaciones pendientes. Nunca presentes un ejemplo simulado como una generación real.

## 2. Qué conservar y cómo evolucionarlo

| Componente actual | Instrucción |
|---|---|
| Node nativo en server.mjs, HTML, CSS y JS puro en public/ | Conservar el stack inicialmente. Extraer módulos por responsabilidad. Evitar migrar de framework mientras se integra la producción. Justificar dependencias nuevas y fijar versiones. |
| Proyecto → Video → Escena | Conservar IDs, orden, campos, saltos de línea, selección y restricciones. Agregar Imágenes como colección hermana de Videos. Permitir que una imagen aprobada sea referencia de una escena. |
| Proyecto, Video, Guion y Escena | Mantener las pestañas en el flujo de video. Añadir tomas y generación en Escena, montaje en Video y acceso global a Biblioteca y Actividad. |
| Plan maestro y extracción por expresiones regulares | Mantener lectura de planes antiguos, E1, Escena 2, locución, limpieza y totales. Añadir estructura editable y sincronización asistida, descrita abajo. |
| Plantillas locales, suggest-settings, generate-prompt y assistant-chat | Conservar los tres caminos y añadir entrada manual directa. Ningún cambio de formulario debe disparar llamadas pagadas por sí solo. |
| Lía y ESTRUCTURA-PROMPTS.txt | Conservar contexto de marca, español, prompt en inglés, diálogo literal en su idioma, últimos 12 mensajes, atajos y guardado acordado. Separar reglas de imagen y video. |
| Ajustes de escena | Mantener formatos UGC, podcast, dualcast, producto, skincare, retoque, cámara, voz, acento, gestos, música, iluminación, guardas y nivel de detalle. Distinguir instrucciones creativas de parámetros reales de API. |
| GET/PUT /api/studio y data/studio.json | Crear importador y transición controlada a escrituras por entidad. Retirar el PUT global del cliente antes de habilitar trabajos concurrentes. |
| Autenticación, CORS, límites, CA adicional, secretos en servidor | Conservar y probar. Separar rutas de archivos y procesos largos de los límites de JSON y del timeout de OpenAI. |
| README y PROGRESO.md | Renombrar producto visible a BDK Creative Studio. Documentar instalación, recuperación, pruebas y cambios. Evitar romper rutas o claves históricas por el cambio de nombre. |

Antes de refactorizar, crea pruebas de caracterización con datos ficticios para el motor local, diálogos, guiones, totales, validación de IDs, guardado y reapertura. Conserva los límites actuales de 100 proyectos, 300 videos por proyecto, 1 000 escenas por video y textos de 30 000 caracteres al importar. Si un modelo acepta menos, impide el envío y conserva el original completo.

## 3. Flujo que deberá tener el estudio

### Inicio y marca

Mostrar proyectos recientes, trabajos activos, fallos recuperables y últimas piezas. Desde un proyecto ofrecer **Nueva imagen**, **Nuevo video**, **Subir material** y **Continuar**. Mantener audiencia, oferta, tono y restricciones. Añadir kit de marca con logos originales claros y oscuros, colores, tipografías disponibles, ejemplos, CTA, sitio web y restricciones de uso. Permitir duplicar una plantilla sin copiar gastos ni tareas. Aislar referencias y conversaciones por proyecto.

### Imagen independiente

1. Elegir creación desde texto, edición con referencia o variación compatible. Admitir prompt escrito, plantilla local o asistencia de Lía. Permitir pegar o arrastrar archivos y elegir recursos de la biblioteca.
2. Elegir formato de salida, cantidad, modelo y calidad disponibles. Mostrar qué material se enviará, la versión exacta del prompt y el estimado antes de generar.
3. Mostrar resultados en galería con ampliación, comparación de dos versiones, favorito, aprobación, descarga original, exportación, duplicación y **Usar como primer fotograma**. Cada variante conserva su origen.
4. Separar la resolución nativa del modelo del tamaño de entrega. Ofrecer ajuste proporcional, recorte con punto focal o relleno sin deformar. Previsualizar recortes, advertir ampliaciones y verificar las dimensiones del archivo exportado. Conservar el original.
5. Incluir presets editables de 1080 × 1350, 1080 × 1920, 1600 × 900, 900 × 1200 y 1200 × 400. Para portadas de Mi Zona Comercial superponer una guía opcional de 1200 × 400 en el lienzo 1600 × 900, desde (200,250) hasta (1400,650). La guía nunca se imprime. No asumir que el recorte vertical funciona sin revisión.

Para mantener logotipos, pantallas de software, precios y ortografía exactos, permitir generar solo el fondo y componer encima archivos originales y texto editable. Proveer posición, escala proporcional, alineación, orden de capas y márgenes. Ofrecer versión limpia y versión con marca. No pedir al generador que redibuje un logotipo que debe conservarse intacto.

### Video y escenas

1. Desde el plan maestro, ofrecer **Crear o actualizar escenas**. Mostrar vista previa de altas, cambios y conflictos. Identificar cada escena por ID estable, con orden, duración objetivo, acción, diálogo, voz en off, texto sobreimpreso, audio y referencias. Conservar el plan libre. Si el análisis es ambiguo, marcarlo para edición. Repetir la importación no debe duplicar escenas ni borrar trabajos previos.
2. Mantener extracción automática si el guion está vacío. Para guiones editados mostrar diferencias antes de reemplazar. Separar duración planeada, solicitada al modelo y real medida. No usar líneas de créditos del guion para facturar.
3. En cada escena permitir texto a video, imagen a video, generar primero una imagen, importar clip propio o usar una placa estática con movimiento local. Habilitar primer/último fotograma, referencias múltiples y audio solo donde proceda. Reutilizar talento, producto y locación con referencias fijas. Advertir que la continuidad facial o de producto requiere revisión.
4. Producir una toma o un lote explícito de escenas seleccionadas. Mostrar cantidad de solicitudes, estimación total y advertencias. Por defecto excluir escenas aprobadas y trabajos activos. Si una referencia depende de otra generación, esperar a que exista y se apruebe antes de enviar la siguiente.
5. Conservar todas las tomas. Permitir reproducir, comparar, seleccionar, recortar entrada/salida, reemplazar con archivo propio y regenerar una escena aislada. Cambiar un prompt marca la toma anterior como basada en otra versión, sin eliminarla. Una nueva toma no cambia la selección aprobada automáticamente.
6. Montaje sencillo con reordenamiento, cortes, fundidos opcionales, placas, logo, CTA, voz y música importadas, volumen por pista, silencio, subtítulos editables y previsualización. Separar voz nativa de locución externa para evitar duplicaciones. Si el proveedor combina voz y música, no prometer separación de pistas. Si el usuario pide silencio total, verificar o retirar audio al exportar.
7. Renderizar en servidor con FFmpeg y medir con ffprobe. Normalizar tamaño, orientación, FPS, audio y duración. Exportar MP4 H.264 con yuv420p y AAC cuando haya audio, optimizado para reproducción web. Validar duración y reproducción. Conservar el montaje como versión con IDs de tomas, capas y ajustes exactos. Permitir volver a exportar sin repetir generaciones. Remotion queda como extensión para plantillas animadas avanzadas si FFmpeg resulta insuficiente.

**Criterio de entrega:** un clip individual y un anuncio terminado son productos distintos. Mostrar **Descargar toma** y **Exportar video completo** por separado. Ante escenas faltantes, identificarlas y bloquear el botón de exportación final hasta resolverlas. Permitir vista previa parcial claramente identificada.

## 4. Documentación oficial que debes consultar antes de integrar

Abre estas fuentes desde el entorno de desarrollo. Registra en docs/proveedores.md la fecha, URL, modelo, campos admitidos, restricciones, ejemplos depurados y pruebas realizadas. Si una ruta cambia, localízala desde el índice. Ante discrepancias entre una ficha específica y un ejemplo genérico, verifica el contrato del modelo. No inventes endpoints, tarifas ni parámetros.

| Fuente | Para qué usarla |
|---|---|
| [Índice para agentes de APIMart](https://docs.apimart.ai/llms.txt) y [portal de documentación](https://docs.apimart.ai/) | Descubrir manual vigente, autenticación, errores y modelos. Leer las secciones pertinentes. |
| [GPT Image 2](https://docs.apimart.ai/en/api-reference/images/gpt-image-2/generation) | Primera integración candidata para texto a imagen y referencias. Revisar tamaños, calidad, cantidad, formatos y image_urls. |
| [Seedance 2.5](https://docs.apimart.ai/en/api-reference/videos/seedance-2-5/generation) | Primera integración candidata de video. Validar entradas, roles, duración, referencias y combinaciones excluyentes. |
| [Seedance 2.5 Flash](https://docs.apimart.ai/en/api-reference/videos/seedance-2-5-flash/generation) | Segundo perfil opcional. Revisar esquema propio y audio. |
| [Estado de tareas](https://docs.apimart.ai/en/api-reference/tasks/status) | Consulta, respuestas, errores, resultados y caducidad. |
| [Webhook de finalización](https://docs.apimart.ai/en/api-reference/tasks/webhook) | Extensión opcional al desplegar con HTTPS. |
| [Registros y precios de cuenta](https://docs.apimart.ai/en/api-reference/account/request-logs) y [catálogo de video](https://apimart.ai/model/video) | Verificar precios, unidades y posibilidades reales de conciliación. No suponer que la clave de generación da acceso a datos administrativos. |
| [OpenAI Responses](https://platform.openai.com/docs/api-reference/responses/create) y [salidas estructuradas](https://platform.openai.com/docs/guides/structured-outputs) | Conservar y validar el trabajo de Lía. |
| [FFmpeg](https://ffmpeg.org/ffmpeg.html), [filtros](https://ffmpeg.org/ffmpeg-filters.html) y [ffprobe](https://ffmpeg.org/ffprobe.html) | Composición, audio, formatos y verificación de entregables. |

### Contrato inicial de APIMart

- Base de generación https://api.apimart.ai con Authorization Bearer desde el servidor y cuerpo JSON. Comprobar código HTTP, código lógico y estructura antes de marcar aceptación.
- Imagen por POST /v1/images/generations. Video por POST /v1/videos/generations. Guardar los identificadores devueltos en data[].task_id. Verificar las variantes de respuesta de cada perfil. Una solicitud puede devolver varias salidas.
- Para tareas compatibles, GET /v1/tasks/{task_id}. Si la ficha exige otra ruta, implementarla en el adaptador específico. Conservar estado remoto, fecha de última consulta y progreso solo cuando el proveedor lo reporte. Normalizar resultados anidados, URL en arreglo y expiración cuando existan. Probar con respuestas de cada modelo.
- Los identificadores documentados de partida son `gpt-image-2`, `seedance-2.5` y `seedance-2-5-flash`. La puntuación cambia. Verifica disponibilidad para la cuenta y vigencia antes de activarlos. No cambiar automáticamente de modelo, duración, audio o precio.
- Crear un catálogo versionado con ID interno, ID remoto, capacidades, campos requeridos, valores válidos, incompatibilidades, límites de archivos, regla tarifaria, fecha y enlace. Mantener separado el selector de redacción de prompts del selector de producción. Los modelos antiguos sin adaptador siguen disponibles para redactar y copiar prompts.
- Cada adaptador debe implementar validación, traducción de ajustes, estimación, envío, consulta y lectura de resultados. Crear casos de prueba de payload mínimo y con referencias por perfil. No pasar el objeto settings completo a APIMart. Por ejemplo, un gesto suele ir en el prompt. Una relación de aspecto debe mapearse al campo específico del modelo.
- Si el formulario pide 20 segundos y el modelo elegido admite menos, ofrecer opciones compatibles o división manual con nueva estimación. Para un formato final no admitido ofrecer encuadre y recorte posterior con vista previa. Nunca modificar silenciosamente el pedido.

### Lía como asistente de producción

Añadir contextos de imagen, revisión de toma y montaje. Permitir sugerir un desglose en escenas o variantes sin ejecutarlas. Validar JSON con esquema y referencias del proyecto antes de aplicarlo. Mostrar diferencias cuando sobrescriba trabajo editado. La selección de modelo de OpenAI debe mapearse a IDs habilitados para la cuenta, sin confiar en los alias visuales existentes. Si falla OpenAI, conservar el borrador y permitir producción manual. Si falta APIMart, mantener preproducción, archivos propios y montaje.

Separar los permisos de proponer, editar y gastar. Ni un mensaje de Lía ni un texto importado autorizan una generación. Evitar enviar catálogos enteros, binarios y conversaciones ajenas. Usar solo referencias elegidas y contexto pertinente. No usar IA para consultar progreso ni calcular costos. Desactivar análisis automático de cada resultado salvo que se solicite.

## 5. Persistencia y procesamiento confiable

**Propuesta técnica para el nuevo despliegue:** Node en Dokploy, MySQL 8 con InnoDB y migraciones, proceso worker persistente y almacenamiento privado. Reutilizar MySQL si está disponible. Para desarrollo ofrecer configuración reproducible local. Si ya hay persistencia transaccional equivalente en el repositorio, aprovecharla. Comenzar con cola en la misma base de datos y sin Redis. Separar API y worker en procesos del mismo código. El frontend podrá ejecutarse en Vercel.

### Entidades mínimas

| Grupo | Datos que debe conservar |
|---|---|
| projects, videos, scenes, images | Contexto y ajustes actuales, orden, revisión, fechas y pertenencia. |
| revisions, templates | Plan, guion, prompt, parámetros y referencias por versión significativa. Guardar siempre la versión enviada. |
| assets, asset_links | Proyecto, uso, origen, clave privada, SHA-256, tipo detectado, dimensiones, duración, bytes, variante y relación con originales. |
| jobs, provider_tasks, job_events | Acción única, estado, perfil, instantánea inmutable sin secretos, ID remoto, sondeos, bloqueo temporal, error depurado y trazabilidad. |
| takes, selections, renders | Resultados por tarea, selección aprobada por escena y versión del montaje. |
| rates, cost_entries | Tarifa vigente al enviar, moneda, unidades, estimación, reserva, cargo, devolución y evidencia. |

Usar claves foráneas, restricciones de unicidad e índices por proyecto, estado, próximo sondeo e ID remoto. Diferenciar tareas locales y remotas. Guardar archivos fuera del JSON y de las tablas de negocio. No sobreescribir con una URL temporal el identificador de un archivo propio.

### Migración sin pérdida

1. Detectar datos y esquema reales. Con la aplicación antigua sin escrituras, respaldar studio.json fuera del directorio público y obtener checksum. Si falta el archivo, permitir instalación vacía sin simular una migración exitosa.
2. Crear comando de simulación que valide IDs, duplicados, huérfanos y tamaños. Preservar ajustes desconocidos en un campo de compatibilidad. Informar conflictos sin truncar.
3. Importar por transacción, con identificadores de origen únicos y registro de ejecución. Convertir prompts y planes actuales en revisión inicial. Conservar costo manual y créditos históricos como datos legados. Repetir la importación no debe duplicar ni pisar ediciones posteriores.
4. Comparar conteos, relaciones y contenido antes/después. Probar restauración en entorno aislado. Cambiar al nuevo almacenamiento sin permitir dos fuentes activas. Documentar reversión y cómo proteger ediciones posteriores al corte.
5. Guardar cambios parciales con revisión esperada. Si otra pestaña modificó la entidad, devolver 409 y ofrecer comparar, recargar o guardar copia. Vaciar cambios pendientes antes de generar y asociar el trabajo a la revisión exacta mostrada.

### API interna propuesta

Conservar rutas creativas actuales. Añadir CRUD por entidad y las siguientes operaciones equivalentes, ajustando nombres al repositorio.

| Ruta interna | Comportamiento |
|---|---|
| GET /api/models | Perfiles habilitados con capacidades, sin secretos. |
| POST /api/assets y GET /api/assets/:id/download | Subida segura y descarga autorizada. |
| POST /api/quotes | Validar la versión de entrada, devolver desglose, vigencia y advertencias sin generar. |
| POST /api/jobs | Recibir quoteId, revisión e Idempotency-Key. Confirmar límites y devolver 202 con jobId local. |
| GET /api/jobs y GET /api/jobs/:id | Actividad paginada y detalle. Leer la base local, sin consultar al proveedor por cada pestaña. |
| POST /api/jobs/:id/reconcile | Consultar un ID remoto existente sin volver a crear la tarea. |
| POST /api/jobs/:id/recover | Reintentar únicamente la descarga pendiente. |
| POST /api/scenes/:id/select y POST /api/videos/:id/renders | Seleccionar toma y renderizar una versión congelada del montaje. |

### Flujo de trabajos y prevención de cobros repetidos

1. Crear trabajo, reservar presupuesto y registrar clave de idempotencia en una transacción. La misma clave con igual contenido devuelve el trabajo previo. Con contenido diferente devuelve conflicto. Doble clic, reconexión y recarga deben conservar la clave de la misma acción.
2. El worker reclama un trabajo con bloqueo temporal renovable y registra el intento de envío antes del POST. Liberar la transacción antes de llamar a la red. Guardar cada ID remoto inmediatamente. Comenzar con concurrencia de generación 1, configurable según la cuenta.
3. **Si el POST pudo haberse aceptado y se pierde la respuesta, marcar “Envío por verificar”.** Esto también aplica si el proceso muere durante el envío. No reenviar automáticamente ni liberar la reserva como si fuera un rechazo. Conciliar con registros o ID remoto verificado. La idempotencia local no garantiza ejecución única en el proveedor. Solo usar idempotencia remota si está documentada.
4. Con ID confirmado, programar consultas persistentes siguiendo la cadencia documentada, con espera creciente, variación aleatoria y respeto de Retry-After. Reintentar lecturas ante errores transitorios. Tras reinicio, retomar el sondeo. Si tarda demasiado mostrar “Demorado”, última actualización e ID copiable. El tiempo de espera local no demuestra fallo remoto. No inventar porcentajes.
5. Al completar, pasar a “Descargando”. Filtrar destinos permitidos, descargar en streaming a temporal, validar medios, guardar por clave única y registrar todos los resultados. Marcar “Disponible” solo cuando los archivos estén accesibles en almacenamiento propio. Si faltan salidas, mostrar “Parcial” y recuperar las pendientes sin regenerar.
6. Ante URL vencida volver a consultar la tarea si procede. Si no se recupera, informar y ofrecer importar archivo. Separar “Recuperar archivo” de “Generar otra toma”, que exige nueva estimación y confirmación.
7. Cancelar localmente trabajos aún en cola. Para enviados mostrar solo acciones reales del proveedor. Dejar de observar no garantiza cancelación ni reembolso. Si se agrega webhook, verificarlo según documentación, procesar eventos repetidos sin duplicar salidas y conservar sondeo de respaldo. Si no hay autenticación verificable, usar el aviso solo para programar una consulta autenticada.

## 6. Costos y decisiones antes de gastar

Mostrar el resumen junto al botón de generación. Incluir proveedor, modelo exacto, cantidad, segundos, resolución, audio, referencias, precio unitario, moneda y total. Cotizar cada elemento del lote. Invalidar la cotización si cambian parámetros, tarifa, referencias o versión del prompt. No fijar precios de ejemplo en producción.

- Calcular con decimales y reglas por modelo, incluyendo mínimos, escalones, duración de entrada o multiplicadores solo cuando correspondan. Guardar moneda original, tipo de cambio a MXN con fuente y fecha, y monto convertido. Si falta cambio, mostrar la moneda original.
- Separar estimado, reservado, cobrado confirmado y reembolsado. Un cargo conciliado reemplaza su estimación en el total correspondiente. No sumar ambos. Si el proveedor no revela costos por tarea, permitir conciliación manual con evidencia y mostrar “Sin confirmar”. Un fallo no implica costo cero.
- Cuando falte tarifa mostrar “Costo desconocido”. Solicitar confirmación específica o tarifa manual. Si hay tope estricto, bloquear solicitudes sin cota de costo verificable. Aplicar topes configurables por lote, proyecto y periodo de forma transaccional, contando reservas concurrentes. No confundir límites internos con garantías del proveedor.
- Reportar costos por cliente, proyecto, pieza y toma, incluidas variantes descartadas. Separar OpenAI, APIMart y otros gastos manuales. Registrar uso devuelto por OpenAI cuando exista. Conservar el cálculo anterior del guion rotulado como estimación histórica.

**Ejemplo de prueba con cifras ficticias:** dos clips de 5 y 8 s a 0.10 USD/s dan 1.30 USD. Con cambio manual de 18 MXN/USD, el estimado es 23.40 MXN. Si se confirma un cargo de 1.20 USD por ambos, mostrar 21.60 MXN confirmados y liberar la reserva correspondiente. Reexportar con otro logo no crea cargos de generación.

## 7. Archivos, privacidad y operación

- Almacenamiento privado compatible con S3 en producción o volumen persistente compartido por API y worker con respaldo. En local usar directorio privado. Guardar originales, derivados y miniaturas separados. No depender del disco efímero de una función ni de enlaces de APIMart para el historial.
- Para referencias externas usar URL HTTPS firmada de lectura de un solo objeto y vigencia suficiente para que el proveedor lo obtenga, o el mecanismo de carga admitido por ese modelo. Una ruta local o localhost no será accesible desde APIMart. En desarrollo probar con almacenamiento de prueba privado o un método de entrada documentado. No publicar carpetas completas.
- Limitar tipos, bytes, dimensiones, duración y cantidad por ruta. Validar contenido real, sanear nombres y metadatos sensibles. Separar subidas del límite JSON de 1 MB. No reenviar Authorization a un CDN. Bloquear URLs arbitrarias hacia redes privadas, redirecciones inseguras y rutas fuera del almacén. Ejecutar FFmpeg con argumentos separados, sin shell ni filtros libres del usuario, con límites de recursos y temporales aislados.
- Mantener claves de ambos proveedores exclusivamente en backend. Proteger archivos, miniaturas, costos y endpoints. Conservar Basic Auth para uso privado bajo HTTPS y validación de origen en operaciones de escritura. Para Vercel y Dokploy preferir mismo origen mediante proxy si los límites lo permiten, o configurar explícitamente origen, preflight y autenticación entre dominios. Probar subidas grandes y reproducción con solicitudes Range. No incrustar contraseñas en el frontend.
- Indicar qué archivos saldrán a cada proveedor. No compartir automáticamente referencias entre clientes. Permitir archivar y controlar borrado de material usado en montajes. Eliminar temporales huérfanos, nunca originales vigentes por defecto. Respaldar base y archivos coordinadamente y comprobar recuperación.
- Preparar .env.example sin valores reales. Mantener OPENAI_API_KEY, OPENAI_MODEL, APP_USERNAME, APP_PASSWORD, APP_ORIGIN y PORT. Proponer APIMART_API_KEY, DATABASE_URL, STORAGE_DRIVER, MEDIA_ROOT, configuración privada de objetos, WORKER_CONCURRENCY, FFMPEG_PATH, FFPROBE_PATH y ENABLE_LIVE_GENERATION=false para pruebas. Documentar cuáles son obligatorias por entorno. Excluir secretos, medios y respaldos de Git y logs.
- Entregar configuración reproducible de API y worker en Dokploy, frontend en Vercel, migración previa, comprobación de salud de la cola, espacio disponible, último latido del worker y errores sin secretos. Si el worker se detiene, advertirlo en Actividad. No depender del navegador abierto para seguir trabajando.

## 8. Secuencia de implementación

Completa cada etapa con pruebas y una demostración reproducible. Evita dedicar la primera entrega a un tablero sin producción operativa.

| Entrega | Construir | Criterio de salida |
|---|---|---|
| 0. Protección | Inventario, pruebas del sistema antiguo, respaldo, migración y control de versiones | Recuperar un proyecto anterior con su guion, ajustes y prompts intactos. |
| 1. Imagen de extremo a extremo | Recursos, perfil de imagen, cotización, cola, worker, biblioteca y descarga | Crear y recuperar imagen independiente tras cerrar y reabrir, con y sin Lía. |
| 2. Video por escena | Seedance, referencias, tomas, seguimiento, costo y selección | Convertir una imagen aprobada en clip y comparar dos tomas sin perder la primera. |
| 3. Anuncio completo | Desglose, lote, montaje, audio, capas, exportaciones y presets de imagen | Entregar MP4 de varias escenas e imagen de tamaño exacto. Reexportar sin llamar a APIMart. |
| 4. Operación diaria | Plantillas, conciliación, respaldos, pruebas de fallos y despliegue | Repetir un proyecto para otra campaña, restaurar un respaldo y operar sin agentes. |

Las entregas 1 y 2 forman el primer producto utilizable. La entrega 3 es parte del objetivo solicitado para anuncios terminados. Dejar para después un editor multipista avanzado, clonación de voz, publicación automática, portal de clientes, cobro a terceros y catálogo masivo de proveedores. Priorizar primero un modelo de imagen y uno de video plenamente funcionales.

## 9. Pruebas de aceptación obligatorias

Usar node:test o equivalente, proveedor de prueba determinista y archivos multimedia locales válidos. Mantener npm run check y añadir comandos documentados de pruebas, migración y arranque. Las pruebas normales deben impedir cualquier salida a proveedores pagados.

- [ ] Migrar dos veces un conjunto legado. Comparar conteos y textos con acentos, saltos de línea y ajustes no reconocidos. Simular conflicto entre dos pestañas.
- [ ] Sin claves, redactar un prompt local, importar medios y montar un video. Con APIMart y sin OpenAI, enviar un prompt manual. Con OpenAI sin APIMart, conservar el flujo antiguo.
- [ ] Probar generación desde texto y desde referencia para cada perfil habilitado. Rechazar un parámetro incompatible antes de reservar dinero. Comprobar que una respuesta de Lía jamás inicia producción por sí misma.
- [ ] Doble clic, pérdida de respuesta, reinicio antes y después de recibir ID, dos workers y reintento de descarga. Verificar conteo de POST al proveedor. En estado incierto no debe aparecer un segundo envío automático.
- [ ] Simular 401, saldo insuficiente, 429, error temporal, demora prolongada, respuesta incompleta, múltiples archivos, expiración y falta de espacio. Mostrar acción específica y preservar lo recuperable.
- [ ] Comprobar que dos solicitudes simultáneas no rebasan un presupuesto compartido. Confirmar que un costo no disponible se distingue de cero.
- [ ] Verificar que otro proyecto no recibe referencias ajenas, que las rutas privadas exigen autenticación y que no aparecen claves ni URLs firmadas completas en consola, historial de errores o bundle público.
- [ ] Probar descarga después de expirar el vínculo remoto. Validar tipo, dimensiones, duración, audio y apertura del archivo real. Una miniatura o una URL externa por sí solas no cumplen la prueba.

### Demostraciones con casos de BDK

**Mi Zona Comercial.** Crear una portada de 1600 × 900 para un negocio de comida, revisar el área central, colocar el logo original y exportar fondo limpio, versión de marca y vertical 900 × 1200 con encuadre revisado. Verificar que la guía no aparezca en los archivos y que las variantes locales no creen tareas de IA.

**BDKGYM.** Crear un reel vertical de tres escenas con gancho, demostración mediante captura real del software y cierre con CTA. Generar dos opciones para el gancho, elegir una, importar la captura y componer el cierre localmente. Exportar 1080 × 1920 sin música. Modificar solo el CTA y demostrar que el número de solicitudes pagadas permanece igual.

**Creativos BDK.** Retomar una tarea demorada después de reiniciar el worker, descargar el resultado y mostrar costo total del proyecto incluyendo las tomas descartadas. Duplicar la plantilla para otro cliente sin transferir archivos privados ni cargos.

### Cierre de cada entrega

Actualizar PROGRESO.md con archivos tocados, decisiones, comandos ejecutados, resultados, riesgos, siguiente paso y cómo revertir. Entregar README actualizado, ejemplo de configuración, migraciones, guía de respaldo y pruebas. Indicar claramente qué se comprobó con simulador, qué se validó con medios locales y qué se verificó contra APIMart real.

Para la validación real, presentar antes el modelo, la cantidad de pruebas y el costo estimado. Con autorización, hacer una imagen y un clip compatibles reutilizando esa imagen, comprobar persistencia y descarga y comparar el consumo con la cuenta. Sin autorización dejar el procedimiento preparado y la integración rotulada como pendiente de validación real.
