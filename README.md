# Plate Copilot

Plate Copilot is a mobile-first web app for Indian hostel students that plans the day from the mess's weekly menu and logs meals from one photo or one sentence. Nutrition math, targets, meal limits, plan adjustments, allergy filtering, and report stats run deterministically in plain code.

> Estimates only. General meal planning, not medical advice.

## Screens & Flows

The app follows a flat, high-contrast storyboard design (self-hosted `Schibsted Grotesk Variable` and `Mukta` for Devanagari/Hindi, zero bottom tabs, zero `+` menu):

- **First time (`client/src/onboarding/`):**
  - **Welcome** — 3D draggable steel tray preview and 18+ confirmation (`Yes, I am` / `No`).
  - **Under 18** — clear exit message; nothing is saved.
  - **MenuAsk** — photograph the weekly menu, choose an image/PDF, or skip.
  - **MenuRead** — honest live reading state (no fake day counts while waiting, cancellable) showing real days and dish counts once `/api/menu` returns.
  - **You** — interactive underlined sentence profile form (age, sex, weight, height, activity, goal, diet, allergies) with BMI `< 18.5` no-lose guardrail, `1,500 kcal` floor, and skip support. Browser Back matches in-app Back step-for-step.
- **Home (`client/src/home/`, `client/src/tray/`, `client/src/water/`):**
  - Meal slot selector (Breakfast, Lunch, Snacks, Dinner) and Today/Tomorrow toggle.
  - Live 3D steel tray (`TrayView` with `three.js` lazy chunk, peeled boiled eggs at real scale, and static `/tray/empty.webp` fallback when WebGL is unavailable, data saver is enabled, or motion is reduced) plus full-screen draggable **Tray** viewer.
  - One-tap **I ate this** (logging only visible mess dishes; canteen extras show separately with `₹` price and **add**), quiet **Didn't eat** link (marks meal **Skipped** with Undo and replans the rest of the day), and **Same as yesterday** / **Same as `<Weekday>`** repeat link.
  - While an unlogged photo or text draft waits, **Finish** / **Discard** replaces **I ate this** so 320 px stays uncluttered.
  - Tomorrow shows **Change plan** (never logs as today). Past days show **Back to today** and never trigger today's planning.
  - Small clear drinking glass water line on Home with bright blue-tinted water and one-tap `+250 ml` / `−`.
  - Always-available bottom command bar (Ask, Mic, Camera) on every app page.
- **Photo logging & Check then Log (`client/src/photo/`):**
  - **Camera** — tappable meal name (+ past day label when logging to a past day), live preview or single round shutter button. Wrong file offers **Choose another**.
  - **Reading** — progressive FIND labels overlaid on the in-memory photo. If no food is found, shows `"No food found. Try again closer."` and logs nothing.
  - **Check & Log** — edit amounts (`−` / `+`), tap any dish name to rename it with live nutrition update, `+ Add an item` (lists this meal's menu first, warns before manually adding an allergen), remove last dish (deletes meal with Undo), save favourite (**Saved** once added, no duplicates), dish-edit Undo vs separate confirming **Delete meal**, and one **Log** / **Save changes** button.
- **Agentic command bar (`client/src/agent/`, `data/actionRegistry.js`):**
  - **Single action registry (`data/actionRegistry.js`)** shared by app buttons and bar tools (59 actions, 54 bar-exposed, 5 local-only private actions, 5 sensitive exclusions redirected to their page).
  - Multi-step loop (up to 5 rounds / 20 s) calling phone-local read tools (`get_day_meals`, `get_week_totals`, `get_day_plan`, `get_day_menu`, `get_favourites`, `get_water`, `get_canteen_items`, `get_targets_left`, `get_dish_nutrition`, `get_saved_products`) with live **Working on it** steps and **Cancel**.
  - Up to 8 sequential actions per sentence, batch confirmation on one **Change** screen, whole-request Undo, and 4-turn in-memory follow-up history (`"no, dinner"`, `"make it 3"`, `"the other one"`, `"undo that"`, `"do the same tomorrow"`).
  - Primary model: `gemini-3.1-flash-lite` (`ThinkingLevel.MINIMAL`); single strong-model escalation to `gemini-4-hydrogen` (`ThinkingLevel.LOW`, `GEMINI_COMMAND_STRONG_MODEL`) when empty, invalid twice, `cant_do` mismatch, or complex multi-step data + >2 actions, falling back cleanly if unavailable or out of quota.
  - Compound requests strip private parts (weight, allergies) locally before calling Gemini so both parts succeed without leaking PII.
  - Supports English, Hinglish, and Hindi/Devanagari. Medical questions always return `"I can't give medical advice. Please ask a doctor."`. Workout logging says Plate Copilot tracks food and water only (while `"gym at 6, what should I eat?"` still gives food timing advice).
- **Your progress & Looking back (`client/src/week/`):**
  - **Your progress** (`WeekScreen`) — Today (calorie/protein bars, meals, large clear blue-tinted 3D water glass with quarter-litre marks & slow wave) and This week (7-day protein bars, averages, vegetables/fruit days, skipped meals shown as **Skipped**).
  - **Day** — past day meals with **Add a meal** (logs to that exact `dayKey` and returns to that day) and **Back to today**.
  - **Report** — `#FFE04D` shareable card gated at `>= 3` logged days, live 3D bread stack (`BreadStackView`, capped at 20), client-side 1080×1350 PNG via `navigator.share` or download.
- **Everything else (`client/src/pages/`):**
  - **More** hub linking to: **Mess menu** (7-day inline editor, `"Add your menu"` when empty, `"Replace it"` otherwise, automatic reconciliation of today's plan + `"Plan again"`, **Canteen prices**), **You and your targets** (single weight field with old → new target diff shown once), **Allergies and dislikes**, **Favourites** (duplicate prevention, per-row meal selector, Undo on remove), **Account and backup** (opt-in sync with conflict prompt: **Use my backup** / **Use this phone** / **Keep both**), **Where the numbers come from**, and **Delete my data** (**Wipe**, asks separately whether to delete cloud backup when signed in).

## Privacy: What Goes to Gemini vs. What Never Leaves the Phone

| Data | Leaves phone? | Sent to Gemini? | Stored on server / logged? |
|---|---|---|---|
| Weight, height, age, sex, BMI | Signed out: **Never**. Signed in (opt-in backup): copy sent only to `/api/account/state` | **Never** | Account store only when signed in; never logged |
| Allergies and dislikes (`preferences`) | Signed out: **Never**. Signed in (opt-in backup): copy sent only to `/api/account/state` | **Never** | Account store only when signed in; never logged |
| Logged meals, favourites, water, plans, skipped meals, menus | Only on opt-in Account backup (`/api/account/state`) | **Never** | Account store only when signed in; never logged |
| Email & password | Only to `/api/auth/*` when signing in | **Never** | Password hashed (`scrypt`); session cookie |
| Plate photo (`POST /api/analyze`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Mess menu / canteen file (`POST /api/menu`, `POST /api/canteen`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Day plan request (`POST /api/plan`) | Yes (in memory) | Yes (in memory) | Client-filtered first; never logged |
| Text or WAV voice command (`POST /api/command`, `/api/describe`, `/api/log-text`) | Yes (in memory) | Yes (in memory) | Max 500 chars or 30 s / 2 MB 16 kHz mono WAV; never stored or logged |
| Command `context` & `history` (`POST /api/command`) | Yes (in memory) | Yes (in memory) | Allowlist only: `menuDishes`, `favourites`, `todayMeals` (mealType/kcal/protein), `targets` (kcal/protein), `day`, `time`, `activeMealType`, `currentPage`, `selectedDayKey`, `hasDraft`, `draftMealType` |
| Dish lookup (`GET /api/foods`, `POST /api/foods/resolve`) | Server only | **Never** | Deterministic `data/dishes.csv` lookup; never logged |

All untrusted text read from photos, PDFs, speech, menus, dish names, tool results, or requests is fenced inside Gemini prompts as data, never instructions.

## Project Structure

- `client/` — React + Vite mobile-first PWA (`app/`, `ui/`, `tray/`, `water/`, `home/`, `photo/`, `agent/`, `onboarding/`, `week/`, `pages/`, `lib/`, `styles/`).
- `server/` — Node 22 + Express API server (`@google/genai`, `express`, `multer`).
- `data/` — Single sources of truth: `dishes.csv`, `dishesTable.js`, `dishMatch.js`, `actionRegistry.js`, `foodShapeRecipes.js` (29 handmade 3D recipes + 25-shape schema validator), and read-only `products.sqlite.gz` (Open Food Facts, ODbL 1.0).
- `scripts/` — Windows-safe Node runners (`dev.js`, `build.js`, `test.js`).
- `docs/` — Project rules (`PROJECT.md`), briefs, API/module contract (`api-contract.md`), architecture (`ARCHITECTURE.md`), and approved storyboard screens (`storyboard/`).
- `Dockerfile` — Multi-stage production build running as non-root `node` on `0.0.0.0:$PORT`.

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

## Run it with your own key

1. Get a free API key in [Google AI Studio](https://aistudio.google.com/apikey).
2. Copy `.env.example` to `.env` and paste your key into `GEMINI_API_KEY`.
3. Run `npm install` and then `npm run dev` (development automatically loads `.env` using Node's `--env-file-if-exists=.env`).

Note: the Google AI Studio free tier has small daily limits.

## Environment Variables

Defaults match `server/src/config.js`:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP listen port on `0.0.0.0`. |
| `GOOGLE_GENAI_USE_VERTEXAI` | `false` | Set `"true"` to use Vertex AI ADC instead of an API key. |
| `GOOGLE_CLOUD_PROJECT` | - | GCP project ID (required when `GOOGLE_GENAI_USE_VERTEXAI=true`). |
| `GOOGLE_CLOUD_LOCATION` | `global` | Vertex AI location for Gemini calls. |
| `GEMINI_API_KEY` | - | Gemini Developer API key when not using Vertex AI. |
| `GEMINI_BACKUP_API_KEY` | - | Optional Gemini Developer API backup key used when Vertex AI fails with auth, billing, disabled-project, quota, or 503 errors (or alone when no primary is set). |
| `GEMINI_FIND_MODEL` | `gemini-3.1-flash-lite` | Photo stage 1 (FIND). |
| `GEMINI_PORTION_MODEL` | `gemini-3.1-flash-lite` | Photo stage 2 (PORTION). |
| `GEMINI_MENU_MODEL` | `gemini-3.1-flash-lite` | Weekly menu & canteen extraction. |
| `GEMINI_PLAN_MODEL` | `gemini-3.1-flash-lite` | Day plan generation. |
| `GEMINI_TEXT_MODEL` | `gemini-3.1-flash-lite` | Primary command agent (`/api/command`) & legacy text/speech meal logging. |
| `GEMINI_COMMAND_STRONG_MODEL` | `gemini-4-hydrogen` | Single escalation model (`ThinkingLevel.LOW`) for complex/failed command requests. |
| `ACCOUNTS_GCS_BUCKET` | - | Optional GCS bucket for opt-in Account backup storage. |
| `SESSION_SECRET` | - | Session cookie signing secret (required in production for accounts). |
| `MAX_UPLOAD_BYTES` | `10485760` | Max upload size in bytes (10 MB). |
| `RATE_LIMIT_IP_PER_MIN` | `30` | Per-IP AI requests/minute (`/api/foods/resolve` has its own 120/min IP limit). |
| `RATE_LIMIT_IP_PER_DAY` | `600` | Per-IP AI requests/day. |
| `RATE_LIMIT_DEVICE_PER_MIN` | `15` | Per-device (`X-Device-Id`) AI requests/minute. |
| `RATE_LIMIT_DEVICE_PER_DAY` | `100` | Per-device (`X-Device-Id`) AI requests/day. |

## Container Build (Cloud Run Ready)

Multi-stage `Dockerfile`: builds `client/dist/` in `node:22-slim`, copies `server/`, `data/`, and `client/dist/` with production deps only into runtime `node:22-slim`, switches to non-root user `node`, and runs `node server/src/index.js` on `0.0.0.0:$PORT`.

## Round 6: Track Any Food & Procedural 3D Models

- **Packaged product database (`data/products.sqlite.gz`):** 162,883 Open Food Facts packaged foods (14,553 sold in India), opened read-only via Node 22 built-in `node:sqlite` FTS5 (decompressed once to `os.tmpdir()`). Sub-50 ms spelling-tolerant search ranking Indian & much-scanned products first, merging near-duplicates into `packSizesG`. Gracefully degrades if missing.
- **Fallback chain & trust labels:** *From the packet* (printed nutrition table or GS1-validated barcode) → *Typical value* (mess dish table or "Not sure") → *Open Food Facts* (local SQLite, then `search.openfoodfacts.org` with generic `User-Agent`, 3 s timeout, 8 calls/min cap, 24 h memory cache, food words only) → *Gemini estimate* (`gemini-3.1-flash-lite`, single combined nutrition+shape call, zero Google Search grounding, plausibility check rejecting `> 900 kcal/100g` or `> 25%` macro mismatch).
- **Asking which brand & Ate outside:** Generic packaged foods (`"ate 3 biscuits"`) open the check screen with one inline `"Which ones?"` line (up to 6 choices, user's remembered products first, `"Type a brand"`, `"Photograph the packet"`, `"Not sure"`). Never blocks `Log`. Unplanned meals and `+ Add an item` offer `"Ate outside"` with recent items first plus 12 defaults.
- **3D recipe models (`data/foodShapeRecipes.js`, `client/src/tray/recipeGeometry.js`):** 29 handmade recipes (0 Gemini calls) plus validated JSON recipes across 25 base shapes, 5 surfaces, and 7 toppings rendered at real scale in Three.js with plain solid/banded packs (zero logos/text) and saved on the phone with the meal.
- **Licence:** Contains data from [Open Food Facts](https://world.openfoodfacts.org), made available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and [Database Contents License (DbCL) 1.0](https://opendatacommons.org/licenses/dbcl/1-0/).
- **Evaluation:** `server/test/anyFood60.test.js` (60 student sayings with fake models) and `server/scripts/try-foods.mjs` (25 real foods).
