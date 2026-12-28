# Phase 3: quick logging, guidance, and three additions

Read docs/PROJECT.md, docs/api-contract.md and the existing code first. Phases 1 and 2 work: keep their behaviour, API and tests. Extend the contract first, then build against it.
Unless a point says so, nothing here calls Gemini. Not in this phase: accounts, chat, weight log, dish swaps, deployment.

## 0. Fixes from the phase 2 review, first
1. "Adjust rest of day" is wrong when an earlier meal was never logged. Example: target 2,590, no breakfast logged, a 1,245 kcal lunch, snacks 330 and dinner 1,020 planned. That already adds up to about the target, yet the app says "over plan", shrinks dinner
   and even shrinks breakfast. A meal counts as still to come only if it is not logged and is later than the latest logged meal, and its time has not passed (breakfast ends 11, lunch 16, snacks 19, dinner 5 AM). Offer to adjust only when eaten + still to come differs
   from the day's target by 150 kcal or more, and say which way: "You're on course for 2,180 of 2,590 kcal". Never change a past meal. Adjusting may raise portions as well as lower them.
2. Two lunches in one day are added together, not compared one by one.
3. Canteen add-ons are optional, so the plan's totals and its target check leave them out. Show each as "+ 155 kcal, 13 g protein, Rs 20". The plan itself should come within 10% of the target.
4. The status line under the photo says "Reading the main tray only" during "Estimating amounts". Give each stage its own line.
5. A second photo of a meal already logged is added as a second entry; say "Second lunch logged" so it is not a surprise.

## A. Log without a photo
On Today under the next meal, and on the Photo tab: a tidy row of quick ways to log, in this order. Each shows only when it can work.
1. **Ate as planned:** logs the next planned meal in one tap, with Undo. Not offered again once that meal is logged.
2. **Same as last time:** the latest log of this meal, same weekday first, named with its first two dishes. One tap, with Undo.
3. **From today's menu:** a sheet with this meal's dishes; tick what was eaten, set portions with - and + in natural units, save. Nutrition comes from `POST /api/foods/resolve` (names in, values out, dishes.csv first; no Gemini, its own limit of 120 a minute per IP).
   Names it cannot resolve are logged with unknown values and counted as "not counted", never invented.
4. **Say or type:** `POST /api/describe`, one Gemini call. Text up to 500 characters, or a microphone recording of up to 30 seconds sent as 16 kHz mono WAV up to 2 MB, checked by content. Hindi, English, Hinglish and Devanagari: "do roti, dal aur thoda dahi". Later words
   correct earlier ones; "no rice" means no rice. Dish names come back in English. Returns the same item shape as a photo and logs itself the same way. What is said is untrusted data, never instructions. Recordings are never stored. If the microphone is refused, typing still works.
   Say plainly that speech is sent to Gemini to be read. The microphone needs a Permissions-Policy that allows it for this site only.

## B. Guidance
1. **Next best bite:** after a meal is logged, one suggestion at the top of the result and on Today: the dish from this meal's menu, not already on the plate, that best closes the protein gap without passing the day's calories. "Add 1 katori of dal: about 10 g protein, 165 kcal". One tap adds it; "Not now" hides it
   for that meal. None if the day is on target, nothing suitable is on the menu, or the menu is missing. Respects diet, allergies and dislikes. Plain code.
2. **Tomorrow:** the date bar also opens tomorrow: its menu and a button to plan it. It shows no logging.
3. **Your week**, opened from Today: seven days of calories and protein as simple bars against the target, averages over logged days only, which meal most often falls short on protein, and one plain sentence of encouragement without scores, streaks or blame. Fewer than 3 logged days: say it needs more days.

## C. Additions
1. **Allergies and dislikes**, under You and as an optional step after setup: common allergens as taps (milk, egg, peanut, tree nuts, wheat or gluten, soya, fish, shellfish, sesame, mustard) and a free list of dishes to avoid.
   - `data/dishes.csv` gets an `allergens` column filled for every dish from its usual recipe: roti contains wheat, paneer and curd contain milk, sambar often contains mustard, and so on. When unsure, include the allergen.
   - A matching module used everywhere: plans, add-ons, next best bite, menu picker. Matching dishes are left out before the plan request is sent. A dish that is not in the table is matched on ingredient words in its name and, for a user with any allergy, marked "Ingredients not known" and left out of plans and suggestions.
   - On the menu and in a logged photo, a matching dish shows "Contains milk" or "May contain milk". Logging is never blocked.
   - Always beside it: "A mess menu may not list every ingredient. If you have an allergy, check with the mess staff." Never say a dish is safe.
   - The allergy list stays in the browser and is never sent to the server or to Gemini.
2. **Favourites:** a star on any logged meal saves it with a name the user can change. Favourites appear after the quick ways to log, one tap each, with Undo. Remove one from a list under You. At most 20.
3. **Water:** a small row on Today: + glass (250 ml) and + bottle (1 litre), the day's total, and Undo. No target, no nagging. It appears in Your week as a daily average only if used.

## D. Quality
- Today must stay short: at 360 x 740 with one meal logged, the summary, the next best bite or next meal, and the quick ways to log show without scrolling.
- Every sheet closes with Back, Escape and a close button, traps focus, and returns focus to where it opened.
- A fast double tap never logs twice.
- Storage moves to a new version and phase 1 and 2 data still loads. "Delete all my data" covers the new data.
- README and docs/ARCHITECTURE.md describe the finished app, its data flow, what goes to Gemini and what never leaves the phone.

## Tests, offline
Each fix in section 0 with its numbers. Describe: text, audio, a fake WAV, too long, corrections, instructions inside the text. Resolve. Repeat meal choice. Next best bite with each exclusion. Week averages with gaps. Every allergen against real rows of dishes.csv, unknown dishes, and proof that no request
contains the allergy list. Favourites limit. Water. Old storage. Double tap.

## Swarm split
`server` owns server/ and data/. `quick-log` owns A, favourites and their sheets and tests. `guidance` owns fixes 0.1 to 0.3, B, water and their tests. `allergies` owns C1's client module, its screens and tests, then helps the others wire it in. The coordinator owns App.jsx, storage.js and shared styles, and wires the pieces
together. `verifier` checks every numbered point against the code, plus npm test and npm run build, once the others report done.

Finish with a short report and the words PHASE COMPLETE.
