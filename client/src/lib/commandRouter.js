import {
  cleanDishName,
  getDishAllergenInfo,
  matchesUserAllergyOrDislike,
  matchesUserDislike
} from "./allergens.js";
import { getLogicalDayKey, MEAL_TYPES, shiftDayKey } from "./dayBoundary.js";
import { isDishAllowedForDiet } from "./dietFilter.js";
import { lookupTypicalDish } from "./nextBestBite.js";
import {
  classifyPortionType,
  computeDishNutrition,
  CUP_GRAMS,
  formatFractionNumber,
  formatPortionAmount,
  GLASS_GRAMS,
  KATORI_GRAMS,
  lookupDishPortion,
  round1
} from "./portions.js";

const CUP_DRINK_RE = /\b(tea|chai|coffee|milk|black\s+tea|black\s+coffee|filter\s+coffee)\b/i;
const GLASS_DRINK_RE = /\b(lassi|buttermilk|chaas|chaach|mattha|shake|milkshake|juice|lemonade|nimbu\s+pani|shikanji|cold\s+coffee|sharbat|smoothie|soda|cola)\b/i;
const KATORI_FOOD_RE =
  /\b(dal|daal|sambh?ar|rasam|kadhi|curry|gravy|sab[zj]i|bhaji|masala|korma|makhani|bhurji|chole|chhole|chana|rajma|lobia|paneer|kofta|palak|gobh?i|bhindi|baingan|aloo|matar|curd|dahi|raita|yogh?urt|kheer|halwa|payasam|rice|chawal|pulao|biryani|khichdi|poha|upma|daliya|dalia|porridge|sprouts|salad|custard)\b/i;
const COUNTABLE_ITEM_RE =
  /\b(chapat+i|roti|phulka|fulka|parath?a|thepla|bhakri|poori|puri|bhatur[ae]|naan|kulcha|idli|vada|dosa|uttapam|samosa|kachori|pakor[ae]|pakoda|bonda|cutlet|tikki|roll|sandwich|momo|momos|papad|pav|bun|toast|slice|biscuit|omelet+e?|eggs?|anda|bananas?|kela|apples?|seb|oranges?|gulab\s+jamun|rasgulla|jalebi|lad+oo|laddu|barfi|peda)s?\b/i;

const DELETE_VERB_RE =
  /\b(delete|remove|cancel|drop|clear|hata|hatao|hatado|hatana|nikal|nikalo|mita|mitao|delete\s+kar|delete\s+kardo|delete\s+karo)\b/i;
const SWAP_ENGLISH_RE =
  /\b(?:swap|replace|change|switch)\s+(.+?)\s+(?:for|with|to|by|instead\s+of)\s+(.+)$/i;
const SWAP_HINGLISH_RE =
  /^(.+?)\s+(?:ki\s+jagah|ke\s+badle|ke\s+jagah)\s+(.+)$/i;

function stripLeadingAbout(text) {
  return String(text || "").replace(/^about\s+/i, "").trim();
}

function getItemDisplayName(item) {
  if (!item || typeof item !== "object") return "";
  return String(item.item || item.dish || item.name || "").trim();
}

function getWholeCount(item) {
  const grams = typeof item.grams === "number" && Number.isFinite(item.grams) ? item.grams : null;
  const spec = !item.gramsPerPiece ? lookupDishPortion(getItemDisplayName(item)) : null;
  const gpp =
    typeof item.gramsPerPiece === "number" && Number.isFinite(item.gramsPerPiece) && item.gramsPerPiece > 0
      ? item.gramsPerPiece
      : spec?.gramsPerUnit > 0
        ? spec.gramsPerUnit
        : null;

  if (grams !== null && gpp !== null) {
    if (grams <= 0) return 0;
    return Math.max(1, Math.round(grams / gpp));
  }
  if (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0) {
    return Math.round(item.count);
  }
  if (typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0) {
    return Math.max(1, Math.round(item.quantity));
  }
  return 1;
}

/**
 * Concise portion formatting matching the steel-thali UI:
 * - Countable items: "3", "2", "1" (or "take 2" / "take 1" when isSuggestion is true)
 * - Drinks: "1 cup", "1½ cups", "1 glass"
 * - Katori foods: "½ katori", "1 katori", "1½ katori", "2 katori"
 * - Fallback: formatPortionAmount(item) stripped of leading "about "
 * @param {object} item
 * @returns {string}
 */
export function formatCleanPortion(item) {
  if (!item || typeof item !== "object") return "";
  const name = getItemDisplayName(item);
  const isSuggestion = Boolean(item.isSuggestion);
  const prefix = isSuggestion ? "take " : "";
  const unit = typeof item.unit === "string" ? item.unit.toLowerCase() : "";
  const qty =
    typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
      ? item.quantity
      : null;
  const grams =
    typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams >= 0
      ? item.grams
      : null;

  const isExplicitCurry = /\b(curry|gravy|sab[zj]i|masala)\b/i.test(name);
  const isCountable =
    unit === "pieces" ||
    unit === "piece" ||
    unit === "slice" ||
    unit === "slices" ||
    (!unit &&
      ((COUNTABLE_ITEM_RE.test(name) && !isExplicitCurry) ||
        classifyPortionType({ ...item, item: name }) === "countable"));

  if (isCountable) {
    const count = getWholeCount(item);
    return `${prefix}${count}`;
  }

  // Drinks: distinguish cup vs glass
  if (unit === "cup" || unit === "cups" || (!unit && CUP_DRINK_RE.test(name) && !GLASS_DRINK_RE.test(name))) {
    const ratio =
      qty !== null
        ? Math.max(0.5, Math.round(qty * 2) / 2)
        : grams !== null && grams > 0
          ? Math.max(0.5, Math.round((grams / CUP_GRAMS) * 2) / 2)
          : 1;
    const label = `${formatFractionNumber(ratio)} ${ratio <= 1 ? "cup" : "cups"}`;
    return `${prefix}${label}`;
  }

  if (unit === "glass" || unit === "glasses" || (!unit && GLASS_DRINK_RE.test(name))) {
    const ratio =
      qty !== null
        ? Math.max(0.5, Math.round(qty * 2) / 2)
        : grams !== null && grams > 0
          ? Math.max(0.5, Math.round((grams / GLASS_GRAMS) * 2) / 2)
          : 1;
    const label = `${formatFractionNumber(ratio)} ${ratio <= 1 ? "glass" : "glasses"}`;
    return `${prefix}${label}`;
  }

  // Katori foods
  if (unit === "katori" || (!unit && (KATORI_FOOD_RE.test(name) || classifyPortionType({ ...item, item: name }) === "katori"))) {
    if (grams === 0 && qty === null) return "0 katori";
    if (qty !== null) {
      const ratio = Math.max(0.5, Math.round(qty * 2) / 2);
      return `${prefix}${formatFractionNumber(ratio)} katori`;
    }
    if (grams !== null && grams > 0) {
      const ratio = Math.max(0.5, Math.round((grams / KATORI_GRAMS) * 2) / 2);
      return `${prefix}${formatFractionNumber(ratio)} katori`;
    }
    return `${prefix}1 katori`;
  }

  return stripLeadingAbout(formatPortionAmount({ ...item, item: name }));
}

function detectMealType(text) {
  const lower = text.toLowerCase();
  if (/\b(breakfast|nashta|nashte|nasta|subah\s+ka)\b/.test(lower)) return "breakfast";
  if (/\b(lunch|dopahar|dopahar\s+ka|afternoon\s+meal)\b/.test(lower)) return "lunch";
  if (/\b(snacks?|shaam\s+ka|evening\s+snack|teatime|tea\s+time)\b/.test(lower)) return "snacks";
  if (/\b(dinner|raat\s+ka|supper)\b/.test(lower)) return "dinner";
  return null;
}

function detectDay(text) {
  const lower = text.toLowerCase();
  if (/\b(yesterday|yesterday's|yesterdays)\b/.test(lower)) return "yesterday";
  if (/\b(tomorrow|tomorrow's|tomorrows|kal|agle\s+din)\b/.test(lower)) return "tomorrow";
  if (/\b(today|today's|todays|aaj|aj)\b/.test(lower)) return "today";
  return null;
}

function cleanSwapFragment(raw) {
  let s = String(raw || "").trim();
  let prev;
  do {
    prev = s;
    // Remove leading polite, day, and meal-slot filler clauses
    s = s.replace(/^(?:please|pls|plz|hey|can you|could you)\s+/i, "");
    s = s.replace(/^(?:in|from|at|for|on)\s+(?:today'?s?|tomorrow'?s?|aaj\s+k[aei]|kal\s+k[aei]|aaj|kal)?\s*(?:breakfast|lunch|snacks?|dinner|plan|the\s+plan)?\s*/i, "");
    s = s.replace(/^(?:today'?s?|tomorrow'?s?|aaj\s+k[aei]|kal\s+k[aei]|aaj|kal)\s+/i, "");
    s = s.replace(/^(?:breakfast|lunch|snacks?|dinner|nashta|nashte|dopahar|raat\s+ka)\s+(?:mein|me|m|at|in|for|ko)?\s*/i, "");
    s = s.replace(/^(?:my|the)\s+(?:plan|meal)\s+/i, "");
    // Remove trailing day, meal-slot, and Hinglish/English polite verbs
    s = s.replace(/\s+(?:please|pls|plz|thanks|kar\s+do|kardo|kar\s+de|karo|rakh\s+do|rakho|de\s+do|dedo|chahiye|len[ae]|lena\s+hai)$/i, "");
    s = s.replace(/\s+(?:in|at|for|on|from)\s+(?:today'?s?|tomorrow'?s?|aaj\s+k[aei]|kal\s+k[aei]|aaj|kal)?\s*(?:breakfast|lunch|snacks?|dinner|plan|the\s+plan)$/i, "");
    s = s.replace(/\s+(?:today'?s?|tomorrow'?s?|aaj|kal)(?:\s+plan)?$/i, "");
    s = s.replace(/\s+(?:breakfast|lunch|snacks?|dinner)\s+(?:mein|me|m|ko)$/i, "");
    s = s.replace(/\s+(?:mein|me|ko)$/i, "");
    s = s.replace(/^[,.\s]+|[,.\s]+$/g, "");
  } while (s !== prev);
  return s.trim();
}

/**
 * Deterministic English + Hinglish voice/text command router.
 * @param {string} text
 * @returns {{
 *   intent: "delete_meal" | "swap_plan" | "log_meal",
 *   day: "today" | "tomorrow" | "yesterday" | null,
 *   mealType: "breakfast" | "lunch" | "snacks" | "dinner" | null,
 *   fromDish: string | null,
 *   toDish: string | null,
 *   transcript: string
 * }}
 */
export function parseLocalCommand(text) {
  const transcript = String(text || "").trim();
  const mealType = detectMealType(transcript);
  const day = detectDay(transcript);

  if (!transcript) {
    return {
      intent: "log_meal",
      day: null,
      mealType: null,
      fromDish: null,
      toDish: null,
      transcript: ""
    };
  }

  // Check swap first (Hinglish & English)
  const trimmedNoPunct = transcript.replace(/[.!?]+$/g, "").trim();
  const engSwap = SWAP_ENGLISH_RE.exec(trimmedNoPunct);
  if (engSwap) {
    const fromDish = cleanSwapFragment(engSwap[1]);
    const toDish = cleanSwapFragment(engSwap[2]);
    if (fromDish && toDish) {
      return {
        intent: "swap_plan",
        day,
        mealType,
        fromDish,
        toDish,
        transcript
      };
    }
  }

  const hinglishSwap = SWAP_HINGLISH_RE.exec(trimmedNoPunct);
  if (hinglishSwap) {
    const fromDish = cleanSwapFragment(hinglishSwap[1]);
    const toDish = cleanSwapFragment(hinglishSwap[2]);
    if (fromDish && toDish) {
      return {
        intent: "swap_plan",
        day,
        mealType,
        fromDish,
        toDish,
        transcript
      };
    }
  }

  // Check delete intent (English + Hinglish)
  if (DELETE_VERB_RE.test(trimmedNoPunct)) {
    const looksLikeMealDelete =
      Boolean(mealType) ||
      Boolean(day) ||
      /\b(last|meal|entry|log|khana|plate)\b/i.test(trimmedNoPunct);
    if (looksLikeMealDelete) {
      return {
        intent: "delete_meal",
        day,
        mealType,
        fromDish: null,
        toDish: null,
        transcript
      };
    }
  }

  return {
    intent: "log_meal",
    day,
    mealType,
    fromDish: null,
    toDish: null,
    transcript
  };
}

function getMealDayKey(meal) {
  if (!meal || typeof meal !== "object") return "";
  if (typeof meal.dayKey === "string" && meal.dayKey.trim()) return meal.dayKey.trim();
  if (typeof meal.timestamp === "number" && Number.isFinite(meal.timestamp)) {
    return getLogicalDayKey(meal.timestamp);
  }
  return "";
}

/**
 * Find the newest logged meal matching day and optional mealType.
 * Returns null if day === "tomorrow" (cannot delete tomorrow's logged meal).
 * @param {{ meals?: Array<object>, todayKey: string, day?: string | null, mealType?: string | null }} params
 * @returns {object | null}
 */
export function findMealToDelete({ meals = [], todayKey, day = "today", mealType = null } = {}) {
  if (day === "tomorrow") return null;
  if (!Array.isArray(meals) || meals.length === 0 || !todayKey) return null;

  const targetDayKey = day === "yesterday" ? shiftDayKey(todayKey, -1) : todayKey;

  const candidates = meals
    .map((meal, index) => ({ meal, index }))
    .filter(({ meal }) => {
      if (!meal || typeof meal !== "object") return false;
      if (getMealDayKey(meal) !== targetDayKey) return false;
      if (mealType && meal.mealType !== mealType) return false;
      return true;
    });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const ta = typeof a.meal.timestamp === "number" ? a.meal.timestamp : 0;
    const tb = typeof b.meal.timestamp === "number" ? b.meal.timestamp : 0;
    if (tb !== ta) return tb - ta;
    return b.index - a.index;
  });

  return candidates[0].meal;
}

function computePlanSlotTotals(items) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const item of items || []) {
    if (!item) continue;
    kcal += Number(item.kcal) || 0;
    protein += Number(item.protein) || 0;
    carbs += Number(item.carbs) || 0;
    fat += Number(item.fat) || 0;
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat)
  };
}

function capitalizeDishLabel(name) {
  const trimmed = String(name || "").trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Resolve a plan swap deterministically, enforcing allergy, dislike, and diet filters.
 * Never mutates the input plansByDate or plan object.
 */
export function resolvePlanSwap({
  plansByDate = {},
  todayKey,
  tomorrowKey,
  menu = null,
  canteen = null,
  diet = "nonveg",
  allergies = [],
  dislikes = [],
  fromDish,
  toDish,
  day = "tomorrow",
  mealType = null,
  resolvedFood = null
} = {}) {
  const safeFrom = String(fromDish || "").trim();
  const safeTo = String(toDish || "").trim();
  if (!safeFrom || !safeTo) {
    return { ok: false, reason: "Tell me which dish to swap and what to swap it for." };
  }

  const targetDayKey =
    day === "today" ? todayKey : tomorrowKey || (todayKey ? shiftDayKey(todayKey, 1) : "");
  const dayLabel = targetDayKey === todayKey ? "today's" : "tomorrow's";

  const plan = plansByDate && targetDayKey ? plansByDate[targetDayKey] : null;
  if (!plan || !plan.meals) {
    return { ok: false, reason: `No plan saved for ${dayLabel.replace(/'s$/, "")} yet.` };
  }

  const cleanedFrom = cleanDishName(safeFrom);
  if (!cleanedFrom) {
    return { ok: false, reason: `Couldn't understand "${safeFrom}".` };
  }

  const slotsOrder =
    mealType && MEAL_TYPES.includes(mealType)
      ? [mealType, ...MEAL_TYPES.filter((s) => s !== mealType)]
      : [...MEAL_TYPES];

  let foundSlot = null;
  let foundIndex = -1;

  for (const slot of slotsOrder) {
    const list = Array.isArray(plan.meals[slot]) ? plan.meals[slot] : [];
    const exactIdx = list.findIndex((item) => {
      const name = cleanDishName(item?.dish || item?.name || "");
      return name === cleanedFrom;
    });
    if (exactIdx !== -1) {
      foundSlot = slot;
      foundIndex = exactIdx;
      break;
    }
    const partialIdx = list.findIndex((item) => {
      const name = cleanDishName(item?.dish || item?.name || "");
      if (!name) return false;
      return name.includes(cleanedFrom) || (name.length >= 3 && cleanedFrom.includes(name));
    });
    if (partialIdx !== -1) {
      foundSlot = slot;
      foundIndex = partialIdx;
      break;
    }
  }

  if (!foundSlot || foundIndex === -1) {
    return { ok: false, reason: `Couldn't find "${safeFrom}" in ${dayLabel} plan.` };
  }

  // Enforce dislikes and allergies
  const candidateName = resolvedFood?.dish || safeTo;
  if (matchesUserDislike(candidateName, dislikes) || matchesUserDislike(safeTo, dislikes)) {
    return { ok: false, reason: `${capitalizeDishLabel(candidateName)} is on your dislike list.` };
  }

  const allergenInfo = getDishAllergenInfo(candidateName, allergies);
  if (
    matchesUserAllergyOrDislike(candidateName, allergies, dislikes) ||
    (Array.isArray(allergies) &&
      allergies.length > 0 &&
      Array.isArray(resolvedFood?.allergens) &&
      resolvedFood.allergens.some((a) => allergies.includes(a)))
  ) {
    const reason = allergenInfo.badgeText
      ? `${capitalizeDishLabel(candidateName)}: ${allergenInfo.badgeText}.`
      : `${capitalizeDishLabel(candidateName)} conflicts with your saved allergies.`;
    return { ok: false, reason };
  }

  // Enforce diet (veg rejects meat/fish/egg; egg rejects meat/fish)
  if (!isDishAllowedForDiet(candidateName, diet, { menu, canteen })) {
    const dietLabel = diet === "veg" ? "vegetarian" : diet === "egg" ? "eggetarian" : diet;
    return {
      ok: false,
      reason: `${capitalizeDishLabel(candidateName)} does not fit your ${dietLabel} diet.`
    };
  }

  const oldItem = plan.meals[foundSlot][foundIndex];
  const quantity =
    typeof oldItem.quantity === "number" && Number.isFinite(oldItem.quantity) && oldItem.quantity > 0
      ? oldItem.quantity
      : 1;
  const unit = typeof oldItem.unit === "string" && oldItem.unit ? oldItem.unit : "katori";
  const spec = lookupDishPortion(candidateName) || lookupDishPortion(safeTo);
  const localFallback = lookupTypicalDish(candidateName) || lookupTypicalDish(safeTo);
  const fallbackPer100g =
    resolvedFood?.per100g && typeof resolvedFood.per100g.kcal === "number"
      ? { ...resolvedFood.per100g }
      : spec?.per100g
        ? { ...spec.per100g }
        : localFallback?.per100g
          ? { ...localFallback.per100g }
          : null;

  const computed = computeDishNutrition(candidateName, quantity, unit, fallbackPer100g);
  const grams =
    typeof oldItem.grams === "number" && Number.isFinite(oldItem.grams) && oldItem.grams > 0
      ? oldItem.grams
      : computed.grams || (unit === "katori" ? round1(quantity * KATORI_GRAMS) : KATORI_GRAMS);

  const per100g = fallbackPer100g || computed.per100g || null;
  const displayName = capitalizeDishLabel(
    resolvedFood?.dish || spec?.dish || localFallback?.dish || safeTo
  );

  const newItem = {
    ...oldItem,
    dish: displayName,
    name: oldItem.name !== undefined ? displayName : undefined,
    quantity,
    unit,
    grams,
    per100g,
    kcal: per100g && typeof per100g.kcal === "number" ? Math.round((grams * per100g.kcal) / 100) : null,
    protein: per100g && typeof per100g.protein === "number" ? round1((grams * per100g.protein) / 100) : null,
    carbs: per100g && typeof per100g.carbs === "number" ? round1((grams * per100g.carbs) / 100) : null,
    fat: per100g && typeof per100g.fat === "number" ? round1((grams * per100g.fat) / 100) : null,
    nutritionSource: resolvedFood?.per100g
      ? resolvedFood.nutritionSource || "typical-value"
      : spec || localFallback
        ? "typical-value"
        : "unknown"
  };

  if (newItem.name === undefined) {
    delete newItem.name;
  }

  const proteinDeltaG = round1((Number(newItem.protein) || 0) - (Number(oldItem.protein) || 0));
  const kcalDelta = Math.round((Number(newItem.kcal) || 0) - (Number(oldItem.kcal) || 0));

  const nextSlotItems = plan.meals[foundSlot].map((item, idx) =>
    idx === foundIndex ? newItem : item
  );
  const nextMeals = {
    ...plan.meals,
    [foundSlot]: nextSlotItems
  };
  const nextMealTotals = {
    ...(plan.mealTotals || {})
  };
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const slot of MEAL_TYPES) {
    const slotTotals = computePlanSlotTotals(nextMeals[slot]);
    nextMealTotals[slot] = slotTotals;
    totalKcal += slotTotals.kcal;
    totalProtein += slotTotals.protein;
    totalCarbs += slotTotals.carbs;
    totalFat += slotTotals.fat;
  }

  const updatedPlan = {
    ...plan,
    meals: nextMeals,
    mealTotals: nextMealTotals,
    totals: {
      kcal: Math.round(totalKcal),
      protein: round1(totalProtein),
      carbs: round1(totalCarbs),
      fat: round1(totalFat)
    }
  };

  return {
    ok: true,
    targetDayKey,
    dayLabel,
    mealType: foundSlot,
    oldItem,
    newItem,
    proteinDeltaG,
    kcalDelta,
    updatedPlan
  };
}
