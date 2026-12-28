# Plate Copilot Architecture

Plate Copilot is a single-container web application built for Google Cloud Run. A React + Vite client implements the flat Round 2 storyboard interface backed by `localStorage` (`STORAGE_VERSION = 4`, migrating v1–v3 seamlessly), and calls a Node 22 / Express backend for Gemini-assisted photo/menu/command/machine parsing and deterministic `data/dishes.csv` nutrition lookup.

## System Data Flow

```text
+------------------------------------------------------------------------------------+
| Browser (React + Vite PWA, localStorage v4, self-hosted Schibsted Grotesk + Mukta) |
|                                                                                    |
|  app/         navigation.js, agentHandlers.js, AppRouter.jsx (lean App.jsx shell)     |
|  onboarding/  Welcome -> Under18 OR MenuAsk -> MenuRead -> You (sentence form)     |
|  home/        Meal tabs, Today/Tomorrow, auto-plan once, I ate this, Undo          |
|  tray/        Lazy three.js TrayView, TrayScreen, BreadStackView (<= 20 breads)    |
|  photo/       Camera (single round fallback shutter) -> Reading -> Result -> Fix   |
|  agent/       Ask -> Listening / Logged / Advice / Change / Delete / Which /       |
|               Private (local-only interceptor) / CantDo (hardcoded templates)      |
|  week/        Week (protein bars), Day (+ inline note), Report (PNG), Numbers      |
|  pages/       More, MessMenu, YouTargets, Allergies, Favourites, Canteen,          |
|               Sources, Account, Wipe                                               |
|  gym/         Gym (plain-code suggestion), Machine (photo + Veo + TTS),            |
|               HevyImport (CSV + Pro API), PastWorkouts (MET burn raises budget)    |
|  ui/          Flat .pc-* primitives, icons, CommandBar, Disclaimer, ScreenFrame    |
|                                                                                    |
|  Deterministic Core (client/src/lib/ + data/dishesTable.js):                       |
|  - Target math (Mifflin-St Jeor, BMI 18.5-25 ref weight, >= 1,500 kcal floor)      |
|  - Allergy & diet filtering before /api/plan                                       |
|  - Plan limit clamping (`enforcePlanLimits`: max_per_meal & MEAL_MAX_SHARE)        |
|  - Portion stepper & deviation adjust (>= 150 kcal), dishFormat.js casing/NBSP     |
|  - Client-side 1080x1350 report card PNG via canvas + navigator.share / download   |
|  - Browser image resize (<= 1600 px JPEG) & 16 kHz mono PCM WAV recorder           |
+----+-------------+--------------+-------------+---------------+-------------+------+
     |             |              |             |               |             |
     | /api/analyze| /api/menu    | /api/plan   | /api/command  | /api/foods* | /api/machine/*
     | (photo)     | /api/canteen | (targets +  | (text or WAV  | (CSV only,  | /api/hevy/sync
     |             | (photo/PDF)  |  filtered)  |  + non-PII    |  no Gemini) | /api/auth/*
     v             v              v             |  context)     v             | /api/account/state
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
|                                                                                    |
|  Shared Single Portion Table:                                                      |
|    - `data/dishes.csv` & `data/dishesTable.js` (172 dishes, macros/100 g,          |
|      allergens, unit, grams_per_unit, max_per_meal)                                |
|    - `calculate.js`: deterministic kcal/macros, meal shares, 40 g spread cap,      |
|      mess-only totals & 10% offTarget check                                        |
|  Retained Unused Server Routes (left untouched):                                   |
|    - /api/gym/scan, /api/workout/plan, /api/workout/coach-cue,                     |
|      /api/workout/form-review, /api/workout/recommend                              |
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
| Weight, height, age, sex, BMI, weight log | Never | Never | Never |
| Allergies and dislikes (`preferences`) | Never | Never | Never |
| Logged meals, favourites, water, notes, plans, menus | Only on opt-in Account sync (`/api/account/state`) | Never | Account store only when signed in; never logged |
| Email & password | Only to `/api/auth/*` | Never | Password hashed; session cookie |
| Hevy Pro API key | Only to `/api/hevy/sync` | Never | Never stored or logged |
| Tray photo (`/api/analyze`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Weekly menu / canteen files (`/api/menu`, `/api/canteen`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Day plan targets & filtered dish lists (`/api/plan`) | Yes (in memory) | Yes (in memory) | Filtered client-side first; never stored or logged |
| Text or 16 kHz mono WAV command (`/api/command`, `/api/describe`, `/api/log-text`) | Yes (in memory) | Yes (in memory) | Max 500 chars or 30 s / 2 MB WAV; never stored or logged |
| Command context (`/api/command`) | Yes (in memory) | Yes (in memory) | Allowlist only: `menuDishes`, `favourites`, `todayMeals` (mealType/kcal/protein), `targets` (kcal/protein), `day`, `time`, `activeMealType` |
| Dish lookup (`/api/foods`, `/api/foods/resolve`) | Server only | **Never** | Deterministic `data/dishes.csv` lookup |
| Gym machine photo (`/api/machine/identify`, `/api/machine/demo-video`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |

## Current Models (`server/src/config.js`)

- `GEMINI_FIND_MODEL`, `GEMINI_PORTION_MODEL`, `GEMINI_MENU_MODEL`, `GEMINI_PLAN_MODEL`, `GEMINI_TEXT_MODEL`, `GEMINI_WORKOUT_MODEL`: `gemini-3.1-flash-lite`
- `GEMINI_TTS_MODEL`: `gemini-3.8-flash-lite-tts`
- `GEMINI_VIDEO_MODEL`: `veo-3.1-fast-generate-001` (region `GEMINI_VIDEO_LOCATION`, default `us-central1`)
- `GEMINI_FALLBACK_VIDEO_MODEL`: `veo-3.0-fast-generate-001`

## Client Module Layout (`client/src/`)

- **`App.jsx` & `app/` (`navigation.js`, `agentHandlers.js`, `AppRouter.jsx`):** Lean root shell delegating history-aware navigation stack (`pushPage`/`popOne`), agent action handlers, and page routing. Handles onboarding gate, `localStorage` v4 persistence, plan clamping on load, photo/agent orchestration, inline flat storage notice & Undo toast. Zero legacy tab/component imports.
- **`ui/`:** Storyboard `.pc-*` primitives (`ScreenFrame`, `TopBar`, `DishRow`, `Marker`, `Button`, `ButtonRow`, `Sentence`, `CommandBar`, `Disclaimer`) and self-contained icons.
- **`tray/`:** Dynamically imported `three.js` steel tray (`TrayView`, `TrayScreen`, procedural `CanvasTexture` contact/drop shadows updated every drag frame) and bread stack (`BreadStackView`, `renderBreadStackDataUrl`), keeping `three` in its own lazy chunk with `/tray/empty.webp` and 2D canvas fallbacks.
- **`home/`:** `HomeView` + `homeLogic` (`enforcePlanLimits`, `buildMealSentence`, `rebalanceMealWithAddedDish`, `pickInitialMealType`), auto-plan once per day key, exact storyboard tray sizing.
- **`photo/`:** `PhotoFlow`, `CameraScreen`, `ReadingScreen`, `ResultScreen`, `FixScreen` with `katori` enforcement for spoonable dishes and single round shutter fallback when live camera preview is unavailable.
- **`agent/`:** `AgentFlow`, `privacyGuard.js` (local private-command interceptor + strict non-PII `buildCommandContext`), `actionValidator.js`, `actionExecutor.js`, `answerBuilder.js`, `changePreview.js`, `deletePreview.js`, `cantDoTemplates.js`, `suggestions.js`.
- **`onboarding/`:** `FirstTimeFlow`, `MenuUploadFlow`, `WelcomeScreen`, `Under18Screen`, `MenuAskScreen`, `MenuReadScreen`, `SentenceProfileForm`, `YouOnboardingScreen`.
- **`week/`:** `WeekScreen`, `DayScreen`, `ReportScreen` (`reportCanvas.js` PNG generator), `NumbersScreen` (including weight chart + inline weight editor).
- **`pages/`:** `MoreScreen`, `MessMenuScreen`, `YouTargetsScreen`, `AllergiesDislikesScreen`, `FavouritesScreen`, `CanteenScreen`, `SourcesScreen`, `AccountScreen`, `WipeScreen`.
- **`gym/`:** `GymScreen`, `MachineScreen`, `HevyImportScreen`, `PastWorkoutsScreen`, `gymLogic.js` (MET burn feeds `calorieBalance.js` to raise daily food budget).
- **`lib/`:** Storage v4 (preserving v1–v3 migrations), `dishFormat.js`, `portions.js`, `planAdjust.js`, `nextBestBite.js`, `allergens.js`, `dietFilter.js`, `targets.js`, `calorieBalance.js`, `messReportCard.js`, `weekStats.js`, `weeklySummary.js`, `commandClient.js`, `commandRouter.js`, `analyzeClient.js`, `menuClient.js`, `machineClient.js`, `hevyImport.js`, `accountClient.js`, `audioRecorder.js`, `imageResize.js`.

## Server Module Layout (`server/src/`)

- **`app.js`, `config.js`, `index.js`:** Security headers, rate limiters, static SPA serving, route wiring.
- **`analyze.js`, `gemini.js`, `validate.js`:** Two-stage photo pipeline (NDJSON stage events with `foundItems`), menu/canteen extraction, day plan generation, `katori` normalization for spoonable dishes while keeping Gemini's estimated grams.
- **`commandTools.js`, `commandValidate.js`, `commandRoute.js`:** `@google/genai` function-calling agent with `ThinkingLevel.MINIMAL`, strict context allowlist (incl. `activeMealType`), 1-serving default for unquantified food, hardcoded `cant_do` templates, and 23 canonical `open_page` IDs.
- **`dishes.js`, `calculate.js`:** Loads `data/dishes.csv` (matching `data/dishesTable.js`), computes all nutrition deterministically.
- **`machineVideo.js`, `hevyProxy.js`, `accountStore.js`, `auth.js`:** Machine identification + Veo demo video + TTS audio, Hevy API proxy (key never stored or sent to Gemini), optional account auth/sync.
- **`workoutGemini.js`, `workoutValidate.js`:** Retained for the unused `/api/gym/scan` and `/api/workout/*` routes.
