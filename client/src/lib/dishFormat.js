/**
 * Shared display formatting helpers for Round 2 storyboard UI:
 * - Sentence-cased English dish names (Hindi/Devanagari left untouched)
 * - Non-breaking space between numbers and units
 * - Clean singular allergen modifiers ("Peanut dishes", "Tree nut dishes")
 */

const DEVANAGARI_RE = /[\u0900-\u097F]/;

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
 * Sentence-case an English dish name ("Paneer Curry" -> "Paneer curry").
 * Leaves Devanagari/Hindi text completely untouched as written.
 * @param {unknown} name
 * @returns {string}
 */
export function formatDishName(name) {
  if (typeof name !== "string") return "";
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  if (DEVANAGARI_RE.test(trimmed)) return trimmed;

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
