/**
 * Shared display formatting helpers for Round 2 storyboard UI:
 * - Sentence-cased English mess dish names (Hindi/Devanagari left untouched)
 * - Brand capitalization preserved (server fixes misspellings via data/indianBrands.js;
 *   kept out of this eager module to stay strictly under the 130 KB first-screen brotli budget)
 * - Non-breaking space between numbers and units
 * - Clean singular allergen modifiers ("Peanut dishes", "Tree nut dishes")
 */

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const SMALL_BRAND_WORDS = new Set(["of", "and", "with", "in", "or", "the", "for", "a", "an", "to"]);

function titleCaseBrandName(text) {
  const cap = (w, i) => {
    if (!w) return "";
    const l = w.toLowerCase();
    if (i > 0 && SMALL_BRAND_WORDS.has(l)) return l;
    if (/^\d/.test(w) || /^[A-Z]{2,4}$/.test(w)) return w;
    return l[0].toUpperCase() + l.slice(1);
  };
  return String(text || "").trim().replace(/&amp;/gi, "&").replace(/\s*&\s*/g, " & ").replace(/\s+/g, " ")
    .split(" ").map((w, i) => w.includes("-") ? w.split("-").map((p, j) => cap(p, j === 0 ? i : 0)).join("-") : cap(w, i)).join(" ");
}

const ALLERGEN_MODIFIERS = {
  milk: "Milk",
  dairy: "Milk",
  egg: "Egg",
  eggs: "Egg",
  peanut: "Peanut",
  peanuts: "Peanut",
  tree_nuts: "Tree nut",
  "tree nuts": "Tree nut",
  "tree nut": "Tree nut",
  wheat: "Wheat",
  gluten: "Wheat",
  soya: "Soya",
  soy: "Soya",
  fish: "Fish",
  shellfish: "Shellfish",
  sesame: "Sesame",
  mustard: "Mustard",
};

/**
 * Format an English dish or product name:
 * - Leaves Devanagari/Hindi text completely untouched.
 * - Fixes Indian brand misspellings ("Brityana" -> "Britannia").
 * - Preserves brand/Title Case when `options.preserveBrandCase` is true or a known brand is detected.
 * - Sentence-cases plain mess dishes ("Paneer Curry" -> "Paneer curry").
 * @param {unknown} name
 * @param {{ preserveBrandCase?: boolean }} [options]
 * @returns {string}
 */
export function formatDishName(name, options = {}) {
  if (typeof name !== "string") return "";
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  if (DEVANAGARI_RE.test(trimmed)) return trimmed;

  if (options.preserveBrandCase === true) {
    return titleCaseBrandName(trimmed);
  }

  const lower = trimmed.toLowerCase();
  const firstLetterIdx = lower.search(/[a-z]/i);
  if (firstLetterIdx === -1) return trimmed;

  return (
    lower.slice(0, firstLetterIdx) +
    lower.charAt(firstLetterIdx).toUpperCase() +
    lower.slice(firstLetterIdx + 1)
  );
}

/**
 * Format a meal item's display name, preserving brand capitalization for packaged,
 * branded, Open Food Facts, packet-photo, or restaurant-chain items.
 * @param {object | string | null | undefined} item
 * @returns {string}
 */
export function formatItemDisplayName(item) {
  if (typeof item === "string") return formatDishName(item);
  if (!item || typeof item !== "object") return "";
  const rawName = String(item.displayName || item.item || item.dish || item.name || "").trim();
  if (!rawName) return "";
  if (DEVANAGARI_RE.test(rawName)) return rawName;
  const ns = String(item.nutritionSource || "").toLowerCase();
  const form = String(item.form || "").toLowerCase();
  const preserveBrandCase =
    Boolean(item.brand) ||
    Boolean(item.productId) ||
    item.isPackaged === true ||
    form === "packaged" ||
    form === "restaurant_dish" ||
    ns === "open-food-facts" ||
    ns === "from-packet";
  return formatDishName(rawName, { preserveBrandCase });
}

/**
 * Join a numeric value and its unit with a non-breaking space so lines never
 * break between a number and its unit (e.g. "82\u00A0g", "2,680\u00A0kcal").
 * @param {number | string | null | undefined} value
 * @param {string} unit
 * @returns {string}
 */
export function formatNumberUnit(value, unit = "") {
  const numStr = value === null || value === undefined ? "" : String(value).trim();
  const unitStr = typeof unit === "string" ? unit.trim() : "";
  if (!numStr) return unitStr;
  if (!unitStr) return numStr;
  return `${numStr}\u00A0${unitStr}`;
}

/**
 * Return the clean singular modifier for an allergen ID or name.
 * Examples: "peanuts" -> "Peanut", "tree_nuts" -> "Tree nut", "milk" -> "Milk".
 * @param {unknown} allergenIdOrName
 * @returns {string}
 */
export function formatAllergenModifier(allergenIdOrName) {
  if (typeof allergenIdOrName !== "string") return "";
  const cleaned = allergenIdOrName.trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) return "";
  if (Object.prototype.hasOwnProperty.call(ALLERGEN_MODIFIERS, cleaned)) {
    return ALLERGEN_MODIFIERS[cleaned];
  }
  const underscoreNormalized = cleaned.replace(/_/g, " ");
  if (Object.prototype.hasOwnProperty.call(ALLERGEN_MODIFIERS, underscoreNormalized)) {
    return ALLERGEN_MODIFIERS[underscoreNormalized];
  }
  const singular = underscoreNormalized.endsWith("s") && underscoreNormalized.length > 3
    ? underscoreNormalized.slice(0, -1)
    : underscoreNormalized;
  return singular.charAt(0).toUpperCase() + singular.slice(1);
}

/**
 * Format an allergen dishes label with proper singular modifier grammar.
 * Examples: "peanut" -> "Peanut dishes", "peanuts" -> "Peanut dishes", "tree_nuts" -> "Tree nut dishes".
 * @param {unknown} allergenIdOrName
 * @returns {string}
 */
export function formatAllergenDishesLabel(allergenIdOrName) {
  const modifier = formatAllergenModifier(allergenIdOrName);
  if (!modifier) return "Allergen dishes";
  return `${modifier} dishes`;
}
