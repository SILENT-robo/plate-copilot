/**
 * Two-stage photo analysis pipeline: FIND -> PORTION -> CALCULATE,
 * with a single high-amount sanity re-ask (> 2x max_per_meal or > 1,600 kcal).
 */

import { findDishSpec } from '../../data/dishesTable.js';
import { isCondimentDishName, matchDish } from '../../data/dishMatch.js';
import { calculateMealNutrition, dedupeFindItems } from './calculate.js';
import { resolvePhotoItemNames } from './photoNameMatch.js';
import {
  isKatoriDishName,
  normalizePhotoUnit,
  parseModelJson,
  validateFindOutput,
  validatePortionOutput,
} from './validate.js';

export const HIGH_MEAL_KCAL_THRESHOLD = 1600;
export const HIGH_ITEM_MAX_MULTIPLIER = 2;
export const ANALYZE_CACHE_TTL_MS = 2 * 60 * 1000;

const VALID_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * In-memory short-lived cache for finished /api/analyze replies, keyed by deviceId + requestId.
 * Never writes to disk and never logs photos or meal data.
 */
export function createAnalyzeResultCache({
  ttlMs = ANALYZE_CACHE_TTL_MS,
  maxEntries = 200,
  now = () => Date.now(),
} = {}) {
  const entries = new Map();
  const inFlight = new Map();

  function pruneExpired(ts) {
    for (const [k, entry] of entries) {
      if (ts >= entry.expiresAt) {
        entries.delete(k);
      }
    }
  }

  return {
    buildKey(deviceId, requestId) {
      if (typeof deviceId !== 'string' || typeof requestId !== 'string') {
        return null;
      }
      const cleanDevice = deviceId.trim();
      const cleanReq = requestId.trim();
      if (!cleanDevice || cleanDevice.length > 128) return null;
      if (!VALID_REQUEST_ID_RE.test(cleanReq)) return null;
      return `${cleanDevice}\0${cleanReq}`;
    },
    get(key) {
      if (!key) return null;
      const entry = entries.get(key);
      if (!entry) return null;
      if (now() >= entry.expiresAt) {
        entries.delete(key);
        return null;
      }
      return entry.result;
    },
    set(key, result) {
      if (!key || result === undefined) return;
      const ts = now();
      pruneExpired(ts);
      while (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }
      entries.set(key, {
        result,
        expiresAt: ts + ttlMs,
      });
    },
    getInFlight(key) {
      if (!key) return null;
      return inFlight.get(key) ?? null;
    },
    setInFlight(key, promise) {
      if (!key || !promise) return;
      inFlight.set(key, promise);
    },
    clearInFlight(key) {
      if (!key) return;
      inFlight.delete(key);
    },
    hasActive(key) {
      if (!key) return false;
      if (inFlight.has(key)) return true;
      return this.get(key) !== null;
    },
  };
}

function lookupSpec(itemName, dishCatalog) {
  return dishCatalog?.findExact(itemName) ?? matchDish(itemName) ?? findDishSpec(itemName);
}

/**
 * Checks whether any item exceeds 2 * max_per_meal (countable: count > 2 * maxPerMeal;
 * unit-based: grams > 2 * maxPerMeal * gramsPerUnit) or total meal kcal > 1,600.
 * @param {{ items: Array<object>, totals: { kcal: number } }} calculated
 * @param {object} [dishCatalog]
 */
export function findHighAmountIssues(calculated, dishCatalog) {
  const highItemIndices = new Set();
  const reasons = [];

  for (let i = 0; i < calculated.items.length; i += 1) {
    const entry = calculated.items[i];
    const spec = lookupSpec(entry.item, dishCatalog);
    if (!spec || !Number.isFinite(spec.maxPerMeal) || spec.maxPerMeal <= 0) {
      continue;
    }

    const limitUnits = HIGH_ITEM_MAX_MULTIPLIER * spec.maxPerMeal;
    const isCountable = spec.unit === 'pieces' || spec.unit === 'slice';

    if (isCountable) {
      if (Number.isFinite(entry.count) && entry.count > limitUnits) {
        highItemIndices.add(i);
        reasons.push(
          `${entry.item} was estimated at ${entry.count} ${spec.unit} (above twice the usual max of ${spec.maxPerMeal} per meal)`
        );
      }
    } else if (Number.isFinite(spec.gramsPerUnit) && spec.gramsPerUnit > 0) {
      const limitGrams = limitUnits * spec.gramsPerUnit;
      if (Number.isFinite(entry.grams) && entry.grams > limitGrams) {
        highItemIndices.add(i);
        reasons.push(
          `${entry.item} was estimated at ${entry.grams} g (above twice the usual max of ${Math.round(spec.maxPerMeal * spec.gramsPerUnit)} g per meal)`
        );
      }
    }
  }

  const mealTooHigh = (calculated.totals?.kcal ?? 0) > HIGH_MEAL_KCAL_THRESHOLD;
  if (mealTooHigh) {
    reasons.push(
      `the meal total was estimated at ${calculated.totals.kcal} kcal (above 1,600 kcal for a single meal)`
    );
  }

  return {
    hasIssues: highItemIndices.size > 0 || mealTooHigh,
    highItemIndices,
    mealTooHigh,
    recheckNotice: reasons.length > 0 ? `Previous estimate seemed unusually high: ${reasons.join('; ')}.` : '',
  };
}

function normalizePhotoOutputItems(items, dishCatalog) {
  return items.map((entry) => {
    if (isCondimentDishName(entry.item)) {
      return {
        ...entry,
        count: 1,
        unit: 'tablespoon',
        portionType: 'tbsp',
      };
    }
    const spec = lookupSpec(entry.item, dishCatalog);
    if (spec?.unit === 'handful' || /\bfryums?\b/i.test(entry.item)) {
      return {
        ...entry,
        count: 1,
        unit: 'handful',
        portionType: 'handful',
      };
    }
    if (!isKatoriDishName(entry.item)) {
      return entry;
    }
    return {
      ...entry,
      count: 1,
      unit: normalizePhotoUnit(entry.item, entry.unit),
      portionType: 'katori',
    };
  });
}

/**
 * Runs the full meal analysis pipeline on an in-memory image buffer.
 * @param {object} params
 * @param {Buffer} params.imageBuffer
 * @param {'image/jpeg' | 'image/png' | 'image/webp'} params.mimeType
 * @param {string[]} [params.hints]
 * @param {{ findFood: Function, estimatePortions: Function }} params.analyzer
 * @param {object} [params.dishCatalog]
 * @param {AbortSignal} [params.signal]
 * @param {(event: object) => void} [params.onStage]
 */
export async function analyzeTrayPhoto({
  imageBuffer,
  mimeType,
  hints = [],
  analyzer,
  dishCatalog,
  signal,
  onStage,
}) {
  const imageBase64 = imageBuffer.toString('base64');

  onStage?.({
    type: 'stage',
    stage: 'finding',
    message: 'Finding the food',
  });

  const findRawText = await analyzer.findFood({
    imageBase64,
    mimeType,
    signal,
  });
  const findParsed = parseModelJson(findRawText);
  const rawFindItems = validateFindOutput(findParsed);
  const findItems = dedupeFindItems(rawFindItems, dishCatalog);

  if (findItems.length === 0) {
    return {
      items: [],
      totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    };
  }

  onStage?.({
    type: 'stage',
    stage: 'estimating',
    message: 'Estimating amounts',
    foundItems: findItems,
  });

  const portionRawText = await analyzer.estimatePortions({
    imageBase64,
    mimeType,
    findItems,
    hints,
    signal,
  });
  const portionParsed = parseModelJson(portionRawText);
  const rawPortionItems = validatePortionOutput(portionParsed);
  const resolved = resolvePhotoItemNames({
    findItems: rawFindItems,
    portionItems: rawPortionItems,
    hints,
  });

  let calculated = calculateMealNutrition(resolved.portionItems, resolved.findItems, { dishCatalog });

  // Single sanity re-ask if any item > 2x max_per_meal or meal > 1,600 kcal.
  // Never silently cut or clamp an amount: if still high after the single retry,
  // keep the exact amount and mark the high item(s) confidence: 'low' ("not sure").
  const initialIssues = findHighAmountIssues(calculated, dishCatalog);
  if (initialIssues.hasIssues) {
    const retryRawText = await analyzer.estimatePortions({
      imageBase64,
      mimeType,
      findItems,
      hints,
      recheckNotice: initialIssues.recheckNotice,
      signal,
    });
    const retryParsed = parseModelJson(retryRawText);
    const retryRawPortionItems = validatePortionOutput(retryParsed);
    const retryResolved = resolvePhotoItemNames({
      findItems: rawFindItems,
      portionItems: retryRawPortionItems,
      hints,
    });
    calculated = calculateMealNutrition(retryResolved.portionItems, retryResolved.findItems, { dishCatalog });

    const remainingIssues = findHighAmountIssues(calculated, dishCatalog);
    if (remainingIssues.hasIssues) {
      const flaggedIndices = new Set(remainingIssues.highItemIndices);
      if (remainingIssues.mealTooHigh && flaggedIndices.size === 0 && calculated.items.length > 0) {
        // Flag items above 1x max_per_meal, or the highest-kcal contributor if none exceeded 1x
        let maxKcalIdx = 0;
        for (let i = 0; i < calculated.items.length; i += 1) {
          const entry = calculated.items[i];
          if ((entry.kcal ?? 0) > (calculated.items[maxKcalIdx].kcal ?? 0)) {
            maxKcalIdx = i;
          }
          const spec = lookupSpec(entry.item, dishCatalog);
          if (spec && spec.maxPerMeal > 0) {
            const isCountable = spec.unit === 'pieces' || spec.unit === 'slice';
            if (isCountable && entry.count > spec.maxPerMeal) {
              flaggedIndices.add(i);
            } else if (!isCountable && spec.gramsPerUnit > 0 && entry.grams > spec.maxPerMeal * spec.gramsPerUnit) {
              flaggedIndices.add(i);
            }
          }
        }
        if (flaggedIndices.size === 0) {
          flaggedIndices.add(maxKcalIdx);
        }
      }

      calculated = {
        ...calculated,
        items: calculated.items.map((entry, idx) =>
          flaggedIndices.has(idx) ? { ...entry, confidence: 'low' } : entry
        ),
      };
    }
  }

  return {
    ...calculated,
    items: normalizePhotoOutputItems(calculated.items, dishCatalog),
  };
}
