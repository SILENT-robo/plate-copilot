/**
 * Pure label-box validation and formatting helpers for meal photo overlays.
 * Kept free of JSX/CSS so Node tests can import directly.
 */

export const LABEL_MIN_PCT = 5;
export const LABEL_MAX_PCT = 95;

/**
 * Returns true if an item carries a finite labelPos coordinate within [5, 95] percent.
 * @param {unknown} item
 * @returns {boolean}
 */
export function hasValidLabelBox(item) {
  if (!item || typeof item !== "object") return false;
  const pos = item.labelPos;
  if (!pos || typeof pos !== "object") return false;
  const { x, y } = pos;
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= LABEL_MIN_PCT &&
    x <= LABEL_MAX_PCT &&
    y >= LABEL_MIN_PCT &&
    y <= LABEL_MAX_PCT
  );
}

/**
 * Keeps only items with valid labelPos boxes inside [5, 95] percent.
 * Drops missing, NaN, Infinity, non-numeric, or out-of-range coordinates.
 * @param {Array<object>} items
 * @returns {Array<object>}
 */
export function filterValidLabelBoxes(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(hasValidLabelBox);
}

/**
 * Format a label string shown on the photo overlay.
 * Matches Result.html:
 * - "3 chapati" when countable and count > 1
 * - "Paneer curry" otherwise
 * - "Mixed veg?" when confidence is low
 * @param {object} item
 * @param {{ showCount?: boolean, isCountable?: boolean }} [options]
 * @returns {string}
 */
export function formatPhotoLabelText(item, { showCount = true, isCountable = false } = {}) {
  const rawName = String(item?.item || item?.name || "Item").trim();
  const baseName = rawName || "Item";
  const isUncertain = item?.confidence === "low";
  const count = Number(item?.count);

  let label = baseName;
  if (showCount && isCountable && Number.isFinite(count) && count > 1) {
    const roundedCount = Math.round(count);
    label = `${roundedCount} ${baseName.charAt(0).toLowerCase()}${baseName.slice(1)}`;
  }

  if (isUncertain && !label.endsWith("?")) {
    label = `${label}?`;
  }

  return label;
}

/**
 * Capitalize a mealType for headings (e.g. "dinner" -> "Dinner").
 * @param {string} mealType
 * @returns {string}
 */
export function formatMealTypeLabel(mealType) {
  const raw = String(mealType || "meal").trim().toLowerCase();
  if (!raw) return "Meal";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}
