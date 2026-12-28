# Storyboard build, round 2: every other screen

Read `docs/PROJECT.md`, `docs/storyboard/README.md` and `docs/briefs/ui-1-core.md` first. Round 1 built the numbers, look, 3D tray, home, photo and command bar: keep them working. The storyboard is still the exact target: open each screen's picture and source.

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
`first-time`, `week` (2), `pages` (3 without gym), `gym`, `agent` (4), `cleanup` (5 and 7, after the others report done), `verifier-code`, `verifier-look`, and the coordinator for App.jsx, storage.js and shared files. Each file has one owner. Finish only when both verifiers sign off, then report in a few lines and end with PHASE COMPLETE.
