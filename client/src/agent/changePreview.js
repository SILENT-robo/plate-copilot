import { formatShortDate, getLogicalDayKey, getMealLabel, getWeekdayName, shiftDayKey } from "../lib/dayBoundary.js";
import { resolvePlanSwap } from "../lib/commandRouter.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import { round1 } from "../lib/portions.js";
import { computeTargets, MIN_DAILY_KCAL } from "../lib/targets.js";
import { resolveDayToken } from "./actionValidator.js";

const MEAL_PLURALS = Object.freeze({
  breakfast: "breakfasts",
  lunch: "lunches",
  snacks: "snacks",
  dinner: "dinners"
});

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function capitalizeWord(word) {
  const s = String(word || "").trim();
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatDishInline(rawDish) {
  const clean = String(rawDish || "").trim();
  if (!clean) return "that dish";
  if (DEVANAGARI_RE.test(clean)) return clean;
  return formatDishName(clean).toLowerCase();
}

function joinListWithAnd(list) {
  if (list.length <= 1) return list[0] || "";
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

function resolvePreviewDayKey(args, appContext) {
  const todayKey = appContext?.todayKey || getLogicalDayKey(new Date());
  if (args?.resolvedDayKey && /^\d{4}-\d{2}-\d{2}$/.test(args.resolvedDayKey)) {
    return args.resolvedDayKey;
  }
  if (args?.day) {
    return resolveDayToken(args.day, todayKey) || todayKey;
  }
  return todayKey;
}

function formatWeekdayPossessive(dayKey) {
  const wd = capitalizeWord(getWeekdayName(dayKey));
  return `${wd}\u2019s`;
}

function formatDayPossessiveForPlan(dayToken, resolvedDayKey, todayKey) {
  if (dayToken === "tomorrow" || (todayKey && resolvedDayKey === shiftDayKey(todayKey, 1))) {
    return "tomorrow\u2019s";
  }
  if (!dayToken || dayToken === "today" || (todayKey && resolvedDayKey === todayKey)) {
    return "today\u2019s";
  }
  return formatWeekdayPossessive(resolvedDayKey);
}

function formatDayRangeNames(startDayKey, count) {
  const names = [];
  for (let i = 0; i < count; i += 1) {
    names.push(capitalizeWord(getWeekdayName(shiftDayKey(startDayKey, i))));
  }
  return joinListWithAnd(names);
}

function formatDateSpan(startDayKey, count) {
  if (count <= 1) return formatShortDate(startDayKey);
  const start = formatShortDate(startDayKey);
  const end = formatShortDate(shiftDayKey(startDayKey, count - 1));
  return `${start} to ${end}`;
}

export const GOAL_LABELS = Object.freeze({
  lose: "Lose",
  cut: "Lose",
  maintain: "Maintain",
  recomp: "Maintain",
  gain: "Gain",
  lean_bulk: "Gain"
});

export const DIET_LABELS = Object.freeze({
  veg: "Vegetarian",
  egg: "Eggetarian",
  nonveg: "Non-vegetarian"
});

export const ACTIVITY_LABELS = Object.freeze({
  sitting: "Mostly sitting",
  sedentary: "Mostly sitting",
  walking: "Walk a lot",
  light: "Walk a lot",
  moderate: "Walk a lot",
  sport: "Regular sport",
  active: "Regular sport",
  very_active: "Regular sport"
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

/**
 * Format signed protein difference with real minus sign and non-breaking space.
 * Example: 14 -> "+14\u00A0g protein", -6 -> "\u22126\u00A0g protein".
 * @param {number} deltaG
 * @returns {string}
 */
export function formatProteinDelta(deltaG) {
  const rounded = Math.round(round1(Number(deltaG) || 0));
  if (rounded > 0) return `+${formatNumberUnit(rounded, "g")} protein`;
  if (rounded < 0) return `\u2212${formatNumberUnit(Math.abs(rounded), "g")} protein`;
  return `${formatNumberUnit(0, "g")} protein`;
}

/**
 * Build a validated swap preview for `swap_dish`.
 * Validates BEFORE showing confirmation:
 * - If `fromDish` is NOT in that meal's plan, returns `missing: "fromDish"` + `planDishes`.
 * - If `toDish` is NOT on that day's menu, returns `missing: "toDish"` + `menuDishes`.
 * - If blocked by diet/allergy/dislike, returns `blocked: true` + plain reason.
 * - If valid, returns live `trayItems` showing the NEW meal, `oldLabel`, `newLabel`,
 *   `proteinDeltaG`, and `proteinDeltaText`.
 */
export function buildSwapPreview({
  action,
  plansByDate = null,
  menu = null,
  canteen = null,
  todayKey = "",
  tomorrowKey = "",
  diet = "nonveg",
  allergies = [],
  dislikes = [],
  overrideFromDish = null,
  overrideToDish = null,
  overrideMealType = null
} = {}) {
  const args = action?.args || {};
  const meta = action?.preview || {};

  const dayToken = args.resolvedDayKey || args.day || "today";
  const resolvedSwapDayKey = resolvePreviewDayKey(args, { todayKey });
  const dayLabelPossessive = formatDayPossessiveForPlan(args.day, resolvedSwapDayKey, todayKey);
  const mealType = overrideMealType || args.mealType || meta.mealType || null;
  const mealLabel = mealType ? getMealLabel(mealType).toLowerCase() : "plan";
  const fromDish = overrideFromDish || meta.oldDish || args.fromDish || "";
  const toDish = overrideToDish || meta.newDish || args.toDish || "";

  // If no plansByDate provided, honor pre-computed action.preview directly
  if (!plansByDate && meta && (Array.isArray(meta.trayItems) || meta.missing || meta.blocked)) {
    const oldFormatted = formatDishName(fromDish);
    const newFormatted = formatDishName(toDish);
    if (meta.missing === "fromDish") {
      return {
        status: "missing_from",
        canConfirm: false,
        title: `That dish isn\u2019t in ${dayLabelPossessive} ${mealLabel}.`,
        oldLabel: oldFormatted,
        newLabel: newFormatted,
        copy: meta.copy || `${oldFormatted} isn\u2019t in ${dayLabelPossessive} ${mealLabel}. Tap a dish that is there:`,
        options: (meta.planDishes || []).map((d) => ({ dish: d, label: formatDishName(d), field: "fromDish" })),
        trayItems: [],
        cta: null
      };
    }
    if (meta.missing === "toDish") {
      return {
        status: "missing_to",
        canConfirm: false,
        title: `That dish isn\u2019t on ${dayLabelPossessive} menu.`,
        oldLabel: oldFormatted,
        newLabel: newFormatted,
        copy: meta.copy || `${newFormatted} isn\u2019t on ${dayLabelPossessive} menu. Tap one from the menu:`,
        options: (meta.menuDishes || []).map((d) => ({ dish: d, label: formatDishName(d), field: "toDish" })),
        trayItems: [],
        cta: null
      };
    }
    if (meta.blocked) {
      return {
        status: "blocked",
        canConfirm: false,
        title: `Can\u2019t swap to ${newFormatted.toLowerCase()}.`,
        oldLabel: oldFormatted,
        newLabel: newFormatted,
        copy: meta.copy || "This dish doesn\u2019t fit your saved settings.",
        options: [],
        trayItems: [],
        cta: null
      };
    }
    const delta = typeof meta.proteinDeltaG === "number" ? meta.proteinDeltaG : 0;
    const deltaLabel = formatProteinDelta(delta);
    const deltaSentence =
      Math.round(delta) > 0
        ? `Protein goes up by ${formatNumberUnit(Math.abs(Math.round(delta)), "g")} (${deltaLabel}).`
        : Math.round(delta) < 0
          ? `Protein goes down by ${formatNumberUnit(Math.abs(Math.round(delta)), "g")} (${deltaLabel}).`
          : `About the same protein (${deltaLabel}).`;

    return {
      status: "ok",
      canConfirm: true,
      title: `Change ${dayLabelPossessive} ${mealLabel}?`,
      oldLabel: oldFormatted,
      newLabel: newFormatted,
      proteinDeltaG: delta,
      proteinDeltaText: deltaLabel,
      copy: meta.copy || deltaSentence,
      trayItems: meta.trayItems || [],
      suggestedDish: newFormatted,
      resolvedFromDish: fromDish,
      resolvedToDish: toDish,
      mealType,
      day: dayToken,
      cta: "Change it"
    };
  }

  // Validate live against plansByDate + menu
  const swap = resolvePlanSwap({
    plansByDate: plansByDate || {},
    todayKey,
    tomorrowKey,
    menu,
    canteen,
    diet,
    allergies,
    dislikes,
    fromDish,
    toDish,
    day: dayToken,
    mealType,
    requireMenuMatch: Boolean(menu)
  });

  if (!swap.ok) {
    const oldFormatted = formatDishName(fromDish);
    const newFormatted = formatDishName(toDish);
    const slotText = swap.mealType
      ? getMealLabel(swap.mealType).toLowerCase()
      : mealLabel;

    if (swap.missing === "plan") {
      const targetDay = dayToken === "tomorrow" ? "tomorrow" : "today";
      return {
        status: "missing_plan",
        canConfirm: false,
        title: `No plan for ${targetDay} yet.`,
        oldLabel: "",
        newLabel: "",
        copy: menu
          ? `Make ${dayLabelPossessive} plan first, then I can show the swap.`
          : "Upload your mess menu first to make a plan.",
        options: [],
        trayItems: [],
        cta: null
      };
    }

    if (swap.ambiguous === "mealType") {
      const matchingMeals = Array.isArray(swap.matchingMeals) ? swap.matchingMeals : [];
      const mealNames = matchingMeals.map((m) => getMealLabel(m.mealType).toLowerCase());
      const joinedMeals =
        mealNames.length <= 2
          ? mealNames.join(" and ")
          : `${mealNames.slice(0, -1).join(", ")} and ${mealNames[mealNames.length - 1]}`;
      return {
        status: "ambiguous_meal",
        canConfirm: false,
        title: `Which meal on ${dayLabelPossessive} plan?`,
        oldLabel: "",
        newLabel: "",
        copy: `${oldFormatted} is in ${joinedMeals}. Tap the meal to swap:`,
        options: matchingMeals.map((m) => ({
          dish: m.dish,
          mealType: m.mealType,
          label: `${getMealLabel(m.mealType)} \u2014 ${formatDishName(m.dish)}`,
          field: "mealType"
        })),
        trayItems: [],
        cta: null
      };
    }

    if (swap.missing === "fromDish") {
      const planDishes = Array.isArray(swap.planDishes) ? swap.planDishes : [];
      if (!swap.mealType) {
        const entries =
          Array.isArray(swap.planDishEntries) && swap.planDishEntries.length > 0
            ? swap.planDishEntries
            : planDishes.map((d) => ({ dish: d, mealType: null }));
        const nameCounts = new Map();
        for (const entry of entries) {
          const formatted = formatDishName(entry.dish);
          nameCounts.set(formatted, (nameCounts.get(formatted) || 0) + 1);
        }
        return {
          status: "missing_from",
          canConfirm: false,
          title: `${oldFormatted} isn\u2019t on ${dayLabelPossessive} plan.`,
          oldLabel: "",
          newLabel: "",
          copy:
            entries.length > 0
              ? `Tap a dish from ${dayLabelPossessive} plan to swap out:`
              : swap.reason,
          options: entries.map((entry) => {
            const formatted = formatDishName(entry.dish);
            const label =
              entry.mealType && (nameCounts.get(formatted) || 0) > 1
                ? `${formatted} (${getMealLabel(entry.mealType).toLowerCase()})`
                : formatted;
            return {
              dish: entry.dish,
              mealType: entry.mealType || null,
              label,
              field: "fromDish"
            };
          }),
          trayItems: [],
          cta: null
        };
      }
      return {
        status: "missing_from",
        canConfirm: false,
        title: `${oldFormatted} isn\u2019t in ${dayLabelPossessive} ${slotText}.`,
        oldLabel: "",
        newLabel: "",
        copy:
          planDishes.length > 0
            ? `Tap a dish from ${dayLabelPossessive} ${slotText} to swap out:`
            : swap.reason,
        options: planDishes.map((d) => ({ dish: d, label: formatDishName(d), field: "fromDish" })),
        trayItems: [],
        cta: null
      };
    }

    if (swap.missing === "toDish") {
      const menuDishes = Array.isArray(swap.menuDishes) ? swap.menuDishes : [];
      return {
        status: "missing_to",
        canConfirm: false,
        title: `${newFormatted} isn\u2019t on ${dayLabelPossessive} menu.`,
        oldLabel: "",
        newLabel: "",
        copy:
          menuDishes.length > 0
            ? `Tap a dish on ${dayLabelPossessive} menu to swap in:`
            : swap.reason,
        options: menuDishes.map((d) => ({ dish: d, label: formatDishName(d), field: "toDish" })),
        trayItems: [],
        cta: null
      };
    }

    return {
      status: "blocked",
      canConfirm: false,
      title: `Can\u2019t swap to ${newFormatted.toLowerCase()}.`,
      oldLabel: "",
      newLabel: "",
      copy: swap.reason || "That swap couldn\u2019t be made.",
      options: [],
      trayItems: [],
      cta: null
    };
  }

  const slotLabel = getMealLabel(swap.mealType).toLowerCase();
  const oldFormatted = formatDishName(swap.oldItem?.dish || swap.oldItem?.name || fromDish);
  const newFormatted = formatDishName(swap.newItem?.dish || swap.newItem?.name || toDish);
  const delta = typeof swap.proteinDeltaG === "number" ? swap.proteinDeltaG : 0;
  const deltaLabel = formatProteinDelta(delta);
  const unitWord = swap.newItem?.unit === "katori" && (swap.newItem?.quantity === 1 || !swap.newItem?.quantity)
    ? "One katori of each. "
    : "";
  const deltaSentence =
    Math.round(delta) > 0
      ? `${unitWord}Protein goes up by ${formatNumberUnit(Math.abs(Math.round(delta)), "g")} (${deltaLabel}).`
      : Math.round(delta) < 0
        ? `${unitWord}Protein goes down by ${formatNumberUnit(Math.abs(Math.round(delta)), "g")} (${deltaLabel}).`
        : `${unitWord}Same protein (${deltaLabel}).`;

  const trayItems = Array.isArray(swap.updatedPlan?.meals?.[swap.mealType])
    ? swap.updatedPlan.meals[swap.mealType]
    : [];

  const displayDayLabel = (swap.dayLabel || dayLabelPossessive).replace(/'/g, "\u2019");
  return {
    status: "ok",
    canConfirm: true,
    title: `Change ${displayDayLabel} ${slotLabel}?`,
    oldLabel: oldFormatted,
    newLabel: newFormatted,
    proteinDeltaG: delta,
    proteinDeltaText: deltaLabel,
    copy: deltaSentence,
    trayItems,
    suggestedDish: newFormatted,
    resolvedFromDish: swap.oldItem?.dish || fromDish,
    resolvedToDish: swap.newItem?.dish || toDish,
    mealType: swap.mealType,
    day: dayToken,
    swap,
    cta: "Change it"
  };
}

/**
 * Format old -> new daily kcal and protein string with non-breaking spaces.
 * Example: "2,680 \u2192 2,980\u00A0kcal, 82 \u2192 96\u00A0g protein"
 */
export function formatTargetsTransition(oldTargets, newTargets) {
  const parts = [];
  if (oldTargets?.kcal && newTargets?.kcal) {
    parts.push(
      `${formatNumber(Math.round(oldTargets.kcal))} \u2192 ${formatNumberUnit(formatNumber(Math.round(newTargets.kcal)), "kcal")}`
    );
  } else if (newTargets?.kcal) {
    parts.push(formatNumberUnit(formatNumber(Math.round(newTargets.kcal)), "kcal"));
  }
  if (oldTargets?.protein && newTargets?.protein) {
    parts.push(
      `${Math.round(oldTargets.protein)} \u2192 ${formatNumberUnit(Math.round(newTargets.protein), "g")} protein`
    );
  } else if (newTargets?.protein) {
    parts.push(`${formatNumberUnit(Math.round(newTargets.protein), "g")} protein`);
  }
  if (oldTargets?.carbs && newTargets?.carbs) {
    parts.push(
      `${Math.round(oldTargets.carbs)} \u2192 ${formatNumberUnit(Math.round(newTargets.carbs), "g")} carbs`
    );
  } else if (newTargets?.carbs) {
    parts.push(`${formatNumberUnit(Math.round(newTargets.carbs), "g")} carbs`);
  }
  if (oldTargets?.fat && newTargets?.fat) {
    parts.push(
      `${Math.round(oldTargets.fat)} \u2192 ${formatNumberUnit(Math.round(newTargets.fat), "g")} fat`
    );
  } else if (newTargets?.fat) {
    parts.push(`${formatNumberUnit(Math.round(newTargets.fat), "g")} fat`);
  }
  return parts.join(", ");
}

/**
 * Build confirmation preview for set_goal, set_diet, and set_activity.
 * Always computes new daily kcal and protein via `computeTargets`,
 * obeying BMI < 18.5 no-lose and the 1,500 kcal floor.
 */
export function buildProfileChangePreview({
  action,
  profile = null,
  currentTargets = null
} = {}) {
  const args = action?.args || {};
  const meta = action?.preview || {};

  const baseTargets = currentTargets?.valid
    ? currentTargets
    : profile
      ? computeTargets(profile)
      : null;

  if (action?.type === "set_goal") {
    const rawNewGoal = args.goal || args.goalType || "";
    const canonicalNewGoal = GOAL_CANONICAL[rawNewGoal] || null;
    const oldGoalKey = profile?.goal || meta.oldGoal || null;
    const oldLabel = oldGoalKey ? GOAL_LABELS[oldGoalKey] || oldGoalKey : "";
    const newLabel = canonicalNewGoal
      ? GOAL_LABELS[canonicalNewGoal]
      : args.kcal
        ? formatNumberUnit(formatNumber(Math.max(MIN_DAILY_KCAL, Math.round(args.kcal))), "kcal")
        : args.protein
          ? `${formatNumberUnit(Math.round(args.protein), "g")} protein`
          : "Updated";

    if (canonicalNewGoal && profile) {
      const nextTargets = computeTargets({ ...profile, goal: canonicalNewGoal });
      if (!nextTargets.valid) {
        return {
          status: "blocked",
          canConfirm: false,
          title: `Can\u2019t switch goal to ${newLabel.toLowerCase()}.`,
          oldLabel,
          newLabel,
          transitionLabel: oldLabel ? `${oldLabel} \u2192 ${newLabel}` : newLabel,
          targetsText: "",
          copy: nextTargets.error || "Your BMI is under 18.5, so weight loss cannot be chosen.",
          cta: null
        };
      }
      const effectiveLabel = GOAL_LABELS[nextTargets.effectiveGoal] || newLabel;
      const targetsText = formatTargetsTransition(baseTargets, nextTargets);
      const note = nextTargets.goalAdjustedNote ? ` ${nextTargets.goalAdjustedNote}` : "";
      return {
        status: "ok",
        canConfirm: true,
        title: `Switch goal to ${effectiveLabel.toLowerCase()}?`,
        oldLabel,
        newLabel: effectiveLabel,
        transitionLabel: oldLabel ? `${oldLabel} \u2192 ${effectiveLabel}` : effectiveLabel,
        targetsText,
        newTargets: nextTargets,
        copy: `${targetsText}.${note}`.trim(),
        cta: "Change it"
      };
    }

    // Fallback when profile isn't available (e.g. direct kcal override or precomputed preview)
    const clampedKcal =
      typeof args.kcal === "number" ? Math.max(MIN_DAILY_KCAL, Math.round(args.kcal)) : null;
    const fallbackNewTargets = {
      kcal: clampedKcal ?? meta.newKcal ?? null,
      protein: typeof args.protein === "number" ? Math.round(args.protein) : meta.newProtein ?? null
    };
    const fallbackOldTargets = {
      kcal: baseTargets?.kcal ?? meta.oldKcal ?? null,
      protein: baseTargets?.protein ?? meta.oldProtein ?? null
    };
    const targetsText = formatTargetsTransition(fallbackOldTargets, fallbackNewTargets);
    const floorNote =
      typeof args.kcal === "number" && args.kcal < MIN_DAILY_KCAL
        ? ` Daily targets never go under ${formatNumberUnit(formatNumber(MIN_DAILY_KCAL), "kcal")}.`
        : "";
    return {
      status: "ok",
      canConfirm: true,
      title: canonicalNewGoal
        ? `Switch goal to ${newLabel.toLowerCase()}?`
        : `Update daily target to ${newLabel}?`,
      oldLabel,
      newLabel,
      transitionLabel: oldLabel ? `${oldLabel} \u2192 ${newLabel}` : newLabel,
      targetsText,
      copy: (targetsText ? `${targetsText}.${floorNote}` : meta.copy || "Your daily calories and protein will be worked out again.").trim(),
      cta: "Change it"
    };
  }

  if (action?.type === "set_diet") {
    const newDiet = args.diet;
    const oldDietKey = profile?.diet || meta.oldDiet || null;
    const oldLabel = oldDietKey ? DIET_LABELS[oldDietKey] || oldDietKey : "";
    const newLabel = DIET_LABELS[newDiet] || newDiet;
    const nextTargets = profile ? computeTargets({ ...profile, diet: newDiet }) : null;
    const targetsText = nextTargets?.valid
      ? formatTargetsTransition(baseTargets, nextTargets)
      : "";
    return {
      status: "ok",
      canConfirm: true,
      title: `Switch diet to ${newLabel.toLowerCase()}?`,
      oldLabel,
      newLabel,
      transitionLabel: oldLabel ? `${oldLabel} \u2192 ${newLabel}` : newLabel,
      targetsText,
      newTargets: nextTargets?.valid ? nextTargets : null,
      copy: targetsText
        ? `${targetsText}. Future plans will follow this diet.`
        : "Future plans will follow this diet.",
      cta: "Change it"
    };
  }

  if (action?.type === "set_activity") {
    const canonicalNewActivity = ACTIVITY_CANONICAL[args.activity] || args.activity;
    const oldActKey = profile?.activity || meta.oldActivity || null;
    const oldLabel = oldActKey ? ACTIVITY_LABELS[oldActKey] || oldActKey : "";
    const newLabel = ACTIVITY_LABELS[canonicalNewActivity] || args.activity;
    const nextTargets = profile ? computeTargets({ ...profile, activity: canonicalNewActivity }) : null;
    const targetsText = nextTargets?.valid
      ? formatTargetsTransition(baseTargets, nextTargets)
      : "";
    return {
      status: "ok",
      canConfirm: true,
      title: `Switch activity to ${newLabel.toLowerCase()}?`,
      oldLabel,
      newLabel,
      transitionLabel: oldLabel ? `${oldLabel} \u2192 ${newLabel}` : newLabel,
      targetsText,
      newTargets: nextTargets?.valid ? nextTargets : null,
      copy: targetsText ? `${targetsText}.` : "Your daily estimate will update.",
      cta: "Change it"
    };
  }

  return null;
}

/**
 * Authoritative preview builder for EVERY single confirm-tier tool in Plate Copilot.
 * Every confirm screen explicitly states what will change — never a generic "Apply this change?".
 * @param {object | null} action
 * @param {object | null} [appContext]
 * @param {object | null} [swapOverrides]
 */
export function buildConfirmActionPreview(action, appContext = null, swapOverrides = null) {
  if (!action) {
    return {
      title: "No change selected.",
      oldLabel: "",
      newLabel: "",
      showArrow: false,
      copy: "",
      targetsText: "",
      cta: "",
      canConfirm: false,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: null
    };
  }

  const args = action.args || {};
  const meta = action.preview || {};
  const todayKey = appContext?.todayKey || getLogicalDayKey(new Date());
  const resolvedDayKey = resolvePreviewDayKey(args, appContext);

  if (action.type === "swap_dish") {
    const swapPreview = buildSwapPreview({
      action,
      plansByDate: appContext?.plansByDate || null,
      menu: appContext?.menu || null,
      canteen: appContext?.canteen || null,
      todayKey: appContext?.todayKey || "",
      tomorrowKey: appContext?.tomorrowKey || "",
      diet: appContext?.profile?.diet || appContext?.diet || "nonveg",
      allergies: appContext?.preferences?.allergies || appContext?.allergies || [],
      dislikes: appContext?.preferences?.dislikes || appContext?.dislikes || [],
      overrideFromDish: swapOverrides?.fromDish || null,
      overrideToDish: swapOverrides?.toDish || null,
      overrideMealType: swapOverrides?.mealType || null
    });
    const resolvedAction =
      swapPreview.status === "ok"
        ? {
            ...action,
            args: {
              ...args,
              fromDish: swapPreview.resolvedFromDish || args.fromDish,
              toDish: swapPreview.resolvedToDish || args.toDish,
              mealType: swapPreview.mealType || args.mealType,
              day: swapPreview.day || args.day
            }
          }
        : action;
    return {
      title: swapPreview.title,
      oldLabel: swapPreview.oldLabel,
      newLabel: swapPreview.newLabel,
      showArrow: false,
      copy: swapPreview.copy,
      proteinDeltaText: swapPreview.proteinDeltaText || "",
      targetsText: "",
      cta: swapPreview.cta,
      canConfirm: swapPreview.canConfirm,
      trayItems: swapPreview.trayItems || [],
      suggestedDish: swapPreview.suggestedDish || "",
      options: swapPreview.options || [],
      resolvedAction
    };
  }

  if (action.type === "set_goal" || action.type === "set_diet" || action.type === "set_activity") {
    const profilePreview = buildProfileChangePreview({
      action,
      profile: appContext?.profile || null,
      currentTargets: appContext?.targets || null
    });
    if (profilePreview) {
      return {
        title: profilePreview.title,
        oldLabel: profilePreview.oldLabel,
        newLabel: profilePreview.newLabel,
        showArrow: Boolean(profilePreview.oldLabel && profilePreview.newLabel),
        copy: profilePreview.copy,
        targetsText: profilePreview.targetsText || "",
        cta: profilePreview.cta,
        canConfirm: profilePreview.canConfirm,
        trayItems: [],
        suggestedDish: "",
        options: [],
        resolvedAction: action
      };
    }
  }

  if (action.type === "plan_day") {
    const count = Math.max(1, Math.min(7, Math.round(Number(args.days ?? args.daysAhead) || 1)));
    const excludeList = Array.isArray(args.excludeDishes) ? args.excludeDishes.filter(Boolean) : [];
    const exclPart = excludeList.length > 0 ? ` without ${joinListWithAnd(excludeList.map(formatDishInline))}` : "";
    const slotPlural = args.mealType ? MEAL_PLURALS[args.mealType] || args.mealType : "meals";
    const slotLabel = args.mealType ? getMealLabel(args.mealType).toLowerCase() : "plan";
    const styleWord =
      args.style === "light"
        ? "lighter "
        : args.style === "high_protein"
          ? "higher-protein "
          : args.style === "low_fat"
            ? "lower-fat "
            : args.style === "high_carb"
              ? "high-carb "
              : args.style === "low_carb"
                ? "lower-carb "
                : "";

    if (count > 1) {
      const rangeNames = formatDayRangeNames(resolvedDayKey, count);
      const dateSpan = formatDateSpan(resolvedDayKey, count);
      return {
        title: `Plan ${styleWord}${slotPlural}${exclPart} for ${count} days?`,
        oldLabel: "",
        newLabel: "",
        showArrow: false,
        copy: `${rangeNames} (${dateSpan}). Plate Copilot will update each day inside your limits.`,
        targetsText: "",
        cta: `Plan ${count} days`,
        canConfirm: true,
        trayItems: [],
        suggestedDish: "",
        options: [],
        resolvedAction: action
      };
    }

    const dayLabel = formatDayPossessiveForPlan(args.day, resolvedDayKey, todayKey);
    return {
      title: `Plan ${dayLabel} ${styleWord}${slotLabel}${exclPart}?`,
      oldLabel: meta.oldLabel || "",
      newLabel: meta.newLabel || "",
      showArrow: false,
      copy: meta.copy || `Plate Copilot will rebuild ${dayLabel} ${slotLabel} inside your limits.`,
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "add_menu_dish") {
    const dishInline = formatDishInline(args.dish);
    const dishTitle = formatDishName(args.dish);
    const slotPart = args.mealType ? ` ${getMealLabel(args.mealType).toLowerCase()}` : "";
    const dayPossessive = formatWeekdayPossessive(resolvedDayKey);
    return {
      title: `Add ${dishInline} to ${dayPossessive}${slotPart} menu?`,
      oldLabel: "",
      newLabel: dishTitle,
      showArrow: false,
      copy: meta.copy || `It will be added to ${dayPossessive}${slotPart} mess menu.`,
      targetsText: "",
      cta: "Add to menu",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "remove_menu_dish") {
    const dishInline = formatDishInline(args.dish);
    const dishTitle = formatDishName(args.dish);
    const hasDay = Boolean(args.day && args.day !== "");
    const slotPart = args.mealType ? ` ${getMealLabel(args.mealType).toLowerCase()}` : "";
    const scopePart = hasDay
      ? `${formatWeekdayPossessive(resolvedDayKey)}${slotPart}`
      : slotPart
        ? `the${slotPart}`
        : "the mess";
    return {
      title: `Remove ${dishInline} from ${scopePart} menu?`,
      oldLabel: dishTitle,
      newLabel: "",
      showArrow: false,
      copy: meta.copy || "Your saved mess menu will update.",
      targetsText: "",
      cta: "Remove from menu",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "edit_menu_dish") {
    const oldRaw = args.oldDish || args.fromDish || "";
    const newRaw = args.newDish || args.toDish || "";
    const oldInline = formatDishInline(oldRaw);
    const newInline = formatDishInline(newRaw);
    const hasDay = Boolean(args.day && args.day !== "");
    const slotPart = args.mealType ? ` ${getMealLabel(args.mealType).toLowerCase()}` : "";
    const scopePart = hasDay
      ? `${formatWeekdayPossessive(resolvedDayKey)}${slotPart}`
      : "the mess";
    return {
      title: `Change ${oldInline} to ${newInline} on ${scopePart} menu?`,
      oldLabel: formatDishName(oldRaw),
      newLabel: formatDishName(newRaw),
      showArrow: true,
      copy: meta.copy || "Your saved mess menu will use the new name.",
      targetsText: "",
      cta: "Update menu",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "add_canteen_item") {
    const itemInline = formatDishInline(args.name);
    const itemTitle = formatDishName(args.name);
    const hasPrice = Number.isFinite(Number(args.priceRupees)) && args.priceRupees !== null;
    const price = hasPrice ? Math.round(Number(args.priceRupees)) : null;
    return {
      title: hasPrice
        ? `Add ${itemInline} to canteen at \u20B9${price}?`
        : `Add ${itemInline} to canteen?`,
      oldLabel: "",
      newLabel: itemTitle,
      showArrow: false,
      copy: hasPrice
        ? `Saved on your canteen list at \u20B9${price}.`
        : "Saved on your canteen list.",
      targetsText: "",
      cta: "Add to canteen",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "add_dish_to_plan") {
    const dishInline = formatDishInline(args.dish);
    const dishTitle = formatDishName(args.dish);
    const qty = Number(args.quantity);
    const qtyPrefix = Number.isFinite(qty) && qty !== 1 ? `${qty} ` : "";
    const dayPossessive = formatDayPossessiveForPlan(args.day, resolvedDayKey, todayKey);
    const slotLabel = args.mealType ? `${getMealLabel(args.mealType).toLowerCase()} ` : "";
    return {
      title: `Add ${qtyPrefix}${dishInline} to ${dayPossessive} ${slotLabel}plan?`,
      oldLabel: "",
      newLabel: dishTitle,
      showArrow: false,
      copy: meta.copy || "Your meal stays inside your daily limits.",
      targetsText: "",
      cta: "Add to plan",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "remove_dish_from_plan") {
    const dishInline = formatDishInline(args.dish);
    const dishTitle = formatDishName(args.dish);
    const dayPossessive = formatDayPossessiveForPlan(args.day, resolvedDayKey, todayKey);
    const slotLabel = args.mealType ? `${getMealLabel(args.mealType).toLowerCase()} ` : "";
    return {
      title: `Remove ${dishInline} from ${dayPossessive} ${slotLabel}plan?`,
      oldLabel: dishTitle,
      newLabel: "",
      showArrow: false,
      copy: meta.copy || "Your meal totals will update.",
      targetsText: "",
      cta: "Remove from plan",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "add_dislike") {
    const target = formatDishInline(args.item || args.dish);
    return {
      title: `Avoid ${target}?`,
      oldLabel: "",
      newLabel: formatDishName(args.item || args.dish),
      showArrow: false,
      copy: "Dishes with this will be left out of your plans.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "remove_dislike") {
    const target = formatDishInline(args.item || args.dish);
    return {
      title: `Allow ${target} again?`,
      oldLabel: formatDishName(args.item || args.dish),
      newLabel: "",
      showArrow: false,
      copy: "This can show up in your plans again.",
      targetsText: "",
      cta: "Change it",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  if (action.type === "rename_favourite") {
    const oldName = String(args.oldName || args.fromName || "").trim();
    const newName = String(args.newName || args.toName || "").trim();
    return {
      title: `Rename \u201C${oldName}\u201D to \u201C${newName}\u201D?`,
      oldLabel: oldName,
      newLabel: newName,
      showArrow: true,
      copy: "Your saved favourite meals stay the same.",
      targetsText: "",
      cta: "Rename",
      canConfirm: true,
      trayItems: [],
      suggestedDish: "",
      options: [],
      resolvedAction: action
    };
  }

  return {
    title: meta.title || "Confirm this change?",
    oldLabel: meta.oldLabel || "",
    newLabel: meta.newLabel || "",
    showArrow: false,
    copy: meta.copy || "Tap to confirm.",
    targetsText: "",
    cta: meta.cta || "Change it",
    canConfirm: true,
    trayItems: [],
    suggestedDish: "",
    options: [],
    resolvedAction: action
  };
}

/**
 * Summarize one confirm-tier action as a short row for batch confirmation on Change.
 */
function describeConfirmAction(action, appContext = {}) {
  const preview = buildConfirmActionPreview(action, appContext);
  const detail =
    preview.targetsText ||
    (preview.oldLabel && preview.newLabel ? `${preview.oldLabel} \u2192 ${preview.newLabel}` : preview.copy);
  return {
    id: action?.id || action?.type || "change",
    title: preview.title,
    detail,
    canConfirm: preview.canConfirm
  };
}

/**
 * Group multiple confirm-tier actions from a single request into ONE Change screen
 * preview so the user confirms once (Section A item 6).
 * @param {Array<object>} actions
 * @param {object} [appContext]
 */
export function buildBatchChangePreview(actions = [], appContext = {}) {
  const list = Array.isArray(actions) ? actions.filter(Boolean) : [];
  const items = list.map((act) => describeConfirmAction(act, appContext));
  const blockedCount = items.filter((it) => !it.canConfirm).length;
  return {
    title: list.length === 1 ? items[0].title : `Make ${list.length} changes?`,
    items,
    canConfirm: items.length > 0 && blockedCount === 0,
    copy:
      blockedCount > 0
        ? "One or more changes couldn\u2019t be matched. Review before confirming."
        : "Confirm once to apply all of these together.",
    cta: list.length === 1 ? "Change it" : "Change all"
  };
}
