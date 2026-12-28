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
