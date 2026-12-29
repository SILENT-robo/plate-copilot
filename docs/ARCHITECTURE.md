# Plate Copilot Architecture

Plate Copilot is a single-container web application built for Google Cloud Run. A React + Vite client implements the flat Round 5 storyboard interface backed by `localStorage` (`STORAGE_VERSION = 4`, migrating v1–v3 seamlessly and silently dropping removed gym/notes/weightLog fields on load/save), and calls a Node 22 / Express backend for Gemini-assisted photo/menu/command parsing and deterministic `data/dishes.csv` nutrition lookup.

## System Data Flow

```text
+------------------------------------------------------------------------------------+
| Browser (React + Vite PWA, localStorage v4, self-hosted Schibsted Grotesk + Mukta) |
|                                                                                    |
|  app/         navigation.js, agentHandlers.js, AppRouter.jsx (lean App.jsx shell)     |
|  onboarding/  Welcome -> Under18 OR MenuAsk -> MenuRead -> You (history-synced)    |
|  home/        Meal tabs, Today/Tomorrow/Past, Didn't eat, Same as yesterday,       |
|               canteen extras (₹ + add), draft replacement row, CommandBar          |
|  tray/        Lazy three.js TrayView (peeled boiled eggs), TrayScreen, BreadStack  |
|  water/       WaterLine (small clear blue glass) & WaterGlass3D (3D clear glass,   |
|               blue water, slow wave, 0.25 L marks, drag/slider in 250 ml steps)    |
|  photo/       Camera (tappable meal/day) -> Reading -> CheckLog / Result / Fix     |
|               (dish rename, meal-first add, allergen warn, edit Undo vs Delete)    |
|  agent/       Single actionRegistry.js, phone-local readTools.js, multi-step       |
|               agentLoop.js (<=5 rounds / 20s), 4-turn memory, compound privacy     |
|               stripper, batch Change confirm, whole-request Undo, CantDo templates |
|  week/        WeekScreen ("Your progress": Today + This week + WaterGlass3D),      |
|               DayScreen (Add a meal to dayKey, Back to today), Report (PNG)        |
|  pages/       More, MessMenu (auto-reconcile + Plan again), YouTargets (single     |
|               weight + target diff), Allergies, Favourites, Canteen, Sources,      |
|               Account (+ SyncConflictPrompt), Wipe (+ optional backup delete)      |
|  ui/          Flat .pc-* primitives, icons, CommandBar, Disclaimer, ScreenFrame    |
|                                                                                    |
|  Shared Deterministic Core (data/ + client/src/lib/):                              |
|  - data/dishes.csv, dishesTable.js, dishMatch.js (fuzzy match + plan repair)       |
|  - data/actionRegistry.js (59 actions, 9 read tools, 5 sensitive exclusions)       |
|  - targets.js (Mifflin-St Jeor, BMI 18.5-25 ref weight, >= 1,500 kcal floor)       |
|  - allergens.js & dietFilter.js (strict diet/allergy/dislike + menu reconcile)     |
|  - syncConflict.js (detectSyncConflict + mergeLocalAndCloudState by id/newest)     |
|  - undo.js (createUndoEntry, createUndoBatch, applyUndoEntry, applyMealItemsUpdate)|
|  - dayBoundary.js (dayKey-first, inferMealTypeFromClockAndText, pickMealTypeOnReopen)|
+----+-------------+--------------+-------------+---------------+--------------------+
     |             |              |             |               |
     | /api/analyze| /api/menu    | /api/plan   | /api/command  | /api/foods*
     | (photo)     | /api/canteen | (targets +  | (multi-step   | /api/auth/*
     |             | (photo/PDF)  |  filtered)  |  <=5 rounds)  | /api/account/state (GET/PUT/DELETE)
     v             v              v             v               v
+-----------------------------------------------------------------------------+------+
| Cloud Run Container (Node 22 + Express, 0.0.0.0:$PORT, non-root `node`)            |
|                                                                                    |
|  Security Headers: nosniff, Referrer-Policy: no-referrer,                          |
|    Permissions-Policy: camera=(self), microphone=(self), strict CSP,               |
|    Cache-Control: no-store on /api/*                                               |
|  In-Memory Upload Validation:                                                      |
|    - Images/PDFs: magic bytes (JPEG/PNG/WebP/PDF, <= 10 MB)                        |
|    - Audio: RIFF/WAVE/fmt/data check (PCM 1, mono, 16 kHz, <= 30 s, <= 2 MB)       |
|  Rate Limiters: IP + X-Device-Id for AI routes; 120/min IP for /api/foods/resolve  |
|  Account Store: GET / PUT / DELETE /api/account/state (GCS or in-memory fallback)  |
+-------------------------------------+----------------------------------------------+
                                      |
              @google/genai SDK (timeouts + retry, untrusted-data fencing)
                 |                                       |
                 v                                       v
     Gemini Developer API                   Vertex AI (Cloud Run IAM / ADC)
     (GEMINI_API_KEY)                       (GOOGLE_GENAI_USE_VERTEXAI=true)
```

## Privacy Boundary (Exact Table)

| Data | Leaves Phone? | Sent to Gemini? | Stored on Server / Logged? |
|---|---|---|---|
| Weight, height, age, sex, BMI | Signed out: **Never**. Signed in: opt-in backup copy to `/api/account/state` | **Never** | Account store only when signed in; never logged |
| Allergies and dislikes (`preferences`) | Signed out: **Never**. Signed in: opt-in backup copy to `/api/account/state` | **Never** | Account store only when signed in; never logged |
| Logged meals, favourites, water, plans, skipped meals, menus | Only on opt-in Account backup (`/api/account/state`) | **Never** | Account store only when signed in; never logged |
| Email & password | Only to `/api/auth/*` | **Never** | Password hashed (`scrypt`); session cookie |
| Tray photo (`/api/analyze`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged. When `GEMINI_LAST_RESORT_API_KEY` or `GEMINI_SPARE_API_KEY` is set, or `GEMINI_BACKUP_KEY_IS_FREE=true`, if Google's paid service is down, photos, menus and requests can go to Google's free Gemini service, which may use them to improve its products, and people may review them. Don't photograph faces or personal papers. |
| Weekly menu / canteen files (`/api/menu`, `/api/canteen`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Menu link (`/api/menu-link`) | Yes (in memory) | Extracted text/file only | Menu link: opened by the server once, never stored or logged |
| Day plan targets & filtered dish lists (`/api/plan`) | Yes (in memory) | Yes (in memory) | Filtered client-side first; never stored or logged |
| Text or 16 kHz mono WAV command (`/api/command`, `/api/describe`, `/api/log-text`) | Yes (in memory) | Yes (in memory) | Max 500 chars or 30 s / 2 MB WAV; never stored or logged |
| Command context & 4-turn history (`/api/command`) | Yes (in memory) | Yes (in memory) | Allowlist only: `menuDishes`, `favourites`, `todayMeals`, `targets` (calories, protein, carbs, fat), `day`, `time`, `activeMealType`, `currentPage`, `selectedDayKey`, `hasDraft`, `draftMealType` |
| Dish lookup (`/api/foods`, `/api/foods/resolve`) | Server only | **Never** | Deterministic `data/dishes.csv` lookup |

## Current Models & Backup Key Routing (`server/src/config.js`, `server/src/gemini.js`)

- `GEMINI_FIND_MODEL`, `GEMINI_MENU_MODEL`, `GEMINI_PLAN_MODEL`, `GEMINI_TEXT_MODEL`: `gemini-3.1-flash-lite` (`ThinkingLevel.MINIMAL`)
- Second, separate reading: `gemini-4-hydrogen`, with `gemini-3.5-flash` when Google refuses the call or does not answer quickly (`GEMINI_PORTION_MODEL` with `ThinkingLevel.LOW`, in parallel with Flash-Lite). Photo order: `gemini-4-hydrogen` on Vertex AI, `GEMINI_BACKUP_API_KEY` only if set, then `GEMINI_FALLBACK_MODEL` on Vertex AI (`ThinkingLevel.LOW`, `maxOutputTokens: 4096`). Hydrogen gets at most 2 tries within the first 1.5 s; the fallback starts at Hydrogen's first refusal/error/rubbish or after 1.5 s without an answer, whichever is first, and runs beside it. When the fallback's valid reading is ready, it waits at most 1 s more for Hydrogen, then uses the fallback's and aborts Hydrogen. If Hydrogen's valid reading comes first, it uses it and aborts the fallback (25 s total cap). `/api/analyze` keeps `checkedByHydrogen` (`true` only when Hydrogen's reading was used) and `checkedBy` (the model id really used, or `null`).
- Harder requests: `gemini-4-hydrogen`, with `gemini-3.5-flash` using the same non-blocking race (starts at first refusal or 1.5 s, max 2 tries in 1.5 s, waits at most 1 s after fallback's valid reply then aborts Hydrogen, `ThinkingLevel.LOW`, `maxOutputTokens: 2048`), with graceful fallback to primary.
- `GEMINI_FALLBACK_MODEL`: Default `gemini-3.5-flash`; `"none"` turns it off. Triggered when `gemini-4-hydrogen` is refused or fails (`429`, `403`, `404`, `5xx`, timeout, empty/unreadable reply).
- `FALLBACK_PHOTOS_PER_DAY` (default `80`) and `FALLBACK_REQUESTS_PER_DAY` (default `300`): Per-process daily caps for the fallback model, reset at midnight in `America/Los_Angeles` (DST-aware). Over the cap, photos return the quick reading silently with no error.
- `GEMINI_BACKUP_API_KEY`: Optional **paid** Gemini API key used **only** for the second, careful photo reading (`purpose: 'careful_photo'`, stripped before sending) after Vertex AI refuses that call (429, 401, 402, 403, 503, billing, disabled, or no credentials). All Flash-Lite calls, command-bar Hydrogen escalations, and Vertex fallback calls stay on Vertex AI. (Exception: if neither Vertex AI nor `GEMINI_API_KEY` is configured and only `GEMINI_BACKUP_API_KEY` is set, all calls use that key.) On key 429 / `RESOURCE_EXHAUSTED`, per-minute limits pause the key for the given retry delay (or 60 s) and per-day limits pause it until next midnight in `America/Los_Angeles` (DST-aware).
- `GEMINI_BACKUP_KEY_IS_FREE`: Optional boolean (`false` by default). Set to `true` only if `GEMINI_BACKUP_API_KEY` is on Google's free tier, so the free-service privacy sentence is shown.
- `GEMINI_SPARE_API_KEY`: Optional **free** second key that takes over permanently (for the process lifetime) when `GEMINI_BACKUP_API_KEY` is invalid, revoked, expired, or its project/service is disabled (`400 API_KEY_INVALID`, `401`, `403 PERMISSION_DENIED`/`SERVICE_DISABLED`), and temporarily for **1 hour** (retrying the first key after 1 hour) when the first key's prepaid credit has run out or its billing is off (`402`, or `400`/`403`/`429` whose text or status mentions billing, prepaid, prepayment, credits depleted/exhausted, or payment required). A plain rate limit or daily quota of the first key **never** leads to the second key. While `GEMINI_SPARE_API_KEY` is set (or `GEMINI_BACKUP_KEY_IS_FREE=true`), the free-service privacy sentence is shown. If neither key nor fallback works, the photo simply keeps its quick reading (`checkedByHydrogen: false`, `checkedBy: null`).
- `GEMINI_LAST_RESORT_API_KEY` / `GEMINI_LAST_RESORT_MODEL` (default `gemini-3.1-flash-lite`): Optional free Gemini Developer API key tried **once** after Vertex AI fails for good (after existing retries/fallbacks: 401, 402, 403, 404, 429, 5xx, billing/project disabled, or no credentials) with the same schema and checks (15 s photos/menus, 8 s others). Applies to first photo reading, menu photo, menu link, day plan, bar requests, packet/label reading, and food estimate — never to second photo reading, food shapes, plain 400 request errors, safety blocks, or cancelled calls. If it fails, the original friendly error is returned; on 429 it skips for Google's retry delay (minute default: 60 s; day: midnight in `America/Los_Angeles`); logs one content-free line (`job`, `outcome`, `ms`). Shows the free-service privacy notice while set.
- `/api/health`: keeps `backupConfigured`, adds `freeGeminiConfigured` and `lastResort` (`true` or `false`), and reports `careful: "vertex" | "key" | "fallback" | "paused"` without exposing key or limit details.

Removed in Round 5: `GEMINI_WORKOUT_MODEL`, `GEMINI_TTS_MODEL`, `GEMINI_VIDEO_MODEL`, `GEMINI_FALLBACK_VIDEO_MODEL`, `GEMINI_VIDEO_LOCATION`, plus all `/api/machine/*`, `/api/gym/*`, `/api/workout/*`, and `/api/hevy/sync` routes, Gym/Machine/Hevy screens, day notes, More numbers, and weight log.

## Client Module Layout (`client/src/`)

- **`App.jsx` & `app/` (`navigation.js`, `agentHandlers.js`, `AppRouter.jsx`):** Root shell orchestrating history-synced navigation, multi-step `runAgentLoop` with 4-turn memory, global `CommandBar` on every inner page, `SyncConflictPrompt` on conflicting sign-in backup, unified Undo toast, `skippedMealsByDate`, menu-change reconciliation, and single weight target diff.
- **`agent/`:** `actionValidator.js`, `actionExecutor.js`, `readTools.js`, `agentLoop.js`, `AgentFlow.jsx`, `privacyGuard.js`, `answerBuilder.js`, `changePreview.js`, `deletePreview.js`, `cantDoTemplates.js`, `suggestions.js`.
- **`home/`:** `HomeView.jsx`, `homeLogic.js` (canteen extras separated, `"Didn't eat"`, `"Same as yesterday"`, `"Change plan"` on tomorrow, `"Back to today"` on past day, `"Set your daily target"`, `"Plan again"`, draft row replaces `"I ate this"`).
- **`water/`:** `WaterLine.jsx` and `WaterGlass3D.jsx` (clear drinking glass, bright blue-tinted water, slow wave, quarter-litre marks, light studio lighting, drag/slider in 250 ml steps).
- **`tray/`:** Lazy `three.js` `TrayView`, `TrayScreen`, `BreadStackView`, peeled halved/whole boiled eggs (`foodModelsDry.js`).
- **`photo/`:** `PhotoFlow`, `CameraScreen` (tappable meal/day, `"Choose another"`), `ReadingScreen` (`"No food found. Try again closer."`), `CheckLogScreen` (this meal's menu first, inline rename, allergen add warning, dish-edit Undo vs Delete meal), `ResultScreen`, `FixScreen`.
- **`week/`:** `WeekScreen` (`Your progress`), `DayScreen` (Add a meal to `dayKey`, Back to today), `ReportScreen`.
- **`onboarding/`:** `FirstTimeFlow`, `MenuUploadFlow` (history-synced browser Back via `createStepHistoryController`), `WelcomeScreen`, `Under18Screen`, `MenuAskScreen`, `MenuReadScreen`, `SentenceProfileForm`, `YouOnboardingScreen`.
- **`pages/`:** `MoreScreen`, `MessMenuScreen`, `YouTargetsScreen`, `AllergiesDislikesScreen`, `FavouritesScreen`, `CanteenScreen`, `SourcesScreen`, `AccountScreen` (+ `SyncConflictPrompt`), `WipeScreen` (+ optional backup delete).
- **`lib/`:** `nutrition.js` (shared `resolveItemMacros`, `calculateMealTotals`, `computeMacroSummary`, `formatMacroLine`, `formatAllFourMacrosLine`, `formatMissingMacrosNotice`, `formatPacketMissingMacroNote`), `storage.js` (`dayKey`-first + `skippedMealsByDate` + `weekMacro` + drops removed v4 fields safely), `undo.js` (batches + `applyMealItemsUpdate`), `dayBoundary.js`, `quickLog.js`, `syncConflict.js`, `accountClient.js`, `allergens.js`, `dietFilter.js`, `planClient.js`, `planAdjust.js` (all 4 targets including fat <= 115% when menu allows), `nextBestBite.js` (>= 5 g protein, within remaining kcal and fat target), `portions.js`, `targets.js`, `water.js`, `commandClient.js`, `commandRouter.js`.

## Server Module Layout (`server/src/`)

- **`app.js`, `config.js`, `index.js`:** Security headers, rate limiters, static SPA serving, route wiring (incl. `GET`/`PUT`/`DELETE /api/account/state`, `/api/products/*`, `/api/food-shape`).
- **`analyze.js`, `gemini.js`, `validate.js`:** Two-stage photo pipeline with single high-amount sanity re-ask, menu/canteen extraction, day plan generation.
- **`safeFetch.js`, `menuLinkExtract.js`:** Hardened `POST /api/menu-link` fetcher (SSRF/DNS pinning/redirect/size/decompression limits) and HTML/text/JSON/PDF menu extraction.
- **`productsDb.js`, `offClient.js`, `productEstimate.js`, `productsRoute.js`:** Read-only `node:sqlite` FTS5 search over `data/products.sqlite.gz` (162,883 products, 14,553 Indian, `< 50 ms`), GS1 Mod-10 barcode lookup, rate-limited Open Food Facts fallback (generic User-Agent, 3 s timeout, 8/min global cap, 24 h cache, zero PII), single-call `gemini-3.1-flash-lite` nutrition+shape fallback (no Google Search tool), packet photo/barcode reader with plausibility confirmation.
- **`foodShapeRoute.js`:** `POST /api/food-shape` serving the 29 handmade recipes in `data/foodShapeRecipes.js` (0 calls), 24 h cache, or single `gemini-3.1-flash-lite` validated JSON recipe call (fallback never brown curry).
- **`commandTools.js`, `commandValidate.js`, `commandRoute.js`:** Multi-step `@google/genai` function-calling agent synced 1:1 with `data/actionRegistry.js` (incl. `get_saved_products`), resolving non-mess/packaged items via `productResolver` with plain-code calorie math, strict non-PII allowlist, untrusted-data fencing, primary `gemini-3.1-flash-lite` + single `gemini-4-hydrogen` (`ThinkingLevel.LOW`) escalation, and `server/scripts/try-commands.mjs` / `server/scripts/try-foods.mjs`.
- **`dishes.js`, `calculate.js`:** Loads `data/dishes.csv` (matching `data/dishesTable.js`), computes all nutrition deterministically.
- **`accountStore.js`, `auth.js`:** Optional account auth (`scrypt` + signed session cookie) and `getUserState` / `saveUserState` / `deleteUserState`.

## Round 6 Client Additions

- **`client/src/lib/productsClient.js`, `brandFollowUp.js`, `shapeClient.js`:** Typeahead (`remote=0`), remote search/resolve, packet photo & `BarcodeDetector` helper, non-blocking `"Which ones?"` rules, `"Ate outside"` 12 defaults, pack sizes, trust source labels (*From the packet*, *Typical value*, *Open Food Facts*, *Gemini estimate*), and client-side cached shape fetching.
- **`client/src/tray/recipeGeometry.js`:** Procedural Three.js builder for all 25 base shapes, 5 surfaces, and 7 toppings from `data/foodShapeRecipes.js` at real scale (counts 1..5 arranged, `> 5` pile, drinks in glass, bottles/cans beside tray, plain solid/banded packs with zero text/logos).
- **`client/src/lib/storage.js`:** Persists `rememberedProducts` (max 80), `recentOutsideFoods` (max 20), and validated `shapeRecipe` objects inside meal items on the phone.
