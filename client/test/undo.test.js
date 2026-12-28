import test from "node:test";
import assert from "node:assert/strict";
import {
  deleteMealWithUndo,
  getRemainingUndoSeconds,
  isUndoExpired,
  restoreMealFromUndo,
  UNDO_WINDOW_MS
} from "../src/lib/undo.js";

test("deleteMealWithUndo removes meal immediately and restores within 8 seconds", () => {
  const meals = [
    { id: "m1", mealType: "dinner", timestamp: 300 },
    { id: "m2", mealType: "lunch", timestamp: 200 },
    { id: "m3", mealType: "breakfast", timestamp: 100 }
  ];

  const t0 = 1_000_000;
  const { nextMeals, undoEntry } = deleteMealWithUndo(meals, "m2", t0);

  assert.deepEqual(
    nextMeals.map((m) => m.id),
    ["m1", "m3"]
  );
  assert.equal(undoEntry.index, 1);
  assert.equal(undoEntry.expiresAt, t0 + UNDO_WINDOW_MS);
  assert.equal(isUndoExpired(undoEntry, t0 + 7999), false);
  assert.equal(getRemainingUndoSeconds(undoEntry, t0 + 5500), 3);

  const { nextMeals: restoredMeals, restored } = restoreMealFromUndo(nextMeals, undoEntry, t0 + 4000);
  assert.equal(restored, true);
  assert.deepEqual(
    restoredMeals.map((m) => m.id),
    ["m1", "m2", "m3"]
  );
});

test("undo expires at 8000 ms and does not restore expired meals", () => {
  const meals = [{ id: "m1", mealType: "dinner", timestamp: 300 }];
  const t0 = 5_000_000;
  const { nextMeals, undoEntry } = deleteMealWithUndo(meals, "m1", t0);

  assert.equal(isUndoExpired(undoEntry, t0 + UNDO_WINDOW_MS), true);
  assert.equal(getRemainingUndoSeconds(undoEntry, t0 + UNDO_WINDOW_MS), 0);

  const { nextMeals: afterAttempt, restored } = restoreMealFromUndo(
    nextMeals,
    undoEntry,
    t0 + UNDO_WINDOW_MS
  );
  assert.equal(restored, false);
  assert.deepEqual(afterAttempt, []);
});
