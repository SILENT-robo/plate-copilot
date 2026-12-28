/**
 * Pure code guard that decides whether a photo item found strictly from the
 * image may adopt a menu dish name proposed by Stage 2 (PORTION).
 *
 * Ingredient vocabulary is built dynamically from data/dishes.csv (DISH_ROWS)
 * and data/dishMatch.js (normalizeDishPhoneticKey / cleanDishName), enriched
 * with Hindi, regional, English, and Devanagari aliases.
 */

import { DISH_ROWS, cleanDishName } from '../../data/dishesTable.js';
import { normalizeDishPhoneticKey } from '../../data/dishMatch.js';

const GENERIC_NON_INGREDIENT_TOKENS = new Set([
  'sabzi', 'sabji', 'subzi', 'subji', 'curry', 'gravy', 'masala', 'dry', 'fry',
  'fried', 'plain', 'tadka', 'tarka', 'veg', 'vegetable', 'vegetables', 'veggie',
  'mix', 'mixed', 'poriyal', 'thoran', 'kootu', 'hariyali', 'makhani', 'makhni',
  'butter', 'shahi', 'kadai', 'kadhai', 'karahi', 'korma', 'kurma', 'bharta',
  'bhurji', 'do', 'pyaza', 'pyaaza', 'tikka', 'kofta', 'manchurian', 'steamed',
  'boiled', 'roasted', 'baked', 'grilled', 'cooked', 'spicy', 'mild', 'sweet',
  'sour', 'hot', 'cold', 'iced', 'style', 'home', 'special', 'simple', 'fresh',
  'raw', 'ripe', 'crispy', 'creamy', 'thick', 'thin', 'rich', 'with', 'and',
  'aur', 'ki', 'ka', 'ke', 'in', 'of', 'the', 'a', 'an', 'on', 'side',
  'yellow', 'red', 'green', 'white', 'black', 'brown', 'golden', 'orange',
  'purple', 'magenta', 'pink', 'beige', 'pale', 'dark', 'light', 'bright',
  'dish', 'item', 'bowl', 'katori', 'plate', 'piece', 'pieces', 'slice', 'slices',
  'cup', 'glass', 'tbsp', 'handful', 'serving', 'soup', 'sauce', 'dip', 'spread',
  'tawa', 'tandoori', 'punjabi', 'kashmiri', 'south', 'north', 'indian', 'chinese',
  'continental', 'desi', 'masaledar', 'rasedar', 'sukha', 'sukhi', 'bharwa',
  'tala', 'layered', 'stuffed', 'triangle', 'round', 'flat', 'whole', 'small',
  'big', 'mini', 'diced', 'grated', 'chopped', 'sliced', 'shredded', 'crushed',
  'mashed', 'scrambled', 'processed', 'toned', 'warm', 'salted', 'unsalted',
  'amul', 'table', 'instant', 'filter', 'club', 'hakka', 'schezwan', 'ven',
  'khara', 'khaman', 'motichoor', 'navratan', 'jalfrezi', 'panchmel', 'hyderabadi',
]);

// Canonical ingredient ID -> aliases (English, Hindi, regional, Devanagari)
const CANONICAL_INGREDIENT_ALIASES = Object.freeze({
  beetroot: ['beetroot', 'beet', 'beets', 'chukandar', 'chukander', 'चुकंदर'],
  lobia: ['lobia', 'lobiya', 'chawli', 'chavali', 'rongi', 'raungi', 'cowpea', 'cowpeas', 'black eyed pea', 'black eyed peas', 'black eyed bean', 'black eyed beans', 'लोबिया'],
  paneer: ['paneer', 'panir', 'panner', 'cottage cheese', 'पनीर'],
  chicken: ['chicken', 'murgh', 'murg', 'murgah', 'चिकन', 'मुर्ग'],
  egg: ['egg', 'eggs', 'anda', 'ande', 'omelette', 'omelet', 'अंडा', 'अंडे'],
  fish: ['fish', 'machli', 'machhli', 'machhi', 'मछली'],
  mutton: ['mutton', 'lamb', 'goat', 'gosht', 'keema', 'मटन'],
  prawn: ['prawn', 'prawns', 'shrimp', 'jhinga', 'झींगा'],
  aloo: ['aloo', 'alu', 'aaloo', 'aalu', 'potato', 'potatoes', 'batata', 'आलू'],
  bhindi: ['bhindi', 'bhendi', 'okra', 'ladyfinger', 'lady finger', 'ladies finger', 'भिंडी'],
  gobi: ['gobi', 'gobhi', 'cauliflower', 'phool gobhi', 'phool gobi', 'गोभी', 'फूलगोभी'],
  cabbage: ['cabbage', 'patta gobhi', 'patta gobi', 'band gobhi', 'bandh gobhi', 'पत्ता गोभी'],
  matar: ['matar', 'mutter', 'mattar', 'pea', 'peas', 'green pea', 'green peas', 'मटर'],
  palak: ['palak', 'paalak', 'spinach', 'saag', 'sag', 'पालक', 'साग'],
  baingan: ['baingan', 'baigan', 'bengan', 'brinjal', 'eggplant', 'aubergine', 'बैंगन'],
  lauki: ['lauki', 'loki', 'ghiya', 'ghia', 'doodhi', 'dudhi', 'bottle gourd', 'लौकी', 'घीया'],
  turai: ['turai', 'tori', 'torai', 'ridge gourd', 'तुरई', 'तोरी'],
  karela: ['karela', 'bitter gourd', 'bitter melon', 'करेला'],
  tinda: ['tinda', 'apple gourd', 'round gourd', 'टिंडा'],
  parwal: ['parwal', 'parval', 'pointed gourd', 'परवल'],
  beans: ['bean', 'beans', 'french bean', 'french beans', 'green bean', 'green beans', 'sem', 'cluster beans', 'gawar'],
  carrot: ['carrot', 'carrots', 'gajar', 'gaajar', 'गाजर'],
  kathal: ['kathal', 'jackfruit', 'कटहल'],
  mushroom: ['mushroom', 'mushrooms', 'मशरूम'],
  soya: ['soya', 'soy', 'soybean', 'soyabean', 'nutrela', 'soya chunk', 'soya chunks', 'सोया'],
  methi: ['methi', 'fenugreek', 'मेथी'],
  capsicum: ['capsicum', 'shimla mirch', 'shimla', 'bell pepper', 'शिमला मिर्च'],
  rajma: ['rajma', 'rajmah', 'raajma', 'kidney bean', 'kidney beans', 'राजमा'],
  chole: ['chole', 'chhole', 'chana', 'channa', 'kabuli chana', 'chickpea', 'chickpeas', 'छोले', 'चना'],
  dal: ['dal', 'daal', 'dhal', 'lentil', 'lentils', 'दाल'],
  moong: ['moong', 'mung', 'मूंग'],
  masoor: ['masoor', 'masur', 'मसूर'],
  toor: ['toor', 'arhar', 'tuvar', 'अरहर', 'तूर'],
  urad: ['urad', 'udad', 'उड़द'],
  corn: ['corn', 'makka', 'makai', 'sweet corn', 'bhutta', 'मक्का'],
  pumpkin: ['pumpkin', 'kaddu', 'sitaphal', 'कद्दू'],
  radish: ['radish', 'mooli', 'muli', 'मूली'],
  cucumber: ['cucumber', 'kheera', 'khira', 'kakdi', 'खीरा'],
  tomato: ['tomato', 'tamatar', 'टमाटर'],
  onion: ['onion', 'pyaz', 'pyaaz', 'kanda', 'प्याज'],
  rice: ['rice', 'chawal', 'chaawal', 'pulao', 'pulav', 'biryani', 'khichdi', 'चावल'],
  roti: ['chapati', 'roti', 'phulka', 'fulka', 'paratha', 'naan', 'kulcha', 'puri', 'poori', 'bhakri', 'bhatura', 'thepla', 'bread', 'toast', 'pav', 'pao', 'रोटी', 'चपाती', 'पराठा'],
  curd: ['curd', 'dahi', 'yogurt', 'yoghurt', 'raita', 'दही', 'रायता'],
  milk: ['milk', 'doodh', 'दूध'],
  cheese: ['cheese', 'cheez', 'चीज़'],
  banana: ['banana', 'bananas', 'kela', 'केला'],
  apple: ['apple', 'seb', 'सेब'],
  mango: ['mango', 'aam', 'आम'],
  peanut: ['peanut', 'peanuts', 'moongfali', 'singdana', 'मूंगफली'],
  coconut: ['coconut', 'nariyal', 'नारियल'],
  mint: ['mint', 'pudina', 'पुदीना'],
  tamarind: ['tamarind', 'imli', 'इमली'],
  lemon: ['lemon', 'lime', 'nimbu', 'नींबू'],
  poha: ['poha', 'pohe', 'flattened rice', 'पोहा'],
  upma: ['upma', 'uppma', 'उत्तमा', 'उपमा'],
  idli: ['idli', 'idly', 'इडली'],
  dosa: ['dosa', 'dosai', 'डोसा'],
  vada: ['vada', 'wada', 'बड़ा', 'वड़ा'],
  uttapam: ['uttapam', 'uthappam', 'उत्तपम'],
  samosa: ['samosa', 'समोसा'],
  kachori: ['kachori', 'कचौरी'],
  pakora: ['pakora', 'pakoda', 'bhajiya', 'पकोड़ा'],
  jalebi: ['jalebi', 'jilebi', 'जलेबी'],
  gulab_jamun: ['gulab jamun', 'gulab jamoon', 'गुलाब जामुन'],
  rasgulla: ['rasgulla', 'rosogolla', 'रसगुल्ला'],
  laddu: ['laddu', 'ladoo', 'laddoo', 'लड्डू'],
  kheer: ['kheer', 'payasam', 'खीर'],
  halwa: ['halwa', 'sheera', 'हलवा'],
  maggi: ['maggi', 'noodles', 'chowmein', 'hakka noodles'],
  pasta: ['pasta', 'macaroni'],
  papad: ['papad', 'papadum', 'पापड़'],
  fryums: ['fryum', 'fryums', 'farfar'],
  salad: ['salad', 'kachumber', 'सलाद'],
  besan: ['besan', 'gram flour', 'बेसन'],
  suji: ['suji', 'sooji', 'rava', 'semolina', 'सूजी'],
  daliya: ['daliya', 'dalia', 'broken wheat', 'दलिया'],
  oats: ['oats', 'oat'],
  sprouts: ['sprout', 'sprouts', 'अंकुरित'],
});

const ANIMAL_PROTEIN_INGS = new Set(['chicken', 'egg', 'fish', 'mutton', 'prawn']);

// Build lookup map from alias/phonetic token -> canonical ingredient ID,
// enriched with every distinct ingredient token appearing in data/dishes.csv (DISH_ROWS).
const ALIAS_TO_CANONICAL = new Map();
const PHRASES_SORTED = [];

function registerAlias(rawAlias, canonicalId) {
  const cleaned = cleanDishName(rawAlias);
  if (!cleaned) return;
  if (!ALIAS_TO_CANONICAL.has(cleaned)) {
    ALIAS_TO_CANONICAL.set(cleaned, canonicalId);
    if (cleaned.includes(' ')) {
      PHRASES_SORTED.push([cleaned, canonicalId]);
    }
  }
  const phonetic = normalizeDishPhoneticKey(rawAlias);
  if (phonetic && !ALIAS_TO_CANONICAL.has(phonetic)) {
    ALIAS_TO_CANONICAL.set(phonetic, canonicalId);
    if (phonetic.includes(' ')) {
      PHRASES_SORTED.push([phonetic, canonicalId]);
    }
  }
}

for (const [canonicalId, aliases] of Object.entries(CANONICAL_INGREDIENT_ALIASES)) {
  registerAlias(canonicalId.replace(/_/g, ' '), canonicalId);
  for (const alias of aliases) {
    registerAlias(alias, canonicalId);
  }
}

// Dynamically fold in tokens from data/dishes.csv (via DISH_ROWS) so every
// dish in the table contributes English/Hindi ingredient vocabulary.
for (const row of DISH_ROWS) {
  const sources = [row.dish, ...(row.otherNames || [])];
  for (const src of sources) {
    const cleaned = cleanDishName(src);
    if (!cleaned) continue;
    for (const tok of cleaned.split(' ')) {
      if (!tok || tok.length < 3 || GENERIC_NON_INGREDIENT_TOKENS.has(tok)) continue;
      if (ALIAS_TO_CANONICAL.has(tok)) continue;
      const phon = normalizeDishPhoneticKey(tok);
      if (ALIAS_TO_CANONICAL.has(phon)) {
        ALIAS_TO_CANONICAL.set(tok, ALIAS_TO_CANONICAL.get(phon));
      } else if (!GENERIC_NON_INGREDIENT_TOKENS.has(phon)) {
        ALIAS_TO_CANONICAL.set(tok, phon || tok);
        if (phon && !ALIAS_TO_CANONICAL.has(phon)) {
          ALIAS_TO_CANONICAL.set(phon, phon);
        }
      }
    }
  }
}

PHRASES_SORTED.sort((a, b) => b[0].length - a[0].length);

// Specific sub-ingredients that should NOT count as the vague "dal" generic
const SPECIFIC_DAL_INGS = new Set(['moong', 'masoor', 'toor', 'urad', 'rajma', 'chole', 'lobia']);

/**
 * Extract canonical main ingredient IDs from a dish name.
 * Generic preparation/kind words (sabzi, curry, dry, hariyali, poriyal, etc.) are excluded.
 * @param {string} name
 * @returns {Set<string>}
 */
export function extractMainIngredients(name) {
  const cleaned = cleanDishName(name);
  const phonetic = normalizeDishPhoneticKey(name);
  const found = new Set();
  if (!cleaned) return found;

  let workingClean = ` ${cleaned} `;
  let workingPhon = ` ${phonetic} `;

  for (const [phrase, canonicalId] of PHRASES_SORTED) {
    const needle = ` ${phrase} `;
    if (workingClean.includes(needle)) {
      found.add(canonicalId);
      workingClean = workingClean.replaceAll(needle, ' ');
    } else if (workingPhon.includes(needle)) {
      found.add(canonicalId);
      workingPhon = workingPhon.replaceAll(needle, ' ');
    }
  }

  for (const tok of workingClean.trim().split(/\s+/)) {
    if (!tok || GENERIC_NON_INGREDIENT_TOKENS.has(tok)) continue;
    if (ALIAS_TO_CANONICAL.has(tok)) {
      found.add(ALIAS_TO_CANONICAL.get(tok));
      continue;
    }
    const phon = normalizeDishPhoneticKey(tok);
    if (phon && !GENERIC_NON_INGREDIENT_TOKENS.has(phon) && ALIAS_TO_CANONICAL.has(phon)) {
      found.add(ALIAS_TO_CANONICAL.get(phon));
    }
  }

  // Drop generic container/staple tokens that are really dish kinds when vague:
  // "dal", "rice", "roti", "salad", "curd" stay only if the caller checks specifics;
  // for vague-name matching we also treat standalone "dal"/"sabzi"/"curry"/"gravy" as vague.
  if (found.size === 1 && found.has('dal')) {
    found.delete('dal');
  }
  if (found.size > 1 && found.has('dal') && [...found].some((i) => SPECIFIC_DAL_INGS.has(i))) {
    found.delete('dal');
  }
  // Treat "aloo bhindi" / "bhindi masala" cleanly; avoid conflating "patta" with anything else.
  if (found.has('cabbage') && found.has('gobi')) {
    found.delete('gobi');
  }
  // Remove standalone colour/modifier words that leaked through
  found.delete('yellow');
  found.delete('red');
  found.delete('green');
  found.delete('brown');
  found.delete('white');
  found.delete('black');
  found.delete('patta');
  found.delete('band');
  found.delete('phool');
  found.delete('kali');
  found.delete('kaali');
  found.delete('hara');
  found.delete('hari');
  found.delete('lal');
  found.delete('peela');
  found.delete('peeli');
  found.delete('safed');

  return found;
}

const VAGUE_CORE_RE =
  /^(?:(?:veg|vegetable|mixed|mix|dry|wet|gravy|plain|yellow|red|green|brown|white|black|spicy|indian|homestyle|mess|hostel|cooked|fried|steamed|boiled|diced|grated|masala|tadka)\s+)*(?:sab[zj]i|sub[zj]i|curry|gravy|dal|daal|dhal|lentils?|rice|chawal|roti|bread|flatbread|sweet|dessert|salad|raita|chutney|snack|dish|item|food)(?:\s+(?:dry|gravy|curry|sab[zj]i|sub[zj]i|masala|fry|dish|bowl))?$/i;

/**
 * Returns true if the dish name is vague/generic (e.g. "sabzi", "curry", "gravy", "dal").
 * @param {string} name
 * @returns {boolean}
 */
export function isVagueDishName(name) {
  const cleaned = cleanDishName(name);
  if (!cleaned) return false;
  return VAGUE_CORE_RE.test(cleaned);
}

const ROTI_KIND_RE = /\b(chapat+i|roti|phulka|fulka|parath?a|naan|kulcha|puri|poori|bhakri|bhatura|thepla|bread|toast|flatbread|रोटी|चपाती|पराठा|नान)\b/i;
const RICE_KIND_RE = /\b(rice|chawal|pulao|pulav|biryani|khichdi|चावल|पुलाव|बिरयानी|खिचड़ी)\b/i;
const DAL_KIND_RE = /\b(dal|daal|dhal|lentils?|sambh?ar|rasam|kadhi|दाल|सांभर|रसम|कढ़ी)\b/i;
const DRY_KIND_RE = /\b(dry|sukha|sukhi|poriyal|thoran|bhujiya|fry|roasted|grated|stir\s*fry|diced|bharta|bhurji|tikka|jeera)\b/i;
const GRAVY_KIND_RE = /\b(curry|gravy|rasedar|saucy|sauce|makhani|korma|kurma|butter\s+masala|kadai|do\s+pyaza|shahi|watery|soup|wet|तरी|करी|ग्रेवी)\b/i;
const SABZI_KIND_RE = /\b(sab[zj]i|sub[zj]i|bhaji|vegetable|veggie|masala|सब्जी|सब्ज़ी)\b/i;
const SALAD_KIND_RE = /\b(salad|kachumber|सलाद)\b/i;
const DAIRY_SIDE_KIND_RE = /\b(curd|dahi|yogurt|yoghurt|raita|दही|रायता)\b/i;
const SWEET_KIND_RE = /\b(jalebi|gulab\s+jamun|rasgulla|lad+oo|laddu|barfi|peda|kheer|halwa|payasam|custard|ice\s+cream|sweet|dessert|जलेबी|खीर|हलवा|लड्डू)\b/i;
const CONDIMENT_KIND_RE = /\b(chutney|chatni|pickle|achaa?r|ketchup|jam|spread|dip|podi)\b/i;
const DRINK_KIND_RE = /\b(tea|chai|coffee|milk|lassi|chaas|buttermilk|juice|shake|lemonade|shikanji|nimbu\s+pani)\b/i;
const SNACK_KIND_RE = /\b(samosa|kachori|pakor[ae]|pakoda|vada|idli|dosa|uttapam|roll|wrap|sandwich|burger|cutlet|tikki|momo|momos|papad|fryums?|bhel|poha|upma|dhokla|chowmein|noodles|maggi|pasta)\b/i;

/**
 * Classify a dish into a coarse food kind using its name and optional appearance.
 * @param {string} name
 * @param {string} [appearance]
 * @returns {string}
 */
export function classifyDishKind(name, appearance = '') {
  const cleaned = cleanDishName(name);
  const app = cleanDishName(appearance);
  if (!cleaned) return 'unknown';

  if (CONDIMENT_KIND_RE.test(cleaned)) return 'condiment';
  if (SWEET_KIND_RE.test(cleaned)) return 'sweet';
  if (DRINK_KIND_RE.test(cleaned)) return 'drink';
  if (SALAD_KIND_RE.test(cleaned)) return 'salad';
  if (DAIRY_SIDE_KIND_RE.test(cleaned)) return 'dairy_side';
  if (ROTI_KIND_RE.test(cleaned) && !GRAVY_KIND_RE.test(cleaned)) return 'roti_bread';
  if (RICE_KIND_RE.test(cleaned)) return 'rice';
  if (DAL_KIND_RE.test(cleaned) && !SNACK_KIND_RE.test(cleaned)) return 'dal';
  if (SNACK_KIND_RE.test(cleaned)) return 'snack';

  if (DRY_KIND_RE.test(cleaned) && !GRAVY_KIND_RE.test(cleaned)) return 'dry_sabzi';
  if (GRAVY_KIND_RE.test(cleaned) && !DRY_KIND_RE.test(cleaned)) return 'gravy';

  if (SABZI_KIND_RE.test(cleaned) || extractMainIngredients(cleaned).size > 0) {
    if (app) {
      if (DRY_KIND_RE.test(app) && !GRAVY_KIND_RE.test(app)) return 'dry_sabzi';
      if (GRAVY_KIND_RE.test(app) && !DRY_KIND_RE.test(app)) return 'gravy';
    }
    return 'sabzi_unspecified';
  }

  return 'unknown';
}

function areKindsCompatible(foundKind, menuKind) {
  if (foundKind === menuKind) return true;
  if (foundKind === 'unknown' || menuKind === 'unknown') return true;
  const sabziFamily = new Set(['dry_sabzi', 'gravy', 'sabzi_unspecified']);
  if (sabziFamily.has(foundKind) && sabziFamily.has(menuKind)) {
    // dry sabzi and gravy are DIFFERENT kinds
    if (
      (foundKind === 'dry_sabzi' && menuKind === 'gravy') ||
      (foundKind === 'gravy' && menuKind === 'dry_sabzi')
    ) {
      return false;
    }
    return true;
  }
  return false;
}

const COLOUR_WORD_FAMILIES = [
  ['red_magenta', /\b(red|magenta|crimson|beetroot|maroon|pink|pinkish|purple|purplish|lal|लाल|चुकंदर)\b/i],
  ['green', /\b(green|greenish|herb|leafy|hariyali|hara|hari|palak|spinach|saag|mint|pudina|bhindi|हरा|हरी|पालक|साग)\b/i],
  ['yellow_orange', /\b(yellow|yellowish|golden|turmeric|haldi|amber|orange|saffron|peela|peeli|पीला|पीली)\b/i],
  ['brown_beige', /\b(brown|brownish|beige|tan|dark|black|charred|speckled|cream|bhura|kaali|kali)\b/i],
  ['white_cream', /\b(white|whitish|milky|off\s*white|ivory|pale\s+white|safed|सफेद)\b/i],
];

// Typical colour families of common Indian dishes (used when the menu dish name
// itself does not carry an explicit colour word).
const DISH_COLOUR_HINTS = [
  { re: /\b(beetroot|beet|chukandar|चुकंदर)\b/i, colours: ['red_magenta'] },
  { re: /\b(lobia|lobiya|chawli|rongi|black\s+eyed|cowpea|rajma|kala\s+chana|chole|chana|dal\s+makhani|kaali\s+dal|black\s+dal|masoor|लोबिया|राजमा|छोले)\b/i, colours: ['brown_beige'] },
  { re: /\b(yellow\s+dal|dal\s+tadka|dal\s+fry|arhar|toor|moong\s+dal|kadhi|sambar|jalebi|aloo\s+gobi|aloo\s+gobhi|jeera\s+aloo|poha|upma|besan)\b/i, colours: ['yellow_orange'] },
  { re: /\b(paneer\s+hariyali|palak|saag|hara\s+bhara|green\s+chutney|mint\s+chutney|pudina|bhindi|methi)\b/i, colours: ['green'] },
  { re: /\b(steamed\s+rice|plain\s+rice|white\s+rice|curd|dahi|yogurt|idli|rasgulla|milk)\b/i, colours: ['white_cream'] },
  { re: /\b(butter\s+chicken|murgh\s+makhani|paneer\s+butter|paneer\s+makhani|shahi\s+paneer|tikka\s+masala|dum\s+aloo|tomato)\b/i, colours: ['yellow_orange', 'red_magenta'] },
];

/**
 * Extract coarse colour families visible from a dish name and optional appearance.
 * @param {string} name
 * @param {string} [appearance]
 * @returns {Set<string>}
 */
export function extractColourFamilies(name, appearance = '') {
  const colours = new Set();
  const text = `${cleanDishName(name)} ${cleanDishName(appearance)}`.trim();
  if (!text) return colours;

  for (const [family, re] of COLOUR_WORD_FAMILIES) {
    if (re.test(text)) {
      colours.add(family);
    }
  }
  for (const entry of DISH_COLOUR_HINTS) {
    if (entry.re.test(text)) {
      for (const c of entry.colours) {
        colours.add(c);
      }
    }
  }
  return colours;
}

function coloursAgree(foundColours, menuColours) {
  if (foundColours.size === 0 || menuColours.size === 0) return true;
  for (const c of foundColours) {
    if (menuColours.has(c)) return true;
  }
  return false;
}

/**
 * Decide whether a photo-found item (`foundName`) may adopt a proposed menu name (`menuMatch`).
 * Pure code: never uses a model.
 * @param {{ foundName: string, menuMatch: string, appearance?: string }} params
 * @returns {{ allow: boolean, reason: string }}
 */
export function canUseMenuName({ foundName, menuMatch, appearance = '' } = {}) {
  const cleanFound = cleanDishName(foundName);
  const cleanMenu = cleanDishName(menuMatch);
  if (!cleanFound || !cleanMenu) {
    return { allow: false, reason: 'missing_name' };
  }

  // Exact match (or phonetic match) is trivially safe
  if (cleanFound === cleanMenu || normalizeDishPhoneticKey(cleanFound) === normalizeDishPhoneticKey(cleanMenu)) {
    return { allow: true, reason: 'exact_match' };
  }

  const foundKind = classifyDishKind(foundName, appearance);
  const menuKind = classifyDishKind(menuMatch);
  if (!areKindsCompatible(foundKind, menuKind)) {
    return { allow: false, reason: `kind_mismatch:${foundKind}!=${menuKind}` };
  }

  const foundIngs = extractMainIngredients(foundName);
  const menuIngs = extractMainIngredients(menuMatch);
  const foundColours = extractColourFamilies(foundName, appearance);
  const menuColours = extractColourFamilies(menuMatch);

  // Never swap animal protein into a dish that didn't look like one
  for (const animal of ANIMAL_PROTEIN_INGS) {
    if (menuIngs.has(animal) && !foundIngs.has(animal)) {
      return { allow: false, reason: `animal_protein_mismatch:${animal}` };
    }
  }

  if (foundIngs.size > 0) {
    if (menuIngs.size === 0) {
      return { allow: false, reason: 'menu_too_vague' };
    }
    for (const ing of foundIngs) {
      if (!menuIngs.has(ing)) {
        return { allow: false, reason: `ingredient_mismatch:${ing}` };
      }
    }
    // Check explicit dish-level colour contradiction (e.g. orange gravy vs green hariyali)
    if (!coloursAgree(foundColours, menuColours)) {
      return { allow: false, reason: 'colour_mismatch' };
    }
    return { allow: true, reason: 'ingredient_match' };
  }

  // Vague found name (e.g. "sabzi", "curry", "gravy", "dal"):
  // allow only when it truly is vague, kind agrees (checked above), and colour agrees.
  if (!isVagueDishName(foundName)) {
    return { allow: false, reason: 'unrecognized_specific_name' };
  }
  if (!coloursAgree(foundColours, menuColours)) {
    return { allow: false, reason: 'colour_mismatch' };
  }
  return { allow: true, reason: 'vague_match' };
}

function mergeAlternativesList(itemName, existingAlts, extras = []) {
  const seen = new Set();
  const baseKey = cleanDishName(itemName);
  if (baseKey) seen.add(baseKey);
  const out = [];
  for (const raw of [...(Array.isArray(existingAlts) ? existingAlts : []), ...extras]) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = cleanDishName(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 3) break;
  }
  return out;
}

function areDishNamesEquivalent(a, b) {
  const ca = cleanDishName(a);
  const cb = cleanDishName(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const pa = normalizeDishPhoneticKey(a);
  const pb = normalizeDishPhoneticKey(b);
  return Boolean(pa && pb && pa === pb);
}

const COMPATIBLE_MENU_KINDS = new Set(['dry_sabzi', 'gravy', 'sabzi_unspecified', 'dal']);

function findSameKindMenuDisagreement(itemName, appearance, hints = [], alreadyMatchedNames = new Set()) {
  if (!Array.isArray(hints) || hints.length === 0) return null;
  const itemKind = classifyDishKind(itemName, appearance);
  if (!COMPATIBLE_MENU_KINDS.has(itemKind)) return null;
  for (const h of hints) {
    if (typeof h !== 'string' || !h.trim()) continue;
    const trimmed = h.trim();
    const hKey = cleanDishName(trimmed);
    if (!hKey || alreadyMatchedNames.has(hKey)) continue;
    if (areDishNamesEquivalent(itemName, trimmed)) return null;
    const hKind = classifyDishKind(trimmed);
    if (!COMPATIBLE_MENU_KINDS.has(hKind)) continue;
    const itemIngs = extractMainIngredients(itemName);
    const hIngs = extractMainIngredients(trimmed);
    let animalMismatch = false;
    for (const animal of ANIMAL_PROTEIN_INGS) {
      if (hIngs.has(animal) !== itemIngs.has(animal)) {
        animalMismatch = true;
        break;
      }
    }
    if (animalMismatch) continue;
    if (itemKind === 'dal' && hKind === 'dal') return trimmed;
    if (itemKind !== 'dal' && hKind !== 'dal') return trimmed;
  }
  return null;
}

function stripMenuMatch(item) {
  if (!item || typeof item !== 'object' || !('menuMatch' in item)) {
    return item;
  }
  const { menuMatch: _drop, ...rest } = item;
  return rest;
}

const CHOLE_ON_PLATE_RE =
  /\b(chole|chhole|chana\s+masala|kabuli\s+chana|chickpea|chole\s+bhature|छोले)\b/i;
const NOT_CHOLE_RE = /\b(chana\s+dal|kala\s+chana|black\s+chana)\b/i;
const PURI_NAME_RE = /\b(puri|poori|pooree|wheat\s+poori|पूरी)\b/i;
const NOT_PURI_RE = /\b(bhel\s+puri|pani\s+puri|sev\s+puri)\b/i;
const BHATURA_APPEARANCE_RE = /\b(large|big|oval|giant|15\s*cm|bhatura)\b/i;
const SMALL_PURI_APPEARANCE_RE = /\b(small|mini|tiny)\b/i;

function isCholeDishName(name) {
  const cleaned = cleanDishName(name);
  if (!cleaned || NOT_CHOLE_RE.test(cleaned)) return false;
  return CHOLE_ON_PLATE_RE.test(cleaned);
}

function isPuriDishName(name) {
  const cleaned = cleanDishName(name);
  if (!cleaned || NOT_PURI_RE.test(cleaned)) return false;
  return PURI_NAME_RE.test(cleaned);
}

/**
 * Promote mislabeled "Puri" to "Bhatura" when chole is on the same plate
 * and piece count/appearance fit bhatura (large, puffed, oval, usually 1 or 2 with chole).
 * Updates both aligned findItem and portionItem so box_2d/labelPos/confidence stay linked.
 * @param {{ findItems?: Array<object>, portionItems?: Array<object> }} params
 * @returns {{ findItems: Array<object>, portionItems: Array<object> }}
 */
export function promoteBhaturaWithChole({ findItems = [], portionItems = [] } = {}) {
  const nextFind = Array.isArray(findItems) ? findItems.map((it) => ({ ...it })) : [];
  const nextPortion = Array.isArray(portionItems) ? portionItems.map((it) => ({ ...it })) : [];

  const hasChole =
    nextPortion.some((it) => isCholeDishName(it?.item)) ||
    nextFind.some((it) => isCholeDishName(it?.item));

  if (!hasChole) {
    return { findItems: nextFind, portionItems: nextPortion };
  }

  for (let i = 0; i < nextPortion.length; i += 1) {
    const pItem = nextPortion[i];
    if (!isPuriDishName(pItem?.item)) continue;

    const pClean = cleanDishName(pItem.item);
    const pPhon = normalizeDishPhoneticKey(pItem.item);
    let findIdx = nextFind.findIndex((f) => {
      const fc = cleanDishName(f?.item);
      return fc === pClean || (pPhon && normalizeDishPhoneticKey(f?.item) === pPhon);
    });
    if (findIdx === -1 && nextFind.length === nextPortion.length && isPuriDishName(nextFind[i]?.item)) {
      findIdx = i;
    }

    const fItem = findIdx >= 0 ? nextFind[findIdx] : null;
    const appearance = String(fItem?.appearance || '').toLowerCase();
    const count = Number(pItem.count) || Number(fItem?.count) || 1;
    const grams = Number(pItem.grams) || 0;
    const gramsPerPiece = count > 0 && grams > 0 ? grams / count : 0;

    const looksBhaturaByAppearance = BHATURA_APPEARANCE_RE.test(appearance);
    const explicitlySmallPuri = SMALL_PURI_APPEARANCE_RE.test(appearance) && !looksBhaturaByAppearance;
    const shouldPromote =
      (count <= 2 && (!explicitlySmallPuri || gramsPerPiece >= 55)) ||
      (looksBhaturaByAppearance && count <= 3);

    if (shouldPromote) {
      nextPortion[i] = { ...pItem, item: 'Bhatura' };
      if (findIdx >= 0 && fItem) {
        nextFind[findIdx] = { ...fItem, item: 'Bhatura' };
      }
    }
  }

  return { findItems: nextFind, portionItems: nextPortion };
}

/**
 * Reconcile Stage 2 (PORTION) `menuMatch` suggestions against Stage 1 (FIND) photo-only items.
 * - When `hints` is empty, strips `menuMatch` and keeps photo-only names untouched.
 * - Only actual entries from `hints` can be adopted (preserving the menu's spelling).
 * - When a menu name is rejected (e.g. beetroot vs lobia, or stubborn direct rename),
 *   restores the original photo-only name.
 * - When accepted, updates BOTH the portion item AND aligned find item so box_2d/labelPos/confidence stay linked.
 *
 * @param {{ findItems: Array<object>, portionItems: Array<object>, hints?: string[] }} params
 * @returns {{ findItems: Array<object>, portionItems: Array<object> }}
 */
export function resolvePhotoItemNames({ findItems = [], portionItems = [], hints = [] } = {}) {
  const safeFind = Array.isArray(findItems) ? findItems.map((it) => ({ ...it })) : [];
  const safePortion = Array.isArray(portionItems) ? portionItems.map(stripMenuMatch) : [];

  if (!Array.isArray(hints) || hints.length === 0) {
    return promoteBhaturaWithChole({ findItems: safeFind, portionItems: safePortion });
  }

  const hintLookup = new Map();
  for (const h of hints) {
    if (typeof h !== 'string' || !h.trim()) continue;
    const trimmed = h.trim();
    const cleaned = cleanDishName(trimmed);
    const phon = normalizeDishPhoneticKey(trimmed);
    if (cleaned && !hintLookup.has(cleaned)) hintLookup.set(cleaned, trimmed);
    if (phon && !hintLookup.has(phon)) hintLookup.set(phon, trimmed);
  }

  const findHintEntry = (candidate) => {
    if (typeof candidate !== 'string' || !candidate.trim()) return null;
    return (
      hintLookup.get(cleanDishName(candidate)) ||
      hintLookup.get(normalizeDishPhoneticKey(candidate)) ||
      null
    );
  };

  const findIndexByName = (name) => {
    const cleaned = cleanDishName(name);
    const phon = normalizeDishPhoneticKey(name);
    return safeFind.findIndex((f) => {
      const fc = cleanDishName(f.item);
      return fc === cleaned || (phon && normalizeDishPhoneticKey(f.item) === phon);
    });
  };

  const matchedHintKeys = new Set();
  for (const p of portionItems) {
    const direct = findHintEntry(p?.item);
    if (direct) matchedHintKeys.add(cleanDishName(direct));
    const proposed = findHintEntry(p?.menuMatch);
    if (proposed) matchedHintKeys.add(cleanDishName(proposed));
  }

  const resolvedPortion = portionItems.map((rawPortion, idx) => {
    const cleanPortion = stripMenuMatch(rawPortion);
    const proposedHint = findHintEntry(rawPortion?.menuMatch);
    let findIdx = findIndexByName(cleanPortion.item);
    let renamedDirectly = false;

    if (
      findIdx === -1 &&
      portionItems.length === safeFind.length &&
      safeFind[idx] &&
      findHintEntry(cleanPortion.item)
    ) {
      findIdx = idx;
      renamedDirectly = true;
    }

    if (findIdx === -1) {
      const alignedFind =
        portionItems.length === safeFind.length &&
        safeFind[idx] &&
        !areDishNamesEquivalent(safeFind[idx].item, cleanPortion.item)
          ? safeFind[idx].item
          : null;
      const disagreeFields = alignedFind
        ? { twoCallsDisagree: true, otherCallName: alignedFind }
        : {};
      if (proposedHint) {
        const decision = canUseMenuName({
          foundName: cleanPortion.item,
          menuMatch: proposedHint,
          appearance: cleanPortion.appearance || '',
        });
        if (decision.allow) {
          const extras =
            alignedFind && !areDishNamesEquivalent(alignedFind, proposedHint)
              ? [alignedFind]
              : [];
          const mergedAlts = mergeAlternativesList(proposedHint, cleanPortion.alternatives, extras);
          return {
            ...cleanPortion,
            item: proposedHint,
            ...disagreeFields,
            ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
          };
        }
        const mergedAlts = mergeAlternativesList(
          cleanPortion.item,
          cleanPortion.alternatives,
          alignedFind ? [proposedHint, alignedFind] : [proposedHint]
        );
        return {
          ...cleanPortion,
          ...disagreeFields,
          menuDisagrees: true,
          menuCandidate: proposedHint,
          ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
        };
      }
      const sameKindHint = findSameKindMenuDisagreement(
        cleanPortion.item,
        cleanPortion.appearance || '',
        hints,
        matchedHintKeys
      );
      if (sameKindHint) {
        const mergedAlts = mergeAlternativesList(
          cleanPortion.item,
          cleanPortion.alternatives,
          alignedFind ? [alignedFind, sameKindHint] : [sameKindHint]
        );
        return {
          ...cleanPortion,
          ...disagreeFields,
          menuDisagrees: true,
          menuCandidate: sameKindHint,
          ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
        };
      }
      if (alignedFind) {
        const mergedAlts = mergeAlternativesList(cleanPortion.item, cleanPortion.alternatives, [alignedFind]);
        return {
          ...cleanPortion,
          ...disagreeFields,
          ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
        };
      }
      return cleanPortion;
    }

    const foundEntry = safeFind[findIdx];
    const foundName = foundEntry.item;
    const appearance = cleanPortion.appearance || foundEntry.appearance || '';
    const callsDisagree = !areDishNamesEquivalent(foundName, cleanPortion.item);
    const candidateMenuName = proposedHint || (renamedDirectly ? findHintEntry(cleanPortion.item) : null);

    if (!candidateMenuName) {
      const extras = callsDisagree ? [foundName] : [];
      const sameKindHint = !findHintEntry(cleanPortion.item)
        ? findSameKindMenuDisagreement(cleanPortion.item, appearance, hints, matchedHintKeys)
        : null;
      if (sameKindHint) extras.push(sameKindHint);
      const mergedAlts = mergeAlternativesList(cleanPortion.item, cleanPortion.alternatives, extras);
      return {
        ...cleanPortion,
        ...(callsDisagree ? { twoCallsDisagree: true, otherCallName: foundName } : {}),
        ...(sameKindHint ? { menuDisagrees: true, menuCandidate: sameKindHint } : {}),
        ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
      };
    }

    // Allow Hydrogen to legitimately visually rename FIND's wrong guess even if
    // the true dish happens to appear on the menu, when menuMatch is null and
    // colour evidence supports the rename over FIND's original name.
    if (renamedDirectly && !proposedHint && cleanPortion.appearance) {
      const foundColours = extractColourFamilies(foundName, foundEntry.appearance || '');
      const renamedColours = extractColourFamilies(cleanPortion.item, cleanPortion.appearance);
      if (foundColours.size > 0 && renamedColours.size > 0 && !coloursAgree(foundColours, renamedColours)) {
        safeFind[findIdx] = { ...foundEntry, item: cleanPortion.item };
        const mergedAlts = mergeAlternativesList(cleanPortion.item, cleanPortion.alternatives, [foundName]);
        return {
          ...cleanPortion,
          twoCallsDisagree: true,
          otherCallName: foundName,
          ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
        };
      }
    }

    const decision = canUseMenuName({
      foundName,
      menuMatch: candidateMenuName,
      appearance,
    });

    if (decision.allow) {
      safeFind[findIdx] = { ...foundEntry, item: candidateMenuName };
      const extras = [];
      if (callsDisagree && !areDishNamesEquivalent(foundName, candidateMenuName)) {
        extras.push(foundName);
      }
      const mergedAlts = mergeAlternativesList(candidateMenuName, cleanPortion.alternatives, extras);
      return {
        ...cleanPortion,
        item: candidateMenuName,
        ...(callsDisagree && !areDishNamesEquivalent(foundName, candidateMenuName)
          ? { twoCallsDisagree: true, otherCallName: foundName }
          : {}),
        ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
      };
    }

    // Rejected: keep original photo-only name (reverting any direct overwrite by PORTION)
    const extras = [candidateMenuName];
    if (callsDisagree && !areDishNamesEquivalent(cleanPortion.item, foundName)) {
      extras.push(cleanPortion.item);
    }
    const mergedAlts = mergeAlternativesList(foundName, cleanPortion.alternatives, extras);
    return {
      ...cleanPortion,
      item: foundName,
      menuDisagrees: true,
      menuCandidate: candidateMenuName,
      ...(callsDisagree && !areDishNamesEquivalent(cleanPortion.item, foundName)
        ? { twoCallsDisagree: true, otherCallName: cleanPortion.item }
        : {}),
      ...(mergedAlts.length > 0 ? { alternatives: mergedAlts } : {}),
    };
  });

  return promoteBhaturaWithChole({ findItems: safeFind, portionItems: resolvedPortion });
}
