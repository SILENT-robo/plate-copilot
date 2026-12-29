import {
  LOOKUP_FAILED_TEXT,
  buildDraftItemsFromAction,
  resolvePendingDraftItems,
  resolveRenamedItem
} from "../agent/actionFoodLookup.js";
import {
  applyCustomGramsToItem,
  applyPackSizeToItem,
  getPricePackGramsForItem,
  isExplicitAddNewLineUtterance,
  isPackagedFoodForSizePicker
} from "../photo/checkLogLogic.js";
import { applyProductToItem, areSamePackagedKind } from "../lib/brandFollowUp.js";
import { resolveDayToken } from "../agent/actionValidator.js";
import { detectExplicitMealName, extractItemsFromFoodAction } from "../agent/mealAddRouting.js";
import { buildCommandContext } from "../agent/privacyGuard.js";
import { cleanDishName, normalizeAllergies, normalizeDislikes } from "../lib/allergens.js";
import {
  dishMatchesNeedle,
  findMealsToDelete,
  formatCleanPortion,
  hasExplicitMealType,
  isGenericUsualName,
  normalizeUnquantifiedMealItems,
  resolveCanonicalPage,
  resolvePlanSwap
} from "../lib/commandRouter.js";
import {
  formatShortDate,
  getDefaultMealType,
  getMealLabel,
  getWeekdayName,
  inferMealTypeFromClockAndText,
  MEAL_TYPES,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { reconcileTodayPlanWithMenuChange } from "../lib/dietFilter.js";
import { formatDishName } from "../lib/dishFormat.js";
import { calculateMealTotals, formatAllFourMacrosLine, normalizeAnalyzedItem } from "../lib/nutrition.js";
import { findMenuDayForDate } from "../lib/planClient.js";
import {
  clampItemToMealLimit,
  computeMacrosForGrams,
  getGramsPerUnit,
  getMinUnitQty,
  isWholeStepUnit,
  normalizePortionUnit
} from "../../../data/portionLimits.js";
import {
  computeDishNutrition,
  CUP_GRAMS,
  formatPortionAmount,
  getNextSteppedGrams,
  GLASS_GRAMS,
  HANDFUL_GRAMS,
  KATORI_GRAMS,
  lookupDishPortion,
  round1,
  TBSP_GRAMS
} from "../lib/portions.js";
import {
  findLastLoggedMealOfType,
  findSameAsLastTimeCandidate,
  formatFirstTwoDishes,
  MAX_FAVOURITES
} from "../lib/quickLog.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { computeTargets } from "../lib/targets.js";
import { applyMealItemsUpdate } from "../lib/undo.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { formatWaterTotal, getWaterForDay, WATER_GLASS_ML } from "../lib/water.js";
import { computeTargetDiff } from "../pages/pagesHelpers.js";
import {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG
} from "../../../data/limits.js";
import { findDishSpec } from "../../../data/dishesTable.js";
import { findUsualWeight } from "../../../data/usualWeights.js";
import { applyAutoRememberedPrepToItems, tagTranscriptPrepSpecificity } from "../lib/dishFollowUp.js";

const MEAL_PLURALS = Object.freeze({
  breakfast: "breakfasts",
  lunch: "lunches",
  snacks: "snacks",
  dinner: "dinners"
});

const GOAL_CANONICAL = Object.freeze({
  lose: "lose",
  cut: "lose",
  maintain: "maintain",
  recomp: "maintain",
  gain: "gain",
  lean_bulk: "gain"
});

const ACTIVITY_CANONICAL = Object.freeze({
  sitting: "sitting",
  sedentary: "sitting",
  walking: "walking",
  light: "walking",
  moderate: "walking",
  sport: "sport",
  active: "sport",
  very_active: "sport"
});

function capitalizeWord(word) {
  const s = String(word || "").trim();
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function resolveTargetDayKey(rawDay, todayKey, tomorrowKey, defaultDayKey = todayKey) {
  if (typeof rawDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawDay.trim())) {
    return rawDay.trim();
  }
  if (rawDay === "tomorrow") return tomorrowKey;
  if (rawDay === "yesterday") return shiftDayKey(todayKey, -1);
  if (rawDay === "today") return todayKey;
  if (!rawDay) return defaultDayKey || todayKey;
  return resolveDayToken(rawDay, todayKey) || defaultDayKey || todayKey;
}

function getDayWord(dayKey, todayKey, tomorrowKey) {
  if (dayKey === todayKey) return "today";
  if (dayKey === tomorrowKey) return "tomorrow";
  if (dayKey === shiftDayKey(todayKey, -1)) return "yesterday";
  return capitalizeWord(getWeekdayName(dayKey));
}

export function formatNamedDayLabel(dayKey, todayKey, tomorrowKey) {
  const wd = capitalizeWord(getWeekdayName(dayKey));
  if (dayKey === todayKey) return `Today (${wd})`;
  if (dayKey === tomorrowKey) return `Tomorrow (${wd})`;
  if (dayKey === shiftDayKey(todayKey, -1)) return `Yesterday (${wd})`;
  return `${wd}, ${formatShortDate(dayKey)}`;
}

function joinListWithAnd(list) {
  if (list.length <= 1) return list[0] || "";
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

function canonicalDishKey(itemOrName) {
  const raw = typeof itemOrName === "string"
    ? itemOrName
    : itemOrName?.item || itemOrName?.dish || itemOrName?.name || "";
  const spec = findDishSpec(raw);
  if (spec?.dish) return cleanDishName(spec.dish);
  return cleanDishName(raw);
}

function isCountableUnit(unit) {
  const u = String(unit || "").trim().toLowerCase();
  return u === "pieces" || u === "piece" || u === "slice" || u === "slices";
}

function normalizeMergeUnit(rawUnit) {
  return normalizePortionUnit(rawUnit);
}

function portionTypeToUnit(portionType) {
  switch (String(portionType || "").trim().toLowerCase()) {
    case "katori":
      return "katori";
    case "cup":
      return "cup";
    case "glass":
      return "glass";
    case "tbsp":
      return "tablespoon";
    case "handful":
      return "handful";
    case "grams":
      return "grams";
    default:
      return "";
  }
}

function unitToPortionType(unit) {
  switch (unit) {
    case "pieces":
    case "slice":
      return "countable";
    case "katori":
      return "katori";
    case "cup":
      return "cup";
    case "glass":
      return "glass";
    case "tablespoon":
      return "tbsp";
    case "teaspoon":
      return "tsp";
    case "plate":
      return "plate";
    case "handful":
      return "handful";
    case "grams":
      return "grams";
    default:
      return null;
  }
}

function getUnitGrams(unit, spec) {
  const norm = normalizePortionUnit(unit);
  if (norm === "grams" || norm === "ml") return 1;
  if (spec && normalizePortionUnit(spec.unit) === norm && Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0) {
    return spec.gramsPerUnit;
  }
  return getGramsPerUnit(spec?.dish || "", norm);
}

function isUnitCompatible(rawUnit, mergedUnit) {
  const norm = normalizeMergeUnit(rawUnit);
  if (!norm) return true;
  return norm === mergedUnit || (isCountableUnit(norm) && isCountableUnit(mergedUnit));
}

function deriveQtyInMergedUnit(item, mergedUnit, unitGrams) {
  const rawUnit = normalizeMergeUnit(item?.unit);
  const countable = isCountableUnit(mergedUnit);
  const compatible = isUnitCompatible(rawUnit, mergedUnit);
  const rawGrams = Number(item?.grams);
  if (mergedUnit === "grams" || mergedUnit === "ml") {
    if (Number.isFinite(rawGrams) && rawGrams > 0) {
      return round1(rawGrams);
    }
    const rawQty = Number(item?.quantity);
    if (compatible && Number.isFinite(rawQty) && rawQty > 0) {
      return round1(rawQty);
    }
    return 1;
  }
  const rawQty = Number(item?.quantity);
  if (compatible && Number.isFinite(rawQty) && rawQty > 0) {
    return rawQty;
  }
  const rawCount = Number(item?.count);
  if (countable && Number.isFinite(rawCount) && rawCount > 0) {
    return rawCount;
  }
  if (Number.isFinite(rawGrams) && rawGrams > 0 && unitGrams > 0) {
    return round1(rawGrams / unitGrams);
  }
  return 1;
}

/**
 * Merge newly added meal items into existing meal items so the same dish
 * (e.g. "Chapati" 3 + "roti" 2) becomes ONE line with summed amount & nutrition.
 * A merged line always keeps the unit from the dish table when available.
 * @param {Array<object>} existingItems
 * @param {Array<object>} addedItems
 * @returns {Array<object>}
 */
export function mergeMealItems(existingItems = [], addedItems = []) {
  const result = (Array.isArray(existingItems) ? existingItems : []).map((it) => ({ ...it }));
  for (const incoming of Array.isArray(addedItems) ? addedItems : []) {
    if (!incoming || typeof incoming !== "object") continue;
    if (incoming.lookupStatus === "loading" || incoming.lookupStatus === "failed") {
      result.push({ ...incoming });
      continue;
    }
    const inKey = canonicalDishKey(incoming);
    if (!inKey) continue;
    const matchIdx = result.findIndex(
      (ex) => ex && ex.lookupStatus !== "loading" && ex.lookupStatus !== "failed" && canonicalDishKey(ex) === inKey
    );
    if (matchIdx === -1) {
      result.push({ ...incoming });
      continue;
    }
    const existing = result[matchIdx];
    const spec =
      lookupDishPortion(existing.item || existing.dish || existing.name || "") ||
      lookupDishPortion(incoming.item || incoming.dish || incoming.name || "");
    const exUnit = normalizeMergeUnit(existing.unit) || portionTypeToUnit(existing.portionType);
    const inUnit = normalizeMergeUnit(incoming.unit) || portionTypeToUnit(incoming.portionType);
    const NATURAL_KEEP_UNITS = new Set(["packet", "small_packet", "bottle", "can", "bar", "scoop", "slice", "ml", "plate", "bowl"]);
    const explicitNatural = NATURAL_KEEP_UNITS.has(inUnit)
      ? inUnit
      : NATURAL_KEEP_UNITS.has(exUnit)
        ? exUnit
        : exUnit === "grams" && inUnit === "grams"
          ? "grams"
          : "";
    const mergedUnit = explicitNatural || spec?.unit || exUnit || inUnit || "katori";
    const countable = isCountableUnit(mergedUnit);
    const unitGrams = getUnitGrams(mergedUnit, spec);
    const exQty = deriveQtyInMergedUnit(existing, mergedUnit, unitGrams);
    const inQty = deriveQtyInMergedUnit(incoming, mergedUnit, unitGrams);
    const summedGrams = Math.round((Number(existing.grams) || 0) + (Number(incoming.grams) || 0));
    const unitsCompatible =
      isUnitCompatible(existing.unit, mergedUnit) && isUnitCompatible(incoming.unit, mergedUnit);
    const nextQty =
      mergedUnit === "grams" || mergedUnit === "ml"
        ? summedGrams > 0
          ? summedGrams
          : round1(exQty + inQty)
        : unitsCompatible
          ? round1(exQty + inQty)
          : summedGrams > 0 && unitGrams > 0
            ? round1(summedGrams / unitGrams)
            : round1(exQty + inQty);
    const mergedPortionType = unitToPortionType(mergedUnit) || existing.portionType;
    const hasLow = Number.isFinite(Number(existing.low)) && Number.isFinite(Number(incoming.low));
    const hasHigh = Number.isFinite(Number(existing.high)) && Number.isFinite(Number(incoming.high));
    result[matchIdx] = {
      ...existing,
      unit: mergedUnit,
      portionType: mergedPortionType,
      quantity: nextQty,
      count: countable ? Math.max(1, Math.round(nextQty)) : 1,
      grams: summedGrams > 0 ? summedGrams : existing.grams,
      baseGrams: summedGrams > 0 ? summedGrams : existing.baseGrams,
      ...(hasLow ? { low: Math.round(Number(existing.low) + Number(incoming.low)) } : {}),
      ...(hasHigh ? { high: Math.round(Number(existing.high) + Number(incoming.high)) } : {}),
      gramsPerPiece: countable ? (spec?.gramsPerUnit || existing.gramsPerPiece || 40) : null,
      kcal: Math.round((Number(existing.kcal) || 0) + (Number(incoming.kcal) || 0)),
      protein: round1((Number(existing.protein) || 0) + (Number(incoming.protein) || 0)),
      carbs: round1((Number(existing.carbs) || 0) + (Number(incoming.carbs) || 0)),
      fat: round1((Number(existing.fat) || 0) + (Number(incoming.fat) || 0))
    };
  }
  return result;
}

/**
 * Compute effective daily targets from the user's profile.
 */
export function computeEffectiveTodayTargets(latestState) {
  const baseTargets = latestState?.profile ? computeTargets(latestState.profile) : null;
  if (!baseTargets?.valid) return null;
  return baseTargets;
}

/**
 * Build the strictly allowlisted non-PII command context sent to POST /api/command.
 */
export function buildCommandContextForState({
  latestState,
  todayKey,
  activeMealType,
  mealPickedByUser = false,
  currentPage = "home",
  selectedDayKey = "",
  hasDraft = false,
  draftMealType = "",
  now = new Date()
}) {
  const dayMealsNow = getMealsForLogicalDay(latestState.meals, todayKey);
  const effTargets = computeEffectiveTodayTargets(latestState, todayKey);
  const menuDayNow = findMenuDayForDate(latestState.menu, todayKey);
  const menuDishes = menuDayNow
    ? MEAL_TYPES.flatMap((slot) =>
        (menuDayNow.meals?.[slot] || []).map((entry) =>
          typeof entry === "string" ? entry : entry?.dish || ""
        )
      ).filter(Boolean)
    : [];
  return buildCommandContext(
    {
      menuDishes,
      favourites: latestState.favourites || [],
      todayMeals: dayMealsNow,
      targets: effTargets,
      day: todayKey,
      activeMealType,
      mealPickedByUser: Boolean(mealPickedByUser),
      currentPage,
      selectedDayKey: selectedDayKey || todayKey,
      hasDraft: Boolean(hasDraft),
      draftMealType: draftMealType || undefined
    },
    effTargets,
    now
  );
}

/**
 * Build the full map of action executor handlers for the command bar agent.
 * Every handler reads fresh state via `stateRef.current` and returns strictly
 * truthful outcomes (`ok: false` when nothing changed or data is missing,
 * `showLogged: true` ONLY when a meal with real items was saved or edited).
 */
export function createAgentHandlers({
  stateRef,
  todayKey,
  tomorrowKey,
  screenDayKey = "",
  activeMealType,
  lastActionUndoRef,
  appendMealWithNotice,
  persistState,
  setActiveMealType,
  setSelectedDayKey,
  setActiveAddBite,
  setWaterToast,
  handleAtePlannedHome,
  handleLogFavourite,
  handleSameAsLastTime,
  handleUpdateMeal,
  handleAddWater,
  handleUndoWater,
  handleSaveFavourite,
  navigateAgentPage,
  handleSavePlanForDate,
  handleGenerateTomorrowPlan,
  handleGenerateTodayPlan,
  handleGeneratePlanForDate,
  handleSaveProfileFromYou,
  handleUpdatePreferences,
  handleRemoveFavourite,
  handleUpdatePlanMealItems,
  handleUpdateMenu,
  handleDeleteMeals,
  handleSetWaterMl,
  handleSkipMeal,
  handleSkipDay,
  handleUndoLastAction,
  handleUpdateCanteen,
  onTargetChanged,
  onOpenMealDraft,
  onCancelDraftOpen,
  onFinishMealDraft,
  onDiscardMealDraft,
  onSaveDraftChanges,
  onUpdateMealDraftItem,
  resolveProductFn = null,
  fetchImpl = globalThis.fetch,
  isOffline = false
}) {
  const getLatest = () => stateRef.current || {};
  const startDraftLookups = (items) => {
    if (!Array.isArray(items) || !items.some((it) => it?.lookupStatus === "loading")) {
      return null;
    }
    return resolvePendingDraftItems(items, {
      resolveProductFn,
      fetchImpl,
      deviceId: getLatest().deviceId || "",
      isOffline,
      onItemResolved: (itemId, resolvedItem) => {
        persistState((prev) => {
          const draft = prev?.mealDraft;
          if (!draft || !Array.isArray(draft.items)) return prev;
          if (!draft.items.some((it) => it?.id === itemId)) return prev;
          return {
            ...prev,
            mealDraft: {
              ...draft,
              items: draft.items.map((it) => (it?.id === itemId ? resolvedItem : it))
            }
          };
        });
        if (typeof onUpdateMealDraftItem === "function") {
          onUpdateMealDraftItem(itemId, resolvedItem);
        }
      }
    });
  };
  const defaultDayKey =
    typeof screenDayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(screenDayKey.trim())
      ? screenDayKey.trim()
      : todayKey;
  const resolveActionDay = (args) =>
    resolveTargetDayKey(args?.resolvedDayKey || args?.day, todayKey, tomorrowKey, defaultDayKey);

  const buildNothingLoggedResponse = ({ dayKey, mealType, suggestedItems = [] }) => {
    const targetMeal = mealType || activeMealType || getDefaultMealType(new Date());
    const hasItems = Array.isArray(suggestedItems) && suggestedItems.length > 0;
    return {
      ok: false,
      showLogged: false,
      code: "nothing_logged",
      heading: "Nothing is logged yet.",
      reason: "Want to add it?",
      primaryButton: hasItems
        ? {
            label: "Add",
            actionType: "open_draft_add",
            draftArgs: {
              mealType: targetMeal,
              day: dayKey,
              resolvedDayKey: dayKey,
              items: suggestedItems
            }
          }
        : {
            label: "Add",
            actionType: "open_camera",
            mealType: targetMeal,
            dayKey
          }
    };
  };

  return {
    async open_draft_check(action) {
      const latestForMem = getLatest();
      const items = buildDraftItemsFromAction(action, {
        dishMemory: latestForMem.dishMemory,
        allergies: latestForMem.preferences?.allergies || [],
        transcript: action.transcript || ""
      });
      if (items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "No valid food items were found to log."
        };
      }
      const dayKey = resolveActionDay(action.args);
      const mealType = action.args?.mealType || (hasExplicitMealType(action.transcript || "") ? inferMealTypeFromClockAndText(action.transcript || "", new Date()) : undefined);
      if (typeof onOpenMealDraft === "function") {
        const prevDraft = latestForMem.mealDraft || null;
        onOpenMealDraft({
          mealType,
          dayKey,
          source: "text",
          items
        });
        const lookupPromise = startDraftLookups(items);
        const undo = () => {
          persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
          if (typeof onCancelDraftOpen === "function") onCancelDraftOpen();
        };
        return {
          ok: true,
          showLogged: false,
          openedDraft: true,
          dismiss: true,
          mealType: mealType || activeMealType || getDefaultMealType(new Date()),
          dayKey,
          items,
          ...(lookupPromise ? { lookupPromise } : {}),
          undoToken: { kind: "restore_draft", undo }
        };
      }
      return {
        ok: false,
        showLogged: false,
        heading: "Could not open check screen.",
        reason: "Try adding the item manually."
      };
    },

    async log_meal(action) {
      const latestForMem = getLatest();
      let items = buildDraftItemsFromAction(action, {
        dishMemory: latestForMem.dishMemory,
        allergies: latestForMem.preferences?.allergies || [],
        transcript: action.transcript || ""
      });
      if (items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "No valid food items were found to log."
        };
      }
      const resolvedDayKey = resolveActionDay(action.args);
      const explicitMealType = action.args?.mealType || (hasExplicitMealType(action.transcript || "") ? inferMealTypeFromClockAndText(action.transcript || "", new Date()) : undefined);
      if (typeof onOpenMealDraft === "function") {
        const prevDraft = latestForMem.mealDraft || null;
        onOpenMealDraft({
          mealType: explicitMealType,
          dayKey: resolvedDayKey,
          source: action.source || "text",
          items
        });
        const lookupPromise = startDraftLookups(items);
        const undo = () => {
          persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
          if (typeof onCancelDraftOpen === "function") onCancelDraftOpen();
        };
        return {
          ok: true,
          openedDraft: true,
          dismiss: true,
          showLogged: false,
          mealType: explicitMealType || activeMealType || getDefaultMealType(new Date()),
          dayKey: resolvedDayKey,
          items,
          ...(lookupPromise ? { lookupPromise } : {}),
          undoToken: { kind: "restore_draft", undo }
        };
      }
      if (items.some((it) => it?.lookupStatus === "loading")) {
        items = await resolvePendingDraftItems(items, {
          resolveProductFn,
          fetchImpl,
          deviceId: latestForMem.deviceId || "",
          isOffline
        });
      }
      if (items.some((it) => it?.lookupStatus === "failed")) {
        return {
          ok: false,
          showLogged: false,
          heading: "Couldn't look this up.",
          reason: LOOKUP_FAILED_TEXT
        };
      }
      const dayKey = resolvedDayKey;
      const mealType =
        explicitMealType ||
        inferMealTypeFromClockAndText(action.transcript || "", new Date()) ||
        activeMealType ||
        getDefaultMealType(new Date());
      const newMeal = {
        id: generateUuidV4(),
        mealType,
        timestamp: Date.now(),
        dayKey,
        items
      };
      appendMealWithNotice(newMeal, { offerUndo: false });
      setActiveMealType(mealType);
      const undo = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== newMeal.id)
        }));
      };
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(mealType)} logged`,
        meal: newMeal,
        totals: calculateMealTotals(items),
        undoToken: { kind: "add_meal", id: newMeal.id, mealId: newMeal.id, undo }
      };
    },

    async log_planned_meal(action) {
      const latest = getLatest();
      const dayKey = resolveActionDay(action.args);
      const mealType =
        action.args?.mealType ||
        inferMealTypeFromClockAndText(action.transcript || "", new Date()) ||
        activeMealType ||
        getDefaultMealType(new Date());
      const mealLabel = getMealLabel(mealType).toLowerCase();
      const plan = latest.plansByDate?.[dayKey] || null;
      const planned = Array.isArray(plan?.meals?.[mealType]) ? plan.meals[mealType] : [];
      if (planned.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: `Nothing planned for ${mealLabel}.`,
          reason: "Make a plan from the menu first, or log what you ate."
        };
      }
      const beforeIds = new Set((latest.meals || []).map((m) => m.id));
      handleAtePlannedHome(mealType, planned);
      const added = (getLatest().meals || []).find((m) => !beforeIds.has(m.id));
      if (!added || !Array.isArray(added.items) || added.items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: `${getMealLabel(mealType)} is already logged.`,
          reason: "Use the camera or bar to log something else."
        };
      }
      const undo = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== added.id)
        }));
        setActiveAddBite(null);
      };
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(added.mealType)} logged`,
        meal: added,
        totals: calculateMealTotals(added.items),
        mealType: added.mealType,
        items: added.items,
        undoToken: { kind: "add_meal", id: added.id, mealId: added.id, undo }
      };
    },

    async log_favourite(action) {
      const latest = getLatest();
      const favs = Array.isArray(latest.favourites) ? latest.favourites : [];
      const mealType = action.args?.mealType || activeMealType || getDefaultMealType(new Date());
      const mealLabel = getMealLabel(mealType).toLowerCase();
      const mealPlural = MEAL_PLURALS[mealType] || `${mealLabel}s`;

      if (favs.length === 0) {
        const lastMeal = findLastLoggedMealOfType(latest.meals, mealType);
        const lastSummary = lastMeal ? formatFirstTwoDishes(lastMeal.items) || `Last ${mealLabel}` : "";
        return {
          ok: false,
          showLogged: false,
          code: "no_favourites",
          heading: "You have no favourites yet.",
          reason: lastMeal
            ? `Log your last ${mealLabel} instead?`
            : "Save a meal as a favourite after logging it, and this logs it in one tap.",
          fallbackMeal: lastMeal || null,
          clarify: lastMeal
            ? {
                question: "You have no favourites yet.",
                note: `Your last ${mealLabel}. Tap to log it.`,
                options: [
                  {
                    label: lastSummary,
                    mealType,
                    action: {
                      id: `repeat-${lastMeal.id}`,
                      type: "repeat_meal",
                      tier: "do",
                      args: {
                        sourceDay: lastMeal.dayKey || todayKey,
                        mealType,
                        sourceMealId: lastMeal.id
                      }
                    }
                  }
                ]
              }
            : null
        };
      }

      const rawName = String(action.args?.name || action.args?.favouriteName || "").trim();
      const favIdArg = action.args?.favouriteId ? String(action.args.favouriteId).trim() : "";
      let matches = [];

      if (favIdArg) {
        const hit = favs.find((f) => f?.id === favIdArg);
        if (hit) matches = [hit];
      } else if (isGenericUsualName(rawName)) {
        const bySlot = favs.filter((f) => f?.mealType === mealType);
        matches = bySlot.length > 0 ? bySlot : favs;
      } else {
        const needle = rawName.toLowerCase();
        matches = favs.filter((f) => {
          if (String(f?.name || "").toLowerCase().includes(needle)) return true;
          return (f?.items || []).some((it) => dishMatchesNeedle(it?.item || it?.dish || it?.name, needle));
        });
      }

      if (matches.length >= 2) {
        const allSameSlot = matches.every((f) => f?.mealType === mealType);
        const countWord = matches.length === 2 ? "two" : String(matches.length);
        return {
          ok: false,
          showLogged: false,
          code: "multiple_favourites",
          heading: "Which one?",
          reason: "Tap one to log it.",
          clarify: {
            question: "Which one?",
            note: `Your ${countWord} saved ${allSameSlot ? mealPlural : "meals"}. Tap one to log it.`,
            options: matches.slice(0, 5).map((f) => ({
              label: formatFirstTwoDishes(f.items) || f.name,
              favouriteId: f.id,
              mealType: f.mealType || mealType,
              action: {
                id: `fav-${f.id}`,
                type: "log_favourite",
                tier: "do",
                args: {
                  favouriteId: f.id,
                  name: f.name,
                  mealType: f.mealType || mealType
                }
              }
            }))
          }
        };
      }

      if (matches.length === 0) {
        return {
          ok: false,
          showLogged: false,
          code: "favourite_not_found",
          heading: `No favourite matching \u201C${rawName}\u201D.`,
          reason: "Check your saved favourites or save a meal first."
        };
      }

      const fav = matches[0];
      if (!Array.isArray(fav.items) || fav.items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "That favourite has no food items saved."
        };
      }

      const targetDayKey = resolveActionDay(action.args);
      const targetMealType = action.args?.mealType || fav.mealType || mealType;
      const beforeIds = new Set((latest.meals || []).map((m) => m.id));
      handleLogFavourite(fav, targetMealType, targetDayKey);
      const added = (getLatest().meals || []).find((m) => !beforeIds.has(m.id));
      if (!added || !Array.isArray(added.items) || added.items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "Could not log that favourite right now."
        };
      }
      setActiveMealType(added.mealType);
      const undo = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== added.id)
        }));
      };
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(added.mealType)} logged`,
        meal: added,
        totals: calculateMealTotals(added.items),
        favourite: fav,
        undoToken: { kind: "add_meal", id: added.id, mealId: added.id, undo }
      };
    },

    async repeat_meal(action) {
      const latest = getLatest();
      const mealType = action.args?.mealType || activeMealType || getDefaultMealType(new Date());
      const mealLabel = getMealLabel(mealType).toLowerCase();
      let candidate = null;
      if (action.args?.sourceMealId) {
        candidate = (latest.meals || []).find((m) => m?.id === action.args.sourceMealId) || null;
      }
      if (!candidate && action.args?.resolvedDayKey && action.args.resolvedDayKey !== todayKey) {
        const dayMatches = getMealsForLogicalDay(latest.meals, action.args.resolvedDayKey)
          .filter((m) => !action.args?.mealType || m.mealType === action.args.mealType)
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        candidate = dayMatches[0] || null;
      }
      if (!candidate) {
        candidate = findSameAsLastTimeCandidate(latest.meals, mealType, todayKey)?.meal || null;
      }
      if (!candidate || !Array.isArray(candidate.items) || candidate.items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: `No previous ${mealLabel} found.`,
          reason: "Log a meal first so I can repeat it later."
        };
      }
      const beforeIds = new Set((latest.meals || []).map((m) => m.id));
      const targetMealType = action.args?.targetMealType || mealType;
      const targetDayKey = resolveTargetDayKey(
        action.args?.targetDayKey || action.args?.targetDay || action.args?.resolvedDayKey || action.args?.day,
        todayKey,
        tomorrowKey,
        defaultDayKey
      );
      if (typeof handleSameAsLastTime === "function") {
        handleSameAsLastTime(targetMealType, candidate, targetDayKey);
      }
      const added = (getLatest().meals || []).find((m) => !beforeIds.has(m.id));
      if (!added || !Array.isArray(added.items) || added.items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "Could not repeat that meal right now."
        };
      }
      let finalMeal = added;
      if (typeof action.args?.extraItem === "string" && action.args.extraItem.trim()) {
        const extraName = action.args.extraItem.trim();
        const extraQty = Number(action.args.extraCount) || 1;
        const computed = computeDishNutrition(extraName, extraQty);
        const extraNorm = normalizeAnalyzedItem(
          {
            item: formatDishName(extraName),
            quantity: computed.quantity,
            unit: computed.unit,
            count: isCountableUnit(computed.unit) ? Math.max(1, Math.round(computed.quantity)) : 1,
            grams: computed.grams,
            kcal: computed.kcal,
            protein: computed.protein,
            carbs: computed.carbs,
            fat: computed.fat,
            per100g: computed.per100g
          },
          generateUuidV4()
        );
        const merged = mergeMealItems(added.items, [extraNorm]);
        finalMeal = { ...added, items: merged };
        handleUpdateMeal(finalMeal);
      }
      setActiveMealType(finalMeal.mealType);
      const undo = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== finalMeal.id)
        }));
      };
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(finalMeal.mealType)} logged`,
        meal: finalMeal,
        totals: calculateMealTotals(finalMeal.items),
        undoToken: { kind: "add_meal", id: finalMeal.id, mealId: finalMeal.id, undo }
      };
    },

    async edit_logged_item(action) {
      const latest = getLatest();
      const dayKey = resolveActionDay(action.args);
      const dayWord = getDayWord(dayKey, todayKey, tomorrowKey);
      const dayMeals = getMealsForLogicalDay(latest.meals, dayKey).sort(
        (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
      );

      const dishArg = String(action.args?.dish || action.args?.item || "").trim();
      const explicitMealType =
        action.transcript && !hasExplicitMealType(action.transcript)
          ? null
          : action.args?.mealType || null;
      const replaceMeal = action.args?.replaceMeal === true;
      const qtyRaw = action.args?.quantity ?? action.args?.count;
      const qty = qtyRaw !== undefined ? Number(qtyRaw) : NaN;
      const gramsArg = action.args?.grams !== undefined ? Number(action.args.grams) : NaN;
      const unitArg = typeof action.args?.unit === "string" ? action.args.unit : undefined;

      if (dayMeals.length === 0) {
        const suggestedItems = dishArg
          ? buildDraftItemsFromAction(
              {
                args: {
                  dish: dishArg,
                  quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
                  ...(unitArg ? { unit: unitArg } : {}),
                  ...(Number.isFinite(gramsArg) && gramsArg > 0 ? { grams: Math.round(gramsArg) } : {})
                },
                transcript: action.transcript || ""
              },
              {
                dishMemory: latest.dishMemory,
                allergies: latest.preferences?.allergies || [],
                transcript: action.transcript || ""
              }
            )
          : [];
        return buildNothingLoggedResponse({ dayKey, mealType: explicitMealType, suggestedItems });
      }

      const pool = explicitMealType
        ? dayMeals.filter((m) => m.mealType === explicitMealType)
        : dayMeals;

      if (explicitMealType && pool.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: `No ${getMealLabel(explicitMealType).toLowerCase()} logged ${dayWord}.`,
          reason: "Nothing was changed."
        };
      }

      if (!(Number.isFinite(gramsArg) && gramsArg > 0) && !(Number.isFinite(qty) && qty > 0)) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing changed.",
          reason: "Say the new amount you want."
        };
      }

      if (replaceMeal && pool[0] && dishArg) {
        const targetMeal = pool[0];
        const prevMeal = targetMeal;
        let built = buildDraftItemsFromAction(
          {
            args: {
              dish: dishArg,
              quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
              ...(unitArg ? { unit: unitArg } : {}),
              ...(Number.isFinite(gramsArg) && gramsArg > 0 ? { grams: Math.round(gramsArg) } : {})
            },
            transcript: action.transcript || ""
          },
          {
            dishMemory: latest.dishMemory,
            allergies: latest.preferences?.allergies || [],
            transcript: action.transcript || ""
          }
        );
        if (built.some((it) => it?.lookupStatus === "loading")) {
          built = await resolvePendingDraftItems(built, {
            resolveProductFn,
            fetchImpl,
            deviceId: latest.deviceId || "",
            isOffline
          });
        }
        if (built.length === 0 || built.some((it) => it?.lookupStatus === "failed")) {
          return {
            ok: false,
            showLogged: false,
            heading: "Couldn't look this up.",
            reason: LOOKUP_FAILED_TEXT
          };
        }
        const newItem = built[0];
        const nextMeal = { ...targetMeal, items: [newItem] };
        handleUpdateMeal(nextMeal);
        setActiveMealType(targetMeal.mealType);
        lastActionUndoRef.current = () => handleUpdateMeal(prevMeal);
        return {
          ok: true,
          showLogged: true,
          edited: true,
          title: `${getMealLabel(targetMeal.mealType)} changed`,
          message: `Changed ${getMealLabel(targetMeal.mealType).toLowerCase()} to ${formatCleanPortion(newItem)} ${formatDishName(dishArg)}.`,
          meal: nextMeal,
          totals: calculateMealTotals(nextMeal.items),
          undoToken: { kind: "restore_meal", meal: prevMeal, undo: () => handleUpdateMeal(prevMeal) }
        };
      }

      const meal = dishArg
        ? pool.find((m) => (m.items || []).some((it) => dishMatchesNeedle(it?.item || it?.dish || it?.name, dishArg)))
        : pool[0];

      if (!meal) {
        const scopeLabel = explicitMealType
          ? getMealLabel(explicitMealType).toLowerCase()
          : `your logged meals ${dayWord}`;
        return {
          ok: false,
          showLogged: false,
          heading: `${formatDishName(dishArg || "That dish")} isn\u2019t in ${scopeLabel}.`,
          reason: "Nothing was changed."
        };
      }

      let matched = false;
      const changes = [];
      const updatedItems = (meal.items || []).map((it) => {
        const itemName = String(it.item || it.dish || it.name || "").trim();
        if (matched || !dishMatchesNeedle(itemName, dishArg)) return it;
        matched = true;
        const oldAmount = formatCleanPortion(it);
        let nextItem = it;
        if (unitArg === "small_packet") {
          nextItem = applyPackSizeToItem(it, getPricePackGramsForItem(it, 10), { preferSmallUnit: true });
        } else if (Number.isFinite(gramsArg) && gramsArg > 0) {
          if (isPackagedFoodForSizePicker(it)) {
            nextItem = applyPackSizeToItem(it, Math.round(gramsArg), { customGrams: true });
          } else {
            const per100g = it.per100g || lookupDishPortion(itemName)?.per100g;
            const factor = per100g ? gramsArg / 100 : gramsArg / (Number(it.grams) || gramsArg);
            const resolvedUnit = unitArg || it.unit || lookupDishPortion(itemName)?.unit;
            const isCountable = resolvedUnit === "pieces" || resolvedUnit === "slice";
            nextItem = {
              ...it,
              grams: Math.round(gramsArg),
              kcal: per100g ? Math.round(factor * per100g.kcal) : Math.round((Number(it.kcal) || 0) * factor),
              protein: per100g ? Math.round(factor * (per100g.protein || 0) * 10) / 10 : Math.round((Number(it.protein) || 0) * factor * 10) / 10,
              carbs: per100g ? Math.round(factor * (per100g.carbs || 0) * 10) / 10 : Math.round((Number(it.carbs) || 0) * factor * 10) / 10,
              fat: per100g ? Math.round(factor * (per100g.fat || 0) * 10) / 10 : Math.round((Number(it.fat) || 0) * factor * 10) / 10
            };
            if (Number.isFinite(qty) && qty > 0) {
              nextItem.quantity = qty;
              nextItem.unit = resolvedUnit;
              if (isCountable) nextItem.count = qty < 1 ? 1 : Math.round(qty);
            }
          }
        } else {
          const computed = computeDishNutrition(
            itemName,
            qty,
            unitArg || it.unit,
            it.per100g
          );
          const isCountable = computed.unit === "pieces" || computed.unit === "slice";
          nextItem = {
            ...it,
            count: isCountable ? (qty < 1 ? 1 : Math.round(qty)) : it.count || 1,
            quantity: qty,
            unit: computed.unit,
            grams: Math.round(computed.grams),
            kcal: computed.kcal,
            protein: computed.protein,
            carbs: computed.carbs,
            fat: computed.fat
          };
        }
        const newAmount = formatCleanPortion(nextItem);
        const sameGrams = Math.round(Number(it.grams) || 0) === Math.round(Number(nextItem.grams) || 0);
        const unchanged =
          Number.isFinite(gramsArg) && gramsArg > 0
            ? sameGrams
            : oldAmount === newAmount || sameGrams;
        changes.push({
          item: formatDishName(itemName),
          oldAmount,
          newAmount,
          unchanged
        });
        return nextItem;
      });

      if (!matched || changes.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: `${formatDishName(dishArg)} isn\u2019t in ${getMealLabel(meal.mealType).toLowerCase()}.`,
          reason: "Nothing was changed."
        };
      }

      if (changes[0].unchanged) {
        return {
          ok: false,
          showLogged: false,
          heading: `${changes[0].item} is already ${changes[0].newAmount}.`,
          reason: "Nothing changed."
        };
      }

      const prevMeal = meal;
      const nextMeal = { ...meal, items: updatedItems };
      handleUpdateMeal(nextMeal);
      setActiveMealType(meal.mealType);
      const undo = () => handleUpdateMeal(prevMeal);
      lastActionUndoRef.current = undo;

      const totals = calculateMealTotals(updatedItems);
      return {
        ok: true,
        showLogged: true,
        edited: true,
        title: `${getMealLabel(meal.mealType)} changed`,
        message: `${changes[0].item}: ${changes[0].oldAmount} \u2192 ${changes[0].newAmount}.`,
        changes,
        meal: nextMeal,
        totals,
        undoToken: { kind: "restore_meal", id: meal.id, meal: prevMeal, undo }
      };
    },

    async move_meal(action) {
      const latest = getLatest();
      const toMealType = action.args?.toMealType || action.args?.mealType;
      if (!toMealType || !MEAL_TYPES.includes(toMealType)) {
        return { ok: false, showLogged: false, heading: "Nothing moved.", reason: "Pick a valid meal slot." };
      }
      const fromDayKey = resolveTargetDayKey(action.args?.fromDay || action.args?.resolvedDayKey || action.args?.day, todayKey, tomorrowKey, defaultDayKey);
      const toDayKey = resolveActionDay(action.args);
      const pool = getMealsForLogicalDay(latest.meals, fromDayKey).sort(
        (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
      );
      const target = action.args?.fromMealType
        ? pool.find((m) => m.mealType === action.args.fromMealType)
        : pool[0];
      if (!target) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing to move.",
          reason: "No matching logged meal was found."
        };
      }
      if (target.mealType === toMealType && (target.dayKey || fromDayKey) === toDayKey) {
        return {
          ok: false,
          showLogged: false,
          heading: `Already in ${getMealLabel(toMealType).toLowerCase()}.`,
          reason: "Nothing changed."
        };
      }
      const prevMeal = target;
      const nextMeal = { ...target, mealType: toMealType, dayKey: toDayKey };
      handleUpdateMeal(nextMeal);
      setActiveMealType(toMealType);
      const undo = () => handleUpdateMeal(prevMeal);
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        heading: `Moved to ${getMealLabel(toMealType).toLowerCase()}.`,
        message: `${formatFirstTwoDishes(target.items) || "Meal"} moved from ${getMealLabel(prevMeal.mealType).toLowerCase()} to ${getMealLabel(toMealType).toLowerCase()}.`,
        meal: nextMeal,
        undoToken: { kind: "restore_meal", id: prevMeal.id, meal: prevMeal, undo }
      };
    },

    async add_water(action) {
      const latest = getLatest();
      const rawMl = Number(action.args?.amountMl ?? action.args?.ml);
      if (!Number.isFinite(rawMl) || rawMl < 50 || rawMl > 5000) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing added.",
          reason: "Enter a water amount between 50 and 5,000 ml."
        };
      }
      const ml = Math.round(rawMl);
      const dayKey = resolveActionDay(action.args);
      const prevTotal = getWaterForDay(latest.waterByDate, dayKey);
      handleAddWater(dayKey, ml);
      const totalMl = prevTotal + ml;
      if (dayKey === todayKey) {
        setWaterToast({ addedMl: ml, totalMl });
      }
      const undo = () => {
        if (typeof handleSetWaterMl === "function") {
          handleSetWaterMl(dayKey, prevTotal);
        } else {
          handleUndoWater(dayKey);
        }
        setWaterToast(null);
      };
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        inlineToast: dayKey === todayKey,
        addedMl: ml,
        totalMl,
        dayKey,
        heading: "Water added",
        message: `${formatWaterTotal(ml)} added. ${formatWaterTotal(totalMl)} ${getDayWord(dayKey, todayKey, tomorrowKey)}.`,
        undoToken: { kind: "set_water", dayKey, ml: prevTotal, undo }
      };
    },

    async save_favourite(action) {
      const latest = getLatest();
      const dayKey = resolveActionDay(action.args);
      const pool = action.args?.mealType
        ? getMealsForLogicalDay(latest.meals, dayKey).filter((m) => m.mealType === action.args.mealType)
        : (latest.meals || []);
      const meal = [...pool].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0] || null;
      if (!meal || !Array.isArray(meal.items) || meal.items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing to save.",
          reason: "Log a meal first, then save it as a favourite."
        };
      }
      const favs = Array.isArray(latest.favourites) ? latest.favourites : [];
      if (favs.length >= MAX_FAVOURITES) {
        return {
          ok: false,
          showLogged: false,
          heading: "Favourites list is full.",
          reason: `You can save up to ${MAX_FAVOURITES} favourites. Remove one first.`
        };
      }
      const favId = generateUuidV4();
      const favName = String(action.args?.name || `${getMealLabel(meal.mealType)} meal`).trim().slice(0, 80);
      const favourite = {
        id: favId,
        name: favName,
        mealType: meal.mealType,
        items: meal.items
      };
      handleSaveFavourite(favourite);
      const undo = () => handleRemoveFavourite(favId);
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        saved: true,
        heading: "Saved to favourites",
        message: `\u201C${favName}\u201D is saved for quick logging.`,
        favourite,
        undoToken: { kind: "remove_favourite", id: favId, undo }
      };
    },

    async open_page(action) {
      const page = resolveCanonicalPage(action.args?.page);
      if (!page) {
        return {
          ok: false,
          showLogged: false,
          heading: "Page not found.",
          reason: `Can\u2019t open \u201C${action.args?.page || ""}\u201D.`
        };
      }
      const extra = {};
      if (action.args?.section) extra.section = action.args.section;
      if (action.args?.dayKey || action.args?.resolvedDayKey || action.args?.day) {
        extra.dayKey = resolveTargetDayKey(
          action.args?.dayKey || action.args?.resolvedDayKey || action.args?.day,
          todayKey,
          tomorrowKey,
          defaultDayKey
        );
      }
      if (action.args?.mealType && MEAL_TYPES.includes(action.args.mealType)) {
        extra.mealType = action.args.mealType;
        setActiveMealType(action.args.mealType);
      }
      navigateAgentPage(page, extra);
      return {
        ok: true,
        showLogged: false,
        navigated: true,
        dismiss: true,
        page,
        ...extra
      };
    },

    async open_sensitive_page(action) {
      const page = action.args?.page;
      if (!page) {
        return { ok: false, showLogged: false, reason: "Missing page." };
      }
      navigateAgentPage(page);
      return {
        ok: true,
        showLogged: false,
        navigated: true,
        dismiss: true,
        page
      };
    },

    async add_item_to_logged_meal(action) {
      const latest = getLatest();
      let normalized = buildDraftItemsFromAction(action, {
        dishMemory: latest.dishMemory,
        allergies: latest.preferences?.allergies || [],
        transcript: action.transcript || ""
      });
      if (normalized.length === 0) {
        return { ok: false, showLogged: false, heading: "Nothing added.", reason: "Say which dish to add." };
      }
      const dayKey = resolveActionDay(action.args);
      const dayMeals = getMealsForLogicalDay(latest.meals, dayKey).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      const namedSlot = detectExplicitMealName(action.transcript || "");
      const slot =
        namedSlot ||
        action.args?.mealType ||
        (/\blast\s+meal\b/i.test(action.transcript || "") ? null : activeMealType) ||
        null;
      const target = slot
        ? dayMeals.find((m) => m.mealType === slot)
        : dayMeals[0];
      if (!target) {
        const targetMealType = slot || activeMealType || getDefaultMealType(new Date());
        if (typeof onOpenMealDraft === "function") {
          const prevDraft = latest.mealDraft || null;
          onOpenMealDraft({
            mealType: targetMealType,
            dayKey,
            source: "text",
            items: normalized
          });
          const lookupPromise = startDraftLookups(normalized);
          const undo = () => {
            persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
            if (typeof onCancelDraftOpen === "function") onCancelDraftOpen();
          };
          return {
            ok: true,
            openedDraft: true,
            dismiss: true,
            showLogged: false,
            mealType: targetMealType,
            dayKey,
            items: normalized,
            ...(lookupPromise ? { lookupPromise } : {}),
            undoToken: { kind: "restore_draft", undo }
          };
        }
        return {
          ok: false,
          showLogged: false,
          heading: "No logged meal found.",
          reason: slot
            ? `No ${getMealLabel(slot).toLowerCase()} logged ${getDayWord(dayKey, todayKey, tomorrowKey)}.`
            : "Log a meal first before adding to it."
        };
      }
      if (normalized.some((it) => it?.lookupStatus === "loading")) {
        normalized = await resolvePendingDraftItems(normalized, {
          resolveProductFn,
          fetchImpl,
          deviceId: latest.deviceId || "",
          isOffline
        });
      }
      if (normalized.some((it) => it?.lookupStatus === "failed")) {
        return {
          ok: false,
          showLogged: false,
          heading: "Couldn't look this up.",
          reason: LOOKUP_FAILED_TEXT
        };
      }
      const prevMeal = target;
      const mergedItems = mergeMealItems(target.items || [], normalized);
      const nextMeal = { ...target, items: mergedItems };
      handleUpdateMeal(nextMeal);
      setActiveMealType(target.mealType);
      const addedLabel = normalized.map((it) => formatDishName(it.item)).join(", ");
      const undo = () => handleUpdateMeal(prevMeal);
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: true,
        edited: true,
        title: `${getMealLabel(target.mealType)} updated`,
        message: `Added ${addedLabel} to ${getMealLabel(target.mealType).toLowerCase()}.`,
        meal: nextMeal,
        totals: calculateMealTotals(nextMeal.items),
        undoToken: { kind: "restore_meal", meal: prevMeal, undo }
      };
    },

    async remove_item_from_logged_meal(action) {
      const latest = getLatest();
      const rawDish = String(action.args?.dish || action.args?.item || "").trim();
      if (!rawDish) {
        return { ok: false, showLogged: false, heading: "Nothing removed.", reason: "Say which dish to remove." };
      }
      const dayKey = resolveActionDay(action.args);
      const explicitMealType =
        action.transcript && !hasExplicitMealType(action.transcript)
          ? null
          : action.args?.mealType || null;
      const dayMeals = getMealsForLogicalDay(latest.meals, dayKey).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      if (dayMeals.length === 0) {
        return buildNothingLoggedResponse({ dayKey, mealType: explicitMealType, suggestedItems: [] });
      }
      const pool = explicitMealType ? dayMeals.filter((m) => m.mealType === explicitMealType) : dayMeals;
      const target = pool.find((m) => (m.items || []).some((it) => dishMatchesNeedle(it?.item || it?.dish || it?.name, rawDish)));
      if (!target) {
        return {
          ok: false,
          showLogged: false,
          heading: `${formatDishName(rawDish)} not found.`,
          reason: "Nothing was removed."
        };
      }
      let removed = false;
      const nextItems = (target.items || []).filter((it) => {
        if (!removed && dishMatchesNeedle(it?.item || it?.dish || it?.name, rawDish)) {
          removed = true;
          return false;
        }
        return true;
      });
      const prevMeal = target;
      const applied = applyMealItemsUpdate(latest.meals, target.id, nextItems);
      persistState((prev) => ({ ...prev, meals: applied.nextMeals }));
      const undo = () =>
        persistState((prev) => {
          const exists = prev.meals.some((m) => m.id === prevMeal.id);
          return exists
            ? { ...prev, meals: prev.meals.map((m) => (m.id === prevMeal.id ? prevMeal : m)) }
            : { ...prev, meals: [prevMeal, ...prev.meals] };
        });
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: !applied.deleted,
        edited: !applied.deleted,
        deletedMeal: Boolean(applied.deleted),
        title: applied.deleted ? `${getMealLabel(target.mealType)} deleted` : `${getMealLabel(target.mealType)} updated`,
        message: applied.deleted
          ? `Removed ${formatDishName(rawDish)}. That was the last dish, so the meal was removed.`
          : `Removed ${formatDishName(rawDish)} from ${getMealLabel(target.mealType).toLowerCase()}.`,
        meal: applied.deleted ? null : { ...target, items: nextItems },
        totals: calculateMealTotals(nextItems),
        undoToken: { kind: "restore_meal", meal: prevMeal, undo }
      };
    },

    async rename_logged_item(action) {
      const latest = getLatest();
      const fromDish = String(action.args?.oldItem || action.args?.fromDish || action.args?.oldDish || "").trim();
      const toDish = String(action.args?.newItem || action.args?.toDish || action.args?.newDish || "").trim();
      if (!fromDish || !toDish) {
        return { ok: false, showLogged: false, heading: "Nothing renamed.", reason: "Say the old and new dish names." };
      }
      const dayKey = resolveActionDay(action.args);
      const explicitMealType =
        action.transcript && !hasExplicitMealType(action.transcript)
          ? null
          : action.args?.mealType || null;
      const dayMeals = getMealsForLogicalDay(latest.meals, dayKey).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      if (dayMeals.length === 0) {
        const suggestedItems = buildDraftItemsFromAction(
          {
            args: { dish: toDish, quantity: 1 },
            transcript: action.transcript || ""
          },
          {
            dishMemory: latest.dishMemory,
            allergies: latest.preferences?.allergies || [],
            transcript: action.transcript || ""
          }
        );
        return buildNothingLoggedResponse({ dayKey, mealType: explicitMealType, suggestedItems });
      }
      const pool = explicitMealType ? dayMeals.filter((m) => m.mealType === explicitMealType) : dayMeals;
      const target = pool.find((m) => (m.items || []).some((it) => dishMatchesNeedle(it?.item || it?.dish || it?.name, fromDish)));
      if (!target) {
        return {
          ok: false,
          showLogged: false,
          heading: `${formatDishName(fromDish)} not found.`,
          reason: "Nothing was renamed."
        };
      }
      let renamed = false;
      const nextItems = [];
      for (const it of (target.items || [])) {
        if (renamed || !dishMatchesNeedle(it?.item || it?.dish || it?.name, fromDish)) {
          nextItems.push(it);
          continue;
        }
        renamed = true;
        const resolved = await resolveRenamedItem(it, toDish, {
          preResolved: action.nutrition || null,
          resolveProductFn,
          fetchImpl,
          deviceId: latest.deviceId || "",
          isOffline
        });
        nextItems.push(resolved);
      }
      const prevMeal = target;
      const nextMeal = { ...target, items: nextItems };
      handleUpdateMeal(nextMeal);
      const undo = () => handleUpdateMeal(prevMeal);
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: true,
        edited: true,
        title: `${getMealLabel(target.mealType)} updated`,
        message: `Renamed ${formatDishName(fromDish)} to ${formatDishName(toDish)}.`,
        meal: nextMeal,
        totals: calculateMealTotals(nextItems),
        undoToken: { kind: "restore_meal", meal: prevMeal, undo }
      };
    },

    async draft_step_item(action) {
      const latest = getLatest();
      const draft = latest.mealDraft;
      if (!draft || !Array.isArray(draft.items) || draft.items.length === 0) {
        return { ok: false, showLogged: false, heading: "No waiting meal.", reason: "Take a photo or log a meal first." };
      }
      const dishArg = String(action.args?.dish || action.args?.item || "").trim();
      const direction = action.args?.op || action.args?.direction || "up";
      const targetQty = action.args?.quantity ?? action.args?.count;
      const targetGrams = action.args?.grams;
      const prevDraft = draft;
      let changed = false;
      const nextItems = draft.items
        .map((it) => {
          if (changed || !dishMatchesNeedle(it?.item || it?.dish || it?.name, dishArg)) return it;
          changed = true;
          const unit = action.args?.unit || it.unit || lookupDishPortion(it.item)?.unit || "katori";
          if (direction === "set" && Number.isFinite(Number(targetQty)) && Number(targetQty) > 0) {
            const qty = Number(targetQty);
            const c = computeDishNutrition(it.item, qty, unit, it.per100g);
            return {
              ...it,
              quantity: c.quantity,
              unit: c.unit,
              count: isCountableUnit(c.unit) ? Math.max(1, Math.round(c.quantity)) : it.count || 1,
              grams: c.grams,
              kcal: c.kcal,
              protein: c.protein,
              carbs: c.carbs,
              fat: c.fat
            };
          }
          if (direction === "set" && Number.isFinite(Number(targetGrams)) && Number(targetGrams) > 0) {
            const g = Math.round(Number(targetGrams));
            if (isPackagedFoodForSizePicker(it)) {
              return applyPackSizeToItem(it, g, { customGrams: true });
            }
            return applyCustomGramsToItem(it, g);
          }
          if (action.args?.unit === "small_packet") {
            return applyPackSizeToItem(it, getPricePackGramsForItem(it, 10), { preferSmallUnit: true });
          }
          const nextGrams = getNextSteppedGrams(it, direction === "down" ? -1 : 1);
          if (nextGrams <= 0) return null;
          const factor = (Number(it.grams) || nextGrams) > 0 ? nextGrams / (Number(it.grams) || nextGrams) : 1;
          return {
            ...it,
            grams: Math.round(nextGrams),
            kcal: Math.round((Number(it.kcal) || 0) * factor),
            protein: round1((Number(it.protein) || 0) * factor),
            carbs: round1((Number(it.carbs) || 0) * factor),
            fat: round1((Number(it.fat) || 0) * factor)
          };
        })
        .filter(Boolean);
      if (!changed) {
        return { ok: false, showLogged: false, heading: `${formatDishName(dishArg)} isn\u2019t in the draft.`, reason: "Nothing changed." };
      }
      persistState((prev) => ({
        ...prev,
        mealDraft: nextItems.length > 0 ? { ...draft, items: nextItems } : null
      }));
      const undo = () => persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
      lastActionUndoRef.current = undo;
      return { ok: true, showLogged: false, heading: "Draft updated", message: `Updated ${formatDishName(dishArg)}.`, undoToken: { kind: "restore_draft", undo } };
    },

    async draft_add_item(action) {
      const latest = getLatest();
      const normalized = buildDraftItemsFromAction(action, {
        dishMemory: latest.dishMemory,
        allergies: latest.preferences?.allergies || [],
        transcript: action.transcript || ""
      });
      if (normalized.length === 0) return { ok: false, showLogged: false, heading: "Nothing added.", reason: "Say which dish to add." };
      const prevDraft = latest.mealDraft || null;
      const allowReplace = !isExplicitAddNewLineUtterance(action.transcript || "");
      const mergeOrReplace = (existingList, incomingList) => {
        if (!allowReplace) return mergeMealItems(existingList, incomingList);
        const working = (Array.isArray(existingList) ? existingList : []).map((it) => ({ ...it }));
        const rest = [];
        for (const inc of incomingList) {
          const incHasBrand = Boolean(inc?.brand || inc?.brandResolved || inc?.nutritionSource === "open-food-facts");
          const matchIdx = incHasBrand
            ? working.findIndex(
                (ex) =>
                  ex &&
                  !ex.brandResolved &&
                  !ex.brand &&
                  (ex.needsBrandChoice === true || ex.nutritionSource === "typical-value") &&
                  areSamePackagedKind(ex, inc)
              )
            : -1;
          if (matchIdx >= 0) {
            const ex = working[matchIdx];
            working[matchIdx] = normalizeAnalyzedItem(
              applyProductToItem(ex, {
                id: inc.productId || inc.id || null,
                name: inc.item || inc.name || "",
                displayName: inc.displayName || inc.item || inc.name || "",
                brand: inc.brand || "",
                per100g: inc.per100g || ex.per100g,
                unit: inc.unit || ex.unit || "packet",
                gramsPerUnit: inc.packGrams || inc.gramsPerPiece || ex.packGrams || 50,
                packGrams: inc.packGrams ?? ex.packGrams ?? null,
                packSizesG: Array.isArray(inc.packSizesG) ? inc.packSizesG : [],
                allergens: Array.isArray(inc.allergens) ? inc.allergens : [],
                allergensKnown: Boolean(inc.allergensKnown),
                nutritionSource: inc.nutritionSource || "open-food-facts",
                category: inc.category || ex.category || "",
                form: inc.form || ex.form || "",
                shapeRecipe: inc.shapeRecipe || ex.shapeRecipe || null
              }),
              ex.id || generateUuidV4()
            );
          } else {
            rest.push(inc);
          }
        }
        return rest.length > 0 ? mergeMealItems(working, rest) : working;
      };
      const nextDraft = prevDraft
        ? { ...prevDraft, items: mergeOrReplace(prevDraft.items || [], normalized) }
        : { id: generateUuidV4(), mealType: activeMealType, dayKey: todayKey, source: "text", items: normalized, createdAt: Date.now() };
      persistState((prev) => ({ ...prev, mealDraft: nextDraft }));
      const openCheck = typeof onOpenMealDraft === "function";
      if (openCheck) {
        onOpenMealDraft({
          draftId: nextDraft.id,
          mealType: nextDraft.mealType,
          dayKey: nextDraft.dayKey,
          source: nextDraft.source || "text",
          items: nextDraft.items
        });
      }
      const lookupPromise = startDraftLookups(normalized);
      const undo = () => {
        persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
        if (!prevDraft && typeof onCancelDraftOpen === "function") onCancelDraftOpen();
      };
      lastActionUndoRef.current = undo;
      const addedLabel = normalized.map((it) => it.item).join(", ");
      return {
        ok: true,
        showLogged: false,
        openedDraft: openCheck,
        addedToDraft: true,
        dismiss: openCheck,
        mealType: nextDraft.mealType,
        dayKey: nextDraft.dayKey,
        items: nextDraft.items,
        ...(lookupPromise ? { lookupPromise } : {}),
        heading: "Added to draft",
        message: `Added ${addedLabel}.`,
        undoToken: { kind: "restore_draft", undo }
      };
    },

    async draft_remove_item(action) {
      const latest = getLatest();
      const draft = latest.mealDraft;
      const dishArg = String(action.args?.dish || action.args?.item || "").trim();
      if (!draft || !Array.isArray(draft.items)) {
        return { ok: false, showLogged: false, heading: "No waiting meal.", reason: "Nothing to remove." };
      }
      let removed = false;
      const nextItems = draft.items.filter((it) => {
        if (!removed && dishMatchesNeedle(it?.item || it?.dish || it?.name, dishArg)) {
          removed = true;
          return false;
        }
        return true;
      });
      if (!removed) {
        return { ok: false, showLogged: false, heading: `${formatDishName(dishArg)} not in draft.`, reason: "Nothing removed." };
      }
      const prevDraft = draft;
      persistState((prev) => ({ ...prev, mealDraft: nextItems.length > 0 ? { ...draft, items: nextItems } : null }));
      const undo = () => persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
      lastActionUndoRef.current = undo;
      return { ok: true, showLogged: false, heading: "Removed from draft", message: `Removed ${formatDishName(dishArg)}.`, undoToken: { kind: "restore_draft", undo } };
    },

    async draft_rename_item(action) {
      const latest = getLatest();
      const draft = latest.mealDraft;
      const fromDish = String(action.args?.oldItem || action.args?.fromDish || action.args?.oldDish || "").trim();
      const toDish = String(action.args?.newItem || action.args?.toDish || action.args?.newDish || "").trim();
      if (!draft || !Array.isArray(draft.items) || !fromDish || !toDish) {
        return { ok: false, showLogged: false, heading: "Nothing renamed.", reason: "No waiting meal to edit." };
      }
      let renamed = false;
      const nextItems = [];
      for (const it of draft.items) {
        if (renamed || !dishMatchesNeedle(it?.item || it?.dish || it?.name, fromDish)) {
          nextItems.push(it);
          continue;
        }
        renamed = true;
        const resolved = await resolveRenamedItem(it, toDish, {
          preResolved: action.nutrition || null,
          resolveProductFn,
          fetchImpl,
          deviceId: latest.deviceId || "",
          isOffline
        });
        nextItems.push(resolved);
      }
      if (!renamed) {
        return { ok: false, showLogged: false, heading: `${formatDishName(fromDish)} not in draft.`, reason: "Nothing changed." };
      }
      const prevDraft = draft;
      persistState((prev) => ({ ...prev, mealDraft: { ...draft, items: nextItems } }));
      const undo = () => persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
      lastActionUndoRef.current = undo;
      return { ok: true, showLogged: false, heading: "Draft updated", message: `Renamed ${formatDishName(fromDish)} to ${formatDishName(toDish)}.`, undoToken: { kind: "restore_draft", undo } };
    },

    async finish_draft() {
      const draft = getLatest().mealDraft;
      if (!draft) {
        return { ok: false, showLogged: false, heading: "No waiting meal.", reason: "Take a photo or tell me what you ate." };
      }
      onFinishMealDraft?.(draft);
      return { ok: true, showLogged: false, dismiss: true, openedDraft: true };
    },

    async discard_draft() {
      const prevDraft = getLatest().mealDraft || null;
      if (!prevDraft) {
        return { ok: false, showLogged: false, heading: "No waiting meal.", reason: "Nothing to discard." };
      }
      onDiscardMealDraft?.();
      const undo = () => persistState((prev) => ({ ...prev, mealDraft: prevDraft }));
      lastActionUndoRef.current = undo;
      return { ok: true, showLogged: false, heading: "Draft discarded", message: "The unlogged meal was cleared.", undoToken: { kind: "restore_draft", undo } };
    },

    async save_meal_changes() {
      if (typeof onSaveDraftChanges === "function") {
        onSaveDraftChanges();
      }
      return { ok: true, showLogged: false, dismiss: true, heading: "Changes saved" };
    },

    async skip_meal(action) {
      const dayKey = resolveActionDay(action.args);
      const mealType = action.args?.mealType || activeMealType || getDefaultMealType(new Date());
      const reason = action.args?.reason === "mess_closed" ? "mess_closed" : "skipped";
      if (typeof handleSkipMeal === "function") {
        handleSkipMeal(mealType, dayKey, reason);
      } else {
        persistState((prev) => ({
          ...prev,
          skippedMealsByDate: {
            ...(prev.skippedMealsByDate || {}),
            [dayKey]: {
              ...(prev.skippedMealsByDate?.[dayKey] || {}),
              [mealType]: { reason, timestamp: Date.now() }
            }
          }
        }));
      }
      const undo = () =>
        persistState((prev) => {
          const dayMap = { ...(prev.skippedMealsByDate?.[dayKey] || {}) };
          delete dayMap[mealType];
          return { ...prev, skippedMealsByDate: { ...(prev.skippedMealsByDate || {}), [dayKey]: dayMap } };
        });
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        heading: reason === "mess_closed" ? `${getMealLabel(mealType)} marked mess closed.` : `${getMealLabel(mealType)} skipped.`,
        message: `${formatNamedDayLabel(dayKey, todayKey, tomorrowKey)}: ${getMealLabel(mealType).toLowerCase()} marked as ${reason === "mess_closed" ? "mess closed" : "skipped"}. Nothing was deleted.`,
        undoToken: { kind: "undo_skip", dayKey, mealType, undo }
      };
    },

    async skip_day(action) {
      const dayKey = resolveActionDay(action.args);
      const reason = action.args?.reason === "skipped" ? "skipped" : "mess_closed";
      const prevDayMap = { ...(getLatest().skippedMealsByDate?.[dayKey] || {}) };
      if (typeof handleSkipDay === "function") {
        handleSkipDay(dayKey, reason);
      } else {
        const ts = Date.now();
        const nextDayMap = {};
        for (const slot of MEAL_TYPES) nextDayMap[slot] = { reason, timestamp: ts };
        persistState((prev) => ({
          ...prev,
          skippedMealsByDate: { ...(prev.skippedMealsByDate || {}), [dayKey]: nextDayMap }
        }));
      }
      const undo = () =>
        persistState((prev) => ({
          ...prev,
          skippedMealsByDate: { ...(prev.skippedMealsByDate || {}), [dayKey]: prevDayMap }
        }));
      lastActionUndoRef.current = undo;
      const dayLabel = formatNamedDayLabel(dayKey, todayKey, tomorrowKey);
      return {
        ok: true,
        showLogged: false,
        heading: `${dayLabel} marked as mess closed.`,
        message: "Nothing was deleted.",
        undoToken: { kind: "undo_skip_day", dayKey, undo }
      };
    },

    async remove_water(action) {
      const latest = getLatest();
      const dayKey = resolveActionDay(action.args);
      const prevMl = getWaterForDay(latest.waterByDate, dayKey);
      const rawMl = Number(action.args?.amountMl ?? action.args?.ml) || WATER_GLASS_ML;
      const nextMl = Math.max(0, prevMl - Math.round(rawMl));
      if (typeof handleSetWaterMl === "function") handleSetWaterMl(dayKey, nextMl);
      const undo = () => typeof handleSetWaterMl === "function" && handleSetWaterMl(dayKey, prevMl);
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        inlineToast: true,
        totalMl: nextMl,
        heading: "Water updated",
        message: `${formatWaterTotal(nextMl)} logged for ${getDayWord(dayKey, todayKey, tomorrowKey)}.`,
        undoToken: { kind: "set_water", dayKey, ml: prevMl, undo }
      };
    },

    async set_water(action) {
      const latest = getLatest();
      const dayKey = resolveActionDay(action.args);
      const prevMl = getWaterForDay(latest.waterByDate, dayKey);
      const rawMl = Number(action.args?.amountMl ?? action.args?.ml);
      if (!Number.isFinite(rawMl) || rawMl < 0 || rawMl > 10000) {
        return { ok: false, showLogged: false, heading: "Nothing changed.", reason: "Enter a water amount between 0 and 10 L." };
      }
      const nextMl = Math.round(rawMl);
      if (typeof handleSetWaterMl === "function") handleSetWaterMl(dayKey, nextMl);
      const undo = () => typeof handleSetWaterMl === "function" && handleSetWaterMl(dayKey, prevMl);
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        inlineToast: true,
        totalMl: nextMl,
        heading: "Water updated",
        message: `Water set to ${formatWaterTotal(nextMl)}.`,
        undoToken: { kind: "set_water", dayKey, ml: prevMl, undo }
      };
    },

    async undo_last_action() {
      if (typeof handleUndoLastAction === "function") {
        const didUndo = handleUndoLastAction();
        if (didUndo) {
          return { ok: true, showLogged: false, heading: "Undone", message: "Your last action was reversed." };
        }
      }
      if (typeof lastActionUndoRef.current === "function") {
        lastActionUndoRef.current();
        lastActionUndoRef.current = null;
        return { ok: true, showLogged: false, heading: "Undone", message: "Your last action was reversed." };
      }
      return { ok: false, showLogged: false, heading: "Nothing to undo.", reason: "Make a change first." };
    },

    async add_canteen_item(action) {
      const latest = getLatest();
      const name = String(action.args?.name || action.args?.dish || "").trim().slice(0, 80);
      if (!name) return { ok: false, showLogged: false, reason: "Missing item name." };
      const priceRupees = Number.isFinite(Number(action.args?.priceRupees)) ? Number(action.args.priceRupees) : null;
      const type = action.args?.type || "unknown";
      const prevCanteen = latest.canteen || { uploadedAt: Date.now(), items: [] };
      const existingIdx = (prevCanteen.items || []).findIndex(
        (it) => String(it?.name || "").toLowerCase().trim() === name.toLowerCase()
      );
      const nextItems = [...(prevCanteen.items || [])];
      if (existingIdx >= 0) {
        nextItems[existingIdx] = { ...nextItems[existingIdx], priceRupees, type };
      } else {
        nextItems.push({ id: generateUuidV4(), name: formatDishName(name), priceRupees, type });
      }
      const nextCanteen = { ...prevCanteen, uploadedAt: Date.now(), items: nextItems };
      if (typeof handleUpdateCanteen === "function") handleUpdateCanteen(nextCanteen);
      else persistState((prev) => ({ ...prev, canteen: nextCanteen }));
      const undo = () =>
        typeof handleUpdateCanteen === "function"
          ? handleUpdateCanteen(prevCanteen)
          : persistState((prev) => ({ ...prev, canteen: prevCanteen }));
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        heading: "Canteen updated",
        message: priceRupees !== null ? `Saved ${formatDishName(name)} at \u20B9${priceRupees}.` : `Saved ${formatDishName(name)}.`,
        undoToken: { kind: "restore_canteen", undo }
      };
    },

    async add_menu_dish(action) {
      const latest = getLatest();
      const dish = String(action.args?.dish || action.args?.name || "").trim().slice(0, 80);
      if (!dish) return { ok: false, showLogged: false, reason: "Missing dish name." };
      const dayKey = resolveActionDay(action.args);
      const weekday = getWeekdayName(dayKey);
      const slot = action.args?.mealType || activeMealType || "lunch";
      const prevMenu = latest.menu || { uploadedAt: Date.now(), days: [] };
      const days = [...(prevMenu.days || [])];
      let dIdx = days.findIndex((d) => String(d?.day || "").toLowerCase() === weekday);
      if (dIdx === -1) {
        days.push({ day: weekday, meals: { breakfast: [], lunch: [], snacks: [], dinner: [] } });
        dIdx = days.length - 1;
      }
      const targetDay = days[dIdx];
      const list = [...(targetDay.meals?.[slot] || [])];
      const already = list.some((e) => String(e?.dish || "").toLowerCase().trim() === dish.toLowerCase());
      if (!already) list.push({ id: generateUuidV4(), dish: formatDishName(dish), type: action.args?.type || "unknown" });
      days[dIdx] = { ...targetDay, meals: { ...(targetDay.meals || {}), [slot]: list } };
      const nextMenu = { ...prevMenu, days };
      handleUpdateMenu(nextMenu, { prevMenu, dayKey, slot });
      const undo = () => handleUpdateMenu(prevMenu, { prevMenu: nextMenu });
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        heading: "Menu updated",
        message: `Added ${formatDishName(dish)} to ${weekday} ${getMealLabel(slot).toLowerCase()}.`,
        undoToken: { kind: "restore_menu", undo }
      };
    },

    async remove_menu_dish(action) {
      const latest = getLatest();
      const rawDish = String(action.args?.dish || action.args?.name || "").trim();
      if (!rawDish || !latest.menu) return { ok: false, showLogged: false, reason: "Menu dish not found." };
      const prevMenu = latest.menu;
      const dayKeyFilter = action.args?.resolvedDayKey || action.args?.day ? resolveActionDay(action.args) : null;
      const weekdayFilter = dayKeyFilter ? getWeekdayName(dayKeyFilter) : null;
      const slotFilter = action.args?.mealType || null;
      let removedCount = 0;
      const updatedDays = (prevMenu.days || []).map((d) => {
        if (weekdayFilter && String(d?.day || "").toLowerCase() !== weekdayFilter && String(d?.day || "").toLowerCase() !== "any") {
          return d;
        }
        const nextMeals = {};
        for (const slot of MEAL_TYPES) {
          if (slotFilter && slot !== slotFilter) {
            nextMeals[slot] = d.meals?.[slot] || [];
            continue;
          }
          const orig = d.meals?.[slot] || [];
          const kept = orig.filter((e) => !dishMatchesNeedle(e?.dish || "", rawDish));
          removedCount += orig.length - kept.length;
          nextMeals[slot] = kept;
        }
        return { ...d, meals: nextMeals };
      });
      if (removedCount === 0) {
        return { ok: false, showLogged: false, reason: `Couldn\u2019t find \u201C${rawDish}\u201D on the mess menu.` };
      }
      const nextMenu = { ...prevMenu, days: updatedDays };
      handleUpdateMenu(nextMenu, { prevMenu });
      const undo = () => handleUpdateMenu(prevMenu, { prevMenu: nextMenu });
      lastActionUndoRef.current = undo;
      return {
        ok: true,
        showLogged: false,
        heading: "Menu updated",
        message: `Removed ${formatDishName(rawDish)} from the mess menu.`,
        undoToken: { kind: "restore_menu", undo }
      };
    },

    async swap_dish(action) {
      const latest = getLatest();
      const swap = resolvePlanSwap({
        plansByDate: latest.plansByDate,
        todayKey,
        tomorrowKey,
        menu: latest.menu,
        canteen: latest.canteen,
        diet: latest.profile?.diet || "nonveg",
        allergies: latest.preferences?.allergies || [],
        dislikes: latest.preferences?.dislikes || [],
        fromDish: action.args?.fromDish,
        toDish: action.args?.toDish,
        day: action.args?.resolvedDayKey || action.args?.day || defaultDayKey,
        mealType:
          action.transcript && !hasExplicitMealType(action.transcript)
            ? null
            : action.args?.mealType || null,
        requireMenuMatch: Boolean(latest.menu)
      });
      if (!swap?.ok || !swap.updatedPlan) {
        return {
          ok: false,
          showLogged: false,
          reason: swap?.reason || "Could not swap that dish.",
          swap
        };
      }
      handleSavePlanForDate(swap.targetDayKey, swap.updatedPlan);
      setSelectedDayKey(swap.targetDayKey);
      if (swap.mealType) setActiveMealType(swap.mealType);
      return { ok: true, showLogged: false, swap };
    },

    async add_dish_to_plan(action) {
      const latest = getLatest();
      const dishName = String(action.args?.dish || action.args?.name || "").trim();
      if (!dishName) return { ok: false, showLogged: false, reason: "Missing dish name." };
      const dayKey = resolveActionDay(action.args);
      const mealType = action.args?.mealType || activeMealType;
      const qty = Number(action.args?.quantity) || 1;
      const portion = lookupDishPortion(dishName);
      const allergensKnown = portion ? portion.allergensKnown !== false : false;
      const allergens = allergensKnown ? [...(portion?.allergens || [])] : [];
      const computed = computeDishNutrition(dishName, qty, action.args?.unit);
      const existing = Array.isArray(latest.plansByDate?.[dayKey]?.meals?.[mealType])
        ? latest.plansByDate[dayKey].meals[mealType]
        : [];
      const newItem = {
        dish: dishName,
        quantity: computed.quantity,
        unit: computed.unit,
        grams: computed.grams,
        kcal: computed.kcal,
        protein: computed.protein,
        carbs: computed.carbs,
        fat: computed.fat,
        per100g: computed.per100g,
        allergens,
        allergensKnown
      };
      handleUpdatePlanMealItems(dayKey, mealType, [...existing, newItem]);
      setSelectedDayKey(dayKey);
      setActiveMealType(mealType);
      return { ok: true, showLogged: false, item: newItem };
    },

    async remove_dish_from_plan(action) {
      const latest = getLatest();
      const rawDish = String(action.args?.dish || action.args?.name || "").trim();
      if (!rawDish) return { ok: false, showLogged: false, reason: "Missing dish name." };
      const dayKey = resolveActionDay(action.args);
      const mealType = action.args?.mealType || activeMealType;
      const existing = Array.isArray(latest.plansByDate?.[dayKey]?.meals?.[mealType])
        ? latest.plansByDate[dayKey].meals[mealType]
        : [];
      const nextItems = existing.filter(
        (it) => !dishMatchesNeedle(it?.dish || it?.item || it?.name || "", rawDish)
      );
      const removedCount = existing.length - nextItems.length;
      if (removedCount === 0) {
        return {
          ok: false,
          showLogged: false,
          reason: `${formatDishName(rawDish)} isn\u2019t in that plan.`
        };
      }
      handleUpdatePlanMealItems(dayKey, mealType, nextItems);
      setSelectedDayKey(dayKey);
      setActiveMealType(mealType);
      return { ok: true, showLogged: false, removedCount };
    },

    async edit_menu_dish(action) {
      const latest = getLatest();
      const oldRaw = String(action.args?.fromDish || action.args?.oldDish || action.args?.dish || "").trim();
      const oldName = oldRaw.toLowerCase();
      const newName = String(action.args?.toDish || action.args?.newDish || "").trim();
      if (!oldName || !newName || !latest.menu) {
        return { ok: false, showLogged: false, reason: "Menu dish not found." };
      }
      let updatedCount = 0;
      const updatedDays = (latest.menu.days || []).map((d) => {
        const nextMeals = {};
        for (const slot of MEAL_TYPES) {
          nextMeals[slot] = (d.meals?.[slot] || []).map((entry) => {
            if (String(entry?.dish || "").toLowerCase().trim() === oldName) {
              updatedCount += 1;
              return { ...entry, dish: newName };
            }
            return entry;
          });
        }
        return { ...d, meals: nextMeals };
      });
      if (updatedCount === 0) {
        return { ok: false, showLogged: false, reason: `Couldn\u2019t find \u201C${oldRaw}\u201D on the mess menu.` };
      }
      const nextMenu = { ...latest.menu, days: updatedDays };
      handleUpdateMenu(nextMenu, { prevMenu: latest.menu });
      return { ok: true, showLogged: false, fromDish: oldRaw, toDish: newName, updatedCount };
    },

    async rename_favourite(action) {
      const latest = getLatest();
      const oldRaw = String(action.args?.oldName || action.args?.fromName || action.args?.name || "").trim();
      const oldNeedle = oldRaw.toLowerCase();
      const newName = String(action.args?.newName || action.args?.toName || "").trim().slice(0, 80);
      if (!oldNeedle || !newName) {
        return { ok: false, showLogged: false, reason: "Missing favourite name." };
      }
      const match = (latest.favourites || []).find((f) =>
        String(f?.name || "").toLowerCase().includes(oldNeedle)
      );
      if (!match) {
        return { ok: false, showLogged: false, reason: `No favourite matching \u201C${oldRaw}\u201D.` };
      }
      persistState((prev) => ({
        ...prev,
        favourites: (prev.favourites || []).map((f) =>
          f?.id === match.id ? { ...f, name: newName } : f
        )
      }));
      return { ok: true, showLogged: false, newName };
    },

    async plan_day(action) {
      const latest = getLatest();
      const startDayKey = resolveActionDay(action.args);
      const count = Math.max(1, Math.min(7, Math.round(Number(action.args?.days ?? action.args?.daysAhead) || 1)));
      const style = String(action.args?.style || "").trim();
      const slotOnly = action.args?.mealType && MEAL_TYPES.includes(action.args.mealType) ? action.args.mealType : null;
      const excludeDishes = Array.isArray(action.args?.excludeDishes) ? action.args.excludeDishes : [];
      const mergedDislikes = normalizeDislikes([...(latest.preferences?.dislikes || []), ...excludeDishes]);
      const prefsOverride = {
        allergies: latest.preferences?.allergies || [],
        dislikes: mergedDislikes
      };
      const baseTargets = latest.profile ? computeTargets(latest.profile) : null;
      const targetsOverride =
        style === "high_protein" && baseTargets?.valid
          ? { ...baseTargets, protein: Math.round(baseTargets.protein * 1.15) }
          : style === "low_fat" && baseTargets?.valid
            ? { ...baseTargets, fat: Math.max(20, Math.round(baseTargets.fat * 0.75)) }
            : style === "high_carb" && baseTargets?.valid
              ? { ...baseTargets, carbs: Math.round(baseTargets.carbs * 1.15) }
              : undefined;
      const sumPlanMacro = (planObj, field) => {
        if (!planObj?.meals || typeof planObj.meals !== "object") return null;
        const allItems = MEAL_TYPES.flatMap((slot) => (Array.isArray(planObj.meals[slot]) ? planObj.meals[slot] : []));
        if (allItems.length === 0) return null;
        return calculateMealTotals(allItems)[field];
      };
      const rebalanceSlotForStyle = (slotItems, targetStyle) => {
        if (!Array.isArray(slotItems) || slotItems.length === 0) return slotItems;
        if (targetStyle === "low_fat") {
          // Scale down the highest-fat/low-protein-density item to cut fat while keeping the meal intact
          const indexed = slotItems.map((it, idx) => ({
            it,
            idx,
            fat: Number(it?.fat) || 0,
            protein: Number(it?.protein) || 0,
            density: (Number(it?.fat) || 0) / Math.max(1, Number(it?.protein) || 1)
          }));
          indexed.sort((a, b) => b.fat - a.fat || b.density - a.density);
          const victim = indexed[0];
          if (victim && victim.fat > 0) {
            return slotItems.map((it, idx) => {
              if (idx !== victim.idx) return it;
              const unit = normalizePortionUnit(it.unit || "katori");
              const factor = 0.5;
              if (unit === "grams" || unit === "ml") {
                const nextGrams = Math.max(getMinUnitQty(unit), Math.round((Number(it.grams) || 100) * factor));
                const macros = computeMacrosForGrams(it, nextGrams);
                return {
                  ...it,
                  unit,
                  quantity: nextGrams,
                  grams: nextGrams,
                  kcal: macros.kcal,
                  protein: macros.protein,
                  carbs: macros.carbs,
                  fat: macros.fat
                };
              }
              const nextQty = Math.max(getMinUnitQty(unit), round1((Number(it.quantity) || 1) * factor));
              const nextGrams = Math.max(5, Math.round(nextQty * getGramsPerUnit(it.dish || it.item || "", unit, it)));
              const macros = computeMacrosForGrams(it, nextGrams);
              return {
                ...it,
                unit,
                quantity: nextQty,
                count: isWholeStepUnit(unit) ? Math.max(1, Math.round(nextQty)) : it.count,
                grams: nextGrams,
                kcal: macros.kcal,
                protein: macros.protein,
                carbs: macros.carbs,
                fat: macros.fat
              };
            });
          }
        }
        if (targetStyle === "high_carb") {
          const indexed = slotItems.map((it, idx) => ({
            it,
            idx,
            carbs: Number(it?.carbs) || 0
          }));
          indexed.sort((a, b) => b.carbs - a.carbs);
          const best = indexed[0];
          if (best && best.carbs > 0) {
            return slotItems.map((it, idx) => {
              if (idx !== best.idx) return it;
              const unit = normalizePortionUnit(it.unit || "katori");
              const factor = 1.5;
              const nextQty = unit === "grams" || unit === "ml"
                ? Math.round((Number(it.grams) || Number(it.quantity) || 100) * factor)
                : round1((Number(it.quantity) || 1) * factor);
              const nextGrams = unit === "grams" || unit === "ml"
                ? nextQty
                : Math.round((Number(it.grams) || nextQty * getGramsPerUnit(it.dish || it.item || "", unit, it)) * factor);
              const macros = computeMacrosForGrams(it, nextGrams);
              const scaled = {
                ...it,
                unit,
                quantity: nextQty,
                count: isWholeStepUnit(unit) ? Math.max(1, Math.round(nextQty)) : it.count,
                grams: nextGrams,
                kcal: macros.kcal,
                protein: macros.protein,
                carbs: macros.carbs,
                fat: macros.fat
              };
              return clampItemToMealLimit(scaled).item;
            });
          }
        }
        return slotItems;
      };

      const plannedDays = [];
      const skippedDayNames = [];
      let menuMissing = 0;
      let proteinImproved = false;
      let proteinNote = "";
      let lastPlanTotals = null;

      for (let i = 0; i < count; i += 1) {
        const dk = shiftDayKey(startDayKey, i);
        const menuDay = latest.menu ? findMenuDayForDate(latest.menu, dk) : null;
        if (!menuDay) {
          menuMissing += 1;
          skippedDayNames.push(capitalizeWord(getWeekdayName(dk)));
          continue;
        }
        const prevPlan = latest.plansByDate?.[dk] || null;
        const oldProtein = sumPlanMacro(prevPlan, "protein");
        const oldSlotFat =
          slotOnly && Array.isArray(prevPlan?.meals?.[slotOnly])
            ? calculateMealTotals(prevPlan.meals[slotOnly]).fat
            : sumPlanMacro(prevPlan, "fat");
        let saved = null;
        const overrides = {
          preferencesOverride: prefsOverride,
          ...(targetsOverride ? { targetsOverride } : {}),
          ...(style ? { style, constraint: style } : {}),
          ...(slotOnly ? { mealType: slotOnly } : {})
        };
        if (dk === tomorrowKey && typeof handleGenerateTomorrowPlan === "function") {
          saved = await handleGenerateTomorrowPlan(overrides);
        } else if (dk === todayKey && typeof handleGenerateTodayPlan === "function") {
          saved = await handleGenerateTodayPlan(overrides);
        } else if (typeof handleGeneratePlanForDate === "function") {
          saved = await handleGeneratePlanForDate(dk, overrides);
        } else if (prevPlan) {
          const reconciled = reconcileTodayPlanWithMenuChange({
            todayPlan: prevPlan,
            prevMenu: latest.menu,
            nextMenu: latest.menu,
            todayKey: dk,
            prefs: { ...prefsOverride, diet: latest.profile?.diet || "nonveg" },
            targets: targetsOverride || (baseTargets?.valid ? baseTargets : null)
          });
          if (reconciled?.plan) {
            handleSavePlanForDate(dk, reconciled.plan);
            saved = reconciled.plan;
          }
        }
        if (saved !== null && saved !== false) {
          // If targeting a single meal slot (e.g. "dinners without paneer"), keep existing other slots
          if (slotOnly && prevPlan?.meals && saved && typeof saved === "object" && saved.meals?.[slotOnly]) {
            const nextSlotItems =
              style === "low_fat" || style === "high_carb"
                ? rebalanceSlotForStyle(saved.meals[slotOnly], style)
                : saved.meals[slotOnly];
            const mergedMeals = { ...prevPlan.meals, [slotOnly]: nextSlotItems };
            const allMergedItems = MEAL_TYPES.flatMap((s) => (Array.isArray(mergedMeals[s]) ? mergedMeals[s] : []));
            const mtTotals = calculateMealTotals(allMergedItems);
            const mergedPlan = {
              ...prevPlan,
              meals: mergedMeals,
              totals: {
                kcal: mtTotals.kcal,
                protein: mtTotals.protein,
                carbs: mtTotals.carbs,
                fat: mtTotals.fat
              }
            };
            handleSavePlanForDate(dk, mergedPlan);
            saved = mergedPlan;
          } else if ((style === "low_fat" || style === "high_carb") && saved && typeof saved === "object" && saved.meals) {
            const targetSlot =
              slotOnly ||
              MEAL_TYPES.find((s) => Array.isArray(saved.meals[s]) && saved.meals[s].length > 0) ||
              null;
            if (targetSlot && Array.isArray(saved.meals[targetSlot])) {
              const adjustedMeals = {
                ...saved.meals,
                [targetSlot]: rebalanceSlotForStyle(saved.meals[targetSlot], style)
              };
              const allItems = MEAL_TYPES.flatMap((s) => (Array.isArray(adjustedMeals[s]) ? adjustedMeals[s] : []));
              const mtTotals = calculateMealTotals(allItems);
              const adjustedPlan = {
                ...saved,
                meals: adjustedMeals,
                totals: {
                  kcal: mtTotals.kcal,
                  protein: mtTotals.protein,
                  carbs: mtTotals.carbs,
                  fat: mtTotals.fat
                }
              };
              handleSavePlanForDate(dk, adjustedPlan);
              saved = adjustedPlan;
            }
          }
          plannedDays.push(dk);
          if (saved && typeof saved === "object" && saved.meals) {
            const allSavedItems = MEAL_TYPES.flatMap((s) => (Array.isArray(saved.meals[s]) ? saved.meals[s] : []));
            if (allSavedItems.length > 0) {
              lastPlanTotals = calculateMealTotals(allSavedItems);
            }
          }
          if (style === "high_protein" && saved && typeof saved === "object") {
            const newProtein = sumPlanMacro(saved, "protein");
            if (oldProtein !== null && newProtein !== null) {
              if (newProtein > oldProtein) {
                proteinImproved = true;
                proteinNote = `Protein rose from ${oldProtein} g to ${newProtein} g.`;
              } else {
                proteinNote = `The menu for ${getDayWord(dk, todayKey, tomorrowKey)} couldn\u2019t raise protein above ${oldProtein} g.`;
              }
            }
          } else if (style === "low_fat" && saved && typeof saved === "object") {
            const newSlotFat =
              slotOnly && Array.isArray(saved.meals?.[slotOnly])
                ? calculateMealTotals(saved.meals[slotOnly]).fat
                : sumPlanMacro(saved, "fat");
            if (oldSlotFat !== null && newSlotFat !== null && newSlotFat < oldSlotFat) {
              proteinNote = `Fat dropped from ${oldSlotFat} g to ${newSlotFat} g${slotOnly ? ` for ${getMealLabel(slotOnly).toLowerCase()}` : ""}.`;
            } else {
              proteinNote = `Updated ${slotOnly ? getMealLabel(slotOnly).toLowerCase() : getDayWord(dk, todayKey, tomorrowKey)} with less fat.`;
            }
          } else if (style === "high_carb" && saved && typeof saved === "object") {
            const newSlotCarbs =
              slotOnly && Array.isArray(saved.meals?.[slotOnly])
                ? calculateMealTotals(saved.meals[slotOnly]).carbs
                : sumPlanMacro(saved, "carbs");
            proteinNote =
              newSlotCarbs !== null
                ? `Updated ${slotOnly ? getMealLabel(slotOnly).toLowerCase() : getDayWord(dk, todayKey, tomorrowKey)} with more carbs (${newSlotCarbs} g carbs).`
                : `Updated ${slotOnly ? getMealLabel(slotOnly).toLowerCase() : getDayWord(dk, todayKey, tomorrowKey)} with more carbs.`;
          }
        }
      }

      if (plannedDays.length === 0) {
        return {
          ok: false,
          showLogged: false,
          reason: menuMissing > 0 ? "No mess menu saved for those days." : "Could not build that plan right now."
        };
      }
      setSelectedDayKey(plannedDays[0]);
      if (slotOnly) setActiveMealType(slotOnly);
      const dayNames = plannedDays.map((dk) => capitalizeWord(getWeekdayName(dk)));
      const dayNamesJoined = joinListWithAnd(dayNames);
      const slotWord = slotOnly ? `${MEAL_PLURALS[slotOnly] || slotOnly}` : "plan";
      const exclPart = excludeDishes.length > 0 ? ` without ${joinListWithAnd(excludeDishes)}` : "";
      const skippedPart = skippedDayNames.length > 0 ? ` No menu saved for ${joinListWithAnd(skippedDayNames)}.` : "";
      const totalsSuffix =
        !slotOnly && plannedDays.length === 1 && lastPlanTotals
          ? ` ${formatAllFourMacrosLine(lastPlanTotals)}.`
          : "";
      const message =
        style === "high_protein"
          ? proteinNote || (proteinImproved ? `Updated ${dayNamesJoined} with more protein.` : `Updated ${slotWord} for ${dayNamesJoined} using the highest-protein options on the menu.`)
          : style === "low_fat" || style === "high_carb"
            ? proteinNote
            : `Planned ${slotWord}${exclPart} for ${dayNamesJoined}.${skippedPart}${totalsSuffix}`.trim();
      return {
        ok: true,
        showLogged: false,
        day: plannedDays[0],
        plannedDays,
        proteinImproved,
        message
      };
    },

    async set_goal(action) {
      const latest = getLatest();
      if (!latest.profile) {
        return { ok: false, showLogged: false, reason: "Set up your profile on the You page first." };
      }
      const rawGoal = action.args?.goal || action.args?.goalType || "";
      const goal = GOAL_CANONICAL[rawGoal] || null;
      if (!goal) {
        return { ok: false, showLogged: false, reason: "Pick lose, maintain, or gain." };
      }
      const check = computeTargets({ ...latest.profile, goal });
      if (!check?.valid) {
        return { ok: false, showLogged: false, reason: check?.error || "That goal cannot be set." };
      }
      handleSaveProfileFromYou({ ...latest.profile, goal });
      return { ok: true, showLogged: false, goal };
    },

    async set_diet(action) {
      const latest = getLatest();
      if (!latest.profile) {
        return { ok: false, showLogged: false, reason: "Set up your profile on the You page first." };
      }
      const diet = action.args?.diet;
      if (diet !== "veg" && diet !== "egg" && diet !== "nonveg") {
        return { ok: false, showLogged: false, reason: "Pick vegetarian, eggetarian, or non-vegetarian." };
      }
      handleSaveProfileFromYou({ ...latest.profile, diet });
      return { ok: true, showLogged: false, diet };
    },

    async set_activity(action) {
      const latest = getLatest();
      if (!latest.profile) {
        return { ok: false, showLogged: false, reason: "Set up your profile on the You page first." };
      }
      const activity = ACTIVITY_CANONICAL[action.args?.activity] || null;
      if (!activity) {
        return { ok: false, showLogged: false, reason: "Pick a valid activity level." };
      }
      handleSaveProfileFromYou({ ...latest.profile, activity });
      return { ok: true, showLogged: false, activity };
    },

    async add_dislike(action) {
      const latest = getLatest();
      const dish = String(action.args?.dish || action.args?.item || action.args?.value || "").trim();
      if (!dish) {
        return { ok: false, showLogged: false, reason: "Missing dish name." };
      }
      const next = normalizeDislikes([...(latest.preferences?.dislikes || []), dish]);
      handleUpdatePreferences({ ...(latest.preferences || {}), dislikes: next });
      return { ok: true, showLogged: false, dish };
    },

    async remove_dislike(action) {
      const latest = getLatest();
      const rawDish = String(action.args?.dish || action.args?.item || action.args?.value || "").trim();
      const needle = rawDish.toLowerCase();
      const current = latest.preferences?.dislikes || [];
      const next = current.filter((d) => String(d).toLowerCase() !== needle);
      if (next.length === current.length) {
        return {
          ok: false,
          showLogged: false,
          reason: `${formatDishName(rawDish)} isn\u2019t on your dislike list.`
        };
      }
      handleUpdatePreferences({ ...(latest.preferences || {}), dislikes: next });
      return { ok: true, showLogged: false, dish: rawDish };
    },

    async add_allergy(action) {
      const latest = getLatest();
      const val = action.value || action.args?.value;
      if (!val) return { ok: false, showLogged: false, reason: "Missing allergy name." };
      const next = normalizeAllergies([...(latest.preferences?.allergies || []), val]);
      handleUpdatePreferences({ ...(latest.preferences || {}), allergies: next });
      return { ok: true, showLogged: false, value: val };
    },

    async remove_allergy(action) {
      const latest = getLatest();
      const val = action.value || action.args?.value;
      const current = latest.preferences?.allergies || [];
      const next = current.filter((a) => a !== val);
      if (next.length === current.length) {
        return { ok: false, showLogged: false, reason: "That allergy isn\u2019t saved." };
      }
      handleUpdatePreferences({ ...(latest.preferences || {}), allergies: next });
      return { ok: true, showLogged: false, value: val };
    },

    async set_weight(action) {
      const latest = getLatest();
      const kg = Number(action.value ?? action.args?.value);
      if (!Number.isFinite(kg) || kg < WEIGHT_MIN_KG || kg > WEIGHT_MAX_KG) {
        return { ok: false, showLogged: false, reason: `Weight must be between ${WEIGHT_MIN_KG} and ${WEIGHT_MAX_KG} kg.` };
      }
      if (!latest.profile) {
        return { ok: false, showLogged: false, reason: "Set up your profile on the You page first." };
      }
      const prevTargets = computeTargets(latest.profile);
      const nextProfile = { ...latest.profile, weightKg: kg };
      const nextTargets = computeTargets(nextProfile);
      const diff = computeTargetDiff(prevTargets, nextTargets);
      handleSaveProfileFromYou(nextProfile, diff ? { targetDiff: diff } : undefined);
      if (diff && typeof onTargetChanged === "function") {
        onTargetChanged({ diff, message: diff.message });
      }
      return { ok: true, showLogged: false, kg, targetDiff: diff, message: diff?.message || `Weight updated to ${kg} kg.` };
    },

    async set_height(action) {
      const latest = getLatest();
      const cm = Number(action.value ?? action.args?.value);
      if (!Number.isFinite(cm) || cm < HEIGHT_MIN_CM || cm > HEIGHT_MAX_CM) {
        return { ok: false, showLogged: false, reason: `Height must be between ${HEIGHT_MIN_CM} and ${HEIGHT_MAX_CM} cm.` };
      }
      if (!latest.profile) {
        return { ok: false, showLogged: false, reason: "Set up your profile on the You page first." };
      }
      handleSaveProfileFromYou({ ...latest.profile, heightCm: cm });
      return { ok: true, showLogged: false, cm };
    },

    async set_age(action) {
      const latest = getLatest();
      const age = Math.round(Number(action.value ?? action.args?.value));
      if (!Number.isFinite(age) || age < AGE_MIN || age > AGE_MAX) {
        return { ok: false, showLogged: false, reason: `Age must be between ${AGE_MIN} and ${AGE_MAX}.` };
      }
      if (!latest.profile) {
        return { ok: false, showLogged: false, reason: "Set up your profile on the You page first." };
      }
      handleSaveProfileFromYou({ ...latest.profile, age });
      return { ok: true, showLogged: false, age };
    },

    async delete_meal(action) {
      const latest = getLatest();
      const existingIds = new Set((latest.meals || []).map((m) => m.id));
      const explicitIds = Array.isArray(action.mealIds)
        ? action.mealIds
        : Array.isArray(action.args?.mealIds)
          ? action.args.mealIds
          : action.args?.mealId
            ? [action.args.mealId]
            : [];
      const validExplicit = explicitIds.filter((id) => existingIds.has(id));
      if (validExplicit.length > 0) {
        handleDeleteMeals(validExplicit);
        return { ok: true, showLogged: false, deletedIds: validExplicit };
      }
      const targets = findMealsToDelete({
        meals: latest.meals,
        todayKey,
        day: action.args?.resolvedDayKey || action.args?.day || defaultDayKey,
        mealType: action.args?.mealType || activeMealType
      });
      if (targets.length > 0) {
        handleDeleteMeals([targets[0].id]);
        return { ok: true, showLogged: false, deletedIds: [targets[0].id] };
      }
      return { ok: false, showLogged: false, reason: "No matching meal found to delete.", deletedIds: [] };
    },

    async clear_day(action) {
      const latest = getLatest();
      const dayKey = resolveActionDay(action.args);
      const dayMeals = getMealsForLogicalDay(latest.meals, dayKey);
      if (dayMeals.length === 0) {
        return { ok: false, showLogged: false, reason: "No meals logged for that day.", deletedCount: 0 };
      }
      const removeIds = new Set(dayMeals.map((m) => m.id));
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.filter((m) => !removeIds.has(m.id))
      }));
      return { ok: true, showLogged: false, dayKey, deletedCount: dayMeals.length };
    },

    async delete_favourite(action) {
      const latest = getLatest();
      const needle = String(action.args?.name || "").toLowerCase().trim();
      const hit = (latest.favourites || []).find((f) =>
        String(f?.name || "").toLowerCase().includes(needle)
      );
      if (!hit?.id) {
        return {
          ok: false,
          showLogged: false,
          reason: needle
            ? `No favourite matching \u201C${action.args?.name}\u201D.`
            : "No favourites saved yet."
        };
      }
      handleRemoveFavourite(hit.id);
      return { ok: true, showLogged: false, favourite: hit };
    }
  };
}
