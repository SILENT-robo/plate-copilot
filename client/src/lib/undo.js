import { getLogicalDayKey } from "./dayBoundary.js";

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
    kind: "delete_meal",
    meal: deletedMeal,
    index,
    createdAt: now,
    deletedAt: now,
    expiresAt: now + windowMs
  };

  return { nextMeals, undoEntry };
}

/**
 * Find the newest meal matching mealType (optionally restricted to dayKey).
 * Uses timestamp descending, breaking exact ties by later array order.
 * @param {Array<object>} meals
 * @param {string} mealType
 * @param {string} [dayKey]
 * @returns {object | null}
 */
export function findNewestMealOfType(meals, mealType, dayKey) {
  if (!Array.isArray(meals) || meals.length === 0 || !mealType) return null;
  const targetDay = typeof dayKey === "string" && dayKey.trim() ? dayKey.trim() : null;

  let best = null;
  let bestTime = -Infinity;
  let bestIndex = -1;

  for (let i = 0; i < meals.length; i += 1) {
    const meal = meals[i];
    if (!meal || meal.mealType !== mealType) continue;
    if (targetDay) {
      const mealDay =
        typeof meal.dayKey === "string" && meal.dayKey.trim()
          ? meal.dayKey.trim()
          : getLogicalDayKey(meal.timestamp);
      if (mealDay !== targetDay) continue;
    }
    const ts = typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp) ? meal.timestamp : 0;
    if (best === null || ts > bestTime || (ts === bestTime && i > bestIndex)) {
      best = meal;
      bestTime = ts;
      bestIndex = i;
    }
  }

  return best;
}

/**
 * Update a meal's items list. When nextItems is empty, deletes the meal completely
 * so a meal is never left ticked and empty (item 17), returning a restorable undoEntry.
 * @param {Array<object>} meals
 * @param {string} mealId
 * @param {Array<object>} nextItems
 * @param {number} [now]
 * @param {number} [windowMs]
 * @returns {{ nextMeals: Array<object>, deleted: boolean, undoEntry: object | null }}
 */
export function applyMealItemsUpdate(
  meals,
  mealId,
  nextItems,
  now = Date.now(),
  windowMs = UNDO_WINDOW_MS
) {
  const list = Array.isArray(meals) ? meals : [];
  const index = list.findIndex((m) => m && m.id === mealId);
  if (index === -1) {
    return { nextMeals: list, deleted: false, undoEntry: null };
  }

  const safeItems = Array.isArray(nextItems) ? nextItems.filter(Boolean) : [];
  if (safeItems.length === 0) {
    const { nextMeals, undoEntry } = deleteMealWithUndo(list, mealId, now, windowMs);
    return {
      nextMeals,
      deleted: true,
      undoEntry: undoEntry ? { ...undoEntry, message: "Meal removed" } : null
    };
  }

  const previousMeal = list[index];
  const updatedMeal = { ...previousMeal, items: safeItems };
  const nextMeals = [...list];
  nextMeals[index] = updatedMeal;

  return {
    nextMeals,
    deleted: false,
    undoEntry: {
      kind: "update_meal",
      mealId,
      previousMeal,
      index,
      message: "Edit undone",
      createdAt: now,
      deletedAt: now,
      expiresAt: now + windowMs
    }
  };
}

/**
 * Create a single typed undo entry.
 * @param {string} kind
 * @param {object} [payload]
 * @param {number} [now]
 * @param {number} [windowMs]
 * @returns {object}
 */
export function createUndoEntry(kind, payload = {}, now = Date.now(), windowMs = UNDO_WINDOW_MS) {
  return {
    ...payload,
    kind,
    createdAt: now,
    deletedAt: now,
    expiresAt: now + windowMs
  };
}

/**
 * Wrap multiple undo entries from a single action/sentence into one batch
 * that reverses every entry in reverse order.
 * @param {Array<object>} entries
 * @param {string} [message]
 * @param {number} [now]
 * @param {number} [windowMs]
 * @returns {object | null}
 */
export function createUndoBatch(entries, message = "", now = Date.now(), windowMs = UNDO_WINDOW_MS) {
  const clean = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (clean.length === 0) return null;
  return {
    kind: "batch",
    entries: clean,
    message: typeof message === "string" ? message : "",
    createdAt: now,
    deletedAt: now,
    expiresAt: now + windowMs
  };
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

function applySingleUndoToState(state, entry) {
  if (!entry || typeof entry !== "object") return { nextState: state, applied: false };

  const kind = entry.kind || (entry.meal ? "delete_meal" : "");

  if (kind === "delete_meal") {
    if (!entry.meal) return { nextState: state, applied: false };
    const list = Array.isArray(state.meals) ? state.meals : [];
    if (list.some((m) => m && m.id === entry.meal.id)) {
      return { nextState: state, applied: true };
    }
    const targetIndex = Math.max(0, Math.min(entry.index ?? 0, list.length));
    const nextMeals = [...list];
    nextMeals.splice(targetIndex, 0, entry.meal);
    return { nextState: { ...state, meals: nextMeals }, applied: true };
  }

  if (kind === "add_meal") {
    if (!entry.mealId) return { nextState: state, applied: false };
    const list = Array.isArray(state.meals) ? state.meals : [];
    return {
      nextState: { ...state, meals: list.filter((m) => m && m.id !== entry.mealId) },
      applied: true
    };
  }

  if (kind === "update_meal") {
    const previousMeal = entry.previousMeal;
    if (!previousMeal || !previousMeal.id) return { nextState: state, applied: false };
    const list = Array.isArray(state.meals) ? state.meals : [];
    const idx = list.findIndex((m) => m && m.id === (entry.mealId || previousMeal.id));
    const nextMeals = [...list];
    if (idx !== -1) {
      nextMeals[idx] = previousMeal;
    } else {
      const targetIndex = Math.max(0, Math.min(entry.index ?? 0, nextMeals.length));
      nextMeals.splice(targetIndex, 0, previousMeal);
    }
    return { nextState: { ...state, meals: nextMeals }, applied: true };
  }

  if (kind === "water_delta") {
    const dayKey = entry.dayKey;
    if (!dayKey) return { nextState: state, applied: false };
    const waterMap =
      state.waterByDate && typeof state.waterByDate === "object" ? { ...state.waterByDate } : {};
    const existing = waterMap[dayKey] && typeof waterMap[dayKey] === "object" ? waterMap[dayKey] : { ml: 0, goalMl: 2500 };
    const nextMl =
      typeof entry.previousMl === "number" && Number.isFinite(entry.previousMl)
        ? Math.max(0, Math.round(entry.previousMl))
        : Math.max(0, Math.round((existing.ml || 0) - (Number(entry.deltaMl) || 0)));
    waterMap[dayKey] = { ...existing, ml: nextMl };
    return { nextState: { ...state, waterByDate: waterMap }, applied: true };
  }

  if (kind === "skip_meal" || kind === "unskip_meal") {
    const { dayKey, mealType, previousEntry } = entry;
    if (!dayKey || !mealType) return { nextState: state, applied: false };
    const skippedMap =
      state.skippedMealsByDate && typeof state.skippedMealsByDate === "object"
        ? { ...state.skippedMealsByDate }
        : {};
    const dayEntry =
      skippedMap[dayKey] && typeof skippedMap[dayKey] === "object"
        ? { ...skippedMap[dayKey] }
        : {};

    if (previousEntry && typeof previousEntry === "object") {
      dayEntry[mealType] = previousEntry;
      skippedMap[dayKey] = dayEntry;
    } else {
      delete dayEntry[mealType];
      if (Object.keys(dayEntry).length === 0) {
        delete skippedMap[dayKey];
      } else {
        skippedMap[dayKey] = dayEntry;
      }
    }
    return { nextState: { ...state, skippedMealsByDate: skippedMap }, applied: true };
  }

  if (kind === "remove_favourite") {
    if (!entry.favourite) return { nextState: state, applied: false };
    const list = Array.isArray(state.favourites) ? state.favourites : [];
    if (list.some((f) => f && f.id === entry.favourite.id)) {
      return { nextState: state, applied: true };
    }
    const targetIndex = Math.max(0, Math.min(entry.index ?? 0, list.length));
    const nextFavs = [...list];
    nextFavs.splice(targetIndex, 0, entry.favourite);
    return { nextState: { ...state, favourites: nextFavs }, applied: true };
  }

  if (kind === "add_favourite") {
    if (!entry.favouriteId) return { nextState: state, applied: false };
    const list = Array.isArray(state.favourites) ? state.favourites : [];
    return {
      nextState: { ...state, favourites: list.filter((f) => f && f.id !== entry.favouriteId) },
      applied: true
    };
  }

  return { nextState: state, applied: false };
}

/**
 * Apply a single undo entry or a multi-action undo batch (reversing in reverse order).
 * Returns unchanged state when expired or invalid.
 * @param {object} state
 * @param {object | null} entry
 * @param {number} [now]
 * @returns {{ nextState: object, applied: boolean, message: string }}
 */
export function applyUndoEntry(state, entry, now = Date.now()) {
  const safeState = state && typeof state === "object" ? state : {};
  if (!entry || isUndoExpired(entry, now)) {
    return { nextState: safeState, applied: false, message: "" };
  }

  if (entry.kind === "batch") {
    const entries = Array.isArray(entry.entries) ? entry.entries : [];
    let current = safeState;
    let appliedAny = false;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const res = applySingleUndoToState(current, entries[i]);
      if (res.applied) {
        current = res.nextState;
        appliedAny = true;
      }
    }
    return {
      nextState: current,
      applied: appliedAny,
      message: appliedAny ? entry.message || "Undid changes" : ""
    };
  }

  const res = applySingleUndoToState(safeState, entry);
  return {
    nextState: res.nextState,
    applied: res.applied,
    message: res.applied ? entry.message || "Undone" : ""
  };
}
