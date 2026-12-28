import { MEAL_TYPES } from "./dayBoundary.js";
import { filterMenuForDiet } from "./dietFilter.js";
import { findMenuDayForDate, getMenuDishNames } from "./menuDay.js";

export { findMenuDayForDate, getMenuDishNames };

export const DEFAULT_MEAL_MIN_KCAL = {
  breakfast: 250,
  lunch: 350,
  snacks: 100,
  dinner: 350
};

const MAX_PLAN_SESSION_CACHE = 50;
let planCacheByFetch = new WeakMap();
const fallbackPlanCache = { entries: new Map(), inFlight: new Map() };

function getPlanCacheStore(fetchImpl) {
  if (!fetchImpl || (typeof fetchImpl !== "function" && typeof fetchImpl !== "object")) {
    return fallbackPlanCache;
  }
  let store = planCacheByFetch.get(fetchImpl);
  if (!store) {
    store = { entries: new Map(), inFlight: new Map() };
    planCacheByFetch.set(fetchImpl, store);
  }
  return store;
}

export function clearPlanSessionCache() {
  planCacheByFetch = new WeakMap();
  fallbackPlanCache.entries.clear();
  fallbackPlanCache.inFlight.clear();
}

export class PlanError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "PlanError";
    this.code = code || "PLAN_FAILED";
    this.status = status;
  }
}

/**
 * Build the strict privacy-safe POST /api/plan request body.
 * Never includes weight, height, age, sex, or bmi.
 * @param {{
 *   targets: { kcal: number, protein: number, carbs: number, fat: number },
 *   meals: { breakfast: string[], lunch: string[], snacks: string[], dinner: string[] },
 *   canteenItems?: Array<{ name: string, priceRupees: number | null, type: string }>
 * }} params
 */
export function buildPlanRequestBody({ targets, meals, canteenItems = [] }) {
  const safeMeals = {
    breakfast: (meals?.breakfast || []).map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, 40),
    lunch: (meals?.lunch || []).map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, 40),
    snacks: (meals?.snacks || []).map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, 40),
    dinner: (meals?.dinner || []).map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, 40)
  };

  const safeCanteen = (Array.isArray(canteenItems) ? canteenItems : [])
    .filter((item) => item && typeof item.name === "string" && item.name.trim())
    .slice(0, 60)
    .map((item) => ({
      name: item.name.trim().slice(0, 80),
      priceRupees:
        typeof item.priceRupees === "number" && Number.isFinite(item.priceRupees) && item.priceRupees >= 0
          ? item.priceRupees
          : null,
      type: ["veg", "egg", "nonveg", "unknown"].includes(item.type) ? item.type : "unknown"
    }));

  return {
    targets: {
      kcal: Math.max(1500, Math.round(Number(targets.kcal) || 1500)),
      protein: Math.max(0, Math.round(Number(targets.protein) || 0)),
      carbs: Math.max(0, Math.round(Number(targets.carbs) || 0)),
      fat: Math.max(0, Math.round(Number(targets.fat) || 0))
    },
    mealMinKcal: { ...DEFAULT_MEAL_MIN_KCAL },
    meals: safeMeals,
    canteenItems: safeCanteen
  };
}

/**
 * Filter today's menu for the user's diet, dislikes, and allergies and request a day plan from POST /api/plan.
 * Allergy and dislike lists are filtered client-side only and never sent in the request body.
 * @param {{
 *   dateKey: string,
 *   targets: { kcal: number, protein: number, carbs: number, fat: number },
 *   menu: object | null,
 *   canteen: object | null,
 *   diet: "veg" | "egg" | "nonveg",
 *   dislikes?: string[],
 *   allergies?: string[],
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 */
export async function generateDayPlan({
  dateKey,
  targets,
  menu,
  canteen,
  diet = "nonveg",
  dislikes = [],
  allergies = [],
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
}) {
  const menuDay = findMenuDayForDate(menu, dateKey);
  if (!menuDay) {
    throw new PlanError("NO_MENU", "Upload your weekly mess menu to build a day plan.");
  }

  const filtered = filterMenuForDiet(menuDay, canteen?.items || [], diet, dislikes, allergies);
  const totalDishCount = MEAL_TYPES.reduce(
    (sum, type) => sum + (filtered.meals[type]?.length || 0),
    0
  );
  if (totalDishCount === 0) {
    const hasCustomFilters =
      (Array.isArray(allergies) && allergies.length > 0) ||
      (Array.isArray(dislikes) && dislikes.length > 0);
    throw new PlanError(
      "NO_MATCHING_DISHES",
      hasCustomFilters
        ? "No dishes on today's menu match your diet, allergy, and dislike settings."
        : "No dishes on today's menu match your diet setting."
    );
  }

  const body = buildPlanRequestBody({
    targets,
    meals: filtered.meals,
    canteenItems: filtered.canteenItems
  });
  const cacheStore = getPlanCacheStore(fetchImpl);
  const cacheKey = JSON.stringify(body);
  if (cacheStore.entries.has(cacheKey)) {
    const cached = cacheStore.entries.get(cacheKey);
    return {
      ...cached,
      dateKey,
      createdAt: Date.now()
    };
  }
  if (cacheStore.inFlight.has(cacheKey)) {
    const shared = await cacheStore.inFlight.get(cacheKey);
    return {
      ...shared,
      dateKey,
      createdAt: Date.now()
    };
  }

  const headers = {
    "Content-Type": "application/json"
  };
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }

  const reqPromise = (async () => {
    let response;
    try {
      response = await fetchImpl("/api/plan", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal
      });
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new PlanError(
        "NETWORK_ERROR",
        "Could not reach the server to build today's plan."
      );
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      throw new PlanError(
        data?.error?.code || "PLAN_FAILED",
        data?.error?.message || "Could not build today's plan. Please try again.",
        response.status
      );
    }

    const offTarget =
      typeof data?.offTarget === "boolean"
        ? data.offTarget
        : body.targets.kcal > 0 &&
          Math.abs((data?.totals?.kcal || 0) - body.targets.kcal) / body.targets.kcal > 0.1;

    const result = {
      dateKey,
      createdAt: Date.now(),
      targets: body.targets,
      meals: data?.meals || { breakfast: [], lunch: [], snacks: [], dinner: [] },
      canteenAddOns: Array.isArray(data?.canteenAddOns) ? data.canteenAddOns : [],
      totals: data?.totals || { kcal: 0, protein: 0, carbs: 0, fat: 0 },
      mealTotals: data?.mealTotals || {
        breakfast: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        lunch: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        snacks: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        dinner: { kcal: 0, protein: 0, carbs: 0, fat: 0 }
      },
      offTarget,
      excludedUnknownCount: filtered.excludedUnknownCount || 0,
      excludedDislikeCount: filtered.excludedDislikeCount || 0,
      excludedAllergyCount: filtered.excludedAllergyCount || 0,
      excludedUnknownIngredientCount: filtered.excludedUnknownIngredientCount || 0
    };
    while (cacheStore.entries.size >= MAX_PLAN_SESSION_CACHE) {
      const oldestKey = cacheStore.entries.keys().next().value;
      if (oldestKey === undefined) break;
      cacheStore.entries.delete(oldestKey);
    }
    cacheStore.entries.set(cacheKey, result);
    return result;
  })();

  cacheStore.inFlight.set(cacheKey, reqPromise);
  try {
    return await reqPromise;
  } finally {
    cacheStore.inFlight.delete(cacheKey);
  }
}
