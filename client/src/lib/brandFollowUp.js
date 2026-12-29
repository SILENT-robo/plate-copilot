/**
 * Pure brand follow-up, natural units, Ate Outside defaults, pack sizes,
 * trust-source labels, and packaged allergen helpers.
 * Free of DOM/React/CSS imports so Node tests can import directly.
 */

import { cleanDishName, getAllergenLabel, normalizeAllergies } from "./allergens.js";
import {
  getPackagedWeightContainerUnit,
  hasBrandInText,
  reapplyAmountFromTranscript
} from "../../../data/amountParser.js";
import { hasKnownBrand, shortenChoiceLabel } from "../../../data/indianBrands.js";
import { findDishSpec } from "../../../data/dishesTable.js";
import { MAX_ITEM_GRAMS } from "../../../data/limits.js";
import {
  PACK_CONTAINER_UNITS,
  PACK_SIZE_OPTIONS_BY_KIND,
  classifyPackagedKind,
  getUsualPackSize,
  syncItemGramsAndValues
} from "../../../data/packagedSizes.js";
import {
  formatNaturalPortionParts,
  getPortionStepGrams
} from "./portions.js";
import {
  formatPhotoPortion,
  normalizePhotoItemForDisplay,
  resolvePhotoPortionType
} from "../photo/labelBoxes.js";

export const MAGGI_PACKET_GRAMS = 70;
export const BRAND_CALORIE_SPREAD_THRESHOLD = 0.1;

export const ATE_OUTSIDE_CHOICES = Object.freeze([
  "Maggi",
  "Egg roll",
  "Samosa",
  "Vada pav",
  "Dosa",
  "Biryani",
  "Momos",
  "Pizza slice",
  "Burger",
  "Chai and biscuits",
  "Cold drink",
  "Ice cream"
]);

export const BRAND_ACTION_LABELS = Object.freeze({
  typeBrand: "Type a brand",
  photoPacket: "Photograph the packet",
  photoNutritionTable: "Photograph the nutrition table",
  notSure: "Not sure"
});

/**
 * Trust source display labels aligned with docs/briefs/ui-6-any-food.md item 5.
 * @param {string} nutritionSource
 * @returns {string}
 */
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

/**
 * Return Ate Outside choices with user's recent outside items first,
 * followed by the 12 default choices (deduplicated case-insensitively).
 * @param {Array<string | { name?: string, label?: string, dish?: string }>} [recentOutsideFoods]
 * @returns {string[]}
 */
export function getAteOutsideChoices(recentOutsideFoods = []) {
  const seen = new Set();
  const out = [];

  const push = (raw) => {
    const label =
      typeof raw === "string"
        ? raw.trim()
        : String(raw?.label || raw?.name || raw?.dish || raw?.item || "").trim();
    if (!label) return;
    const key = cleanDishName(label);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(label);
  };

  if (Array.isArray(recentOutsideFoods)) {
    for (const entry of recentOutsideFoods) push(entry);
  }
  for (const fallback of ATE_OUTSIDE_CHOICES) push(fallback);
  return out;
}

const NATURAL_UNIT_DEFAULT_GRAMS = Object.freeze({
  pieces: 10,
  piece: 10,
  packet: 70,
  small_packet: 30,
  full_packet: 70,
  bottle: 250,
  can: 330,
  scoop: 30,
  slice: 35,
  bar: 40,
  cup: 150,
  glass: 200,
  bowl: 180,
  katori: 150,
  grams: 1
});

const SAVORY_SNACK_NO_BAR_RE =
  /\b(chips?|crisps?|wafers?|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|lay'?s|namkeen|bhujia|mixture|sev|chivda|nachos?|doritos|pringles|cheetos|puffs?|rings|makhana)\b/i;

function isSavorySnackNoBar(itemOrProduct, fallbackName = "") {
  const haystack = [
    fallbackName,
    itemOrProduct?.category,
    itemOrProduct?.displayName,
    itemOrProduct?.name,
    itemOrProduct?.item,
    itemOrProduct?.brand
  ]
    .filter(Boolean)
    .join(" ");
  return SAVORY_SNACK_NO_BAR_RE.test(haystack);
}

function normalizeNaturalUnit(rawUnit) {
  const u = String(rawUnit || "").trim().toLowerCase();
  if (u === "piece") return "pieces";
  if (u === "packets" || u === "pack" || u === "packs") return "packet";
  if (u === "small pack" || u === "small packet") return "small_packet";
  if (u === "full pack" || u === "full packet") return "full_packet";
  if (u === "bottles") return "bottle";
  if (u === "cans") return "can";
  if (u === "scoops") return "scoop";
  if (u === "slices") return "slice";
  if (u === "bars") return "bar";
  if (u === "cups") return "cup";
  if (u === "glasses") return "glass";
  if (u === "bowls") return "bowl";
  if (u === "g" || u === "gram" || u === "grams") return "grams";
  return u || "pieces";
}

/**
 * Format a natural unit label (e.g. "1 packet", "3 pieces", "1 bottle").
 * @param {string} unit
 * @param {number} [quantity=1]
 * @returns {string}
 */
export function formatNaturalUnitLabel(unit, quantity = 1) {
  const u = normalizeNaturalUnit(unit);
  const qty = typeof quantity === "number" && Number.isFinite(quantity) ? quantity : 1;
  const isSingular = Math.abs(qty - 1) < 0.01;
  switch (u) {
    case "pieces":
      return isSingular ? "piece" : "pieces";
    case "small_packet":
    case "full_packet":
    case "packet":
      return isSingular ? "packet" : "packets";
    case "bottle":
      return isSingular ? "bottle" : "bottles";
    case "can":
      return isSingular ? "can" : "cans";
    case "scoop":
      return isSingular ? "scoop" : "scoops";
    case "slice":
      return isSingular ? "slice" : "slices";
    case "bar":
      return isSingular ? "bar" : "bars";
    case "cup":
      return isSingular ? "cup" : "cups";
    case "glass":
      return isSingular ? "glass" : "glasses";
    case "bowl":
      return isSingular ? "bowl" : "bowls";
    case "katori":
      return "katori";
    case "grams":
      return "g";
    default:
      return u;
  }
}

/**
 * Resolve grams per single unit for a packaged or natural-unit product.
 * "packet of Maggi" is strictly 70 g dry.
 * @param {object | null} product
 * @param {string} [unitOverride]
 * @returns {number}
 */
export function getGramsPerNaturalUnit(product, unitOverride = "") {
  const unit = normalizeNaturalUnit(unitOverride || product?.unit || "pieces");
  const name = cleanDishName(product?.displayName || product?.name || product?.item || "");

  if ((unit === "packet" || unit === "full_packet") && /\bmaggi\b/.test(name)) {
    return MAGGI_PACKET_GRAMS;
  }
  if (unit === "grams") return 1;
  if (PACK_CONTAINER_UNITS.has(unit)) {
    const usual = getUsualPackSize(product, { unit });
    if (usual !== null) return usual;
  }
  if (unit === "small_packet") {
    if (Array.isArray(product?.packSizesG) && product.packSizesG.length > 0) {
      return Math.min(...product.packSizesG.filter((g) => Number.isFinite(g) && g > 0));
    }
    return NATURAL_UNIT_DEFAULT_GRAMS.small_packet;
  }
  if (unit === "full_packet" || unit === "packet") {
    if (typeof product?.packGrams === "number" && product.packGrams > 0) {
      return product.packGrams;
    }
    if (Array.isArray(product?.packSizesG) && product.packSizesG.length > 0) {
      return Math.max(...product.packSizesG.filter((g) => Number.isFinite(g) && g > 0));
    }
    if (
      typeof product?.gramsPerUnit === "number" &&
      product.gramsPerUnit > 0 &&
      (normalizeNaturalUnit(product?.unit) === "packet" ||
        normalizeNaturalUnit(product?.unit) === "full_packet" ||
        normalizeNaturalUnit(product?.unit) === "small_packet")
    ) {
      return product.gramsPerUnit;
    }
    return NATURAL_UNIT_DEFAULT_GRAMS.packet;
  }
  if (typeof product?.gramsPerUnit === "number" && product.gramsPerUnit > 0) {
    return product.gramsPerUnit;
  }
  if (typeof product?.packGrams === "number" && product.packGrams > 0 && unit !== "pieces") {
    return product.packGrams;
  }
  return NATURAL_UNIT_DEFAULT_GRAMS[unit] || 30;
}

/**
 * Compute total grams from a product, quantity, and natural unit.
 * @param {object | null} product
 * @param {number} [quantity=1]
 * @param {string} [unitOverride]
 * @returns {number}
 */
export function computeProductGrams(product, quantity = 1, unitOverride = "") {
  const qty = typeof quantity === "number" && Number.isFinite(quantity) && quantity >= 0 ? quantity : 1;
  return Math.round(qty * getGramsPerNaturalUnit(product, unitOverride) * 10) / 10;
}

/**
 * Category presets for commonest Indian packaged foods so "Which ones?" works
 * smoothly even before a network call completes, and offline.
 * All nutrition values are realistic per-100g typical Indian packaged values.
 */
export const CATEGORY_PRESETS = [
  {
    category: "biscuits",
    matchRe: /\b(biscuits?|cookies?|biskut|biskit|cracker|crackers)\b/i,
    typical: {
      id: "typical:biscuits",
      name: "Plain biscuits (typical)",
      brand: "",
      displayName: "Plain biscuits",
      india: true,
      per100g: { kcal: 460, protein: 7, carbs: 72, fat: 16 },
      unit: "pieces",
      gramsPerUnit: 7,
      packGrams: 70,
      packSizesG: [35, 70, 200],
      allergens: ["wheat"],
      allergensKnown: false,
      nutritionSource: "typical-value",
      category: "biscuits",
      barcode: null,
      shapeRecipe: null
    },
    brands: [
      {
        id: "preset:parle-g",
        name: "Parle-G Original Gluco Biscuits",
        brand: "Parle",
        displayName: "Parle-G",
        india: true,
        per100g: { kcal: 451, protein: 6.7, carbs: 78.2, fat: 12.5 },
        unit: "pieces",
        gramsPerUnit: 5.5,
        packGrams: 70,
        packSizesG: [35, 70, 250],
        allergens: ["wheat", "milk"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "biscuits",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:marie-gold",
        name: "Britannia Marie Gold",
        brand: "Britannia",
        displayName: "Marie Gold",
        india: true,
        per100g: { kcal: 441, protein: 7.5, carbs: 78.0, fat: 11.0 },
        unit: "pieces",
        gramsPerUnit: 5.5,
        packGrams: 75,
        packSizesG: [40, 75, 250],
        allergens: ["wheat", "milk"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "biscuits",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:good-day",
        name: "Britannia Good Day Butter",
        brand: "Britannia",
        displayName: "Good Day",
        india: true,
        per100g: { kcal: 505, protein: 6.5, carbs: 66.5, fat: 23.5 },
        unit: "pieces",
        gramsPerUnit: 7.5,
        packGrams: 60,
        packSizesG: [30, 60, 200],
        allergens: ["wheat", "milk"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "biscuits",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:oreo",
        name: "Cadbury Oreo Vanilla Creme",
        brand: "Cadbury",
        displayName: "Oreo",
        india: true,
        per100g: { kcal: 486, protein: 4.9, carbs: 72.8, fat: 19.4 },
        unit: "pieces",
        gramsPerUnit: 9.5,
        packGrams: 46,
        packSizesG: [46, 120, 300],
        allergens: ["wheat", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "biscuits",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:bourbon",
        name: "Britannia Bourbon",
        brand: "Britannia",
        displayName: "Bourbon",
        india: true,
        per100g: { kcal: 492, protein: 5.5, carbs: 71.0, fat: 20.5 },
        unit: "pieces",
        gramsPerUnit: 11,
        packGrams: 60,
        packSizesG: [60, 120, 150],
        allergens: ["wheat", "milk", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "biscuits",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:hide-and-seek",
        name: "Parle Hide & Seek Chocolate Chip",
        brand: "Parle",
        displayName: "Hide & Seek",
        india: true,
        per100g: { kcal: 497, protein: 6.2, carbs: 69.5, fat: 21.5 },
        unit: "pieces",
        gramsPerUnit: 6.7,
        packGrams: 100,
        packSizesG: [33, 100, 200],
        allergens: ["wheat", "milk", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "biscuits",
        barcode: null,
        shapeRecipe: null
      }
    ]
  },
  {
    category: "chips",
    matchRe: /\b(chips?|crisps?|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm)\b/i,
    typical: {
      id: "typical:chips",
      name: "Potato chips (typical)",
      brand: "",
      displayName: "Potato chips",
      india: true,
      per100g: { kcal: 536, protein: 6.5, carbs: 52, fat: 33 },
      unit: "packet",
      gramsPerUnit: 50,
      packGrams: 50,
      packSizesG: [25, 50, 90],
      allergens: [],
      allergensKnown: false,
      nutritionSource: "typical-value",
      category: "chips",
      barcode: null,
      shapeRecipe: null
    },
    brands: [
      {
        id: "preset:lays-salted",
        name: "Lay's Classic Salted",
        brand: "Lay's",
        displayName: "Lay's",
        india: true,
        per100g: { kcal: 547, protein: 6.7, carbs: 51.0, fat: 35.1 },
        unit: "packet",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [25, 50, 90],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "chips",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:kurkure",
        name: "Kurkure Masala Munch",
        brand: "Kurkure",
        displayName: "Kurkure",
        india: true,
        per100g: { kcal: 551, protein: 6.3, carbs: 56.4, fat: 33.4 },
        unit: "packet",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [25, 50, 75],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "chips",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:bingo",
        name: "Bingo Mad Angles",
        brand: "Bingo",
        displayName: "Bingo",
        india: true,
        per100g: { kcal: 530, protein: 6.0, carbs: 61.0, fat: 29.0 },
        unit: "packet",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [25, 50, 66],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "chips",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:balaji",
        name: "Balaji Simply Salted Wafers",
        brand: "Balaji",
        displayName: "Balaji",
        india: true,
        per100g: { kcal: 540, protein: 6.5, carbs: 53.0, fat: 34.0 },
        unit: "packet",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [25, 50, 100],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "chips",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:uncle-chipps",
        name: "Uncle Chipps Spicy Treat",
        brand: "Uncle Chipps",
        displayName: "Uncle Chipps",
        india: true,
        per100g: { kcal: 542, protein: 6.6, carbs: 52.5, fat: 34.0 },
        unit: "packet",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [25, 50, 90],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "chips",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:too-yumm",
        name: "Too Yumm Karare",
        brand: "Too Yumm",
        displayName: "Too Yumm",
        india: true,
        per100g: { kcal: 455, protein: 7.5, carbs: 68.0, fat: 17.0 },
        unit: "packet",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [25, 50, 80],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "chips",
        barcode: null,
        shapeRecipe: null
      }
    ]
  },
  {
    category: "noodles",
    matchRe: /\b(instant noodles?|cup noodles?|ramen|noodles?)\b/i,
    typical: {
      id: "typical:noodles",
      name: "Instant noodles (typical)",
      brand: "",
      displayName: "Instant noodles",
      india: true,
      per100g: { kcal: 425, protein: 8.5, carbs: 62.0, fat: 15.5 },
      unit: "packet",
      gramsPerUnit: MAGGI_PACKET_GRAMS,
      packGrams: MAGGI_PACKET_GRAMS,
      packSizesG: [35, 70, 140],
      allergens: ["wheat"],
      allergensKnown: false,
      nutritionSource: "typical-value",
      category: "noodles",
      barcode: null,
      shapeRecipe: null
    },
    brands: [
      {
        id: "preset:maggi",
        name: "Maggi 2-Minute Masala Noodles",
        brand: "Maggi",
        displayName: "Maggi",
        india: true,
        per100g: { kcal: 427, protein: 8.0, carbs: 63.5, fat: 15.7 },
        unit: "packet",
        gramsPerUnit: MAGGI_PACKET_GRAMS,
        packGrams: MAGGI_PACKET_GRAMS,
        packSizesG: [35, 70, 140],
        allergens: ["wheat"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "noodles",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:yippee",
        name: "Sunfeast YiPPee! Magic Masala",
        brand: "Sunfeast",
        displayName: "YiPPee!",
        india: true,
        per100g: { kcal: 448, protein: 9.0, carbs: 63.0, fat: 17.8 },
        unit: "packet",
        gramsPerUnit: 67.5,
        packGrams: 67.5,
        packSizesG: [35, 67.5, 240],
        allergens: ["wheat"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "noodles",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:top-ramen",
        name: "Top Ramen Curry",
        brand: "Nissin",
        displayName: "Top Ramen",
        india: true,
        per100g: { kcal: 432, protein: 8.5, carbs: 61.5, fat: 16.8 },
        unit: "packet",
        gramsPerUnit: 70,
        packGrams: 70,
        packSizesG: [70, 140],
        allergens: ["wheat"],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "noodles",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:cup-noodles",
        name: "Nissin Cup Noodles Masala",
        brand: "Nissin",
        displayName: "Cup Noodles",
        india: true,
        per100g: { kcal: 392, protein: 8.2, carbs: 58.0, fat: 14.0 },
        unit: "cup",
        gramsPerUnit: 70,
        packGrams: 70,
        packSizesG: [70],
        allergens: ["wheat"],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "noodles",
        barcode: null,
        shapeRecipe: null
      }
    ]
  },
  {
    category: "cold drink",
    matchRe: /\b(cold\s*drink|soft\s*drink|soda|cola|pop|fizz)\b/i,
    typical: {
      id: "typical:cold-drink",
      name: "Cold drink (typical)",
      brand: "",
      displayName: "Cold drink",
      india: true,
      per100g: { kcal: 42, protein: 0, carbs: 10.6, fat: 0 },
      unit: "bottle",
      gramsPerUnit: 250,
      packGrams: 250,
      packSizesG: [200, 250, 500, 750],
      allergens: [],
      allergensKnown: false,
      nutritionSource: "typical-value",
      category: "cold drink",
      barcode: null,
      shapeRecipe: null
    },
    brands: [
      {
        id: "preset:coke",
        name: "Coca-Cola",
        brand: "Coca-Cola",
        displayName: "Coca-Cola",
        india: true,
        per100g: { kcal: 44, protein: 0, carbs: 10.9, fat: 0 },
        unit: "bottle",
        gramsPerUnit: 250,
        packGrams: 250,
        packSizesG: [250, 300, 750],
        allergens: [],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "cold drink",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:coke-zero",
        name: "Coca-Cola Zero Sugar",
        brand: "Coca-Cola",
        displayName: "Coke Zero",
        india: true,
        per100g: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
        unit: "can",
        gramsPerUnit: 300,
        packGrams: 300,
        packSizesG: [300, 750],
        allergens: [],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "cold drink",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:thums-up",
        name: "Thums Up",
        brand: "Thums Up",
        displayName: "Thums Up",
        india: true,
        per100g: { kcal: 40, protein: 0, carbs: 10.0, fat: 0 },
        unit: "bottle",
        gramsPerUnit: 250,
        packGrams: 250,
        packSizesG: [250, 750],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "cold drink",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:sprite",
        name: "Sprite",
        brand: "Sprite",
        displayName: "Sprite",
        india: true,
        per100g: { kcal: 40, protein: 0, carbs: 10.0, fat: 0 },
        unit: "bottle",
        gramsPerUnit: 250,
        packGrams: 250,
        packSizesG: [250, 750],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "cold drink",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:maaza",
        name: "Maaza Mango Drink",
        brand: "Maaza",
        displayName: "Maaza",
        india: true,
        per100g: { kcal: 54, protein: 0, carbs: 13.5, fat: 0 },
        unit: "bottle",
        gramsPerUnit: 250,
        packGrams: 250,
        packSizesG: [150, 250, 600],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "cold drink",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:frooti",
        name: "Frooti Mango Drink",
        brand: "Frooti",
        displayName: "Frooti",
        india: true,
        per100g: { kcal: 56, protein: 0, carbs: 14.0, fat: 0 },
        unit: "packet",
        gramsPerUnit: 125,
        packGrams: 125,
        packSizesG: [125, 250, 600],
        allergens: [],
        allergensKnown: false,
        nutritionSource: "open-food-facts",
        category: "cold drink",
        barcode: null,
        shapeRecipe: null
      }
    ]
  },
  {
    category: "chocolate",
    matchRe: /\b(chocolate|chocolate\s*bar|choclate)\b/i,
    typical: {
      id: "typical:chocolate",
      name: "Chocolate bar (typical)",
      brand: "",
      displayName: "Chocolate bar",
      india: true,
      per100g: { kcal: 530, protein: 7, carbs: 58, fat: 30 },
      unit: "bar",
      gramsPerUnit: 24,
      packGrams: 24,
      packSizesG: [13, 24, 52],
      allergens: ["milk"],
      allergensKnown: false,
      nutritionSource: "typical-value",
      category: "chocolate",
      barcode: null,
      shapeRecipe: null
    },
    brands: [
      {
        id: "preset:dairy-milk",
        name: "Cadbury Dairy Milk",
        brand: "Cadbury",
        displayName: "Dairy Milk",
        india: true,
        per100g: { kcal: 532, protein: 7.7, carbs: 59.0, fat: 29.4 },
        unit: "bar",
        gramsPerUnit: 24,
        packGrams: 24,
        packSizesG: [13, 24, 52],
        allergens: ["milk", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "chocolate",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:kitkat",
        name: "Nestle KitKat",
        brand: "Nestle",
        displayName: "KitKat",
        india: true,
        per100g: { kcal: 518, protein: 6.5, carbs: 63.0, fat: 26.5 },
        unit: "bar",
        gramsPerUnit: 28,
        packGrams: 28,
        packSizesG: [13, 28, 38.5],
        allergens: ["milk", "wheat", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "chocolate",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:5-star",
        name: "Cadbury 5 Star",
        brand: "Cadbury",
        displayName: "5 Star",
        india: true,
        per100g: { kcal: 462, protein: 4.5, carbs: 71.0, fat: 18.0 },
        unit: "bar",
        gramsPerUnit: 22,
        packGrams: 22,
        packSizesG: [10, 22, 40],
        allergens: ["milk", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "chocolate",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:munch",
        name: "Nestle Munch",
        brand: "Nestle",
        displayName: "Munch",
        india: true,
        per100g: { kcal: 525, protein: 5.5, carbs: 65.0, fat: 27.0 },
        unit: "bar",
        gramsPerUnit: 20,
        packGrams: 20,
        packSizesG: [10, 20, 42],
        allergens: ["milk", "wheat", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "chocolate",
        barcode: null,
        shapeRecipe: null
      }
    ]
  },
  {
    category: "protein bar",
    matchRe: /\b(protein\s*bars?|energy\s*bars?)\b/i,
    typical: {
      id: "typical:protein-bar",
      name: "Protein bar (typical)",
      brand: "",
      displayName: "Protein bar",
      india: true,
      per100g: { kcal: 380, protein: 25, carbs: 42, fat: 12 },
      unit: "bar",
      gramsPerUnit: 50,
      packGrams: 50,
      packSizesG: [50, 60],
      allergens: ["milk"],
      allergensKnown: false,
      nutritionSource: "typical-value",
      category: "protein bar",
      barcode: null,
      shapeRecipe: null
    },
    brands: [
      {
        id: "preset:yoga-bar",
        name: "Yoga Bar Protein Bar",
        brand: "Yoga Bar",
        displayName: "Yoga Bar",
        india: true,
        per100g: { kcal: 392, protein: 20, carbs: 44, fat: 15 },
        unit: "bar",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [50, 60],
        allergens: ["milk", "soya", "tree_nuts"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "protein bar",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:max-protein",
        name: "RiteBite Max Protein Bar",
        brand: "RiteBite",
        displayName: "Max Protein",
        india: true,
        per100g: { kcal: 375, protein: 20, carbs: 48, fat: 11 },
        unit: "bar",
        gramsPerUnit: 50,
        packGrams: 50,
        packSizesG: [50, 100],
        allergens: ["milk", "soya"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "protein bar",
        barcode: null,
        shapeRecipe: null
      },
      {
        id: "preset:the-whole-truth",
        name: "The Whole Truth Protein Bar",
        brand: "The Whole Truth",
        displayName: "The Whole Truth",
        india: true,
        per100g: { kcal: 425, protein: 26, carbs: 35, fat: 20 },
        unit: "bar",
        gramsPerUnit: 52,
        packGrams: 52,
        packSizesG: [52],
        allergens: ["milk", "tree_nuts"],
        allergensKnown: true,
        nutritionSource: "open-food-facts",
        category: "protein bar",
        barcode: null,
        shapeRecipe: null
      }
    ]
  }
];

const KNOWN_BRAND_PATTERNS = [
  /\bparle[\s-]*g\b/i,
  /\bparle\b/i,
  /\bmarie(?:\s+gold)?\b/i,
  /\bgood\s*day\b/i,
  /\boreo\b/i,
  /\bbourbon\b/i,
  /\bhide\s*(?:&|and)\s*seek\b/i,
  /\bbritannia\b/i,
  /\bsunfeast\b/i,
  /\bdark\s*fantasy\b/i,
  /\bkrackjack\b/i,
  /\bmonaco\b/i,
  /\b50[\s-]*50\b/i,
  /\btiger\b/i,
  /\bmaggi\b/i,
  /\byippee\b/i,
  /\btop\s*ramen\b/i,
  /\bwai\s*wai\b/i,
  /\bnissin\b/i,
  /\bching'?s\b/i,
  /\blay'?s\b/i,
  /\bkurkure\b/i,
  /\bbingo\b/i,
  /\bhaldiram'?s?\b/i,
  /\btoo\s*yumm\b/i,
  /\bbalaji\b/i,
  /\bcoca[\s-]*cola\b/i,
  /\bcoke\b/i,
  /\bpepsi\b/i,
  /\bthums?\s*up\b/i,
  /\bsprite\b/i,
  /\bmaaza\b/i,
  /\bfrooti\b/i,
  /\bmountain\s*dew\b/i,
  /\b7\s*up\b/i,
  /\bSlice\b/i,
  /\bdairy\s*milk\b/i,
  /\bcadbury\b/i,
  /\bkit[\s-]*kat\b/i,
  /\b5\s*star\b/i,
  /\bmunch\b/i,
  /\bperk\b/i,
  /\bsnickers\b/i,
  /\byoga\s*bar\b/i,
  /\britebite\b/i,
  /\bmax\s*protein\b/i,
  /\bwhole\s*truth\b/i,
  /\bamul\b/i,
  /\bepigamia\b/i,
  /\bmother\s*dairy\b/i,
  /\bpaper\s*boat\b/i,
  /\bappy\s*fizz\b/i,
  /\bsting\b/i,
  /\bred\s*bull\b/i,
  /\bmonster\b/i
];

function findCategoryPreset(foodName) {
  const name = String(foodName || "").trim();
  if (!name) return null;
  for (const preset of CATEGORY_PRESETS) {
    if (preset.matchRe.test(name)) return preset;
  }
  return null;
}

/**
 * Return the normalized packaged category for a food name, or empty string.
 * @param {string} foodName
 * @returns {string}
 */
export function getCategoryForFood(foodName) {
  return findCategoryPreset(foodName)?.category || "";
}

/**
 * Check if a brand name is already explicitly specified in the food string
 * (e.g. "3 Parle-G", "ek Maggi", "2 Good Day" -> true).
 * @param {string} foodName
 * @param {Array<object>} [rememberedProducts]
 * @param {Array<object>} [candidates]
 * @returns {boolean}
 */
export function isBrandAlreadySpecified(foodName, rememberedProducts = [], candidates = []) {
  const raw = String(foodName || "").trim();
  if (!raw) return false;

  if (hasKnownBrand(raw)) return true;

  for (const re of KNOWN_BRAND_PATTERNS) {
    if (re.test(raw)) return true;
  }

  const cleaned = cleanDishName(raw);
  if (!cleaned) return false;

  for (const list of [rememberedProducts, candidates]) {
    if (!Array.isArray(list)) continue;
    for (const prod of list) {
      const brand = cleanDishName(prod?.brand || "");
      const display = cleanDishName(prod?.displayName || "");
      if (brand && brand.length >= 3 && new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(cleaned)) {
        return true;
      }
      if (display && display.length >= 4 && cleaned === display) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Return true if `foodName` is a standard mess dish (and NOT a generic packaged food
 * category like biscuits/chips/noodles/chocolate/cold drink).
 * @param {string} foodName
 * @returns {boolean}
 */
export function isMessDishName(foodName) {
  const raw = String(foodName || "").trim();
  if (!raw) return false;
  if (findCategoryPreset(raw)) return false;
  return Boolean(findDishSpec(raw));
}

/**
 * Compute relative calorie spread `(max - min) / min` across products with valid per100g.kcal.
 * When min is 0 and max > 0, returns Infinity (> 10%).
 * @param {Array<object>} products
 * @returns {number}
 */
export function getCalorieSpreadRatio(products = []) {
  if (!Array.isArray(products)) return 0;
  const values = [];
  for (const p of products) {
    const kcal = p?.per100g?.kcal;
    if (typeof kcal === "number" && Number.isFinite(kcal) && kcal >= 0) {
      values.push(kcal);
    }
  }
  if (values.length < 2) return 0;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return 0;
  if (min <= 0) return Infinity;
  return (max - min) / min;
}

/**
 * Build a stable deduplication key for tracking whether a food has already been asked.
 * @param {object | string} itemOrName
 * @returns {string}
 */
export function getBrandAskKey(itemOrName) {
  const raw =
    typeof itemOrName === "string"
      ? itemOrName
      : itemOrName?.item || itemOrName?.dish || itemOrName?.name || "";
  const category = getCategoryForFood(raw);
  if (category) return `cat:${category}`;
  return `food:${cleanDishName(raw)}`;
}

/**
 * Decide whether to show the calm inline "Which ones?" prompt below an item.
 * True ONLY when:
 * - NOT a mess dish
 * - brand NOT already specified ("3 Parle-G", "ek Maggi", "2 Good Day" -> false)
 * - NOT already resolved or read from packet
 * - NOT already asked for this food in the check session
 * - calorie spread across candidate brands > ~10%
 *
 * @param {object} item
 * @param {Array<object>} [rememberedProducts]
 * @param {Array<object>} [candidates]
 * @param {Set<string> | Array<string>} [askedFoods]
 * @returns {boolean}
 */
export function shouldAskWhichBrand(item, rememberedProducts = [], candidates = [], askedFoods = null) {
  if (!item || typeof item !== "object") return false;
  if (item.brandResolved || item.brandDismissed) {
    return false;
  }
  // Item 3: Unknown brand read from packet or typed MUST ask "Which one?"
  if (item.brandMismatch === true) {
    return true;
  }
  if (item.nutritionSource === "from-packet") {
    return false;
  }
  const name = String(item.item || item.dish || item.name || "").trim();
  const askedSet = askedFoods instanceof Set ? askedFoods : new Set(Array.isArray(askedFoods) ? askedFoods : []);
  const askKey = getBrandAskKey(item);
  const cleanName = cleanDishName(name);
  if ((askKey && askedSet.has(askKey)) || (cleanName && askedSet.has(cleanName))) {
    return false;
  }

  const explicitAsk = item.needsBrandChoice === true;
  if (explicitAsk) {
    return true;
  }
  if (!explicitAsk && item.productId) {
    return false;
  }

  const sourceTranscript = typeof item.sourceTranscript === "string" ? item.sourceTranscript.trim() : "";
  if (
    sourceTranscript &&
    !hasBrandInText(sourceTranscript) &&
    findCategoryPreset(sourceTranscript)
  ) {
    return true;
  }

  if (!name) return false;

  if (isMessDishName(name)) return false;
  if (!explicitAsk && item.brand && String(item.brand).trim()) return false;
  if (isBrandAlreadySpecified(name, rememberedProducts, candidates)) return false;

  const effective = getEffectiveCandidateList(name, rememberedProducts, candidates);
  if (effective.length < 2) return false;

  if (findCategoryPreset(name)) return true;
  return getCalorieSpreadRatio(effective) > BRAND_CALORIE_SPREAD_THRESHOLD;
}

function getEffectiveCandidateList(foodName, rememberedProducts = [], candidates = []) {
  const category = getCategoryForFood(foodName);
  const cleanName = cleanDishName(foodName);
  const seen = new Set();
  const out = [];

  const pushProduct = (prod, { isRemembered = false } = {}) => {
    if (!prod || typeof prod !== "object") return;
    const label = isRemembered
      ? (prod.displayName || prod.name || prod.id || "")
      : (category ? shortenChoiceLabel(prod, category) : (prod.displayName || prod.name || prod.id || ""));
    const key = cleanDishName(label);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(prod);
  };

  // 1. User's own remembered products first (matching category or name tokens)
  if (Array.isArray(rememberedProducts)) {
    for (const prod of rememberedProducts) {
      if (!prod || typeof prod !== "object") continue;
      const prodCat = cleanDishName(prod.category || getCategoryForFood(prod.name || prod.displayName || ""));
      const prodName = cleanDishName(`${prod.brand || ""} ${prod.displayName || ""} ${prod.name || ""}`);
      if (
        (category && prodCat && prodCat === cleanDishName(category)) ||
        (cleanName && prodName.includes(cleanName)) ||
        (prodCat && cleanName.includes(prodCat))
      ) {
        pushProduct(prod, { isRemembered: true });
      }
    }
  }

  // 2. Passed candidates (local SQLite / OFF)
  if (Array.isArray(candidates)) {
    for (const prod of candidates) pushProduct(prod);
  }

  // 3. Commonest Indian brands for this food category
  const preset = findCategoryPreset(foodName);
  if (preset) {
    for (const prod of preset.brands) pushProduct(prod);
  }

  return out;
}

/**
 * Return up to 6 brand choices (user's own remembered first, then candidates/commonest Indian brands)
 * plus the 3 standard actions ("Type a brand", "Photograph the packet", "Not sure").
 * @param {string} foodName
 * @param {Array<object>} [rememberedProducts]
 * @param {Array<object>} [candidates]
 * @returns {{
 *   choices: Array<object>,
 *   actions: string[],
 *   typicalProduct: object | null
 * }}
 */
export function getBrandChoicesForFood(foodName, rememberedProducts = [], candidates = []) {
  const category = getCategoryForFood(foodName);
  const rememberedKeys = new Set();
  if (Array.isArray(rememberedProducts)) {
    for (const prod of rememberedProducts) {
      if (!prod || typeof prod !== "object") continue;
      if (prod.id) rememberedKeys.add(String(prod.id));
      const dk = cleanDishName(prod.displayName || prod.name || "");
      if (dk) rememberedKeys.add(`name:${dk}`);
    }
  }
  const effective = getEffectiveCandidateList(foodName, rememberedProducts, candidates);
  const choices = [];
  const seenLabels = new Set();
  for (const prod of effective) {
    const isRemembered =
      (prod.id && rememberedKeys.has(String(prod.id))) ||
      rememberedKeys.has(`name:${cleanDishName(prod.displayName || prod.name || "")}`);
    const shortLabel = isRemembered
      ? (prod.displayName || prod.name)
      : (category ? shortenChoiceLabel(prod, category) : (prod.displayName || prod.name));
    const labelKey = cleanDishName(shortLabel);
    if (labelKey && seenLabels.has(labelKey)) continue;
    if (labelKey) seenLabels.add(labelKey);
    choices.push(
      shortLabel && shortLabel !== prod.displayName
        ? { ...prod, displayName: shortLabel }
        : prod
    );
    if (choices.length >= 6) break;
  }
  const typicalProduct = buildTypicalProductForFood(foodName);
  return {
    choices,
    actions: [
      BRAND_ACTION_LABELS.typeBrand,
      BRAND_ACTION_LABELS.photoPacket,
      BRAND_ACTION_LABELS.notSure
    ],
    typicalProduct
  };
}

/**
 * Build a typical-value fallback product for when the user taps "Not sure".
 * @param {string} foodName
 * @returns {object | null}
 */
export function buildTypicalProductForFood(foodNameOrItem) {
  const isItemObj = foodNameOrItem && typeof foodNameOrItem === "object";
  const rawName = isItemObj
    ? String(foodNameOrItem.item || foodNameOrItem.displayName || foodNameOrItem.name || "").trim()
    : String(foodNameOrItem || "").trim();
  const preset = findCategoryPreset(rawName);
  if (preset?.typical) {
    const base = { ...preset.typical, per100g: { ...preset.typical.per100g } };
    if (isItemObj && foodNameOrItem.brandMismatch && rawName) {
      return {
        ...base,
        name: rawName,
        displayName: rawName,
        brand: foodNameOrItem.brand || "",
      };
    }
    return base;
  }
  if (isItemObj && foodNameOrItem.brandMismatch && rawName) {
    return {
      id: `typical:${cleanDishName(rawName).replace(/\s+/g, "-") || "item"}`,
      name: rawName,
      brand: foodNameOrItem.brand || "",
      displayName: rawName,
      india: true,
      per100g: foodNameOrItem.per100g ? { ...foodNameOrItem.per100g } : { kcal: 350, protein: 7, carbs: 50, fat: 13 },
      unit: foodNameOrItem.unit || "packet",
      gramsPerUnit: foodNameOrItem.grams || 50,
      packGrams: foodNameOrItem.packGrams || 50,
      packSizesG: Array.isArray(foodNameOrItem.packSizesG) ? [...foodNameOrItem.packSizesG] : [],
      allergens: [],
      allergensKnown: false,
      nutritionSource: "typical-value",
      category: foodNameOrItem.category || "",
      barcode: null,
      shapeRecipe: foodNameOrItem.shapeRecipe || null,
    };
  }
  return null;
}

/**
 * Format multiple pack sizes cleanly (Brief Point 7):
 * - Excludes bulk sizes nobody eats at once (>= 1000 g; > 750 ml drinks; > 600 g solids; < 5 g).
 * - Deduplicates sizes within 3%.
 * - Shows actual size and multipack count (e.g. "70 g", "4-pack, 280 g") — NEVER duplicate "Regular"!
 * @param {object | null} product
 * @returns {Array<{ grams: number, label: string }>}
 */
export function getPackSizeChoices(product) {
  const rawSizes = Array.isArray(product?.packSizesG) ? product.packSizesG : [];
  const isLiquid =
    product?.unit === "bottle" ||
    product?.unit === "can" ||
    product?.unit === "glass" ||
    /\b(drink|cola|juice|milk|lassi)\b/i.test(product?.category || product?.name || "");
  const unitSuffix = isLiquid ? "ml" : "g";
  const maxSingle = isLiquid ? 750 : 600;

  const sorted = rawSizes
    .map((g) => Math.round(Number(g) * 10) / 10)
    .filter((g) => Number.isFinite(g) && g >= 5 && g < 1000 && g <= maxSingle)
    .sort((a, b) => a - b);

  // Deduplicate sizes within 3% (e.g. 69 g & 70 g -> 70 g)
  const distinct = [];
  for (const g of sorted) {
    if (distinct.length === 0) {
      distinct.push(g);
    } else if ((g - distinct[distinct.length - 1]) / distinct[distinct.length - 1] > 0.03) {
      distinct.push(g);
    }
  }

  if (distinct.length <= 1) return [];

  // Choose base single-pack size (e.g. 70 g for Maggi when sizes are [70, 280])
  const baseSingle =
    typeof product?.packGrams === "number" && distinct.includes(Math.round(product.packGrams * 10) / 10)
      ? Math.round(product.packGrams * 10) / 10
      : distinct[0];

  return distinct.map((grams) => {
    const sizeText = `${Number.isInteger(grams) ? grams : grams.toFixed(1)}\u00A0${unitSuffix}`;
    if (!isLiquid && baseSingle >= 50 && grams >= 140 && grams > baseSingle * 1.6) {
      const ratio = grams / baseSingle;
      const roundedMult = Math.round(ratio);
      if (roundedMult >= 2 && roundedMult <= 12 && Math.abs(ratio - roundedMult) <= 0.08) {
        return { grams, label: `${roundedMult}-pack, ${sizeText}` };
      }
    }
    return { grams, label: sizeText };
  });
}

/**
 * Compute plain-code nutrition for applying a chosen product to a meal item.
 * Never calls a model. Preserves id, amount, box coordinates, and shapeRecipe.
 * @param {object} item
 * @param {object} product
 * @param {{ packGrams?: number | null, unit?: string, quantity?: number }} [opts]
 * @returns {object}
 */
export function applyProductToItem(item, product, { packGrams = null, unit = "", quantity = null } = {}) {
  const base = item && typeof item === "object" ? item : {};
  const prod = product && typeof product === "object" ? product : {};

  const resolvedName = prod.displayName || prod.name || base.item || "Food item";
  const hasExplicitUnit = Boolean(String(unit || "").trim());
  const hasBaseUnit = Boolean(String(base.unit || "").trim());
  const baseUnitNorm = normalizeNaturalUnit(base.unit);
  let resolvedUnit = normalizeNaturalUnit(
    hasExplicitUnit ? unit : hasBaseUnit ? base.unit : prod.unit || "pieces"
  );
  if (resolvedUnit === "bar" && (isSavorySnackNoBar(prod, resolvedName) || isSavorySnackNoBar(base))) {
    resolvedUnit = "packet";
  }
  const isPackUnitCheck = (u) =>
    u === "packet" ||
    u === "small_packet" ||
    u === "full_packet" ||
    u === "bottle" ||
    u === "can" ||
    u === "bar";
  let isPackUnit = isPackUnitCheck(resolvedUnit);

  const existingAmount =
    typeof base.quantity === "number" && Number.isFinite(base.quantity) && base.quantity > 0
      ? base.quantity
      : typeof base.count === "number" && Number.isFinite(base.count) && base.count > 0
        ? base.count
        : 1;

  const countFromItem =
    typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0
      ? quantity
      : existingAmount;

  let effectiveCountFromItem = countFromItem;
  let transcriptPackGrams = null;
  if (typeof base.sourceTranscript === "string" && base.sourceTranscript.trim()) {
    const reapplied = reapplyAmountFromTranscript(base.sourceTranscript, base, prod);
    if (reapplied.parsed?.explicit && typeof reapplied.parsed.amount === "number" && reapplied.parsed.amount > 0) {
      if (reapplied.parsed.unit === "grams" || reapplied.parsed.unit === "ml") {
        const containerUnit = getPackagedWeightContainerUnit(
          {
            item: resolvedName,
            brand: prod.brand || base.brand || "",
            category: prod.category || base.category || "",
            form: prod.form || base.form || "",
            unit: prod.unit || base.unit,
            isPackaged: true
          },
          reapplied.parsed.unit
        );
        if (containerUnit) {
          transcriptPackGrams = Math.max(1, Math.min(MAX_ITEM_GRAMS, Math.round(reapplied.parsed.amount)));
          effectiveCountFromItem = 1;
          if (!hasExplicitUnit) {
            resolvedUnit = containerUnit;
            isPackUnit = isPackUnitCheck(resolvedUnit);
          }
        } else {
          effectiveCountFromItem = reapplied.parsed.amount;
          if (reapplied.parsed.unit && !hasExplicitUnit) {
            resolvedUnit = normalizeNaturalUnit(reapplied.parsed.unit);
            isPackUnit = isPackUnitCheck(resolvedUnit);
          }
        }
      } else {
        effectiveCountFromItem = reapplied.parsed.amount;
        if (reapplied.parsed.unit && !hasExplicitUnit) {
          resolvedUnit = normalizeNaturalUnit(reapplied.parsed.unit);
          if (resolvedUnit === "bar" && (isSavorySnackNoBar(prod, resolvedName) || isSavorySnackNoBar(base))) {
            resolvedUnit = "packet";
          }
          isPackUnit = isPackUnitCheck(resolvedUnit);
        }
      }
    }
  }

  const explicitPackGrams =
    typeof packGrams === "number" && Number.isFinite(packGrams) && packGrams > 0
      ? packGrams
      : null;
  const baseHasPackUnit = isPackUnitCheck(baseUnitNorm);
  const existingLineSize =
    explicitPackGrams === null && transcriptPackGrams === null && isPackUnit && baseHasPackUnit
      ? typeof base.packGrams === "number" && Number.isFinite(base.packGrams) && base.packGrams > 0
        ? base.packGrams
        : typeof base.gramsPerPiece === "number" && Number.isFinite(base.gramsPerPiece) && base.gramsPerPiece > 0
          ? base.gramsPerPiece
          : typeof base.grams === "number" && Number.isFinite(base.grams) && base.grams > 0 && existingAmount > 0
            ? Math.round((base.grams / existingAmount) * 10) / 10
            : null
      : null;

  let gramsPerUnit;
  if (explicitPackGrams !== null) {
    gramsPerUnit = explicitPackGrams;
  } else if (transcriptPackGrams !== null) {
    gramsPerUnit = transcriptPackGrams;
  } else if (existingLineSize !== null) {
    gramsPerUnit = existingLineSize;
  } else {
    gramsPerUnit = getGramsPerNaturalUnit(prod, resolvedUnit);
  }

  // Rule 4: a packet of 60 g or more is NEVER called small
  if (resolvedUnit === "small_packet" && gramsPerUnit >= 60) {
    resolvedUnit = "packet";
  }

  const preservedPieceGrams =
    typeof base.pieceGrams === "number" && Number.isFinite(base.pieceGrams) && base.pieceGrams > 0
      ? base.pieceGrams
      : baseUnitNorm === "pieces" && typeof base.gramsPerPiece === "number" && base.gramsPerPiece > 0
        ? base.gramsPerPiece
        : normalizeNaturalUnit(prod.unit) === "pieces" && typeof prod.gramsPerUnit === "number" && prod.gramsPerUnit > 0
          ? prod.gramsPerUnit
          : null;

  const hasTranscriptOverride =
    transcriptPackGrams !== null ||
    Boolean(typeof base.sourceTranscript === "string" && base.sourceTranscript.trim());
  const nextCount = isPackUnit && !quantity && !hasTranscriptOverride
    ? Math.max(1, Math.round(existingAmount))
    : effectiveCountFromItem;
  const effectivePerPack = explicitPackGrams ?? transcriptPackGrams ?? existingLineSize;
  const nextGrams = Math.round(
    (effectivePerPack !== null && isPackUnit
      ? effectivePerPack * Math.max(1, Math.round(nextCount))
      : nextCount * gramsPerUnit) * 10
  ) / 10;

  const isFromPacket = prod.nutritionSource === "from-packet";
  const per100g = prod.per100g ? { ...prod.per100g } : null;
  const factor = nextGrams / 100;
  const kcal =
    per100g && typeof per100g.kcal === "number" && Number.isFinite(per100g.kcal)
      ? Math.round(per100g.kcal * factor)
      : isFromPacket
        ? null
        : base.kcal ?? null;
  const protein =
    per100g && typeof per100g.protein === "number" && Number.isFinite(per100g.protein)
      ? Math.round(per100g.protein * factor * 10) / 10
      : isFromPacket
        ? null
        : base.protein ?? null;
  const carbs =
    per100g && typeof per100g.carbs === "number" && Number.isFinite(per100g.carbs)
      ? Math.round(per100g.carbs * factor * 10) / 10
      : isFromPacket
        ? null
        : base.carbs ?? null;
  const fat =
    per100g && typeof per100g.fat === "number" && Number.isFinite(per100g.fat)
      ? Math.round(per100g.fat * factor * 10) / 10
      : isFromPacket
        ? null
        : base.fat ?? null;

  const nextPortionType =
    resolvedUnit === "katori"
      ? "katori"
      : resolvedUnit === "cup"
        ? "cup"
        : resolvedUnit === "glass"
          ? "glass"
          : resolvedUnit === "packet" || resolvedUnit === "small_packet" || resolvedUnit === "full_packet"
            ? resolvedUnit === "small_packet" ? "small_packet" : "packet"
            : resolvedUnit === "bottle"
              ? "bottle"
              : resolvedUnit === "can"
                ? "can"
                : resolvedUnit === "bar"
                  ? "bar"
                  : resolvedUnit === "scoop"
                    ? "scoop"
                    : resolvedUnit === "slice"
                      ? "slice"
                      : resolvedUnit === "ml"
                        ? "ml"
                        : "countable";

  const rawApplied = {
    ...base,
    item: resolvedName,
    brand: prod.brand || "",
    productId: prod.id || null,
    barcode: prod.barcode || base.barcode || null,
    category: prod.category || base.category || "",
    ...(prod.form ? { form: prod.form } : {}),
    count: nextCount,
    quantity: nextCount,
    unit: resolvedUnit === "full_packet" ? "packet" : resolvedUnit,
    portionType: nextPortionType,
    grams: nextGrams,
    low: nextGrams,
    high: nextGrams,
    baseGrams: nextGrams,
    baseLow: nextGrams,
    baseHigh: nextGrams,
    gramsPerPiece: gramsPerUnit,
    ...(preservedPieceGrams !== null ? { pieceGrams: preservedPieceGrams } : {}),
    packGrams: explicitPackGrams ?? transcriptPackGrams ?? existingLineSize ?? (isPackUnit ? gramsPerUnit : prod.packGrams ?? null),
    packSizesG: Array.isArray(prod.packSizesG) ? [...prod.packSizesG] : [],
    per100g,
    kcal,
    protein,
    carbs,
    fat,
    allergens: Array.isArray(prod.allergens) ? [...prod.allergens] : [],
    allergensKnown: Boolean(prod.allergensKnown),
    nutritionSource: prod.nutritionSource || base.nutritionSource || "open-food-facts",
    confidence: "high",
    brandResolved: true,
    needsBrandChoice: false,
    brandMismatch: false,
    brandCandidates: [],
    notSure: false,
    shapeRecipe: prod.shapeRecipe || base.shapeRecipe || null
  };

  return syncItemGramsAndValues(rawApplied, {
    perUnitGrams: isPackUnit ? gramsPerUnit : null,
    totalGrams: nextGrams,
    count: nextCount,
    unit: rawApplied.unit,
    per100g
  });
}

/**
 * Inspect a packaged/product item against the user's allergies.
 * Explicitly labels "Allergens unknown" when !allergensKnown (never claims safe!).
 * @param {object | null} productOrItem
 * @param {Array<string>} [userAllergies]
 * @returns {{
 *   warn: boolean,
 *   isUnknown: boolean,
 *   matchedAllergens: string[],
 *   badgeText: string | null,
 *   message: string
 * }}
 */
export function getProductAllergenInfo(productOrItem, userAllergies = []) {
  const normalizedUser = normalizeAllergies(userAllergies);
  if (!productOrItem || typeof productOrItem !== "object" || normalizedUser.length === 0) {
    return {
      warn: false,
      isUnknown: false,
      matchedAllergens: [],
      badgeText: null,
      message: ""
    };
  }

  const name = productOrItem.displayName || productOrItem.name || productOrItem.item || "This food";
  const allergensKnown = productOrItem.allergensKnown === true;

  if (!allergensKnown) {
    return {
      warn: true,
      isUnknown: true,
      matchedAllergens: [],
      badgeText: "Allergens unknown",
      message: `Allergens unknown for ${name}. Check the packet before adding?`
    };
  }

  const productAllergens = normalizeAllergies(productOrItem.allergens || []);
  const userSet = new Set(normalizedUser);
  const matchedAllergens = productAllergens.filter((id) => userSet.has(id));

  if (matchedAllergens.length > 0) {
    const labels = matchedAllergens.map((id) => getAllergenLabel(id).toLowerCase());
    return {
      warn: true,
      isUnknown: false,
      matchedAllergens,
      badgeText: `Contains ${labels.join(", ")}`,
      message: `${name} contains ${labels.join(", ")}. Add anyway?`
    };
  }

  return {
    warn: false,
    isUnknown: false,
    matchedAllergens: [],
    badgeText: null,
    message: ""
  };
}

/* ── Packaged kind, explicit-add detection, preset fallback, and size picker ─ */

const PACKAGED_KIND_PATTERNS = Object.freeze([
  ["chips", /\b(chips?|crisps?|wafers?|lay'?s|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|doritos|pringles|cheetos|nachos?|rings|puffs?|cruncho)\b/i],
  ["namkeen", /\b(namkeen|bhujia|mixture|sev|chivda|haldiram'?s?|bikaji|bikano|moong\s*dal|makhana)\b/i],
  ["biscuits", /\b(biscuits?|cookies?|biskut|biskit|cracker|crackers|parle[\s-]*g|parle|marie(?:\s+gold)?|good\s*day|oreo|bourbon|hide\s*(?:&|and)\s*seek|britannia|sunfeast|dark\s*fantasy|monaco|krackjack|50[\s-]*50|jim\s*jam|tiger|unibic)\b/i],
  ["noodles", /\b(instant\s*noodles?|cup\s*noodles?|noodles?|maggi|yippee|top\s*ramen|wai\s*wai|ramen|nissin|ching'?s)\b/i],
  ["cold_drink", /\b(cold\s*drink|soft\s*drink|soda|cola|coca[\s-]*cola|coke|pepsi|thum(?:s|bs)\s*up|sprite|fanta|mirinda|limca|maaza|frooti|mountain\s*dew|7\s*up|sting|red\s*bull|monster|appy\s*fizz|paper\s*boat|energy\s*drink)\b/i],
  ["protein_bar", /\b(protein\s*bar|energy\s*bar|yoga\s*bar|yogabar|ritebite|max\s*protein|whole\s*truth)\b/i],
  ["chocolate", /\b(chocolate|chocolate\s*bar|choclate|dairy\s*milk|cadbury|kit[\s-]*kat|5\s*star|five\s*star|munch|perk|snickers|bournville|milkybar)\b/i]
]);

/**
 * Classify a food/product item or text into a packaged food kind, or "" if unknown.
 * @param {object | string} itemOrText
 * @returns {"chips" | "namkeen" | "biscuits" | "noodles" | "cold_drink" | "protein_bar" | "chocolate" | ""}
 */
export function getPackagedFoodKind(itemOrText) {
  const kind = classifyPackagedKind(itemOrText);
  if (kind === "juice" || kind === "energy_drink" || kind === "milk") return "cold_drink";
  if (kind === "wafers" || kind === "popcorn" || kind === "rusk") return "chips";
  if (kind) return kind;
  const hay = typeof itemOrText === "string"
    ? itemOrText
    : [
        itemOrText?.category,
        itemOrText?.item,
        itemOrText?.dish,
        itemOrText?.name,
        itemOrText?.displayName,
        itemOrText?.brand
      ]
        .filter(Boolean)
        .join(" ");
  if (!hay.trim()) return "";
  for (const [k, re] of PACKAGED_KIND_PATTERNS) {
    if (re.test(hay)) return k;
  }
  return "";
}

/**
 * True when two items/texts belong to the same packaged kind (chips & namkeen are treated
 * together when checking whether an unbranded snack line should be replaced).
 */
export function areSamePackagedKind(a, b) {
  const ka = getPackagedFoodKind(a);
  const kb = getPackagedFoodKind(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if ((ka === "chips" && kb === "namkeen") || (ka === "namkeen" && kb === "chips")) {
    return true;
  }
  return false;
}

const EXPLICIT_ADD_NEW_LINE_RE =
  /^(?:(?:please|pls|plz|hey)\s+)?(?:also|and|add|plus|another|extra|aur|ek\s+aur|or\s+ek|saath\s+mein|saath\s+me)\b|\b(?:bhi|too|as\s+well)\s*[.!?]*$/i;

/**
 * True when the person explicitly asked to ADD another line rather than answer an open
 * "Which ones?" question (e.g. "also lays", "and a kurkure", "add lays", "aur ek lays").
 * @param {string} text
 * @returns {boolean}
 */
export function isExplicitAddNewLineUtterance(text) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  return EXPLICIT_ADD_NEW_LINE_RE.test(clean);
}

/**
 * Match a typed brand/variant query (e.g. "Lay's magic masala", "kurkure", "dairy milk")
 * against built-in presets for offline/fallback nutrition lookup.
 * @param {string} query
 * @returns {object | null}
 */
export function findPresetProductForQuery(query) {
  const raw = String(query || "").trim();
  if (!raw) return null;
  const normKey = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/['’`]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const qNorm = normKey(raw);
  if (!qNorm) return null;

  for (const preset of CATEGORY_PRESETS) {
    for (const brand of preset.brands || []) {
      const candidates = [brand.displayName, brand.brand, brand.name].filter(Boolean);
      for (const c of candidates) {
        const cNorm = normKey(c);
        if (!cNorm) continue;
        if (qNorm === cNorm || qNorm.startsWith(`${cNorm} `) || new RegExp(`\\b${cNorm}\\b`).test(qNorm)) {
          const pretty =
            raw === raw.toLowerCase()
              ? raw
                  .split(/\s+/)
                  .map((w) =>
                    normKey(w) === normKey(brand.brand) && brand.brand
                      ? brand.brand
                      : w.charAt(0).toUpperCase() + w.slice(1)
                  )
                  .join(" ")
              : raw;
          return {
            ...brand,
            per100g: { ...brand.per100g },
            packSizesG: Array.isArray(brand.packSizesG) ? [...brand.packSizesG] : [],
            displayName: qNorm === cNorm ? brand.displayName : pretty,
            name: qNorm === cNorm ? brand.name : pretty
          };
        }
      }
    }
  }
  return null;
}

const DEFAULT_SIZES_BY_KIND = Object.freeze({
  chips: [25, 50, 90],
  namkeen: [25, 50, 90],
  biscuits: [50, 100],
  chocolate: [13, 25, 40],
  noodles: [70, 280],
  cold_drink: [200, 250, 600, 750],
  protein_bar: [30, 50, 60]
});

const MESS_DEFAULT_UNIT_LABELS = Object.freeze({
  katori: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0katori`,
  cup: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0${q <= 1 ? "cup" : "cups"}`,
  glass: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0${q <= 1 ? "glass" : "glasses"}`,
  tablespoon: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0tbsp`,
  teaspoon: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0tsp`,
  handful: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0${q <= 1 ? "handful" : "handfuls"}`,
  bowl: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0${q <= 1 ? "bowl" : "bowls"}`,
  plate: (q) => `${q === 0.5 ? "½" : q === 1.5 ? "1½" : q}\u00A0${q <= 1 ? "plate" : "plates"}`
});

/**
 * True when an item should show the packaged "Size:" picker row rather than
 * the regular "Amount:" (½, 1, 1½, 2) row.
 * @param {object | null | undefined} item
 * @returns {boolean}
 */
export function isPackagedFoodForSizePicker(item) {
  if (!item || typeof item !== "object") return false;
  if (item.isPackaged === true || item.form === "packaged") return true;
  if (item.brandResolved === true || item.needsBrandChoice === true) return true;
  if (item.productId) return true;
  if (item.nutritionSource === "open-food-facts" || item.nutritionSource === "from-packet") return true;
  if (typeof item.brand === "string" && item.brand.trim().length > 0) return true;
  const u = normalizeNaturalUnit(item.unit);
  if (u === "packet" || u === "small_packet" || u === "full_packet" || u === "bottle" || u === "can" || u === "bar") {
    return true;
  }
  const name = String(item.item || item.dish || item.name || "").trim();
  if (isMessDishName(name)) return false;
  return Boolean(getPackagedFoodKind(item));
}

function formatSizeLabel(grams, { isLiquid, kind, baseSingle }) {
  const rounded = Math.round(grams * 10) / 10;
  const numText = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  const unitSuffix = isLiquid ? "ml" : "g";
  const sizeText = `${numText}\u00A0${unitSuffix}`;
  if (!isLiquid && (kind === "noodles" || baseSingle >= 50) && rounded >= 140 && rounded > baseSingle * 1.6) {
    const ratio = rounded / baseSingle;
    const mult = Math.round(ratio);
    if (mult >= 2 && mult <= 12 && Math.abs(ratio - mult) <= 0.08) {
      return `${mult}-pack, ${sizeText}`;
    }
  }
  return sizeText;
}

const NON_DRINK_PACKAGED_KINDS = new Set([
  "chocolate",
  "protein_bar",
  "biscuits",
  "chips",
  "namkeen",
  "noodles"
]);

const LIQUID_EXCLUDE_RE =
  /\b(cup\s*noodles?|ice\s*cream|kulfi|curd|dahi|yogurt|yoghurt|pudding|dairy\s*milk|milkybar|milk\s*cake|milk\s*barfi|milk\s*burfi|milk\s*bread|tea\s*biscuit|coffee\s*cake|milk\s*powder|milk\s*maid)\b/i;

const LIQUID_DRINK_RE =
  /\b(drink|cola|coke|pepsi|sprite|thums?\s*up|maaza|frooti|juice|milk|lassi|chaas|chhaas|buttermilk|tea|chai|coffee|shake|smoothie|lemonade|nimbu\s*pani|shikanji|sharbat|rooh\s*afza|jaljeera|aam\s*panna|coconut\s*water|soda|soup|water|bournvita|horlicks)\b/i;

/**
 * True when an item is a liquid/drink whose custom amount should be entered in ml ("Volume").
 * Excludes solid items whose names contain drink words (e.g. Dairy Milk, cup noodles, ice cream).
 * @param {object | null | undefined} item
 * @returns {boolean}
 */
export function isLiquidItem(item) {
  if (!item || typeof item !== "object") return false;
  const kind = getPackagedFoodKind(item);
  if (NON_DRINK_PACKAGED_KINDS.has(kind)) return false;
  const hay = `${item.category || ""} ${item.item || item.dish || item.name || ""}`;
  if (LIQUID_EXCLUDE_RE.test(hay)) return false;
  const rawUnit = normalizeNaturalUnit(item.unit);
  return (
    kind === "cold_drink" ||
    item.form === "drink" ||
    rawUnit === "bottle" ||
    rawUnit === "can" ||
    rawUnit === "ml" ||
    rawUnit === "glass" ||
    (rawUnit === "cup" && LIQUID_DRINK_RE.test(hay)) ||
    LIQUID_DRINK_RE.test(hay)
  );
}

/**
 * Return an item's real grams (or ml for drinks) as used for calories, or null if unknown.
 * @param {object | null | undefined} item
 * @returns {number | null}
 */
export function getItemRealGrams(item) {
  if (!item || typeof item !== "object") return null;
  if (typeof item.grams === "number" && Number.isFinite(item.grams) && item.grams > 0) {
    return item.grams;
  }
  const spec = findDishSpec(item.item || item.dish || item.name || "");
  if (spec && typeof spec.gramsPerUnit === "number" && spec.gramsPerUnit > 0) {
    const qty =
      typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
        ? item.quantity
        : typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0
          ? item.count
          : 1;
    return qty * spec.gramsPerUnit;
  }
  return null;
}

function formatCurrentWeightValue(val, isCustom) {
  if (!(typeof val === "number" && Number.isFinite(val) && val > 0)) return null;
  if (isCustom && !Number.isInteger(val)) {
    return Math.round(val * 10) / 10;
  }
  return Math.max(1, Math.round(val));
}

function normalizeOptionText(text) {
  return String(text || "").replace(/\u00A0/g, " ").trim();
}

/**
 * Single source of truth for displaying an item's portion on CheckLogScreen
 * and matching the highlighted quick amount button.
 * @param {object} item
 * @returns {string}
 */
export function formatDisplayedPortion(item) {
  if (!item || typeof item !== "object") return "";
  if ((item.lookupStatus === "loading" || item.lookupStatus === "failed") && (item.grams === null || item.grams === undefined)) {
    if (item.unit) {
      const formattedPending = formatPhotoPortion(item);
      if (formattedPending && !/^0(?:\s|\u00A0|$)/.test(formattedPending)) {
        return formattedPending;
      }
    }
    return String(item.quantity || item.count || 1);
  }
  const normalized = normalizePhotoItemForDisplay(item);
  const formatted = formatPhotoPortion(normalized);
  if (formatted && !/^0(?:\s|\u00A0|$)/.test(formatted)) {
    return formatted;
  }
  const type = resolvePhotoPortionType(normalized);
  const minStep = getPortionStepGrams(normalized);
  if (minStep > 0) {
    const safeItem = {
      ...normalized,
      grams: minStep,
      count: type === "countable" ? 1 : normalized.count
    };
    return formatPhotoPortion(safeItem);
  }
  return type === "countable" ? "1" : "½\u00A0katori";
}

/**
 * Single source of truth for { primary, size, text } portion display on CheckLogScreen
 * and quick-amount highlight matching.
 * @param {object} item
 * @returns {{ primary: string, size: string | null, text: string }}
 */
export function formatDisplayedPortionParts(item) {
  if (!item || typeof item !== "object") return { primary: "", size: null, text: "" };
  const text = formatDisplayedPortion(item);
  if ((item.lookupStatus === "loading" || item.lookupStatus === "failed") && (item.grams === null || item.grams === undefined)) {
    return { primary: text, size: null, text };
  }
  const normalized = normalizePhotoItemForDisplay(item);
  const parts = formatNaturalPortionParts(normalized, { nbsp: true });
  if (parts && parts.primary && parts.size) {
    return parts;
  }
  const rawUnit = String(normalized.unit || "").trim().toLowerCase();
  const portionType = String(normalized.portionType || "").trim().toLowerCase();
  if (
    rawUnit === "grams" ||
    rawUnit === "ml" ||
    portionType === "grams" ||
    portionType === "ml" ||
    /^\d+(?:\.\d+)?[\s\u00A0]*(?:g|ml)$/i.test(text.trim())
  ) {
    return { primary: text, size: null, text };
  }
  const realGrams = getItemRealGrams(normalized);
  if (realGrams !== null && realGrams > 0) {
    const rounded = Math.max(1, Math.round(realGrams));
    const suffix = isLiquidItem(normalized) ? "ml" : "g";
    const size = `${rounded}\u00A0${suffix}`;
    return { primary: text, size, text: `${text}, ${size}` };
  }
  return { primary: text, size: null, text };
}

/**
 * Build the single calm Size:/Amount: picker config for any CheckLogScreen row.
 * Weight/Volume box is always shown first with the item's current grams/ml, followed by quick amounts.
 * Highlighted quick amount ALWAYS strictly equals the displayed portion text (from the same function).
 * @param {object} item
 * @returns {object}
 */
export function getItemSizePickerConfig(item) {
  if (!item || typeof item !== "object") {
    return {
      mode: "other",
      label: "Amount:",
      autoPackLabel: "Amount:",
      unitSuffix: "g",
      weightLabel: "Weight",
      currentWeight: null,
      isLiquid: false,
      autoOpen: false,
      options: []
    };
  }
  const isPackaged = isPackagedFoodForSizePicker(item);
  const kind = getPackagedFoodKind(item);
  const rawUnit = normalizeNaturalUnit(item.unit);
  const isLiquid = isLiquidItem(item);
  const unitSuffix = isLiquid ? "ml" : "g";
  const weightLabel = isLiquid ? "Volume" : "Weight";
  const isCustom = item.customGrams === true;
  const displayed = formatDisplayedPortionParts(item);
  const shownPrimary = normalizeOptionText(displayed.primary);
  const shownSize = normalizeOptionText(displayed.size).replace(/\s+each$/i, "");

  if (isPackaged) {
    const maxSingle = isLiquid ? 750 : 600;
    const minSingle = isLiquid ? 50 : 5;
    const rawQty =
      typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
        ? item.quantity
        : typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0
          ? item.count
          : 1;
    const isPackUnit =
      rawUnit === "packet" ||
      rawUnit === "small_packet" ||
      rawUnit === "full_packet" ||
      rawUnit === "bottle" ||
      rawUnit === "can" ||
      rawUnit === "bar";
    const currentPackSize =
      typeof item.packGrams === "number" && Number.isFinite(item.packGrams) && item.packGrams > 0
        ? Math.round(item.packGrams * 10) / 10
        : isPackUnit && typeof item.grams === "number" && item.grams > 0
          ? Math.round((item.grams / Math.max(1, Math.round(rawQty))) * 10) / 10
          : null;
    const currentWeight = isPackUnit
      ? formatCurrentWeightValue(currentPackSize, isCustom)
      : formatCurrentWeightValue(getItemRealGrams(item), isCustom);

    const pickedSizes = [];
    const addProductSize = (rawG) => {
      const g = Math.round(Number(rawG) * 10) / 10;
      if (!Number.isFinite(g) || g < minSingle || g >= 1000 || g > maxSingle) return;
      if (pickedSizes.some((existing) => Math.abs(existing - g) / Math.max(existing, g) <= 0.03)) return;
      pickedSizes.push(g);
    };

    const maxNumericSlots = kind === "biscuits" ? 3 : 4;
    if (Array.isArray(item.packSizesG)) {
      for (const s of item.packSizesG) {
        if (pickedSizes.length >= maxNumericSlots) break;
        addProductSize(s);
      }
    }
    if (currentPackSize !== null && pickedSizes.length < maxNumericSlots) {
      addProductSize(currentPackSize);
    }

    const defaults = PACK_SIZE_OPTIONS_BY_KIND[kind] || DEFAULT_SIZES_BY_KIND[kind] || (isLiquid ? [200, 250, 600, 750] : [25, 50, 100]);
    for (const defG of defaults) {
      if (pickedSizes.length >= maxNumericSlots) break;
      if (pickedSizes.some((existing) => Math.abs(existing - defG) / Math.max(existing, defG) <= 0.1)) continue;
      pickedSizes.push(defG);
    }

    pickedSizes.sort((a, b) => a - b);

    const baseSingle =
      kind === "noodles"
        ? 70
        : currentPackSize !== null && pickedSizes.includes(currentPackSize)
          ? currentPackSize
          : pickedSizes[0] || 50;

    const options = [];
    if (kind === "biscuits") {
      const pieceGrams =
        typeof item.pieceGrams === "number" && Number.isFinite(item.pieceGrams) && item.pieceGrams > 0
          ? item.pieceGrams
          : rawUnit === "pieces" && typeof item.gramsPerPiece === "number" && item.gramsPerPiece > 0
            ? item.gramsPerPiece
            : rawUnit === "pieces" && typeof item.grams === "number" && item.grams > 0 && rawQty > 0
              ? Math.round((item.grams / rawQty) * 10) / 10
              : 7;
      options.push({
        key: "one_biscuit",
        kind: "one_biscuit",
        grams: pieceGrams,
        label: "1 biscuit",
        active: rawUnit === "pieces"
      });
    }

    for (const g of pickedSizes) {
      const label = formatSizeLabel(g, { isLiquid, kind, baseSingle });
      const optNorm = normalizeOptionText(label);
      const active =
        isPackUnit &&
        !(kind === "biscuits" && rawUnit === "pieces") &&
        Boolean(shownSize) &&
        (optNorm === shownSize || optNorm.endsWith(`, ${shownSize}`));
      options.push({
        key: `g:${g}`,
        kind: "pack_size",
        grams: g,
        label,
        active
      });
    }

    const autoPackChoices = getPackSizeChoices(item);
    return {
      mode: "packaged",
      label: "Size:",
      autoPackLabel: "Pack size:",
      unitSuffix,
      weightLabel,
      currentWeight,
      isLiquid,
      autoOpen: autoPackChoices.length > 1 && item.brandResolved === true,
      currentSize: currentPackSize,
      options
    };
  }

  // Other (non-packaged) foods: Weight/Volume box first, then quick amounts
  const name = String(item.item || item.dish || item.name || "").trim();
  const isFruitOrMomo = /\b(dragon\s*fruit|apple|banana|mango|orange|papaya|watermelon|guava|grapes?|kiwi|pomegranate|momos?|dumplings?)\b/i.test(name);
  const isSliceWord = /\b(pizza|cake|pastry|brownie)\b/i.test(name);
  const realGrams = getItemRealGrams(item);
  const currentWeight = formatCurrentWeightValue(realGrams, isCustom);

  const formatAmountOptLabel = (unitKey, q) => {
    const frac = q === 0.5 ? "½" : q === 1.5 ? "1½" : String(q);
    if (MESS_DEFAULT_UNIT_LABELS[unitKey]) {
      return MESS_DEFAULT_UNIT_LABELS[unitKey](q);
    }
    if (unitKey === "slice" && isSliceWord) {
      return `${frac}\u00A0${q <= 1 ? "slice" : "slices"}`;
    }
    if (unitKey === "pieces" && isFruitOrMomo) {
      return `${frac}\u00A0${q <= 1 ? "piece" : "pieces"}`;
    }
    return frac;
  };

  if (rawUnit === "grams" || rawUnit === "ml") {
    const origNorm = item.originalUnit ? normalizeNaturalUnit(item.originalUnit) : "";
    if (isCustom && origNorm && origNorm !== "grams" && origNorm !== "ml") {
      return {
        mode: "other",
        label: "Amount:",
        autoPackLabel: "Amount:",
        unitSuffix,
        weightLabel,
        currentWeight,
        isLiquid,
        autoOpen: false,
        currentSize: currentWeight,
        options: [0.5, 1, 1.5, 2].map((q) => {
          const label = formatAmountOptLabel(origNorm, q);
          return {
            key: `q:${q}`,
            kind: "amount",
            qty: q,
            unit: item.originalUnit,
            label,
            active: Boolean(shownPrimary) && normalizeOptionText(label) === shownPrimary
          };
        })
      };
    }

    const curG = realGrams && realGrams > 0 ? Math.round(realGrams) : 100;
    const baseOpts = isLiquid ? [100, 200, 250, 500] : [50, 100, 150, 200];
    return {
      mode: "other",
      label: "Amount:",
      autoPackLabel: "Amount:",
      unitSuffix,
      weightLabel,
      currentWeight,
      isLiquid,
      autoOpen: false,
      currentSize: curG,
      options: baseOpts.map((g) => {
        const label = `${g}\u00A0${unitSuffix}`;
        return {
          key: `g:${g}`,
          kind: "custom_grams",
          grams: g,
          label,
          active: Boolean(shownPrimary) && normalizeOptionText(label) === shownPrimary
        };
      })
    };
  }

  if (item.portionType === "custom" && !(realGrams > 0)) {
    const baseOpts = isLiquid ? [100, 200, 250, 500] : [50, 100, 150, 200];
    return {
      mode: "other",
      label: "Amount:",
      autoPackLabel: "Amount:",
      unitSuffix,
      weightLabel,
      currentWeight: null,
      isLiquid,
      autoOpen: false,
      currentSize: null,
      options: baseOpts.map((g) => {
        const label = `${g}\u00A0${unitSuffix}`;
        return {
          key: `g:${g}`,
          kind: "custom_grams",
          grams: g,
          label,
          active: Boolean(shownPrimary) && normalizeOptionText(label) === shownPrimary
        };
      })
    };
  }

  const currentQty =
    typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0
      ? item.quantity
      : typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0
        ? item.count
        : 1;

  return {
    mode: "other",
    label: "Amount:",
    autoPackLabel: "Amount:",
    unitSuffix,
    weightLabel,
    currentWeight,
    isLiquid,
    autoOpen: false,
    currentSize: currentQty,
    options: [0.5, 1, 1.5, 2].map((q) => {
      const label = formatAmountOptLabel(rawUnit, q);
      return {
        key: `q:${q}`,
        kind: "amount",
        qty: q,
        unit: item.unit || rawUnit,
        label,
        active: Boolean(shownPrimary) && normalizeOptionText(label) === shownPrimary
      };
    })
  };
}
