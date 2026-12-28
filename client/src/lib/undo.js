export const UNDO_WINDOW_MS = 8000;

/**
 * Remove a meal by ID and create a pending undo entry if found.
 * @param {Array<object>} meals
 * @param {string} mealId
 * @param {number} [now]
 * @param {number} [windowMs]
 * @returns {{ nextMeals: Array<object>, undoEntry: object | null }}
 */
export function deleteMealWithUndo(meals, mealId, now = Date.now(), windowMs = UNDO_WINDOW_MS) {
  if (!Array.isArray(meals)) {
    return { nextMeals: [], undoEntry: null };
  }

  const index = meals.findIndex((m) => m && m.id === mealId);
  if (index === -1) {
    return { nextMeals: meals, undoEntry: null };
  }

  const deletedMeal = meals[index];
  const nextMeals = meals.filter((_, i) => i !== index);
  const undoEntry = {
    meal: deletedMeal,
    index,
    deletedAt: now,
    expiresAt: now + windowMs
  };

  return { nextMeals, undoEntry };
}

/**
 * Check whether an undo entry has expired at `now`.
 * @param {object | null} undoEntry
 * @param {number} [now]
 * @returns {boolean}
 */
export function isUndoExpired(undoEntry, now = Date.now()) {
  if (!undoEntry) return true;
  return now >= undoEntry.expiresAt;
}

/**
 * Remaining whole seconds (0..8) for an active undo entry.
 * @param {object | null} undoEntry
 * @param {number} [now]
 * @returns {number}
 */
export function getRemainingUndoSeconds(undoEntry, now = Date.now()) {
  if (!undoEntry) return 0;
  const remainingMs = Math.max(0, undoEntry.expiresAt - now);
  return Math.ceil(remainingMs / 1000);
}

/**
 * Restore a deleted meal from an active undo entry.
 * Returns unchanged meals if expired or missing.
 * @param {Array<object>} meals
 * @param {object | null} undoEntry
 * @param {number} [now]
 * @returns {{ nextMeals: Array<object>, restored: boolean }}
 */
export function restoreMealFromUndo(meals, undoEntry, now = Date.now()) {
  const list = Array.isArray(meals) ? meals : [];
  if (!undoEntry || !undoEntry.meal || isUndoExpired(undoEntry, now)) {
    return { nextMeals: list, restored: false };
  }

  if (list.some((m) => m && m.id === undoEntry.meal.id)) {
    return { nextMeals: list, restored: true };
  }

  const targetIndex = Math.max(0, Math.min(undoEntry.index ?? 0, list.length));
  const nextMeals = [...list];
  nextMeals.splice(targetIndex, 0, undoEntry.meal);
  return { nextMeals, restored: true };
}
