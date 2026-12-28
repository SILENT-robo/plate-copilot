# Plate Copilot

Plate Copilot is a mobile-first web app for Indian hostel students that plans the day around a mess menu and logs meals from a single thali photo. One tap opens the camera or gallery, streams real-time food detection and portion estimation from Gemini, logs the meal immediately in the browser, and lets you adjust amounts in natural Indian units (pieces, katori, glass, tablespoon) without requiring scales or manual typing.

> Estimates only. General meal planning, not medical advice.

## Key Design & Privacy Rules

- **No photos or personal data stored on the server:** Uploaded photos stay in server memory only for the duration of the request and are never written to disk or logged. Meal logs and device preferences stay in the browser (`localStorage`).
- **Untrusted data boundary:** Text read from photos or requests is treated as untrusted data inside Gemini prompts, never as instructions.
- **Deterministic math:** Gemini identifies items and estimates grams and per-100g values; plain server/client code computes all kcal, macro totals, and portion adjustments.
- **Credentials stay server-side:** Never exposed in client bundles, git history, logs, or error responses.

## Project Structure

- `client/` — React + Vite mobile-first PWA (`devDependencies` only; built into `client/dist/`).
- `server/` — Node 22 + Express API server (`@google/genai`, `express`, `multer`).
- `scripts/` — Windows-safe Node runners (`dev.js`, `build.js`, `test.js`) invoked directly via `node`.
- `docs/` — Project rules (`PROJECT.md`), phase briefs, API contract (`api-contract.md`), and architecture overview (`ARCHITECTURE.md`).
- `Dockerfile` — Multi-stage production build running as non-root user `node` on `0.0.0.0:$PORT`.

## Prerequisites

- **Node.js 22+** (`engines.node >= 22.0.0`)
- Either a **Gemini API key** (`GEMINI_API_KEY`) or **Google Cloud Vertex AI credentials** (`GOOGLE_GENAI_USE_VERTEXAI=true`).

Install workspace dependencies from the repository root:

```sh
npm install
```

## How to Run

### Development (`dev`)

Runs the Express API server and Vite dev server concurrently:

```sh
npm run dev
```

### Build (`build`)

Builds the production React bundle into `client/dist/`:

```sh
npm run build
```

### Production Start (`start`)

Starts the Express server, which serves both `/api/*` and the built static files from `client/dist/`:

```sh
npm run build
npm start
```

The server listens on `0.0.0.0` at `PORT` (default `8080`).

### Tests (`test`)

Discovers and runs all `*.test.js` files under `server/test/` and `client/test/` using `node --test` (offline, no credentials required):

```sh
npm test
```

## Reaching Gemini (API Key vs. Vertex AI / Cloud Run Identity)

The server uses the official `@google/genai` SDK and supports two authentication modes selected by environment variables:

1. **Gemini Developer API (API key)** — Default mode when `GOOGLE_GENAI_USE_VERTEXAI` is unset or `"false"`:
   - Set `GEMINI_API_KEY` in the server environment.
   - Ideal for local development.

2. **Vertex AI / Google Cloud Run Identity (ADC, no API key)** — Enabled when `GOOGLE_GENAI_USE_VERTEXAI=true`:
   - Set `GOOGLE_CLOUD_PROJECT` (required) and optionally `GOOGLE_CLOUD_LOCATION` (defaults to `global`).
   - Authenticates via Application Default Credentials (ADC):
     - **On Cloud Run:** Uses the service's attached IAM service account automatically—no API key secret is needed.
     - **Locally:** Run `gcloud auth application-default login` before starting the server.

If neither mode is configured, the server still starts cleanly, `GET /api/health` reports `"geminiConfigured": false`, and `POST /api/analyze` returns `503 NOT_CONFIGURED`.

## Environment Variables

All environment variables are defined in [docs/api-contract.md](docs/api-contract.md):

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP listen port on `0.0.0.0`. |
| `GOOGLE_GENAI_USE_VERTEXAI` | `false` | Set `"true"` to authenticate via Google Cloud ADC instead of API key. |
| `GOOGLE_CLOUD_PROJECT` | - | GCP project ID (required when `GOOGLE_GENAI_USE_VERTEXAI=true`). |
| `GOOGLE_CLOUD_LOCATION` | `global` | Vertex AI location. |
| `GEMINI_API_KEY` | - | Gemini API key when not using Vertex AI. |
| `GEMINI_FIND_MODEL` | `gemini-3.1-flash-lite` | Model for stage 1 (FIND). |
| `GEMINI_PORTION_MODEL` | `gemini-3.1-flash-lite` | Model for stage 2 (PORTION). |
| `MAX_UPLOAD_BYTES` | `10485760` | Maximum allowed photo size in bytes (10 MB). |
| `RATE_LIMIT_IP_PER_MIN` | `30` | Per-IP analyze requests per minute. |
| `RATE_LIMIT_IP_PER_DAY` | `600` | Per-IP analyze requests per day. |
| `RATE_LIMIT_DEVICE_PER_MIN` | `15` | Per-device (`X-Device-Id`) analyze requests per minute. |
| `RATE_LIMIT_DEVICE_PER_DAY` | `100` | Per-device (`X-Device-Id`) analyze requests per day. |

## Container Build (Cloud Run Ready)

The multi-stage `Dockerfile`:

1. **Builder stage (`node:22-slim`)**: Installs workspace dependencies and builds `client/dist/` via `npm run build`.
2. **Runtime stage (`node:22-slim`)**: Installs production dependencies only (`npm ci --omit=dev`), copies `server/` and `client/dist/`, switches to the non-root `node` user, and runs `node server/src/index.js` listening on `0.0.0.0:$PORT`.
