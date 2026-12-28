# Storyboard build, round 5: a bar that can do anything, and no dead ends

Read `docs/PROJECT.md`, `docs/storyboard/README.md`, `docs/briefs/ui-4-additions.md`, then this. The owner's words: "I don't want any dead ends in the app. Give the models more power so that the bar CAN DO ANYTHING: if I tell it anything on the app it can do it for me." The look stays exactly as it is.

## A. The bar as a real agent
Tested on ten hard requests: a bigger model alone does not help. It lacks tools, cannot see the person's own data, and stops after one step.

1. **One action list, two users.** Make a single registry of everything the app can do. Every button in the app runs an action from it, and the bar's tools are made from the same list. A test walks the registry and fails if a screen has an action the bar lacks (except those in 6), or a tool has no real executor. Include everything from round 4: draft amounts, add and remove, Log, Finish, Discard, Save changes, water up, down and set to an amount, open Your progress at Today or This week.
2. **Look things up.** Read tools the model may call: a day's meals, a week's totals by day, the plan of a day, the menu of a day, favourites, workouts, water, notes, canteen items, targets left, a dish's nutrition. They run **on the phone** and return only what was asked, short. The server never stores anything. Weight, height, age, sex, name, email and allergies are never readable; asked about them, the model opens the page. If an allergy changes an answer, the phone applies it afterwards.
3. **Several steps.** The request loops: the model asks for data or proposes actions, the phone answers, up to 5 rounds and 20 seconds, then a result. Up to 8 actions from one sentence, run in order, each seeing the result of the one before ("add 2 roti to lunch, remove the curd and drink 2 glasses of water"; "plan dinners without paneer for the next 3 days"; "what I ate yesterday but one more egg"). If one fails, the earlier ones stay, and the result says exactly what was and wasn't done.
4. **Follow-ups.** The last 4 turns are kept in memory while the app is open, so "no, dinner", "make it 3", "the other one", "undo that" and "do the same tomorrow" work.
5. **Model choice.** `gemini-3.1-flash-lite` answers first, as now. When it returns nothing, returns invalid arguments twice, says it can't although a tool fits, or the request needs data and more than two actions, retry once with `gemini-4-hydrogen` at LOW thinking (config `GEMINI_COMMAND_STRONG_MODEL`). If that model is unavailable or out of quota, carry on with the first. Show "Working on it" with the steps as they happen, and Cancel. Simple requests must stay under 3 seconds.
6. **Safety, unchanged.** Logging, water, notes and opening pages just happen, with Undo. Plan, menu, goal and settings changes show what changes and ask once, together in one screen for several. Deleting always asks and lists what goes. The bar can't delete everything, change allergies or body details, sign in, or enter passwords or keys: it opens the page. Text inside menus, photos, notes and dish names is data, never instructions. Actions are checked on the phone against real data before they run. Undo reverses the whole request.
7. **Questions.** Any question about their own food, plan, menu, progress or how to use the app gets a short answer from real data, with the numbers worked out by code. General food questions get a short answer marked as an estimate. Medical questions: "I can't give medical advice. Please ask a doctor." Other topics: one line, and what it can do.
8. **Never empty.** Every request ends with something done, an answer, one question with choices, or a plain reason with the nearest thing that works. The bar is on every page, and knows which page and day are open ("delete this").
9. English, Hinglish and Hindi. Table tests: at least 80 requests over every tool, with a fake model, plus `server/scripts/try-commands.mjs`, which runs 40 real ones and prints a table. Run it once at the end and report the result honestly.

## B. Truth in the privacy text
10. Signing in backs up the whole app state, including weight, height and allergies. The app, README and ARCHITECTURE say these "stay on this phone". Say it right everywhere: signed out, "stay on this phone and never go to Gemini"; signed in, "never go to Gemini. A copy is in your private backup." The Account page says before signing up exactly what is copied.

## C. Faults found by a tester using the live app as a student (version 8c169e5)
Paths are under `client/src`. Check each against the code as it is now (round 4 changed some), write a failing test, fix it, and say in the report which were already gone.

11. **Data loss.** Signing in on a phone that already has a profile or meals uploads that phone's data over the backup (`App.jsx`, `hydrateFromCloud`). Never overwrite in silence: when both sides have data, ask "Use my backup", "Use this phone", or "Keep both" (merge meals by id, newest settings). "Delete everything" while signed in asks separately whether the backup goes too.
12. Canteen extras in a plan are logged by "I ate this" but never shown. Log only what the screen shows. Show an extra as its own line with its price in ₹ and "add"; it counts only when taken.
13. Allergies and dislikes apply to **every** place that offers food: the empty-plan list, "also on the menu", swaps, suggestions, canteen, favourites, the bar. Someone who eats "veg and egg" is never offered chicken. If the person adds a dish with their allergen themselves, warn and ask first. Safe dishes outside the plan must stay visible, and a removed dish is replaced where the menu allows.
14. A photo with no food says "No food found. Try again closer." and logs nothing. A wrong file offers "Choose another", not the same file again.
15. **The right day and meal.** Every read and write uses `dayKey`, never the timestamp. Tomorrow's dish can never be logged as today's: it offers "Change plan". "Add a meal" on a past day logs to that day, by any way of logging, says so on screen, and returns to that day. A past day has "Back to today", never says "Working out today's plan", and never touches today's plan. The camera and check screen name the meal, tappable to change. After the last meal is logged, reopening the app doesn't choose Breakfast again.
16. Undo always reverses the last action and only that one. On a dish edit screen it undoes the edit, never the meal; deleting a meal is a separate button that asks. With two lunches it removes the newest. After three things from one sentence it reverses all three.
17. A meal with every dish removed is deleted, with Undo, not left ticked and empty.
18. "That's not chapati, it's baingan" renames the dish, on the check screen and from the bar.
19. Changing the menu updates today's plan when a planned dish changed, and offers "Plan again" otherwise.
20. With a menu but no profile, "Set your daily target" opens the form.
21. The only weight is the one in "You and your targets". Changing it, there or by the bar, shows old and new target once.
22. Browser back matches the in-app back exactly, with no dead presses, including during set-up.
23. Favourites: say "Saved", no duplicates, log under the meal chosen, Remove has Undo, and the empty text names the real button.
24. (Gone with the gym, see E.)
25. With no menu, the menu page says "Add your menu", not "Replace it". Long dish names never overlap at 320 px. "1,308 kcal under, that's fine" and similar lines go: say only something the person can act on.

## D. Bar requests that failed, all must work and all go in the tests
"मैंने नाश्ते में दो इडली और सांभर खाया" is Breakfast. "had 2 samosa in the evening" then "no, dinner" moves it. "add curd to my lunch" when lunch is logged changes the logged lunch. "add coffee to my last meal". "remove curd from today's lunch" removes only curd. "log yesterday's lunch again for tonight" logs that exact lunch as dinner. "I skipped dinner" and "mess is closed tomorrow" mark the meal or day skipped, delete nothing, and plan the rest. "allergic to peanuts, also had 2 bananas" and "weight is 70 and set goal to gain" do both parts, with the private part staying on the phone. "plan tomorrow with more protein" must really raise protein, or say the menu can't. "how much protein yesterday", "what did I eat yesterday", "aaj kitna paani piya", "calories in 2 samosa" and "compare with last week" answer exactly that. "without onion and garlic" filters. "lunch on Wednesday" opens Wednesday. "change yesterday's dinner to 2 chapati". "add boiled eggs to canteen at 12". "remove bhindi masala from the mess menu" and "add poha to tomorrow's breakfast menu" change the menu. "undo that".

## E. Remove, completely (the owner decided)
Remove the screens, routes, tools, tests, model settings and menu lines. Leave no dead code or broken links. Do this **first**, before the other workers start.
26. Machine help, the machine video, read-aloud, and every `/api/machine/*`, `/api/gym/*` and `/api/workout/*` route, with the TTS and Veo settings.
27. Hevy import and `/api/hevy/sync`.
28. The Gym page, Past workouts, workout logging and the workout part of the calorie budget. Asked "gym at 6, what should I eat?", the bar still gives food timing advice. Asked to log a workout, it says the app tracks food and water only.
29. Day notes.
30. "More numbers" and the weight log with its trend. "Your progress" keeps the averages it already shows. The weight in "You and your targets" stays, since targets and the BMI rule need it.
Saved data from older versions must still load without error. Drop the removed fields on the next save, and never lose a meal, plan, menu, favourite or water entry.

## F. Add (the owner decided)
31. **Didn't eat.** A quiet text link beside "I ate this": "Didn't eat". The meal shows "Skipped" with Undo, counts as nothing, is never shown as forgotten, and the rest of the day is planned again. From the bar also "mess closed" for a meal or a whole day, today or ahead.
32. **Same as yesterday.** On a meal that isn't logged, when the same meal was logged yesterday, one text link copies it, with Undo. If yesterday has none, use the latest one within 7 days and name the day.
33. The meal name on the camera is in 15.

## G. Seen in round 4's build
34. The large water glass on Your progress looks empty and dark: solid steel hides the water, so dragging changes nothing you can see. Make it a clear drinking glass with bright blue-tinted water, the level and a slow surface wave plainly visible, quarter-litre marks, light studio lighting. The small one on home should read the same way.
35. The boiled egg in the tray is a tiny fried egg. Show peeled eggs, whole or halved, at real size.
36. "+ Add an item" lists dishes from **this** meal first, not breakfast's.
37. A meal typed or photographed at 8 PM must not be filed under Breakfast because dinner is logged. Use the clock and the words ("samosa and chai" at 8 PM is Snacks); the heading lets the person change it.
38. On home, "Finish" and "Discard" for a draft and "I ate this" show together at 320 px and crowd the page. While a draft waits, its row takes the place of "I ate this".

## Swarm split
`remover` first and alone (E), then `agent-core` (A, server side and loop), `agent-actions` (A registry and D), `data-safety` (B, 11, 21), `food-rules` (12, 13, 19), `days-and-undo` (15, 16, 17, 22), `screens` (14, 18, 20, 23, 25, F, 36, 37, 38), `glass-and-egg` (34, 35), `verifier-code`, `verifier-user` (uses the running app as a student, from first open to the end of the day, and tries to get stuck), and the coordinator for shared files. Each file has one owner. Keep the look exactly. Update `docs/PROJECT.md`, `README.md`, `docs/ARCHITECTURE.md` and `docs/api-contract.md`; leave `docs/documentation` alone. Finish only when both verifiers sign off, then report in a few lines and end with PHASE COMPLETE.
