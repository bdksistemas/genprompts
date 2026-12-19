@AGENTS.md

## Notas para Claude Code

- Contexto y estado del proyecto: `PROGRESO.md`. Actualizarlo al cerrar cambios relevantes.
- En PowerShell usar `npm.cmd` (evita el bloqueo de `npm.ps1`).
- Servidor Node nativo + JS puro en el frontend. Se permiten dependencias npm cuando haya necesidad real (hoy: `mysql2`); fijar versión exacta y justificarla en `PROGRESO.md`.
- `.env`, `data/` y `certs/` no están en Git; nunca imprimir valores de `.env`.
- Requisitos y plan: `BDK-CREATIVE-STUDIO-MEJORADO.md`. Estado y pendientes: `PROGRESO.md` (sección más reciente arriba). MySQL local: ver memoria `reference-mysql-local`.
- Deploy: el VPS viejo ya no existe y `.github/workflows/deploy.yml` está obsoleto; el despliegue en Dokploy está pendiente. No hacer push ni commit sin que se pida.
- Producto y diseño: `PRODUCT.md` (verdad de producto, Impeccable) y `ETAPAS.md` (5 entregas). Línea visual: panel BDK Suite. Lía usa la API de Claude (`ANTHROPIC_API_KEY`), no OpenAI.
