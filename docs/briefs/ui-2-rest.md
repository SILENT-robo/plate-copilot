# Storyboard build, round 2: every other screen

Read `docs/PROJECT.md`, `docs/storyboard/README.md` and `docs/briefs/ui-1-core.md` first. Round 1 built the numbers, look, 3D tray, home, photo and command bar: keep them working. The storyboard is still the exact target: open each screen's picture and source.

## 0. Fixes from testing round 1 with real Gemini calls, first
1. **Tray size.** On Main the tray itself is about 270 px wide with empty space around it. In the storyboard it is 306 px edge to edge at 390 px width (`docs/storyboard/screens/Main.png`). Match the tray's visible width on every screen that has one, without cutting off the shadow or the glass. It must not jump when the still is replaced.
2. **Plan by itself.** With a menu and targets, Home makes today's plan without being asked, once, with the still tray and "Working out today's plan" meanwhile. "Plan today" appears only if that failed. Tomorrow is planned when it is first opened.
3. **Old plans.** Plans saved by earlier versions can break the new limits (rice at 2½ katori was seen). Check saved plans for today and later when they load; bring anything over a limit back inside it, or plan again.
4. **Names** read as in the storyboard: "Paneer curry", not "Paneer Curry". Hindi names stay as written.
5. **Amounts.** Food said without an amount is one normal serving: "2 roti and dal" gave 1½ katori of dal; it is 1 katori. In a photo, paneer curry came back as "1" piece with "Likely 2 to 2½ pieces": a curry, dal, sabzi, curd or rice is always in katori.
6. **Which meal.** A photo, "I ate this" or a sentence with no meal named goes to the meal shown on Home, not the one the clock suggests.
7. **Delete** must name what goes, as in the storyboard: the dishes and amounts, the time and calories. If there are two lunches, ask which one, or both.
8. **Swap** shows the new meal on the tray, the old dish crossed out, the new one marked, and the protein difference, with the meal named ("Change tomorrow's dinner?"). If the first dish isn't in that plan or the second isn't on that day's menu, say so and offer what is there.
9. **Goal, diet and activity** changes show old and new, and the new calories and protein. Now it says "Switch goal to gain?" and then just "gain".
10. **Can't do** uses our own words, never text written by Gemini, and no "sorry": "I can't order food." plus the nearest useful thing.
11. "Show my week" opens Week. "Peanuts dishes" should be "Peanut dishes": check every allergen's grammar. Never break a line between a number and its unit.
12. **Camera without a live preview** has two buttons that do the same. Keep the round one, and let it open the phone's camera at once.

## The other screens

1. **First time:** Welcome, Under18, MenuAsk, MenuRead, You. The sentence form writes to the existing profile; each underlined word opens a simple choice or number field. Skipping works; everything still runs without targets. Days appear in MenuRead as they are really read if that is possible, otherwise show honest progress without fake days.
   "Try a sample" sends `client/public/sample-menu.png` through the real `/api/menu`; until that file exists the button is hidden.
2. **Looking back:** Week, Day, Report, Numbers. Week bars are protein with the dashed target line. Report is made in the browser as an image and shared with the phone's share sheet, with download as the fallback; it never holds weight, targets, allergies, email or notes. Its picture shows the real count of the most eaten bread as a 3D stack (at most 20), or the tray if there is none.
   Under 3 logged days, say it needs a few more. Numbers keeps every figure the old Progress tab had, including the weight chart.
3. **Tucked away:** More, MessMenu, Gym, Machine, Account, Wipe, and pages in the same style for You and targets, Allergies and dislikes, Favourites, Canteen prices, Hevy import (file and Pro key), Past workouts, and Where the numbers come from. Every feature in the old tabs is reachable here: check against the old screens before removing them.
4. **Agent:** finish any tool from round 1 that is missing, and make every page openable by words ("show my week", "open gym").
5. **Remove** the bottom tabs, + menu, calorie balance ring, nutrients tab, streak, water goal, old Today, Diary, Photo, Workout, Progress and You screens, and every style only they used. A workout still raises the day's food budget. Leave the unused gym-scan, AI-plan, coach and form-review server routes alone. Delete no user data.
6. **Everywhere:** Back closes one screen at a time and never leaves the app by surprise; every screen opens at the top; focus is visible and goes to the new screen's heading; touch targets are at least 44 px; text contrast at least 4.5:1; Hindi dish names show properly; no console errors.
7. README, docs/ARCHITECTURE.md and docs/api-contract.md describe the app as it now is, including what goes to Gemini and what never leaves the phone.

## Swarm split
`fixes-home` (0.1 to 0.4, 0.6: client/src/tray, client/src/home), `fixes-agent` (0.5, 0.7 to 0.11 and point 4: client/src/agent, command files on the server), `fixes-photo` (0.5, 0.12: client/src/photo and the server's photo files), `first-time`, `week` (2), `pages` (3 without gym), `gym`, `cleanup` (5 and 7, after the others report done), `verifier-code`, `verifier-look`, and the coordinator for App.jsx, storage.js and shared files. Each file has one owner. Finish only when both verifiers sign off, then report in a few lines and end with PHASE COMPLETE.
