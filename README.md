# Plate Copilot

Plate Copilot is a mobile-first web app for Indian hostel students that plans the day from the mess's weekly menu and logs meals from one photo or one sentence. Nutrition math, targets, meal limits, plan adjustments, allergy filtering, and report stats run deterministically in plain code.

> Estimates only. General meal planning, not medical advice.

## Screens & Flows

The app follows a flat, high-contrast storyboard design (self-hosted `Schibsted Grotesk Variable` and `Mukta` for Devanagari/Hindi, zero bottom tabs, zero `+` menu, zero calorie balance ring, zero streak, zero water goal):

- **First time (`client/src/onboarding/`):**
  - **Welcome** — 3D draggable steel tray preview and 18+ confirmation (`Yes, I am` / `No`).
  - **Under 18** — clear exit message; nothing is saved.
  - **MenuAsk** — photograph the weekly menu, choose an image/PDF, or skip. (`Try a sample` only appears if `client/public/sample-menu.png` exists.)
  - **MenuRead** — honest live reading state (no fake day counts while waiting, cancellable) showing real days and dish counts once `/api/menu` returns.
  - **You** — interactive underlined sentence profile form (age, sex, weight, height, activity, goal, diet, allergies) with BMI `< 18.5` no-lose guardrail, `1,500 kcal` floor, and skip support.
- **Home (`client/src/home/`, `client/src/tray/`):**
  - Meal slot selector (Breakfast, Lunch, Snacks, Dinner) and Today/Tomorrow toggle.
  - Live 3D steel tray (`TrayView` with `three.js` lazy chunk and static `/tray/empty.webp` fallback when WebGL is unavailable, data saver is enabled, or motion is reduced) plus full-screen draggable **Tray** viewer.
  - Auto-plans once for Today (and Tomorrow when first opened) when menu and targets exist; enforces `max_per_meal` and `MEAL_MAX_SHARE` limits on saved plans on load.
  - One-tap **I ate this** with Undo, swap/add/adjust/allergy/old-menu/offline/done/water-toast states, and always-available bottom command bar (Ask, Mic, Camera).
- **Photo logging (`client/src/photo/`):**
  - **Camera** — live preview or single round shutter button opening the phone's camera when preview is unavailable.
  - **Reading** — progressive FIND labels overlaid on the in-memory photo.
  - **Result** — instant auto-logged meal with sentence-cased English names (Hindi untouched) and `katori` units enforced for curries, dals, sabzis, curd, raita, and rice.
  - **Fix** — tap any dish to step portions in Indian mess units, remove an item, save as a favourite, or jump to Ask.
- **Command bar agent (`client/src/agent/`):**
  - **Ask**, **Listening**, **Logged**, **Advice**, **Change**, **Delete**, **Which**, **Private**, **CantDo**.
  - Function calling via `POST /api/command` with strict non-PII context allowlist (including `activeMealType` so unnamed food commands target the meal open on Home).
  - Unquantified food defaults to 1 normal serving (`"2 roti and dal"` -> 2 chapati + 1 katori dal).
  - Delete always names dishes, amounts, time, and kcal, and disambiguates 2+ meals of the same type on the same day.
  - Swap previews the new meal on the 3D tray with old dish crossed out, new dish highlighted, and signed protein delta (and falls back cleanly if a dish is missing).
  - Goal/diet/activity changes show readable `Old -> New` labels and computed kcal/protein deltas.
  - Allergies and body stats are intercepted locally (`Private`) before anything is sent to Gemini.
  - `CantDo` uses hardcoded plain-English templates (never Gemini free text, never "sorry").
- **Looking back (`client/src/week/`):**
  - **Week** — 7-day protein bars with dashed target line, day buttons, insight sentence, Report card, More numbers.
  - **Day** — Breakfast/Lunch/Snacks/Dinner logged meals (tap to edit in Fix) and inline editable Note.
  - **Report** — `#FFE04D` shareable card gated at `>= 3` logged days, live 3D bread stack (`BreadStackView`, capped at 20) or tray, client-side 1080x1350 PNG via `navigator.share` or download. Zero weight, targets, allergies, email, or notes.
  - **Numbers** — averages vs goals (calories, protein, carbs, fat), water average (litres/day, no water goal), vegetable/fruit days, meal slots, food groups, and Weight log with inline editor and flat SVG trend chart.
- **Everything else (`client/src/pages/`, `client/src/gym/`):**
  - **More** hub linking to: **Mess menu** (7-day inline editor + Replace it + **Canteen prices**), **You and your targets**, **Allergies and dislikes**, **Favourites** (up to 20), **Gym** (plain-code suggestion, **Machine help** with photo identify + optional Veo video + TTS audio, **Hevy import** via CSV or API key, **Past workouts** with MET burn raising today's food budget), **Weight**, **Account and backup** (optional email/password sync), **Where the numbers come from**, and **Delete my data** (**Wipe**).

## Privacy: What Goes to Gemini vs. What Never Leaves the Phone

| Data | Leaves phone? | Sent to Gemini? | Stored on server / logged? |
|---|---|---|---|
| Weight, height, age, sex, BMI, weight log | Never | Never | Never |
| Allergies and dislikes (`preferences`) | Never | Never | Never |
| Logged meals, favourites, water, notes, plans, menus | Only if you opt into Account sync (`/api/account/state`) | Never | Encrypted/scoped only to your account store when signed in; never logged |
| Email & password | Only to `/api/auth/*` when signing in | Never | Password hashed (`scrypt`) in account store |
| Hevy Pro API key | Only to `/api/hevy/sync` when syncing | Never | Never stored on server or logged |
| Plate photo (`POST /api/analyze`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Mess menu / canteen file (`POST /api/menu`, `POST /api/canteen`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Day plan request (`POST /api/plan`) | Yes (in memory) | Yes (in memory) | Targets + client-filtered dish names only; never logged |
| Text or WAV voice command (`POST /api/command`, `/api/describe`, `/api/log-text`) | Yes (in memory) | Yes (in memory) | Max 500 chars or 30 s / 2 MB 16 kHz mono WAV; never stored or logged |
| Command context (`POST /api/command`) | Yes (in memory) | Yes (in memory) | Allowlist only: `menuDishes`, `favourites`, `todayMeals` (mealType/kcal/protein), `targets` (kcal/protein), `day`, `time`, `activeMealType` |
| Dish lookup (`GET /api/foods`, `POST /api/foods/resolve`) | Server only | **Never** | Deterministic `data/dishes.csv` lookup; never logged |
| Gym machine photo (`POST /api/machine/identify`, `POST /api/machine/demo-video`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |

All untrusted text read from photos, PDFs, speech, menus, or requests is fenced inside Gemini prompts as data, never instructions.

## Project Structure

- `client/` — React + Vite mobile-first PWA (`app/`, `ui/`, `tray/`, `home/`, `photo/`, `agent/`, `onboarding/`, `week/`, `pages/`, `gym/`, `lib/`, `styles/`).
- `server/` — Node 22 + Express API server (`@google/genai`, `express`, `multer`).
- `data/dishes.csv` & `data/dishesTable.js` — Single source of truth for 172 cooked-and-served Indian hostel dishes, macros per 100 g, allergens, unit, `grams_per_unit`, and `max_per_meal`.
- `scripts/` — Windows-safe Node runners (`dev.js`, `build.js`, `test.js`).
- `docs/` — Project rules (`PROJECT.md`), briefs, API/module contract (`api-contract.md`), architecture (`ARCHITECTURE.md`), and approved storyboard screens (`storyboard/`).
- `Dockerfile` — Multi-stage production build running as non-root `node` on `0.0.0.0:$PORT`.

Note: Existing server routes `POST /api/gym/scan`, `POST /api/workout/plan`, `POST /api/workout/coach-cue`, `POST /api/workout/form-review`, and `POST /api/workout/recommend` are retained untouched on the server though unused by the current UI.

## Prerequisites & Commands

- **Node.js 22+** (`engines.node >= 22.0.0`)
- Either `GEMINI_API_KEY` or Vertex AI credentials (`GOOGLE_GENAI_USE_VERTEXAI=true` + `GOOGLE_CLOUD_PROJECT`).

```sh
npm install
npm run dev     # Express API + Vite dev server
npm run build   # Production bundle in client/dist/
npm start       # Serves /api/* and client/dist/ on 0.0.0.0:$PORT (default 8080)
npm test        # Runs server/test/*.test.js and client/test/*.test.js offline
```

## Reaching Gemini (API Key vs. Vertex AI / Cloud Run Identity)

1. **Gemini Developer API (API key)** — default when `GOOGLE_GENAI_USE_VERTEXAI` is unset or `"false"`: set `GEMINI_API_KEY`.
2. **Vertex AI / Cloud Run IAM (ADC)** — when `GOOGLE_GENAI_USE_VERTEXAI=true`: set `GOOGLE_CLOUD_PROJECT` (and optionally `GOOGLE_CLOUD_LOCATION`, default `global`, and `GEMINI_VIDEO_LOCATION`, default `us-central1`).

If neither mode is configured, `GET /api/health` returns `"geminiConfigured": false`, AI endpoints return `503 NOT_CONFIGURED`, and offline CSV lookups (`/api/foods`, `/api/foods/resolve`) keep working.

## Environment Variables

Defaults match `server/src/config.js`:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP listen port on `0.0.0.0`. |
| `GOOGLE_GENAI_USE_VERTEXAI` | `false` | Set `"true"` to use Vertex AI ADC instead of an API key. |
| `GOOGLE_CLOUD_PROJECT` | - | GCP project ID (required when `GOOGLE_GENAI_USE_VERTEXAI=true`). |
| `GOOGLE_CLOUD_LOCATION` | `global` | Vertex AI location for Gemini calls. |
| `GEMINI_API_KEY` | - | Gemini Developer API key when not using Vertex AI. |
| `GEMINI_FIND_MODEL` | `gemini-3.1-flash-lite` | Photo stage 1 (FIND). |
| `GEMINI_PORTION_MODEL` | `gemini-3.1-flash-lite` | Photo stage 2 (PORTION). |
| `GEMINI_MENU_MODEL` | `gemini-3.1-flash-lite` | Weekly menu & canteen extraction. |
| `GEMINI_PLAN_MODEL` | `gemini-3.1-flash-lite` | Day plan generation. |
| `GEMINI_TEXT_MODEL` | `gemini-3.1-flash-lite` | Command agent (`/api/command`) & legacy text/speech meal logging. |
| `GEMINI_WORKOUT_MODEL` | `gemini-3.1-flash-lite` | Machine identification & retained workout routes. |
| `GEMINI_TTS_MODEL` | `gemini-3.8-flash-lite-tts` | Read-aloud audio for Machine help. |
| `GEMINI_VIDEO_MODEL` | `veo-3.1-fast-generate-001` | Primary demo video model for Machine help. |
| `GEMINI_FALLBACK_VIDEO_MODEL` | `veo-3.0-fast-generate-001` | Fallback demo video model for Machine help. |
| `GEMINI_VIDEO_LOCATION` | `us-central1` | Vertex AI region for Veo demo video generation. |
| `ACCOUNTS_GCS_BUCKET` | - | Optional GCS bucket for optional Account sync storage. |
| `SESSION_SECRET` | - | Session cookie signing secret (required in production for accounts). |
| `MAX_UPLOAD_BYTES` | `10485760` | Max upload size in bytes (10 MB). |
| `RATE_LIMIT_IP_PER_MIN` | `30` | Per-IP AI requests/minute (`/api/foods/resolve` has its own 120/min IP limit). |
| `RATE_LIMIT_IP_PER_DAY` | `600` | Per-IP AI requests/day. |
| `RATE_LIMIT_DEVICE_PER_MIN` | `15` | Per-device (`X-Device-Id`) AI requests/minute. |
| `RATE_LIMIT_DEVICE_PER_DAY` | `100` | Per-device (`X-Device-Id`) AI requests/day. |

## Container Build (Cloud Run Ready)

Multi-stage `Dockerfile`: builds `client/dist/` in `node:22-slim`, copies `server/`, `data/`, and `client/dist/` with production deps only into runtime `node:22-slim`, switches to non-root user `node`, and runs `node server/src/index.js` on `0.0.0.0:$PORT`.
