# Plate Copilot — Round 1 API & Module Contract

Coordinator-owned contract shared by all Round 1 swarm workers. If a worker needs a contract change, post on the swarm board before modifying shared shapes.

---

## 1. Single Portion Table (`numbers`)

Owns: `data/dishes.csv`, `data/dishesTable.js`, `server/src/dishes.js`, `server/src/calculate.js`, `client/src/lib/portions.js`, `client/src/lib/planAdjust.js`, `client/src/lib/nextBestBite.js`, and their tests (`server/test/dishes.test.js`, `server/test/numbersConsistency.test.js`, `client/test/portions.test.js`, `client/test/planAdjust.test.js`, `client/test/nextBestBite.test.js`).

### `data/dishes.csv` schema
Columns (exact order):
```
dish,other_names,kcal_per_100g,protein_per_100g,carbs_per_100g,fat_per_100g,allergens,unit,grams_per_unit,max_per_meal
```
Units:
- `pieces` — countable food (`grams = count * grams_per_unit`). Chapati = `pieces`, `40` g (`120` kcal at 300 kcal/100g), `max_per_meal = 4`.
- `katori` — `150` g default for curries, dals, rice, curd, raita, sabzi (unless a smaller standard serving is required, e.g. salad/sweets; check `"1 katori"` said/typed = `150` g).
- `cup` — `150` g (tea, coffee, milk).
- `glass` — `200` g (lassi, buttermilk, shake, juice, nimbu pani).
- `slice` — countable slice (bread slice, toast, cheese slice).
- `tablespoon` — `15` g (chutney, pickle, butter, jam, sauce, peanut butter).

Per-meal limits (`max_per_meal`):
- Chapati / roti / phulka / tandoori roti / missi roti: `4`
- Rice / pulao / biryani / khichdi: `2` katori
- Dal / sambar / rasam / kadhi: `2` katori
- Any curry / sabzi / paneer / rajma / chole: `1.5` katori
- Eggs (boiled egg, omelette): `3`
- Sweets and fried snacks (gulab jamun, rasgulla, jalebi, laddu, samosa, kachori, pakora, etc.): `2`
- Curd / raita / salad: `2` katori
- Drinks: `2` cup/glass
- Condiments: `2` tablespoon

Per-meal share caps of daily calorie goal:
```js
export const MEAL_MAX_SHARE = {
  breakfast: 0.30,
  lunch: 0.40,
  snacks: 0.20,
  dinner: 0.40
};
```

### `data/dishesTable.js`
Plain ES module (no `node:fs`, no Vite `?raw`) so both `vite build` and `node --test` import it natively. Must match `data/dishes.csv` row-for-row (verified by automated test):
- `export const DISH_ROWS = [ ... ]` — array of `{ dish, otherNames, per100g: { kcal, protein, carbs, fat }, allergens, unit, gramsPerUnit, maxPerMeal }`
- `export const MEAL_MAX_SHARE = { breakfast: 0.30, lunch: 0.40, snacks: 0.20, dinner: 0.40 }`
- `export const KATORI_GRAMS = 150`
- `export const CUP_GRAMS = 150`
- `export const GLASS_GRAMS = 200`
- `export const TBSP_GRAMS = 15`
- `export function cleanDishName(name)`
- `export function findDishSpec(name)` -> returns cloned `{ dish, otherNames, per100g, allergens, unit, gramsPerUnit, maxPerMeal } | null`

### Route rules
- Countable food: always `grams = count * gramsPerUnit`.
- Text/voice `"1 katori"`: `150` g.
- Photo (`/api/analyze`): for curry, dal, curd, and rice, preserve the `grams` Gemini saw.
- Remove duplicate portion rules in `server/src/dishes.js` and `client/src/lib/nextBestBite.js`; read from `data/dishesTable.js` / `data/dishes.csv`.

### `client/src/lib/portions.js` exports
Keep all existing exports (`KATORI_GRAMS = 150`, `KATORI_STEP_GRAMS = 75`, `GLASS_GRAMS = 200`, `GLASS_STEP_GRAMS = 100`, `TBSP_GRAMS = 15`, `TBSP_STEP_GRAMS = 7.5`, `DEFAULT_STEP_GRAMS = 25`, `round1`, `classifyPortionType`, `getPortionStepGrams`, `formatFractionNumber`, `formatGrams`, `formatPortionAmount`, `getNextSteppedGrams`) AND add:
- `CUP_GRAMS = 150`
- `CUP_STEP_GRAMS = 75`
- `MEAL_MAX_SHARE`
- `lookupDishPortion(name)` -> `{ dish, unit, gramsPerUnit, maxPerMeal, per100g, allergens } | null`
- `getMaxPerMeal(itemOrName)` -> numeric limit
- `computeNutritionFromGrams(per100g, grams)` -> `{ kcal, protein, carbs, fat }`
- `computeDishNutrition(name, quantity, unit, fallbackPer100g)` -> `{ grams, unit, quantity, per100g, kcal, protein, carbs, fat, maxPerMeal, nutritionSource }`
- `formatStoryPortion(item)` -> storyboard display: `"3"`, `"1 katori"`, `"1½ katori"`, `"½ katori"`, `"1 cup"`, `"1 glass"`, `"take 2"`

### `client/src/lib/planAdjust.js` exports
Keep all existing exports (`DEVIATION_THRESHOLD_KCAL`, `MEAL_MIN_KCAL`, `MEAL_END_LOGICAL_HOUR`, `hasMealWindowPassed`, `formatCanteenAddonDetail`, `formatPlannedPortion`, `getStillToComeMeals`, `detectMealDeviation`, `adjustRemainingPlan`).
Fixes required:
- `getMaxQuantity(item)` enforces `max_per_meal` from `data/dishesTable.js` (never 3 servings of egg curry!).
- Each remaining meal is capped at `Math.round(targetKcal * MEAL_MAX_SHARE[mealType])` (dinner <= 1,288 kcal for 3,220 goal).
- Day total is strictly `eatenKcal + stillToComePlannedKcal` (never includes missed or already-eaten planned meals).
- `adjustRemainingPlan(...)` returns additional fields (while preserving existing ones):
  - `shortfallKcal` (number >= 0 when under goal)
  - `reachedGoal` (boolean)
  - `kindMessage` (plain, warm string, e.g. `"Lunch was light, so dinner grew a little. You'll end about 730 kcal under, and that's fine for one day."`)
  - `changesSummary` (plain string, e.g. `"Dinner: one more chapati, half a katori more paneer"`)
  - `itemDiffs` (`{ [mealType]: Array<{ dish, oldQuantity, newQuantity, unit }> }`)
  - `mealCaps` (`{ [mealType]: number }`)

---

## 2. Shared UI & Design (`design`)

Owns: `client/src/styles/*`, `client/src/ui/*`, `client/test/ui.test.js`.

### Visual tokens (`client/src/styles/tokens.css`)
- Self-hosted fonts ONLY (zero external font URLs):
  - `@fontsource-variable/schibsted-grotesk`
  - `@fontsource/mukta/400.css`, `500.css`, `600.css`, `700.css` (Devanagari fallback)
- Exact palette:
  - `--ink: #17201C`
  - `--muted: #5A655F`
  - `--line: #DCE1DE`
  - `--soft: #F0F3F1`
  - `--page: #FFFFFF`
  - `--danger: #A92A1E`
  - `--marker: #FFE04D`
- Rules:
  - Marker yellow `#FFE04D` means "take this dish" (only other uses: week bars, report card, photo reading/result labels, 3D tray suggestion ring).
  - Marker CSS: flat highlight behind dish name, `padding: 1px 9px 3px; margin-left: -9px; border-radius: 3px 10px 4px 9px; box-decoration-break: clone; -webkit-box-decoration-break: clone;`
  - Buttons: `min-height: 54px`, `border-radius: 14px`, `font-size: 17px`, `font-weight: 700`. One dark (`#17201C`) button per screen; secondary `#F0F3F1`.
  - No cards, shadows, gradients, icon squares, pills, flames, or sparkles.
  - Responsive fit at `390x844`, `360x740`, `320x640`: on short viewports the tray shrinks first; 4 dishes + main button + command bar remain visible without scrolling at `360x740`; extra dishes scroll inside the middle region above the bar.

### `client/src/ui/index.js` exports
- `ScreenFrame` (`{ children, className, style, gap, padding, scrollBody }`)
- `TopBar` (`{ left, right, onBack, backLabel, title, className }`)
- `DishRow` (`{ name, portion, marked, note, muted, onClick, right, className }`)
- `Marker` (`{ children, className, as = "span" }`)
- `Button` (`{ variant = "primary" | "secondary" | "danger" | "text", children, onClick, disabled, type, className, ariaLabel, style }`)
- `ButtonRow` (`{ children, className }`)
- `Sentence` (`{ children, size = "md" | "lg", muted, className }`)
- `CommandBar` (`{ value, placeholder, onChange, onSubmit, onOpenAsk, onMic, onCamera, mode = "idle" | "input", busy, busyLabel, disabled, disclaimer, className }`)
- `Disclaimer` (`{ text, className }`) — always defaults to `"Estimates only. General meal planning, not medical advice."`
- Icons: `MenuIcon`, `BackIcon`, `CloseIcon`, `CheckIcon`, `MicIcon`, `CameraIcon`, `SendIcon`, `ChevronRightIcon`, `PlusIcon`, `MinusIcon`

---

## 3. 3D Tray (`tray`)

Owns: `client/src/tray/*`, `client/public/tray/*`, `client/test/trayVisuals.test.js`.

### `client/src/tray/index.js` exports
- `TrayView`
  - Props: `{ items, suggestedDish, animationTrigger, height, width, onTapTray, interactive = true, className, style }`
  - `items`: `Array<{ dish?: string, item?: string, name?: string, count?: number, quantity?: number, unit?: string, grams?: number, suggested?: boolean }>`
  - `animationTrigger`: `"load" | "swap" | "ate" | "log" | null`
  - Loads `./trayController.js` dynamically after first paint (so `three` is a separate gzipped chunk `<= 200 KB`).
  - Fallback image: `/tray/empty.webp` at identical dimensions (no layout jump) until ready, and always on data saver (`navigator.connection?.saveData`), no WebGL, lost context, or `< 20 fps` for 2 s.
  - Reduced motion (`prefers-reduced-motion: reduce`): food is placed directly without animation.
  - Touch: vertical swipe scrolls page (`touch-action: pan-y` on home tray), horizontal drag turns tray & springs back.
  - Dev-only stats: when `import.meta.env.DEV`, expose `window.__trayStats` = `{ triangles, drawCalls, avgFrameMs }`.
  - Screen readers: `aria-label={buildTrayAriaLabel(items)}`.
- `TrayScreen`
  - Props: `{ mealLabel, items, suggestedDish, onBack, onSelectSet }` (`touch-action: none` for full-screen drag).
- `mapDishToVisual(dishName)` -> `{ kind, color, accentColor?, isDrink, isBread, isSmallCondiment }` — tested against EVERY dish in `data/dishes.csv`; unknown dish returns plain curry in neutral brown.
- `buildTrayLayout(items, suggestedDish)` -> deterministic well/big-area/glass slot layout (big curry first, curd in large round well, bread up to 5 real count, drinks in steel glass beside tray, extra items omitted gracefully from 3D while complete list shows below).
- `buildTrayAriaLabel(items)` -> e.g. `"Tray with 3 chapati, paneer curry, dal and curd"`.

---

## 4. Home (`home`)

Owns: `client/src/home/*`, `client/test/homeLogic.test.js`.

Screens (open BOTH `docs/storyboard/screens/<Name>.png` and `docs/storyboard/html/<Name>.html` for every screen):
`Main`, `Swap`, `Add`, `Adjust`, `Allergy`, `OldMenu`, `Offline`, `Done`, `Water`, `Tomorrow`.

### `client/src/home/index.js` exports
- `HomeView`
  - Props:
    - `selectedDayKey`, `todayKey`, `tomorrowKey`
    - `activeMealType`, `onChangeMealType(mealType)`, `onSelectDayKey(dayKey)`
    - `onOpenWeek()`, `onOpenMore()`, `onOpenTray()`, `onOpenAsk()`, `onStartListening()`, `onOpenCamera()`
    - `onOpenFixDish(dish, mealRecordOrPlan, itemIndex)`
    - `onAtePlannedMeal(mealType, plannedItems)`
    - `onUndoMeal(mealId)`
    - `onAcceptNextBite(bite)`, `onDismissNextBite()`
    - `onAcceptAdjust(adjustResult)`, `onUndoAdjust()`
    - `onUpdatePlanMeal(dayKey, mealType, newItems)`
    - `onOpenMenuUpload()`, `onGeneratePlan()`
    - `dayMeals` (array of logged meals for `selectedDayKey`)
    - `activePlan` (plan object for `selectedDayKey`)
    - `menuDay` (menu day object for `selectedDayKey`)
    - `menuUploadedAt` (timestamp or null)
    - `hasMenu`, `hasTargets`, `targets`, `dayTotals`
    - `allergies`, `dislikes`, `diet`
    - `isOffline`, `isGeneratingPlan`, `planError`
    - `activeAddBite` (nullable next-best-bite offer after logging)
    - `activeAdjust` (nullable plan adjust result after a small meal)
    - `waterToast` (nullable `{ addedMl, totalMl, text }`), `onUndoWater()`, `onDismissWaterToast()`
    - `isCommandBusy`, `commandBusyLabel`, `commandError`, `onDismissCommandError()`
- `buildMealSentence({ mealType, isLogged, mealItems, dayTotals, targets, activeAdjust, isTomorrow, hasMenu })` -> plain tested string (no guilt, nothing about bodies, never Gemini).
- `rebalanceMealWithAddedDish({ currentItems, addedDish, mealType, dailyTargetKcal, diet, allergies, dislikes })` -> `{ items, sentence, changedSummary, oldQuantities }` obeying `max_per_meal` and `MEAL_MAX_SHARE`.
- `pickInitialMealType(dayMeals, now)` -> next unlogged meal type for today (or `"breakfast"` if all logged or tomorrow).

---

## 5. Photo (`photo`)

Owns: `client/src/photo/*`, `server/src/analyze.js`, `client/src/lib/analyzeClient.js`, `client/test/photoLabels.test.js`.

Screens (open BOTH `.png` and `.html`): `Camera`, `Reading`, `Result`, `Fix`.

### `server/src/analyze.js` update
When emitting the `estimating` stage event, include `foundItems: findItems`:
```js
onStage?.({
  type: 'stage',
  stage: 'estimating',
  message: 'Estimating amounts',
  foundItems: findItems,
});
```
Keep photo in memory only (never write to disk or log).

### `client/src/photo/index.js` exports
- `PhotoFlow`
  - Props:
    - `mode`: `"camera" | "reading" | "result" | "fix"`
    - `mealType`
    - `photoUrl` (in-memory ObjectURL only; caller revokes on leave)
    - `foundItems` (progressive items from FIND stage)
    - `loggedMeal` (meal record `{ id, mealType, dayKey, items, totals? }`)
    - `dayTotals`, `targets`
    - `onSelectFile(file)`
    - `onCancel()`
    - `onBack()`
    - `onUndo()`
    - `onUpdateMeal(mealId, updatedItems)`
    - `onRemoveItem(mealId, itemIndex)`
    - `onSaveFavourite(meal)`
    - `canSaveFavourite`
    - `onDone()`
    - `onOpenAskForFix(prefillText)`
    - `errorMessage`, `onRetry()`
    - `initialSelectedIndex` (optional, when opened directly from tapping a dish on Home)
- `CameraScreen`, `ReadingScreen`, `ResultScreen`, `FixScreen`
- `filterValidLabelBoxes(items)` -> keeps only items with finite `labelPos.x` and `labelPos.y` strictly inside `[5, 95]`. Drops missing or invalid boxes.

---

## 6. Agent Server (`agent-server`)

Owns: `server/src/commandTools.js`, `server/src/commandValidate.js`, `server/src/commandRoute.js`, `server/src/app.js` (ONLY `/api/command` wiring), `server/test/commandAgent.test.js`, `server/test/commandAndLabels.test.js`.

### Endpoint: `POST /api/command`
Accepts:
- `application/json`: `{ text, hints?, context? }`
- `multipart/form-data`: `audio` (16 kHz mono PCM WAV), optional `hints` (JSON string), optional `context` (JSON string).

Strict context allowlist (strip everything else silently before passing to Gemini):
- `menuDishes`: `string[]` (max 80 names)
- `favourites`: `string[]` (max 30 names)
- `todayMeals`: `Array<{ mealType, kcal, protein }>` (max 10 entries)
- `targets`: `{ kcal, protein }` (finite numbers only)
- `day`: `"YYYY-MM-DD"` or day label (max 32 chars)
- `time`: `"HH:MM"` or short time string (max 16 chars)
- **Never** forward: weight, height, age, sex, allergies, notes, email, passwords, tokens, keys.

All untrusted text/speech/context MUST be fenced as untrusted data in the prompt. Use `gemini-3.1-flash-lite` (from `config.textLogModel`) with `ThinkingLevel.MINIMAL` and `@google/genai` function calling (`tools: [{ functionDeclarations }]`). Verify exact option types in `node_modules/@google/genai/dist/genai.d.ts`.

### Response shape
Returns up to **3 proposed actions** in order (server never mutates state):
```json
{
  "transcript": "string",
  "actions": [
    {
      "id": "act-1",
      "type": "log_meal",
      "tier": "do" | "confirm" | "delete" | "answer" | "open_sensitive_page",
      "args": { ... },
      "nutrition": { "items": [...], "totals": {...} }
    }
  ],
  "clarify": { "question": "...", "options": ["...", "..."] } | null,
  "cantDo": { "message": "...", "nearest": { "label": "...", "actionType": "..." } } | null,
  "intent": "log_meal" | "swap_plan" | "delete_meal" | "agent",
  "items": [...],
  "totals": { "kcal": 0, "protein": 0, "carbs": 0, "fat": 0 },
  "day": "today" | "tomorrow" | null,
  "mealType": "breakfast" | "lunch" | "snacks" | "dinner" | null,
  "fromDish": "string | null",
  "toDish": "string | null"
}
```
Legacy fields (`intent`, `items`, `totals`, `day`, `mealType`, `fromDish`, `toDish`) remain populated whenever the primary action matches `log_meal`, `swap_plan`, or `delete_meal` for full backward compatibility.

### All supported tool declarations
- **`do` (runs with Undo):** `log_meal`, `log_planned_meal`, `log_favourite`, `repeat_meal`, `edit_logged_item`, `move_meal`, `add_water`, `log_workout`, `save_favourite`, `add_note`, `open_page`
- **`confirm` (shows change, user taps):** `swap_dish`, `add_dish_to_plan`, `remove_dish_from_plan`, `plan_day`, `set_goal`, `set_diet`, `set_activity`, `add_dislike`, `remove_dislike`, `edit_menu_dish`, `rename_favourite`
- **`delete` (always asks, naming what goes):** `delete_meal`, `delete_workout`, `delete_favourite`, `delete_note`, `clear_day`
- **`answer` (numbers computed in code, never Gemini):** `suggest_meal`, `what_is_left`, `explain_number`, `canteen_options`, `week_summary`
- **`open_sensitive_page` (opens page and stops):** `open_sensitive_page` with `page` in `["delete_all_data", "clear_menu", "account", "hevy_key"]`
- **Meta:** `ask_clarification`, `cant_do`

---

## 7. Agent Client (`agent-client`)

Owns: `client/src/agent/*`, `client/src/lib/commandClient.js`, `client/src/lib/commandRouter.js`, `client/test/agentClient.test.js`, `client/test/commandRouter.test.js`.

Screens (open BOTH `.png` and `.html`): `Ask`, `Listening`, `Logged`, `Advice`, `Change`, `Delete`, `Which`, `Private`, `CantDo`.

### `client/src/agent/index.js` exports
- `AgentFlow`
  - Props:
    - `mode`: `"ask" | "listening" | "logged" | "advice" | "change" | "delete" | "which" | "private" | "cantdo"`
    - `initialText`, `transcript`, `suggestions`
    - `resultData` (multi-action execution state: `{ doneActions, pendingAction, answerData, clarify, cantDo, privateChange, error }`)
    - `isBusy`, `isOffline`
    - `onClose()`, `onSubmitText(text)`, `onSubmitAudio(audioBlob)`
    - `onConfirmAction(action)`, `onDeclineAction(action)`, `onUndoAction(undoToken)`
    - `onPickClarifyOption(option)`
    - `onOpenPage(page)`, `onOpenTray()`, `onOpenCamera()`
    - `onFixDish(dish, meal, index)`
    - `onRetry()`
- `interceptPrivateCommand(text)` -> detects allergies (English + Hinglish, e.g. `"allergic to peanuts"`, `"mujhe doodh se allergy hai"`, remove allergy) and body details (`weight`, `height`, `age`). Returns `{ matched: boolean, actions: Array<{ type: "add_allergy" | "remove_allergy" | "set_weight" | "set_height" | "set_age", value, label }>, summary }`. Runs BEFORE sending anything to the server AND again on returned voice transcripts.
- `validateProposedAction(action, stateContext)` -> strict allowlist & argument validator rejecting unknown tools, out-of-range numbers, invalid enums.
- `buildCommandContext(appState, targets, now)` -> allowlisted non-PII context ONLY (`menuDishes`, `favourites`, `todayMeals`, `targets`, `day`, `time`). Never sends weight/height/age/sex/allergies/notes/email/keys.
- `buildTimeAwareSuggestions(menuDay, now)` -> 3 to 5 real examples matching time of day and this week's menu.
- `executeAgentActions(actions, handlers)` -> executes safe `do` actions immediately (with Undo) and queues the first `confirm`/`delete` action to display on the same screen waiting for a tap. Uses idempotency lock so double-tap or slow reply never runs an action twice.

### Mandatory copy
- On `Listening`: `"Your voice goes to Gemini to be read, and isn't kept"`
- On `Private`: confirms private details stay on the phone and were not sent to Gemini.
- Numbers in `Advice` (`suggest_meal`, `what_is_left`, `explain_number`, `canteen_options`, `week_summary`) come strictly from plain app code, never Gemini.

---

## Round 2 Module Contracts

Coordinator-owned additions for Round 2 storyboard build (`docs/briefs/ui-2-rest.md`).

### Canonical Page IDs
Used by `App.jsx` navigation stack and Agent `open_page` tool:
```
"home" | "tray" | "week" | "day" | "report" | "numbers" | "more" |
"menu" | "menu-upload" | "you" | "allergies" | "favourites" | "canteen" |
"weight" | "sources" | "account" | "wipe" | "gym" | "machine" | "hevy" |
"workouts" | "camera" | "ask"
```
`"weight"` navigates to `"numbers"` focused on the weight section (or inline weight entry).

### Shared Formatting Helpers (`client/src/lib/dishFormat.js`)
- `formatDishName(name)` — sentence-cases English dish names (`"Paneer Curry"` -> `"Paneer curry"`), leaves Devanagari/Hindi (`[\u0900-\u097F]`) names untouched.
- `formatNumberUnit(value, unit)` — joins number and unit with non-breaking space `\u00A0` (`"82\u00A0g"`, `"2,680\u00A0kcal"`).
- `formatAllergenModifier(allergenIdOrName)` — singular modifier (`"peanuts"` -> `"Peanut"`, `"tree_nuts"` -> `"Tree nut"`).
- `formatAllergenDishesLabel(allergenIdOrName)` — e.g. `"Peanut dishes"`, `"Tree nut dishes"`.

### Command Context Addition (`activeMealType`)
`POST /api/command` allowlisted `context` adds:
- `activeMealType`: `"breakfast" | "lunch" | "snacks" | "dinner"` (the meal currently shown on Home, used when the user does not name a meal). Still strictly zero PII.

### New Round 2 Module Exports

- **`client/src/tray/index.js`** (adds):
  - `BreadStackView({ count, breadName, width, height, className, style })` — live 3D stack of up to 20 breads matching `t-tower.webp` (with static/2D fallback when WebGL unavailable, data saver, or reduced motion).
  - `renderBreadStackDataUrl({ count, breadName, width, height })` — returns `Promise<string | null>` data URL for `ReportScreen` shareable canvas PNG.
- **`client/src/home/index.js`** (adds):
  - `enforcePlanLimits(plan, dailyTargetKcal)` -> `{ plan, changed, needsRegenerate }`.
- **`client/src/onboarding/index.js`**:
  - `FirstTimeFlow`, `MenuUploadFlow`, `WelcomeScreen`, `Under18Screen`, `MenuAskScreen`, `MenuReadScreen`, `YouOnboardingScreen`, `SentenceProfileForm`.
- **`client/src/week/index.js`**:
  - `WeekScreen`, `DayScreen`, `ReportScreen`, `NumbersScreen`.
- **`client/src/pages/index.js`**:
  - `MoreScreen`, `MessMenuScreen`, `YouTargetsScreen`, `AllergiesDislikesScreen`, `FavouritesScreen`, `CanteenScreen`, `SourcesScreen`, `AccountScreen`, `WipeScreen`.

---

## Shipped Behavioral Guarantees, Models & Privacy Boundary

### Behavioral Guarantees
- **Unquantified food (`POST /api/command`, `commandRouter.js`):** food without an explicit amount defaults to `1` normal serving in its table unit (e.g. `"2 roti and dal"` -> 2 chapati + 1 katori dal).
- **Spoonable dishes in photo (`POST /api/analyze`, `server/src/validate.js`, `client/src/photo/*`):** curry, dal, sabzi, curd, raita, sambar, kadhi, rasam, rajma, chole, gravy, non-fried/paratha/tikka paneer dishes, and rice/pulao/biryani/khichdi always use unit `"katori"` (never `"pieces"`), including inside `"Likely ..."` text, while preserving Gemini's estimated grams.
- **Active meal slot:** photo logging, `"I ate this"`, and unnamed commands default to `context.activeMealType` currently shown on Home rather than wall-clock time.
- **Hardcoded `cant_do`:** rendered from hardcoded plain-English templates (`client/src/agent/cantDoTemplates.js` and `server/src/commandTools.js`), never Gemini free text and never `"sorry"`.
- **Single-shutter camera fallback:** when live `getUserMedia` preview is unavailable, `CameraScreen` renders only one round shutter button wired to `<input type="file" accept="image/*" capture="environment" />`.
- **Plan clamping on load:** saved plans for today and later pass through `enforcePlanLimits(plan, dailyTargetKcal)`.
- **Data storage:** `localStorage` key `plate_copilot_state`, `STORAGE_VERSION = 4` (v1, v2, v3, and older v4 states migrate cleanly and drop removed gym/notes/weightLog fields without deleting food/water data).

### Current Model Defaults (`server/src/config.js`)
- `GEMINI_FIND_MODEL`, `GEMINI_PORTION_MODEL`, `GEMINI_MENU_MODEL`, `GEMINI_PLAN_MODEL`, `GEMINI_TEXT_MODEL`: `gemini-3.1-flash-lite` (`ThinkingLevel.MINIMAL`)
- `GEMINI_COMMAND_STRONG_MODEL`: `gemini-4-hydrogen` (`ThinkingLevel.LOW`, single escalation on empty/invalid-twice/`cant_do`-mismatch/complex multi-step requests)

### Privacy Table (What Goes to Gemini vs. Signed-Out Phone vs. Signed-In Backup)

| Data | Leaves Phone? | Sent to Gemini? | Stored on Server / Logged? |
|---|---|---|---|
| Weight, height, age, sex, BMI | Signed out: **Never**. Signed in: opt-in backup copy to `/api/account/state` | **Never** | Account store only when signed in; never logged |
| Allergies and dislikes (`preferences`) | Signed out: **Never**. Signed in: opt-in backup copy to `/api/account/state` | **Never** | Account store only when signed in; never logged |
| Logged meals, favourites, water, plans, skipped meals, menus | Only on opt-in Account backup (`/api/account/state`) | **Never** | Account store only when signed in; never logged |
| Email & password | Only to `/api/auth/*` | **Never** | Password hashed (`scrypt`); session cookie |
| Tray photo (`/api/analyze`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Menu / canteen files (`/api/menu`, `/api/canteen`) | Yes (in memory) | Yes (in memory) | Never written to disk or logged |
| Menu link (`/api/menu-link`) | Yes (in memory) | Extracted text/file only | Menu link: opened by the server once, never stored or logged |
| Day plan targets & filtered dish lists (`/api/plan`) | Yes (in memory) | Yes (in memory) | Client-filtered first; never stored or logged |
| Text / 16 kHz mono WAV (`/api/command`, `/api/describe`, `/api/log-text`) | Yes (in memory) | Yes (in memory) | Max 500 chars or 30 s / 2 MB WAV; never stored or logged |
| Command `context` & `history` (`/api/command`) | Yes (in memory) | Yes (in memory) | Allowlist only: `menuDishes`, `favourites`, `todayMeals` (mealType/kcal/protein), `targets` (kcal/protein), `day`, `time`, `activeMealType`, `currentPage`, `selectedDayKey`, `hasDraft`, `draftMealType` |
| Dish lookup (`/api/foods`, `/api/foods/resolve`) | Server only | **Never** | Deterministic `data/dishes.csv` lookup (172 dishes) |

---

## Round 5 Contract Additions & Removals (`docs/briefs/ui-5-anything.md`)

### Removed Routes, Config, Fields & Pages (Section E, items 26–30)
- **Removed server routes:** `/api/gym/scan`, `/api/workout/plan`, `/api/workout/coach-cue`, `/api/workout/form-review`, `/api/workout/recommend`, `/api/machine/identify`, `/api/machine/demo-video`, `/api/hevy/sync`.
- **Removed env vars:** `GEMINI_WORKOUT_MODEL`, `GEMINI_TTS_MODEL`, `GEMINI_VIDEO_MODEL`, `GEMINI_FALLBACK_VIDEO_MODEL`, `GEMINI_VIDEO_LOCATION`.
- **Removed client pages / canonical IDs:** `gym`, `machine`, `hevy`, `workouts`, `numbers`, `weight` (17 canonical pages remain: `home`, `tray`, `week`, `day`, `report`, `more`, `menu`, `menu-upload`, `you`, `allergies`, `favourites`, `canteen`, `sources`, `account`, `wipe`, `camera`, `ask`; alias `tomorrow` resolves cleanly to `home` on tomorrow's `dayKey`, `progress` opens `week` at `today`/`week`).
- **Removed tools:** `log_workout`, `delete_workout`, `add_note`, `delete_note`, `hevy_key`.
- **Removed state fields (dropped silently on load/save, never failing old v1–v4 data):** `workoutLogs`, `workoutRoutines`, `gymEquipment`, `notesByDate`, `weightLog`. (`profile.weightKg` stays in `YouTargetsScreen` for target math & BMI < 18.5 guardrail.)
- **New persisted state field:** `skippedMealsByDate: { [dayKey]: { [mealType]: { reason: "skipped" | "mess_closed", timestamp: number } } }`.

### Single Action Registry (`data/actionRegistry.js`)
Plain ES module (zero Node builtins), imported by both server and client:
- **59 `APP_ACTIONS`** (54 bar-exposed + 5 `localOnly` private actions: `set_weight_local`, `add_allergy_local`, `remove_allergy_local`, `set_height_local`, `set_age_local`).
- **5 `EXCLUDED_FROM_BAR_ACTIONS`:** `delete_all_data`, `clear_menu`, `sign_in_or_out`, `change_allergies_server`, `change_body_details_server` (redirect to page instead).
- **9 phone-local `READ_TOOLS`:** `get_day_meals`, `get_week_totals`, `get_day_plan`, `get_day_menu`, `get_favourites`, `get_water`, `get_canteen_items`, `get_targets_left`, `get_dish_nutrition` (strictly refuse weight, height, age, sex, name, email, and allergies).

### Multi-Step `POST /api/command` Protocol
- Accepts JSON `{ text, hints?, context?, history?, round?, toolResults?, conversationState? }` (or multipart WAV + optional JSON fields).
- `context` allowlist adds `currentPage`, `selectedDayKey`, `hasDraft`, `draftMealType` (still zero PII).
- `history` carries up to 4 sanitized turns (`{ role: "user" | "assistant", summary }`).
- Primary model: `GEMINI_TEXT_MODEL` (`gemini-3.1-flash-lite`, `ThinkingLevel.MINIMAL`). Escalates ONCE to `GEMINI_COMMAND_STRONG_MODEL` (`gemini-4-hydrogen`, `ThinkingLevel.LOW`) when empty, invalid args twice, `cant_do` mismatch, or `readCalls` + >2 actions / complex multi-step planning, falling back gracefully on error/quota.
- Returns either:
  - `{ status: "need_data", round, readCalls: [{ id, name, args }], transcript, modelUsed, conversationState }` (up to 5 rounds / 20 s total), OR
  - `{ status: "done", transcript, modelUsed, actions: [... (up to 8)], answer?: { kind: "data"|"general_food"|"medical"|"other", heading, text, isEstimate? }, clarify?, cantDo?, ...legacyFields }`.
- Medical refusal returns exact text: `"I can't give medical advice. Please ask a doctor."`.

### Account Backup Deletion (`DELETE /api/account/state`)
- Requires authenticated session cookie (`requireSession`).
- Calls `accountStore.deleteUserState(userId)` and returns `{ ok: true }`.
- Used only when the user explicitly opts into deleting their private backup on `WipeScreen` (unchecked by default).

### Truthful Privacy Table (Signed Out vs. Signed In)
- Signed out: weight, height, age, sex and allergies **stay on this phone and never go to Gemini**.
- Signed in (opt-in Account backup): weight, height, age, sex and allergies **never go to Gemini. A copy is in your private backup.**
- Signing in on a device that already has data NEVER overwrites the backup silently; `SyncConflictPrompt` offers **"Use my backup"**, **"Use this phone"**, or **"Keep both"**.

---

## Round 6 Contract Additions (`docs/briefs/ui-6-any-food.md`)

### Trust Source Labels (`formatNutritionSource`)
- `'from-packet'` -> `'From the packet'` (printed packet nutrition table or GS1-validated barcode)
- `'typical-value'` -> `'Typical value'` (mess dish table or `"Not sure"` fallback)
- `'open-food-facts'` -> `'Open Food Facts'` (`data/products.sqlite.gz` or live OFF search)
- `'gemini-estimate'` -> `'Gemini estimate'` (Gemini single-call fallback; never Google Search)
- `'user-entry'` -> `'Added by you'`

### New Server Endpoints
- `GET /api/products/search?q=<q>&limit=<n>&remote=<0|1>` -> `{ items: ProductResult[], source: 'local'|'open-food-facts'|'none', elapsedMs }`. Live typing passes `remote=0` (local SQLite only, `< 50 ms`). `remote=1` hits `https://search.openfoodfacts.org/search` (generic `User-Agent`, 3 s timeout, 8 calls/min global cap, 24 h cache, food words only).
- `GET /api/products/barcode/:code` -> `{ found, product, nutritionSource }` (400 when GS1 Mod-10 check digit fails).
- `POST /api/products/resolve` `{ query, quantity?, unit?, includeShape?, allowGemini?, savedProducts? }` -> `{ product, item, nutritionSource, candidates, needsBrandChoice, shapeRecipe }`. Computes all kcal/macros strictly in plain code.
- `POST /api/products/packet-photo` (multipart `photo` + optional `barcode`) -> `{ product, nutritionTable, missingMacros?, barcode, needsConfirm, plausibilityWarning, nutritionSource, candidates }`. Photos stay in memory only and are never logged. Omitted packet macros stay `null` (never coerced to `0`), are listed in `missingMacros`, and pass partial plausibility checks when present macros do not exceed `kcal * 1.25`. Implausible printed values return `needsConfirm: true`.
- `POST /api/food-shape` `{ name, category? }` -> `{ recipe: ShapeRecipe, cached: boolean }`. Uses `data/foodShapeRecipes.js` (29 handmade recipes, 0 Gemini calls) or 24 h cache or 1 `gemini-3.1-flash-lite` call (no Google Search tool) with fallback never brown curry.

### Read Tool Addition (`data/actionRegistry.js`)
- `get_saved_products` (10th phone-local read tool): returns non-PII remembered product names, brands, and units saved on the phone so the bar agent can prefer the user's usual brands.

### `ShapeRecipe` Schema (`data/foodShapeRecipes.js`)
- Exact 25 `BASE_SHAPES`, 5 `SURFACES` (`smooth`, `crumbly`, `glossy`, `fried`, `frosted`), 7 `TOPPING_KINDS` (`holes`, `seeds`, `chocolate_chips`, `cream_layer`, `drizzle`, `herbs`, `sugar`).
- `{ baseShape, sizeCm: { width, height, depth }, colors: string[], surface, toppings, placement, source }`. Sizes clamped to `[0.5, 24]` cm; 1–3 `#RRGGBB` colors; 0–3 toppings; `placement` derived in code; all text/code/URLs/brand names/logos stripped.

### Client Storage Additions (`client/src/lib/storage.js`)
- `rememberedProducts` (max 80, preserving `null` macros and `missingMacros`), `recentOutsideFoods` (max 20), and `weekMacro` (`"kcal" | "protein" | "carbs" | "fat"`, default `"protein"`) persisted on phone under `plate_copilot_state` v4 (backward-compatible with v1–v4 migrations).
- Validated `shapeRecipe` objects are preserved inside `meals[].items[]` and `mealDraft.items[]` so each new food costs at most one shape call once.

## Four-Macro Shared Contract (Calories, Protein, Carbs, Fat)

### `client/src/lib/nutrition.js`
- `resolveItemMacros(item)` -> `{ kcal, protein, carbs, fat, missingKcal, missingProtein, missingCarbs, missingFat, backfilled }`. Items with `nutritionSource === "from-packet"` never backfill from the dish table; other items missing any macro backfill from `item.per100g` (when `grams > 0`) or `findDishSpec`.
- `calculateMealTotals(items)` -> `{ kcal, protein, carbs, fat, uncountedCount, missingCarbsCount, missingFatCount, missingCarbsAndFatCount, missingMacrosNotice }`, summing raw resolved values and rounding once at the end.
- `computeMacroSummary({ items, meals, totals, targets } = {})` -> `{ eaten, target, left, over, anyMacroOver, anyOver, hasTargets, uncountedCount, missingCarbsCount, missingFatCount, missingCarbsAndFatCount, missingMacrosNotice }` (single source of truth for eaten, left, over, and target across all four values).
- `formatMissingMacrosNotice(...)`, `formatPacketMissingMacroNote(item)`, `formatMacroLine(macros, { compact, nbsp })`, and `formatAllFourMacrosLine(macros, { nbsp })`.

### Fat-Aware Planning & Suggestions
- `calculateDayPlan` (`server/src/calculate.js`) and `adjustRemainingPlan` (`client/src/lib/planAdjust.js`) consider all four targets (`kcal`, `protein`, `carbs`, `fat`), keeping fat `<= targets.fat * 1.15` when the menu allows it while respecting meal minimums, `MEAL_MAX_SHARE`, `max_per_meal`, and 40 g spread caps.
- `computeNextBestBite` (`client/src/lib/nextBestBite.js`) requires `protein >= 5` g, `kcal <= remainingKcal`, and `dayTotals.fat + nutrition.fat <= targets.fat` when `targets.fat > 0`.
- `inferUnitAndGrams` (`server/src/productsDb.js`) checks chips/Kurkure/crisps/namkeen before chocolate/bars so snacks like `"Kurkure Masala Munch"` always return `unit: "packet"`, never `"bar"`.

## Menu Link Endpoint

- `POST /api/menu-link` `{ url }` -> `{ days, message }`. Fetches public HTTP(S) HTML, plain text, PDF, or image via `server/src/safeFetch.js` (default ports only, DNS-pinned IP validation, max 3 redirects, 8 s deadline, 3 MB page / 10 MB binary after decompression, 6 links/min per device). Menu link: opened by the server once, never stored or logged.

### Open Food Facts Licence
Contains information from [Open Food Facts](https://world.openfoodfacts.org), made available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and [Database Contents License (DbCL) 1.0](https://opendatacommons.org/licenses/dbcl/1-0/).
