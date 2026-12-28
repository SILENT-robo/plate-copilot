# Redesign Plate Copilot with colour bands

Redesign the interface of this app. Look at `docs/ui/plate-ui-mockup.png` before anything else: those three screens are the look I chose. The numbers in it are samples, so always show real ones. Then read `docs/PROJECT.md` (its rules win), `docs/api-contract.md` and `docs/latex/plate-copilot-documentation.tex` (the features; its gym section is out of date, so trust the code there).

**The idea:** the app opens as a calorie counter, but the interesting part is that it knows what my mess is serving. So it should open on the next meal and show each dish as a full-width band in the colour of the food. A taller band means more protein, so you can see what matters before reading a word. One clear instruction, one main button, and everything else moves out of the way.

**Keep every feature working.** This is a redesign, not a rebuild. Reuse the existing logic, APIs, storage and tests. Nothing gets deleted; lesser features move to a quieter place (section 5).

---

## 0. Before you start

1. Check that no other agent or job is still changing this folder. If files changed in the last few minutes, stop and tell me.
2. Run `npm test` and `npm run build`. On 28 December at 2:52 PM both passed (234 tests). If they fail now, fix that first and tell me what was wrong.
3. Commit the working state, then work on a new local branch called `plate-ui`. Do not push. Do not deploy until I say so.

If you use `/swarm`, share this one folder, and give each file one owner. Suggested split: `numbers` (section 1), `bands` (sections 2 to 4), `screens` (section 5), `verifier` (section 9). The coordinator owns `App.jsx`, `storage.js` and the shared styles.

## 1. Fix the numbers first

A beautiful screen with wrong advice is worse than what we have. Do this before any design work.

### 1a. One portion table for the whole app
Today one chapati can be 30 g, 40 g or 50 g, which gives 90, 120 or 150 kcal, depending on whether it came from the menu picker, the text log or the plan. A katori of rajma is 203 kcal in one place and 270 in another.

- Add `unit`, `grams_per_unit` and `max_per_meal` columns to `data/dishes.csv` for every dish. Chapati is 40 g, so 120 kcal. A katori is 150 g.
- The server and the client both read portions from this one source: photo, text, voice, menu picker, food search, plan, adjust, next best bite and counter scan. Remove the duplicate tables in `server/src/dishes.js` and `client/src/lib/nextBestBite.js`.
- Countable food is always count x `grams_per_unit`. "1 katori" in text or voice is always 150 g. For a curry, dal or rice in a photo, keep the grams Gemini saw.
- Test: the same dish and amount gives the same calories through every route.

### 1b. "Adjust rest of day" must give sane advice
What happened: goal 3,220 kcal, no breakfast logged, a normal 698 kcal lunch. The app then planned 3 servings of egg curry and a 2,140 kcal dinner, and showed a day total of 3,965. Two causes in `client/src/lib/planAdjust.js`: `getMaxQuantity` lets any dish grow to at least 3 servings, and the total adds up all four planned meals, including ones already eaten or missed.

- Never go above a dish's `max_per_meal`. Sensible values: chapati 4, rice 2 katori, dal 2 katori, any curry or sabzi 1.5 katori, eggs 3, sweets and fried snacks 2.
- No meal goes above its share of the daily goal: breakfast 30%, lunch 40%, snacks 20%, dinner 40%.
- The day total is what was eaten plus the meals still to come. Meals that were missed or already eaten never count from the plan.
- If the goal can't be reached within those limits, stop there and say so kindly: "You'll finish about 590 kcal under today. A banana and a glass of milk would help." Never push the portions up to hit a number.
- Say what changed: "Dinner: added egg curry, one more chapati." **Keep** is the main button and **Undo** is the quiet one.
- Test with exactly the case above: no dish above its limit, dinner at most 1,288 kcal, and a day total of eaten plus still to come.

## 2. The look: colour bands

Bold, flat and quick to read, like a poster. Bands and buttons run edge to edge with square corners. No cards, shadows, gradients, icons in tinted squares, sparkle icons, streak flame or pill buttons. No blue anywhere.

### Colours
Replace the values in `tokens.css`. The text colours below are checked for contrast; keep the pairs together.

| Use | Colour | Text on it |
|---|---|---|
| Page | `#FFFFFF` | `#1C1C1C`, secondary `#555555` |
| Main button | `#1C1C1C` | White |
| Quiet buttons, side by side with a 2 px white gap | `#ECECEC` | `#1C1C1C` |
| Suggested item, dashed outline | `#E09A00` on white | `#1C1C1C` |
| Egg curry, chicken, red curries | `#B9401C` | White |
| Rajma | `#8F2F1F` | White |
| Chole | `#7C4A21` | White |
| Palak, green sabzi | `#2F7D46` | White |
| Paneer, orange gravies | `#EE7D2B` | `#1C1C1C` |
| Chapati, roti, paratha | `#E6BD80` | `#1C1C1C` |
| Dal, sambar | `#F6C629` | `#1C1C1C` |
| Poha, upma, yellow rice | `#F3CF52` | `#1C1C1C` |
| Rice, idli, curd, milk | `#F4F1E6`, with a thin `#D8D3C2` line above and below | `#1C1C1C` |
| Dosa, fried snacks | `#D9A259` | `#1C1C1C` |
| Banana, fruit | `#FFE04A` | `#1C1C1C` |
| Unknown dish | `#CFC8BC` | `#1C1C1C` |

Pick the colour from the dish name with one tested function that every screen uses. Check it against all 172 dishes in `data/dishes.csv`, so that palak paneer is green and paneer butter masala is orange. Red here is the colour of a curry, never a warning.

### Type
- Anek Latin for everything, self-hosted from `@fontsource-variable/anek-latin/standard.css`, which has both the weight and the width axis. Our security policy blocks outside fonts. Add `@fontsource-variable/anek-devanagari` as the fallback, for menus and meals typed in Hindi.
- Dish names and the report headline: weight 800, width 75%, very tight line height.
- Other text: normal width, weight 600, 17 to 20 px.

### The band component
This is the heart of the design, so give it real care. Build one `MealBands` component that draws any meal from its data, with the height calculation in its own tested function.

- **Order:** most protein at the top.
- **Height:** every band gets at least 48 px, then the space left is shared by protein. On a 360 x 740 screen the bands shrink so that the page doesn't scroll. If a dish has no protein value, give all bands in that meal equal heights.
- **Many dishes:** with more than five, show the four with the most protein, then one last band such as "Rice, salad, pickle" that opens when tapped.
- **Names:** as large as fits, from 96 px down to 24 px. A long name may use two lines. Never cut a name off or let it touch the amount. Try "Paneer butter masala" and "Mixed vegetable curry" at 320 px wide.
- **Counts:** countable food carries its number in the name: "3 chapati".
- **Amounts, on the right:** the first band says "1 katori, 22 g protein" in full, the others "1 katori, 18 g".
- **Same colour next to each other:** a 2 px white line between them.
- **Tap a band:** it opens to show the amount with - and +, calories, range, source and Remove.
- **Suggested item:** a white band with the dashed outline and a question mark: "Boiled egg?".
- **Allergy:** a dish that matches an allergy shows "Contains milk" in words on its band.
- **Accessibility:** a real list for screen readers, with name, amount, protein and calories. Colour and height never carry meaning alone, so the words are always there.
- **First time only:** the hint "Taller bands have more protein."

### Motion
When a meal is logged, the bands grow from the bottom up, in under 600 ms in total. When a suggestion is taken, the dashed band fills with the food's colour. Nothing else moves. With reduced motion, show the final state at once.

### Everywhere else
Forms, Profile, Gym, sheets and lists use the same rules: white page, black text, thin lines, square corners, one black button per screen and at most two quiet ones. Buttons at least 48 px tall and touch targets at least 44 px. Tabs are words only, with the current one in black and heavier. Text contrast at least 4.5:1, visible focus, and no sideways scrolling from 320 px up.

## 3. Three tabs: Plate, Menu, Week

### Plate (opens first)
Everything fits on a 360 x 740 screen without scrolling.

1. Small line: "Dinner tonight" on the left, "Mon 28 Dec" on the right, then the profile button.
2. One instruction in one or two lines: "Go for the egg curry. It's the biggest band because it has the most protein."
3. The bands for that meal. They are the screen.
4. **Photograph my plate** (black, full width). Below it, **Ate exactly this** and **Say or type** (grey, side by side).
5. One line: "84 g protein left" and "2,522 kcal left". Nothing more about calories here.

A quiet "More ways to log" link opens the rest: from today's menu, food search, same as last time, favourites, water. This replaces the + button.

Swipe, or use two small arrows, to see the other meals of today and tomorrow. Meals already logged show the bands of what was eaten; tap one to edit. Below the fold: the adjust message when there is one, the full plan for the day, and canteen extras with prices. An old day opens from Week.

**The instruction is plain code, not Gemini.** Choose the dish that helps most with today's protein gap and fit it into a set of short sentences. Put the main protein dish first in every written list too, so dinner never reads "Chapati, Dal Fry" while hiding the egg curry. When no dish stands out, say something else true, not the same line every time. Follow diet, dislikes and allergies through the existing module.

Every state needs a designed version:
- No menu yet: four empty dashed bands with "What's your mess serving?", **Photograph the mess menu**, and "Try it with a sample menu".
- No targets yet: the bands still work, and the line at the bottom offers "Set your targets".
- Menu older than 7 days, plan being made, plan failed, no internet, day finished ("That's today done.").

### Menu
The week in seven equal columns with short day names on one line (Sunday currently drops to a second line). Today is open. Each meal is a heading with its dishes as thin 48 px bands of equal height in their food colours: tap one to rename or remove it. Replace menu, canteen list and clear menu stay here in a small menu. Reading a weekly menu takes about 20 seconds, so show honest progress.

### Week
1. **Mess report card**, made to be shared: a funny headline from real logs ("10 chapati meals. 3 bananas. One mess."), then seven columns, one per day, each stacked from that day's food in its band colours. Taller means more protein, and all seven columns share one scale. Below: one line about the best plate, then fried snack evenings and days with fruit.
2. The columns are the chart, so don't add a second one for protein. In the app, a thin line marks the protein target. **Send to the hostel group** makes an image in the browser and opens the phone's share sheet, with download as the fallback. The image never includes the target line, weight, allergies, email or notes. A small "Calories" link opens the calorie view.
3. One plain sentence about the meal that most often falls short on protein.
4. Tap a day to open it.
Under 3 logged days, say it needs a few more. No scores and no blame.

## 4. After logging: the reaction

This is the best moment in the app, and today it's a plain list above half a blank screen.

1. Show my photo as a strip across the top, no more than a third of the screen, with each dish labelled where it sits, and the bands below it. Ask the existing FIND call for an optional box for each item, check it on the server, and drop any label that is missing or out of range. The photo stays in memory and is gone when I leave the screen; never save it. If I typed, spoke or tapped, show only the bands.
2. React to the food, in plain code: "Rajma chawal. Solid.", "Good start. Add an egg."
3. One suggestion from the existing Next best bite as the dashed band, with its reason in the instruction: "Add an egg and this meal goes from 5 g protein to 12 g."
4. **I took the egg** (black), then **Not today** and **Fix the poha** (opens the current amounts editor). Undo sits at the top right.
5. A food Gemini wasn't sure about says "Not sure" on its label and its band.

## 5. Where every feature goes

Nothing in this table may be lost. The features marked * are ones a design review suggested cutting. I haven't decided, so keep them working in the place given, out of the main screens.

| Feature today | New place |
|---|---|
| Calories left, macros and the eaten / left switch | The line at the bottom of Plate; tap it for the full numbers |
| Tray photo, say or type, ate as planned | Plate, main buttons |
| Menu picker, food search, same as last time, favourites, water | "More ways to log" on Plate |
| Next best bite | The reaction after logging, and the dashed band on Plate |
| Adjust rest of day, full day plan, canteen extras | Plate, below the fold |
| Tomorrow's plan | Plate, next arrow after tonight's dinner |
| Week strip | Week |
| Logging streak | Week, and only from day 3 |
| Weekly report (vegetables, fruit, proteins, mess treats) | Inside the mess report card |
| Progress overview, meal slots | Week |
| Weight log and chart | Profile, "Weight" |
| Setup, targets, diet, allergies and dislikes, saved meals, account and sync, where the numbers come from, delete my data | Profile |
| Workout log, routines, recommended workout, quick workout, gym machine video guide, Hevy import and sync | Profile, "Gym": one page that keeps these features and uses the new look |
| Workout burn | Gym. It still raises the day's food budget as it does now |
| Calorie balance ring * | Gym page only |
| Camera coach, gym video scan and AI workout plan * | Their screens were replaced by the tools above on 28 December. Leave their code and server routes alone; don't bring them back |
| Diary * | Week, tap a day |
| Nutrients tab * | Week, "All nutrients" link. Drop the "Left" column next to weekly averages |
| Notes * | On a day opened from Week |

Old links and saved state must still open the right place, and all data saved by the current app must load.

## 6. New: try a sample menu
First open is 18+ confirmation, then straight to the empty bands. Setup and allergies are offered after the first menu, not before.

"Try it with a sample menu" sends a real menu image, `client/public/sample-menu.png`, through the real `/api/menu`, so nothing is faked. Ask me for the image; don't invent one. Until I give it to you, leave the button hidden. While trying it, say "Sample menu, sample target of 2,200 kcal" with "Use my own".

## 7. New: counter scan (last, and only if it works)
"Scan the counter" on Plate: photograph the mess counter before taking food and get "Take 3 chapati, 1 katori dal, 2 eggs. Leave the aloo today."

- Add `POST /api/counter`, using the same upload checks, limits, prompt safety and model as `/api/analyze`. Gemini only names the dishes it sees, with today's menu as untrusted hints. Update the contract file.
- Plain code on the phone picks the amounts, using the limits in section 1 and what is left today. Allergies, diet and dislikes are applied on the phone and never sent. A dish with unknown ingredients is never suggested to someone with an allergy.
- Show the answer as bands, with **Took this** to log it. A dish to leave is a thin grey line of text below, not a band.
- Test it with real counter photos. If it isn't reliable, leave it hidden and tell me.

## 8. Words

Short, friendly, like a hostel senior who knows food. Never comment on anyone's body or weight. No guilt, no exclamation marks, no emoji.

| Now | Change to |
|---|---|
| "Healthy habits" | Remove |
| "My Weekly Report" | "Mess report card" |
| "Existing burn", "Burn needed" | On the Gym page: "Body uses", "Still to burn" |
| "Typical value" on every line | Once, under the plan |
| "Stored on this device", "Local only" everywhere | Once, in Profile |
| "0 day streak" | Nothing until day 3 |
| "Lunch logged" | A reaction to the food |
| "Remaining meals adjusted for today" | What actually changed |
| "AI Video Guide", "tailored to your gym" | "How to use this machine" |

Must stay:
- "Estimates only. General meal planning, not medical advice." on every screen, as small readable text at the bottom instead of the black bar.
- Beside anything about allergies: "A mess menu may not list every ingredient. If you have an allergy, check with the mess staff." Never call a dish safe.
- The 18+ screen, the 1,500 kcal floor, and no weight-loss goal under BMI 18.5.

Also fix: every tab opens at the top, not at the old scroll position. `DiaryView.jsx` and `FoodSearchModal.jsx` must use the 10-allergen module in `allergens.js`, not the older 7-group one.

## 9. Order of work and checks

Stop after any step and there is still an app I can submit. After each step, run the tests and the build, commit locally, and tell me in two lines what changed.

1. Section 0, then the two number fixes.
2. Colours, type, the band component, and the three tabs with every feature in its new place.
3. The Plate screen with all its states.
4. The reaction after logging.
5. Menu and Week, with the report card.
6. Sample menu.
7. Counter scan.

The verifier checks the running app, not only the code:
- Every row of the table in section 5 can be reached and works, starting from data saved by the current app.
- Real Gemini calls: a tray photo, a menu, and "do roti, dal aur thoda dahi".
- With a milk allergy, no milk dish is suggested on Plate, in the reaction, in the plan or in the counter scan, and the allergy is in no request.
- Screens at 360 x 740 and 320 px wide. Compare Plate, the reaction and the report card with the mockup side by side, and fix what looks weaker.
- Meals with one dish, five dishes and eight dishes, two dishes of the same colour, a very long name, and a dish the app doesn't know.
- Nothing left in blue, no leftover cards or rounded corners, no default grey browser buttons, no console errors.

Finish with screenshots of Plate, the reaction, Menu, Week and Gym, the test results, and anything you left out or weren't sure about. Then wait for me before deploying.
