/**
 * Two-stage photo analysis pipeline: FIND -> PORTION -> CALCULATE.
 */

import { calculateMealNutrition, dedupeFindItems } from './calculate.js';
import {
  isKatoriDishName,
  normalizePhotoUnit,
  parseModelJson,
  validateFindOutput,
  validatePortionOutput,
} from './validate.js';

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
    hints,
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
  const portionItems = validatePortionOutput(portionParsed);

  const calculated = calculateMealNutrition(portionItems, rawFindItems, { dishCatalog });
  const normalizedItems = calculated.items.map((entry) => {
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

  return {
    ...calculated,
    items: normalizedItems,
  };
}
