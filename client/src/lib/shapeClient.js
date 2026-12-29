import {
  correctWetDishShapeRecipe,
  findHandmadeShapeRecipe,
  getFallbackShapeRecipe,
  normalizeShapeQuery,
  validateShapeRecipe,
} from '../../../data/foodShapeRecipes.js';
import { hasOwnTrayModel } from '../tray/dishMapper.js';

const MAX_FOOD_NAME_LENGTH = 120;
const MAX_FOOD_CATEGORY_LENGTH = 80;
const MAX_CLIENT_CACHE_ENTRIES = 500;

const recipeCache = new Map();
const inFlightRequests = new Map();

function cloneRecipe(recipe) {
  return {
    baseShape: recipe.baseShape,
    sizeCm: {
      width: recipe.sizeCm.width,
      height: recipe.sizeCm.height,
      depth: recipe.sizeCm.depth,
    },
    colors: [...recipe.colors],
    surface: recipe.surface,
    toppings: recipe.toppings.map((t) => ({
      kind: t.kind,
      color: t.color,
      amount: t.amount,
    })),
    placement: recipe.placement,
    source: recipe.source,
  };
}

function setCachedRecipe(key, recipe) {
  if (!key) return;
  if (recipeCache.has(key)) {
    recipeCache.delete(key);
  }
  while (recipeCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
    const oldestKey = recipeCache.keys().next().value;
    if (oldestKey === undefined) break;
    recipeCache.delete(oldestKey);
  }
  recipeCache.set(key, cloneRecipe(recipe));
}

function getCachedRecipe(key) {
  if (!key) return null;
  const cached = recipeCache.get(key);
  if (!cached) return null;
  recipeCache.delete(key);
  recipeCache.set(key, cached);
  return cloneRecipe(cached);
}

/**
 * Validates and corrects a stored or cached client ShapeRecipe (e.g. from localStorage).
 * @param {object} recipe
 * @param {string} [name]
 * @param {string} [category]
 */
export function sanitizeClientShapeRecipe(recipe, name = '', category = '') {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) {
    return getFallbackShapeRecipe(name, category);
  }
  const validated = validateShapeRecipe(recipe, name, category);
  return correctWetDishShapeRecipe(validated, name, category);
}

/**
 * Clears the client-side in-memory ShapeRecipe cache and in-flight map.
 */
export function clearFoodShapeCache() {
  recipeCache.clear();
  inFlightRequests.clear();
}

/**
 * Requests a validated 3D ShapeRecipe for a food item.
 * - Checks the 29 handmade recipes locally first (0 network calls).
 * - Deduplicates concurrent requests and caches resolved Gemini recipes in memory.
 * - Sends strictly { name, category } to POST /api/food-shape.
 * - Validates the server response and falls back to a neutral category shape on error.
 *
 * @param {{
 *   name: string,
 *   category?: string,
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 */
export async function requestFoodShapeRecipe({
  name,
  category = '',
  deviceId,
  signal,
  fetchImpl = globalThis.fetch,
}) {
  const cleanName = typeof name === 'string' ? name.trim().slice(0, MAX_FOOD_NAME_LENGTH) : '';
  const cleanCategory = typeof category === 'string' ? category.trim().slice(0, MAX_FOOD_CATEGORY_LENGTH) : '';

  if (!cleanName) {
    return getFallbackShapeRecipe('', cleanCategory);
  }

  // 1. Handmade recipe lookup locally (0 network calls).
  const handmade = findHandmadeShapeRecipe(cleanName);
  if (handmade) {
    return handmade;
  }

  // 1b. Never ask /api/food-shape for foods the tray already has its own 3D model for.
  if (hasOwnTrayModel(cleanName)) {
    return null;
  }

  // 2. Client in-memory cache lookup (0 network calls).
  const cacheKey = normalizeShapeQuery(cleanName) || cleanName.toLowerCase();
  const cached = getCachedRecipe(cacheKey);
  if (cached) {
    const corrected = correctWetDishShapeRecipe(cached, cleanName, cleanCategory);
    if (corrected !== cached) {
      setCachedRecipe(cacheKey, corrected);
    }
    return corrected;
  }

  if (typeof fetchImpl !== 'function') {
    return getFallbackShapeRecipe(cleanName, cleanCategory);
  }

  // 3. Deduplicate concurrent requests for the same normalized food name.
  if (inFlightRequests.has(cacheKey) && !signal) {
    const shared = await inFlightRequests.get(cacheKey);
    return cloneRecipe(shared);
  }

  const body = cleanCategory
    ? { name: cleanName, category: cleanCategory }
    : { name: cleanName };

  const headers = {
    'Content-Type': 'application/json',
  };
  if (deviceId) {
    headers['X-Device-Id'] = deviceId;
  }

  const promise = (async () => {
    let response;
    try {
      response = await fetchImpl('/api/food-shape', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      return getFallbackShapeRecipe(cleanName, cleanCategory);
    }

    if (!response || !response.ok) {
      return getFallbackShapeRecipe(cleanName, cleanCategory);
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      return getFallbackShapeRecipe(cleanName, cleanCategory);
    }

    if (!data?.recipe || typeof data.recipe !== 'object') {
      return getFallbackShapeRecipe(cleanName, cleanCategory);
    }

    const validated = validateShapeRecipe(data.recipe, cleanName, cleanCategory);
    if (validated.source === 'gemini' || validated.source === 'table') {
      setCachedRecipe(cacheKey, validated);
    }
    return validated;
  })();

  if (!signal) {
    inFlightRequests.set(cacheKey, promise);
    try {
      const result = await promise;
      return cloneRecipe(result);
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  }

  return promise;
}
