import { getDishAllergenInfo, matchesUserDislike } from "../lib/allergens.js";
import { getLogicalDayKey, getMealLabel, resolveDayFromUserText } from "../lib/dayBoundary.js";
import { isDishAllowedForDiet } from "../lib/dietFilter.js";
import { formatDishName, formatItemDisplayName, formatNumberUnit } from "../lib/dishFormat.js";
import { calculateMealTotals, computeRemainingTarget, formatNumber } from "../lib/nutrition.js";
import { formatNaturalPortion, round1 } from "../lib/portions.js";
import { formatWaterTotal, getWaterForDay } from "../lib/water.js";
import { computeWeeklySummary } from "../lib/weeklySummary.js";
import { shiftDayKey } from "../lib/dayBoundary.js";
import { EXACT_MEDICAL_REFUSAL } from "./cantDoTemplates.js";
import { resolveDayToken } from "./actionValidator.js";
import { executeReadTool } from "./readTools.js";

export function formatTrustSourceLabel(nutritionSource) {
  switch (nutritionSource) {
    case "from-packet":
      return "From the packet";
    case "typical-value":
      return "Typical value";
    case "open-food-facts":
      return "Open Food Facts";
    case "user-entry":
      return "Added by you";
    case "gemini-estimate":
    default:
      return "Gemini estimate";
  }
}

function getDisplayPortion(item) {
  if (!item || typeof item !== "object") return "";
  const natural = formatNaturalPortion(item, { nbsp: true });
  if (natural) return natural;
  const unit = String(item.unit || "").toLowerCase();
  const qty = typeof item.quantity === "number" && Number.isFinite(item.quantity) ? item.quantity : null;
  const count = typeof item.count === "number" && Number.isFinite(item.count) ? item.count : null;

  if (unit === "grams" || unit === "gram" || unit === "g") {
    const gramVal =
      typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0
        ? item.grams
        : qty !== null && qty > 0
          ? qty
          : 0;
    if (gramVal > 0) {
      return formatNumberUnit(Math.max(1, Math.round(gramVal)), "g");
    }
  }

  if (qty !== null) {
    if (unit === "grams" || unit === "g") return formatNumberUnit(Math.round(qty), "g");
    if (unit === "ml") return formatNumberUnit(Math.round(qty), "ml");
    const rounded = Math.round(qty * 2) / 2;
    const label = formatHalf(rounded);
    if (unit === "pieces" || unit === "piece") return `${label}`;
    if (unit === "packet" || unit === "pack") return formatNumberUnit(label, rounded <= 1 ? "packet" : "packets");
    if (unit === "small_packet") return formatNumberUnit(label, rounded <= 1 ? "small packet" : "small packets");
    if (unit === "bottle") return formatNumberUnit(label, rounded <= 1 ? "bottle" : "bottles");
    if (unit === "can") return formatNumberUnit(label, rounded <= 1 ? "can" : "cans");
    if (unit === "scoop") return formatNumberUnit(label, rounded <= 1 ? "scoop" : "scoops");
    if (unit === "bar") return formatNumberUnit(label, rounded <= 1 ? "bar" : "bars");
    if (unit === "bowl") return formatNumberUnit(label, rounded <= 1 ? "bowl" : "bowls");
    if (unit === "handful") return formatNumberUnit(label, rounded <= 1 ? "handful" : "handfuls");
    if (unit === "katori") return formatNumberUnit(label, "katori");
    if (unit === "cup" || unit === "cups") return formatNumberUnit(label, rounded <= 1 ? "cup" : "cups");
    if (unit === "glass" || unit === "glasses") return formatNumberUnit(label, rounded <= 1 ? "glass" : "glasses");
    if (unit === "slice" || unit === "slices") return formatNumberUnit(label, rounded <= 1 ? "slice" : "slices");
    if (unit === "tablespoon" || unit === "tbsp") return formatNumberUnit(label, "tbsp");
    if (unit === "handful" || unit === "handfuls") {
      const count = Math.max(1, Math.round(qty));
      return formatNumberUnit(count, count === 1 ? "handful" : "handfuls");
    }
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
  return formatItemDisplayName(item);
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

export const FRIED_SNACK_RE =
  /\b(samosas?|pakor[ae]s?|pakodas?|kachoris?|puris?|pooris?|bhatur[ae]s?|bhatooras?|vadas?|wadas?|bondas?|bhajjis?|bhajiyas?|aloo\s+tikki|french\s+fries|fries|jalebis?|fried|tal[ae]|puffs?|namkeen|bhujia|mixture|sev|chakli|murukku)\b/i;

/**
 * Return true when a dish/item name looks like a deep-fried snack unsuitable
 * right before exercise if anything else is on the menu.
 */
export function isFriedSnack(itemOrName) {
  const name =
    typeof itemOrName === "string"
      ? itemOrName
      : itemOrName?.dish || itemOrName?.item || itemOrName?.name || "";
  if (!name) return false;
  return FRIED_SNACK_RE.test(String(name));
}

function formatClockHourMin(totalMinutes) {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}` : `${h12}:${String(m).padStart(2, "0")}`;
}

/**
 * Parse workout start time in minutes since midnight relative to `nowDate`.
 * Returns null if no time is specified.
 */
export function parseWorkoutTimeMinutes(args = {}, transcript = "", nowDate = new Date()) {
  const safeNow = nowDate instanceof Date && !Number.isNaN(nowDate.getTime()) ? nowDate : new Date();
  const nowHour = safeNow.getHours();
  const nowMinutes = nowHour * 60 + safeNow.getMinutes();

  const resolveAmPmHour = (rawHour, explicitMeridiem) => {
    let h = Number(rawHour);
    if (!Number.isFinite(h) || h < 0 || h > 23) return null;
    if (explicitMeridiem === "pm") {
      if (h < 12) h += 12;
      return h;
    }
    if (explicitMeridiem === "am") {
      if (h === 12) return 0;
      return h;
    }
    // Hostel convention when no am/pm stated: 4..11 asked from 10 AM onward is PM
    // (e.g. "gym at 6" at 6:08 PM means 18:00, not 06:00).
    if (h >= 1 && h <= 11 && nowHour >= 10) {
      if (h >= 4 || h + 12 >= nowHour - 2) {
        h += 12;
      }
    }
    return h;
  };

  if (Number.isFinite(args?.eventHour)) {
    const minute = Number.isFinite(args?.eventMinute) ? args.eventMinute : 0;
    const h = resolveAmPmHour(args.eventHour, args.eventHour >= 13 ? "pm" : null);
    if (h !== null) return h * 60 + minute;
  }

  const combined = `${args?.contextHint || ""} ${args?.constraint || ""} ${transcript || ""}`.trim();
  const atMatch = /\b(?:at|around|@)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(combined);
  if (atMatch) {
    const min = atMatch[2] ? Math.min(59, Number(atMatch[2])) : 0;
    const h = resolveAmPmHour(Number(atMatch[1]), atMatch[3]?.toLowerCase() || null);
    if (h !== null) return h * 60 + min;
  }

  const explicitMeridiemMatch = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(combined);
  if (explicitMeridiemMatch) {
    const min = explicitMeridiemMatch[2] ? Math.min(59, Number(explicitMeridiemMatch[2])) : 0;
    const h = resolveAmPmHour(Number(explicitMeridiemMatch[1]), explicitMeridiemMatch[3].toLowerCase());
    if (h !== null) return h * 60 + min;
  }

  const bajeMatch = /\b(\d{1,2})(?::(\d{2}))?\s*baje\b/i.exec(combined);
  if (bajeMatch) {
    const min = bajeMatch[2] ? Math.min(59, Number(bajeMatch[2])) : 0;
    const h = resolveAmPmHour(Number(bajeMatch[1]), null);
    if (h !== null) return h * 60 + min;
  }

  if (Number.isFinite(args?.timeAvailableMin) && args.timeAvailableMin >= 0) {
    return nowMinutes + Math.round(args.timeAvailableMin);
  }

  return null;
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
    const resolvedDayKey =
      (args.resolvedDayKey && /^\d{4}-\d{2}-\d{2}$/.test(args.resolvedDayKey) && args.resolvedDayKey) ||
      (appContext.transcript
        ? resolveDayFromUserText({
            text: appContext.transcript,
            todayKey,
            screenDayKey: appContext.screenDayKey || todayKey
          }).dayKey
        : resolveDayToken(args.day || args.dayKey, todayKey) || todayKey);
    const filteredForDay = allMeals.filter((m) => {
      if (!m || typeof m !== "object") return false;
      const mKey = typeof m.dayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.dayKey.trim())
        ? m.dayKey.trim()
        : typeof m.timestamp === "number" && Number.isFinite(m.timestamp)
          ? getLogicalDayKey(m.timestamp)
          : "";
      return mKey === resolvedDayKey;
    });
    const mealsForCalc = allMeals.length > 0 ? filteredForDay : dayMeals;
    const calcTotals = sumMealTotals(mealsForCalc);
    if (!targets || !Number.isFinite(targets.kcal) || targets.kcal <= 0) {
      return {
        type,
        heading: "No daily target set yet.",
        sections: [],
        copy: `You\u2019ve logged ${formatNumberUnit(formatNumber(calcTotals.kcal), "kcal")} and ${formatNumberUnit(Math.round(calcTotals.protein), "g")} protein today. Set your target on the You page to see what\u2019s left.`,
        primaryButton: { label: "Open You", actionType: "open_you" },
        secondaryButton: { label: "Back" }
      };
    }

    const leftKcal = computeRemainingTarget(targets.kcal, calcTotals.kcal);
    const leftProtein = computeRemainingTarget(targets.protein || 0, calcTotals.protein);
    const sections = [];

    const upcomingSlot = ["breakfast", "lunch", "snacks", "dinner"].find(
      (slot) => !mealsForCalc.some((m) => m?.mealType === slot)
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
      kind: "user_data",
      isEstimate: false,
      heading,
      sections,
      copy: `${formatNumberUnit(formatNumber(calcTotals.kcal), "kcal")} and ${formatNumberUnit(Math.round(calcTotals.protein), "g")} protein logged so far.`,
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

  if (type === "medical_refusal") {
    return {
      type,
      kind: "medical",
      heading: "I can\u2019t give medical advice.",
      sections: [],
      copy: EXACT_MEDICAL_REFUSAL,
      primaryButton: { label: "See where numbers come from", actionType: "open_sources" },
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "other_topic") {
    return {
      type,
      kind: "other",
      isEstimate: false,
      heading: "I can help with your meals, water, mess menu, and daily targets.",
      sections: [],
      copy: "",
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "data_answer") {
    const text = String(args.text || args.heading || "").trim();
    return {
      type,
      kind: "user_data",
      isEstimate: false,
      heading: text || "Here\u2019s what I found.",
      sections: [],
      copy: "",
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "general_food_answer") {
    return {
      type,
      kind: "general_food",
      isEstimate: true,
      heading: args.heading || "Food estimate",
      sections: [],
      copy: `${args.text || "This is a general estimate."} Estimate only.`,
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "dish_nutrition") {
    const serverNutrition = action?.nutrition && typeof action.nutrition === "object" ? action.nutrition : null;
    if (serverNutrition && typeof serverNutrition.kcal === "number") {
      const trustLabel = formatTrustSourceLabel(serverNutrition.nutritionSource);
      const qtyNum = Number.isFinite(serverNutrition.quantity)
        ? serverNutrition.quantity
        : Number.isFinite(args.quantity)
          ? args.quantity
          : 1;
      const qtyText = qtyNum !== 1 ? `${qtyNum} ` : "";
      const dishLabel = formatDishName(serverNutrition.item || serverNutrition.dish || args.dish || "that food");
      const allergenNote =
        serverNutrition.allergensKnown === false
          ? "Allergens unknown."
          : Array.isArray(serverNutrition.allergens) && serverNutrition.allergens.length > 0
            ? `Contains: ${serverNutrition.allergens.join(", ")}.`
            : "";
      const copyParts = [trustLabel, allergenNote].filter(Boolean);
      return {
        type,
        kind: "data",
        nutritionSource: serverNutrition.nutritionSource || "gemini-estimate",
        trustLabel,
        allergenNote,
        isEstimate:
          serverNutrition.nutritionSource === "gemini-estimate" ||
          serverNutrition.nutritionSource === "typical-value",
        heading: `${formatNumberUnit(formatNumber(serverNutrition.kcal), "kcal")} in ${qtyText}${dishLabel}.`,
        sections: [
          {
            title: `${trustLabel} (${formatNumberUnit(Math.round(serverNutrition.grams || 0), "g")})`,
            items: [
              { name: "Calories", right: formatNumberUnit(formatNumber(serverNutrition.kcal), "kcal"), marked: true },
              { name: "Protein", right: formatNumberUnit(round1(serverNutrition.protein || 0), "g"), marked: true },
              { name: "Carbs", right: formatNumberUnit(round1(serverNutrition.carbs || 0), "g"), muted: true },
              { name: "Fat", right: formatNumberUnit(round1(serverNutrition.fat || 0), "g"), muted: true }
            ]
          }
        ],
        copy: copyParts.join(" "),
        primaryButton: null,
        secondaryButton: { label: "Back" }
      };
    }

    const info = executeReadTool(
      "get_dish_nutrition",
      { dish: args.dish, quantity: args.quantity || 1, unit: args.unit },
      appContext
    );
    if (!info?.found) {
      return {
        type,
        kind: "general_food",
        isEstimate: true,
        heading: `No table match for ${formatDishName(args.dish || "that dish")}.`,
        sections: [],
        copy: "Try another spelling or log it with a photo.",
        primaryButton: null,
        secondaryButton: { label: "Back" }
      };
    }
    const qtyText = args.quantity && args.quantity !== 1 ? `${args.quantity} ` : "";
    return {
      type,
      kind: "data",
      nutritionSource: "typical-value",
      trustLabel: "Typical value",
      isEstimate: true,
      heading: `${formatNumberUnit(formatNumber(info.kcal), "kcal")} in ${qtyText}${info.dish}.`,
      sections: [
        {
          title: `Typical value (${formatNumberUnit(info.grams, "g")})`,
          items: [
            { name: "Calories", right: formatNumberUnit(formatNumber(info.kcal), "kcal"), marked: true },
            { name: "Protein", right: formatNumberUnit(info.protein, "g"), marked: true },
            { name: "Carbs", right: formatNumberUnit(info.carbs, "g"), muted: true },
            { name: "Fat", right: formatNumberUnit(info.fat, "g"), muted: true }
          ]
        }
      ],
      copy: "Typical value from Plate Copilot\u2019s dish table.",
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "compare_weeks") {
    const stats = executeReadTool(
      "get_week_totals",
      { compareWithPrevious: true },
      appContext,
      { todayKey }
    );
    const prev = stats?.previousWeek || { loggedDaysCount: 0, avgKcal: 0, avgProtein: 0, avgWaterMl: 0 };
    const deltaKcal = stats.avgKcal - prev.avgKcal;
    const deltaProtein = round1(stats.avgProtein - prev.avgProtein);
    const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${Math.abs(n)}` : "0");
    return {
      type,
      kind: "data",
      heading:
        prev.loggedDaysCount === 0
          ? "No logs last week to compare yet."
          : `${sign(deltaKcal)} kcal/day vs last week.`,
      sections: [
        {
          title: "This week vs last week",
          items: [
            {
              name: "Daily calories",
              right: `${formatNumber(stats.avgKcal)} vs ${formatNumber(prev.avgKcal)}`,
              marked: true
            },
            {
              name: "Daily protein",
              right: `${stats.avgProtein} g vs ${prev.avgProtein} g`,
              marked: true
            },
            {
              name: "Days logged",
              right: `${stats.loggedDaysCount} vs ${prev.loggedDaysCount}`,
              muted: true
            }
          ]
        }
      ],
      copy:
        prev.loggedDaysCount === 0
          ? `This week averages ${formatNumberUnit(formatNumber(stats.avgKcal), "kcal")} and ${formatNumberUnit(stats.avgProtein, "g")} protein across ${stats.loggedDaysCount} logged days.`
          : `Protein changed by ${sign(deltaProtein)} g/day compared with the week before.`,
      primaryButton: { label: "See full week", actionType: "open_week" },
      secondaryButton: { label: "Back" }
    };
  }

  if (type === "week_summary") {
    const targetDayKey = args.resolvedDayKey || todayKey;
    const isYesterday = targetDayKey === shiftDayKey(todayKey, -1);
    const metric = String(args.metric || "").toLowerCase();

    if (isYesterday || (args.day && args.day !== "today" && args.day !== "week")) {
      const dayInfo = executeReadTool("get_day_meals", { day: targetDayKey }, appContext, { todayKey });
      const waterInfo = executeReadTool("get_water", { day: targetDayKey }, appContext, { todayKey });
      if (metric === "water") {
        return {
          type,
          kind: "data",
          heading: `${waterInfo.formatted} logged.`,
          sections: [],
          copy: `Goal is ${formatWaterTotal(waterInfo.goalMl)}.`,
          primaryButton: null,
          secondaryButton: { label: "Back" }
        };
      }
      if (dayInfo.mealCount === 0) {
        return {
          type,
          kind: "data",
          heading: isYesterday ? "Nothing logged yesterday." : "Nothing logged that day.",
          sections: [],
          copy: "Tap a day in Your progress to log meals.",
          primaryButton: { label: "Open Week", actionType: "open_week" },
          secondaryButton: { label: "Back" }
        };
      }
      const heading =
        metric === "protein"
          ? `${formatNumberUnit(dayInfo.totals.protein, "g")} protein ${isYesterday ? "yesterday" : "that day"}.`
          : `${formatNumberUnit(formatNumber(dayInfo.totals.kcal), "kcal")} ${isYesterday ? "yesterday" : "that day"}.`;
      return {
        type,
        kind: "data",
        heading,
        sections: [
          {
            title: isYesterday ? "Yesterday" : targetDayKey,
            items: dayInfo.meals.map((m) => ({
              name: getMealLabel(m.mealType),
              right:
                metric === "protein"
                  ? formatNumberUnit(m.protein, "g")
                  : `${formatNumberUnit(formatNumber(m.kcal), "kcal")}`,
              marked: true
            }))
          }
        ],
        copy: `Total: ${formatNumberUnit(formatNumber(dayInfo.totals.kcal), "kcal")} and ${formatNumberUnit(dayInfo.totals.protein, "g")} protein.`,
        primaryButton: null,
        secondaryButton: { label: "Back" }
      };
    }

    if (metric === "water") {
      const ml = getWaterForDay(waterByDate, targetDayKey);
      return {
        type,
        kind: "data",
        heading: `${formatWaterTotal(ml)} today.`,
        sections: [],
        copy: ml === 0 ? "No water logged yet today." : "Logged on this phone.",
        primaryButton: null,
        secondaryButton: { label: "Back" }
      };
    }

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
  const rawNow = appContext.now;
  const nowDate = rawNow instanceof Date ? rawNow : rawNow !== undefined ? new Date(rawNow) : new Date();
  const safeNow = Number.isNaN(nowDate.getTime()) ? new Date() : nowDate;
  const nowMinutes = safeNow.getHours() * 60 + safeNow.getMinutes();

  const hint = String(args.contextHint || args.constraint || "").toLowerCase();
  const transcriptText = String(appContext.transcript || "").toLowerCase();
  const isGymQuery = /\b(gym|workout|train|training|run|running|exercise|football|cricket)\b/.test(
    `${hint} ${transcriptText}`
  );
  const eventMinutes = parseWorkoutTimeMinutes(args, appContext.transcript || "", safeNow);

  const snacksPlan = Array.isArray(activePlan?.meals?.snacks) ? activePlan.meals.snacks : [];
  const dinnerPlan = Array.isArray(activePlan?.meals?.dinner) ? activePlan.meals.dinner : [];
  const lunchPlan = Array.isArray(activePlan?.meals?.lunch) ? activePlan.meals.lunch : [];
  const menuSnacks = (Array.isArray(menuDay?.meals?.snacks) ? menuDay.meals.snacks : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.dish || entry?.name || ""))
    .filter((name) => isAllowedFood(name, { diet, allergies, dislikes, menu, canteen: canteenItems }));
  const menuDinner = (Array.isArray(menuDay?.meals?.dinner) ? menuDay.meals.dinner : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.dish || entry?.name || ""))
    .filter((name) => isAllowedFood(name, { diet, allergies, dislikes, menu, canteen: canteenItems }));
  const menuLunch = (Array.isArray(menuDay?.meals?.lunch) ? menuDay.meals.lunch : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.dish || entry?.name || ""))
    .filter((name) => isAllowedFood(name, { diet, allergies, dislikes, menu, canteen: canteenItems }));

  const requestedSlot = args.mealType || "dinner";
  const slotPlan = Array.isArray(activePlan?.meals?.[requestedSlot]) ? activePlan.meals[requestedSlot] : [];

  if (isGymQuery) {
    const workoutHasPassed =
      (eventMinutes !== null && eventMinutes <= nowMinutes) ||
      (eventMinutes === null && nowMinutes >= 19 * 60);
    const isMorningGym = eventMinutes !== null ? eventMinutes < 12 * 60 : safeNow.getHours() < 12;

    const postMealLabel = isMorningGym ? "lunch" : "dinner";
    const postPlan = isMorningGym ? lunchPlan : dinnerPlan;
    const postMenu = isMorningGym ? menuLunch : menuDinner;

    const postItems =
      postPlan.length > 0
        ? postPlan.slice(0, 4).map((item) => ({
            name: getItemName(item),
            right: getDisplayPortion(item),
            marked: true
          }))
        : postMenu.slice(0, 4).map((name, idx) => ({
            name: formatDishName(name),
            right: "",
            marked: idx < 3
          }));

    const nonFriedPlanSnacks = snacksPlan.filter((item) => !isFriedSnack(item));
    const nonFriedMenuSnacks = menuSnacks.filter((name) => !isFriedSnack(name));
    const hadFriedInPlanOrMenu =
      snacksPlan.some((item) => isFriedSnack(item)) || menuSnacks.some((name) => isFriedSnack(name));

    let preItems = [];
    let preFromPlan = [];
    if (!workoutHasPassed) {
      if (nonFriedPlanSnacks.length > 0) {
        preFromPlan = nonFriedPlanSnacks.slice(0, 3);
        preItems = preFromPlan.map((item) => ({
          name: getItemName(item),
          right: getDisplayPortion(item),
          marked: true
        }));
      } else if (nonFriedMenuSnacks.length > 0) {
        preItems = nonFriedMenuSnacks.slice(0, 3).map((name) => ({
          name: formatDishName(name),
          right: "",
          marked: true
        }));
      }
    }

    if (postItems.length > 0 || preItems.length > 0) {
      const sections = [];
      if (!workoutHasPassed && preItems.length > 0) {
        const beforeMinutes = eventMinutes !== null ? eventMinutes - 60 : nowMinutes;
        const beforeLabel =
          eventMinutes !== null && eventMinutes - nowMinutes <= 30
            ? "Before, right now"
            : beforeMinutes <= nowMinutes
              ? "Before, soon"
              : `Before, around ${formatClockHourMin(beforeMinutes)}`;
        sections.push({
          title: beforeLabel,
          items: preItems
        });
      }
      if (postItems.length > 0) {
        sections.push({
          title: `After, at ${postMealLabel}`,
          items: postItems
        });
      }

      const totalsSource = [
        ...preFromPlan,
        ...(postPlan.length > 0 ? postPlan : [])
      ];
      const combinedTotals = calculateMealTotals(totalsSource);
      const totalsNote =
        combinedTotals.kcal > 0
          ? `About ${formatNumberUnit(formatNumber(combinedTotals.kcal), "kcal")} and ${formatNumberUnit(Math.round(round1(combinedTotals.protein)), "g")} protein.`
          : "";

      if (workoutHasPassed) {
        const timeStr = eventMinutes !== null ? formatClockHourMin(eventMinutes) : null;
        return {
          type,
          heading: `Focus on ${postMealLabel} after your workout.`,
          sections,
          copy: [
            timeStr ? `${timeStr} has passed, so here\u2019s what\u2019s still ahead.` : "Here\u2019s what\u2019s still ahead today.",
            totalsNote
          ]
            .filter(Boolean)
            .join(" "),
          primaryButton: postPlan.length > 0 ? { label: "Use this plan", actionType: "use_plan" } : null,
          secondaryButton: { label: "Leave it" }
        };
      }

      if (preItems.length === 0) {
        return {
          type,
          heading: hadFriedInPlanOrMenu
            ? `Skip fried snacks before gym. Have ${postMealLabel} after.`
            : `Have a bigger ${postMealLabel} after.`,
          sections,
          copy: [
            hadFriedInPlanOrMenu
              ? "Only fried snacks are on the menu right now, so keep it light before exercise and eat well after."
              : "",
            totalsNote
          ]
            .filter(Boolean)
            .join(" "),
          primaryButton: postPlan.length > 0 ? { label: "Use this plan", actionType: "use_plan" } : null,
          secondaryButton: { label: "Leave it" }
        };
      }

      return {
        type,
        heading: `Eat the snacks, then a bigger ${postMealLabel}.`,
        sections,
        copy: [
          hadFriedInPlanOrMenu ? "Left out fried snacks before exercise." : "",
          totalsNote ? (preFromPlan.length > 0 && postPlan.length > 0 ? `Together that\u2019s ${totalsNote.toLowerCase()}` : totalsNote) : ""
        ]
          .filter(Boolean)
          .join(" "),
        primaryButton: { label: "Use this plan", actionType: "use_plan" },
        secondaryButton: { label: "Leave it" }
      };
    }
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

export const DID_NOT_GET_MESSAGE = "I didn't get that. Try saying it another way.";
export const PLAIN_OTHER_TOPIC_LINE =
  "I can help with your meals, water, mess menu, and daily targets.";

const GENERIC_SERVER_HEADINGS = new Set([
  "food note",
  "general food note",
  "answer",
  "data note",
  "nutrition note",
  "summary",
  "info",
  "food estimate"
]);

/**
 * Convert a server `answer` payload into the Advice screen's `answerData` shape.
 * - `kind: "user_data"` -> never marked as an estimate note; short answer as heading.
 * - `kind: "other"` -> always ONE plain line about what the app can do.
 * - `kind: "medical"` -> exact required refusal sentence.
 * - `kind: "general_food"` -> shows answer text as heading when heading is generic.
 * @param {object} answer
 */
export function buildAdviceFromServerAnswer(answer = {}) {
  const kind = String(answer?.kind || "").trim().toLowerCase();
  const rawHeading = String(answer?.heading || "").trim();
  const rawText = String(answer?.text || "").trim();

  if (kind === "other") {
    return {
      type: "other_topic",
      kind: "other",
      isEstimate: false,
      heading: PLAIN_OTHER_TOPIC_LINE,
      sections: [],
      copy: "",
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  if (kind === "medical") {
    return {
      type: "medical_refusal",
      kind: "medical",
      isEstimate: false,
      heading: "I can\u2019t give medical advice.",
      sections: [],
      copy: EXACT_MEDICAL_REFUSAL,
      primaryButton: { label: "See where numbers come from", actionType: "open_sources" },
      secondaryButton: { label: "Back" }
    };
  }

  if (kind === "user_data") {
    const isGeneric = !rawHeading || GENERIC_SERVER_HEADINGS.has(rawHeading.toLowerCase());
    const useTextAsHeading = isGeneric || rawText.length <= 140;
    return {
      type: "data_answer",
      kind: "user_data",
      isEstimate: false,
      heading: useTextAsHeading ? rawText || rawHeading : rawHeading,
      sections: [],
      copy: useTextAsHeading ? "" : rawText,
      primaryButton: null,
      secondaryButton: { label: "Back" }
    };
  }

  const isGenericHeading = !rawHeading || GENERIC_SERVER_HEADINGS.has(rawHeading.toLowerCase());
  const heading = isGenericHeading ? rawText || rawHeading || "Here\u2019s a quick note." : rawHeading;
  const copy = isGenericHeading ? "" : rawText;
  return {
    type: kind || "answer",
    kind: kind || "general_food",
    isEstimate: Boolean(answer?.isEstimate),
    heading,
    sections: [],
    copy,
    primaryButton: null,
    secondaryButton: { label: "Back" }
  };
}

/**
 * Fallback Advice payload when a server reply has no actions, no answer, no clarify, and no cantDo.
 */
export function buildDidNotGetAdvice() {
  return {
    type: "empty",
    kind: "empty",
    isEstimate: false,
    heading: DID_NOT_GET_MESSAGE,
    sections: [],
    copy: "",
    primaryButton: null,
    secondaryButton: { label: "Back" }
  };
}
