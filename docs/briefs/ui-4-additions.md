# Storyboard build, round 4: the owner's additions

Read `docs/PROJECT.md`, `docs/storyboard/README.md`, then this. The owner's words: "when i log an item i dont have the option to edit the quantity, to add or remove items, and even a LOG button, add that. Add more 3D models for the food items. On the top beside the menu icon add a slot that says track your progress where the person can see the full report on what they have done. Also add a way to track water in a very interactive and simple way. I love how clear the app is currently, keep it this way."

Clear means: same type, spacing, colours, 54 px buttons and 14 px corners as the storyboard. No cards, no new accent colours, no extra explaining text. Anything not listed stays as it is.

## A. Check, then log
1. After a photo or a typed or spoken meal, nothing is saved yet. The screen is headed with the meal ("Dinner"; tapping it changes which meal), and each food is one line: name, then − amount + (44 px targets, always visible). Amounts step as they do now. Going below the smallest amount removes the line, with "Removed curd. Undo". Tapping the name lets the person rename it, or choose from close matches; the numbers update. Uncertain foods keep "not sure".
2. Below the list: "+ Add an item" opens a search over the dish table and today's menu, one tap to add. Typing something unknown still works and is marked as a Gemini estimate.
3. The total in the sentence ("56 g protein, 1,200 kcal.") changes live as amounts change.
4. The main button is **Log dinner** (names the meal), always visible at the bottom; the second is **Retake** for photos, **Cancel** for typed meals. After logging: home, with that meal ticked, and a small "Dinner logged. Undo" bar.
5. If the person leaves without logging, the draft is kept on the phone and home shows "Dinner isn't logged yet" with **Finish** and **Discard**. A draft never counts in any total, plan or report. It ends at the end of the food day.
6. A meal already logged shows **Edit** on home where "I ate this" was. It opens the same screen with **Save changes**. "I ate this" on a planned meal still logs in one tap.
7. The command bar uses the same screen for logging. Other commands stay as they are. "undo" and "delete" still work.
8. One component for all of these. No model call for changing an amount. Sending nothing extra to the server.

## B. Track your progress
9. Home top bar: date on the left; on the right a plain text button "Track your progress" beside the menu icon, 44 px high, underlined like "Undo". At 320 px it reads "Progress". Nothing in the bar may wrap or overlap.
10. It opens **Your progress**, one scrolling page that answers "what have I done": 
    - Today: "1,240 of 2,680 kcal" and "56 of 82 g protein" as two yellow bars in the Week style, then each meal with what was eaten (tap to edit), water, and workouts.
    - This week: the existing bars, the one-sentence pattern, averages, vegetables and fruit days, water.
    - Buttons: Report card, More numbers.
    The old Week page becomes this page; "show my week" and the date tap open it at This week. Reuse the existing calculations. With nothing logged it says what will appear and has one button to log the first meal.

## C. Water
11. One line on home, under the protein sentence: a small steel glass, "Water", and "1.25 of 2.5 L". Tapping anywhere on the line adds one 250 ml glass: the level in the glass rises with a short wave, the number counts up, and "250 ml added. Undo" shows. A small − at the end takes one glass away when there is any. Light vibration where supported. No page to open, no form.
12. On Your progress, water is a large 3D steel glass, made in the same style as the tray's glass, which the person fills by dragging the level up or down, in 250 ml steps, or with − and +. Keyboard and screen reader equal: a slider with a spoken value. Reduced motion: no wave.
13. Use the water store and daily goal already in the app; "drank a bottle of water" and undo keep working. Never make a health claim about water. The line must fit at 360 x 740 and 320 x 640 without hiding the main button; long dish lists scroll above it.

## D. More 3D food
14. Every dish in `data/dishes.csv` and every common mess dish gets a model that looks like that food at a glance. Write a test that lists all 172 dishes and fails when any falls to the plain unknown curry. Missing or weak now, at least: aloo, gobi, paneer, methi and laccha paratha (stuffed look, triangle for "triangle"); papad (large thin blistered disc) and fryums (small curls); chole, rajma, chana, sambar, rasam, kadhi with pakora, dal tadka against dal makhani against plain dal; palak, matar, butter, dry and chilli paneer; aloo gobi, aloo matar, bhindi, baingan, lauki, cabbage, beans, beetroot, soya chunks, mixed veg; malai kofta; egg curry, omelette, bhurji, boiled egg; chicken curry, dry and fried chicken, fish; khichdi, curd rice, lemon rice; poha, upma, vermicelli; dosa, uttapam, vada, medu vada in sambar; pakora, bread pakora, cutlet, vada pav; pickle, green, red, imli and coconut chutney; butter, jam; kheer, sevai, halwa, jalebi, laddu, rasgulla, barfi, fruit custard; whole and cut fruit; salad slices; milk, tea, coffee, lassi, juice in the glass.
15. Real sizes against the tray, counts up to 5, no floating or sinking through the steel, dry foods in the big well, wet foods in bowls, spills never. More than six foods: the extra ones share wells sensibly. Same procedural style, no downloaded files. Keep the three.js part under 200 kB gzip, 60 frames a second in the existing speed test, and dispose everything on leaving.

## E. Wrong amounts the owner met today
16. The menu had "Aloo parata". The table has "Aloo Paratha", so it fell to a guess: "1½ katori", drawn as a curry. Dish matching must survive spelling: th/t, ee/i, aa/a, oo/u, double letters, sambar/sambhar, roti/chapati, subji/sabzi, dahi/curd. Use a normalised key plus a strict closeness check, one shared function for server, client and tray. Tests for 40 misspellings, and for pairs that must never match (dal/dahi, paneer/paper, rajma/rasmalai, aloo paratha/aloo gobi).
17. Menu lines such as "Plain curd, imli & mint chutney" and "Butter & mix jam" are several dishes. Split on commas, "&", "and", "/" and "+", except known single dishes (rajma chawal, dal fry, bread and butter pudding). Plans saved with joined names are repaired when loaded.
18. "0 katori" may never be shown or saved. The smallest amount is the unit's smallest step, and condiments use tablespoons.
19. A plate of small fryums became "15 papad" (about 800 kcal). Fryums and papad pieces are a different dish: add "Fryums" to the table (small pieces, by the handful, typical values for fried fryums, unit "handful", 15 g). Papad counts only whole discs. For photos, an amount above twice the table's `max_per_meal`, or a meal above 1,600 kcal, is asked for again by the server once with that fact stated; if it is still high it is kept but shown as "not sure". Never silently cut an amount.
20. Two bowls of the same dal: one line with 2 katori, and a label on each bowl.
21. After breakfast with 15 g it said "That finishes today's target", because dinner had already been logged. Say what is true for the day: "15 g protein here. 107 of 82 g today."

## Swarm split
`check-log` (A), `progress` (B), `water` (C), `food-3d` (D, two workers may share it by food family), `amounts` (E), `verifier-code`, `verifier-look`, and the coordinator for shared files (`App.jsx`, `AppRouter.jsx`, `agentHandlers.js`, `HomeView.jsx`, `dishes.csv`, `PROJECT.md`). Each file has one owner. Update `docs/PROJECT.md` where the flow changed: the photo does the work, the person checks and taps Log once. verifier-look opens every changed screen at 390, 360 and 320 px. Finish only when both verifiers sign off, then report in a few lines and end with PHASE COMPLETE.
