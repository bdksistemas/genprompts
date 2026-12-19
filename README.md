# BDK Creative Studio

Estudio interno para crear prompts en ingles para videos con IA usando una mezcla de plantillas y Lía (API de Claude). Los datos viven en MySQL.

## Uso

1. Ejecuta `npm start`.
2. Abre `http://localhost:3000`.
3. Usa `Local` para generar con plantillas o `Lía` para refinar con IA.

## Primera vez en una maquina

1. Arranca MySQL (Laragon) y crea las bases:

   ```sql
   CREATE DATABASE bdk_creative_studio CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE DATABASE bdk_creative_studio_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

2. Copia `.env.example` a `.env` y completa `DB_*` (base de la app) y `DATABASE_URL_TEST` (base de pruebas, local).
3. `npm.cmd install`. Las tablas se crean solas al arrancar (o con `npm.cmd run migrate`).

## Desarrollo (cada sesion)

Con MySQL encendido, desde la carpeta del proyecto, en PowerShell:

```powershell
npm.cmd run dev          # inicia el servidor en http://localhost:3000
npm.cmd run check        # revisa sintaxis antes de terminar cambios
npm.cmd test             # pruebas (necesitan DATABASE_URL_TEST)
```

- Abre `http://localhost:3000` (si `APP_PASSWORD` esta en `.env`, entra con `APP_USERNAME`/`APP_PASSWORD`).
- El servidor no recarga solo: tras cambiar `server.mjs` o `.env`, detenlo con `Ctrl+C` y vuelve a correr `npm.cmd run dev`. Los cambios en `public/` solo requieren recargar el navegador (`Ctrl+F5`).
- Otro puerto: `$env:PORT=3001; npm.cmd run dev`.

## Activar Lía (API de Claude)

Crea un archivo `.env` basado en `.env.example`:

```env
ANTHROPIC_API_KEY=tu_api_key
ANTHROPIC_MODEL=claude-opus-5-5
APP_USERNAME=admin
APP_PASSWORD=una_contrasena_larga_y_unica
APP_ORIGIN=https://prompts.serverbdk.com
```

La clave se usa solo en `server.mjs`; nunca se expone al navegador.

## Produccion

Antes de publicar, configura una contrasena con `APP_PASSWORD` y `DB_*` hacia el MySQL del servidor. Si ejecutas con `NODE_ENV=production`, el servidor no inicia sin
esa variable. En el panel de hosting define tambien `NODE_ENV=production`.

Recomendado:

- Usar HTTPS en el proxy o panel de hosting.
- Mantener `.env` y `certs/` fuera del directorio publico, y respaldar la base MySQL (`mysqldump`).
- No publicar el subdominio como unica proteccion; la app ya incluye Basic Auth
  cuando `APP_PASSWORD` esta definido.
- Limitar el uso de la API key desde el panel de OpenAI si tu cuenta lo permite.

## Archivos principales

- `public/index.html`: interfaz.
- `public/app.js`: opciones, presets y motor local.
- `public/styles.css`: estilos.
- `server.mjs`: servidor HTTP, autenticacion y endpoints seguros para OpenAI.
- `server/`: acceso a MySQL (`db.mjs`), guardado por entidad (`studio.mjs`) y migraciones SQL (`migrations/`).
- `tests/`: pruebas con `node --test`.
- `ESTRUCTURA-PROMPTS.txt`: documento base del sistema de prompts.

## Imágenes (Etapa 1, proveedor simulado)

Pestañas **Imágenes** y **Actividad** (tras elegir una marca). Flujo: escribir el prompt (a mano o desde Lía) → elegir modelo de producción (el sistema recomienda uno según lo que quieres crear), tamaño de entrega, cantidad y referencias → **Cotizar** (muestra qué se enviará y cuánto cuesta) → **Generar**. El trabajo sigue aunque cierres la pestaña; el resultado queda en la **Galería**.

- **Todo es simulado**: no existe todavía el transporte HTTPS real hacia APIMart, así que es imposible gastar saldo. Las imágenes llevan el rótulo SIMULADO y no se pueden aprobar. Escenarios de falla para probar: añade `[[sim:nombre]]` al prompt (`lose_response_accepted`, `http_500`, `http_402`, `stuck`, `partial:2of4`, `url_expired_then_fresh`... lista en `server/providers/sim-transport.mjs`).
- Un trabajo hace **un solo envío** en su vida. Si no se sabe si el proveedor lo recibió queda en "Envío por verificar": se concilia pegando el ID de la tarea (solo consulta) o se cierra con evidencia. Nunca se reenvía solo.
- Costos: sin tarifa publicada el costo es "desconocido" (no cero) y exige una cota. Topes iniciales (USD, estrictos): 2 por trabajo, 10 por proyecto, 20 al mes (`GET/PUT /api/budgets`). Tarifa manual con evidencia: `PUT /api/rates/gpt-image-2`.
- Medios privados en `MEDIA_ROOT` (por omisión `data/media`), servidos tras autenticación con `Range`. Respaldar junto con la base.
- Contra una base que no es local el servidor **no aplica migraciones solo**: respalda con `mysqldump` y ejecuta `npm run migrate`.
- Documentación del proveedor: `docs/proveedores.md` (portal https://docs.apimart.ai/es).

## Producción de video (Etapa 2, proveedor simulado)

Pestaña **Producción** (tras elegir una escena). Flujo: el prompt es el de la pestaña Escena → elegir modelo (Seedance 2.5, Seedance 2.5 Flash, Veo 3.1 Fast/Quality, Muse Video 2.0 Ext, Kling V4), duración, resolución, proporción y audio → referencias por rol (primer/último fotograma, imágenes, video y audio de referencia; solo aparecen las que el modelo admite) → **Cotizar** → **Generar**. Cada generación suma una **toma** a la escena; se pueden comparar de a dos y **aprobar** una (solo una por escena). Una toma queda "basada en otra versión" si cambia el prompt, el modelo, los parámetros o las referencias.

- **Todo es simulado**: el clip es un MP4 diminuto (`server/providers/fixtures/sim-clip.mp4`); no existe transporte real, así que no se gasta nada. Las tomas llevan el rótulo SIMULADO y aun así se pueden aprobar para probar el flujo; la Etapa 3 deberá negarse a exportarlas.
- **Recomendar modelos** (Producción y vista Video): Lía solo propone entre los modelos que cumplen lo pedido, separando "Dato de la ficha" de "Opinión de Lía". Sin `ANTHROPIC_API_KEY` usa el orden por reglas. Nunca cotiza, genera ni cobra.
- En el diálogo de una imagen, **Usar como primer fotograma** la pone en la escena activa.
- Referencias de video/audio: tope por archivo `MAX_UPLOAD_VIDEO_BYTES` (por omisión 200 MB, ver `.env.example`); las imágenes siguen con `MAX_UPLOAD_BYTES`. El tipo se decide por el contenido, no por el `Content-Type`.
- Hace falta la migración 006; contra una base que no es local se aplica con `npm run migrate` tras respaldar.
