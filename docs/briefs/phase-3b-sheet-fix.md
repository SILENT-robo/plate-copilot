# Fix: sheets opened from the + menu close themselves

The home screen (blue cards, week strip, + button, Today / Menu / Progress) is the owner's chosen design. Do not change its layout, colours, wording or features. Another editor may have this folder open, so touch only the files these points need.

1. In the + menu ("Quick log"), "Say or type", "Log Food" and "From today's menu" close the menu and open nothing. Cause: `AccessibleSheet.jsx` calls `history.back()` when a sheet closes; the popstate arrives after the next sheet has mounted, and that sheet takes it for the Back button and
   closes. Make handing over from one sheet to another reliable, including React StrictMode's double effects and quick taps. Browser Back must still close only the open sheet, the app must never leave the page because of it, and no stale history entries may pile up.
2. `App.jsx` does not pass `QuickLogSheet` what it needs, so "From today's menu" and Favourites never appear in the + menu. Pass whether this meal has menu dishes, the favourites and their handler, and the label of the last meal. Each option shows only when it can work.
3. Check every other sheet and dialog opened from another one (water, weight, notes, week, search, picker) for the same hand-over problem.

Add a test for the hand-over logic that fails on the old behaviour; pull the history handling into a small module so it can be tested without a browser. Run npm test and npm run build. Report what changed in a few lines and end with PHASE COMPLETE.
