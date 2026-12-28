# Storyboard build, round 1: numbers, 3D tray, home and the command bar

The owner approved the screens in `docs/storyboard/` and wants exactly that UI. Read `docs/PROJECT.md` first, then `docs/storyboard/README.md`. Every screen has a picture in `docs/storyboard/screens/` and a source in `docs/storyboard/html/` with the exact sizes, weights, colours,
spacing and words. Open both for each screen you build. The numbers and dishes in them are samples: the app always shows real data. Where the storyboard and the current app differ, the storyboard wins.

The current code is the owner's own attempt at this (`PlateHomeView`, `SteelThali`, `ConversationalBar`, `commandRouter`, `/api/command`, `ThisWeekView`, `MessReportCardView`, `AnnotatedMealPhoto`, `AppDrawer`). Reuse what is good, replace what doesn't match. It is saved in git, so nothing is lost. Saved data from the current app
must still load. Keep every API that other features use.

## 1. Numbers (do this first; everything else shows them)
1. One portion table. Add `unit`, `grams_per_unit` and `max_per_meal` to every row of `data/dishes.csv`. Chapati is 40 g (120 kcal). A katori is 150 g. A cup 150 g, a glass 200 g. Today a chapati is 30, 40 or 50 g in different places. Photo, text, voice, menu picker, search, plan, adjust, next best bite and commands all read this one table.
   Remove the duplicate portion rules in `server/src/dishes.js` and `client/src/lib/nextBestBite.js`. Countable food is count x grams_per_unit. "1 katori" said or typed is 150 g. For curry, dal, curd and rice in a photo, keep the grams Gemini saw.
2. Limits per meal: chapati 4, rice 2 katori, dal 2 katori, any curry or sabzi 1.5 katori, eggs 3, sweets and fried snacks 2. No meal above its share of the daily goal: breakfast 30%, lunch 40%, snacks 20%, dinner 40%. The plan and "adjust" both obey these.
3. "Adjust rest of day" (`client/src/lib/planAdjust.js`): `getMaxQuantity` lets any dish reach 3 servings, and the total adds all four planned meals, even missed or eaten ones. Fix both. The day total is what was eaten plus the meals still to come. If the goal can't be reached within the limits, stop and say so kindly. Say what changed ("Dinner: one more
   chapati, half a katori more paneer").
   Test with this real case: goal 3,220 kcal, no breakfast, a 698 kcal lunch, 2:30 PM. The old code planned 3 servings of egg curry and a 2,140 kcal dinner. Now: no dish above its limit, dinner at most 1,288 kcal, total = eaten + still to come.
4. Test: the same dish and amount gives the same calories through every route.

## 2. Look (exact values from the storyboard)
- Text `#17201C`, quiet text `#5A655F`, lines `#DCE1DE`, soft fill `#F0F3F1`, page white, delete red `#A92A1E`. Marker yellow `#FFE04D` means one thing: take this dish. The only other uses are the week bars and the report card.
- Schibsted Grotesk, self-hosted from `@fontsource-variable/schibsted-grotesk`, with `@fontsource/mukta` for Devanagari. No outside font requests.
- The marker is a flat highlight behind the dish name with the uneven corners in the source. Buttons are 54 px tall with 14 px corners. One dark button per screen. No cards, shadows, gradients, icon squares, pills, flames or sparkles.
- Remove the old blue and card styles as the screens that use them are replaced. Shared pieces live in `client/src/ui/`: screen frame, dish row, marker, buttons, sentence, bar, top bar, sheet-free full screens.
- Phones are narrower and shorter than 390 x 844: check 360 x 740 and 320 x 640. On a short screen the tray shrinks first; the dishes, the main button and the bar are always visible without scrolling at 360 x 740 with four dishes. More dishes scroll under the bar.

## 3. The 3D tray
`docs/storyboard/tray/tray-model.js` and `tray-live.js` are a working three.js model of the owner's real mess tray: the approved look. Build the app's version in `client/src/tray/`, matching `t-dinner.webp`, `t-egg.webp`, `t-swap.webp`, `t-eggcurry.webp`, `t-empty.webp` and `t-lunch.webp` side by side.
- Same steel, lighting, camera and food. Add the missing foods: idli, puri, paratha, dosa, samosa and other fried snacks, banana and fruit, gulab jamun and sweets, salad, chutney and pickle (small amounts), pulao and biryani, upma, bread, and a steel glass for tea, milk and lassi standing beside the tray. One tested function picks shape and colour from the dish name;
  check it against every dish in `data/dishes.csv`. An unknown dish is a plain curry in a neutral brown. Never show a food that isn't in the meal.
- Bread shows its real count up to 5. Wells fill in a sensible order: big curry first, curd in the large round well. More food than wells: show what fits; the list below is complete.
- Behaviour: drag turns it and it springs back; food drops in when a meal loads, is logged or changes, one after another in under 700 ms; a swapped dish lifts out and the new one drops in; "I ate this" lifts the food away and leaves a clean tray. A suggested dish has the yellow ring around its well.
- Speed: under 60,000 triangles, draw only while something moves, at most 2x pixel density, shadows drawn once per change, geometry and materials reused, everything disposed on leaving. Load three.js as its own file after the first paint, importing only what is used; at most 200 KB compressed. The page never waits for it.
- Until it is ready, and always on data saver, no WebGL, a lost context or under 20 frames a second for 2 seconds: show `client/public/tray/empty.webp` with the same size, so nothing jumps. Reduced motion: food is simply there. Expose `window.__trayStats` in development only (triangles, draw calls, average frame time) so it can be measured.
- It scrolls normally: a vertical swipe on the tray scrolls the page, a sideways drag turns the tray. Screen readers get "Tray with 3 chapati, paneer curry, dal and curd".

## 4. Home and logging: screens Main, Swap, Add, Adjust, Allergy, OldMenu, Offline, Done, Water, Camera, Reading, Result, Fix, Tomorrow
- Home opens on the next meal not yet logged. The four meal names switch meal; the tick means logged. Swipe sideways also switches, past Dinner to tomorrow, but not when the swipe starts on the tray.
- Marked dishes are what to take, best protein first. "Also on the menu" lists the rest; tapping one adds it and rebalances the meal inside the limits, as in Swap. Tapping a marked dish opens Fix for that dish.
- One plain sentence under the list, from tested code, never Gemini. No guilt, nothing about bodies.
- "I ate this" logs the marked dishes. A logged meal shows what was eaten, unmarked, and can be edited.
- Camera: use the phone's camera through the file input if a live preview isn't available. Reading shows labels as food is really found. Labels sit where the dishes are (the FIND call's boxes, already in the code); drop a label whose box is missing or wrong. The photo stays in memory only.
- After any log: one suggestion from next best bite as in Add, or none.

## 5. The bar: an agent that can use the whole app
Screens Ask, Listening, Logged, Advice, Change, Delete, Which, Private, CantDo. The owner wants many tools, so that almost anything asked for happens in the app.
- `POST /api/command` uses Gemini function calling (`gemini-3.1-flash-lite`, minimal thinking) and returns up to 3 proposed actions in order. It never changes anything. Keep the old response fields working or update every caller. The phone checks each action's name, arguments and limits with strict validators, resolves dishes and days against real data, then runs it with the
  existing handlers.
- What Gemini gets: the words, dish names on this week's menu, names of favourites, today's meal names with calories and protein, targets for calories and protein, the day and time. Never weight, height, age, sex, allergies, notes, email or keys. All of it is fenced as untrusted data. Text that tries to give instructions is just text.
- Handled on the phone before anything is sent: allergies ("allergic to peanuts", "mujhe doodh se allergy hai") and body details (weight, height, age). Spoken words can only be read by Gemini, so when listening say "Your voice goes to Gemini to be read, and isn't kept", and if the words turn out to be about these, handle them on the phone from the transcript.
- Three kinds of action:
  - **Does it, with Undo:** log_meal (with meal and day), log_planned_meal, log_favourite, repeat_meal (yesterday's, last Monday's), edit_logged_item ("make that 3 roti"), move_meal ("that was lunch"), add_water, log_workout, save_favourite, add_note, open_page (any page).
  - **Shows the change, you tap:** swap_dish, add_dish_to_plan, remove_dish_from_plan, plan_day ("light dinner", "more protein tomorrow"), set_goal, set_diet, set_activity, add_dislike, remove_dislike, edit_menu_dish, rename_favourite; and on the phone only: add_allergy, remove_allergy, set_weight, set_height, set_age.
  - **Always asks, naming what goes:** delete_meal, delete_workout, delete_favourite, delete_note, clear_day.
  - **Answers:** suggest_meal ("gym at 6, what should I eat?"), what_is_left, explain_number, canteen_options ("₹60 and I missed dinner"), week_summary. Numbers in answers come from code, never from Gemini.
  - **Opens the page and stops:** delete all data, clear the menu, sign in or passwords, Hevy key.
- Two things at once ("had 2 roti and dal, plan a light dinner"): do them in order on one screen, with the safe one done and the other waiting for a tap.
- Unclear dish, day or amount: one short question with answers to tap. Something it can't do: say so and offer the nearest thing. Gemini slow, down or offline: say so; tapping still works.
- Results use the storyboard's full screens, not chat bubbles. The bar suggests three to five real examples that fit the time of day and this week's menu.
- A double tap or a slow reply never runs an action twice.

## Swarm split
Use as many workers as useful; each file has one owner and nobody edits another's. All share this folder, no Git worktrees.
- `numbers`: data/, server/src/dishes.js, calculate.js, client/src/lib/portions.js, planAdjust.js, nextBestBite.js, their tests. Goes first; posts the new shapes to the board.
- `design`: client/src/styles/, client/src/ui/, fonts.
- `tray`: client/src/tray/, client/public/tray/.
- `home`: client/src/home/ (Main, Swap, Add, Adjust, Allergy, OldMenu, Offline, Done, Water, Tomorrow).
- `photo`: client/src/photo/ (Camera, Reading, Result, Fix) and the server's FIND boxes.
- `agent-server`: `/api/command`, its Gemini tools, validators and tests.
- `agent-client`: client/src/agent/ (router, privacy check, validators, executors, the bar and its screens).
- coordinator: App.jsx, storage.js, docs/api-contract.md, package files. Write the contract first and settle anything shared.
- `verifier-code`: npm test, npm run build, every numbered point against the code.
- `verifier-look`: compares each built screen with its picture and source: words, sizes, weights, spacing, colours. Reports each difference to its owner until none is left.

Finish only when both verifiers sign off. Report in a few lines and end with PHASE COMPLETE.
