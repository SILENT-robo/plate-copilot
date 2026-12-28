/**
 * Shared usual-unit weight table for Indian hostel / student foods.
 * Zero Node, DOM, or package imports.
 */

export const USUAL_UNIT_WEIGHTS = Object.freeze([
  { re: /\b(pani\s*puri|panipuri|gol\s*gapp[ae]|golgapp[ae]|puchka)\b/i, unit: 'pieces', low: 15, high: 25, typical: 20 },
  { re: /\b(samosa)\b/i, unit: 'pieces', low: 70, high: 130, typical: 100 },
  { re: /\b(momos?|dumplings?)\b/i, unit: 'pieces', low: 18, high: 35, typical: 25 },
  { re: /\b(pizza)\b/i, unit: 'slice', low: 75, high: 130, typical: 100 },
  { re: /\b(burger|zinger|whopper|mc\s*veggie|mc\s*aloo|cheeseburger)\b/i, unit: 'pieces', low: 140, high: 260, typical: 200 },
  { re: /\b(whey|protein\s*powder|mass\s*gainer)\b/i, unit: 'scoop', low: 25, high: 35, typical: 30 },
  { re: /\b(biscuits?|cookies?|oreo|parle[- ]?g|bourbon|good\s*day|marie|hide\s*&\s*seek)\b/i, unit: 'pieces', low: 5, high: 12, typical: 8 },
  { re: /\b(egg\s*roll|anda\s*roll|kathi\s*roll|kati\s*roll|chicken\s*roll|paneer\s*roll|veg\s*roll|frankie|shawarma)\b/i, unit: 'pieces', low: 130, high: 230, typical: 180 },
  { re: /\b(vada\s*pav|vada\s*pao)\b/i, unit: 'pieces', low: 100, high: 160, typical: 130 },
  { re: /\b(protein\s*bar|energy\s*bar)\b/i, unit: 'bar', low: 35, high: 70, typical: 50 },
  { re: /\b(kinder\s*joy|kinderjoy)\b/i, unit: 'pieces', low: 18, high: 25, typical: 20 },
  { re: /\b(chole\s*kulche|chhole\s*kulche)\b/i, unit: 'plate', low: 220, high: 380, typical: 300 },
  { re: /\b(bhel\s*puri|bhelpuri|jhalmuri|chaat)\b/i, unit: 'bowl', low: 100, high: 200, typical: 150 },
  // Common uncatalogued Indian / student counted foods
  { re: /\b(litti)\b/i, unit: 'pieces', low: 55, high: 100, typical: 75 },
  { re: /\b(thekua)\b/i, unit: 'pieces', low: 30, high: 65, typical: 45 },
  { re: /\b(modak)\b/i, unit: 'pieces', low: 30, high: 65, typical: 45 },
  { re: /\b(kaju\s*katli)\b/i, unit: 'pieces', low: 15, high: 30, typical: 20 },
  { re: /\b(rasmalai|ras\s*malai)\b/i, unit: 'pieces', low: 50, high: 85, typical: 65 },
  { re: /\b(barfi|burfi)\b/i, unit: 'pieces', low: 25, high: 50, typical: 35 },
  { re: /\b(peda|pedha)\b/i, unit: 'pieces', low: 18, high: 35, typical: 25 },
  { re: /\b(kalakand)\b/i, unit: 'pieces', low: 28, high: 55, typical: 40 },
  { re: /\b(mysore\s*pak)\b/i, unit: 'pieces', low: 28, high: 55, typical: 40 },
  { re: /\b(sandesh)\b/i, unit: 'pieces', low: 25, high: 50, typical: 35 },
  { re: /\b(muffin|cupcake)\b/i, unit: 'pieces', low: 45, high: 90, typical: 65 },
  { re: /\b(donut|doughnut)\b/i, unit: 'pieces', low: 45, high: 85, typical: 65 },
  { re: /\b(brownie)\b/i, unit: 'pieces', low: 40, high: 85, typical: 60 },
  { re: /\b(pastry)\b/i, unit: 'pieces', low: 55, high: 110, typical: 80 },
  { re: /\b(croissant)\b/i, unit: 'pieces', low: 45, high: 80, typical: 60 },
  { re: /\b(puff|veg\s*puff|egg\s*puff|chicken\s*puff|patties|pattice|patty)\b/i, unit: 'pieces', low: 60, high: 115, typical: 85 },
  { re: /\b(spring\s*roll)\b/i, unit: 'pieces', low: 40, high: 75, typical: 55 },
  { re: /\b(aloo\s*tikki|tikki)\b/i, unit: 'pieces', low: 45, high: 80, typical: 60 },
  { re: /\b(bun|pav|pao)\b/i, unit: 'pieces', low: 35, high: 60, typical: 45 },
  { re: /\b(appam)\b/i, unit: 'pieces', low: 50, high: 90, typical: 70 },
  { re: /\b(pesarattu)\b/i, unit: 'pieces', low: 75, high: 130, typical: 100 },
  { re: /\b(neer\s*dosa)\b/i, unit: 'pieces', low: 45, high: 80, typical: 60 },
  { re: /\b(rava\s*dosa)\b/i, unit: 'pieces', low: 85, high: 140, typical: 110 },
  { re: /\b(set\s*dosa)\b/i, unit: 'pieces', low: 50, high: 90, typical: 70 },
  { re: /\b(malabar\s*parotta|parotta)\b/i, unit: 'pieces', low: 60, high: 105, typical: 80 },
  { re: /\b(rumali\s*roti)\b/i, unit: 'pieces', low: 35, high: 65, typical: 50 },
  { re: /\b(makki\s*(?:ki\s*)?roti|bajra\s*roti|jowar\s*roti)\b/i, unit: 'pieces', low: 50, high: 85, typical: 65 },
  { re: /\b(puran\s*poli)\b/i, unit: 'pieces', low: 65, high: 120, typical: 90 },
  { re: /\b(seekh\s*kebab|kebab|kabab)\b/i, unit: 'pieces', low: 35, high: 70, typical: 50 },
  { re: /\b(nuggets?)\b/i, unit: 'pieces', low: 14, high: 28, typical: 20 },
  { re: /\b(chicken\s*wings?|wings?)\b/i, unit: 'pieces', low: 32, high: 60, typical: 45 },
  { re: /\b(drumstick|chicken\s*leg)\b/i, unit: 'pieces', low: 80, high: 140, typical: 110 },
  { re: /\b(hot\s*dog)\b/i, unit: 'pieces', low: 95, high: 165, typical: 130 },
  { re: /\b(taco)\b/i, unit: 'pieces', low: 65, high: 120, typical: 90 },
  { re: /\b(rusks?)\b/i, unit: 'pieces', low: 10, high: 22, typical: 15 },
  { re: /\b(dates?|khajoor)\b/i, unit: 'pieces', low: 7, high: 15, typical: 10 },
  // Whole fruit by kind
  { re: /\b(dragon\s*fruit|pitaya|pitahaya)\b/i, unit: 'pieces', low: 180, high: 320, typical: 250 },
  { re: /\b(banana|kela)\b/i, unit: 'pieces', low: 85, high: 135, typical: 110 },
  { re: /\b(apple|seb)\b/i, unit: 'pieces', low: 120, high: 185, typical: 150 },
  { re: /\b(mango|aam)\b/i, unit: 'pieces', low: 150, high: 260, typical: 200 },
  { re: /\b(orange|santra|mosambi|kinnow)\b/i, unit: 'pieces', low: 110, high: 180, typical: 140 },
  { re: /\b(guava|amrood)\b/i, unit: 'pieces', low: 100, high: 165, typical: 130 },
  { re: /\b(pear|nashpati)\b/i, unit: 'pieces', low: 125, high: 195, typical: 160 },
  { re: /\b(pomegranate|anar)\b/i, unit: 'pieces', low: 150, high: 260, typical: 200 },
  { re: /\b(kiwi)\b/i, unit: 'pieces', low: 60, high: 95, typical: 75 },
  { re: /\b(chikoo|chickoo|sapota)\b/i, unit: 'pieces', low: 50, high: 90, typical: 70 },
  { re: /\b(peach|aadu)\b/i, unit: 'pieces', low: 110, high: 180, typical: 150 },
  { re: /\b(plum)\b/i, unit: 'pieces', low: 45, high: 90, typical: 65 },
  { re: /\b(strawberr(?:y|ies))\b/i, unit: 'pieces', low: 10, high: 25, typical: 15 },
  { re: /\b(lychee|litchi)\b/i, unit: 'pieces', low: 15, high: 28, typical: 20 },
  { re: /\b(custard\s*apple|sitaphal)\b/i, unit: 'pieces', low: 110, high: 200, typical: 150 },
  { re: /\b(avocado)\b/i, unit: 'pieces', low: 110, high: 190, typical: 150 },
  { re: /\b(fig|anjeer)\b/i, unit: 'pieces', low: 35, high: 70, typical: 50 },
  { re: /\b(papaya|papita)\b/i, unit: 'pieces', low: 120, high: 200, typical: 150 },
  { re: /\b(watermelon|tarbuj|tarbooz)\b/i, unit: 'slice', low: 150, high: 260, typical: 200 },
  { re: /\b(pineapple|ananas)\b/i, unit: 'slice', low: 75, high: 130, typical: 100 },
  { re: /\b(grapes?|angoor)\b/i, unit: 'bowl', low: 75, high: 135, typical: 100 },
]);

const FRUIT_START_INDEX = USUAL_UNIT_WEIGHTS.findIndex((r) => /dragon/.test(r.re.source));
const NON_FRUIT_MOD_RE = /\b(chips|crisps|juice|shake|smoothie|drink|cooler|ice\s*cream|cake|jam|flavour|flavor|pastry)\b/i;
const NON_BISCUIT_MOD_RE = /\b(chips|crisps|cake|ice\s*cream|shake|milk|packet)\b/i;

/**
 * Look up a food's usual unit and serving weight in grams.
 * Returns `{ unit, low, high, typical }` or null when unknown.
 * @param {unknown} name
 * @param {string} [preferredUnit]
 */
export function findUsualWeight(name, preferredUnit = '') {
  const hay = String(name || '').toLowerCase().trim();
  if (!hay) return null;
  const pref = String(preferredUnit || '').toLowerCase().trim();

  let fallbackMatch = null;
  for (let i = 0; i < USUAL_UNIT_WEIGHTS.length; i += 1) {
    const rule = USUAL_UNIT_WEIGHTS[i];
    if (!rule.re.test(hay)) continue;
    if (rule.typical === 8 && NON_BISCUIT_MOD_RE.test(hay)) continue;
    if (i >= FRUIT_START_INDEX && NON_FRUIT_MOD_RE.test(hay)) continue;
    if (pref && rule.unit === pref) {
      return { unit: rule.unit, low: rule.low, high: rule.high, typical: rule.typical };
    }
    if (!fallbackMatch) {
      fallbackMatch = { unit: rule.unit, low: rule.low, high: rule.high, typical: rule.typical };
    }
  }
  return fallbackMatch;
}
