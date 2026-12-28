import { getDishAllergenInfo, matchesUserDislike } from "../lib/allergens.js";
import { getLogicalDayKey, getMealLabel } from "../lib/dayBoundary.js";
import { isDishAllowedForDiet } from "../lib/dietFilter.js";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { calculateMealTotals, formatNumber } from "../lib/nutrition.js";
import { round1 } from "../lib/portions.js";
import { formatWaterTotal } from "../lib/water.js";
import { computeWeeklySummary } from "../lib/weeklySummary.js";

function getDisplayPortion(item) {
  if (!item || typeof item !== "object") return "";
  const unit = String(item.unit || "").toLowerCase();
  const qty = typeof item.quantity === "number" && Number.isFinite(item.quantity) ? item.quantity : null;
  const count = typeof item.count === "number" && Number.isFinite(item.count) ? item.count : null;

  if (qty !== null) {
    const rounded = Math.round(qty * 2) / 2;
    const label = formatHalf(rounded);
    if (unit === "pieces" || unit === "piece") return `${label}`;
    if (unit === "katori") return formatNumberUnit(label, "katori");
    if (unit === "cup" || unit === "cups") return formatNumberUnit(label, rounded <= 1 ? "cup" : "cups");
    if (unit === "glass" || unit === "glasses") return formatNumberUnit(label, rounded <= 1 ? "glass" : "glasses");
    if (unit === "slice" || unit === "slices") return formatNumberUnit(label, rounded <= 1 ? "slice" : "slices");
    if (unit === "tablespoon" || unit === "tbsp") return formatNumberUnit(label, "tbsp");
    return `${label}`;
  }
  if (count !== null && count > 0) return `${Math.round(count)}`;
  if (typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
    return formatNumberUnit(Math.round(item.grams), "g");
  }
  return "1";
}

function formatHalf(num) {
  if (!Number.isFinite(num) || num <= 0) return "0";
  const whole = Math.floor(num);
  const frac = num - whole;
  if (Math.abs(frac - 0.5) < 0.05) {
    return whole > 0 ? `${whole}\u00BD` : "\u00BD";
  }
  return String(Math.round(num));
}

function getItemName(item) {
  return formatDishName(String(item?.dish || item?.item || item?.name || "").trim());
}

function isAllowedFood(name, { diet, allergies, dislikes, menu, canteen }) {
  if (!name) return false;
  if (matchesUserDislike(name, dislikes)) return false;
  if (Array.isArray(allergies) && allergies.length > 0) {
    const info = getDishAllergenInfo(name, allergies);
    if (info.matchedAllergens.length > 0) return false;
  }
  if (!isDishAllowedForDiet(name, diet || "nonveg", { menu, canteen })) return false;
  return true;
}

function sumMealTotals(meals = []) {
  const allItems = meals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
  return calculateMealTotals(allItems);
}

/**
 * Compute deterministic answer content for ALL "answer" tier tools.
 * Every number comes strictly from plain app code — NEVER from Gemini.
 *
 * @param {object} action
 * @param {object} appContext
 * @returns {{
 *   type: string,
 *   heading: string,
 *   sections: Array<{ title: string, items: Array<{ name: string, right: string, marked?: boolean, muted?: boolean }> }>,
 *   copy: string,
 *   primaryButton?: { label: string, actionType: string } | null,
 *   secondaryButton?: { label: string } | null
 * }}
 */
export function buildCodeAnswer(action, appContext = {}) {
  const type = action?.type || "";
  const args = action?.args || {};
  const todayKey = appContext.todayKey || getLogicalDayKey(new Date());
  const dayMeals = Array.isArray(appContext.dayMeals) ? appContext.dayMeals : [];
  const allMeals = Array.isArray(appContext.meals) ? appContext.meals : dayMeals;
  const targets = appContext.targets || null;
  const activePlan = appContext.activePlan || null;
  const menuDay = appContext.menuDay || null;
  const menu = appContext.menu || null;
  const canteenItems = Array.isArray(appContext.canteenItems)
    ? appContext.canteenItems
    : Array.isArray(appContext.canteen)
      ? appContext.canteen
      : [];
  const diet = appContext.diet || "nonveg";
  const allergies = Array.isArray(appContext.allergies) ? appContext.allergies : [];
  const dislikes = Array.isArray(appContext.dislikes) ? appContext.dislikes : [];
  const waterByDate = appContext.waterByDate || {};

  const eatenTotals = sumMealTotals(dayMeals);

  if (type === "what_is_left") {
    if (!targets || !Number.isFinite(targets.kcal) || targets.kcal <= 0) {
      return {
        type,
        heading: "No daily target set yet.",
        sections: [],
        copy: `You\u2019ve logged ${formatNumberUnit(formatNumber(eatenTotals.kcal), "kcal")} and ${formatNumberUnit(Math.round(eatenTotals.protein), "g")} protein today. Set your target on the You page to see what\u2019s left.`,
        primaryButton: { label: "Open You", actionType: "open_you" },
        secondaryButton: { label: "Back" }
      };
    }

    const leftKcal = Math.max(0, Math.round(targets.kcal - eatenTotals.kcal));
    const leftProtein = Math.max(0, Math.round((targets.protein || 0) - eatenTotals.protein));
    const sections = [];

    const upcomingSlot = ["breakfast", "lunch", "snacks", "dinner"].find(
      (slot) => !dayMeals.some((m) => m?.mealType === slot)
    );
    const plannedItems = upcomingSlot && Array.isArray(activePlan?.meals?.[upcomingSlot])
      ? activePlan.meals[upcomingSlot]
      : [];

    if (plannedItems.length > 0) {
      sections.push({
        title: `Next up: ${getMealLabel(upcomingSlot)}`,
        items: plannedItems.slice(0, 5).map((item) => ({
          name: getItemName(item),
          right: getDisplayPortion(item),
          marked: true
        }))
      });
    }

    const heading =
      leftKcal > 0
        ? `About ${formatNumberUnit(formatNumber(leftKcal), "kcal")} and ${formatNumberUnit(leftProtein, "g")} protein left.`
        : `You\u2019ve reached today\u2019s ${formatNumberUnit(formatNumber(targets.kcal), "kcal")} estimate.`;

    return {
      type,
      heading,
      sections,
      copy: `${formatNumberUnit(formatNumber(eatenTotals.kcal), "kcal")} and ${formatNumberUnit(Math.round(eatenTotals.protein), "g")} protein logged so far.`,
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "explain_number") {
    if (!targets || !Number.isFinite(targets.kcal) || targets.kcal <= 0) {
      return {
        type,
        heading: "No target set yet.",
        sections: [],
        copy: "Add your details on the You page to work out a daily meal planning estimate. Nothing leaves your phone.",
        primaryButton: { label: "Open You", actionType: "open_you" },
        secondaryButton: { label: "Back" }
      };
    }

    const metric = String(args.metric || "target").toLowerCase();
    const isProtein = metric.includes("protein");
    const heading = isProtein
      ? `${formatNumberUnit(Math.round(targets.protein), "g")} protein a day.`
      : `${formatNumberUnit(formatNumber(targets.kcal), "kcal")} a day.`;

    const lines = [];
    if (Number.isFinite(targets.maintenanceKcal) && targets.maintenanceKcal > 0) {
      lines.push(`Maintenance is roughly ${formatNumberUnit(formatNumber(targets.maintenanceKcal), "kcal")}.`);
    }
    if (targets.effectiveGoal === "gain") {
      lines.push("Your target adds a small surplus for steady weight gain.");
    } else if (targets.effectiveGoal === "lose") {
      lines.push("Your target trims a modest amount below maintenance.");
    } else {
      lines.push("Your target matches maintenance.");
    }
    if (Number.isFinite(targets.protein) && targets.protein > 0) {
      lines.push(`Protein target is ${formatNumberUnit(Math.round(targets.protein), "g")} across the day.`);
    }
    if (targets.goalAdjustedNote) {
      lines.push(targets.goalAdjustedNote);
    }

    return {
      type,
      heading,
      sections: [
        {
          title: "Daily breakdown",
          items: [
            { name: "Calories", right: formatNumberUnit(formatNumber(targets.kcal), "kcal"), marked: !isProtein },
            { name: "Protein", right: formatNumberUnit(Math.round(targets.protein || 0), "g"), marked: isProtein },
            ...(Number.isFinite(targets.carbs) ? [{ name: "Carbs", right: formatNumberUnit(Math.round(targets.carbs), "g"), muted: true }] : []),
            ...(Number.isFinite(targets.fat) ? [{ name: "Fat", right: formatNumberUnit(Math.round(targets.fat), "g"), muted: true }] : [])
          ]
        }
      ],
      copy: lines.join(" "),
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "canteen_options") {
    const budget = Number.isFinite(args.budgetRupees) ? Math.round(args.budgetRupees) : 60;
    const allowed = canteenItems.filter((item) => {
      const name = String(item?.name || item?.dish || "").trim();
      const price = typeof item?.priceRupees === "number" ? item.priceRupees : null;
      if (!name || price === null || !Number.isFinite(price) || price > budget) return false;
      return isAllowedFood(name, { diet, allergies, dislikes, menu, canteen: canteenItems });
    });

    allowed.sort((a, b) => (a.priceRupees || 0) - (b.priceRupees || 0));

    if (allowed.length === 0) {
      return {
        type,
        heading: `Nothing listed under \u20B9${budget}.`,
        sections: [],
        copy:
          canteenItems.length === 0
            ? "Add your canteen items in Menu so I can pick real options inside your budget."
            : "Try raising the budget or check the canteen board.",
        primaryButton: { label: "Open Menu", actionType: "open_menu" },
        secondaryButton: { label: "Back" }
      };
    }

    return {
      type,
      heading: `Canteen options under \u20B9${budget}.`,
      sections: [
        {
          title: `Fits your budget`,
          items: allowed.slice(0, 6).map((item, idx) => ({
            name: formatDishName(String(item.name || item.dish).trim()),
            right: `\u20B9${Math.round(item.priceRupees)}`,
            marked: idx < 2,
            muted: idx >= 2
          }))
        }
      ],
      copy: "Prices come from your saved canteen list.",
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "week_summary") {
    const summary = computeWeeklySummary({
      meals: allMeals,
      targets,
      waterByDate,
      todayKey
    });

    if (summary.loggedDaysCount === 0) {
      return {
        type,
        heading: "No meals logged this week yet.",
        sections: [],
        copy: "Log a meal with a photo or tap I ate this, and your week will fill in here.",
        primaryButton: { label: "Open Week", actionType: "open_week" },
        secondaryButton: { label: "Back" }
      };
    }

    const avgItems = [
      { name: "Days logged", right: `${summary.loggedDaysCount} of 7`, marked: false },
      { name: "Daily average", right: formatNumberUnit(formatNumber(summary.avgKcal), "kcal"), marked: true },
      { name: "Protein average", right: formatNumberUnit(Math.round(summary.avgProtein), "g"), marked: true }
    ];
    if (summary.avgWaterMl !== null && summary.avgWaterMl !== undefined) {
      avgItems.push({ name: "Water average", right: formatWaterTotal(summary.avgWaterMl), muted: true });
    }

    return {
      type,
      heading: summary.needsMoreDays
        ? `${summary.loggedDaysCount} ${summary.loggedDaysCount === 1 ? "day" : "days"} logged so far.`
        : `${formatNumberUnit(formatNumber(summary.avgKcal), "kcal")} a day on average.`,
      sections: [{ title: summary.rangeLabel || "Last 7 days", items: avgItems }],
      copy: summary.encouragement || summary.shortfallMessage || "Keep logging what you eat for a clearer picture.",
      primaryButton: { label: "See full week", actionType: "open_week" },
      secondaryButton: { label: "Back" }
    };
  }

  // Default: suggest_meal (handles gym/workout timing, next meal, or general suggestion)
  const hint = String(args.contextHint || "").toLowerCase();
  const isGymQuery = /\b(gym|workout|train|training|run|running|exercise|football|cricket)\b/.test(hint);
  const eventHour = Number.isFinite(args.eventHour) ? args.eventHour : null;

  const snacksPlan = Array.isArray(activePlan?.meals?.snacks) ? activePlan.meals.snacks : [];
  const dinnerPlan = Array.isArray(activePlan?.meals?.dinner) ? activePlan.meals.dinner : [];
  const requestedSlot = args.mealType || "dinner";
  const slotPlan = Array.isArray(activePlan?.meals?.[requestedSlot]) ? activePlan.meals[requestedSlot] : [];

  if (isGymQuery && (snacksPlan.length > 0 || dinnerPlan.length > 0)) {
    const sections = [];
    if (snacksPlan.length > 0) {
      const beforeHour = eventHour !== null ? (eventHour === 0 ? 23 : eventHour - 1) : 5;
      sections.push({
        title: `Before, around ${beforeHour > 12 ? beforeHour - 12 : beforeHour}`,
        items: snacksPlan.slice(0, 3).map((item) => ({
          name: getItemName(item),
          right: getDisplayPortion(item),
          marked: true
        }))
      });
    }
    if (dinnerPlan.length > 0) {
      sections.push({
        title: "After, at dinner",
        items: dinnerPlan.slice(0, 4).map((item) => ({
          name: getItemName(item),
          right: getDisplayPortion(item),
          marked: true
        }))
      });
    }

    const combinedTotals = calculateMealTotals([...snacksPlan, ...dinnerPlan]);
    return {
      type,
      heading: "Eat the snacks, then a bigger dinner.",
      sections,
      copy:
        combinedTotals.kcal > 0
          ? `Together that\u2019s about ${formatNumberUnit(formatNumber(combinedTotals.kcal), "kcal")} and ${formatNumberUnit(Math.round(round1(combinedTotals.protein)), "g")} protein.`
          : "",
      primaryButton: { label: "Use this plan", actionType: "use_plan" },
      secondaryButton: { label: "Leave it" }
    };
  }

  if (slotPlan.length > 0) {
    const slotTotals = calculateMealTotals(slotPlan);
    return {
      type,
      heading: `${getMealLabel(requestedSlot)} from your plan.`,
      sections: [
        {
          title: getMealLabel(requestedSlot),
          items: slotPlan.slice(0, 5).map((item) => ({
            name: getItemName(item),
            right: getDisplayPortion(item),
            marked: true
          }))
        }
      ],
      copy: `About ${formatNumberUnit(formatNumber(slotTotals.kcal), "kcal")} and ${formatNumberUnit(Math.round(slotTotals.protein), "g")} protein.`,
      primaryButton: { label: "Back to home", actionType: "go_home" },
      secondaryButton: null
    };
  }

  // Fallback to menu items for that meal slot if no plan exists yet
  const menuList = Array.isArray(menuDay?.meals?.[requestedSlot]) ? menuDay.meals[requestedSlot] : [];
  const filteredMenu = menuList
    .map((entry) => (typeof entry === "string" ? entry : entry?.dish || entry?.name || ""))
    .filter((name) => isAllowedFood(name, { diet, allergies, dislikes, menu, canteen: canteenItems }));

  if (filteredMenu.length > 0) {
    return {
      type,
      heading: `On the menu for ${getMealLabel(requestedSlot).toLowerCase()}.`,
      sections: [
        {
          title: getMealLabel(requestedSlot),
          items: filteredMenu.slice(0, 5).map((name, idx) => ({
            name: formatDishName(name),
            right: "",
            marked: idx < 3
          }))
        }
      ],
      copy: "Make a plan from the menu to get exact portions.",
      primaryButton: { label: "Back to home", actionType: "go_home" },
      secondaryButton: null
    };
  }

  return {
    type,
    heading: "Upload your menu for meal picks.",
    sections: [],
    copy: "Once your mess menu is saved, I can suggest exact dishes and portions from it.",
    primaryButton: { label: "Open Menu", actionType: "open_menu" },
    secondaryButton: { label: "Back" }
  };
}
