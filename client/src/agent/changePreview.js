import { getMealLabel } from "../lib/dayBoundary.js";
import { resolvePlanSwap } from "../lib/commandRouter.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import { round1 } from "../lib/portions.js";
import { computeTargets, MIN_DAILY_KCAL } from "../lib/targets.js";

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

  const dayToken = args.day || "today";
  const dayLabelPossessive =
    dayToken === "tomorrow"
      ? "tomorrow\u2019s"
      : dayToken === "yesterday"
        ? "yesterday\u2019s"
        : "today\u2019s";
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
 * Summarize one confirm-tier action as a short row for batch confirmation on Change.
 */
function describeConfirmAction(action, appContext = {}) {
  const args = action?.args || {};
  const type = action?.type || "";
  if (type === "swap_dish") {
    const sp = buildSwapPreview({
      action,
      plansByDate: appContext?.plansByDate || null,
      menu: appContext?.menu || null,
      canteen: appContext?.canteen || null,
      todayKey: appContext?.todayKey || "",
      tomorrowKey: appContext?.tomorrowKey || "",
      diet: appContext?.profile?.diet || appContext?.diet || "nonveg",
      allergies: appContext?.preferences?.allergies || appContext?.allergies || [],
      dislikes: appContext?.preferences?.dislikes || appContext?.dislikes || []
    });
    return {
      id: action.id || type,
      title: sp.title,
      detail: sp.oldLabel && sp.newLabel ? `${sp.oldLabel} \u2192 ${sp.newLabel}` : sp.copy,
      canConfirm: sp.canConfirm
    };
  }
  if (type === "add_canteen_item") {
    return {
      id: action.id || type,
      title: `Add ${formatDishName(args.name)} to canteen`,
      detail: `\u20B9${Math.round(Number(args.priceRupees) || 0)}`,
      canConfirm: true
    };
  }
  if (type === "add_menu_dish") {
    const slot = args.mealType ? ` ${getMealLabel(args.mealType).toLowerCase()}` : "";
    const day = args.day === "tomorrow" ? "tomorrow\u2019s" : args.day || "today\u2019s";
    return {
      id: action.id || type,
      title: `Add ${formatDishName(args.dish)} to menu`,
      detail: `${day}${slot} menu`,
      canConfirm: true
    };
  }
  if (type === "remove_menu_dish") {
    return {
      id: action.id || type,
      title: `Remove ${formatDishName(args.dish)} from menu`,
      detail: args.mealType ? getMealLabel(args.mealType) : "Saved mess menu",
      canConfirm: true
    };
  }
  if (type === "edit_menu_dish") {
    return {
      id: action.id || type,
      title: "Update menu dish",
      detail: `${formatDishName(args.oldDish || args.fromDish)} \u2192 ${formatDishName(args.newDish || args.toDish)}`,
      canConfirm: true
    };
  }
  if (type === "plan_day") {
    const days = Number(args.days) > 1 ? `${args.days} days` : args.day === "tomorrow" ? "tomorrow" : "today";
    const styleLabel = args.style === "high_protein" ? " (higher protein)" : args.style === "light" ? " (lighter)" : "";
    const excl = Array.isArray(args.excludeDishes) && args.excludeDishes.length > 0
      ? ` without ${args.excludeDishes.join(", ")}`
      : "";
    return {
      id: action.id || type,
      title: `Plan ${days}${styleLabel}`,
      detail: `${args.mealType ? getMealLabel(args.mealType) : "Full day"}${excl}`,
      canConfirm: true
    };
  }
  if (type === "set_goal" || type === "set_diet" || type === "set_activity") {
    const pp = buildProfileChangePreview({
      action,
      profile: appContext?.profile || null,
      currentTargets: appContext?.targets || null
    });
    return {
      id: action.id || type,
      title: pp?.title || "Update profile",
      detail: pp?.targetsText || pp?.transitionLabel || pp?.copy || "",
      canConfirm: Boolean(pp?.canConfirm)
    };
  }
  if (type === "add_dish_to_plan") {
    return {
      id: action.id || type,
      title: `Add ${formatDishName(args.dish)} to plan`,
      detail: args.mealType ? getMealLabel(args.mealType) : "Plan",
      canConfirm: true
    };
  }
  if (type === "remove_dish_from_plan") {
    return {
      id: action.id || type,
      title: `Remove ${formatDishName(args.dish)} from plan`,
      detail: args.mealType ? getMealLabel(args.mealType) : "Plan",
      canConfirm: true
    };
  }
  if (type === "add_dislike") {
    return {
      id: action.id || type,
      title: `Avoid ${formatDishName(args.item || args.dish)}`,
      detail: "Left out of future plans",
      canConfirm: true
    };
  }
  if (type === "remove_dislike") {
    return {
      id: action.id || type,
      title: `Allow ${formatDishName(args.item || args.dish)} again`,
      detail: "Can appear in future plans",
      canConfirm: true
    };
  }
  if (type === "rename_favourite") {
    return {
      id: action.id || type,
      title: "Rename favourite",
      detail: `${args.oldName || args.fromName} \u2192 ${args.newName || args.toName}`,
      canConfirm: true
    };
  }
  return {
    id: action?.id || type,
    title: action?.preview?.title || `Apply ${type.replace(/_/g, " ")}`,
    detail: action?.preview?.copy || "",
    canConfirm: true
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
