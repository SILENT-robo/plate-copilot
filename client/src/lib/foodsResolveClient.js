import { capitalizeFoodName } from "./nutrition.js";
import { classifyPortionType, formatFractionNumber, round1 } from "./portions.js";
import { generateUuidV4 } from "./uuid.js";

export const ALLOWED_UNITS = [
  "pieces",
  "katori",
  "cup",
  "glass",
  "slice",
  "tablespoon",
  "serving"
];

const UNIT_SET = new Set(ALLOWED_UNITS);

const DEFAULT_GRAMS_BY_UNIT = {
  pieces: 40,
  katori: 150,
  cup: 200,
  glass: 200,
  slice: 30,
  tablespoon: 15,
  serving: 150
};

const MAX_RESOLVE_NAMES = 40;
const MAX_NAME_LENGTH = 80;

export class ResolveFoodsError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "ResolveFoodsError";
    this.code = code || "RESOLVE_FAILED";
    this.status = status;
  }
}

function cleanDishKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeResolveNames(names) {
  if (!Array.isArray(names)) return [];
  const clean = [];
  const seen = new Set();
  for (const raw of names) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().slice(0, MAX_NAME_LENGTH);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(trimmed);
    if (clean.length >= MAX_RESOLVE_NAMES) break;
  }
  return clean;
}

/**
 * Resolve mess dish names via POST /api/foods/resolve (no Gemini).
 * Strictly sends only `{ names }` — never allergies, dislikes, or profile fields.
 * @param {string[]} names
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ items: Array<object> }>}
 */
export async function resolveFoods(names, options = {}) {
  const cleanNames = sanitizeResolveNames(names);
  if (cleanNames.length === 0) {
    return { items: [] };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  let response;
  try {
    response = await fetchImpl("/api/foods/resolve", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ names: cleanNames }),
      signal: options.signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ResolveFoodsError(
      "NETWORK_ERROR",
      "Could not reach the server to look up dish values. Please try again."
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new ResolveFoodsError(
      data?.error?.code || "RESOLVE_FAILED",
      data?.error?.message || "Could not look up dish values. Please try again.",
      response.status
    );
  }

  return {
    items: Array.isArray(data?.items) ? data.items : []
  };
}

/**
 * Pick a sensible natural unit for a dish name.
 * @param {string} dishName
 * @param {object | null} [resolvedEntry]
 * @returns {"pieces" | "katori" | "cup" | "glass" | "slice" | "tablespoon" | "serving"}
 */
export function getDefaultUnitForDish(dishName, resolvedEntry = null) {
  if (resolvedEntry && UNIT_SET.has(resolvedEntry.defaultUnit)) {
    return resolvedEntry.defaultUnit;
  }
  const type = classifyPortionType({ item: dishName });
  switch (type) {
    case "countable":
      return "pieces";
    case "katori":
      return "katori";
    case "glass":
      return "glass";
    case "tbsp":
      return "tablespoon";
    default:
      return "serving";
  }
}

/**
 * Step size and bounds for natural unit +/- controls.
 * @param {string} unit
 * @returns {{ step: number, min: number, defaultQty: number }}
 */
export function getUnitStepConfig(unit) {
  if (unit === "pieces" || unit === "slice") {
    return { step: 1, min: 1, defaultQty: 1 };
  }
  return { step: 0.5, min: 0.5, defaultQty: 1 };
}

/**
 * Format a quantity + natural unit cleanly for display.
 * @param {number} quantity
 * @param {string} unit
 * @returns {string}
 */
export function formatNaturalUnitPortion(quantity, unit) {
  const safeUnit = UNIT_SET.has(unit) ? unit : "serving";
  const qty = typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0 ? quantity : 1;

  if (safeUnit === "pieces") {
    const whole = Math.max(1, Math.round(qty));
    return `${whole} ${whole === 1 ? "piece" : "pieces"}`;
  }
  if (safeUnit === "slice") {
    const whole = Math.max(1, Math.round(qty));
    return `${whole} ${whole === 1 ? "slice" : "slices"}`;
  }

  const qtyStr = formatFractionNumber(qty);
  if (safeUnit === "glass") {
    return `${qtyStr} ${qty <= 1 ? "glass" : "glasses"}`;
  }
  if (safeUnit === "cup") {
    return `${qtyStr} ${qty <= 1 ? "cup" : "cups"}`;
  }
  if (safeUnit === "tablespoon") {
    return `${qtyStr} ${qty <= 1 ? "tbsp" : "tbsp"}`;
  }
  if (safeUnit === "serving") {
    return `${qtyStr} ${qty <= 1 ? "serving" : "servings"}`;
  }
  return `${qtyStr} katori`;
}

function getGramsPerUnit(unit, resolvedEntry) {
  if (
    resolvedEntry &&
    resolvedEntry.defaultUnit === unit &&
    typeof resolvedEntry.defaultGrams === "number" &&
    resolvedEntry.defaultGrams > 0
  ) {
    return resolvedEntry.defaultGrams;
  }
  if (
    unit === "serving" &&
    resolvedEntry &&
    typeof resolvedEntry.defaultGrams === "number" &&
    resolvedEntry.defaultGrams > 0
  ) {
    return resolvedEntry.defaultGrams;
  }
  return DEFAULT_GRAMS_BY_UNIT[unit] || 150;
}

function mapUnitToPortionType(unit, dishName, quantity, grams) {
  if (unit === "pieces" || unit === "slice") return "countable";
  if (unit === "katori") return "katori";
  if (unit === "glass") return "glass";
  if (unit === "tablespoon") return "tbsp";
  return classifyPortionType({ item: dishName, count: quantity, grams });
}

/**
 * Convert a /api/foods/resolve result entry + selected portion into a logged meal item.
 * Matched items get deterministic "typical-value" nutrition.
 * Unmatched items get kcal: null, protein: null, carbs: null, fat: null (counted as "not counted").
 * @param {object | null} resolvedEntry
 * @param {{ name?: string, quantity?: number, unit?: string, id?: string }} [selection]
 * @returns {object}
 */
export function buildMealItemFromResolved(resolvedEntry, selection = {}) {
  const unit = UNIT_SET.has(selection.unit) ? selection.unit : "serving";
  const rawQty = Number(selection.quantity);
  const quantity = Number.isFinite(rawQty) && rawQty > 0 ? round1(rawQty) : 1;
  const rawName = resolvedEntry?.dish || resolvedEntry?.name || selection.name || "Food item";
  const displayName = capitalizeFoodName(rawName);
  const id = selection.id || generateUuidV4();

  const isMatched =
    Boolean(resolvedEntry?.matched) &&
    resolvedEntry?.per100g &&
    typeof resolvedEntry.per100g.kcal === "number";

  if (!isMatched) {
    return {
      id,
      item: displayName,
      manualAmountText: formatNaturalUnitPortion(quantity, unit),
      count: unit === "pieces" || unit === "slice" ? Math.max(1, Math.round(quantity)) : 1,
      grams: null,
      low: null,
      high: null,
      kcal: null,
      protein: null,
      carbs: null,
      fat: null,
      per100g: null,
      confidence: "high",
      nutritionSource: "user-entry",
      portionType: "custom",
      gramsPerPiece: null
    };
  }

  const gramsPerUnit = getGramsPerUnit(unit, resolvedEntry);
  const grams = Math.max(1, round1(quantity * gramsPerUnit));
  const per100g = { ...resolvedEntry.per100g };
  const portionType = mapUnitToPortionType(unit, displayName, quantity, grams);
  const isCountable = portionType === "countable";

  return {
    id,
    item: displayName,
    count: isCountable ? Math.max(1, Math.round(quantity)) : 1,
    grams,
    low: grams,
    high: grams,
    baseGrams: grams,
    baseLow: grams,
    baseHigh: grams,
    kcal: Math.round((grams * per100g.kcal) / 100),
    protein: typeof per100g.protein === "number" ? round1((grams * per100g.protein) / 100) : null,
    carbs: typeof per100g.carbs === "number" ? round1((grams * per100g.carbs) / 100) : null,
    fat: typeof per100g.fat === "number" ? round1((grams * per100g.fat) / 100) : null,
    per100g,
    confidence: "high",
    nutritionSource: resolvedEntry.nutritionSource || "typical-value",
    portionType,
    gramsPerPiece: isCountable ? gramsPerUnit : null,
    ...(unit === "cup" || unit === "serving"
      ? { manualAmountText: formatNaturalUnitPortion(quantity, unit) }
      : {})
  };
}

/**
 * Match selected menu dishes against a /api/foods/resolve response and build meal items.
 * @param {Array<{ name: string, quantity: number, unit: string }>} selections
 * @param {{ items?: Array<object> }} resolveResponse
 * @returns {Array<object>}
 */
export function buildMealItemsFromResolveResponse(selections, resolveResponse) {
  if (!Array.isArray(selections) || selections.length === 0) return [];
  const resolvedList = Array.isArray(resolveResponse?.items) ? resolveResponse.items : [];
  const byExact = new Map();
  const byClean = new Map();
  for (const entry of resolvedList) {
    if (!entry || typeof entry.name !== "string") continue;
    byExact.set(entry.name.trim().toLowerCase(), entry);
    byClean.set(cleanDishKey(entry.name), entry);
  }

  return selections.map((sel) => {
    const exactKey = String(sel?.name || "").trim().toLowerCase();
    const cleanKey = cleanDishKey(sel?.name);
    const match = byExact.get(exactKey) || byClean.get(cleanKey) || null;
    return buildMealItemFromResolved(match, sel);
  });
}
