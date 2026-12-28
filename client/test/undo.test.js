import test from "node:test";
import assert from "node:assert/strict";
import {
  applyMealItemsUpdate,
  applyUndoEntry,
  createUndoBatch,
  deleteMealWithUndo,
  findNewestMealOfType,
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

test("findNewestMealOfType picks newest lunch by timestamp and handles dayKey filtering (item 16)", () => {
  const meals = [
    { id: "lunch-old", mealType: "lunch", dayKey: "2026-12-28", timestamp: 1000 },
    { id: "lunch-new", mealType: "lunch", dayKey: "2026-12-28", timestamp: 2000 },
    { id: "lunch-other-day", mealType: "lunch", dayKey: "2026-12-27", timestamp: 9999 }
  ];

  assert.equal(findNewestMealOfType(meals, "lunch", "2026-12-28").id, "lunch-new");
  assert.equal(findNewestMealOfType(meals, "lunch").id, "lunch-other-day");
  assert.equal(findNewestMealOfType(meals, "dinner", "2026-12-28"), null);

  // Tiebreak by later array index when timestamps match
  const tied = [
    { id: "first", mealType: "lunch", dayKey: "2026-12-28", timestamp: 5000 },
    { id: "second", mealType: "lunch", dayKey: "2026-12-28", timestamp: 5000 }
  ];
  assert.equal(findNewestMealOfType(tied, "lunch", "2026-12-28").id, "second");
});

test("applyMealItemsUpdate edits items with undo, and deletes meal when last dish is removed (item 17)", () => {
  const t0 = 1_000_000;
  const meals = [
    {
      id: "m1",
      mealType: "lunch",
      dayKey: "2026-12-28",
      timestamp: 1000,
      items: [
        { id: "i1", item: "Chapati", count: 2 },
        { id: "i2", item: "Dal", count: 1 }
      ]
    }
  ];

  // Updating items keeps meal and creates update_meal undo entry
  const edited = applyMealItemsUpdate(meals, "m1", [{ id: "i1", item: "Chapati", count: 3 }], t0);
  assert.equal(edited.deleted, false);
  assert.equal(edited.nextMeals.length, 1);
  assert.equal(edited.nextMeals[0].items[0].count, 3);
  assert.equal(edited.undoEntry.kind, "update_meal");

  // Undoing dish edit restores previous items WITHOUT deleting the meal
  const editUndone = applyUndoEntry({ meals: edited.nextMeals }, edited.undoEntry, t0 + 1000);
  assert.equal(editUndone.applied, true);
  assert.equal(editUndone.nextState.meals.length, 1);
  assert.equal(editUndone.nextState.meals[0].items.length, 2);
  assert.equal(editUndone.nextState.meals[0].items[0].count, 2);

  // Removing last dish deletes the meal completely with Undo
  const emptied = applyMealItemsUpdate(edited.nextMeals, "m1", [], t0 + 2000);
  assert.equal(emptied.deleted, true);
  assert.deepEqual(emptied.nextMeals, []);
  assert.ok(emptied.undoEntry);
  assert.equal(emptied.undoEntry.kind, "delete_meal");

  // Undoing last-dish deletion restores the meal
  const restored = applyUndoEntry({ meals: emptied.nextMeals }, emptied.undoEntry, t0 + 3000);
  assert.equal(restored.applied, true);
  assert.equal(restored.nextState.meals.length, 1);
  assert.equal(restored.nextState.meals[0].id, "m1");
  assert.equal(restored.nextState.meals[0].items[0].count, 3);
});

test("createUndoBatch and applyUndoEntry reverse 3 actions from one sentence in reverse order (item 16)", () => {
  const t0 = 2_000_000;
  const originalLunch = {
    id: "lunch-1",
    mealType: "lunch",
    dayKey: "2026-12-28",
    timestamp: 1000,
    items: [
      { id: "i1", item: "Dal", count: 1 },
      { id: "i2", item: "Curd", count: 1 }
    ]
  };
  const afterAddingRoti = {
    ...originalLunch,
    items: [...originalLunch.items, { id: "i3", item: "Roti", count: 2 }]
  };
  const afterRemovingCurd = {
    ...originalLunch,
    items: [
      { id: "i1", item: "Dal", count: 1 },
      { id: "i3", item: "Roti", count: 2 }
    ]
  };

  // State after sentence: "add 2 roti to lunch, remove curd, drink 2 glasses of water"
  const stateAfter = {
    meals: [afterRemovingCurd],
    waterByDate: { "2026-12-28": { ml: 1500, goalMl: 2500 } },
    skippedMealsByDate: { "2026-12-28": { dinner: { reason: "skipped", timestamp: t0 } } },
    favourites: []
  };

  const batch = createUndoBatch(
    [
      { kind: "update_meal", mealId: "lunch-1", previousMeal: originalLunch, index: 0 },
      { kind: "update_meal", mealId: "lunch-1", previousMeal: afterAddingRoti, index: 0 },
      { kind: "water_delta", dayKey: "2026-12-28", deltaMl: 500 }
    ],
    "Undid 3 changes",
    t0
  );

  const undone = applyUndoEntry(stateAfter, batch, t0 + 1000);
  assert.equal(undone.applied, true);
  assert.equal(undone.message, "Undid 3 changes");
  // Reversed in reverse order -> water back to 1000 ml, lunch back to [Dal, Curd]
  assert.equal(undone.nextState.waterByDate["2026-12-28"].ml, 1000);
  assert.deepEqual(
    undone.nextState.meals[0].items.map((it) => it.item),
    ["Dal", "Curd"]
  );
  // Untouched state branches stay intact
  assert.equal(undone.nextState.skippedMealsByDate["2026-12-28"].dinner.reason, "skipped");

  // Also test skip_meal, add_meal, remove_favourite single undo entries
  const singleSkipState = {
    meals: [{ id: "m-new", mealType: "snacks", dayKey: "2026-12-28", timestamp: t0, items: [] }],
    waterByDate: {},
    skippedMealsByDate: { "2026-12-28": { dinner: { reason: "skipped", timestamp: t0 } } },
    favourites: []
  };
  const mixedBatch = createUndoBatch(
    [
      { kind: "add_meal", mealId: "m-new" },
      { kind: "skip_meal", dayKey: "2026-12-28", mealType: "dinner", previousEntry: null },
      { kind: "remove_favourite", favourite: { id: "fav-1", name: "Dal Roti" }, index: 0 }
    ],
    "Undid all",
    t0
  );
  const mixedUndone = applyUndoEntry(singleSkipState, mixedBatch, t0 + 500);
  assert.equal(mixedUndone.applied, true);
  assert.deepEqual(mixedUndone.nextState.meals, []);
  assert.deepEqual(mixedUndone.nextState.skippedMealsByDate, {});
  assert.equal(mixedUndone.nextState.favourites[0].id, "fav-1");

  // Expired batch does nothing
  const expired = applyUndoEntry(stateAfter, batch, t0 + UNDO_WINDOW_MS);
  assert.equal(expired.applied, false);
  assert.equal(expired.nextState.waterByDate["2026-12-28"].ml, 1500);
});
