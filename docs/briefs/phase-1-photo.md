# Phase 1: photo to a logged, editable meal

Read docs/PROJECT.md first. This folder is empty apart from docs/. Build the app from scratch. Not in this phase: setup, targets, menus, plans,
accounts, databases, deployment. Later phases add tabs for Today, Menu and You, so organise the code for growth: small components and modules,
a storage module, and one shared Gemini helper on the server.

## Server
1. `POST /api/analyze`, multipart field `photo`: JPEG, PNG or WebP by content not just by name, at most 10 MB, held in memory only.
2. Two Gemini calls with JSON schemas, then plain code:
   - FIND: photo in, items out `{ item, count, confidence }`. Only the main tray closest to the camera. Go compartment by compartment, then look for food
     partly hidden by other food, such as rice under breads. Ignore cutlery, hands and spills. count is pieces for countable food, otherwise 1. Use
     common Indian names where clear (yellow dal, curd, chapati), otherwise a generic name such as "vegetable curry" with low confidence.
   - PORTION: the same photo plus that list as untrusted data; out `{ item, count, grams, low, high, kcalPer100g, proteinPer100g, carbsPer100g, fatPer100g, confidence }`.
     grams covers all pieces. It may add visible food that was missed or drop an entry clearly not on the tray.
   - CALCULATE in its own module: kcal and macros from grams and per-100 g values, with `nutritionSource: "gemini-estimate"`. One function decides an item's
     per-100 g values so that a nutrition table can be added in phase 2. Final confidence is the lower of the two stages.
   - No food found: return an empty list and skip the second call.
3. Validate all model output: finite numbers, low <= grams <= high, grams 1 to 2000, at most 900 kcal and 100 g protein per 100 g, at most 30 items, names trimmed to 80 characters.
   Whole-number schema types for grams, kcal and counts. Drop a bad item, and fail clearly if nothing valid is left from a non-empty reply.
4. Models from `GEMINI_FIND_MODEL` and `GEMINI_PORTION_MODEL`, both default `gemini-3.1-flash-lite` with minimal thinking. `gemini-4-hydrogen` must also work, with low thinking
   because it rejects minimal.
5. Two ways to reach Gemini, chosen by environment:
   - `GOOGLE_GENAI_USE_VERTEXAI=true` with `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION` (default `global`): the service's own Google Cloud identity, no key.
   - otherwise `GEMINI_API_KEY`.
   With neither, the server still starts and analyze returns 503 `NOT_CONFIGURED`.
6. Time limit 12 s per call, tripled for Hydrogen. After a timeout or an upstream 500 or 503, retry once only. Never retry 400, 401, 402, 403 or 429.
   Clear, separate, friendly errors for: bad file, too large, billing (402), access denied, minute limit, daily limit (quotaId contains "PerDay"), timeout, upstream failure,
   unreadable reply. JSON errors everywhere: `{ error: { code, message } }`. Never include upstream text or credentials.
7. When the client sends `Accept: application/x-ndjson`, stream each stage as it really finishes, then the result. Plain JSON otherwise.
8. Limits in memory, set by environment: per IP 30 a minute and 600 a day; per device (`X-Device-Id`, a random UUID the client creates) 15 a minute and 100 a day. A missing
   or malformed id is limited by IP only. Bound the memory used. Trust exactly one proxy hop.
9. `GET /api/health`: `{ ok, geminiConfigured, maxUploadBytes }`. Unknown /api paths return JSON 404. Serve the built client with a fallback to index.html.
   `Cache-Control: no-store` on /api, `nosniff`, `Referrer-Policy: no-referrer`, and a content security policy that the app works under.

## Client
1. 18+ screen, then a photo screen whose main action is one large button that opens the camera or gallery on a phone.
2. Downscale in the browser to at most 1600 px on the long side as JPEG, keeping orientation right. If the browser cannot decode the file, send the original.
3. Show progress from the real stages: "Finding the food", then "Estimating amounts". Allow cancel. A failed photo keeps a Retry that needs no new photo.
4. When the result arrives, the meal is saved at once to today's log in this browser: meal name from local time (breakfast before 11, lunch before 16, snacks before 19,
   otherwise dinner; change it with one tap), time and items. A day runs from 5 AM to 5 AM, so a plate at 12:30 AM belongs to the day before. Work the day out when it is
   needed, never once at page load.
5. The result opens on "Dinner logged", total kcal and protein, then one compact line per food: name, amount in natural units, kcal, and "Not sure" in words for low confidence.
   At 360 x 740 the total and at least four foods show without scrolling.
6. Tapping a line opens - and +, grams in small text, the likely range, carbs, fat, the source "Gemini estimate", and Remove. Steps: one piece for countable food (grams per piece from the
   result), half a katori (75 g) for rice, dal, curries and curd, half a glass (100 g) for drinks, half a tablespoon (7.5 g) for chutney, pickle, butter and jam, otherwise 25 g.
   Never below zero. Write amounts as "2 pieces", "1½ katori". Every edit updates the saved meal and totals at once.
7. "Add an item": name, amount and optional kcal and protein. A blank value stays unknown and the total says "1 item not counted". Never invent one.
8. Under the photo button: today's logged meals, newest first, each opening the same editor. Delete at once with an Undo for 8 seconds that does not move the page.
9. Storage module: versioned, survives corrupt data and full storage with a clear message, never saves photos.
10. Home-screen install: manifest and an SVG icon. The reviewer will add PNG icons.

## Look
Distinct and appetising, suited to an Indian hostel mess and its steel thali, not a generic template. A considered palette, strong type hierarchy, large readable numbers.
No emoji as icons. Works from 320 px to desktop with no sideways scrolling. Touch targets of at least 44 px, visible focus, labelled controls, contrast of at least 4.5:1, reduced
motion respected. Empty, loading, error and retry states for every screen. Put colours, spacing and type sizes in CSS variables so later tabs match.

## Project files
Root package.json with `dev`, `build`, `start`, `test`; it must work on Windows (do not spawn npm without a shell; start node scripts directly). Lockfiles. Multi-stage Dockerfile
running as a non-root user with production dependencies only. .dockerignore, .gitignore (node_modules, dist, .env*, photos). README: what it is, how to run, every environment
variable, how it reaches Gemini. docs/ARCHITECTURE.md, short, with a diagram in text.

## Tests, offline and without credentials
Model output validation; each error; retry rule; both Gemini access modes; no credentials in replies or logs; thinking level per model; streaming; limits; 5 AM day boundary; portion
steps; totals with unknown values; storage with corrupt data; undo.

## Finish
Run npm install, npm test and npm run build. Fix failures. Report files, results, and anything unfinished or uncertain.
