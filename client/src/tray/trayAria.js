/**
 * Tiny pure aria-label formatter for TrayView so the initial bundle does not
 * need to pull in dishMapper.js or the full dish matching table.
 */

const COUNTABLE_UNIT_SET = new Set([
  "pieces",
  "piece",
  "slice",
  "slices",
  "packet",
  "packets",
  "small_packet",
  "bottle",
  "bottles",
  "can",
  "cans",
  "bar",
  "bars",
  "cup",
  "cups"
]);
const COUNTABLE_NAME_RE =
  /\b(chapati|roti|phulka|fulka|paratha|naan|kulcha|puri|poori|bhakri|bhatura|idli|samosa|vada|kachori|pakora|bread\s+pakora|cutlet|bonda|vada\s+pav|puff|momos?|dhokla|papad|fried\s+papad|boiled\s+eggs?|eggs?|gulab\s+jamun|rasgulla|laddu|barfi|jalebi|bananas?|apples?|oranges?|guavas?|mangoes?|pears?|biscuits?|cookies?|oreos?|bourbons?|parle[\s-]?g|marie|good\s*day|rusks?|chikki|protein\s+bars?|chocolate\s+bars?|dairy\s+milk|pizza\s+slices?|cake\s+slices?|burgers?|rolls?|cones?)\b/i;
const CAP_FIVE_NAME_RE =
  /\b(chapati|roti|phulka|fulka|paratha|naan|kulcha|puri|poori|bhakri|bhatura|idli|samosa|vada|kachori|pakora|bread\s+pakora|cutlet|bonda|vada\s+pav|puff|momos?|dhokla|papad|fried\s+papad|boiled\s+eggs?|eggs?)\b/i;

function getItemName(item) {
  if (!item) return "";
  if (typeof item === "string") return item.trim();
  return String(item.dish || item.item || item.name || "").trim();
}

/**
 * Generates an accessible aria-label describing the tray contents.
 * Example: "Tray with 3 chapati, paneer curry, dal and curd"
 * @param {Array<string | object>} [items]
 * @returns {string}
 */
export function formatTrayAriaLabel(items = []) {
  const safeItems = Array.isArray(items) ? items : [];
  const parts = [];

  for (const item of safeItems) {
    const name = getItemName(item);
    if (!name) continue;
    const lower = name.toLowerCase();
    const rawCount = item?.count ?? item?.quantity;
    const num = Number(rawCount);
    const unit = String(item?.unit || "").toLowerCase();
    const isCountable =
      COUNTABLE_NAME_RE.test(lower) || COUNTABLE_UNIT_SET.has(unit);

    if (isCountable && Number.isFinite(num) && num >= 1) {
      const capFive = CAP_FIVE_NAME_RE.test(lower);
      const capped = capFive ? Math.min(5, Math.round(num)) : Math.round(num);
      parts.push(`${capped} ${lower}`);
    } else {
      parts.push(lower);
    }
  }

  if (parts.length === 0) return "Empty steel tray";
  if (parts.length === 1) return `Tray with ${parts[0]}`;
  if (parts.length === 2) return `Tray with ${parts[0]} and ${parts[1]}`;
  return `Tray with ${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
