# Repository Guidelines

## Project Structure & Module Organization 

This repository is a small local Node.js app for generating AI video prompts.

- `server.mjs` contains the HTTP server, static file handling, and the secure OpenAI proxy endpoint.
- `server/` holds MySQL access (`db.mjs`), per-entity persistence with revisions (`studio.mjs`), `.env` loading (`env.mjs`) and SQL migrations (`migrations/`).
- `server/` also holds the image pipeline: `catalog.mjs` (models + recommender), `quotes.mjs`, `jobs.mjs` (idempotent job creation, state changes), `worker.mjs` (one POST per job), `costs.mjs` (insert-only ledger), `storage.mjs`/`assets.mjs`/`media-sniff.mjs` (private files), `routes.mjs` (HTTP), `adapters/` (pure provider adapter) and `providers/` (`sim-transport.mjs` simulated; `apimart-live.mjs` real APIMart transport for images only, `net-guard.mjs` anti-SSRF for downloads). Real mode needs `ENABLE_LIVE_GENERATION=true` and is guarded at startup by `live-guard.mjs`; `client-ip.mjs` resolves the client IP behind `TRUSTED_PROXY`. Real transport is NOT yet validated against live APIMart (see `PROGRESO.md`).
- `server/` also holds the video pipeline (Etapa 2, simulated): `video-profiles.mjs` (model profiles as data), `video-rules.mjs` (validation, 422 before reserving money), `video-quotes.mjs`, `takes.mjs` (scene takes, stale flag, one approval per scene), `director.mjs` (Lía as video director: rules filter, Lía only orders; never spends), `adapters/apimart-video.mjs` + `adapters/index.mjs` (pure body translators and adapter selector) and `providers/fixtures/sim-clip.mp4` (made once by `scripts/make-sim-clip.mjs`). Video jobs reuse the image quote/job/worker/cost flow (migration 006).
- `tests/` holds `node --test` tests (run serially); they need `DATABASE_URL_TEST` (an empty, separate database) and import `tests/helpers/no-network.mjs` first so no test can reach a paid provider.
- `docs/proveedores.md` records the APIMart contract (date, URLs, verified models, pending pages). Re-read the model page before touching an adapter.
- `public/index.html` defines the browser UI.
- `public/app.js` contains prompt options, presets, local generation logic, and client-side interactions.
- `public/images.js` and `public/video.js` hold the Imágenes/Actividad and Producción views (classic scripts, loaded before `app.js`; server text enters the DOM with `textContent` only).
- `public/styles.css` contains all visual styling.
- `ESTRUCTURA-PROMPTS.txt` is the source reference for prompt structure and wording.
- `.env.example` documents required local configuration. Keep real secrets in `.env`, which must not be committed.
- `PROGRESO.md` tracks project progress and implementation notes.

There is no build output directory. MySQL (5.7+ local, 8.x en el servidor) must be running; set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` and `DB_NAME` in `.env` (TLS is used when the host is not local).

## Build, Test, and Development Commands

- `npm start` or `npm run dev`: starts the local server with `node server.mjs`.
- `npm run check`: runs syntax checks for `server.mjs`, `server/*.mjs` and `public/app.js`.
- `npm test`: runs the MySQL-backed tests. `npm run migrate` applies pending migrations.

After starting the app, open `http://localhost:3000`. Use the `PORT` environment variable to run on another port, for example `PORT=3001 npm start`.

## Coding Style & Naming Conventions

Use modern JavaScript with ES modules, matching `"type": "module"` in `package.json`. Prefer `const` by default and `let` only when reassignment is needed. Keep indentation at two spaces and preserve the existing semicolon style.

Use descriptive camelCase names for functions, variables, arrays, and object properties. Keep UI option identifiers short and stable, such as `slow_zoom`, `female_30`, or `image_edit`, because they may be used by form values or saved presets.

## Testing Guidelines

Tests use the built-in `node:test` runner (`npm test`). Run `npm run check` and `npm test` before submitting changes. Manually verify the main workflow in the browser: load the app, generate a local prompt, and confirm ChatGPT generation fails gracefully when `OPENAI_API_KEY` is absent.

If tests are added later, prefer colocated JavaScript tests or a top-level `tests/` directory, and name files after the behavior under test, for example `prompt-builder.test.js`.

## Commit & Pull Request Guidelines

This workspace does not include Git history, so no repository-specific commit convention is visible. Use concise imperative commit messages, for example `Add prompt preset controls` or `Fix OpenAI error handling`.

Pull requests should include a short summary, manual verification steps, any configuration changes, and screenshots or screen recordings for UI changes. Link related issues when available.

## Security & Configuration Tips

Never expose `OPENAI_API_KEY` in client-side files. Add new secrets only through `.env` and document safe defaults in `.env.example`.
