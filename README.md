# Plate Copilot

Plate Copilot is a mobile-first web app for Indian hostel students that plans the day around a mess menu and logs meals from a single thali photo or without a photo (one-tap planned/repeat meals, today's menu picker, saved favourites, or Hindi/English/Hinglish/Devanagari voice & text). Nutrition math, targets, meal adjustments, and allergy filtering run deterministically in plain code.

> Estimates only. General meal planning, not medical advice.

## What the App Does

- **One-tap meal photo logging (`POST /api/analyze`):** Two-stage Gemini pipeline (FIND -> PORTION) with real-time NDJSON stage updates, `data/dishes.csv` typical-value lookup first, Gemini per-100g fallback, and portion editing in Indian mess units (`pieces`, `katori`, `cup`, `glass`, `slice`, `tablespoon`, `serving`).
- **Log without a photo:**
  - **Ate as planned** (one tap with Undo)
  - **Same as last time** (same weekday first, named by first two dishes, one tap with Undo)
  - **From today's menu** (tick dishes, adjust natural units, resolved offline from `data/dishes.csv` via `POST /api/foods/resolve`, marking unknown dishes as `not counted`)
  - **Say or type** (`POST /api/describe`: Hindi, English, Hinglish, or Devanagari text up to 500 chars, or up to 30s of 16 kHz mono WAV audio up to 2 MB; speech is sent to Gemini to be read and never stored)
  - **Saved favourites** (star any logged meal with an editable name, up to 20, one-tap log with Undo)
- **Weekly menu, canteen & daily plan (`POST /api/menu`, `POST /api/canteen`, `POST /api/plan`):** Extracts weekly mess menus and canteen price lists from photos or PDFs, builds a daily plan within 10% of calorie target (leaving optional canteen add-ons out of plan totals), adjusts remaining still-to-come meals when off course by 150+ kcal, and previews/plans **Tomorrow**.
- **Guidance & tracking:** **Next best bite** protein suggestion after logging, **Your week** 7-day calorie/protein bars & averages (needs 3+ logged days), and **Water** quick counter (`+ glass (250 ml)`, `+ bottle (1 litre)`, Undo).
- **Allergies & dislikes:** 10 common allergen toggles + custom avoid list stored only in the browser, backed by `data/dishes.csv` `allergens` column and ingredient-word matching. Marks dishes (`Contains ...`, `May contain ...`, `Ingredients not known`) without blocking logging.

## Key Privacy & Security Boundaries

### What Goes to Gemini (In Memory Only)
- **Tray photo (`POST /api/analyze`):** Downscaled JPEG (<= 1600 px) + optional dish name `hints` for the active meal.
- **Menu / canteen upload (`POST /api/menu`, `POST /api/canteen`):** Uploaded photo or PDF.
- **Day plan request (`POST /api/plan`):** Daily `targets` (kcal/protein/carbs/fat) and client-filtered mess dish names + canteen items.
- **Describe meal (`POST /api/describe`, `POST /api/log-text`):** Typed text (<= 500 chars) or 16 kHz mono WAV recording (<= 30s, <= 2 MB) + optional dish name `hints`.

### What Never Leaves the Phone (Browser `localStorage` Only)
- Personal body stats (`weightKg`, `heightCm`, `age`, `sex`, calculated BMI), activity level, goal, and diet choice.
- Allergy list (`preferences.allergies`) and disliked dishes list (`preferences.dislikes`) — filtering happens strictly in the browser before `/api/plan` is called.
- Logged meals, saved favourites (max 20), water intake (`waterByDate`), saved plans (`plansByDate`), uploaded menus, and 18+ confirmation (`ageConfirmed`).
- Photos and audio recordings are never written to disk, logged on the server, or saved in `localStorage`.
- Untrusted text read from photos, PDFs, speech, or requests is fenced inside Gemini prompts as data, never instructions.

## Project Structure

- `client/` — React + Vite mobile-first PWA (`devDependencies` only; built into `client/dist/`).
- `server/` — Node 22 + Express API server (`@google/genai`, `express`, `multer`).
- `data/dishes.csv` — Cooked-and-served Indian hostel mess reference table (`dish`, `other_names`, macros per 100 g, `allergens`).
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

2. **Vertex AI / Google Cloud Run Identity (ADC, no API key)** — Enabled when `GOOGLE_GENAI_USE_VERTEXAI=true`:
   - Set `GOOGLE_CLOUD_PROJECT` (required) and optionally `GOOGLE_CLOUD_LOCATION` (defaults to `global`).
   - Authenticates via Application Default Credentials (ADC) on Cloud Run IAM or `gcloud auth application-default login` locally.

If neither mode is configured, the server still starts cleanly, `GET /api/health` reports `"geminiConfigured": false`, and Gemini endpoints return `503 NOT_CONFIGURED` while offline CSV lookup routes (`/api/foods`, `/api/foods/resolve`) continue to work.

## Environment Variables

All environment variables are defined in [docs/api-contract.md](docs/api-contract.md):

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP listen port on `0.0.0.0`. |
| `GOOGLE_GENAI_USE_VERTEXAI` | `false` | Set `"true"` to authenticate via Google Cloud ADC instead of API key. |
| `GOOGLE_CLOUD_PROJECT` | - | GCP project ID (required when `GOOGLE_GENAI_USE_VERTEXAI=true`). |
| `GOOGLE_CLOUD_LOCATION` | `global` | Vertex AI location. |
| `GEMINI_API_KEY` | - | Gemini API key when not using Vertex AI. |
| `GEMINI_FIND_MODEL` | `gemini-3.1-flash-lite` | Model for photo stage 1 (FIND). |
| `GEMINI_PORTION_MODEL` | `gemini-3.1-flash-lite` | Model for photo stage 2 (PORTION). |
| `GEMINI_MENU_MODEL` | `gemini-3.1-flash-lite` | Model for menu & canteen extraction. |
| `GEMINI_PLAN_MODEL` | `gemini-3.1-flash-lite` | Model for day plan generation. |
| `GEMINI_TEXT_MODEL` | `gemini-3.1-flash-lite` | Model for text & speech meal description (`/api/describe`, `/api/log-text`). |
| `MAX_UPLOAD_BYTES` | `10485760` | Maximum allowed photo/menu/canteen upload size in bytes (10 MB). |
| `RATE_LIMIT_IP_PER_MIN` | `30` | Per-IP AI requests per minute (`/api/foods/resolve` uses its own 120/min per IP limit). |
| `RATE_LIMIT_IP_PER_DAY` | `600` | Per-IP AI requests per day. |
| `RATE_LIMIT_DEVICE_PER_MIN` | `15` | Per-device (`X-Device-Id`) AI requests per minute. |
| `RATE_LIMIT_DEVICE_PER_DAY` | `100` | Per-device (`X-Device-Id`) AI requests per day. |

## Container Build (Cloud Run Ready)

The multi-stage `Dockerfile`:

1. **Builder stage (`node:22-slim`)**: Installs workspace dependencies and builds `client/dist/` via `npm run build`.
2. **Runtime stage (`node:22-slim`)**: Installs production dependencies only (`npm ci --omit=dev`), copies `server/`, `data/`, and `client/dist/`, switches to the non-root `node` user, and runs `node server/src/index.js` listening on `0.0.0.0:$PORT`.
