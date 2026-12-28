# Plate Copilot Architecture

Plate Copilot is a single-container web application built for Google Cloud Run. A React + Vite client plans meals around a hostel mess menu, tracks daily intake, hydration, and allergies strictly in the browser, and calls a Node 22 / Express backend for Gemini-assisted photo/menu/speech parsing and `data/dishes.csv` nutrition lookup.

## System Data Flow

```text
+----------------------------------------------------------------------------------+
| Browser (React + Vite PWA, localStorage v3)                                      |
|                                                                                  |
|  18+ Gate -> Profile Setup (weight/height/age/sex/BMI stay local)                |
|           -> Optional Allergies & Dislikes (10 allergens + avoid list, local)    |
|                                                                                  |
|  Client-Only Logic (plain JS):                                                   |
|  - Target math (Mifflin-St Jeor, BMI 18.5-25 ref weight, >=1500 kcal floor)      |
|  - Allergy & diet filtering (`allergens.js` + `dietFilter.js`) BEFORE /api/plan  |
|  - Plan deviation (>=150 kcal over eaten + still-to-come) & portion adjustment   |
|  - Next best bite protein picker, Tomorrow preview, 7-day Your week, Water       |
|  - Quick log (Ate as planned, Same as last time, Favourites <=20, double-tap)    |
|  - Browser image resize (<=1600px JPEG) & 16 kHz mono PCM WAV mic recorder        |
+-----+--------------------+----------------------+----------------------+---------+
      |                    |                      |                      |
      | POST /api/analyze  | POST /api/menu       | POST /api/plan       | POST /api/describe
      | (photo + hints)    | POST /api/canteen    | (targets + filtered  | (text <=500 chars OR
      |                    | (photo/PDF)          |  mess/canteen names) |  16kHz mono WAV <=2MB)
      |                    |                      |                      |
      |                    |                      |                      | POST /api/foods/resolve
      |                    |                      |                      | (dish names -> CSV only,
      |                    |                      |                      |  no Gemini, 120/min IP)
      v                    v                      v                      v
+----------------------------------------------------------------------------------+
| Cloud Run Container (Node 22 + Express, 0.0.0.0:$PORT, non-root `node`)          |
|                                                                                  |
|  Security Headers: nosniff, Referrer-Policy: no-referrer,                        |
|    Permissions-Policy: microphone=(self), strict CSP, Cache-Control: no-store    |
|  In-Memory Upload Validation:                                                    |
|    - Photos/PDFs: magic bytes (JPEG/PNG/WebP/PDF, <=10 MB)                       |
|    - Audio: RIFF/WAVE/fmt/data check (PCM 1, mono, 16 kHz, <=30s, <=2 MB)        |
|  Rate Limiters: IP + X-Device-Id for AI routes; 120/min IP for /api/foods/resolve|
|                                                                                  |
|  Deterministic Core:                                                             |
|    - `data/dishes.csv` (172 dishes + `allergens` column, exact cleaned match)    |
|    - `calculate.js`: kcal/macros, meal shares, 40 g spread cap, mess-only totals |
|      & 10% `offTarget` check (canteen add-ons kept optional)                     |
+------------------------------------+---------------------------------------------+
                                     |
              @google/genai SDK (12s timeout; 36s for Hydrogen; 1 retry)
                 |                                       |
                 v                                       v
     Gemini Developer API                   Vertex AI (Cloud Run IAM / ADC)
     (GEMINI_API_KEY)                       (GOOGLE_GENAI_USE_VERTEXAI=true)
```

## What Goes to Gemini vs. What Never Leaves the Phone

| Data | Leaves Phone? | Stored on Server? | Notes |
|---|---|---|---|
| Weight, height, age, sex, BMI, activity, goal | Never | Never | Rejected with `400 INVALID_REQUEST` if sent to `/api/plan` or `/api/describe` |
| Allergies & dislikes (`preferences`) | Never | Never | Used only in browser filtering, menu badges, and Next best bite |
| Logged meals, favourites, water, plans, menus | Never | Never | Saved in `localStorage` (`plate_copilot_state` v3) |
| Meal tray photos (`/api/analyze`) | Yes (in memory) | Never | Downscaled JPEG + optional meal `hints` (`<untrusted_menu_hints_json>`) |
| Weekly menu / canteen files (`/api/menu`, `/api/canteen`) | Yes (in memory) | Never | JPEG, PNG, WebP, or PDF up to `MAX_UPLOAD_BYTES` |
| Calorie/macro targets & filtered dish lists (`/api/plan`) | Yes (in memory) | Never | Filtered for diet, allergies, and dislikes before leaving the browser |
| Meal text or 16 kHz mono WAV speech (`/api/describe`) | Yes (in memory) | Never | Max 500 chars or 30s / 2 MB WAV; English dish names returned |
| Menu picker dish names (`/api/foods/resolve`, `/api/foods`) | To server only | Never | Resolved deterministically from `data/dishes.csv`; **never calls Gemini** |

## Component Responsibilities

### 1. Browser Client (`client/`)
- **Storage & Migration (`lib/storage.js`):** Versioned `localStorage` store (`STORAGE_VERSION = 3`) migrating v1 and v2 states seamlessly, enforcing `MAX_FAVOURITES = 20`, stripping forbidden photo/blob URIs, and supporting `"Delete all my data"`.
- **Allergy & Diet Filtering (`lib/allergens.js`, `lib/dietFilter.js`):** Synced 1-to-1 with `data/dishes.csv` `allergens` plus ingredient-word matching for unlisted dishes. Dishes not in the table are marked `"Ingredients not known"` for users with any allergy and excluded from plans and Next best bite, while never blocking manual or photo logging.
- **Quick Logging & Accessible Sheets (`components/QuickLogRow.jsx`, `MenuPickerSheet.jsx`, `DescribeSheet.jsx`, `AccessibleSheet.jsx`):** Ordered quick actions (`Ate as planned`, `Same as last time`, `From today's menu`, `Say or type`, and saved favourites) with `createTapLock` double-tap protection. Every sheet closes on Escape, browser Back (`popstate`), backdrop click, and Close button, traps Tab focus, and restores focus to its trigger.
- **Guidance & Hydration (`lib/planAdjust.js`, `nextBestBite.js`, `weeklySummary.js`, `water.js`):** Counts only unlogged meals later than the latest logged meal whose time window has not passed; sums duplicate meals (e.g., two lunches); offers adjustment when `eaten + stillToCome` differs from target by >= 150 kcal; recommends Next best bite protein additions; supports Tomorrow preview/planning; computes 7-day Your week stats; and tracks daily water with Undo.

### 2. API & Static Server (`server/` & `data/`)
- **Runtime & Headers (`app.js`, `config.js`):** Listens on `0.0.0.0:$PORT` (default `8080`) with `trust proxy = 1`, `Permissions-Policy: microphone=(self)`, strict CSP, `nosniff`, `no-referrer`, and `Cache-Control: no-store` on `/api/*`.
- **Gemini Pipelines (`gemini.js`, `analyze.js`, `validate.js`):** Uses `@google/genai` (`gemini-3.1-flash-lite` defaults) with untrusted-data fencing, strict schema validation, and sanitized JSON error mapping (`errors.js`).
- **Deterministic Nutrition & Math (`dishes.js`, `calculate.js`):** Loads `data/dishes.csv` (172 dishes with `allergens`), performs exact cleaned-name matching, leaves optional canteen add-ons out of plan totals and the 10% `offTarget` check, and computes all meal and plan macros in plain JavaScript.
