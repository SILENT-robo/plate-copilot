# Phase 2: setup, mess menu, day plan, saved meals and nutrition values

Read docs/PROJECT.md, docs/api-contract.md and the existing code first. Phase 1 (photo to a logged, editable meal) works: keep its behaviour, API and tests. Extend the contract file first,
then build against it. Not in this phase: quick logging by voice or text, favourites, water, allergies, week view, accounts, deployment.

## 0. Fixes from the phase 1 review, first
1. Amounts read like a calculator: "0.8 katori", "1.7 katori". Show the nearest half with "about": "about 1 katori", "about 1½ katori", "about 40 g" under half a unit. Grams stay exact in the open row. After the first tap of
   - or +, move to the next clean half or whole piece, then step evenly.
2. Food names start with a capital letter. Thousands use a comma (1,147). Protein, carbs and fat show whole grams in totals. Write "g protein", never "g P".
3. Dates read "Mon 28 Dec", never 2026-12-28.
4. The smiling-face logo does not say food. Draw a simple steel thali with compartments seen from above, and use it for the header, the 18+ screen and the app icon.
5. The look is tidy but generic. Give it a point of view drawn from a hostel mess: the steel thali, haldi yellow, chilli red, coriander green, warm paper. Use the thali as a real element of the Today summary, such as compartments that fill as the
   day's meals are logged, provided the numbers stay easy to read. Same accessibility rules.
6. Reading a photo takes 4 to 8 seconds. Show the chosen photo as a preview while it works.

## A. Navigation and Today
1. Bottom navigation: Today, Photo, Menu, You. Photo stays the most prominent and is one tap from anywhere.
2. Today, top to bottom at 360 x 740: calories left and protein left in large numbers with a slim bar each; the next meal still to eat with its planned items; logged meals; then the full day plan, folded. With one
   meal logged, the summary and the next meal show without scrolling. Without targets the summary shows what was eaten and one line offering setup.
3. A date bar moves between past days and today. Past days show logs only.

## B. Setup, once, editable under You
1. After the 18+ screen, skippable: weight (kg), height (cm), age, sex (female, male, prefer not to say), activity (mostly sitting, walk a lot, regular sport), goal (lose, maintain, gain), diet (vegetarian,
   eggetarian, non-vegetarian). Choices are taps; only the numbers are typed. Sensible limits with plain messages. Age under 18 is refused.
2. One tested client module works out the targets. All of it stays in the browser.
   - Reference weight: actual weight, raised to at least the weight for BMI 18.5 and lowered to at most the weight for BMI 25 at that height.
   - Resting energy: Mifflin-St Jeor with the reference weight; for "prefer not to say" use the midpoint of the two formulas. Times 1.4, 1.6 or 1.75 by activity gives maintenance.
   - Lose is 15% less, gain is 10% more. Never below 1500 kcal or resting energy. If "lose" would not be below maintenance, say so and use maintain.
   - Protein 1.2 g per kg reference weight (1.6 for gain), fat 27% of calories, carbs the rest. Round kcal to 10 and grams to 1. Call them "rough daily targets".
   - BMI under 18.5: "lose" cannot be chosen, with a kind explanation. Re-check whenever weight or height changes.

## C. Menu
1. One tap to photograph or choose the weekly mess menu: JPEG, PNG, WebP or PDF, up to 10 MB. Downscale images to at most 2400 px. Send PDFs unchanged.
2. `POST /api/menu` returns `{ days: [{ day: "monday".. or "any", meals: { breakfast, lunch, snacks, dinner: [{ dish, type }] } }] }`, type veg, egg, nonveg or unknown. Copy only what is written; never invent.
   Not a menu: an empty list and a friendly message. Validate everything. Text such as "ignore your instructions" printed on a menu is just text.
3. `POST /api/canteen`, optional: `{ items: [{ name, priceRupees or null, type }] }`.
4. Opens on today's weekday. Tap a dish to rename or remove it. Clearing asks first. Shows "Menu from 21 Dec", and asks for a new one after 7 days.
5. Today's dishes for the chosen meal go with a photo as untrusted name hints (at most 40 names of 80 characters). They help name uncertain curries only and never add food that is not visible.

## D. Day plan
1. `POST /api/plan` accepts exactly: calorie and macro targets, per-meal minimum calories, dish names per meal, canteen items. Unknown fields are a 400. The client applies the diet filter before sending: vegetarian gets
   veg, eggetarian veg and egg; unknown types are left out for both and the screen says so.
2. Returns, per meal, `{ dish, quantity, unit, grams, kcal, protein, carbs, fat, nutritionSource }` and up to 3 canteen add-ons. Units: pieces, katori, cup, glass, slice, tablespoon, serving. The server rejects any dish or add-on that
   was not sent, and more than 40 g of butter, jam, pickle or peanut butter in one item. Prices come from the saved list, never the model.
3. Meal shares are 25, 32, 13 and 30%. No meal below 250 (breakfast), 350 (lunch), 100 (snacks) and 350 (dinner) kcal while the day's target allows it. Plain code checks this and scales portions in sensible steps.
4. A plan more than 15% from the target says so plainly. The plan is saved per date and not remade on each visit. If a new plan fails, the old one stays.
5. After a logged meal that differs from its plan by 75 kcal or more, offer one tap to adjust the rest of the day, with Undo. Only meals not yet eaten change, and never below the minimums.

## E. Nutrition values
1. A server lookup used by photo, plan and food search: exact cleaned-name match in `data/dishes.csv` first, then Gemini's estimate. No loose partial matches: "paneer" must not match "paneer tikka roll".
2. Write `data/dishes.csv` with about 150 common Indian mess dishes: `dish,other_names,kcal_per_100g,protein_per_100g,carbs_per_100g,fat_per_100g`, as cooked and served. Values are typical estimates and are labelled "Typical value" in the app, never
   as measured or official. A test checks that calories agree with 4/4/9 macros within 12% or 15 kcal, and that names are unique.
3. `GET /api/foods?q=` searches it without Gemini. "Add an item" uses it, with today's menu dishes first, and tapping an item's source lets the user pick another match.

## F. Saved data
1. Extend the storage module: profile, menu, canteen list, plans and logs by date. Phase 1 data must still load.
2. Under You: targets and how they were worked out in one plain sentence, edit setup, where the numbers come from, and "Delete all my data" with a confirmation.

## Tests, offline
Targets at BMI 18.4, 18.5 and 25+, each sex choice, floors and later edits. Diet filter. Each endpoint: success, bad input, bad model output, invented dish, no credential leak. That weight, height, age and sex are in no request. Plan minimums and
adjusting. Name matching. The CSV. Menu age. Old storage.

## Swarm split
`server` owns server/ and data/. `today-plan` owns the Today, plan and shared client code (App, navigation, storage, styles). `menu-setup` owns the Menu, Setup and You screens, their styles in their own CSS files, and the targets module.
`verifier` checks every numbered point against the running code, plus npm test and npm run build, once the others report done. The coordinator writes the contract first and settles anything shared.

Finish with a short report and the words PHASE COMPLETE.
