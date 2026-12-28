import { buildCommandContext } from "../agent/privacyGuard.js";
import { normalizeAllergies, normalizeDislikes } from "../lib/allergens.js";
import {
  computeDailyCalorieBalance,
  getWorkoutsForDay
} from "../lib/calorieBalance.js";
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
  getDefaultMealType,
  getMealLabel,
  MEAL_TYPES,
  shiftDayKey
} from "../lib/dayBoundary.js";
import { formatDishName } from "../lib/dishFormat.js";
import { calculateMealTotals, normalizeAnalyzedItem } from "../lib/nutrition.js";
import { findMenuDayForDate } from "../lib/planClient.js";
import { computeDishNutrition, lookupDishPortion } from "../lib/portions.js";
import {
  findLastLoggedMealOfType,
  findSameAsLastTimeCandidate,
  formatFirstTwoDishes,
  MAX_FAVOURITES
} from "../lib/quickLog.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { computeTargets } from "../lib/targets.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { formatWaterTotal } from "../lib/water.js";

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

function resolveTargetDayKey(rawDay, todayKey, tomorrowKey) {
  if (rawDay === "tomorrow") return tomorrowKey;
  if (rawDay === "yesterday") return shiftDayKey(todayKey, -1);
  if (typeof rawDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawDay)) return rawDay;
  return todayKey;
}

function getDayWord(dayKey, todayKey, tomorrowKey) {
  if (dayKey === todayKey) return "today";
  if (dayKey === tomorrowKey) return "tomorrow";
  if (dayKey === shiftDayKey(todayKey, -1)) return "yesterday";
  return dayKey;
}

/**
 * Compute workout-adjusted effective targets for today (zero mutation of base targets).
 */
export function computeEffectiveTodayTargets(latestState, todayKey) {
  const baseTargets = latestState?.profile ? computeTargets(latestState.profile) : null;
  if (!baseTargets?.valid) return null;
  const dayMealsNow = getMealsForLogicalDay(latestState.meals, todayKey);
  const bal = computeDailyCalorieBalance({
    targetsResult: baseTargets,
    dayMeals: dayMealsNow,
    dayWorkouts: getWorkoutsForDay(latestState.workoutLogs, todayKey),
    profile: latestState.profile
  });
  if (bal.workoutBurnKcal > 0 && bal.effectiveIntakeBudgetKcal > 0) {
    return { ...baseTargets, kcal: bal.effectiveIntakeBudgetKcal };
  }
  return baseTargets;
}

/**
 * Build the strictly allowlisted non-PII command context sent to POST /api/command.
 */
export function buildCommandContextForState({ latestState, todayKey, activeMealType, now = new Date() }) {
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
      activeMealType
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
  handleSaveWorkoutLog,
  handleDeleteWorkoutLog,
  handleSaveFavourite,
  handleSaveNote,
  navigateAgentPage,
  handleSavePlanForDate,
  handleGenerateTomorrowPlan,
  handleGenerateTodayPlan,
  handleSaveProfileFromYou,
  handleUpdatePreferences,
  handleSaveWeight,
  handleRemoveFavourite,
  handleUpdatePlanMealItems,
  handleUpdateMenu,
  handleDeleteMeals,
  onOpenMealDraft
}) {
  const getLatest = () => stateRef.current || {};

  return {
    async log_meal(action) {
      const rawItems = action.nutrition?.items || action.args?.items || [];
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "No food items were found to log."
        };
      }
      const normalized = normalizeUnquantifiedMealItems(rawItems, action.transcript || "");
      const items = normalized
        .filter((it) => it && typeof it === "object" && String(it.item || it.dish || it.name || "").trim())
        .map((it) => normalizeAnalyzedItem(it, generateUuidV4()));
      if (items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "No valid food items were found to log."
        };
      }
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
      const mealType = action.args?.mealType || activeMealType || getDefaultMealType(new Date());
      if (typeof onOpenMealDraft === "function") {
        onOpenMealDraft({
          mealType,
          dayKey,
          source: action.source || "text",
          items
        });
        return {
          ok: true,
          openedDraft: true,
          dismiss: true,
          showLogged: false,
          mealType,
          items
        };
      }
      const newMeal = {
        id: generateUuidV4(),
        mealType,
        timestamp: Date.now(),
        dayKey,
        items
      };
      appendMealWithNotice(newMeal, { offerUndo: false });
      setActiveMealType(mealType);
      lastActionUndoRef.current = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== newMeal.id)
        }));
      };
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(mealType)} logged`,
        meal: newMeal,
        totals: calculateMealTotals(items),
        undoToken: { kind: "delete_meal", id: newMeal.id }
      };
    },

    async log_planned_meal(action) {
      const latest = getLatest();
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
      const mealType = action.args?.mealType || activeMealType || getDefaultMealType(new Date());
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
      lastActionUndoRef.current = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== added.id)
        }));
        setActiveAddBite(null);
      };
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(added.mealType)} logged`,
        meal: added,
        totals: calculateMealTotals(added.items),
        mealType: added.mealType,
        items: added.items,
        undoToken: { kind: "delete_meal", id: added.id }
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

      const targetMealType = action.args?.mealType || fav.mealType || mealType;
      const beforeIds = new Set((latest.meals || []).map((m) => m.id));
      handleLogFavourite(fav, targetMealType);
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
      lastActionUndoRef.current = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== added.id)
        }));
      };
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(added.mealType)} logged`,
        meal: added,
        totals: calculateMealTotals(added.items),
        favourite: fav,
        undoToken: { kind: "delete_meal", id: added.id }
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
      handleSameAsLastTime(mealType, candidate);
      const added = (getLatest().meals || []).find((m) => !beforeIds.has(m.id));
      if (!added || !Array.isArray(added.items) || added.items.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing logged.",
          reason: "Could not repeat that meal right now."
        };
      }
      setActiveMealType(added.mealType);
      lastActionUndoRef.current = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== added.id)
        }));
      };
      return {
        ok: true,
        showLogged: true,
        title: `${getMealLabel(added.mealType)} logged`,
        meal: added,
        totals: calculateMealTotals(added.items),
        undoToken: { kind: "delete_meal", id: added.id }
      };
    },

    async edit_logged_item(action) {
      const latest = getLatest();
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
      const dayWord = getDayWord(dayKey, todayKey, tomorrowKey);
      const dayMeals = getMealsForLogicalDay(latest.meals, dayKey).sort(
        (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
      );

      if (dayMeals.length === 0) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing to edit.",
          reason: `No meals logged ${dayWord} yet.`
        };
      }

      const dishArg = String(action.args?.dish || action.args?.item || "").trim();
      const explicitMealType =
        action.transcript && !hasExplicitMealType(action.transcript)
          ? null
          : action.args?.mealType || null;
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

      const qtyRaw = action.args?.quantity ?? action.args?.count;
      const qty = qtyRaw !== undefined ? Number(qtyRaw) : NaN;
      const gramsArg = action.args?.grams !== undefined ? Number(action.args.grams) : NaN;
      const unitArg = typeof action.args?.unit === "string" ? action.args.unit : undefined;

      if (!(Number.isFinite(gramsArg) && gramsArg > 0) && !(Number.isFinite(qty) && qty > 0)) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing changed.",
          reason: "Say the new amount you want."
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
        if (Number.isFinite(gramsArg) && gramsArg > 0) {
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
      lastActionUndoRef.current = () => handleUpdateMeal(prevMeal);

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
        undoToken: { kind: "restore_meal", id: meal.id }
      };
    },

    async move_meal(action) {
      const latest = getLatest();
      const toMealType = action.args?.toMealType || action.args?.mealType;
      if (!toMealType || !MEAL_TYPES.includes(toMealType)) {
        return { ok: false, showLogged: false, heading: "Nothing moved.", reason: "Pick a valid meal slot." };
      }
      const fromDayKey = resolveTargetDayKey(action.args?.fromDay, todayKey, tomorrowKey);
      const toDayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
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
      lastActionUndoRef.current = () => handleUpdateMeal(prevMeal);
      return {
        ok: true,
        showLogged: false,
        heading: `Moved to ${getMealLabel(toMealType).toLowerCase()}.`,
        message: `${formatFirstTwoDishes(target.items) || "Meal"} moved from ${getMealLabel(prevMeal.mealType).toLowerCase()} to ${getMealLabel(toMealType).toLowerCase()}.`,
        meal: nextMeal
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
      handleAddWater(todayKey, ml);
      const prevTotal = Number(latest.waterByDate?.[todayKey]?.ml) || 0;
      const totalMl = prevTotal + ml;
      setWaterToast({ addedMl: ml, totalMl });
      lastActionUndoRef.current = () => {
        handleUndoWater(todayKey);
        setWaterToast(null);
      };
      return {
        ok: true,
        showLogged: false,
        inlineToast: true,
        addedMl: ml,
        totalMl,
        heading: "Water added",
        message: `${formatWaterTotal(ml)} added. ${formatWaterTotal(totalMl)} today.`
      };
    },

    async log_workout(action) {
      const name = String(action.args?.name || "").trim().slice(0, 80);
      if (!name) {
        return { ok: false, showLogged: false, heading: "Nothing logged.", reason: "Missing workout name." };
      }
      const mins = Number(action.args?.durationMin ?? action.args?.durationMinutes ?? action.args?.minutes) || 45;
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
      const entry = {
        id: generateUuidV4(),
        dateKey: dayKey,
        name,
        durationSeconds: Math.max(60, Math.round(mins * 60)),
        estimatedKcalBurned: Math.max(50, Number(action.args?.kcalBurned) || 220),
        exercises: [],
        timestamp: Date.now()
      };
      handleSaveWorkoutLog(entry);
      lastActionUndoRef.current = () => handleDeleteWorkoutLog(entry.id);
      return {
        ok: true,
        showLogged: false,
        heading: "Workout logged",
        message: `${entry.name}, ${Math.round(mins)} min.`,
        workout: entry,
        undoToken: { kind: "delete_workout", id: entry.id }
      };
    },

    async save_favourite(action) {
      const latest = getLatest();
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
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
      lastActionUndoRef.current = () => handleRemoveFavourite(favId);
      return {
        ok: true,
        showLogged: false,
        saved: true,
        heading: "Saved to favourites",
        message: `\u201C${favName}\u201D is saved for quick logging.`,
        favourite
      };
    },

    async add_note(action) {
      const latest = getLatest();
      const text = String(action.args?.note || action.args?.text || "").trim();
      if (!text) {
        return {
          ok: false,
          showLogged: false,
          heading: "Nothing saved.",
          reason: "Write a short note first."
        };
      }
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
      const prevNote = latest.notesByDate?.[dayKey] || "";
      handleSaveNote(dayKey, text);
      lastActionUndoRef.current = () => handleSaveNote(dayKey, prevNote);
      return {
        ok: true,
        showLogged: false,
        heading: "Note saved",
        message: `\u201C${text}\u201D`,
        note: text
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
      navigateAgentPage(page);
      return {
        ok: true,
        showLogged: false,
        navigated: true,
        dismiss: true,
        page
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
        day: action.args?.day || "today",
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
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
      const mealType = action.args?.mealType || activeMealType;
      const qty = Number(action.args?.quantity) || 1;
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
        per100g: computed.per100g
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
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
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
      handleUpdateMenu({ ...latest.menu, days: updatedDays });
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
      const day = action.args?.day === "tomorrow" ? "tomorrow" : "today";
      const dayKey = day === "tomorrow" ? tomorrowKey : todayKey;
      if (!latest.menu || !findMenuDayForDate(latest.menu, dayKey)) {
        return { ok: false, showLogged: false, reason: `No mess menu saved for ${day}.` };
      }
      if (day === "tomorrow") {
        await handleGenerateTomorrowPlan();
        setSelectedDayKey(tomorrowKey);
      } else {
        await handleGenerateTodayPlan();
        setSelectedDayKey(todayKey);
      }
      return { ok: true, showLogged: false, day };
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
      if (!Number.isFinite(kg) || kg < 25 || kg > 250) {
        return { ok: false, showLogged: false, reason: "Weight must be between 25 and 250 kg." };
      }
      handleSaveWeight(todayKey, kg);
      if (latest.profile) {
        handleSaveProfileFromYou({ ...latest.profile, weightKg: kg });
      }
      return { ok: true, showLogged: false, kg };
    },

    async set_height(action) {
      const latest = getLatest();
      const cm = Number(action.value ?? action.args?.value);
      if (!Number.isFinite(cm) || cm < 100 || cm > 250) {
        return { ok: false, showLogged: false, reason: "Height must be between 100 and 250 cm." };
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
      if (!Number.isFinite(age) || age < 18 || age > 100) {
        return { ok: false, showLogged: false, reason: "Age must be 18 or older." };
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
        day: action.args?.day || "today",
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
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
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

    async delete_workout(action) {
      const latest = getLatest();
      const logs = Array.isArray(latest.workoutLogs) ? latest.workoutLogs : [];
      const needle = String(action.args?.name || "").toLowerCase().trim();
      const target = needle
        ? logs.find((w) => String(w?.name || "").toLowerCase().includes(needle))
        : logs[0];
      if (!target?.id) {
        return { ok: false, showLogged: false, reason: "No matching workout found to delete." };
      }
      handleDeleteWorkoutLog(target.id);
      return { ok: true, showLogged: false, workout: target };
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
    },

    async delete_note(action) {
      const latest = getLatest();
      const dayKey = resolveTargetDayKey(action.args?.day, todayKey, tomorrowKey);
      const existing = String(latest.notesByDate?.[dayKey] || "").trim();
      if (!existing) {
        return { ok: false, showLogged: false, reason: "No note to delete." };
      }
      handleSaveNote(dayKey, "");
      return { ok: true, showLogged: false, cleared: true, dayKey };
    }
  };
}
