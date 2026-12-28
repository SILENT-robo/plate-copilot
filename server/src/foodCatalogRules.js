/**
 * Domain rules for food matching, categorization, flavour rejection,
 * plain-product-first variant detection, 20-category Indian first choices,
 * and sensible serving-weight checks.
 *
 * ZERO Node/SQLite/network imports — pure deterministic logic.
 */

import { fixBrandMisspellingsAndCase, hasKnownBrand } from '../../data/indianBrands.js';

export const FOOD_FORMS = Object.freeze([
  'fresh_dish',
  'restaurant_dish',
  'fruit',
  'packaged',
  'drink',
]);

const FOOD_FORM_SET = new Set(FOOD_FORMS);

const FRUIT_NOUN_RE =
  /\b(dragon\s*fruit|pitaya|pitahaya|apple|seb|banana|kela|mango|aam|orange|santra|papaya|papita|watermelon|tarbuj|tarbooz|muskmelon|kharbuja|cantaloupe|melon|pineapple|ananas|guava|amrood|pear|nashpati|pomegranate|anar|grapes?|angoor|kiwi|strawberr(?:y|ies)|blueberr(?:y|ies)|chikoo|chickoo|sapota|mosambi|kinnow|lychee|litchi|sitaphal|custard\s+apple|peach|aadu|plum|aloo\s*bukhara|avocado|fig|anjeer|jamun|ber|amla|pomelo|persimmon|passion\s*fruit|coconut)\b/i;

const PACKAGED_OR_DRINK_OVERRIDE_RE =
  /\b(juice|drink|cold\s*drink|soft\s*drink|chips?|crisps?|wafers?|bar|bars|shake|milkshake|smoothie|jam|candy|candies|toffee|jelly|gummy|biscuits?|cookies?|cake|pastry|ice\s*cream|kulfi|squash|syrup|pickle|achar|flavour|flavor|flavoured|flavored|milk|lassi|yogurt|yoghurt|curd|dahi|soda|fizz|powder|mix|tea|chai|coffee|muesli|oats|cereal|yogabar|chocolate)\b/i;

const RESTAURANT_CHAIN_RE =
  /\b(domino'?s?|pizza\s*hut|kfc|zinger|mcdonald'?s?|mc\s*veggie|mc\s*aloo|burger\s*king|whopper|subway|starbucks|wow!?\s*momo|pizzahut)\b/i;

const RESTAURANT_DISH_RE =
  /\b(pizza|margherita|pepperoni|farmhouse|burger|cheeseburger|shawarma|zinger|whopper|subway|nuggets|popcorn\s+chicken|hot\s+wings|garlic\s+bread|french\s+fries|fries)\b/i;

const FRESH_STREET_DISH_RE =
  /\b(momos?|dumplings?|egg\s*roll|anda\s*roll|kathi\s*roll|kati\s*roll|chicken\s*roll|paneer\s*roll|veg\s*roll|frankie|bhel\s*puri|bhelpuri|jhalmuri|chole\s*kulche|chhole\s*kulche|pani\s*puri|panipuri|gol\s*gapp[ae]|golgapp[ae]|ph?uchka|samosa|kachori|vada\s*pav|vada\s*pao|pav\s*bhaji|pao\s*bhaji|chole\s*bhature|chhole\s*bhature|dosa|idli|uttapam|uthappam|vada|medu\s*vada|biryani|pulao|pulav|chowmein|hakka\s*noodles?|manchurian|fried\s*rice|roti|chapati|phulka|paratha|naan|kulcha|bhature|puri|poori|dal|daal|sabzi|sabji|rajma|chole|chhole|kadhi|sambar|rasam|paneer|poha|upma|khichdi|raita|gulab\s*jamun|rasgulla|jalebi|laddu|ladoo|halwa|kheer|dhokla|khaman|pakora|pakoda|bhajiya|cutlet|tikki|bonda|sandwich|omelette|omlette|bhurji|misal\s*pav|chaat|dahi\s*puri|sev\s*puri|aloo\s*tikki|aloo\s*puri|poori\s*bhaji|puri\s*bhaji|chicken\s+tikka|butter\s+chicken|tandoori\s+chicken|mutton\s+curry|fish\s+curry|fish\s+fry|chicken\s+curry|egg\s+curry)\b/i;

const PACKAGED_DRINK_BRAND_RE =
  /\b(thum(?:s|bs)\s*up|coca[\s-]*cola|coke|pepsi|sprite|fanta|mirinda|limca|maaza|frooti|mountain\s*dew|7\s*up|seven\s*up|sting|red\s*bull|monster|appy\s*fizz|gatorade|campa|amul\s*kool|amul\s*cool|amul\s*taaza|amul\s*gold|amul\s*masti|amul\s*lassi|mother\s*dairy\s*milk|nandini\s*milk|nestle\s*a\+|paper\s*boat|tropicana|real\s+(?:fruit|juice|mixed|mango|orange|apple|guava|litchi|grape|pineapple|activ|active|cranberry)|b\s*natural|minute\s*maid|cavin'?s?|mango\s*slice)\b/i;

const PACKAGED_DRINK_GENERIC_RE =
  /\b(cold\s*drink|soft\s*drink|energy\s*drink|soda|cola|packaged\s*juice|tetra\s*pack\s*(?:milk|juice)|packet\s*milk|milk\s*packet|flavoured\s*milk|flavored\s*milk|bottle\s+of\s+(?:juice|drink|milk|soda|cola))\b/i;

const FRESH_DRINK_RE =
  /\b(chai|tea|coffee|cold\s*coffee|iced\s*coffee|nimbu\s*pani|shikanji|lemonade|fresh\s*juice|lassi|chaas|chaach|buttermilk|mattha|banana\s*shake|mango\s*shake|milkshake|smoothie|sharbat)\b/i;

const PACKAGED_FOOD_CATEGORY_RULES = [
  { category: 'protein_bar', re: /\b(protein\s*bars?|energy\s*bars?|yoga\s*bar|yogabar|rite\s*bite|max\s*protein|whole\s*truth|mojo\s*bar|phab)\b/i },
  { category: 'whey', re: /\b(whey|protein\s*powder|mass\s*gainer|creatine|bcaa|casein|muscle\s*blaze|optimum\s*nutrition|myprotein|as[- ]it[- ]is|avvatar|nakpro)\b/i },
  { category: 'peanut_butter', re: /\b(peanut\s*butter|pintola|my\s*fitness|alpino|sundrop\s+peanut)\b/i },
  { category: 'noodles', re: /\b(maggi|maggie|yippee|yipee|top\s*ramen|wai\s*wai|nissin|cup\s*noodles?|cuppa|instant\s*noodles?|ramen|ching'?s?\s+(?:secret|noodles?))\b/i },
  { category: 'biscuits', re: /\b(biscuits?|cookies?|biskut|biskit|parle[- ]?g|parleg|marie\s*gold|marie|good\s*day|bourbon|oreo|hide\s*(?:&|and|n)\s*seek|jim\s*jam|dark\s*fantasy|monaco|krackjack|50[- ]?50|milk\s*bikis|little\s*hearts|unibic|bisk\s*farm|priyagold|anmol|cremica|malkist|mcvitie'?s?|digestive|gluco)\b/i },
  { category: 'chips', re: /\b(banana\s*chips?|potato\s*chips?|chips?|crisps?|lay'?s|kurkure|bingo|balaji|uncle\s*chipps?|too\s*yumm|doritos|pringles|cheetos|cruncho|yellow\s*diamond|cornitos|makino|mad\s*angles|masala\s*rings?)\b/i },
  { category: 'wafers', re: /\b(wafers?|waffy|gone\s*mad|pickwick|loacker)\b/i },
  { category: 'namkeen', re: /\b(namkeen|bhujia|bhujiya|aloo\s*bhujia|bikaneri\s*bhujia|mixture|sev|moong\s*dal\s*namkeen|chana\s*dal\s*namkeen|khatta\s*meetha|navratan|haldiram'?s?|bikaji|bikano)\b/i },
  { category: 'chocolate', re: /\b(dairy\s*milk|cadbury|kit\s*kat|kitkat|5\s*star|five\s*star|munch|perk|snickers|mars\s*bar|bournville|milkybar|ferrero|chocolates?|chocolate\s*bar)\b/i },
  { category: 'candy', re: /\b(kinder\s*joy|kinderjoy|candy|candies|toffee|alpenliebe|pulse\s+candy|gems|melody|eclairs?)\b/i },
  { category: 'ice_cream', re: /\b(ice\s*cream|kulfi|cornetto|kwality\s*wall'?s?|vadilal|havmor|baskin\s*robbins|gelato|sorbet)\b/i },
  { category: 'rusk', re: /\b(rusks?|toastea|suji\s*rusk|sooji\s*rusk|milk\s*rusk)\b/i },
  { category: 'cake', re: /\b(cakes?|pastry|brownie|cupcake|muffin|monginis|winkies|bauli|moonfils|caker)\b/i },
  { category: 'bread', re: /\b(brown\s*bread|white\s*bread|whole\s*wheat\s*bread|multigrain\s*bread|bread\s*slice|bread|harvest\s*gold|english\s*oven|modern\s*bread|toast)\b/i },
  { category: 'cereal', re: /\b(kellogg'?s?|corn\s*flakes|cornflakes|chocos|quaker|saffola\s+oats|bagrry'?s?|muesli|oats|granola|cereal)\b/i },
  { category: 'popcorn', re: /\b(popcorn|act\s*ii|act\s*2|4700\s*bc)\b/i },
  { category: 'curd', re: /\b(epigamia|milky\s*mist\s+(?:curd|dahi)|amul\s+masti\s+dahi|mother\s+dairy\s+dahi|nestle\s+a\+\s+dahi|yogurt|yoghurt)\b/i },
  { category: 'chikki', re: /\b(chikki|gajak)\b/i },
  { category: 'energy_drink', re: /\b(energy\s*drink|red\s*bull|sting|monster|gatorade|hell\s*energy|predator)\b/i },
  { category: 'cold_drink', re: /\b(cold\s*drink|soft\s*drink|cola|coca[\s-]*cola|coke|pepsi|sprite|thum(?:s|bs)\s*up|fanta|mirinda|limca|mountain\s*dew|7\s*up|appy\s*fizz|campa|soda)\b/i },
  { category: 'juice', re: /\b(juice|maaza|frooti|mango\s*slice|paper\s*boat|tropicana|b\s*natural|minute\s*maid|real\s+(?:fruit|mixed|orange|mango|apple|guava|litchi|grape|pineapple|activ))\b/i },
  { category: 'milk', re: /\b(amul\s*kool|amul\s*taaza|amul\s*gold|mother\s*dairy\s*milk|nandini\s*milk|nestle\s*a\+\s*milk|packet\s*milk|tetra\s*pack\s*milk|toned\s*milk|full\s*cream\s*milk|flavoured\s*milk|flavored\s*milk)\b/i },
];

const DRINK_CATEGORY_SET = new Set(['cold_drink', 'juice', 'energy_drink', 'milk']);

/**
 * Classifies a food query into one of the 5 forms and a category,
 * sanity-guarding obvious misclassifications from model output.
 */
export function inferFoodFormAndCategory({
  query = '',
  brand = '',
  unit = '',
  form = '',
  category = '',
  isPackaged = undefined,
} = {}) {
  const combined = `${brand || ''} ${query || ''}`.trim();
  const rawLower = combined.toLowerCase();
  const modelForm = FOOD_FORM_SET.has(String(form || '').trim().toLowerCase())
    ? String(form).trim().toLowerCase()
    : '';
  const modelCat = String(category || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const normUnit = String(unit || '').trim().toLowerCase();

  // 1. Fresh fruit without any packaged/drink modifier -> ALWAYS fruit
  if (FRUIT_NOUN_RE.test(rawLower) && !PACKAGED_OR_DRINK_OVERRIDE_RE.test(rawLower) && !/\b(jackfruit|gourd|tinda|karela)\b/i.test(rawLower)) {
    return { form: 'fruit', category: 'fruit', isPackaged: false };
  }

  // 2. Explicit packaged drink brands or generic packaged drinks -> drink (packaged)
  if (PACKAGED_DRINK_BRAND_RE.test(rawLower) || PACKAGED_DRINK_GENERIC_RE.test(rawLower)) {
    let drinkCat = modelCat && DRINK_CATEGORY_SET.has(modelCat) ? modelCat : 'cold_drink';
    if (/\b(red\s*bull|sting|monster|gatorade|energy\s*drink|hell\s*energy|predator)\b/i.test(rawLower)) {
      drinkCat = 'energy_drink';
    } else if (/\b(juice|maaza|frooti|slice|paper\s*boat|tropicana|b\s*natural|minute\s*maid|real\s+)/i.test(rawLower)) {
      drinkCat = 'juice';
    } else if (/\b(milk|kool|taaza|gold|a\+)\b/i.test(rawLower)) {
      drinkCat = 'milk';
    }
    return { form: 'drink', category: drinkCat, isPackaged: true };
  }

  // 3. Packaged food category rules (explicit packaged brand or snack/biscuit/noodle/chip/chocolate/etc.)
  // Guard: "milk" alone is fresh milk, "maggi" is packaged noodles, "banana chips" is packaged chips.
  for (const rule of PACKAGED_FOOD_CATEGORY_RULES) {
    if (rule.re.test(rawLower)) {
      // Avoid misclassifying "hakka noodles" / "veg noodles" / "egg noodles" as instant packaged noodles
      if (rule.category === 'noodles' && /\b(hakka|veg|egg|chicken|schezwan|chowmein|street)\b/i.test(rawLower) && !/\b(maggi|yippee|top\s*ramen|wai\s*wai|nissin|cup|instant)\b/i.test(rawLower)) {
        return { form: 'fresh_dish', category: 'noodles', isPackaged: false };
      }
      // Avoid misclassifying restaurant "bread omelette" / "garlic bread" / "chole kulche" as packaged bread loaf
      if (rule.category === 'bread' && /\b(omelette|omlette|pakora|pakoda|garlic\s+bread|jam\s+toast|butter\s+toast)\b/i.test(rawLower) && !hasKnownBrand(rawLower)) {
        return { form: 'fresh_dish', category: 'bread', isPackaged: false };
      }
      // Avoid misclassifying "chocos" / "ice cream" / "kulfi" as fresh
      const isDrinkCat = DRINK_CATEGORY_SET.has(rule.category);
      return {
        form: isDrinkCat ? 'drink' : 'packaged',
        category: rule.category,
        isPackaged: true,
      };
    }
  }

  // 4. Restaurant chains & fast-food restaurant dishes -> restaurant_dish
  if (RESTAURANT_CHAIN_RE.test(rawLower) || RESTAURANT_DISH_RE.test(rawLower)) {
    let restCat = modelCat || 'restaurant_dish';
    if (/\b(pizza|margherita|pepperoni|farmhouse|domino'?s?)\b/i.test(rawLower)) restCat = 'pizza';
    else if (/\b(burger|zinger|whopper|mc\s*veggie|mc\s*aloo|cheeseburger)\b/i.test(rawLower)) restCat = 'burger';
    else if (/\b(shawarma|wrap|roll)\b/i.test(rawLower)) restCat = 'roll';
    else if (/\b(momo|momos)\b/i.test(rawLower)) restCat = 'momo';
    else if (/\b(fries|french\s+fries)\b/i.test(rawLower)) restCat = 'fries';
    return { form: 'restaurant_dish', category: restCat, isPackaged: false };
  }

  // 5. Fresh / street / hostel mess dishes -> fresh_dish
  if (FRESH_STREET_DISH_RE.test(rawLower)) {
    let dishCat = modelCat || 'dish';
    if (/\b(momo|momos|dumplings?)\b/i.test(rawLower)) dishCat = 'momo';
    else if (/\b(roll|frankie)\b/i.test(rawLower)) dishCat = 'roll';
    else if (/\b(samosa)\b/i.test(rawLower)) dishCat = 'samosa';
    else if (/\b(pani\s*puri|gol\s*gapp[ae]|puchka)\b/i.test(rawLower)) dishCat = 'pani_puri';
    else if (/\b(bhel\s*puri|bhelpuri|jhalmuri)\b/i.test(rawLower)) dishCat = 'bhelpuri';
    else if (/\b(chole\s*kulche|chhole\s*kulche)\b/i.test(rawLower)) dishCat = 'chole_kulche';
    else if (/\b(vada\s*pav|vada\s*pao)\b/i.test(rawLower)) dishCat = 'vada_pav';
    return { form: 'fresh_dish', category: dishCat, isPackaged: false };
  }

  // 6. Fresh drinks (chai, coffee, fresh lassi, nimbu pani, shakes)
  if (FRESH_DRINK_RE.test(rawLower)) {
    const packagedFlag =
      isPackaged === true ||
      normUnit === 'bottle' ||
      normUnit === 'can' ||
      normUnit === 'packet' ||
      hasKnownBrand(rawLower);
    return {
      form: 'drink',
      category: modelCat || 'drink',
      isPackaged: packagedFlag,
    };
  }

  // 7. Other known packaged brand (e.g. "Cruncho Masala Rings") -> packaged
  if (hasKnownBrand(rawLower)) {
    return {
      form: modelForm === 'drink' ? 'drink' : 'packaged',
      category: modelCat || 'packaged',
      isPackaged: true,
    };
  }

  // 8. Trust valid model form when heuristics didn't override
  if (modelForm) {
    const packagedByUnit =
      normUnit === 'packet' ||
      normUnit === 'small_packet' ||
      normUnit === 'bottle' ||
      normUnit === 'can' ||
      normUnit === 'bar' ||
      normUnit === 'scoop';
    return {
      form: modelForm,
      category: modelCat || modelForm,
      isPackaged:
        modelForm === 'packaged'
          ? true
          : modelForm === 'drink'
            ? Boolean(isPackaged === true || packagedByUnit)
            : false,
    };
  }

  // 9. Safe default: non-packaged fresh dish (safer to estimate than match a random product!)
  const packagedByUnit =
    normUnit === 'packet' ||
    normUnit === 'small_packet' ||
    normUnit === 'bottle' ||
    normUnit === 'can' ||
    normUnit === 'bar';
  return {
    form: packagedByUnit ? 'packaged' : 'fresh_dish',
    category: modelCat || (packagedByUnit ? 'packaged' : 'dish'),
    isPackaged: packagedByUnit,
  };
}

/**
 * Product file and Open Food Facts may ONLY be queried for packaged foods
 * and packaged drinks — never for fresh dishes, restaurant dishes, fruit,
 * or fresh unbranded drinks.
 */
export function canUseProductDatabase({ form, isPackaged } = {}) {
  if (form === 'packaged') return true;
  if (form === 'drink' && isPackaged === true) return true;
  return false;
}

const FLAVOUR_AFTER_RE =
  /^\s*(?:flavo(?:u)?red|flavo(?:u)?r|taste|style|seasoning|essence|aroma|scent|masala|spiced)\b/i;
const FLAVOUR_BEFORE_RE =
  /\b(?:flavo(?:u)?r(?:ed)?|taste|style|seasoning|essence|with\s+flavo(?:u)?r\s+of)\s*$/i;

const PRODUCT_DRINK_WORDS_RE =
  /\b(drinks?|beverages?|sodas?|colas?|coca|pepsi|sprite|fanta|mirinda|limca|thums\s*up|maaza|frooti|juices?|nectars?|water|sparkling|milk|lassi|chaas|buttermilk|milkshake|shake|smoothie|energy\s*drink|red\s*bull|sting|monster|gatorade|appy\s*fizz|paper\s*boat|tropicana|b\s*natural|minute\s*maid|campa|kool|taaza|coffee|tea)\b/i;

const PRODUCT_SOLID_NON_DRINK_RE =
  /\b(biscuits?|cookies?|chips?|crisps?|wafers?|noodles?|ramen|pasta|chocolates?|candy|candies|toffee|cake|pastry|bread|toast|rusk|namkeen|bhujia|sev|mixture|popcorn|cereal|cornflakes|muesli|oats|sauce|ketchup|spread|butter|powder|mix|bar|bars|crackers?|rings?|puffs?)\b/i;

const CATEGORY_CONFLICT_MAP = Object.freeze({
  biscuits: {
    reject: /\b(drinks?|beverages?|juices?|sodas?|colas?|noodles?|ramen|chips?|crisps?|popcorn|ketchup|sauce|water|ice\s*cream|milk\s*shake|whey|powder)\b/i,
  },
  chips: {
    reject: /\b(biscuits?|cookies?|chocolate\s+chip|choco\s+chip|drinks?|beverages?|juices?|sodas?|noodles?|ketchup|sauce|cake|ice\s*cream|bread|milk)\b/i,
  },
  noodles: {
    reject: /\b(sauce|ketchup|seasoning|masala[\s-]*ae[\s-]*magic|magic\s+masala\s+mix|soup|pazzta|pasta|macaroni|biscuits?|cookies?|drinks?|chips?|chocolate|cake|spread)\b/i,
  },
  chocolate: {
    reject: /\b(biscuits?|cookies?|cakes?|ice\s*cream|milk\s*shake|drinks?|syrup|powder|whey|cereal|chocos|oats|spread|peanut\s+butter|muesli|sauce)\b/i,
  },
  namkeen: {
    reject: /\b(drinks?|beverages?|biscuits?|cookies?|chocolate|cake|sauce|ketchup|milk|ice\s*cream)\b/i,
  },
  bread: {
    reject: /\b(crumbs?|mix|pakora|jam|butter|spread|sauce|drinks?|biscuits?|cookies?|chips?)\b/i,
  },
  milk: {
    reject: /\b(dairy\s*milk|chocolate|milk\s*bikis|milk\s*cake|biscuits?|cookies?|cake|bar|powder|condensed|ice\s*cream|bread|rusk|cereal|butter|cheese|paneer|ghee|dahi|curd)\b/i,
  },
  curd: {
    reject: /\b(rice|chips?|biscuits?|cookies?|chocolate|cake|drinks?|juice|soda|ice\s*cream)\b/i,
  },
  protein_bar: {
    reject: /\b(powder|whey|isolate|mass\s*gainer|muesli|oats|peanut\s*butter|drinks?|shake|biscuits?|cookies?)\b/i,
  },
  whey: {
    reject: /\b(bar|bars|cookie|cookies|biscuit|biscuits|bread|muesli|oats|peanut\s*butter|cake|chips?)\b/i,
  },
  peanut_butter: {
    reject: /\b(bar|bars|chikki|cookie|cookies|biscuit|biscuits|chocolate|cups?|ice\s*cream|powder|chips?)\b/i,
  },
  cereal: {
    reject: /\b(bar|bars|cookies?|biscuits?|drinks?|milk|juice|chips?)\b/i,
  },
  rusk: {
    reject: /\b(drinks?|chips?|chocolate|noodles?|sauce)\b/i,
  },
  wafers: {
    reject: /\b(potato\s+wafers?|chips?|drinks?|noodles?|sauce|ketchup)\b/i,
  },
  popcorn: {
    reject: /\b(chicken|drinks?|biscuits?|chocolate|noodles?|sauce)\b/i,
  },
  ice_cream: {
    reject: /\b(biscuits?|chips?|noodles?|sauce|mix|powder|soda|cola)\b/i,
  },
  cold_drink: {
    reject: PRODUCT_SOLID_NON_DRINK_RE,
  },
  juice: {
    reject: /\b(candy|gummy|jelly|biscuits?|cookies?|chips?|cake|ice\s*cream|bar|noodles?|sauce|powder|mix)\b/i,
  },
  energy_drink: {
    reject: PRODUCT_SOLID_NON_DRINK_RE,
  },
});

const QUERY_FILLER_TOKENS = new Set([
  'a', 'an', 'the', 'of', 'in', 'with', 'and', 'aur', 'ek', 'do', 'teen', 'char', 'paanch',
  'half', 'aadha', 'aadhi', 'full', 'small', 'large', 'big', 'mini', 'medium', 'regular',
  'packet', 'pack', 'packets', 'packs', 'pouch', 'sachet', 'piece', 'pieces', 'pcs', 'pc',
  'bottle', 'bottles', 'can', 'cans', 'glass', 'cup', 'bowl', 'plate', 'scoop', 'bar', 'slice', 'slices',
  'rupay', 'rupee', 'rupees', 'rs', 'wala', 'wali', 'wale', 'gram', 'grams', 'gm', 'gms', 'g', 'ml', 'kg', 'l',
  'from', 'ate', 'had', 'drank', 'khaya', 'piya', 'for', 'my',
]);

function singularizeToken(token) {
  if (token.length <= 3) return token;
  if (token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.endsWith('es') && (token.endsWith('ches') || token.endsWith('shes') || token.endsWith('oes'))) {
    return token.slice(0, -2);
  }
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

function editDistOneOrTwo(a, b, maxDist) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const la = a.length;
  const lb = b.length;
  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j += 1) prev[j] = j;
  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function extractCoreFoodTokens(query) {
  return String(query || '')
    .toLowerCase()
    .replace(/₹\s*\d+(?:\.\d+)?/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:rupay|rupees?|rs\.?|g|gm|gms|grams?|kg|ml|l|pcs?|pieces?)\b/gi, ' ')
    .replace(/\bparleg\b/g, 'parle g')
    .replace(/\bparle[- ]g\b/g, 'parle g')
    .replace(/\bthumsup\b/g, 'thums up')
    .replace(/\bthumbs\s*up\b/g, 'thums up')
    .replace(/\bdairymilk\b/g, 'dairy milk')
    .replace(/\bkitkat\b/g, 'kit kat')
    .replace(/\bhideseek\b/g, 'hide seek')
    .replace(/\bgoodday\b/g, 'good day')
    .replace(/\bmariegold\b/g, 'marie gold')
    .replace(/\bkinderjoy\b/g, 'kinder joy')
    .replace(/\bbhujiya\b/g, 'bhujia')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && !/^\d+$/.test(t) && !QUERY_FILLER_TOKENS.has(t));
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns true if `token` appears in `productName` ONLY as a flavour descriptor
 * (e.g. "pizza flavour", "mango flavoured", "dragonfruit taste").
 */
export function isOnlyFlavourMention(productName, token, queryHasFlavour = false) {
  if (queryHasFlavour) return false;
  const text = String(productName || '').toLowerCase();
  const base = singularizeToken(token.toLowerCase());
  const re = new RegExp(`(?<![a-z0-9])(?:${escapeRegExp(token)}|${escapeRegExp(base)}s?)(?![a-z0-9])`, 'gi');
  let sawAny = false;
  let sawNonFlavour = false;
  let match = re.exec(text);
  while (match) {
    sawAny = true;
    const before = text.slice(Math.max(0, match.index - 28), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 28);
    const isFlavour = FLAVOUR_AFTER_RE.test(after) || FLAVOUR_BEFORE_RE.test(before);
    // Allow "masala" for packaged snacks like "Kurkure Masala Munch" or "Masala Maggi"
    const isMasalaFalsePos =
      /^\s*masala\b/i.test(after) &&
      !['pizza', 'burger', 'momo', 'mango', 'banana', 'dragonfruit', 'apple', 'orange', 'lemon', 'pudina', 'tomato', 'cheese', 'butter'].includes(base);
    if (!isFlavour || isMasalaFalsePos) {
      sawNonFlavour = true;
    }
    match = re.exec(text);
  }
  return sawAny && !sawNonFlavour;
}

/**
 * Strict compatibility check (Brief Point 1):
 * - Product's own category/head noun must fit `form` and `category`.
 * - Every word naming the food must appear in the product as the food, NOT merely as a flavour.
 */
export function isProductCompatibleWithQuery({ query = '', product = null, form = '', category = '' } = {}) {
  if (!product || typeof product !== 'object') return false;
  const prodName = String(product.name || '').trim();
  const prodBrand = String(product.brand || '').trim();
  const prodCat = String(product.category || '').trim();
  const combined = `${prodName} ${prodBrand} ${prodCat}`.toLowerCase();
  const nameBrandLower = `${prodName} ${prodBrand}`.toLowerCase();
  const normForm = String(form || '').toLowerCase();
  const normCat = String(category || '').toLowerCase().replace(/[\s-]+/g, '_');
  const queryLower = String(query || '').toLowerCase();
  const queryHasFlavour = /\b(flavo(?:u)?r|flavo(?:u)?red|taste|style|seasoning)\b/i.test(queryLower);

  // 1. Form check
  if (normForm === 'fruit' || normForm === 'fresh_dish' || normForm === 'restaurant_dish') {
    return false;
  }

  if (normForm === 'drink') {
    // Reject solid snacks/biscuits/sauces when user asked for a drink
    if (PRODUCT_SOLID_NON_DRINK_RE.test(`${prodName} ${prodCat}`) && !/\b(drink|beverage|milk|lassi|shake|juice|cola|soda|water)\b/i.test(prodCat)) {
      return false;
    }
    if (!PRODUCT_DRINK_WORDS_RE.test(combined) && !PACKAGED_DRINK_BRAND_RE.test(nameBrandLower)) {
      return false;
    }
  }

  if (normForm === 'packaged' && !DRINK_CATEGORY_SET.has(normCat)) {
    if (/\b(beverages?|soft\s*drinks?|sodas?|colas?|energy\s*drinks?|fruit\s*juices?|waters?)\b/i.test(prodCat)) {
      return false;
    }
  }

  // 2. Category conflict check
  const catRule = CATEGORY_CONFLICT_MAP[normCat];
  if (catRule && catRule.reject) {
    // Test against name + category (avoiding false hits from generic parent brand names)
    const testTarget = `${prodName} ${prodCat}`.toLowerCase();
    // Special guard: "Dairy Milk" is chocolate, never milk
    if (normCat === 'milk' && /\bdairy\s*milk\b/i.test(prodName)) return false;
    // Special guard: "Chips" rejects "Chocolate Chip Cookies"
    if (normCat === 'chips' && /\b(?:choco(?:late)?|choc)\s+chip\b/i.test(prodName)) return false;
    if (catRule.reject.test(testTarget)) {
      // Allow e.g. "Amul Kool Milk Shake" for milk, "Real Juice" for juice, etc.
      if (!(normCat === 'milk' && /\b(milk|kool|taaza|gold|a\+)\b/i.test(prodName) && !/\b(chocolate|dairy\s*milk|bikis|cake|biscuit|cookie|butter|cheese|paneer|dahi|curd)\b/i.test(prodName))) {
        if (!(normCat === 'biscuits' && /\b(biscuit|cookie|creme|cream|bourbon|oreo|parle|marie|good\s*day|hide\s*&\s*seek|jim\s*jam)\b/i.test(prodName) && !/\b(drink|shake|ice\s*cream|milk\s*shake|powder|whey)\b/i.test(prodName))) {
          return false;
        }
      }
    }
  }

  // Special Maggi / Yippee line-extension guard:
  // "Maggi" without sauce/ketchup/pazzta/masala-ae-magic must be noodles.
  if (/\bmaggi\b/i.test(queryLower) && !/\b(sauce|ketchup|pazzta|pasta|soup|magic|cube|seasoning|masala\s+ae)\b/i.test(queryLower)) {
    if (/\b(sauce|ketchup|pazzta|pasta|soup|masala[\s-]*ae[\s-]*magic|magic\s+cube|bouillon|seasoning)\b/i.test(prodName)) {
      return false;
    }
  }

  // 3. Every food-naming token in query must match product name/brand as the food (not only as flavour)
  const coreTokens = extractCoreFoodTokens(query);
  if (coreTokens.length > 0) {
    const prodWords = nameBrandLower
      .replace(/\bparle[- ]g\b/g, 'parle g')
      .replace(/\bparleg\b/g, 'parle g')
      .replace(/\bthumsup\b/g, 'thums up')
      .replace(/\bthumbs\s*up\b/g, 'thums up')
      .replace(/\bdairymilk\b/g, 'dairy milk')
      .replace(/\bkitkat\b/g, 'kit kat')
      .replace(/\bhideseek\b/g, 'hide seek')
      .replace(/\bgoodday\b/g, 'good day')
      .replace(/\bmariegold\b/g, 'marie gold')
      .replace(/\bkinderjoy\b/g, 'kinder joy')
      .replace(/\bbhujiya\b/g, 'bhujia')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const catWords = prodCat.replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    const allWords = [...prodWords, ...catWords];

    for (const qt of coreTokens) {
      const qSing = singularizeToken(qt);
      const exactOrPrefix = allWords.some(
        (hw) =>
          hw === qt ||
          singularizeToken(hw) === qSing ||
          (qt.length >= 3 && hw.startsWith(qt))
      );
      let fuzzyHit = false;
      if (!exactOrPrefix && qt.length >= 4) {
        const maxDist = qt.length <= 5 ? 1 : 2;
        fuzzyHit = prodWords.some((hw) => hw.length >= 3 && editDistOneOrTwo(qt, hw, maxDist) <= maxDist);
      }
      if (!exactOrPrefix && !fuzzyHit) {
        return false;
      }

      // Flavour-only rejection (e.g. "pizza flavour" in "Pringles Pizza Flavour Potato Crisps")
      if (qt.length >= 3 && isOnlyFlavourMention(prodName, qt, queryHasFlavour)) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Unasked variant words that should NEVER win over the plain original product
 * unless the user explicitly asked for them (Brief Point 2).
 */
const VARIANT_WORDS = [
  'oats', 'oat', 'berries', 'berry', 'dark', 'royale', 'royal', 'diet', 'zero',
  'sugar free', 'no sugar', 'sugarless', 'lite', 'light', 'low fat', 'fat free',
  'keto', 'vegan', 'gluten free', 'ragi', 'millet', 'quinoa', 'chia', 'flax',
  'multigrain', 'multi grain', 'digestive', 'silk', 'hazelnut', 'almond', 'pistachio',
  'caramel', 'strawberry', 'blueberry', 'raspberry', 'mint', 'mocha', 'korean',
  'peri peri', 'jalapeno', 'sour cream', 'bbq', 'barbeque', 'tandoori', 'schezwan',
  'cuppa', 'pazzta', 'ketchup', 'sauce', 'dip', 'spread', 'high protein',
  'mini', 'minis', 'jumbo', 'double', 'triple', 'unsweetened', 'flavoured', 'flavored',
  'spicy', 'fiery', 'cheesy', 'chilli', 'chili', 'special', 'premium', 'deluxe',
  'fusion', 'blast', 'twist', 'combo', 'assorted', 'multipack', 'family pack',
];

const VARIANT_EXTRA_ONLY = ['protein', 'cheese', 'banana', 'mango', 'orange', 'coffee', 'vanilla', 'honey', 'ginger', 'elaichi'];

/**
 * Returns true if `productName` contains a variant word (e.g. "oats", "berries",
 * "dark", "royale", "diet", "zero", "sugar free") that was NOT said in `query`.
 */
export function hasUnaskedVariant(productName = '', query = '') {
  const pLower = String(productName || '').toLowerCase().replace(/[-_]+/g, ' ');
  const qLower = String(query || '').toLowerCase().replace(/[-_]+/g, ' ');

  for (const variant of VARIANT_WORDS) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(variant)}(?![a-z0-9])`, 'i');
    if (re.test(pLower) && !re.test(qLower)) {
      return true;
    }
  }
  // Only penalize extra flavour/protein words if query did not ask for them AND
  // it's not part of the base category/product name.
  if (qLower.trim().split(/\s+/).length <= 3) {
    for (const word of VARIANT_EXTRA_ONLY) {
      const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(word)}(?![a-z0-9])`, 'i');
      if (re.test(pLower) && !re.test(qLower)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 20 categories of usual first choices in India, stored as search words.
 * Nutrition values are ALWAYS fetched from data/products.sqlite.gz (never hardcoded here).
 */
export const USUAL_CATEGORY_CHOICES = Object.freeze({
  biscuits: Object.freeze({
    matchRe: /^(?:plain\s+)?(?:biscuits?|cookies?|biskut|biskit)$/i,
    choices: Object.freeze([
      { label: 'Parle-G', search: 'Parle-G' },
      { label: 'Marie Gold', search: 'Marie Gold' },
      { label: 'Good Day', search: 'Good Day' },
      { label: 'Bourbon', search: 'Bourbon' },
      { label: 'Oreo', search: 'Oreo' },
      { label: 'Hide & Seek', search: 'Hide & Seek' },
    ]),
  }),
  chips: Object.freeze({
    matchRe: /^(?:potato\s+)?(?:chips?|crisps?)$/i,
    choices: Object.freeze([
      { label: "Lay's", search: "Lay's Classic Salted" },
      { label: 'Kurkure', search: 'Kurkure Masala Munch' },
      { label: 'Bingo', search: 'Bingo Mad Angles' },
      { label: 'Balaji', search: 'Balaji Wafers' },
      { label: 'Uncle Chipps', search: 'Uncle Chipps' },
      { label: 'Too Yumm', search: 'Too Yumm' },
    ]),
  }),
  noodles: Object.freeze({
    matchRe: /^(?:instant\s+)?noodles?$/i,
    choices: Object.freeze([
      { label: 'Maggi', search: 'Maggi 2-Minute Masala Noodles' },
      { label: 'YiPPee!', search: 'Sunfeast Yippee Noodles' },
      { label: 'Top Ramen', search: 'Top Ramen' },
      { label: 'Wai Wai', search: 'Wai Wai' },
      { label: "Ching's", search: "Ching's Noodles" },
      { label: 'Cup Noodles', search: 'Nissin Cup Noodles' },
    ]),
  }),
  chocolate: Object.freeze({
    matchRe: /^(?:chocolates?|chocolate\s*bars?|choco\s*bars?)$/i,
    choices: Object.freeze([
      { label: 'Dairy Milk', search: 'Cadbury Dairy Milk' },
      { label: 'KitKat', search: 'KitKat' },
      { label: '5 Star', search: '5 Star' },
      { label: 'Munch', search: 'Munch' },
      { label: 'Perk', search: 'Perk' },
      { label: 'Snickers', search: 'Snickers' },
    ]),
  }),
  cold_drink: Object.freeze({
    matchRe: /^(?:cold\s*drinks?|soft\s*drinks?|sodas?|colas?)$/i,
    choices: Object.freeze([
      { label: 'Coca-Cola', search: 'Coca-Cola' },
      { label: 'Thums Up', search: 'Thums Up' },
      { label: 'Sprite', search: 'Sprite' },
      { label: 'Pepsi', search: 'Pepsi' },
      { label: 'Maaza', search: 'Maaza' },
      { label: 'Frooti', search: 'Frooti' },
    ]),
  }),
  juice: Object.freeze({
    matchRe: /^(?:packaged\s+|fruit\s+)?juices?$/i,
    choices: Object.freeze([
      { label: 'Real', search: 'Real Mixed Fruit Juice' },
      { label: 'Tropicana', search: 'Tropicana Orange' },
      { label: 'Maaza', search: 'Maaza' },
      { label: 'Frooti', search: 'Frooti' },
      { label: 'Paper Boat', search: 'Paper Boat Aamras' },
      { label: 'B Natural', search: 'B Natural' },
    ]),
  }),
  namkeen: Object.freeze({
    matchRe: /^(?:namkeen|mixture|bhujia|bhujiya)$/i,
    choices: Object.freeze([
      { label: 'Aloo Bhujia', search: "Haldiram's Aloo Bhujia" },
      { label: 'Bhujia Sev', search: "Haldiram's Bhujia Sev" },
      { label: 'Moong Dal', search: "Haldiram's Moong Dal" },
      { label: 'Khatta Meetha', search: "Haldiram's Khatta Meetha" },
      { label: 'Bikaji Bhujia', search: 'Bikaji Bhujia' },
      { label: 'Balaji Sev', search: 'Balaji Sev' },
    ]),
  }),
  bread: Object.freeze({
    matchRe: /^(?:bread|white\s*bread|brown\s*bread|sliced\s*bread)$/i,
    choices: Object.freeze([
      { label: 'Britannia White', search: 'Britannia White Bread' },
      { label: 'Britannia Brown', search: 'Britannia Brown Bread' },
      { label: 'Harvest Gold', search: 'Harvest Gold Bread' },
      { label: 'Modern', search: 'Modern Bread' },
      { label: 'Whole Wheat', search: 'Britannia Whole Wheat Bread' },
      { label: 'English Oven', search: 'English Oven Bread' },
    ]),
  }),
  milk: Object.freeze({
    matchRe: /^(?:packet\s*milk|milk\s*packet|tetra\s*pack\s*milk|toned\s*milk)$/i,
    choices: Object.freeze([
      { label: 'Amul Taaza', search: 'Amul Taaza' },
      { label: 'Amul Gold', search: 'Amul Gold' },
      { label: 'Mother Dairy', search: 'Mother Dairy Milk' },
      { label: 'Nandini', search: 'Nandini Milk' },
      { label: 'Amul Kool', search: 'Amul Kool' },
      { label: 'Nestle a+', search: 'Nestle a+ Milk' },
    ]),
  }),
  curd: Object.freeze({
    matchRe: /^(?:packaged\s+)?(?:yogurt|yoghurt|greek\s*yogurt|dahi\s*cup)$/i,
    choices: Object.freeze([
      { label: 'Amul Masti', search: 'Amul Masti Dahi' },
      { label: 'Mother Dairy', search: 'Mother Dairy Dahi' },
      { label: 'Nestle a+', search: 'Nestle a+ Dahi' },
      { label: 'Epigamia', search: 'Epigamia Yogurt' },
      { label: 'Milky Mist', search: 'Milky Mist Curd' },
      { label: 'Britannia', search: 'Britannia Dahi' },
    ]),
  }),
  ice_cream: Object.freeze({
    matchRe: /^(?:ice\s*cream|ice\s*cream\s*(?:cup|cone|tub))$/i,
    choices: Object.freeze([
      { label: 'Amul Vanilla', search: 'Amul Vanilla Ice Cream' },
      { label: 'Cornetto', search: 'Cornetto' },
      { label: 'Amul Choco Bar', search: 'Amul Choco Bar' },
      { label: 'Vadilal', search: 'Vadilal Ice Cream' },
      { label: 'Havmor', search: 'Havmor Ice Cream' },
      { label: 'Amul Kulfi', search: 'Amul Kulfi' },
    ]),
  }),
  cake: Object.freeze({
    matchRe: /^(?:cake|cake\s*slice|bar\s*cake|packaged\s*cake)$/i,
    choices: Object.freeze([
      { label: 'Britannia Fruit', search: 'Britannia Fruit Cake' },
      { label: 'Britannia Cake', search: 'Britannia Cake' },
      { label: 'Monginis', search: 'Monginis Cake' },
      { label: 'Winkies', search: 'Winkies Cake' },
      { label: 'Bauli Moonfils', search: 'Bauli Moonfils' },
      { label: 'Sunfeast Caker', search: 'Sunfeast Caker' },
    ]),
  }),
  protein_bar: Object.freeze({
    matchRe: /^(?:protein\s*bars?|energy\s*bars?)$/i,
    choices: Object.freeze([
      { label: 'Yoga Bar', search: 'Yoga Bar Protein Bar' },
      { label: 'Max Protein', search: 'RiteBite Max Protein' },
      { label: 'The Whole Truth', search: 'The Whole Truth Protein Bar' },
      { label: 'MuscleBlaze', search: 'MuscleBlaze Protein Bar' },
      { label: 'Phab', search: 'Phab Protein Bar' },
      { label: 'Mojo Bar', search: 'Mojo Bar' },
    ]),
  }),
  whey: Object.freeze({
    matchRe: /^(?:whey|whey\s*protein|protein\s*powder|protein\s*shake)$/i,
    choices: Object.freeze([
      { label: 'MuscleBlaze', search: 'MuscleBlaze Whey Protein' },
      { label: 'ON Gold', search: 'Optimum Nutrition Gold Standard Whey' },
      { label: 'Myprotein', search: 'Myprotein Impact Whey' },
      { label: 'As-It-Is', search: 'As-It-Is Whey' },
      { label: 'Avvatar', search: 'Avvatar Whey' },
      { label: 'Nakpro', search: 'Nakpro Whey' },
    ]),
  }),
  peanut_butter: Object.freeze({
    matchRe: /^(?:peanut\s*butter)$/i,
    choices: Object.freeze([
      { label: 'Pintola', search: 'Pintola Peanut Butter' },
      { label: 'MyFitness', search: 'MyFitness Peanut Butter' },
      { label: 'Sundrop', search: 'Sundrop Peanut Butter' },
      { label: 'Alpino', search: 'Alpino Peanut Butter' },
      { label: 'Kissan', search: 'Kissan Peanut Butter' },
      { label: 'Disano', search: 'Disano Peanut Butter' },
    ]),
  }),
  cereal: Object.freeze({
    matchRe: /^(?:cereal|breakfast\s*cereal|corn\s*flakes|cornflakes|muesli|oats)$/i,
    choices: Object.freeze([
      { label: "Kellogg's Corn Flakes", search: "Kellogg's Corn Flakes" },
      { label: "Kellogg's Chocos", search: "Kellogg's Chocos" },
      { label: 'Quaker Oats', search: 'Quaker Oats' },
      { label: 'Saffola Oats', search: 'Saffola Oats' },
      { label: "Bagrry's Muesli", search: "Bagrry's Muesli" },
      { label: 'Yoga Bar Muesli', search: 'Yoga Bar Muesli' },
    ]),
  }),
  energy_drink: Object.freeze({
    matchRe: /^(?:energy\s*drinks?)$/i,
    choices: Object.freeze([
      { label: 'Red Bull', search: 'Red Bull' },
      { label: 'Sting', search: 'Sting Energy Drink' },
      { label: 'Monster', search: 'Monster Energy' },
      { label: 'Gatorade', search: 'Gatorade' },
      { label: 'Hell Energy', search: 'Hell Energy' },
      { label: 'Predator', search: 'Predator Energy' },
    ]),
  }),
  rusk: Object.freeze({
    matchRe: /^(?:rusks?|toast\s*rusk)$/i,
    choices: Object.freeze([
      { label: 'Britannia Toastea', search: 'Britannia Toastea Rusk' },
      { label: 'Parle Rusk', search: 'Parle Rusk' },
      { label: 'Bisk Farm', search: 'Bisk Farm Rusk' },
      { label: 'Priyagold', search: 'Priyagold Rusk' },
      { label: 'Harvest Gold', search: 'Harvest Gold Rusk' },
      { label: 'Unibic', search: 'Unibic Rusk' },
    ]),
  }),
  wafers: Object.freeze({
    matchRe: /^(?:wafers?|wafer\s*rolls?)$/i,
    choices: Object.freeze([
      { label: 'Gone Mad', search: 'Gone Mad Wafer' },
      { label: 'Britannia Treat', search: 'Britannia Treat Wafer' },
      { label: 'Pickwick', search: 'Pickwick Wafer' },
      { label: 'Dukes Waffy', search: 'Dukes Waffy' },
      { label: 'Balaji Wafers', search: 'Balaji Wafers' },
      { label: 'Loacker', search: 'Loacker Wafer' },
    ]),
  }),
  candy: Object.freeze({
    matchRe: /^(?:candy|candies|toffee|sweets?)$/i,
    choices: Object.freeze([
      { label: 'Kinder Joy', search: 'Kinder Joy' },
      { label: 'Gems', search: 'Cadbury Gems' },
      { label: 'Melody', search: 'Parle Melody' },
      { label: 'Alpenliebe', search: 'Alpenliebe' },
      { label: 'Pulse', search: 'Pulse Candy' },
      { label: 'Eclairs', search: 'Eclairs' },
    ]),
  }),
  popcorn: Object.freeze({
    matchRe: /^(?:popcorn)$/i,
    choices: Object.freeze([
      { label: 'Act II Butter', search: 'Act II Butter Popcorn' },
      { label: 'Act II Salted', search: 'Act II Classic Salted Popcorn' },
      { label: '4700BC', search: '4700BC Popcorn' },
      { label: 'Makino', search: 'Makino Popcorn' },
      { label: 'Popz', search: 'Popz Popcorn' },
      { label: 'Golden Sizzle', search: 'Act II Golden Sizzle Popcorn' },
    ]),
  }),
});

/**
 * Matches a generic packaged food query against the 20 usual-choice categories.
 * Returns `{ key, choices }` or null if specific/branded or not a category.
 */
export function matchUsualCategory(coreQuery = '', category = '') {
  const clean = String(coreQuery || '')
    .trim()
    .replace(/^(?:a|an|one|two|three|four|five|ek|do|teen|\d+(?:\.\d+)?)\s+/i, '')
    .replace(/^(?:small|medium|large|big|full|family)?\s*(?:packet|pack|box|bag|jar|tin|bottle|can|bar|scoop)\s+(?:of\s+)?/i, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return null;
  if (hasKnownBrand(clean)) return null;

  for (const [key, def] of Object.entries(USUAL_CATEGORY_CHOICES)) {
    if (def.matchRe.test(clean)) {
      return { key, choices: def.choices };
    }
  }

  // Also check explicit generic category match when query is literally 1–2 generic words
  const words = clean.split(' ');
  const normCat = String(category || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (words.length <= 2 && USUAL_CATEGORY_CHOICES[normCat] && USUAL_CATEGORY_CHOICES[normCat].matchRe.test(clean)) {
    return { key: normCat, choices: USUAL_CATEGORY_CHOICES[normCat].choices };
  }
  return null;
}

/**
 * Sensible unit weight table (Brief Point 10).
 * Estimates more than 2x off (`< low / 2` or `> high * 2`) are rejected/retried once.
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

/**
 * Checks whether an estimated gramsPerUnit is sensible (within 2x of the usual weight table).
 * Returns `{ ok: true }` or `{ ok: false, expectedUnit, expectedLowG, expectedHighG, expectedTypicalG, reason }`.
 */
export function checkEstimateWeightPlausibility({
  query = '',
  name = '',
  category = '',
  form = '',
  unit = '',
  gramsPerUnit = 0,
} = {}) {
  const hay = `${query} ${name} ${category}`.toLowerCase();
  const g = Number(gramsPerUnit);
  if (!Number.isFinite(g) || g <= 0) {
    return {
      ok: false,
      expectedUnit: unit || 'pieces',
      expectedLowG: 20,
      expectedHighG: 200,
      expectedTypicalG: 100,
      reason: 'Missing or zero serving weight.',
    };
  }

  for (const rule of USUAL_UNIT_WEIGHTS) {
    if (!rule.re.test(hay)) continue;
    // Skip biscuit rule if it's clearly a packet/chips/cake
    if (rule.typical === 8 && /\b(chips|crisps|cake|ice\s*cream|shake|milk|packet)\b/i.test(hay)) {
      continue;
    }
    // Skip fruit rule if it's banana chips / juice / shake / drink
    if (form !== 'fruit' && /\b(chips|crisps|juice|shake|smoothie|drink|ice\s*cream|cake|jam|flavour|flavor)\b/i.test(hay) && rule.unit === 'pieces' && rule.typical >= 15) {
      continue;
    }
    // Skip checking against unit weight if model gave a totally different bulk unit (e.g. plate of momos)
    if (rule.re.test('momos') && unit === 'plate') {
      const plateLow = rule.low * 6;
      const plateHigh = rule.high * 6;
      if (g < plateLow / 2 || g > plateHigh * 2) {
        return {
          ok: false,
          expectedUnit: 'pieces',
          expectedLowG: rule.low,
          expectedHighG: rule.high,
          expectedTypicalG: rule.typical,
          reason: `Estimated ${g} g per plate of momos is far outside the usual ~${rule.typical * 6} g (6 pieces x ~${rule.typical} g).`,
        };
      }
      return { ok: true };
    }
    if (rule.re.test('pizza') && unit !== 'slice' && unit !== 'pieces') {
      // Whole medium pizza is 8 slices (~800 g)
      const wholeLow = rule.low * 8;
      const wholeHigh = rule.high * 8;
      if (g < wholeLow / 2 || g > wholeHigh * 2) {
        return {
          ok: false,
          expectedUnit: 'slice',
          expectedLowG: rule.low,
          expectedHighG: rule.high,
          expectedTypicalG: rule.typical,
          reason: `Estimated ${g} g for pizza should be around ${rule.typical} g per slice (8 slices per medium).`,
        };
      }
      return { ok: true };
    }

    const minAllowed = rule.low / 2;
    const maxAllowed = rule.high * 2;
    if (g < minAllowed || g > maxAllowed) {
      return {
        ok: false,
        expectedUnit: rule.unit,
        expectedLowG: rule.low,
        expectedHighG: rule.high,
        expectedTypicalG: rule.typical,
        reason: `Estimated ${g} g per ${unit || rule.unit} is more than twice off the usual ${rule.low}–${rule.high} g (typical ${rule.typical} g per ${rule.unit}).`,
      };
    }
    return { ok: true };
  }

  return { ok: true };
}

const BRAND_STOP_TOKENS = new Set([
  'foods', 'food', 'india', 'indian', 'pvt', 'ltd', 'limited', 'co', 'company', 'brand', 'the', 'by', 'of', 'and',
]);

function levenshteinDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost);
      diag = temp;
    }
  }
  return prev[b.length];
}

function normalizeBrandTokens(raw) {
  const fixed = fixBrandMisspellingsAndCase(String(raw || ''));
  return fixed
    .toLowerCase()
    .replace(/['’]s\b/g, 's')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !BRAND_STOP_TOKENS.has(tok));
}

function stripTrailingPossessiveS(tok) {
  return tok.length > 3 && tok.endsWith('s') && !tok.endsWith('ss') ? tok.slice(0, -1) : tok;
}

function doBrandTokensMatch(reqTok, prodTok) {
  const a = stripTrailingPossessiveS(reqTok);
  const b = stripTrailingPossessiveS(prodTok);
  if (a === b) return true;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 3) return false;
  const allowed = maxLen <= 5 ? 1 : 2;
  return levenshteinDistance(a, b) <= allowed;
}

/**
 * Checks whether a brand read from a packet photo or typed by the user matches
 * a candidate product's brand (or leading brand tokens in product name/displayName).
 * Allows minor spelling differences (e.g. "Haldiram" / "Haldiram's", "Britania" / "Britannia").
 * Rejects different brands (e.g. "TestCo" vs "Haldiram's").
 * @param {string} requestedBrand
 * @param {{ brand?: string, name?: string, displayName?: string } | null | undefined} product
 * @returns {boolean}
 */
export function doesBrandMatchProduct(requestedBrand, product) {
  if (!requestedBrand || !product || typeof product !== 'object') {
    return false;
  }
  const reqTokens = normalizeBrandTokens(requestedBrand);
  if (reqTokens.length === 0) return false;

  const prodBrandTokens = normalizeBrandTokens(product.brand || '');
  const prodNameTokens = normalizeBrandTokens(`${product.displayName || ''} ${product.name || ''}`);
  const haystackTokens = prodBrandTokens.length > 0
    ? [...new Set([...prodBrandTokens, ...prodNameTokens.slice(0, 3)])]
    : prodNameTokens.slice(0, 4);
  if (haystackTokens.length === 0) return false;

  const reqConcat = reqTokens.join('');
  const brandConcat = prodBrandTokens.join('');
  if (reqConcat.length >= 4 && brandConcat.length >= 4) {
    if (doBrandTokensMatch(reqConcat, brandConcat)) {
      return true;
    }
  }

  return reqTokens.every((reqTok) =>
    haystackTokens.some((prodTok) => doBrandTokensMatch(reqTok, prodTok))
  );
}

const PACKAGED_NOUN_RE =
  /\b(chips?|crisps?|biscuits?|cookies?|namkeen|bhujia|noodles?|chocolates?|drink|juice|cola|soda|milk|curd|bar|bars|whey|protein|bread|butter|jam|ketchup|sauce|oil|oats|cornflakes|muesli|pasta|wafers?|rusks?|popcorn|nachos|kurkure|mixture|sev|rings?)\b/i;

const NON_BRAND_LEADING_WORDS = new Set([
  'masala', 'salted', 'classic', 'spicy', 'cheese', 'tomato', 'onion', 'cream', 'plain',
  'roasted', 'baked', 'diet', 'zero', 'small', 'large', 'mini', 'big', 'full', 'family',
  'packet', 'pack', 'bottle', 'glass', 'cup', 'box', 'indian', 'desi', 'sweet', 'hot',
  'chilli', 'chili', 'peri', 'magic', 'aloo', 'potato', 'banana', 'corn', 'wheat', 'whole',
  'brown', 'white', 'dark', 'milk', 'orange', 'mango', 'apple', 'mixed', 'fruit', 'butter',
  'peanut', 'chocolate', 'vanilla', 'strawberry', 'crunchy', 'crispy', 'tangy', 'mint',
  'pudina', 'lemon', 'lime', 'green', 'red', 'black', 'instant', 'cuppa', 'protein',
  'energy', 'cold', 'soft', 'fresh', 'toned', 'skimmed', 'sugar', 'free', 'no', 'low',
  'high', 'extra', 'super', 'royal', 'premium', 'gold', 'special', 'homestyle', 'home',
  'a', 'an', 'one', 'two', 'three', 'four', 'five', 'some', 'half', 'the', 'my',
]);

/**
 * Extracts a likely leading unknown brand token from a typed packaged-food query
 * such as "TestCo Masala Chips" -> { brand: "TestCo", genericName: "Masala Chips" }.
 * Returns null if the query starts with a generic food/flavour/modifier word.
 * @param {string} query
 * @returns {{ brand: string, genericName: string } | null}
 */
export function extractLeadingUnknownBrand(query) {
  const clean = String(query || '').trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  if (!PACKAGED_NOUN_RE.test(clean)) return null;
  const parts = clean.split(' ');
  if (parts.length < 2) return null;
  const first = parts[0].replace(/[^A-Za-z0-9'&-]/g, '');
  if (!first || first.length < 3) return null;
  if (NON_BRAND_LEADING_WORDS.has(first.toLowerCase())) return null;
  if (PACKAGED_NOUN_RE.test(first)) return null;
  const genericName = parts.slice(1).join(' ').trim();
  if (!genericName || !PACKAGED_NOUN_RE.test(genericName)) return null;
  return { brand: first, genericName };
}
