import { cleanDishName, getDishAllergenInfo, matchesUserDislike } from "./allergens.js";
import {
  formatShortDate,
  getLogicalDayKey,
  MEAL_LABELS,
  MEAL_TYPES,
  parseDayKey,
  shiftDayKey
} from "./dayBoundary.js";
import { calculateMealTotals, computeRemainingTarget, formatAllFourMacrosLine } from "./nutrition.js";

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday"
];

const CHAPATI_RE = /\b(chapat+i|roti|phulka|fulka|tawa\s+roti|butter\s+chapat+i|tandoori\s+roti)\b/i;
const BANANA_RE = /\b(banana|bananas|kela)\b/i;
const FRIED_SNACK_RE =
  /\b(samosa|pakor[ae]|pakoda|kachori|vada|fries|bhaji|bhajiya|puri|poori|bhatur[ae]|bonda|cutlet)s?\b/i;

const PREFERRED_UNTOUCHED_RE = /\b(lauki|ghiya|tinda|karela|turai|tori|cabbage|baingan|brinjal|daliya|khichdi)\b/i;

function getMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string" && meal.dayKey.trim()) return meal.dayKey.trim();
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

function getItemName(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.item || item.dish || item.name || "").trim();
}

function getItemPieceCount(item, defaultGramsPerPiece) {
  if (typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
    if (
      typeof item.gramsPerPiece === "number" &&
      Number.isFinite(item.gramsPerPiece) &&
      item.gramsPerPiece > 0
    ) {
      return Math.max(1, Math.round(item.grams / item.gramsPerPiece));
    }
    if (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0) {
      return Math.round(item.count);
    }
    return Math.max(1, Math.round(item.grams / defaultGramsPerPiece));
  }
  if (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0) {
    return Math.round(item.count);
  }
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
    return Math.max(1, Math.round(item.quantity));
  }
  return 1;
}

function getDishFamilyLabel(rawName) {
  const cleaned = cleanDishName(rawName);
  if (!cleaned) return "";
  if (/\b(dal|daal)\b/.test(cleaned)) return "Dal";
  if (CHAPATI_RE.test(cleaned)) return "Chapati";
  if (/\b(rice|chawal|pulao|biryani)\b/.test(cleaned)) return "Rice";
  if (/\b(paneer)\b/.test(cleaned)) return "Paneer";
  if (/\b(curd|dahi)\b/.test(cleaned)) return "Curd";
  if (/\b(rajma)\b/.test(cleaned)) return "Rajma";
  if (/\b(chole|chhole|chana)\b/.test(cleaned)) return "Chole";
  if (/\b(egg|eggs|anda|omelette)\b/.test(cleaned)) return "Eggs";
  if (/\b(sambar|sambhar)\b/.test(cleaned)) return "Sambar";
  if (/\b(poha)\b/.test(cleaned)) return "Poha";
  if (/\b(upma)\b/.test(cleaned)) return "Upma";
  if (/\b(idli)\b/.test(cleaned)) return "Idli";
  if (/\b(dosa)\b/.test(cleaned)) return "Dosa";
  if (/\b(paratha)\b/.test(cleaned)) return "Paratha";
  if (/\b(tea|chai)\b/.test(cleaned)) return "Chai";
  if (/\b(chicken|murgh)\b/.test(cleaned)) return "Chicken";
  if (BANANA_RE.test(cleaned)) return "Banana";
  if (/\b(aloo)\b/.test(cleaned)) return "Aloo";
  if (/\b(lauki|ghiya)\b/.test(cleaned)) return "Lauki";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function formatDayMealLabel(dayKey, mealType) {
  const parsed = parseDayKey(dayKey);
  const weekday = parsed ? LONG_WEEKDAYS[parsed.getDay()] : "";
  const mealLabel = (MEAL_LABELS[mealType] || mealType || "meal").toLowerCase();
  return weekday ? `${weekday} ${mealLabel}` : mealLabel;
}

function buildShortfallInsight({ mealSlotStats, totalMealsLogged, diet, allergies, dislikes, proteinTargetG, daysHitProtein }) {
  if (totalMealsLogged === 0) {
    return "Log a few meals to spot easy protein wins.";
  }

  if (proteinTargetG !== null && daysHitProtein >= 7) {
    return "Every day hit your protein mark. Nice work.";
  }

  const slotOrder = ["breakfast", "lunch", "dinner", "snacks"];
  const ranked = [...slotOrder].sort((a, b) => {
    const sa = mealSlotStats[a];
    const sb = mealSlotStats[b];
    const pa = sa.daysLogged > 0 ? sa.avgProtein : 0;
    const pb = sb.daysLogged > 0 ? sb.avgProtein : 0;
    if (pa !== pb) return pa - pb;
    if (sa.daysLogged !== sb.daysLogged) return sa.daysLogged - sb.daysLogged;
    return slotOrder.indexOf(a) - slotOrder.indexOf(b);
  });

  const weakest = ranked[0];
  const weakestLabel = MEAL_LABELS[weakest] || "Lunch";

  const eggAllergic =
    Array.isArray(allergies) && allergies.some((a) => String(a).toLowerCase() === "egg");
  const milkAllergic =
    Array.isArray(allergies) && allergies.some((a) => String(a).toLowerCase() === "milk");
  const eggDisliked = matchesUserDislike("boiled egg", dislikes);
  const canSuggestEgg = diet !== "veg" && !eggAllergic && !eggDisliked;

  const canSuggestDairy =
    !milkAllergic &&
    !matchesUserDislike("paneer", dislikes) &&
    !matchesUserDislike("curd", dislikes) &&
    getDishAllergenInfo("Paneer", allergies).matchedAllergens.length === 0;

  let fixSentence;
  if (canSuggestEgg) {
    fixSentence = "Two eggs would fix it.";
  } else if (canSuggestDairy) {
    fixSentence = "A bowl of paneer or curd would fix it.";
  } else {
    fixSentence = "An extra katori of dal or chana would fix it.";
  }

  return `${weakestLabel} was your lightest slot. ${fixSentence}`;
}

/**
 * Compute the 7-day Mess Report Card ending at todayKey.
 * @param {{
 *   meals?: Array<object>,
 *   menu?: object | null,
 *   targets?: { kcal?: number, protein?: number } | null,
 *   profile?: { diet?: string, allergies?: string[] } | null,
 *   preferences?: { diet?: string, allergies?: string[], dislikes?: string[] },
 *   todayKey?: string
 * }} params
 */
export function computeMessReportCard({
  meals = [],
  menu = null,
  targets = null,
  profile = null,
  preferences = {},
  todayKey = getLogicalDayKey(new Date())
} = {}) {
  const safeMeals = Array.isArray(meals) ? meals : [];
  const startKey = shiftDayKey(todayKey, -6);
  const rangeLabel = `${formatShortDate(startKey)} – ${formatShortDate(todayKey)}`;

  const byDay = new Map();
  for (const meal of safeMeals) {
    const key = getMealDayKey(meal);
    if (!key) continue;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(meal);
  }

  const proteinTargetG =
    targets && typeof targets.protein === "number" && Number.isFinite(targets.protein) && targets.protein > 0
      ? Math.round(targets.protein)
      : null;

  const days = [];
  let loggedDaysCount = 0;
  let daysHitProtein = 0;
  let totalMealsLogged = 0;
  let totalChapatiCount = 0;
  let totalBananaCount = 0;
  let friedSnackDaysCount = 0;

  let bestMeal = null;
  let bestMealProtein = -1;

  const familyCounts = new Map();
  const loggedDishKeys = new Set();

  const mealSlotStats = {};
  for (const slot of MEAL_TYPES) {
    mealSlotStats[slot] = {
      daysLogged: 0,
      totalKcal: 0,
      totalProtein: 0,
      totalCarbs: 0,
      totalFat: 0,
      avgKcal: 0,
      avgProtein: 0,
      avgCarbs: 0,
      avgFat: 0
    };
  }

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayKey = shiftDayKey(todayKey, -offset);
    const parsed = parseDayKey(dayKey);
    const shortDay = parsed ? SHORT_WEEKDAYS[parsed.getDay()] : "";
    const dayMeals = byDay.get(dayKey) || [];
    const dayItems = dayMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
    const totals = calculateMealTotals(dayItems);
    const hasLogs = dayMeals.some((m) => Array.isArray(m?.items) && m.items.length > 0);
    const hitTarget = proteinTargetG !== null && totals.protein >= proteinTargetG * 0.9;

    days.push({
      dayKey,
      shortDay,
      protein: totals.protein,
      kcal: totals.kcal,
      carbs: totals.carbs,
      fat: totals.fat,
      proteinLeftG: proteinTargetG !== null ? computeRemainingTarget(proteinTargetG, totals.protein) : 0,
      mealCount: dayMeals.length,
      hasLogs,
      hitTarget
    });

    if (hasLogs) {
      loggedDaysCount += 1;
      totalMealsLogged += dayMeals.length;
    }
    if (hitTarget) {
      daysHitProtein += 1;
    }

    let dayHasFriedSnack = false;

    for (const slot of MEAL_TYPES) {
      const slotMeals = dayMeals.filter((m) => m?.mealType === slot);
      if (slotMeals.length > 0) {
        const slotItems = slotMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []));
        const slotTotals = calculateMealTotals(slotItems);
        mealSlotStats[slot].daysLogged += 1;
        mealSlotStats[slot].totalKcal += slotTotals.kcal;
        mealSlotStats[slot].totalProtein += slotTotals.protein;
        mealSlotStats[slot].totalCarbs += slotTotals.carbs;
        mealSlotStats[slot].totalFat += slotTotals.fat;
      }
    }

    for (const meal of dayMeals) {
      const items = Array.isArray(meal?.items) ? meal.items : [];
      const mTotals = calculateMealTotals(items);
      if (mTotals.protein > bestMealProtein) {
        bestMealProtein = mTotals.protein;
        bestMeal = { dayKey, mealType: meal.mealType };
      }

      for (const item of items) {
        const name = getItemName(item);
        if (!name) continue;
        const cleaned = cleanDishName(name);
        if (cleaned) loggedDishKeys.add(cleaned);

        if (CHAPATI_RE.test(cleaned)) {
          totalChapatiCount += getItemPieceCount(item, 30);
        }
        if (BANANA_RE.test(cleaned)) {
          totalBananaCount += getItemPieceCount(item, 110);
        }
        if (FRIED_SNACK_RE.test(cleaned)) {
          dayHasFriedSnack = true;
        }

        const family = getDishFamilyLabel(name);
        if (family) {
          familyCounts.set(family, (familyCounts.get(family) || 0) + 1);
        }
      }
    }

    if (dayHasFriedSnack) {
      friedSnackDaysCount += 1;
    }
  }

  for (const slot of MEAL_TYPES) {
    const s = mealSlotStats[slot];
    s.avgKcal = s.daysLogged > 0 ? Math.round(s.totalKcal / s.daysLogged) : 0;
    s.avgProtein = s.daysLogged > 0 ? Math.round(s.totalProtein / s.daysLogged) : 0;
    s.avgCarbs = s.daysLogged > 0 ? Math.round(s.totalCarbs / s.daysLogged) : 0;
    s.avgFat = s.daysLogged > 0 ? Math.round(s.totalFat / s.daysLogged) : 0;
  }

  const needsMoreDays = loggedDaysCount < 3;

  let weekHeadline;
  if (needsMoreDays && proteinTargetG === null) {
    weekHeadline = "Log 3 days to see your week.";
  } else if (proteinTargetG !== null) {
    weekHeadline = `Protein was fine on ${daysHitProtein} of 7 days.`;
  } else {
    weekHeadline = `You logged ${loggedDaysCount} of 7 days.`;
  }

  const bestPlate = bestMeal ? formatDayMealLabel(bestMeal.dayKey, bestMeal.mealType) : "—";

  let topFamily = null;
  let topCount = 0;
  for (const [family, count] of familyCounts.entries()) {
    if (count > topCount) {
      topFamily = family;
      topCount = count;
    }
  }
  const mostEaten =
    topFamily && topCount > 0 ? `${topFamily}, ${topCount} ${topCount === 1 ? "time" : "times"}` : "—";

  let neverTouched = "None";
  if (menu && Array.isArray(menu.days)) {
    const untouchedDishes = [];
    const seenMenuDishes = new Set();
    for (const menuDay of menu.days) {
      const mealsObj = menuDay?.meals;
      if (!mealsObj || typeof mealsObj !== "object") continue;
      for (const slot of MEAL_TYPES) {
        const list = Array.isArray(mealsObj[slot]) ? mealsObj[slot] : [];
        for (const entry of list) {
          const rawDish = typeof entry === "string" ? entry : entry?.dish || entry?.name || "";
          const dishName = String(rawDish || "").trim();
          const cleaned = cleanDishName(dishName);
          if (!cleaned || seenMenuDishes.has(cleaned)) continue;
          seenMenuDishes.add(cleaned);
          const wasLogged =
            loggedDishKeys.has(cleaned) ||
            Array.from(loggedDishKeys).some((k) => k.includes(cleaned) || cleaned.includes(k));
          if (!wasLogged) {
            untouchedDishes.push(dishName);
          }
        }
      }
    }
    if (untouchedDishes.length > 0) {
      const preferred = untouchedDishes.find((d) => PREFERRED_UNTOUCHED_RE.test(d));
      const chosen = preferred || untouchedDishes[0];
      neverTouched = getDishFamilyLabel(chosen) || chosen;
    }
  }

  let cardHeadline;
  if (totalChapatiCount > 0 && totalBananaCount > 0) {
    cardHeadline = [
      `${totalChapatiCount} chapati.`,
      `${totalBananaCount} ${totalBananaCount === 1 ? "banana" : "bananas"}.`,
      "One mess."
    ];
  } else if (totalChapatiCount > 0) {
    cardHeadline = [
      `${totalChapatiCount} chapati.`,
      `${totalMealsLogged} ${totalMealsLogged === 1 ? "meal" : "meals"}.`,
      "One mess."
    ];
  } else if (totalBananaCount > 0) {
    cardHeadline = [
      `${totalMealsLogged} ${totalMealsLogged === 1 ? "meal" : "meals"}.`,
      `${totalBananaCount} ${totalBananaCount === 1 ? "banana" : "bananas"}.`,
      "One mess."
    ];
  } else {
    cardHeadline = [
      `${loggedDaysCount} ${loggedDaysCount === 1 ? "day" : "days"}.`,
      `${totalMealsLogged} ${totalMealsLogged === 1 ? "meal" : "meals"}.`,
      "One mess."
    ];
  }

  const diet = profile?.diet || preferences?.diet || "nonveg";
  const allergies = Array.isArray(preferences?.allergies)
    ? preferences.allergies
    : Array.isArray(profile?.allergies)
      ? profile.allergies
      : [];
  const dislikes = Array.isArray(preferences?.dislikes) ? preferences.dislikes : [];

  const shortfallInsight = buildShortfallInsight({
    mealSlotStats,
    totalMealsLogged,
    diet,
    allergies,
    dislikes,
    proteinTargetG,
    daysHitProtein
  });

  const loggedDays = days.filter((d) => d.hasLogs);
  const dailyAverages =
    loggedDays.length > 0
      ? {
          kcal: Math.round(loggedDays.reduce((sum, d) => sum + d.kcal, 0) / loggedDays.length),
          protein: Math.round(loggedDays.reduce((sum, d) => sum + d.protein, 0) / loggedDays.length),
          carbs: Math.round(loggedDays.reduce((sum, d) => sum + d.carbs, 0) / loggedDays.length),
          fat: Math.round(loggedDays.reduce((sum, d) => sum + d.fat, 0) / loggedDays.length)
        }
      : { kcal: 0, protein: 0, carbs: 0, fat: 0 };

  return {
    days,
    loggedDaysCount,
    needsMoreDays,
    proteinTargetG,
    daysHitProtein,
    dailyAverages,
    weekHeadline,
    shortfallInsight,
    cardHeadline,
    bestPlate,
    mostEaten,
    neverTouched,
    friedSnackEvenings: `${friedSnackDaysCount} of 7`,
    totalChapatiCount,
    totalBananaCount,
    rangeLabel,
    mealSlotStats
  };
}

function drawChapatiStack(ctx, cx, cy) {
  const layers = [
    { dy: 44, fill: "#C9964D", rim: "#9E6E30" },
    { dy: 28, fill: "#D9A962", rim: "#A87836" },
    { dy: 12, fill: "#E4BC76", rim: "#B58640" },
    { dy: -4, fill: "#ECC987", rim: "#BC8D45" }
  ];

  // Ground shadow
  ctx.save();
  ctx.fillStyle = "rgba(17, 17, 17, 0.14)";
  ctx.beginPath();
  ctx.ellipse(cx, cy + 74, 152, 28, 0, 0, Math.PI * 2);
  ctx.fill();

  for (const layer of layers) {
    // Rim thickness
    ctx.fillStyle = layer.rim;
    ctx.beginPath();
    ctx.ellipse(cx, cy + layer.dy + 10, 146, 36, 0, 0, Math.PI * 2);
    ctx.fill();

    // Flatbread top
    ctx.fillStyle = layer.fill;
    ctx.beginPath();
    ctx.ellipse(cx, cy + layer.dy, 146, 36, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(17, 17, 17, 0.18)";
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Roasted spots on top chapati
  const spots = [
    { x: -58, y: -12, rx: 14, ry: 5, rot: -0.2 },
    { x: 24, y: -16, rx: 11, ry: 4.5, rot: 0.3 },
    { x: 64, y: -2, rx: 13, ry: 5, rot: -0.1 },
    { x: -12, y: 8, rx: 16, ry: 6, rot: 0.15 },
    { x: -82, y: 2, rx: 9, ry: 4, rot: 0.4 },
    { x: 18, y: 12, rx: 8, ry: 3.5, rot: -0.3 }
  ];
  ctx.fillStyle = "rgba(116, 67, 22, 0.48)";
  for (const s of spots) {
    ctx.beginPath();
    ctx.ellipse(cx + s.x, cy - 4 + s.y, s.rx, s.ry, s.rot, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Render a privacy-safe 1080×1520 shareable PNG of the Mess Report Card.
 * NEVER renders weight, calorie/protein targets, allergies, email, or notes.
 * @param {ReturnType<typeof computeMessReportCard>} reportCard
 * @returns {Promise<Blob>}
 */
export function renderReportCardPng(reportCard) {
  return new Promise((resolve, reject) => {
    if (typeof document === "undefined") {
      reject(new Error("Canvas rendering requires a browser environment."));
      return;
    }

    const WIDTH = 1080;
    const HEIGHT = 1520;
    const PAD = 84;
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      reject(new Error("Could not initialize 2D canvas context."));
      return;
    }

    // Solid signature yellow background
    ctx.fillStyle = "#F6DC43";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const fontStack = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

    // Header label
    ctx.fillStyle = "#111111";
    ctx.font = `700 38px ${fontStack}`;
    ctx.textBaseline = "top";
    ctx.fillText("Mess report card", PAD, 88);

    // Date range subtle label
    if (reportCard?.rangeLabel) {
      ctx.fillStyle = "rgba(17, 17, 17, 0.62)";
      ctx.font = `600 30px ${fontStack}`;
      ctx.textAlign = "right";
      ctx.fillText(String(reportCard.rangeLabel), WIDTH - PAD, 94);
      ctx.textAlign = "left";
    }

    // Huge 3-line bold black headline
    const headlineLines = Array.isArray(reportCard?.cardHeadline)
      ? reportCard.cardHeadline.slice(0, 3)
      : ["0 days.", "0 meals.", "One mess."];
    ctx.fillStyle = "#111111";
    ctx.font = `900 108px ${fontStack}`;
    let headlineY = 200;
    for (const line of headlineLines) {
      ctx.fillText(String(line), PAD, headlineY);
      headlineY += 116;
    }

    // Stylized layered chapati stack illustration
    drawChapatiStack(ctx, WIDTH / 2, 705);

    // 4 stat rows (strictly privacy-safe fields only)
    const rows = [
      ["Best plate", String(reportCard?.bestPlate || "—")],
      ["Most eaten", String(reportCard?.mostEaten || "—")],
      ["Never touched", String(reportCard?.neverTouched || "—")],
      ["Fried snack evenings", String(reportCard?.friedSnackEvenings || "0 of 7")]
    ];

    let rowY = 920;
    const rowHeight = 104;
    for (let i = 0; i < rows.length; i += 1) {
      const [label, value] = rows[i];

      ctx.strokeStyle = "rgba(17, 17, 17, 0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PAD, rowY);
      ctx.lineTo(WIDTH - PAD, rowY);
      ctx.stroke();

      ctx.fillStyle = "rgba(17, 17, 17, 0.72)";
      ctx.font = `600 34px ${fontStack}`;
      ctx.textAlign = "left";
      ctx.fillText(label, PAD, rowY + 32);

      ctx.fillStyle = "#111111";
      ctx.font = `800 38px ${fontStack}`;
      ctx.textAlign = "right";
      ctx.fillText(value, WIDTH - PAD, rowY + 30);

      rowY += rowHeight;
    }

    ctx.strokeStyle = "rgba(17, 17, 17, 0.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PAD, rowY);
    ctx.lineTo(WIDTH - PAD, rowY);
    ctx.stroke();

    if (reportCard?.dailyAverages && (Number(reportCard?.loggedDaysCount) || 0) > 0) {
      const avgText = `Averages a day: ${formatAllFourMacrosLine(reportCard.dailyAverages)}`;
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(17, 17, 17, 0.78)";
      ctx.font = `600 24px ${fontStack}`;
      ctx.fillText(avgText, PAD, rowY + 28);
    }

    // Footer guarantee
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(17, 17, 17, 0.68)";
    ctx.font = `600 28px ${fontStack}`;
    ctx.fillText("No weight, targets or allergies in the picture.", PAD, HEIGHT - 108);

    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("Failed to export report card PNG."));
      }
    }, "image/png");
  });
}
