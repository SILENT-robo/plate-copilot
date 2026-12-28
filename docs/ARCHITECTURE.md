# Plate Copilot Architecture (Phase 1)

Plate Copilot is a single-container web application built for Google Cloud Run. A React + Vite client captures or selects a thali photo, downscales it in the browser, streams real-time analysis stages from a Node 22 / Express backend, and persists meal logs locally in `localStorage`.

## System Diagram

```text
+-------------------------------------------------------------------------+
| Browser (React + Vite PWA)                                              |
|                                                                         |
|  18+ Gate ---> Photo Capture ---> Client Downscale (<=1600px JPEG)      |
|                     |                                                   |
|                     v                                                   |
|  Meal Log & Editor <--- Deterministic Portion/Totals <--- NDJSON Stream |
|  (localStorage, 5 AM day boundary, 8s Undo)                             |
+------------------------------------+------------------------------------+
                                     |
        HTTPS (POST /api/analyze, Accept: application/x-ndjson,
               X-Device-Id: <uuid-v4>, multipart field: photo)
                                     |
                                     v
+-------------------------------------------------------------------------+
| Cloud Run Container (Node 22 + Express, 0.0.0.0:$PORT, non-root `node`) |
|                                                                         |
|  Static Assets (client/dist/)     Security Headers + trust proxy = 1    |
|  GET /api/health                  In-Memory Rate Limiter (IP & Device)  |
|  POST /api/analyze                Multer Memory Storage (<=10 MB)       |
|                                   Magic-Byte Check (JPEG / PNG / WebP)  |
|                                            |                            |
|                                            v                            |
|                            +-------------------------------+            |
|                            | Stage 1: FIND (Gemini)        |            |
|                            | -> [{ item, count, conf }]    |            |
|                            +---------------+---------------+            |
|                                            | (skip if 0 items)          |
|                                            v                            |
|                            +-------------------------------+            |
|                            | Stage 2: PORTION (Gemini)     |            |
|                            | Photo + FIND list (untrusted) |            |
|                            | -> grams, range, per-100g     |            |
|                            +---------------+---------------+            |
|                                            |                            |
|                                            v                            |
|                            +-------------------------------+            |
|                            | Validation & Deterministic    |            |
|                            | Calculator (plain JS)         |            |
|                            | -> items[], totals{}          |            |
|                            +-------------------------------+            |
+------------------------------------+------------------------------------+
                                     |
              @google/genai SDK (12s timeout; 36s for Hydrogen; 1 retry)
                 |                                       |
                 v                                       v
     Gemini Developer API                   Vertex AI (Cloud Run IAM / ADC)
     (GEMINI_API_KEY)                       (GOOGLE_GENAI_USE_VERTEXAI=true)
```

## Component Responsibilities

### 1. Browser Client (`client/`)
- **Privacy & storage:** Keeps the 18+ confirmation, random `X-Device-Id` UUID, and versioned daily meal logs inside `localStorage` (survives corrupt payloads and quota errors; never stores photos).
- **Image preparation:** Re-encodes photos to JPEG (max 1600 px on the longest side with orientation preserved), falling back to the original file if decoding fails.
- **Streaming & cancellation:** Calls `POST /api/analyze` with `Accept: application/x-ndjson` and `AbortController` so users see real `"Finding the food"` and `"Estimating amounts"` progress and can cancel or retry without re-picking a photo.
- **Meal & portion editing:** Assigns meal names by local time (`breakfast` < 11, `lunch` < 16, `snacks` < 19, else `dinner`), groups days on a 5:00 AM boundary, adjusts portions in Indian mess units (piece, ½ katori = 75 g, ½ glass = 100 g, ½ tbsp = 7.5 g, else 25 g), handles unknown manual macros without fabricating numbers, and supports 8-second non-shifting undo on delete.

### 2. API & Static Server (`server/`)
- **Runtime & headers:** Listens on `0.0.0.0:$PORT` (default `8080`) with `app.set("trust proxy", 1)`. Sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, a strict `Content-Security-Policy`, and `Cache-Control: no-store` on `/api/*`.
- **Upload & abuse protection:** Enforces bounded in-memory rate limits per IP and per valid `X-Device-Id` UUID, keeps uploads strictly in memory (`multer` memory storage up to `MAX_UPLOAD_BYTES`), and verifies JPEG/PNG/WebP magic bytes before calling Gemini.
- **Two-stage Gemini pipeline:** Runs FIND then PORTION using structured JSON schemas (`GEMINI_FIND_MODEL`, `GEMINI_PORTION_MODEL`) via `@google/genai`, treating Stage 1 item strings as untrusted data in Stage 2. Supports both `GEMINI_API_KEY` and `GOOGLE_GENAI_USE_VERTEXAI=true` (Cloud Run ADC identity).
- **Validation & deterministic math:** Clamps/validates bounds (`low <= grams <= high`, `1..2000` g, `<= 900` kcal/100g, `<= 100` g protein/100g, `<= 30` items, 80-char trimmed names), drops invalid entries, and computes final kcal/macros in plain JavaScript with `nutritionSource: "gemini-estimate"`.
- **Error isolation:** Maps timeouts, rate limits, billing/auth failures, and unreadable replies to sanitized JSON error codes (`docs/api-contract.md`) without leaking upstream text or credentials.

### 3. Build, Test, and Container Tooling (`scripts/`, `Dockerfile`)
- **Cross-platform scripts:** `scripts/dev.js`, `scripts/build.js`, and `scripts/test.js` invoke Node binaries (`vite.js`, `server/src/index.js`, `node --test`) directly via `process.execPath` without spawning a shell or `npm`, ensuring reliable execution on Windows and Linux.
- **Multi-stage container:** Builds `client/dist/` in a `node:22-slim` builder stage, then installs only `server/` production dependencies (`npm ci --omit=dev`) into a clean `node:22-slim` runtime image running as the non-root `node` user.
