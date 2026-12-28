function normalizeName(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Search typical Indian mess dishes via GET /api/foods?q=...
 * @param {string} query
 * @param {{ limit?: number, signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Array<object>>}
 */
export async function searchFoods(query, options = {}) {
  const trimmed = String(query || "").trim().slice(0, 80);
  if (!trimmed) return [];

  const limit = Number.isInteger(options.limit) ? Math.min(50, Math.max(1, options.limit)) : 20;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  const response = await fetchImpl(
    `/api/foods?q=${encodeURIComponent(trimmed)}&limit=${limit}`,
    {
      method: "GET",
      signal: options.signal
    }
  );

  if (!response.ok) {
    throw new Error(`Food search failed (${response.status}).`);
  }

  const data = await response.json();
  return Array.isArray(data?.items) ? data.items : [];
}

/**
 * Sort food search results so dishes appearing on today's mess menu come first.
 * Preserves server relevance order within each group.
 * @param {Array<object>} items
 * @param {Array<string>} menuDishes
 * @returns {Array<object>}
 */
export function prioritizeMenuDishes(items, menuDishes = []) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const normalizedMenu = (Array.isArray(menuDishes) ? menuDishes : [])
    .map(normalizeName)
    .filter(Boolean);

  if (normalizedMenu.length === 0) {
    return items.map((item) => ({ ...item, isOnTodayMenu: false }));
  }

  const menuSet = new Set(normalizedMenu);
  const onMenu = [];
  const others = [];

  for (const item of items) {
    const cleanDish = normalizeName(item?.dish);
    const cleanAliases = Array.isArray(item?.otherNames)
      ? item.otherNames.map(normalizeName)
      : [];

    const exactMatch =
      menuSet.has(cleanDish) || cleanAliases.some((alias) => menuSet.has(alias));
    const partialMatch =
      !exactMatch &&
      normalizedMenu.some(
        (m) =>
          (cleanDish && (cleanDish.includes(m) || m.includes(cleanDish))) ||
          cleanAliases.some((a) => a && (a.includes(m) || m.includes(a)))
      );

    if (exactMatch || partialMatch) {
      onMenu.push({ ...item, isOnTodayMenu: true });
    } else {
      others.push({ ...item, isOnTodayMenu: false });
    }
  }

  return [...onMenu, ...others];
}
