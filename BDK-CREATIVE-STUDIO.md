# BDK Creative Studio — Qué hace el sistema hoy

> Nombre anterior: "Prompt Studio IA Video" (el código y el README aún usan ese nombre).
> Estado al 2026-12-18. Versión 0.1.0, uso local de un solo usuario.

## 1. Propósito

Aplicación web para **planear anuncios en video con IA y producir los prompts de cada escena**. No genera el video: genera, en inglés, el texto listo para pegar en un modelo de video (Seedance, Veo, Kling, Runway, Pika, Sora u otro).

Cubre el flujo completo de preproducción:

1. Definir la marca/proyecto.
2. Definir cada video y su plan maestro (escena por escena).
3. Extraer el guion de voz en off y estimar créditos, segundos y costo.
4. Configurar cada escena y obtener su prompt final.

Una asistente de IA llamada **Lía** (director creativo y estratega de marketing) acompaña todo el flujo.

## 2. Modelo de datos

```
Proyecto
 ├─ nombre, descripción, audiencia, oferta, tono, restricciones
 └─ Videos[]
     ├─ título, objetivo, plataforma, CTA
     ├─ plan maestro (texto en español)
     ├─ guion (texto) y costo aprox. en pesos
     └─ Escenas[]
         ├─ nombre
         ├─ settings (toda la configuración del formulario)
         └─ prompt final actual (sin historial de versiones)
```

Límites del servidor: 100 proyectos, 300 videos por proyecto, 1000 escenas por video, hasta 30 000 caracteres en plan, guion y prompt.

## 3. Pantallas

Un selector jerárquico en una sola fila (Proyecto → Video → Escena) con bloqueos entre niveles, y cuatro pestañas:

| Pestaña | Contenido |
|---|---|
| **Proyecto** | Consulta y edición del contexto de marca (descripción, audiencia, oferta, tono, restricciones). Se envía automáticamente a toda llamada de IA. Los campos largos conservan saltos de línea. |
| **Video** | Título, objetivo, plataforma, CTA y **Plan maestro**. Un botón pide a Lía que cree y guarde el plan maestro. |
| **Guion** | Guion de voz en off por escena (`E1: …`, `E2: …`). Botón **Extraer guion** que lo saca del plan maestro. Calcula totales: créditos, segundos y costo en pesos. |
| **Escena** | Formulario de configuración + generación del prompt (ver sección 4). |

Además: diálogo "Proyectos y videos" para crear/seleccionar, y panel lateral de chat con Lía.

## 4. Generación del prompt de una escena

Entrada: la **idea o guion** de la escena, más las opciones del formulario.

**Opciones del formulario**

- Modelo destino: Seedance, Veo, Kling, Runway, Pika, Genérico.
- Formato: UGC 1 persona, Podcast, Dualcast (2 personas), Producto en mano, B-roll de producto, Skincare, Retoque de imagen.
- Modo: imagen a video, texto a video o retoque de imagen.
- Cámara (10): plano fijo, zoom lento al rostro, zoom rápido, en mano sutil, push-in, retroceso, órbita, seguimiento, contrapicado, bokeh.
- Voz: sin voz, hombre 25/30s/50, mujer 25/30s/50, personalizada.
- Acento: Madrid, Argentina, Colombia, México CDMX, latino neutro, inglés USA.
- Gesto (12) y momento del gesto (antes/durante/después): recolocar gorra, sorbo de café, saludar, reír, señalar, mostrar producto, etc.
- Música de fondo: ninguna, emocional sutil, cinemática suave, ligera optimista, ambiental.
- Duración (5–20 s), formato (9:16, 16:9, 1:1, 4:5), estilo visual, entorno, iluminación.
- Lado del hablante, superficie del producto, zona de skincare.
- Reglas anti-errores (activables): sin cortes, preservar identidad, preservar producto/etiqueta, gestos naturales, sincronía labial clara, guardas negativas.
- Notas extra y nivel de detalle (detallado / compacto).

**Tres formas de obtener el prompt**

1. **Local**: arma el prompt con plantillas, sin IA, sin costo, sin API key.
2. **ChatGPT**: dos pasos encadenados.
   - `suggest-settings`: lee la idea y rellena el formulario eligiendo solo IDs válidos.
   - `generate-prompt`: reescribe el borrador local como un prompt final en inglés.
3. **Lía (chat)**: conversación libre. Cuando hay acuerdo, devuelve el prompt final en JSON y el sistema lo coloca en la salida y lo guarda solo. El diálogo hablado se conserva en el idioma original entre comillas.

Cada escena guarda su configuración y su prompt actual.

## 5. Asistente Lía

- Habla español; entrega prompts en inglés.
- Su tarea cambia según el contexto:
  - **Hay video y no hay escena** → construye el **plan maestro**: objetivo, audiencia, plataforma, gancho, orden de escenas, dirección visual, texto hablado o en pantalla, prueba, CTA y notas.
  - **Hay escena activa** → afina y acuerda el **prompt final**.
- Recibe el contexto del proyecto y del video en cada mensaje (últimos 12 mensajes de la conversación).
- Al acordar un plan maestro, lo guarda en el video y, si el guion está vacío, **extrae el guion** automáticamente.
- Enter envía; Ctrl/Shift/Alt/Cmd+Enter insertan salto de línea.
- Selector de modelo: GPT-5.6 Luna (rápido, por defecto), Terra (balance), Sol (máxima calidad), Chat latest.

## 6. Extracción de guion y totales

- El guion se obtiene del plan maestro con expresiones regulares: detecta encabezados de escena (`E1`, `Escena 2`, …) y líneas de voz en off (`Voz en off:`, `Locutor:`, `Diálogo:`, `Guion:`…).
- Limpia marcas de formato y quita sufijos de tiempo o créditos como `(8s | 12 cr)`.
- Los totales se calculan leyendo cada línea con patrones tipo `8 s` y `12 cr`; ignora las líneas que empiezan por `Total`. El costo en pesos lo escribe el usuario.

## 7. Arquitectura técnica

- **Sin dependencias npm.** Servidor Node nativo (`server.mjs`, ~800 líneas) y frontend en JS puro (`public/app.js`, ~1900 líneas, más `index.html` y `styles.css`).
- **Endpoints**
  - `GET/PUT /api/studio`: lee y guarda todo el estudio.
  - `POST /api/assistant-chat`: chat con Lía.
  - `POST /api/suggest-settings`: la IA configura la escena.
  - `POST /api/generate-prompt`: refinamiento del prompt.
- **IA**: Responses API de OpenAI, llamada desde el servidor. La API key nunca llega al navegador. Razonamiento en nivel bajo; timeout de 60 s.
- **Playbook de prompts**: `ESTRUCTURA-PROMPTS.txt` (reglas y redacción de prompts) se inyecta como referencia en todas las llamadas a IA.
- **Persistencia**: un solo archivo `data/studio.json`, con escritura atómica (archivo temporal y renombrado). El frontend guarda el estudio completo en cada cambio.
- **Seguridad**: Basic Auth (`APP_USERNAME`/`APP_PASSWORD`), y en producción el servidor no arranca sin contraseña. También CORS por `APP_ORIGIN`, límite de peticiones por IP (120 por minuto), límite de tamaño de body (1 MB) y de respuesta de OpenAI (2 MB). Soporta CA extra para proxies corporativos.
- **Configuración** (`.env`): `OPENAI_API_KEY`, `OPENAI_MODEL`, `APP_USERNAME`, `APP_PASSWORD`, `APP_ORIGIN`, `PORT`.

## 8. Limitaciones actuales

- Un solo usuario, sin cuentas ni roles; la protección es una contraseña compartida.
- Datos en un archivo JSON: sin base de datos, sin historial de versiones de prompts ni de planes, sin respaldo automático. Dos pestañas abiertas pueden pisarse porque se guarda el estudio completo.
- No genera ni sube video, imágenes o audio. No guarda las referencias (imagen del talento o del producto).
- Solo OpenAI como proveedor de IA.
- No exporta (PDF, hojas de cálculo, paquete de escenas). Solo copiar el prompt.
- El guion depende de que el plan maestro tenga un formato reconocible; los créditos y segundos se leen por texto, no por catálogo de precios por modelo.
- El costo en pesos se escribe a mano.
- Sin pruebas automáticas; solo `npm run check` (sintaxis).
- Sin plantillas reutilizables de proyecto ni biblioteca de talentos, productos o locaciones.
- Despliegue anterior perdido: el VPS ya no existe. El plan nuevo es frontend en Vercel y backend en Dokploy, y está pendiente.

## 9. Archivos

| Archivo | Rol |
|---|---|
| `server.mjs` | Servidor, proxy a OpenAI, persistencia, autenticación |
| `public/index.html` | Interfaz |
| `public/app.js` | Opciones, estado, motor local de prompts, chat, extracción de guion |
| `public/styles.css` | Estilos |
| `ESTRUCTURA-PROMPTS.txt` | Reglas de redacción de prompts para IA de video |
| `data/studio.json` | Datos del usuario (fuera de Git) |
| `.env` | Secretos (fuera de Git) |
| `PROGRESO.md` | Bitácora del proyecto |
