/**
 * Privacy-minimal Open Food Facts client for remote fallback and barcode lookup.
 * - Generic User-Agent (PlateCopilot/1.0)
 * - 3000 ms timeout per request
 * - Global cap of 8 calls/minute
 * - 24-hour in-memory TTL cache (bounded)
 * - Sends ONLY food words or validated barcodes — never anything about the person.
 */

import {
  ALLERGEN_TAG_MAP,
  buildShortDisplayName,
  cleanBrandName,
  cleanDisplayName,
  inferUnitAndGrams,
  normalizeBarcode,
  validateBarcodeCheckDigit,
} from './productsDb.js';
import { CANONICAL_ALLERGENS } from './dishes.js';
import { isPlausiblePer100g } from './productEstimate.js';

export const OFF_USER_AGENT = 'PlateCopilot/1.0';
export const OFF_TIMEOUT_MS = 3000;
export const OFF_MAX_CALLS_PER_MIN = 8;
export const OFF_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const OFF_MAX_CACHE_ENTRIES = 500;
const MINUTE_MS = 60 * 1000;

const SEARCH_FIELDS = [
  'code',
  'product_name',
  'brands',
  'countries_tags',
  'categories_tags',
  'quantity',
  'serving_size',
  'nutriments',
  'allergens_tags',
  'unique_scans_n',
].join(',');

function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Parses a weight/volume string like "70 g", "1.5 L", "200ml" into grams/ml.
 * @param {unknown} raw
 * @returns {number | null}
 */
function parseGrams(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const re = /(\d+(?:[.,]\d+)?)\s*(kg|g|gm|gms|grams?|ml|l|litres?|liters?)\b/gi;
  let lastMatch = null;
  let match = re.exec(raw);
  while (match) {
    lastMatch = match;
    match = re.exec(raw);
  }
  if (!lastMatch) return null;
  const val = Number(lastMatch[1].replace(',', '.'));
  const unit = lastMatch[2].toLowerCase();
  const mult = unit === 'kg' || unit.startsWith('l') ? 1000 : 1;
  const grams = round1(val * mult);
  return Number.isFinite(grams) && grams >= 0.5 && grams <= 5000 ? grams : null;
}

/**
 * Parses piece weight from serving size strings like "2 biscuits (25 g)".
 * @param {unknown} raw
 * @returns {number | null}
 */
function parsePieceGrams(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const match = raw.toLowerCase().match(/^\s*(\d+)\s*(biscuits?|cookies?|pieces?|pcs?|slices?|bars?|squares?|candies|wafers?)\b/);
  const totalG = parseGrams(raw);
  if (!match || !totalG) return null;
  const count = Number(match[1]);
  if (!Number.isFinite(count) || count <= 0) return null;
  return Math.round((totalG / count) * 100) / 100;
}

/**
 * Maps OFF `allergens_tags` into canonical Plate Copilot allergen IDs.
 * Empty array always means allergensKnown: false.
 * @param {unknown} tags
 * @returns {{ allergens: string[], allergensKnown: boolean }}
 */
export function mapOffAllergenTags(tags) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return { allergens: [], allergensKnown: false };
  }
  const seen = new Set();
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const mapped = ALLERGEN_TAG_MAP[tag.trim().toLowerCase()];
    if (mapped) {
      seen.add(mapped);
    }
  }
  const allergens = CANONICAL_ALLERGENS.filter((id) => seen.has(id));
  return {
    allergens,
    allergensKnown: allergens.length > 0,
  };
}

function extractPer100g(nutriments) {
  if (!nutriments || typeof nutriments !== 'object') {
    return null;
  }
  const rawKcal = nutriments['energy-kcal_100g'] ?? nutriments['energy-kcal'];
  const rawKj = nutriments['energy-kj_100g'] ?? nutriments.energy_100g;
  const kcal = Number.isFinite(Number(rawKcal))
    ? Number(rawKcal)
    : Number.isFinite(Number(rawKj))
      ? Number(rawKj) / 4.184
      : NaN;
  const protein = Number(nutriments.proteins_100g ?? nutriments.proteins);
  const carbs = Number(nutriments.carbohydrates_100g ?? nutriments.carbohydrates);
  const fat = Number(nutriments.fat_100g ?? nutriments.fat);

  if (
    !Number.isFinite(kcal) ||
    !Number.isFinite(protein) ||
    !Number.isFinite(carbs) ||
    !Number.isFinite(fat)
  ) {
    return null;
  }

  const per100g = {
    kcal: Math.round(kcal),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
  };

  if (!isPlausiblePer100g(per100g)) {
    return null;
  }
  return per100g;
}

function extractCategory(categoriesTags) {
  if (!Array.isArray(categoriesTags)) return '';
  for (let i = categoriesTags.length - 1; i >= 0; i -= 1) {
    const tag = categoriesTags[i];
    if (typeof tag === 'string' && tag.startsWith('en:')) {
      return tag.slice(3).replace(/-/g, ' ').slice(0, 40);
    }
  }
  return '';
}

function normalizeOffProduct(raw, nutritionSource = 'open-food-facts') {
  if (!raw || typeof raw !== 'object') return null;
  const per100g = extractPer100g(raw.nutriments);
  if (!per100g) return null;

  const brand = cleanBrandName(raw.brands);
  const name = cleanDisplayName(raw.product_name, brand);
  if (!name || name.length < 2) return null;

  const code = normalizeBarcode(raw.code);
  const displayName = buildShortDisplayName(name, brand);
  const countries = Array.isArray(raw.countries_tags) ? raw.countries_tags : [];
  const india = countries.some((t) => typeof t === 'string' && t.toLowerCase().includes('india'));
  const category = extractCategory(raw.categories_tags);
  const packG = parseGrams(raw.quantity);
  const pieceG = parsePieceGrams(raw.serving_size);
  const { allergens, allergensKnown } = mapOffAllergenTags(raw.allergens_tags);
  const { unit, gramsPerUnit, packGrams } = inferUnitAndGrams({
    name,
    brand,
    category,
    pack_g: packG,
    piece_g: pieceG,
  });

  return {
    id: code ? `off:${code}` : `off:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
    name,
    brand,
    displayName,
    india,
    per100g,
    unit,
    gramsPerUnit,
    packGrams,
    packSizesG: packGrams ? [packGrams] : [],
    allergens,
    allergensKnown,
    nutritionSource,
    category,
    barcode: code || null,
    shapeRecipe: null,
  };
}

/**
 * Sanitizes a user food query down to safe food words only (zero PII, zero control chars).
 * @param {unknown} rawQuery
 * @returns {string}
 */
export function sanitizeFoodWords(rawQuery) {
  if (typeof rawQuery !== 'string') return '';
  return rawQuery
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[<>"{}[\]\\|`~!@#$%^*_=+;?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/**
 * Creates a rate-limited, cached Open Food Facts client.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {() => number} [options.now]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxCallsPerMin]
 * @param {number} [options.cacheTtlMs]
 * @param {number} [options.maxCacheEntries]
 */
export function createOffClient({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = OFF_TIMEOUT_MS,
  maxCallsPerMin = OFF_MAX_CALLS_PER_MIN,
  cacheTtlMs = OFF_CACHE_TTL_MS,
  maxCacheEntries = OFF_MAX_CACHE_ENTRIES,
} = {}) {
  const cache = new Map();
  let callTimestamps = [];

  function getCached(key) {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (now() >= entry.expiresAt) {
      cache.delete(key);
      return undefined;
    }
    // Refresh LRU order.
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
  }

  function setCached(key, value) {
    if (cache.size >= maxCacheEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
    cache.set(key, { value, expiresAt: now() + cacheTtlMs });
  }

  function tryConsumeRateBudget() {
    const ts = now();
    callTimestamps = callTimestamps.filter((t) => ts - t < MINUTE_MS);
    if (callTimestamps.length >= maxCallsPerMin) {
      return false;
    }
    callTimestamps.push(ts);
    return true;
  }

  async function fetchJsonWithTimeout(url, callerSignal) {
    if (typeof fetchImpl !== 'function') {
      throw new Error('fetch is unavailable');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException('Open Food Facts timeout', 'TimeoutError'));
    }, timeoutMs);

    const onCallerAbort = () => {
      controller.abort(callerSignal.reason || new DOMException('Request cancelled', 'AbortError'));
    };
    if (callerSignal) {
      if (callerSignal.aborted) {
        clearTimeout(timer);
        throw callerSignal.reason || new DOMException('Request cancelled', 'AbortError');
      }
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          'User-Agent': OFF_USER_AGENT,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = new Error(`OFF HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  /**
   * Remote search fallback against https://search.openfoodfacts.org/search.
   * Sends ONLY sanitized food words.
   * @param {string} rawQuery
   * @param {{ limit?: number, signal?: AbortSignal }} [opts]
   */
  async function searchRemote(rawQuery, { limit = 8, signal } = {}) {
    const foodWords = sanitizeFoodWords(rawQuery);
    if (!foodWords || foodWords.length < 2) {
      return { items: [], rateLimited: false, failed: false, cached: false };
    }
    const safeLimit = Number.isInteger(limit) && limit >= 1 ? Math.min(20, limit) : 8;
    const cacheKey = `search:${foodWords.toLowerCase()}:${safeLimit}`;
    const hit = getCached(cacheKey);
    if (hit !== undefined) {
      return { items: hit, rateLimited: false, failed: false, cached: true };
    }

    if (!tryConsumeRateBudget()) {
      return { items: [], rateLimited: true, failed: false, cached: false };
    }

    const params = new URLSearchParams({
      q: foodWords,
      page_size: String(safeLimit * 2),
      fields: SEARCH_FIELDS,
    });
    const url = `https://search.openfoodfacts.org/search?${params.toString()}`;

    try {
      const data = await fetchJsonWithTimeout(url, signal);
      const rawHits = Array.isArray(data?.hits)
        ? data.hits
        : Array.isArray(data?.products)
          ? data.products
          : [];
      const items = [];
      for (const raw of rawHits) {
        const product = normalizeOffProduct(raw, 'open-food-facts');
        if (product) {
          items.push(product);
        }
        if (items.length >= safeLimit) break;
      }
      items.sort((a, b) => Number(b.india) - Number(a.india));
      setCached(cacheKey, items);
      return { items, rateLimited: false, failed: false, cached: false };
    } catch {
      return { items: [], rateLimited: false, failed: true, cached: false };
    }
  }

  /**
   * Exact barcode lookup against https://world.openfoodfacts.org/api/v2/product/<code>.json.
   * Refuses invalid GS1 check digits without making a network request.
   * @param {string} rawCode
   * @param {{ signal?: AbortSignal }} [opts]
   */
  async function lookupBarcode(rawCode, { signal } = {}) {
    const code = normalizeBarcode(rawCode);
    if (!validateBarcodeCheckDigit(code)) {
      return { found: false, product: null, rateLimited: false, failed: false, cached: false, invalidBarcode: true };
    }

    const cacheKey = `barcode:${code}`;
    const hit = getCached(cacheKey);
    if (hit !== undefined) {
      return { found: Boolean(hit), product: hit, rateLimited: false, failed: false, cached: true };
    }

    if (!tryConsumeRateBudget()) {
      return { found: false, product: null, rateLimited: true, failed: false, cached: false };
    }

    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${encodeURIComponent(SEARCH_FIELDS)}`;

    try {
      const data = await fetchJsonWithTimeout(url, signal);
      if (!data || data.status !== 1 || !data.product) {
        setCached(cacheKey, null);
        return { found: false, product: null, rateLimited: false, failed: false, cached: false };
      }
      const product = normalizeOffProduct({ ...data.product, code: data.code || code }, 'from-packet');
      if (!product) {
        setCached(cacheKey, null);
        return { found: false, product: null, rateLimited: false, failed: false, cached: false };
      }
      setCached(cacheKey, product);
      return { found: true, product, rateLimited: false, failed: false, cached: false };
    } catch (err) {
      if (err && err.status === 404) {
        setCached(cacheKey, null);
        return { found: false, product: null, rateLimited: false, failed: false, cached: false };
      }
      return { found: false, product: null, rateLimited: false, failed: true, cached: false };
    }
  }

  return {
    searchRemote,
    lookupBarcode,
  };
}
