/**
 * Single source of truth for packaged food usual sizes, price-tag pack sizes,
 * picker options, and consistent grams <-> packGrams <-> macro calculation.
 * ZERO Node, DOM, or package imports.
 */

import { MAX_ITEM_GRAMS } from './limits.js';

export const PACK_CONTAINER_UNITS = Object.freeze(
  new Set(['packet', 'small_packet', 'full_packet', 'bottle', 'can', 'bar'])
);

export const USUAL_PACK_SIZES = Object.freeze({
  chips: 50,
  namkeen: 50,
  noodles: 70,
  biscuits: 50,
  chocolate: 25,
  protein_bar: 50,
  cold_drink: 250,
  juice: 250,
  energy_drink: 250,
  milk: 250,
  wafers: 50,
  popcorn: 50,
  rusk: 50,
});

export const USUAL_CAN_ML = 300;

export const PRICE_PACK_SIZES = Object.freeze({
  5: Object.freeze({
    chips: 14,
    namkeen: 18,
    biscuits: 35,
    chocolate: 10,
    default: 15,
  }),
  10: Object.freeze({
    chips: 25,
    namkeen: 35,
    biscuits: 50,
    chocolate: 13,
    default: 25,
  }),
  20: Object.freeze({
    chips: 50,
    namkeen: 70,
    biscuits: 100,
    chocolate: 25,
    cold_drink: 250,
    juice: 250,
    default: 50,
  }),
});

export const PACK_SIZE_OPTIONS_BY_KIND = Object.freeze({
  chips: Object.freeze([25, 50, 90]),
  namkeen: Object.freeze([25, 50, 90]),
  biscuits: Object.freeze([50, 100]),
  chocolate: Object.freeze([13, 25, 40]),
  noodles: Object.freeze([70, 280]),
  cold_drink: Object.freeze([200, 250, 600, 750]),
  juice: Object.freeze([200, 250, 600, 750]),
  energy_drink: Object.freeze([200, 250, 500]),
  milk: Object.freeze([200, 250, 500]),
  protein_bar: Object.freeze([30, 50, 60]),
});

const PACKAGED_KIND_RULES = Object.freeze([
  ['chips', /\b(banana\s*chips?|potato\s*chips?|potato\s*wafers?|chips?|crisps?|lay'?s|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|doritos|pringles|cheetos|nachos?|rings|puffs?|cruncho)\b/i],
  ['namkeen', /\b(namkeen|bhujia|bhujiya|mixture|sev|chivda|haldiram'?s?|bikaji|bikano|moong\s*dal\s*namkeen|makhana)\b/i],
  ['biscuits', /\b(biscuits?|cookies?|biskut|biskit|cracker|crackers|parle[\s-]*g|parle|marie(?:\s+gold)?|good\s*day|oreo|bourbon|hide\s*(?:&|and)\s*seek|britannia|sunfeast|dark\s*fantasy|monaco|krackjack|50[\s-]*50|jim\s*jam|tiger|unibic)\b/i],
  ['noodles', /\b(instant\s*noodles?|cup\s*noodles?|noodles?|maggi|yippee|top\s*ramen|wai\s*wai|ramen|nissin|ching'?s)\b/i],
  ['protein_bar', /\b(protein\s*bar|energy\s*bar|yoga\s*bar|yogabar|ritebite|max\s*protein|whole\s*truth)\b/i],
  ['chocolate', /\b(chocolate|chocolate\s*bar|choclate|dairy\s*milk|cadbury|kit[\s-]*kat|5\s*star|five\s*star|munch|perk|snickers|bournville|milkybar)\b/i],
  ['energy_drink', /\b(energy\s*drink|red\s*bull|sting|monster|gatorade)\b/i],
  ['juice', /\b(juice|maaza|frooti|tropicana|paper\s*boat|real\s+(?:fruit|mixed|orange|mango|apple|guava|litchi|grape|pineapple|activ)|b\s*natural|minute\s*maid|appy\s*fizz)\b/i],
  ['cold_drink', /\b(cold\s*drink|soft\s*drink|soda|cola|coca[\s-]*cola|coke|pepsi|thum(?:s|bs)\s*up|sprite|fanta|mirinda|limca|mountain\s*dew|7\s*up|campa)\b/i],
  ['milk', /\b(amul\s*kool|amul\s*taaza|amul\s*gold|packet\s*milk|tetra\s*pack\s*milk|milk\s*packet|flavoured\s*milk|flavored\s*milk)\b/i],
  ['popcorn', /\b(popcorn|act\s*ii|act\s*2|4700\s*bc)\b/i],
  ['rusk', /\b(rusks?|toastea)\b/i],
  ['wafers', /\b(wafers?|waffy|gone\s*mad|pickwick)\b/i],
]);

const PRICE_PACK_TAG_RE =
  /(?:(?:₹|rs\.?\s*)(5|10|20)\b(?:\s*(?:wala|wali|wale|ka|ki|ke|वाला|वाली|वाले))?|\b(5|10|20)\s*(?:rupay|rupaye|rupee|rupees|rs\.?|रुपये|रुपए|रूपये|रुपया)\s*(?:wala|wali|wale|ka|ki|ke|वाला|वाली|वाले)?|\b(5|10|20)\s*(?:wala|wali|wale|वाला|वाली|वाले)\b)/i;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function normalizeContainerUnit(rawUnit) {
  const u = String(rawUnit || '').trim().toLowerCase();
  if (u === 'pack' || u === 'packs' || u === 'packets' || u === 'pouch' || u === 'full_packet') {
    return 'packet';
  }
  if (u === 'small pack' || u === 'small packet' || u === 'mini pack') {
    return 'small_packet';
  }
  if (u === 'bottles') return 'bottle';
  if (u === 'cans') return 'can';
  if (u === 'bars') return 'bar';
  return u;
}

/**
 * Classify a food item or query string into its packaged kind.
 * @param {object | string} itemOrText
 * @returns {string}
 */
export function classifyPackagedKind(itemOrText) {
  const hay =
    typeof itemOrText === 'string'
      ? itemOrText
      : [
          itemOrText?.category,
          itemOrText?.item,
          itemOrText?.dish,
          itemOrText?.name,
          itemOrText?.displayName,
          itemOrText?.brand,
        ]
          .filter(Boolean)
          .join(' ');
  if (!hay.trim()) return '';
  for (const [kind, re] of PACKAGED_KIND_RULES) {
    if (re.test(hay)) return kind;
  }
  return '';
}

/**
 * Extract an Indian price-pack rupee value (5, 10, or 20) from user text.
 * Matches "10 rupay wala", "₹20 wala", "5 rs ka", "10 रुपये वाला", "10 wala", etc.
 * @param {unknown} text
 * @returns {number | null}
 */
export function parsePricePackRupees(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return null;
  const match = PRICE_PACK_TAG_RE.exec(raw);
  if (!match) return null;
  const num = Number(match[1] || match[2] || match[3]);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Return the fixed usual single-pack size in grams (or ml for drinks) for a packaged food.
 * @param {object | string} itemOrText
 * @param {{ unit?: string, priceRupees?: number | null }} [opts]
 * @returns {number | null}
 */
export function getUsualPackSize(itemOrText, { unit = '', priceRupees = null } = {}) {
  const kind = classifyPackagedKind(itemOrText);
  const normUnit = normalizeContainerUnit(
    unit || (itemOrText && typeof itemOrText === 'object' ? itemOrText.unit : '')
  );

  if (priceRupees !== null && priceRupees !== undefined && Number.isFinite(Number(priceRupees))) {
    const p = Number(priceRupees);
    const tier = p <= 5 ? 5 : p === 10 ? 10 : p === 20 ? 20 : null;
    if (tier !== null) {
      const table = PRICE_PACK_SIZES[tier];
      return table[kind] ?? table.default;
    }
  }

  if (normUnit === 'small_packet') {
    return PRICE_PACK_SIZES[10][kind] ?? PRICE_PACK_SIZES[10].default;
  }
  if (normUnit === 'can') {
    return USUAL_CAN_ML;
  }
  if (kind && Object.hasOwn(USUAL_PACK_SIZES, kind)) {
    return USUAL_PACK_SIZES[kind];
  }
  return null;
}

/**
 * Single authoritative writer for an item's grams, packGrams, count, quantity,
 * and all four macro values (kcal, protein, carbs, fat).
 * Guarantees that the displayed grams and the grams used for values are ALWAYS identical.
 *
 * @param {object} item
 * @param {{
 *   perUnitGrams?: number | null,
 *   totalGrams?: number | null,
 *   count?: number | null,
 *   unit?: string | null,
 *   per100g?: object | null | undefined,
 * }} [opts]
 * @returns {object}
 */
export function syncItemGramsAndValues(
  item,
  { perUnitGrams = null, totalGrams = null, count = null, unit = null, per100g = undefined } = {}
) {
  if (!item || typeof item !== 'object') return item;
  if (item.lookupStatus === 'loading' || item.lookupStatus === 'failed') return item;

  const rawUnit = normalizeContainerUnit(unit ?? item.unit ?? '');
  const isPackContainer = PACK_CONTAINER_UNITS.has(rawUnit);
  const effectivePer100g =
    per100g !== undefined
      ? per100g
      : item.per100g && typeof item.per100g === 'object'
        ? item.per100g
        : null;
  const isFromPacket = item.nutritionSource === 'from-packet';

  let nextUnit = rawUnit || item.unit;
  let finalGrams = item.grams;
  let packPatch = {};

  if (isPackContainer) {
    const rawQty = Number(count ?? item.quantity ?? item.count ?? 1);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.max(1, Math.round(rawQty)) : 1;

    const hasPerUnit = typeof perUnitGrams === 'number' && Number.isFinite(perUnitGrams) && perUnitGrams > 0;
    const hasTotal = typeof totalGrams === 'number' && Number.isFinite(totalGrams) && totalGrams > 0;
    const hasItemGrams = typeof item.grams === 'number' && Number.isFinite(item.grams) && item.grams > 0;
    const hasItemPack = typeof item.packGrams === 'number' && Number.isFinite(item.packGrams) && item.packGrams > 0;

    let rawPerUnit;
    if (hasPerUnit) {
      rawPerUnit = perUnitGrams;
    } else if (hasTotal) {
      rawPerUnit = totalGrams / qty;
    } else if (hasItemGrams) {
      rawPerUnit = item.grams / qty;
    } else if (hasItemPack) {
      rawPerUnit = item.packGrams;
    } else {
      rawPerUnit = getUsualPackSize(item, { unit: rawUnit }) ?? 50;
    }

    const unitSize = Math.max(1, Math.min(MAX_ITEM_GRAMS, round1(rawPerUnit)));
    const maxCount = Math.max(1, Math.floor(MAX_ITEM_GRAMS / unitSize));
    const finalQty = Math.max(1, Math.min(qty, maxCount));
    finalGrams = round1(unitSize * finalQty);

    if (nextUnit === 'full_packet') {
      nextUnit = 'packet';
    }
    if (nextUnit === 'small_packet' && unitSize >= 60) {
      nextUnit = 'packet';
    }

    packPatch = {
      unit: nextUnit,
      packGrams: unitSize,
      gramsPerPiece: unitSize,
      quantity: finalQty,
      count: finalQty,
      grams: finalGrams,
      baseGrams: finalGrams,
      low: finalGrams,
      high: finalGrams,
    };
  } else {
    if (typeof totalGrams === 'number' && Number.isFinite(totalGrams) && totalGrams > 0) {
      finalGrams = Math.min(MAX_ITEM_GRAMS, round1(totalGrams));
    } else if (typeof item.grams === 'number' && Number.isFinite(item.grams) && item.grams >= 0) {
      finalGrams = Math.min(MAX_ITEM_GRAMS, round1(item.grams));
    }
    if (typeof finalGrams === 'number' && Number.isFinite(finalGrams)) {
      packPatch = {
        grams: finalGrams,
        baseGrams: finalGrams,
      };
    }
  }

  let macroPatch = {};
  if (effectivePer100g && typeof effectivePer100g === 'object' && typeof finalGrams === 'number' && Number.isFinite(finalGrams) && finalGrams >= 0) {
    const factor = finalGrams / 100;
    const calc = (val, isInt) => {
      if (val === null || val === undefined || val === '' || !Number.isFinite(Number(val))) {
        return isFromPacket ? null : null;
      }
      const scaled = Number(val) * factor;
      return isInt ? Math.round(scaled) : round1(scaled);
    };
    macroPatch = {
      per100g: { ...effectivePer100g },
      kcal: calc(effectivePer100g.kcal, true),
      protein: calc(effectivePer100g.protein, false),
      carbs: calc(effectivePer100g.carbs, false),
      fat: calc(effectivePer100g.fat, false),
    };
  }

  return {
    ...item,
    ...packPatch,
    ...macroPatch,
  };
}
