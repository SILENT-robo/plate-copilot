import { buildCommandContext } from "../agent/index.js";
import { normalizeAllergies, normalizeDislikes } from "../lib/allergens.js";
import {
  computeDailyCalorieBalance,
  getWorkoutsForDay
} from "../lib/calorieBalance.js";
import { findMealsToDelete, resolvePlanSwap } from "../lib/commandRouter.js";
import { getDefaultMealType, MEAL_TYPES } from "../lib/dayBoundary.js";
import { normalizeAnalyzedItem } from "../lib/nutrition.js";
import { findMenuDayForDate } from "../lib/planClient.js";
import { computeDishNutrition, lookupDishPortion } from "../lib/portions.js";
import { findSameAsLastTimeCandidate } from "../lib/quickLog.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { computeTargets } from "../lib/targets.js";
import { generateUuidV4 } from "../lib/uuid.js";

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
  handleDeleteMeals
}) {
  const latest = stateRef.current;

  return {
    async log_meal(action) {
      const items = action.nutrition?.items || action.args?.items || [];
      const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
      const mealType = action.args?.mealType || activeMealType || getDefaultMealType(new Date());
      const newMeal = {
        id: generateUuidV4(),
        mealType,
        timestamp: Date.now(),
        dayKey,
        items: items.map((it) => normalizeAnalyzedItem(it, generateUuidV4()))
      };
      appendMealWithNotice(newMeal, { offerUndo: false });
      setActiveMealType(mealType);
      lastActionUndoRef.current = () => {
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.id !== newMeal.id)
        }));
      };
      return { meal: newMeal, undoToken: { kind: "delete_meal", id: newMeal.id } };
    },
    async log_planned_meal(action) {
      const mealType = action.args?.mealType || activeMealType;
      const plan = latest.plansByDate?.[todayKey] || null;
      const planned = plan?.meals?.[mealType] || [];
      const beforeIds = new Set(latest.meals.map((m) => m.id));
      if (planned.length > 0) {
        handleAtePlannedHome(mealType, planned);
        const added = stateRef.current.meals.find((m) => !beforeIds.has(m.id));
        if (added?.id) {
          lastActionUndoRef.current = () => {
            persistState((prev) => ({
              ...prev,
              meals: prev.meals.filter((m) => m.id !== added.id)
            }));
            setActiveAddBite(null);
          };
        }
      }
      return { mealType, items: planned };
    },
    async log_favourite(action) {
      const favName = String(action.args?.name || action.args?.favouriteName || "").toLowerCase();
      const fav = (latest.favourites || []).find((f) =>
        String(f?.name || "").toLowerCase().includes(favName)
      );
      if (fav) {
        const beforeIds = new Set(latest.meals.map((m) => m.id));
        handleLogFavourite(fav, action.args?.mealType || activeMealType);
        const added = stateRef.current.meals.find((m) => !beforeIds.has(m.id));
        if (added?.id) {
          lastActionUndoRef.current = () => {
            persistState((prev) => ({
              ...prev,
              meals: prev.meals.filter((m) => m.id !== added.id)
            }));
          };
        }
      }
      return { favourite: fav || null };
    },
    async repeat_meal(action) {
      const mealType = action.args?.mealType || activeMealType;
      const candidate = findSameAsLastTimeCandidate(latest.meals, mealType, todayKey)?.meal || null;
      if (candidate) {
        const beforeIds = new Set(latest.meals.map((m) => m.id));
        handleSameAsLastTime(mealType, candidate);
        const added = stateRef.current.meals.find((m) => !beforeIds.has(m.id));
        if (added?.id) {
          lastActionUndoRef.current = () => {
            persistState((prev) => ({
              ...prev,
              meals: prev.meals.filter((m) => m.id !== added.id)
            }));
          };
        }
      }
      return { meal: candidate };
    },
    async edit_logged_item(action) {
      const mealType = action.args?.mealType || activeMealType;
      const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
      const meal = getMealsForLogicalDay(latest.meals, dayKey).find((m) => m.mealType === mealType);
      if (!meal) return { updated: false };
      const dishNeedle = String(action.args?.dish || action.args?.item || "").toLowerCase();
      const qtyRaw = action.args?.quantity ?? action.args?.count;
      const qty = Number(qtyRaw);
      const gramsArg = Number(action.args?.grams);
      const unitArg = typeof action.args?.unit === "string" ? action.args.unit : undefined;
      const updatedItems = (meal.items || []).map((it) => {
        const name = String(it.item || it.dish || "").toLowerCase();
        if (!dishNeedle || !name.includes(dishNeedle)) return it;
        if (Number.isFinite(gramsArg) && gramsArg > 0) {
          const per100g = it.per100g || lookupDishPortion(it.item || it.dish)?.per100g;
          const factor = per100g ? gramsArg / 100 : gramsArg / (Number(it.grams) || gramsArg);
          return {
            ...it,
            grams: Math.round(gramsArg),
            kcal: per100g ? Math.round(factor * per100g.kcal) : Math.round((Number(it.kcal) || 0) * factor),
            protein: per100g ? Math.round(factor * (per100g.protein || 0) * 10) / 10 : Math.round((Number(it.protein) || 0) * factor * 10) / 10,
            carbs: per100g ? Math.round(factor * (per100g.carbs || 0) * 10) / 10 : Math.round((Number(it.carbs) || 0) * factor * 10) / 10,
            fat: per100g ? Math.round(factor * (per100g.fat || 0) * 10) / 10 : Math.round((Number(it.fat) || 0) * factor * 10) / 10
          };
        }
        if (Number.isFinite(qty) && qty > 0) {
          const computed = computeDishNutrition(
            it.item || it.dish,
            qty,
            unitArg || it.unit,
            it.per100g
          );
          return {
            ...it,
            count: computed.unit === "pieces" || computed.unit === "slice" ? Math.round(qty) : it.count || 1,
            quantity: qty,
            unit: computed.unit,
            grams: computed.grams,
            kcal: computed.kcal,
            protein: computed.protein,
            carbs: computed.carbs,
            fat: computed.fat
          };
        }
        return it;
      });
      const prevMeal = meal;
      const nextMeal = { ...meal, items: updatedItems };
      handleUpdateMeal(nextMeal);
      lastActionUndoRef.current = () => handleUpdateMeal(prevMeal);
      return { meal: nextMeal };
    },
    async move_meal(action) {
      const toMealType = action.args?.toMealType || action.args?.mealType || activeMealType;
      const target = latest.meals[0];
      if (!target) return { moved: false };
      const prevMeal = target;
      handleUpdateMeal({ ...target, mealType: toMealType });
      lastActionUndoRef.current = () => handleUpdateMeal(prevMeal);
      return { meal: { ...target, mealType: toMealType } };
    },
    async add_water(action) {
      const ml = Math.max(50, Math.min(3000, Number(action.args?.amountMl ?? action.args?.ml) || 250));
      handleAddWater(todayKey, ml);
      const prevTotal = Number(latest.waterByDate?.[todayKey]?.ml) || 0;
      const totalMl = prevTotal + ml;
      setWaterToast({ addedMl: ml, totalMl });
      lastActionUndoRef.current = () => {
        handleUndoWater(todayKey);
        setWaterToast(null);
      };
      return { addedMl: ml, totalMl, inlineToast: true };
    },
    async log_workout(action) {
      const mins = Number(action.args?.durationMin ?? action.args?.durationMinutes ?? action.args?.minutes) || 45;
      const entry = {
        id: generateUuidV4(),
        dateKey: todayKey,
        name: String(action.args?.name || "Workout").slice(0, 80),
        durationSeconds: Math.max(60, Math.round(mins * 60)),
        estimatedKcalBurned: Math.max(50, Number(action.args?.kcalBurned) || 220),
        exercises: [],
        timestamp: Date.now()
      };
      handleSaveWorkoutLog(entry);
      lastActionUndoRef.current = () => handleDeleteWorkoutLog(entry.id);
      return { workout: entry };
    },
    async save_favourite(action) {
      const meal = latest.meals[0];
      if (meal) {
        const favId = generateUuidV4();
        handleSaveFavourite({
          id: favId,
          name: String(action.args?.name || `${meal.mealType} meal`).slice(0, 80),
          mealType: meal.mealType,
          items: meal.items || []
        });
        lastActionUndoRef.current = () => handleRemoveFavourite(favId);
      }
      return { saved: Boolean(meal) };
    },
    async add_note(action) {
      const text = String(action.args?.note || action.args?.text || "").trim();
      const prevNote = latest.notesByDate?.[todayKey] || "";
      if (text) {
        handleSaveNote(todayKey, text);
        lastActionUndoRef.current = () => handleSaveNote(todayKey, prevNote);
      }
      return { note: text };
    },
    async open_page(action) {
      navigateAgentPage(action.args?.page);
      return { page: action.args?.page };
    },
    async open_sensitive_page(action) {
      navigateAgentPage(action.args?.page);
      return { page: action.args?.page };
    },
    async swap_dish(action) {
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
        mealType: action.args?.mealType || activeMealType
      });
      if (swap?.ok && swap.updatedPlan) {
        handleSavePlanForDate(swap.targetDayKey, swap.updatedPlan);
        setSelectedDayKey(swap.targetDayKey);
        if (swap.mealType) setActiveMealType(swap.mealType);
      }
      return { swap };
    },
    async add_dish_to_plan(action) {
      const dishName = String(action.args?.dish || action.args?.name || "").trim();
      if (!dishName) return { ok: false, reason: "Missing dish name." };
      const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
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
      return { ok: true, item: newItem };
    },
    async remove_dish_from_plan(action) {
      const needle = String(action.args?.dish || action.args?.name || "").toLowerCase().trim();
      const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
      const mealType = action.args?.mealType || activeMealType;
      const existing = Array.isArray(latest.plansByDate?.[dayKey]?.meals?.[mealType])
        ? latest.plansByDate[dayKey].meals[mealType]
        : [];
      const nextItems = existing.filter(
        (it) => !String(it?.dish || it?.item || it?.name || "").toLowerCase().includes(needle)
      );
      handleUpdatePlanMealItems(dayKey, mealType, nextItems);
      setSelectedDayKey(dayKey);
      setActiveMealType(mealType);
      return { ok: true, removedCount: existing.length - nextItems.length };
    },
    async edit_menu_dish(action) {
      const oldName = String(action.args?.fromDish || action.args?.oldDish || action.args?.dish || "").toLowerCase().trim();
      const newName = String(action.args?.toDish || action.args?.newDish || "").trim();
      if (!oldName || !newName || !latest.menu) return { ok: false, reason: "Menu dish not found." };
      const updatedDays = (latest.menu.days || []).map((d) => {
        const nextMeals = {};
        for (const slot of MEAL_TYPES) {
          nextMeals[slot] = (d.meals?.[slot] || []).map((entry) =>
            String(entry?.dish || "").toLowerCase().trim() === oldName
              ? { ...entry, dish: newName }
              : entry
          );
        }
        return { ...d, meals: nextMeals };
      });
      handleUpdateMenu({ ...latest.menu, days: updatedDays });
      return { ok: true, fromDish: oldName, toDish: newName };
    },
    async rename_favourite(action) {
      const oldNeedle = String(action.args?.oldName || action.args?.fromName || action.args?.name || "").toLowerCase().trim();
      const newName = String(action.args?.newName || action.args?.toName || "").trim().slice(0, 80);
      if (!oldNeedle || !newName) return { ok: false, reason: "Missing favourite name." };
      let changed = false;
      persistState((prev) => ({
        ...prev,
        favourites: (prev.favourites || []).map((f) => {
          if (String(f?.name || "").toLowerCase().includes(oldNeedle)) {
            changed = true;
            return { ...f, name: newName };
          }
          return f;
        })
      }));
      return { ok: changed, newName };
    },
    async plan_day(action) {
      const day = action.args?.day === "tomorrow" ? "tomorrow" : "today";
      if (day === "tomorrow") {
        handleGenerateTomorrowPlan();
        setSelectedDayKey(tomorrowKey);
      } else {
        handleGenerateTodayPlan();
        setSelectedDayKey(todayKey);
      }
      return { day };
    },
    async set_goal(action) {
      const goal = action.args?.goal;
      if (latest.profile && (goal === "lose" || goal === "maintain" || goal === "gain")) {
        handleSaveProfileFromYou({ ...latest.profile, goal });
      }
      return { goal };
    },
    async set_diet(action) {
      const diet = action.args?.diet;
      if (latest.profile && (diet === "veg" || diet === "egg" || diet === "nonveg")) {
        handleSaveProfileFromYou({ ...latest.profile, diet });
      }
      return { diet };
    },
    async set_activity(action) {
      const activity = action.args?.activity;
      if (latest.profile && (activity === "sitting" || activity === "walking" || activity === "sport")) {
        handleSaveProfileFromYou({ ...latest.profile, activity });
      }
      return { activity };
    },
    async add_dislike(action) {
      const dish = String(action.args?.dish || action.args?.value || "").trim();
      if (dish) {
        const next = normalizeDislikes([...(latest.preferences?.dislikes || []), dish]);
        handleUpdatePreferences({ ...(latest.preferences || {}), dislikes: next });
      }
      return { dish };
    },
    async remove_dislike(action) {
      const dish = String(action.args?.dish || action.args?.value || "").toLowerCase();
      const next = (latest.preferences?.dislikes || []).filter(
        (d) => String(d).toLowerCase() !== dish
      );
      handleUpdatePreferences({ ...(latest.preferences || {}), dislikes: next });
      return { dish };
    },
    async add_allergy(action) {
      const val = action.value || action.args?.value;
      if (val) {
        const next = normalizeAllergies([...(latest.preferences?.allergies || []), val]);
        handleUpdatePreferences({ ...(latest.preferences || {}), allergies: next });
      }
      return { value: val };
    },
    async remove_allergy(action) {
      const val = action.value || action.args?.value;
      const next = (latest.preferences?.allergies || []).filter((a) => a !== val);
      handleUpdatePreferences({ ...(latest.preferences || {}), allergies: next });
      return { value: val };
    },
    async set_weight(action) {
      const kg = Number(action.value ?? action.args?.value);
      if (Number.isFinite(kg) && kg >= 20 && kg <= 300) {
        handleSaveWeight(todayKey, kg);
        if (latest.profile) {
          handleSaveProfileFromYou({ ...latest.profile, weightKg: kg });
        }
      }
      return { kg };
    },
    async set_height(action) {
      const cm = Number(action.value ?? action.args?.value);
      if (latest.profile && Number.isFinite(cm) && cm >= 100 && cm <= 240) {
        handleSaveProfileFromYou({ ...latest.profile, heightCm: cm });
      }
      return { cm };
    },
    async set_age(action) {
      const age = Math.round(Number(action.value ?? action.args?.value));
      if (latest.profile && Number.isFinite(age) && age >= 18 && age <= 100) {
        handleSaveProfileFromYou({ ...latest.profile, age });
      }
      return { age };
    },
    async delete_meal(action) {
      const explicitIds = Array.isArray(action.mealIds)
        ? action.mealIds
        : Array.isArray(action.args?.mealIds)
          ? action.args.mealIds
          : action.args?.mealId
            ? [action.args.mealId]
            : [];
      if (explicitIds.length > 0) {
        handleDeleteMeals(explicitIds);
        return { deletedIds: explicitIds };
      }
      const targets = findMealsToDelete({
        meals: latest.meals,
        todayKey,
        day: action.args?.day || "today",
        mealType: action.args?.mealType || activeMealType
      });
      if (targets.length > 0) {
        handleDeleteMeals([targets[0].id]);
        return { deletedIds: [targets[0].id] };
      }
      return { deletedIds: [] };
    },
    async clear_day(action) {
      const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.filter((m) => m.dayKey !== dayKey)
      }));
      return { dayKey };
    },
    async delete_workout() {
      const last = (latest.workoutLogs || [])[0];
      if (last?.id) handleDeleteWorkoutLog(last.id);
      return { workout: last || null };
    },
    async delete_favourite(action) {
      const needle = String(action.args?.name || "").toLowerCase();
      const hit = (latest.favourites || []).find((f) =>
        String(f?.name || "").toLowerCase().includes(needle)
      );
      if (hit?.id) handleRemoveFavourite(hit.id);
      return { favourite: hit || null };
    },
    async delete_note() {
      handleSaveNote(todayKey, "");
      return { cleared: true };
    }
  };
}
