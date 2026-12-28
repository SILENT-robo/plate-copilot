/**
 * Plain ES module of Indian & India-sold food/drink brands, flagship sub-brands,
 * canonical capitalization, common shopper misspellings from Open Food Facts,
 * and concise choice-label shortening.
 *
 * ZERO Node, DOM, or package imports so both server/ and client/ can import it.
 */

const RAW_INDIAN_BRANDS = [
  // Biscuits, bakery & cookies
  { canonical: 'Britannia', aliases: ['brityana', 'britania', 'britanniya', 'brittania', 'britaniya', 'brittaniya', 'britanna'] },
  { canonical: 'Parle-G', aliases: ['parleg', 'parle g', 'parle-g', 'parleji', 'parlejee', 'parle ji', 'parle jee'] },
  { canonical: 'Parle', aliases: ['parley'] },
  { canonical: 'Sunfeast', aliases: ['sunfest', 'sunfeest', 'sun feast'] },
  { canonical: 'ITC', aliases: ['itc'] },
  { canonical: 'Good Day', aliases: ['goodday', 'gooday', 'good-day'] },
  { canonical: 'Marie Gold', aliases: ['mariegold', 'mari gold', 'mariedgold', 'marie-gold'] },
  { canonical: 'Hide & Seek', aliases: ['hide and seek', 'hide n seek', 'hideseek', 'hide &seek', 'hide&seek', 'hide& seek'] },
  { canonical: 'Jim Jam', aliases: ['jimjam', 'jim-jam'] },
  { canonical: 'Dark Fantasy', aliases: ['darkfantasy', 'dark-fantasy'] },
  { canonical: 'Milk Bikis', aliases: ['milkbikis', 'milk bikies'] },
  { canonical: 'Little Hearts', aliases: ['littlehearts'] },
  { canonical: 'Bourbon', aliases: ['borbon', 'burbon', 'borboun'] },
  { canonical: 'Oreo', aliases: ['orio', 'oreos'] },
  { canonical: 'Monaco', aliases: ['monako'] },
  { canonical: 'Krackjack', aliases: ['krack jack', 'krakjack', 'crackjack'] },
  { canonical: '50-50', aliases: ['50 50', 'fifty fifty'] },
  { canonical: 'Toastea', aliases: ['toast tea'] },
  { canonical: 'Unibic', aliases: ['unibik', 'unibisc', 'unibick'] },
  { canonical: 'Bisk Farm', aliases: ['biskfarm', 'bisk-farm'] },
  { canonical: 'Priyagold', aliases: ['priya gold', 'priyagold'] },
  { canonical: 'Dukes', aliases: ['duks'] },
  { canonical: 'Anmol', aliases: ['anmoll'] },
  { canonical: 'Cremica', aliases: ['cremika'] },
  { canonical: 'Malkist', aliases: ['malquist'] },
  { canonical: "McVitie's", aliases: ['mcvities', 'mcvitie', 'mc vities', "mcvitie's"] },
  { canonical: 'Harvest Gold', aliases: ['harvestgold'] },
  { canonical: 'Modern', aliases: [], contextOnly: true },
  { canonical: 'English Oven', aliases: ['englishoven'] },
  { canonical: 'Monginis', aliases: ['mongines'] },
  { canonical: 'Winkies', aliases: ['winkeys'] },
  { canonical: 'Bauli', aliases: ['bauly'] },

  // Chips, namkeen & snacks
  { canonical: "Haldiram's", aliases: ['haldiram', 'haldirams', 'haldhiram', 'haldiraam', "haldiram's", 'haldiram s'] },
  { canonical: 'Bikaji', aliases: ['bikaaji', 'bikajee'] },
  { canonical: 'Bikano', aliases: ['bikaano', 'bikanow'] },
  { canonical: 'Balaji', aliases: ['balaaji', 'balajee'] },
  { canonical: "Lay's", aliases: ['lays', 'layz', "lay's"] },
  { canonical: 'Kurkure', aliases: ['kurkura', 'kurkuree', 'kurkuray'] },
  { canonical: 'Bingo', aliases: ['bingoo'] },
  { canonical: 'Uncle Chipps', aliases: ['uncle chips', 'unclechips', 'unclechipps', 'uncle chip'] },
  { canonical: 'Too Yumm', aliases: ['too yumm!', 'tooyumm', 'too yum', 'tooyum'] },
  { canonical: 'Doritos', aliases: ['dorittos', 'doritoss'] },
  { canonical: 'Pringles', aliases: ['pringels', 'pringles'] },
  { canonical: 'Cheetos', aliases: ['cheetoz', 'chetoes'] },
  { canonical: 'Cruncho', aliases: ['crunchoo'] },
  { canonical: 'Yellow Diamond', aliases: ['yellowdiamond'] },
  { canonical: 'Cornitos', aliases: ['cornitoz', 'cornetos'] },
  { canonical: 'Makino', aliases: ['makinow'] },
  { canonical: 'Act II', aliases: ['act 2', 'actii', 'act-ii'] },
  { canonical: '4700BC', aliases: ['4700 bc', '4700b.c.'] },

  // Noodles, pasta & instant
  { canonical: 'Maggi', aliases: ['maggie', 'magi', 'magee'] },
  { canonical: 'YiPPee!', aliases: ['yippee', 'yipee', 'yippie', 'yippee!'] },
  { canonical: 'Top Ramen', aliases: ['topramen'] },
  { canonical: 'Nissin', aliases: ['nisin', 'nisiin'] },
  { canonical: 'Wai Wai', aliases: ['waiwai', 'wai-wai'] },
  { canonical: "Ching's", aliases: ['chings', "ching's", 'ching s'] },
  { canonical: 'Knorr', aliases: ['knor', 'knorrr'] },

  // Chocolates, candy & confectionery
  { canonical: 'Cadbury', aliases: ['cadbary', 'cadburry', 'cadbery', 'cadbry', 'cadburys'] },
  { canonical: 'Dairy Milk', aliases: ['dairymilk', 'dairy-milk'] },
  { canonical: 'KitKat', aliases: ['kit kat', 'kit-kat', 'kitkatt'] },
  { canonical: '5 Star', aliases: ['five star', 'fivestar', '5star'] },
  { canonical: 'Munch', aliases: ['munchh'] },
  { canonical: 'Perk', aliases: [], contextOnly: true },
  { canonical: 'Snickers', aliases: ['snikers', 'snicker'] },
  { canonical: 'Mars', aliases: [], contextOnly: true },
  { canonical: 'Ferrero', aliases: ['ferero', 'ferrero'] },
  { canonical: 'Kinder Joy', aliases: ['kinderjoy', 'kinder-joy'] },
  { canonical: 'Kinder', aliases: ['kinderr'] },
  { canonical: 'Milkybar', aliases: ['milky bar', 'milky-bar'] },
  { canonical: 'Bournville', aliases: ['bornville', 'bournvil'] },
  { canonical: 'Hershey\'s', aliases: ['hersheys', "hershey's"] },
  { canonical: 'Nutella', aliases: ['nutela'] },
  { canonical: 'Alpenliebe', aliases: ['alpenlibe', 'alpenleibe'] },
  { canonical: 'Pulse', aliases: [], contextOnly: true },
  { canonical: 'Gems', aliases: [], contextOnly: true },
  { canonical: 'Melody', aliases: [], contextOnly: true },
  { canonical: 'Eclairs', aliases: ['eclair'] },
  { canonical: 'Gone Mad', aliases: ['gonemad'] },
  { canonical: 'Nestle', aliases: ['nestlé', 'nestlee', 'nestel'] },

  // Dairy, ice cream & spreads
  { canonical: 'Amul Kool', aliases: ['amul cool', 'amulkool', 'amulcool'] },
  { canonical: 'Amul Taaza', aliases: ['amultaaza', 'amul taza'] },
  { canonical: 'Amul Gold', aliases: ['amulgold'] },
  { canonical: 'Amul Masti', aliases: ['amulmasti'] },
  { canonical: 'Amul', aliases: ['ammul', 'amull', 'amol'] },
  { canonical: 'Mother Dairy', aliases: ['motherdairy', 'mother-dairy'] },
  { canonical: 'Nandini', aliases: ['nandhini'] },
  { canonical: 'Milky Mist', aliases: ['milkymist'] },
  { canonical: 'Epigamia', aliases: ['epigamiya', 'epigamea'] },
  { canonical: 'Aavin', aliases: ['avin'] },
  { canonical: 'Verka', aliases: ['verkaa'] },
  { canonical: 'Gowardhan', aliases: ['govardhan'] },
  { canonical: "Cavin's", aliases: ['cavins', "cavin's"] },
  { canonical: "Kwality Wall's", aliases: ['kwality walls', 'quality walls', "kwality wall's", 'kwalitywall'] },
  { canonical: 'Vadilal', aliases: ['vadilaal'] },
  { canonical: 'Havmor', aliases: ['havemore', 'havemor'] },
  { canonical: 'Baskin Robbins', aliases: ['baskin-robbins', 'baskinrobbins'] },
  { canonical: 'Cornetto', aliases: ['corneto'] },
  { canonical: 'Pintola', aliases: ['pintolla'] },
  { canonical: 'MyFitness', aliases: ['my fitness', 'myfitness'] },
  { canonical: 'Alpino', aliases: ['alpinoo'] },
  { canonical: 'Sundrop', aliases: ['sun drop'] },
  { canonical: 'Kissan', aliases: ['kisan', 'kissaan'] },
  { canonical: 'Disano', aliases: ['disanoo'] },

  // Cereals, protein & health
  { canonical: 'Saffola', aliases: ['safola', 'saffolla'] },
  { canonical: 'Quaker', aliases: ['quakar', 'quacker'] },
  { canonical: "Kellogg's", aliases: ['kelloggs', 'kellogs', 'keloggs', 'kellogg', "kellogg's"] },
  { canonical: "Bagrry's", aliases: ['bagrrys', 'bagrys', 'baggrys', "bagrry's"] },
  { canonical: 'Yoga Bar', aliases: ['yogabar', 'yoga bar', 'yogabarr'] },
  { canonical: 'RiteBite', aliases: ['rite bite', 'ritebite'] },
  { canonical: 'Max Protein', aliases: ['maxprotein'] },
  { canonical: 'The Whole Truth', aliases: ['whole truth', 'thewholetruth'] },
  { canonical: 'MuscleBlaze', aliases: ['muscle blaze', 'muscleblaze'] },
  { canonical: 'Optimum Nutrition', aliases: ['optimumnutrition'] },
  { canonical: 'Myprotein', aliases: ['my protein', 'myprotein'] },
  { canonical: 'As-It-Is', aliases: ['as it is', 'asitis', 'as-it-is'] },
  { canonical: 'Avvatar', aliases: ['avtar', 'avattar'] },
  { canonical: 'Nakpro', aliases: ['nakproo'] },

  // Drinks, juices, energy & hot beverages
  { canonical: 'Coca-Cola', aliases: ['cocacola', 'coca cola', 'coca-cola'] },
  { canonical: 'Thums Up', aliases: ['thumbs up', 'thumsup', 'thumbsup', 'thums-up'] },
  { canonical: 'Pepsi', aliases: ['pepsee', 'pepsii'] },
  { canonical: 'Sprite', aliases: ['spryte'] },
  { canonical: 'Fanta', aliases: ['fantaa'] },
  { canonical: 'Mirinda', aliases: ['merinda'] },
  { canonical: 'Limca', aliases: ['limka'] },
  { canonical: 'Mountain Dew', aliases: ['mountaindew', 'mtn dew'] },
  { canonical: '7Up', aliases: ['7 up', 'seven up', '7-up'] },
  { canonical: 'Maaza', aliases: ['maza', 'mazaa'] },
  { canonical: 'Frooti', aliases: ['fruti', 'frooty', 'frootee'] },
  { canonical: 'Slice', aliases: [], contextOnly: true },
  { canonical: 'Appy Fizz', aliases: ['appyfizz', 'apy fizz'] },
  { canonical: 'Paper Boat', aliases: ['paperboat'] },
  { canonical: 'Real', aliases: ['réál', 'réal'], contextOnly: true },
  { canonical: 'Tropicana', aliases: ['tropikana', 'tropican'] },
  { canonical: 'B Natural', aliases: ['bnatural', 'b-natural'] },
  { canonical: 'Minute Maid', aliases: ['minutemaid'] },
  { canonical: 'Sting', aliases: ['stingg'] },
  { canonical: 'Red Bull', aliases: ['redbull', 'red-bull'] },
  { canonical: 'Monster', aliases: [], contextOnly: true },
  { canonical: 'Gatorade', aliases: ['gatorad', 'gatoraid'] },
  { canonical: 'Campa', aliases: ['campaa'] },
  { canonical: 'Bournvita', aliases: ['bornvita', 'bournvitta'] },
  { canonical: 'Horlicks', aliases: ['horliks', 'horlick'] },
  { canonical: 'Complan', aliases: ['complann'] },
  { canonical: 'Nescafe', aliases: ['nescafé', 'nescaffee'] },
  { canonical: 'Bru', aliases: [], contextOnly: true },
  { canonical: 'Tang', aliases: [], contextOnly: true },
  { canonical: 'Glucon-D', aliases: ['glucon d', 'glucond'] },

  // Pantry & Indian packaged brands
  { canonical: 'Tata', aliases: ['tataa'] },
  { canonical: 'MTR', aliases: ['mtr'] },
  { canonical: 'Gits', aliases: ['gitz'] },
  { canonical: 'MDH', aliases: ['mdh'] },
  { canonical: 'Everest', aliases: ['everst'] },
  { canonical: 'Patanjali', aliases: ['patanjalee', 'patanjli'] },
  { canonical: 'Dabur', aliases: ['daboor'] },
  { canonical: 'Organic India', aliases: ['organicindia'] },

  // Restaurants & chains
  { canonical: 'KFC', aliases: ['kfc', 'k.f.c.'] },
  { canonical: "Domino's", aliases: ['dominos', "domino's", 'dominoes', 'domino s'] },
  { canonical: 'Pizza Hut', aliases: ['pizzahut'] },
  { canonical: "McDonald's", aliases: ['mcdonalds', "mcdonald's", 'mcd', 'mcdonald'] },
  { canonical: 'Burger King', aliases: ['burgerking'] },
  { canonical: 'Subway', aliases: ['sub way'] },
  { canonical: 'Starbucks', aliases: ['starbuck'] },
  { canonical: 'Wow! Momo', aliases: ['wow momo', 'wowmomo', 'wow! momo'] },
];

export const INDIAN_BRANDS = Object.freeze(
  RAW_INDIAN_BRANDS.map((entry) =>
    Object.freeze({
      canonical: entry.canonical,
      aliases: Object.freeze([...entry.aliases]),
      contextOnly: Boolean(entry.contextOnly),
    })
  )
);

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Build longest-first replacement rules so "Parle-G" matches before "Parle",
// "Amul Kool" before "Amul", "Marie Gold" before "Marie", etc.
const BRAND_REPLACE_MAP = new Map();
for (const entry of INDIAN_BRANDS) {
  const candidates = new Set([entry.canonical.toLowerCase(), ...entry.aliases.map((a) => a.toLowerCase())]);
  for (const term of candidates) {
    if (!term) continue;
    // Skip generic single-word brands when normalizing casing blindly unless matched strictly.
    if (entry.contextOnly && term === entry.canonical.toLowerCase()) {
      continue;
    }
    if (!BRAND_REPLACE_MAP.has(term) || entry.canonical.length > BRAND_REPLACE_MAP.get(term).length) {
      BRAND_REPLACE_MAP.set(term, entry.canonical);
    }
  }
}
const SORTED_BRAND_REPLACE_TERMS = [...BRAND_REPLACE_MAP.keys()].sort((a, b) => b.length - a.length);
const COMBINED_BRAND_REPLACE_RE = SORTED_BRAND_REPLACE_TERMS.length
  ? new RegExp(`(?<![a-z0-9])(?:${SORTED_BRAND_REPLACE_TERMS.map(escapeRegex).join('|')})(?![a-z0-9])`, 'gi')
  : null;

// Known brand detection rules (strictly avoids matching generic English words alone)
const KNOWN_BRAND_TERMS = new Set();
for (const entry of INDIAN_BRANDS) {
  if (entry.contextOnly) continue;
  const terms = new Set([entry.canonical.toLowerCase(), ...entry.aliases.map((a) => a.toLowerCase())]);
  for (const term of terms) {
    if (!term || term.length < 3) continue;
    KNOWN_BRAND_TERMS.add(term);
  }
}
const SORTED_KNOWN_BRAND_TERMS = [...KNOWN_BRAND_TERMS].sort((a, b) => b.length - a.length);
const COMBINED_KNOWN_BRAND_RE = SORTED_KNOWN_BRAND_TERMS.length
  ? new RegExp(`(?<![a-z0-9])(?:${SORTED_KNOWN_BRAND_TERMS.map(escapeRegex).join('|')})(?![a-z0-9])`, 'i')
  : null;

const CONTEXT_BRAND_RE =
  /\b(?:real\s+(?:fruit|juice|mixed|mango|orange|apple|guava|litchi|grape|pineapple|activ|active|cranberry)|mango\s+slice|slice\s+(?:mango|drink|juice)|modern\s+(?:bread|loaf|brown|white|whole)|pulse\s+(?:candy|kachcha|kachha|mango|toffee)|cadbury\s+gems|perk\s+(?:chocolate|bar|wafer)|mars\s+(?:bar|chocolate)|monster\s+(?:energy|drink|ultra)|bru\s+(?:coffee|instant|gold)|tang\s+(?:orange|lemon|mango|drink|powder))\b/i;

const SMALL_WORDS = new Set(['of', 'and', 'with', 'in', 'or', 'the', 'for', 'a', 'an', 'to']);

/**
 * Replaces misspelled or miscased Indian brand tokens with canonical capitalization.
 * @param {unknown} text
 * @returns {string}
 */
export function fixBrandMisspellingsAndCase(text) {
  if (typeof text !== 'string') return '';
  if (!text.trim() || !COMBINED_BRAND_REPLACE_RE) return text;
  COMBINED_BRAND_REPLACE_RE.lastIndex = 0;
  return text.replace(COMBINED_BRAND_REPLACE_RE, (m) => BRAND_REPLACE_MAP.get(m.toLowerCase()) || m);
}

/**
 * Returns true if text contains any recognized Indian packaged or chain brand
 * (or common misspelling). Avoids matching generic English words like "real",
 * "slice", "modern", "pulse", "gems", "mars", "monster", or "perk" out of context.
 * @param {unknown} text
 * @returns {boolean}
 */
export function hasKnownBrand(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  if (CONTEXT_BRAND_RE.test(text)) return true;
  return COMBINED_KNOWN_BRAND_RE ? COMBINED_KNOWN_BRAND_RE.test(text) : false;
}

function titleWord(word, index) {
  if (!word) return '';
  const lower = word.toLowerCase();
  if (index > 0 && SMALL_WORDS.has(lower)) {
    return lower;
  }
  if (/^\d/.test(word)) {
    return word;
  }
  if (/^[A-Z]{2,4}$/.test(word)) {
    return word;
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Title-cases a packaged/branded product name cleanly (keeping small connector
 * words lowercase after word 0) and restores canonical brand capitalization.
 * @param {unknown} text
 * @returns {string}
 */
export function titleCaseProductName(text) {
  if (typeof text !== 'string') return '';
  let name = text.trim().replace(/\s+/g, ' ');
  if (!name) return '';

  // Fix glued "&seek" / "&amp;" spacing
  name = name.replace(/&amp;/gi, '&').replace(/\s*&\s*/g, ' & ');

  // Normalize words to Title Case while preserving short uppercase acronyms
  const words = name.split(' ');
  name = words
    .map((word, wIdx) =>
      word
        .split('-')
        .map((sub, sIdx) => titleWord(sub, wIdx === 0 && sIdx === 0 ? 0 : wIdx + sIdx))
        .join('-')
    )
    .join(' ');

  return fixBrandMisspellingsAndCase(name).replace(/\s+/g, ' ').trim();
}

const SUB_BRAND_PATTERNS = [
  'Parle-G',
  'Marie Gold',
  'Good Day',
  'Hide & Seek',
  'Jim Jam',
  'Dark Fantasy',
  'Milk Bikis',
  'Little Hearts',
  'Bourbon',
  'Oreo',
  'Monaco',
  'Krackjack',
  '50-50',
  'Toastea',
  'Dairy Milk',
  'KitKat',
  '5 Star',
  'Munch',
  'Perk',
  'Snickers',
  'Milkybar',
  'Bournville',
  'Kinder Joy',
  'Maggi',
  'YiPPee!',
  'Top Ramen',
  'Wai Wai',
  'Cup Noodles',
  "Lay's",
  'Kurkure',
  'Bingo',
  'Balaji',
  'Uncle Chipps',
  'Too Yumm',
  'Doritos',
  'Pringles',
  'Cheetos',
  'Cruncho',
  'Amul Kool',
  'Amul Taaza',
  'Amul Gold',
  'Amul Masti',
  'Thums Up',
  'Coca-Cola',
  'Pepsi',
  'Sprite',
  'Fanta',
  'Mirinda',
  'Limca',
  'Mountain Dew',
  '7Up',
  'Maaza',
  'Frooti',
  'Appy Fizz',
  'Paper Boat',
  'Tropicana',
  'B Natural',
  'Red Bull',
  'Sting',
  'Monster',
  'Gatorade',
  'Cornetto',
  'Max Protein',
  'Yoga Bar',
  'The Whole Truth',
  'MuscleBlaze',
  'Optimum Nutrition',
  'Myprotein',
  'As-It-Is',
  'Avvatar',
  'Nakpro',
  'Pintola',
  'MyFitness',
  'Sundrop',
  'Alpino',
  'Kissan',
  'Disano',
  'Gone Mad',
  'Act II',
  '4700BC',
];

const PARENT_BRAND_STRIP_RE = /^(?:britannia|parle|cadbury|nestle|sunfeast|itc|pepsico|coca-cola|ritebite)\s+/i;

const CATEGORY_REDUNDANT_WORDS = Object.freeze({
  biscuits: /\b(?:original|gluco|glucose|biscuits?|cookies?|creme|cream|treat|bakery|snack|snacks|butter|cashew|chocolate\s+chip|vanilla|choco)\b/gi,
  chips: /\b(?:potato\s+chips?|potato\s+crisps?|chips?|crisps?|wafers?|classic\s+salted|salted|masala\s+munch|mad\s+angles|namkeen|snacks?)\b/gi,
  noodles: /\b(?:2[- ]?minute|two[- ]?minute|instant|masala|magic\s+masala|noodles?|ramen)\b/gi,
  chocolate: /\b(?:milk\s+chocolate|chocolate\s+bars?|chocolate|wafer\s+bar|bar|bars|creamy)\b/gi,
  cold_drink: /\b(?:soft\s+drinks?|cold\s+drinks?|aerated|carbonated|beverage|drink|pet|bottle|can)\b/gi,
  juice: /\b(?:fruit\s+juice|fruit\s+drink|mixed\s+fruit|juice|drink|nectar|tetra)\b/gi,
  namkeen: /\b(?:namkeen|snacks?|savou?ry|traditional)\b/gi,
  bread: /\b(?:sliced|loaf|bread|toast)\b/gi,
  milk: /\b(?:toned|double\s+toned|full\s+cream|homogeni[sz]ed|uht|milk|tetra|pack|pouch)\b/gi,
  curd: /\b(?:fresh|thick|set|dahi|curd|yogurt|yoghurt)\b/gi,
  ice_cream: /\b(?:ice\s+cream|frozen\s+dessert|cup|tub|bar)\b/gi,
  cake: /\b(?:slice|sliced|sponge|cake|cakes|bar)\b/gi,
  protein: /\b(?:protein\s+bars?|energy\s+bars?|nutrition\s+bars?|whey\s+protein|isolate|protein|powder|bar|bars)\b/gi,
  protein_bar: /\b(?:protein\s+bars?|energy\s+bars?|nutrition\s+bars?|protein|bar|bars)\b/gi,
  whey: /\b(?:whey\s+protein|gold\s+standard|impact|raw|isolate|concentrate|protein|powder|whey)\b/gi,
  peanut_butter: /\b(?:peanut\s+butter|creamy|crunchy|natural|unsweetened|classic|spread)\b/gi,
  cereal: /\b(?:breakfast|cereal|original)\b/gi,
  energy_drink: /\b(?:energy\s+drink|energy|drink|can)\b/gi,
  rusk: /\b(?:toast|suji|sooji|milk|atta|rusks?|tea\s+rusk)\b/gi,
  wafers: /\b(?:wafer\s+rolls?|wafers?|cream|filled)\b/gi,
  candy: /\b(?:candy|candies|toffee|sugar\s+boiled|confectionery)\b/gi,
  popcorn: /\b(?:instant|popcorn|act\s+ii\s+instant)\b/gi,
});

/**
 * Produces a concise display label for "Which ones?" buttons by dropping
 * redundant category words and parent brands when a famous sub-brand is present.
 * E.g. ("Britannia Good Day Butter Cookies", "biscuits") -> "Good Day"
 *      ("Britannia Treat Jim Jam", "biscuits") -> "Jim Jam"
 *      ("Parle-G Original Gluco Biscuits", "biscuits") -> "Parle-G"
 * @param {object | string} productOrName
 * @param {string} [category]
 * @returns {string}
 */
export function shortenChoiceLabel(productOrName, category = '') {
  const rawName =
    typeof productOrName === 'string'
      ? productOrName
      : productOrName?.displayName || productOrName?.name || '';
  const fallback = String(rawName || '').trim();
  if (!fallback) return '';

  const fixed = fixBrandMisspellingsAndCase(fallback);
  const normCat = String(category || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  // If the product matches a well-known sub-brand for biscuits/chips/noodles/chocolate/etc.,
  // return the clean sub-brand directly.
  if (
    normCat === 'biscuits' ||
    normCat === 'chips' ||
    normCat === 'noodles' ||
    normCat === 'chocolate' ||
    normCat === 'cold_drink' ||
    normCat === 'energy_drink' ||
    normCat === 'protein_bar' ||
    normCat === 'peanut_butter'
  ) {
    const fixedLower = fixed.toLowerCase();
    for (const sub of SUB_BRAND_PATTERNS) {
      const re = new RegExp(`(?<![a-z0-9])${escapeRegex(sub.toLowerCase())}(?![a-z0-9])`, 'i');
      if (re.test(fixedLower)) {
        // Keep qualifier when parent alone isn't distinct (e.g. "Amul Kool" vs "Amul")
        if (sub === 'Balaji' && normCat === 'chips') return 'Balaji';
        return sub;
      }
    }
  }

  let shortened = fixed;
  // Strip redundant parent brand only if at least one word remains.
  const withoutParent = shortened.replace(PARENT_BRAND_STRIP_RE, '').trim();
  if (withoutParent.length >= 3) {
    shortened = withoutParent;
  }

  const catRe = CATEGORY_REDUNDANT_WORDS[normCat];
  if (catRe) {
    const stripped = shortened
      .replace(catRe, ' ')
      .replace(/[-–,/]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped.length >= 2) {
      shortened = stripped;
    }
  }

  shortened = titleCaseProductName(shortened);
  return shortened || fallback;
}
