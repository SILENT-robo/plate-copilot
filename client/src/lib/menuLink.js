/**
 * Pure client helpers for pasted mess menu links.
 * Zero DOM or Node dependencies.
 */

export const MENU_LINK_ERROR_OPEN = "Couldn't open that link. Check it and try again.";
export const MENU_LINK_ERROR_NO_MENU = "That page doesn't show a menu. Take a screenshot of it and choose that.";
export const MENU_LINK_ERROR_SIGN_IN = "That page needs a sign-in. Take a screenshot of it and choose that.";
export const MENU_LINK_ERROR_REFUSED = "That isn't a link I can open.";

const EXPLICIT_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const FULL_URL_RE = /\bhttps?:\/\/[^\s<>'"]+/i;
const WWW_URL_RE = /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>'"]*)?/i;
const BARE_DOMAIN_RE =
  /(?:^|[\s(])((?:[a-z0-9-]+\.)+(?:com|in|org|net|edu|ac\.in|co\.in|edu\.in|gov\.in|info|io|app|dev|site|xyz|me|co|page|link|online|web|club|tech|store|shop|cloud|live)(?:\/[^\s<>'"]*)?)/i;

const TRAILING_PUNCT_RE = /[.,!?;:)'"\]]+$/;
const MEAL_TYPES = ["breakfast", "lunch", "snacks", "dinner"];

/**
 * Prepends "https://" when a user types a bare domain without any scheme.
 * Leaves existing http://, https://, or other explicit schemes (like ftp: / javascript:) intact
 * so invalid schemes are cleanly refused.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeMenuLinkInput(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^https?:\/\//i, (m) => m.toLowerCase());
  }
  if (EXPLICIT_SCHEME_RE.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

/**
 * Returns the clean display host (e.g. "tikmit.com") from a URL string.
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function getDisplayHostFromUrl(rawUrl) {
  const normalized = normalizeMenuLinkInput(rawUrl);
  if (!normalized) return "";
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/\.+$/, "");
  } catch {
    return "";
  }
}

/**
 * Detects whether bar text is or contains a web link.
 * @param {unknown} text
 * @returns {{ url: string, host: string } | null}
 */
export function detectMenuLinkInText(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  let candidate = "";
  const fullMatch = FULL_URL_RE.exec(trimmed);
  if (fullMatch) {
    candidate = fullMatch[0];
  } else {
    const wwwMatch = WWW_URL_RE.exec(trimmed);
    if (wwwMatch) {
      candidate = wwwMatch[0];
    } else {
      const bareMatch = BARE_DOMAIN_RE.exec(trimmed);
      if (bareMatch) {
        candidate = bareMatch[1];
      }
    }
  }

  if (!candidate) return null;
  candidate = candidate.replace(TRAILING_PUNCT_RE, "");
  if (!candidate) return null;

  const url = normalizeMenuLinkInput(candidate);
  const host = getDisplayHostFromUrl(url);
  if (!host || !host.includes(".")) return null;
  return { url, host };
}

function normalizeDishKey(dish) {
  const raw = typeof dish === "string" ? dish : dish?.dish || "";
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function collectDayMealDishSet(menu, day, mealType) {
  const days = Array.isArray(menu?.days) ? menu.days : [];
  const dayEntry = days.find((d) => d?.day === day);
  const list = Array.isArray(dayEntry?.meals?.[mealType]) ? dayEntry.meals[mealType] : [];
  const set = new Set();
  for (const entry of list) {
    const key = normalizeDishKey(entry);
    if (key) set.add(key);
  }
  return set;
}

/**
 * Counts how many dishes changed between two menus across all days and meals.
 * @param {object | null} prevMenu
 * @param {object | null} nextMenu
 * @returns {number}
 */
export function countMenuDishChanges(prevMenu, nextMenu) {
  const dayKeys = new Set();
  for (const d of Array.isArray(prevMenu?.days) ? prevMenu.days : []) {
    if (d?.day) dayKeys.add(d.day);
  }
  for (const d of Array.isArray(nextMenu?.days) ? nextMenu.days : []) {
    if (d?.day) dayKeys.add(d.day);
  }

  let totalChanged = 0;
  for (const day of dayKeys) {
    for (const mealType of MEAL_TYPES) {
      const prevSet = collectDayMealDishSet(prevMenu, day, mealType);
      const nextSet = collectDayMealDishSet(nextMenu, day, mealType);

      let added = 0;
      for (const k of nextSet) {
        if (!prevSet.has(k)) added += 1;
      }
      let removed = 0;
      for (const k of prevSet) {
        if (!nextSet.has(k)) removed += 1;
      }
      totalChanged += Math.max(added, removed);
    }
  }
  return totalChanged;
}

/**
 * Formats the menu refresh count line (e.g. "12 dishes changed").
 * @param {number} count
 * @returns {string}
 */
export function formatMenuChangesLabel(count) {
  const safe = Number.isFinite(count) && count > 0 ? Math.round(count) : 0;
  if (safe === 0) return "No dishes changed";
  if (safe === 1) return "1 dish changed";
  return `${safe} dishes changed`;
}
