/**
 * Shared pure ES module for fuzzy Indian dish matching, condiment detection,
 * multi-dish menu line splitting, and saved-plan repair.
 * Zero Node fs or DOM imports — safe for server, client, and 3D tray.
 */

import { DISH_ROWS, cleanDishName } from './dishesTable.js';

function createVagueEntry(name, { couldBeMeatOrEgg = false, couldBeEgg = false } = {}) {
  return Object.freeze({
    name,
    allergensKnown: false,
    couldBeMeatOrEgg: Boolean(couldBeMeatOrEgg),
    couldBeEgg: Boolean(couldBeMeatOrEgg || couldBeEgg),
  });
}

/**
 * Single source of truth for vague and allergen-hiding dish names/aliases.
 * These names may use a data/dishes.csv row for weight, unit, and typical nutrition,
 * NEVER for allergens or (for ambiguous meat/egg names) diet safety.
 */
export const VAGUE_DISH_NAMES = Object.freeze([
  // Could be meat or egg (diet unknown for both veg and veg+egg)
  createVagueEntry('curry', { couldBeMeatOrEgg: true }),
  createVagueEntry('gravy', { couldBeMeatOrEgg: true }),
  createVagueEntry('biryani', { couldBeMeatOrEgg: true }),
  createVagueEntry('pulao', { couldBeMeatOrEgg: true }),
  createVagueEntry('fried rice', { couldBeMeatOrEgg: true }),
  createVagueEntry('chinese fried rice', { couldBeMeatOrEgg: true }),
  createVagueEntry('schezwan rice', { couldBeMeatOrEgg: true }),
  createVagueEntry('roll', { couldBeMeatOrEgg: true }),
  createVagueEntry('kathi roll', { couldBeMeatOrEgg: true }),
  createVagueEntry('sandwich', { couldBeMeatOrEgg: true }),
  createVagueEntry('club sandwich', { couldBeMeatOrEgg: true }),
  createVagueEntry('burger', { couldBeMeatOrEgg: true }),
  createVagueEntry('soup', { couldBeMeatOrEgg: true }),
  createVagueEntry('sweet corn soup', { couldBeMeatOrEgg: true }),
  createVagueEntry('manchow soup', { couldBeMeatOrEgg: true }),
  createVagueEntry('noodles', { couldBeMeatOrEgg: true }),
  createVagueEntry('hakka noodles', { couldBeMeatOrEgg: true }),
  createVagueEntry('chowmein', { couldBeMeatOrEgg: true }),
  createVagueEntry('instant noodles', { couldBeMeatOrEgg: true }),
  createVagueEntry('momos', { couldBeMeatOrEgg: true }),
  createVagueEntry('momo', { couldBeMeatOrEgg: true }),
  createVagueEntry('steamed momos', { couldBeMeatOrEgg: true }),
  createVagueEntry('cutlet', { couldBeMeatOrEgg: true }),
  createVagueEntry('manchurian gravy', { couldBeMeatOrEgg: true }),

  // Could be egg (diet unknown for veg; allowed for egg & nonveg if no allergies)
  createVagueEntry('cake', { couldBeEgg: true }),
  createVagueEntry('cake slice', { couldBeEgg: true }),
  createVagueEntry('pastry', { couldBeEgg: true }),
  createVagueEntry('sponge cake', { couldBeEgg: true }),
  createVagueEntry('fruit cake', { couldBeEgg: true }),

  // Vague / hidden-allergen names (veg-compatible diet, allergens unknown)
  createVagueEntry('sabzi'),
  createVagueEntry('salad'),
  createVagueEntry('chutney'),
  createVagueEntry('shake'),
  createVagueEntry('milkshake'),
  createVagueEntry('halwa'),
  createVagueEntry('juice'),
  createVagueEntry('fruit juice'),
  createVagueEntry('mixed fruit juice'),
  createVagueEntry('dosa'),
  createVagueEntry('veg roll'),
  createVagueEntry('veg soup'),
  createVagueEntry('tomato soup'),
  createVagueEntry('mint chutney'),
  createVagueEntry('pudina chutney'),
  createVagueEntry('dhaniya chutney'),
  createVagueEntry('meethi chutney'),
  createVagueEntry('rava idli'),
  createVagueEntry('vada'),
  createVagueEntry('sambar vada'),
  createVagueEntry('puri bhaji'),
  createVagueEntry('kheer'),
  createVagueEntry('payasam'),
  createVagueEntry('sevai'),
  createVagueEntry('sweet daliya'),
  createVagueEntry('masala oats'),
  createVagueEntry('mushroom masala'),
  createVagueEntry('egg sandwich'),
  createVagueEntry('grilled veg sandwich'),
  createVagueEntry('aloo tikki burger'),
  createVagueEntry('bhajiya'),
  createVagueEntry('pasta'),
  createVagueEntry('macaroni'),
  createVagueEntry('masala pasta'),
  createVagueEntry('jhalmuri'),
  createVagueEntry('raita'),
  createVagueEntry('pickle'),
  createVagueEntry('achar'),
  createVagueEntry('achaar'),
  createVagueEntry('mixed pickle'),
  createVagueEntry('paratha'),
  createVagueEntry('bread'),
  createVagueEntry('toast'),
  createVagueEntry('dal'),
]);

// Built lazily to avoid circular ESM TDZ with data/dishesTable.js
let vagueDishIndexCache = null;

function getVagueDishIndex() {
  if (vagueDishIndexCache) {
    return vagueDishIndexCache;
  }
  const exactMap = new Map();
  const phoneticMap = new Map();
  for (const entry of VAGUE_DISH_NAMES) {
    const cleaned = cleanDishName(entry.name);
    if (cleaned && !exactMap.has(cleaned)) {
      exactMap.set(cleaned, entry);
    }
    const phonetic = normalizeDishPhoneticKey(entry.name);
    if (phonetic && !phoneticMap.has(phonetic)) {
      phoneticMap.set(phonetic, entry);
    }
  }
  vagueDishIndexCache = { exactMap, phoneticMap };
  return vagueDishIndexCache;
}

/**
 * Returns the vague-dish metadata entry if `rawName` is a vague or allergen-hiding
 * name/alias (including plurals and Indian-English spellings), or `null` otherwise.
 * @param {unknown} rawName
 * @returns {{ name: string, allergensKnown: false, couldBeMeatOrEgg: boolean, couldBeEgg: boolean } | null}
 */
export function getVagueDishInfo(rawName) {
  if (typeof rawName !== 'string') {
    return null;
  }
  const cleaned = cleanDishName(rawName);
  if (!cleaned) {
    return null;
  }
  const index = getVagueDishIndex();
  const exactHit = index.exactMap.get(cleaned);
  if (exactHit) {
    return exactHit;
  }
  const phonetic = normalizeDishPhoneticKey(rawName);
  if (phonetic) {
    const phoneticHit = index.phoneticMap.get(phonetic);
    if (phoneticHit) {
      return phoneticHit;
    }
  }
  return null;
}

/**
 * Returns true if `rawName` is on the vague / allergen-hiding list.
 * @param {unknown} rawName
 * @returns {boolean}
 */
export function isVagueDishName(rawName) {
  return Boolean(getVagueDishInfo(rawName));
}

/**
 * Returns true if `rawName` is a vague name that could contain meat or egg.
 * @param {unknown} rawName
 * @returns {boolean}
 */
export function isVagueMeatOrEggDishName(rawName) {
  return Boolean(getVagueDishInfo(rawName)?.couldBeMeatOrEgg);
}

/**
 * Returns true when `rawName` is a vague name whose diet safety is unknown for `diet`.
 * - For "veg": excludes names that could be meat or egg (including cake/pastry).
 * - For "egg" ("veg and egg"): excludes names that could be meat or egg (keeps cake/pastry).
 * - For "nonveg": returns false.
 * @param {unknown} rawName
 * @param {unknown} diet
 * @returns {boolean}
 */
export function isDietUnknownForVagueDish(rawName, diet) {
  const rawDiet = cleanDishName(typeof diet === 'string' ? diet : '');
  const normalizedDiet =
    rawDiet === 'veg' || rawDiet === 'vegetarian'
      ? 'veg'
      : rawDiet === 'egg' || rawDiet === 'eggetarian' || rawDiet === 'veg and egg' || rawDiet === 'veg egg'
        ? 'egg'
        : 'nonveg';
  if (normalizedDiet === 'nonveg') {
    return false;
  }
  const info = getVagueDishInfo(rawName);
  if (!info) {
    return false;
  }
  if (normalizedDiet === 'veg') {
    return Boolean(info.couldBeMeatOrEgg || info.couldBeEgg);
  }
  return Boolean(info.couldBeMeatOrEgg);
}

function decorateMatchedRow(row, rawName) {
  if (!row) {
    return null;
  }
  const vagueInfo = getVagueDishInfo(rawName);
  const allergensKnown = !vagueInfo;
  return {
    ...row,
    allergens: allergensKnown ? [...(row.allergens || [])] : [],
    allergensKnown,
    couldBeMeatOrEgg: Boolean(vagueInfo?.couldBeMeatOrEgg),
    couldBeEgg: Boolean(vagueInfo?.couldBeEgg),
  };
}

const TOKEN_SYNONYMS = Object.freeze({
  // Breads
  chapati: 'roti',
  chappati: 'roti',
  chapathi: 'roti',
  chappathi: 'roti',
  chupati: 'roti',
  chupathi: 'roti',
  roti: 'roti',
  rotti: 'roti',
  phulka: 'roti',
  fulka: 'roti',
  paratha: 'paratha',
  parata: 'paratha',
  parotha: 'paratha',
  parotta: 'paratha',
  parantha: 'paratha',
  paranta: 'paratha',
  pratha: 'paratha',
  prata: 'paratha',
  puri: 'puri',
  poori: 'puri',
  pooree: 'puri',
  bhatura: 'bhatura',
  bhature: 'bhatura',
  bhatoora: 'bhatura',
  bhatoore: 'bhatura',
  batura: 'bhatura',
  bature: 'bhatura',
  laccha: 'lacha',
  lachha: 'lacha',
  lacha: 'lacha',
  pav: 'pav',
  pao: 'pav',

  // Dals, curries, sabzis
  dal: 'dal',
  daal: 'dal',
  dhal: 'dal',
  dhaal: 'dal',
  sabzi: 'sabzi',
  sabji: 'sabzi',
  subzi: 'sabzi',
  subji: 'sabzi',
  sabzee: 'sabzi',
  subzee: 'sabzi',
  sabjee: 'sabzi',
  subjee: 'sabzi',
  sambar: 'sambar',
  sambhar: 'sambar',
  sambaar: 'sambar',
  sambhaar: 'sambar',
  kadhi: 'kadhi',
  kadi: 'kadhi',
  kadhee: 'kadhi',
  chole: 'chole',
  chhole: 'chole',
  choley: 'chole',
  chholey: 'chole',
  cholay: 'chole',
  chholay: 'chole',
  rajma: 'rajma',
  rajmah: 'rajma',
  raajma: 'rajma',
  gobhi: 'gobi',
  gobi: 'gobi',
  gobhee: 'gobi',
  gobee: 'gobi',
  ghobi: 'gobi',
  matar: 'matar',
  mutter: 'matar',
  mattar: 'matar',
  muttar: 'matar',
  aloo: 'alu',
  alu: 'alu',
  aaloo: 'alu',
  aalu: 'alu',
  paneer: 'panir',
  panir: 'panir',
  panner: 'panir',
  paner: 'panir',
  palak: 'palak',
  paalak: 'palak',
  saag: 'palak',
  bhindi: 'bhindi',
  bhendi: 'bhindi',
  bhindee: 'bhindi',
  baingan: 'baingan',
  baigan: 'baingan',
  bengan: 'baingan',
  brinjal: 'baingan',
  lauki: 'lauki',
  loki: 'lauki',
  ghiya: 'lauki',
  ghia: 'lauki',
  turai: 'turai',
  tori: 'turai',
  torai: 'turai',
  karela: 'karela',
  karelaa: 'karela',
  methi: 'methi',
  methee: 'methi',
  bhurji: 'bhurji',
  bhurjee: 'bhurji',
  burji: 'bhurji',
  burjee: 'bhurji',
  kadai: 'kadai',
  karahi: 'kadai',
  kadhai: 'kadai',
  karai: 'kadai',
  makhani: 'makhani',
  makhni: 'makhani',
  makhnee: 'makhani',
  makhanee: 'makhani',
  tadka: 'tadka',
  tarka: 'tadka',
  tadkaa: 'tadka',
  jeera: 'jira',
  jira: 'jira',
  zeera: 'jira',
  zira: 'jira',
  chilli: 'chili',
  chili: 'chili',
  chilly: 'chili',
  chily: 'chili',
  korma: 'korma',
  kurma: 'korma',
  qorma: 'korma',
  pyaz: 'pyaz',
  pyaaz: 'pyaz',
  piaz: 'pyaz',
  piaaz: 'pyaz',
  soya: 'soya',
  soy: 'soya',
  soybean: 'soya',
  soyabean: 'soya',
  mixed: 'mix',
  mix: 'mix',
  vegetable: 'veg',
  vegetables: 'veg',
  veggie: 'veg',
  veggies: 'veg',
  veg: 'veg',
  kaali: 'black',
  kali: 'black',

  // Rice & breakfast
  chawal: 'rice',
  chaawal: 'rice',
  pulao: 'pulao',
  pulav: 'pulao',
  pulaw: 'pulao',
  pulaav: 'pulao',
  pilaf: 'pulao',
  pilau: 'pulao',
  biryani: 'biryani',
  biriyani: 'biryani',
  briyani: 'biryani',
  biryaani: 'biryani',
  beryani: 'biryani',
  khichdi: 'khichdi',
  khichadi: 'khichdi',
  khichri: 'khichdi',
  khichari: 'khichdi',
  khichdee: 'khichdi',
  poha: 'poha',
  pohe: 'poha',
  pohaa: 'poha',
  upma: 'upma',
  uppma: 'upma',
  upmaa: 'upma',
  uppuma: 'upma',
  idli: 'idli',
  idly: 'idli',
  idlee: 'idli',
  vada: 'vada',
  wada: 'vada',
  vadaa: 'vada',
  dosa: 'dosa',
  dosai: 'dosa',
  dhosa: 'dosa',
  dosaa: 'dosa',
  uttapam: 'utapam',
  uthappam: 'utapam',
  uttappam: 'utapam',
  utappam: 'utapam',
  utthapam: 'utapam',
  oothappam: 'utapam',
  chilla: 'chila',
  cheela: 'chila',
  chila: 'chila',
  chela: 'chila',
  daliya: 'dalia',
  dalia: 'dalia',
  sevai: 'sevai',
  seviyan: 'sevai',
  semiya: 'sevai',
  sewai: 'sevai',
  sewaiyan: 'sevai',
  vermicelli: 'sevai',
  omelette: 'omelet',
  omelet: 'omelet',
  omlette: 'omelet',
  omlet: 'omelet',
  amlet: 'omelet',
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
  ande: 'egg',

  // Curd, raita, drinks, condiments, sides
  dahi: 'curd',
  dahee: 'curd',
  curd: 'curd',
  yogurt: 'curd',
  yoghurt: 'curd',
  raita: 'raita',
  rayta: 'raita',
  raitha: 'raita',
  raytha: 'raita',
  raayta: 'raita',
  chutney: 'chutni',
  chatni: 'chutni',
  chatney: 'chutni',
  chutni: 'chutni',
  chutny: 'chutni',
  achar: 'achar',
  achaar: 'achar',
  achhar: 'achar',
  pickle: 'achar',
  ketchup: 'ketchup',
  catsup: 'ketchup',
  catchup: 'ketchup',
  papad: 'papad',
  pappad: 'papad',
  papadam: 'papad',
  papadum: 'papad',
  pappadam: 'papad',
  fryum: 'fryum',
  fryums: 'fryum',
  frium: 'fryum',
  friums: 'fryum',
  chaas: 'chas',
  chaach: 'chas',
  chhaas: 'chas',
  chhaach: 'chas',
  buttermilk: 'chas',
  mattha: 'chas',
  matha: 'chas',
  chai: 'tea',
  tea: 'tea',
  shikanji: 'shikanji',
  shikanjee: 'shikanji',
  lemonade: 'shikanji',
  nariyal: 'coconut',
  narial: 'coconut',
  pudina: 'mint',
  pudeena: 'mint',
  imli: 'tamarind',
  imlee: 'tamarind',
  dhaniya: 'dhania',
  dhania: 'dhania',
  tamatar: 'tomato',
  nimbu: 'lemon',
  neembu: 'lemon',

  // Snacks & Indo-Chinese
  pakora: 'pakora',
  pakoda: 'pakora',
  pakore: 'pakora',
  pakode: 'pakora',
  pakoura: 'pakora',
  pakodaa: 'pakora',
  pakoraa: 'pakora',
  samosa: 'samosa',
  samoosa: 'samosa',
  samossa: 'samosa',
  kachori: 'kachori',
  kachodi: 'kachori',
  kachouri: 'kachori',
  kachoree: 'kachori',
  manchurian: 'manchurian',
  manchuriyan: 'manchurian',
  manchuryan: 'manchurian',
  schezwan: 'schezwan',
  sezwan: 'schezwan',
  shezwan: 'schezwan',
  szechuan: 'schezwan',
  chowmein: 'chowmein',
  chowmin: 'chowmein',
  chaumin: 'chowmein',
  chaumein: 'chowmein',
  macaroni: 'macaroni',
  macroni: 'macaroni',
  sandwitch: 'sandwich',
  sandwich: 'sandwich',

  // Sweets & fruits
  laddu: 'ladu',
  ladoo: 'ladu',
  laddoo: 'ladu',
  ladu: 'ladu',
  laadu: 'ladu',
  halwa: 'halwa',
  halva: 'halwa',
  halvaa: 'halwa',
  halwaa: 'halwa',
  kheer: 'kheer',
  khir: 'kheer',
  kheera: 'kheera',
  khira: 'kheera',
  rasgulla: 'rasgula',
  rosogolla: 'rasgula',
  rasogolla: 'rasgula',
  rasagulla: 'rasgula',
  rasgula: 'rasgula',
  gulab: 'gulab',
  gulaab: 'gulab',
  jamun: 'jamun',
  jamoon: 'jamun',
  jaamun: 'jamun',
  jalebi: 'jalebi',
  jilebi: 'jalebi',
  jalebee: 'jalebi',
  gajar: 'carrot',
  gaajar: 'carrot',
  suji: 'suji',
  sooji: 'suji',
  rava: 'suji',
  rawa: 'suji',
  besan: 'besan',
  baisan: 'besan',
  meethi: 'sweet',
  mithi: 'sweet',
  kela: 'banana',
  seb: 'apple',
});

const PHRASE_EQUIVALENCES = Object.freeze({
  'mix jam': 'mix fruit jam',
  'plain dal': 'dal',
  'plain yellow dal': 'yellow dal',
});

const NON_PLURAL_ENDINGS = /(?:ss|us|is|as|os)$/;

function singularizeToken(token) {
  if (token.length <= 3) {
    return token;
  }
  if (token.endsWith('ies') && token.length > 4) {
    return `${token.slice(0, -3)}y`;
  }
  if ((token.endsWith('ches') || token.endsWith('shes')) && token.length > 5) {
    return token.slice(0, -2);
  }
  if (token.endsWith('s') && !NON_PLURAL_ENDINGS.test(token)) {
    return token.slice(0, -1);
  }
  return token;
}

function phoneticReduceToken(rawToken) {
  if (!rawToken) {
    return '';
  }
  // Keep Devanagari / non-ASCII tokens intact
  if (/[^\x00-\x7F]/.test(rawToken)) {
    return rawToken;
  }

  let tok = rawToken;
  if (Object.hasOwn(TOKEN_SYNONYMS, tok)) {
    tok = TOKEN_SYNONYMS[tok];
  } else {
    const sing = singularizeToken(tok);
    if (Object.hasOwn(TOKEN_SYNONYMS, sing)) {
      tok = TOKEN_SYNONYMS[sing];
    } else {
      tok = sing;
    }
  }

  // Apply Indian-English phonetic normalizations
  tok = tok
    .replace(/chh/g, 'ch')
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/gh/g, 'g')
    .replace(/jh/g, 'j')
    .replace(/kh/g, 'k')
    .replace(/th/g, 't')
    .replace(/ee/g, 'i')
    .replace(/aa/g, 'a')
    .replace(/oo/g, 'u')
    .replace(/w/g, 'v')
    .replace(/(.)\1+/g, '$1');

  if (tok.length > 3 && tok.endsWith('y')) {
    tok = `${tok.slice(0, -1)}i`;
  }

  return tok;
}

/**
 * Normalizes a dish name into a phonetic key that survives common Indian-English
 * spelling variations (th/t, ee/i, aa/a, oo/u, double letters, sambar/sambhar,
 * roti/chapati, subji/sabzi, dahi/curd, parata/paratha, gobhi/gobi, mutter/matar,
 * chhole/chole, poori/puri, daal/dal, pakoda/pakora, ladoo/laddu, etc.).
 * @param {unknown} name
 * @returns {string}
 */
export function normalizeDishPhoneticKey(name) {
  const cleaned = cleanDishName(name);
  if (!cleaned) {
    return '';
  }

  const rawTokens = cleaned.split(' ').filter(Boolean);
  const mappedTokens = rawTokens.map(phoneticReduceToken).filter(Boolean);
  const joined = mappedTokens.join(' ');
  if (Object.hasOwn(PHRASE_EQUIVALENCES, joined)) {
    return PHRASE_EQUIVALENCES[joined];
  }
  return joined;
}

function damerauLevenshtein(a, b) {
  if (a === b) return 0;
  const alen = a.length;
  const blen = b.length;
  if (alen === 0) return blen;
  if (blen === 0) return alen;

  const dp = Array.from({ length: alen + 1 }, () => new Array(blen + 1).fill(0));
  for (let i = 0; i <= alen; i += 1) dp[i][0] = i;
  for (let j = 0; j <= blen; j += 1) dp[0][j] = j;

  for (let i = 1; i <= alen; i += 1) {
    for (let j = 1; j <= blen; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[alen][blen];
}

const VOWEL_SET = new Set(['a', 'e', 'i', 'o', 'u']);
const COMPATIBLE_SUB_GROUPS = [
  new Set(['a', 'e', 'i', 'o', 'u']),
  new Set(['c', 'k', 'q']),
  new Set(['s', 'z', 'c']),
  new Set(['d', 't']),
  new Set(['p', 'b']),
  new Set(['g', 'k']),
  new Set(['f', 'v']),
  new Set(['j', 'z']),
];

function areSubstitutedCharsCompatible(chA, chB) {
  if (chA === chB) return true;
  for (const group of COMPATIBLE_SUB_GROUPS) {
    if (group.has(chA) && group.has(chB)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether two phonetic tokens are strictly close enough to be a spelling
 * mistake of the same word without conflating distinct dishes.
 * Returns edit distance (>= 0) or -1 if incompatible.
 */
function strictTokenDistance(qTok, cTok) {
  if (qTok === cTok) return 0;

  const minLen = Math.min(qTok.length, cTok.length);
  const maxLen = Math.max(qTok.length, cTok.length);

  // Short tokens (<= 4 chars) require exact phonetic match so dal/dahi, idli/imli,
  // puri/curd, kheer/kheera, roti/raita can NEVER false-match.
  if (maxLen <= 4) {
    return -1;
  }

  // Length difference guard
  if (maxLen - minLen > (maxLen >= 8 ? 2 : 1)) {
    return -1;
  }

  // First-character guard (allow adjacent transposition of first two chars for longer words)
  const firstMatch =
    qTok[0] === cTok[0] ||
    (minLen >= 6 && qTok[0] === cTok[1] && qTok[1] === cTok[0]);
  if (!firstMatch) {
    return -1;
  }

  const dist = damerauLevenshtein(qTok, cTok);
  const maxAllowed = maxLen >= 9 ? 2 : 1;
  if (dist > maxAllowed) {
    return -1;
  }

  // For 5-character tokens with distance 1 substitution (same length), require
  // compatible vowel/phonetic substitution so unrelated words like paner/paper fail.
  if (maxLen === 5 && qTok.length === cTok.length && dist === 1) {
    let diffIndex = -1;
    let diffs = 0;
    for (let i = 0; i < 5; i += 1) {
      if (qTok[i] !== cTok[i]) {
        diffIndex = i;
        diffs += 1;
      }
    }
    if (diffs === 1 && !areSubstitutedCharsCompatible(qTok[diffIndex], cTok[diffIndex])) {
      return -1;
    }
  }

  // Also guard consonant skeleton on 5-6 char tokens: if insertion/deletion adds/removes
  // a non-vowel at the very end of a 5-char word like kheer->kheera, reject if vowels didn't match.
  if (minLen <= 4 && maxLen === 5) {
    // Only allow insertion/deletion of a vowel (e.g. "prata" vs "parata" is 5 vs 6;
    // "samsa" vs "samosa" is 5 vs 6). For 4 vs 5, disallow arbitrary end-letter mismatch like kir/kira or roti/raita.
    const longer = qTok.length > cTok.length ? qTok : cTok;
    const shorter = qTok.length > cTok.length ? cTok : qTok;
    if (longer.startsWith(shorter)) {
      return -1;
    }
    // Check that the single inserted/deleted character is a vowel inside the word
    let diffChar = '';
    for (let i = 0, j = 0; i < longer.length; i += 1) {
      if (j < shorter.length && longer[i] === shorter[j]) {
        j += 1;
      } else {
        diffChar = longer[i];
      }
    }
    if (!VOWEL_SET.has(diffChar)) {
      return -1;
    }
  }

  return dist;
}

const INDEX_CACHE = new WeakMap();

function buildRowsIndex(rows) {
  const cached = INDEX_CACHE.get(rows);
  if (cached) {
    return cached;
  }

  const exactMap = new Map();
  const phoneticMap = new Map();
  const collapsedMap = new Map();
  const sortedTwoTokenMap = new Map();
  const candidates = [];

  const registerName = (rawCandidate, row, isPrimary) => {
    const cleaned = cleanDishName(rawCandidate);
    if (!cleaned) return;

    if (!exactMap.has(cleaned)) {
      exactMap.set(cleaned, row);
    }

    const phonetic = normalizeDishPhoneticKey(rawCandidate);
    if (!phonetic) return;

    if (!phoneticMap.has(phonetic)) {
      phoneticMap.set(phonetic, row);
    }

    const collapsed = phonetic.replace(/\s+/g, '');
    if (collapsed.length >= 5 && !collapsedMap.has(collapsed)) {
      collapsedMap.set(collapsed, row);
    }

    const tokens = phonetic.split(' ').filter(Boolean);
    if (tokens.length === 2) {
      const sortedKey = `${tokens[0] <= tokens[1] ? `${tokens[0]} ${tokens[1]}` : `${tokens[1]} ${tokens[0]}`}`;
      if (!sortedTwoTokenMap.has(sortedKey)) {
        sortedTwoTokenMap.set(sortedKey, row);
      }
    }

    candidates.push({
      row,
      isPrimary,
      phonetic,
      tokens,
      dishLength: String(row.dish || '').length,
    });
  };

  // Primary dish names take precedence over aliases
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    registerName(row.dish, row, true);
  }
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !Array.isArray(row.otherNames)) continue;
    for (const alias of row.otherNames) {
      registerName(alias, row, false);
    }
  }

  const built = {
    exactMap,
    phoneticMap,
    collapsedMap,
    sortedTwoTokenMap,
    candidates,
  };
  INDEX_CACHE.set(rows, built);
  return built;
}

/**
 * Matches a raw dish name against `rows` (defaults to `DISH_ROWS`) using:
 * 1. Exact cleaned-name match
 * 2. Exact phonetic-key match (and space-collapsed / 2-token swapped exact phonetic match)
 * 3. Strict bounded Damerau-Levenshtein + token compatibility guard
 * Returns the matched row object or `null`.
 * @param {unknown} rawName
 * @param {ReadonlyArray<object>} [rows=DISH_ROWS]
 * @returns {object | null}
 */
export function matchDish(rawName, rows = DISH_ROWS) {
  if (typeof rawName !== 'string' || !Array.isArray(rows) || rows.length === 0) {
    return null;
  }

  const cleaned = cleanDishName(rawName);
  if (!cleaned) {
    return null;
  }

  const index = buildRowsIndex(rows);

  // Tier 0: exact cleaned-name match
  const exactHit = index.exactMap.get(cleaned);
  if (exactHit) {
    return decorateMatchedRow(exactHit, rawName);
  }

  const phonetic = normalizeDishPhoneticKey(rawName);
  if (!phonetic) {
    return null;
  }

  // Tier 1: exact phonetic-key match
  const phoneticHit = index.phoneticMap.get(phonetic);
  if (phoneticHit) {
    return decorateMatchedRow(phoneticHit, rawName);
  }

  // Tier 1b: space-collapsed exact phonetic match (e.g. "alooparatha", "bhelpuri", "daltadka")
  const collapsed = phonetic.replace(/\s+/g, '');
  if (collapsed.length >= 5) {
    const collapsedHit = index.collapsedMap.get(collapsed);
    if (collapsedHit) {
      return decorateMatchedRow(collapsedHit, rawName);
    }
  }

  // Tier 1c: 2-token order-insensitive exact phonetic match (e.g. "gobi aloo" -> "Aloo Gobi")
  const qTokens = phonetic.split(' ').filter(Boolean);
  if (qTokens.length === 2) {
    const sortedKey =
      qTokens[0] <= qTokens[1] ? `${qTokens[0]} ${qTokens[1]}` : `${qTokens[1]} ${qTokens[0]}`;
    const swappedHit = index.sortedTwoTokenMap.get(sortedKey);
    if (swappedHit) {
      return decorateMatchedRow(swappedHit, rawName);
    }
  }

  // Tier 2: strict token-compatible bounded Levenshtein match
  const totalChars = collapsed.length;
  const maxTotalDist = Math.min(3, Math.max(1, Math.floor(totalChars / 5)));

  let bestRow = null;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestIsPrimary = false;
  let bestDishLen = Number.POSITIVE_INFINITY;

  for (const cand of index.candidates) {
    if (cand.tokens.length !== qTokens.length) {
      continue;
    }

    let totalDist = 0;
    let compatible = true;
    for (let i = 0; i < qTokens.length; i += 1) {
      const d = strictTokenDistance(qTokens[i], cand.tokens[i]);
      if (d < 0) {
        compatible = false;
        break;
      }
      totalDist += d;
      if (totalDist > maxTotalDist) {
        compatible = false;
        break;
      }
    }

    // For 2-token dishes, also check swapped order if aligned didn't match
    if (!compatible && qTokens.length === 2) {
      const d0 = strictTokenDistance(qTokens[0], cand.tokens[1]);
      const d1 = strictTokenDistance(qTokens[1], cand.tokens[0]);
      if (d0 >= 0 && d1 >= 0 && d0 + d1 <= maxTotalDist) {
        totalDist = d0 + d1;
        compatible = true;
      }
    }

    if (!compatible) {
      continue;
    }

    if (
      totalDist < bestDist ||
      (totalDist === bestDist && cand.isPrimary && !bestIsPrimary) ||
      (totalDist === bestDist && cand.isPrimary === bestIsPrimary && cand.dishLength < bestDishLen)
    ) {
      bestRow = cand.row;
      bestDist = totalDist;
      bestIsPrimary = cand.isPrimary;
      bestDishLen = cand.dishLength;
    }
  }

  return decorateMatchedRow(bestRow, rawName);
}

const CONDIMENT_EXCLUSION_RE =
  /\b(butter\s+chicken|butter\s+naan|butter\s+roti|butter\s+chapati|butter\s+toast|garlic\s+butter\s+naan|paneer\s+butter|buttermilk|ghee\s+rice|ghee\s+roti|ghee\s+chapati|ghee\s+paratha|ghee\s+dosa|ghee\s+idli|ghee\s+pongal|sugar\s+free|jam\s+toast|toast\s+with\s+jam|bread\s+jam|bread\s+butter|toast\s+with\s+butter|peanut\s+butter\s+toast|jam\s+sandwich|chutney\s+sandwich|gulab\s+jamun|gulab\s+jamoon|white\s+sauce\s+pasta|red\s+sauce\s+pasta|pasta|macaroni|noodles|chowmein|manchurian)\b/i;

const CONDIMENT_RE =
  /\b(chutne?ys?|chatni|chatney|chutni|pickles?|achaa?r|ketchup|catsup|peanut\s+butter|fruit\s+jam|mix(?:ed)?\s+(?:fruit\s+)?jam|jams?|sauces?|dips?|spreads?|mayo|mayonnaise|podi|murabba)\b/i;

const STANDALONE_BUTTER_RE =
  /^(?:(?:table|amul|salted|unsalted|white|peanut|creamy\s+peanut|crunchy\s+peanut|almond|garlic)\s+)?butter$/i;

const STANDALONE_GHEE_RE =
  /^(?:(?:desi|cow|pure|melted|clarified)\s+)?ghee$/i;

const STANDALONE_SUGAR_RE =
  /^(?:(?:white|brown|raw|cane|powdered|icing|table)\s+)?(?:sugar|cheeni|chini)$/i;

/**
 * Returns true if the dish is a condiment (chutney, pickle, ketchup, butter,
 * ghee, sugar, jam, peanut butter, sauce, dip, spread) that must ALWAYS use
 * tablespoon (or teaspoon if said). Excludes full dishes like Butter Chicken,
 * Paneer Butter Masala, Ghee Rice, Buttermilk, Gulab Jamun, White/Red Sauce Pasta.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isCondimentDishName(name) {
  const cleaned = cleanDishName(name);
  if (!cleaned) {
    return false;
  }
  if (CONDIMENT_EXCLUSION_RE.test(cleaned)) {
    return false;
  }
  if (STANDALONE_BUTTER_RE.test(cleaned) || STANDALONE_GHEE_RE.test(cleaned) || STANDALONE_SUGAR_RE.test(cleaned)) {
    return true;
  }
  return CONDIMENT_RE.test(cleaned);
}

// Known single dishes / phrases that MUST NOT be split on "and" / "&" / "," / "/" / "+"
const PROTECTED_SINGLE_PHRASES = [
  /bread\s+(?:and|&)\s+butter\s+pudding/gi,
  /sweet\s+(?:and|&)\s+sour/gi,
  /hot\s+(?:and|&)\s+sour/gi,
  /mac(?:aroni)?\s+(?:and|&)\s+cheese/gi,
  /cornflakes\s+with\s+milk/gi,
  /rajma\s+chawal/gi,
  /dal\s+fry/gi,
  /chh?ole\s+bhature/gi,
  /pa[vo]\s+bhaji/gi,
];

const SHARED_HEAD_NOUNS = new Set([
  'chutney',
  'chatni',
  'pickle',
  'achar',
  'achaar',
  'jam',
  'sauce',
  'dip',
  'paratha',
  'parata',
  'roti',
  'chapati',
  'naan',
  'kulcha',
  'puri',
  'poori',
  'dosa',
  'idli',
  'uttapam',
  'chilla',
  'cheela',
  'vada',
  'pakora',
  'pakoda',
  'dal',
  'rice',
  'pulao',
  'biryani',
  'curry',
  'sabzi',
  'sabji',
  'subji',
  'subzi',
  'raita',
  'sandwich',
  'roll',
  'shake',
  'milkshake',
  'juice',
  'tea',
  'coffee',
  'halwa',
  'laddu',
  'ladoo',
  'kheer',
  'soup',
  'salad',
  'toast',
  'pasta',
  'noodles',
  'cutlet',
  'omelette',
  'omelet',
  'bhurji',
  'paneer',
  'momos',
]);

const COMBINING_HEAD_NOUNS = new Set([
  'chutney',
  'chatni',
  'paratha',
  'parata',
  'dosa',
  'shake',
  'milkshake',
  'juice',
  'curry',
  'biryani',
  'pulao',
  'rice',
  'dal',
  'raita',
  'sandwich',
  'roll',
  'pakora',
  'pakoda',
  'halwa',
  'laddu',
  'ladoo',
  'kheer',
  'tea',
  'coffee',
  'toast',
  'omelette',
  'omelet',
  'soup',
  'pickle',
  'achar',
  'sauce',
]);

function capitalizeFirst(str) {
  const trimmed = String(str || '').trim();
  if (!trimmed) return '';
  if (/[\u0900-\u097F]/.test(trimmed.charAt(0))) {
    return trimmed;
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function extractSharedHeadNoun(phrase) {
  const words = phrase.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) {
    return null;
  }
  const lastWord = words[words.length - 1].toLowerCase().replace(/[()[\].,'"-]/g, '');
  if (SHARED_HEAD_NOUNS.has(lastWord)) {
    return words[words.length - 1].toLowerCase();
  }
  return null;
}

/**
 * Splits a multi-dish menu line on `,`, `&`, `\band\b`, `/`, and `+` while
 * preserving known single dishes (`rajma chawal`, `dal fry`, `bread and butter pudding`,
 * `chole bhature`, `pav bhaji`, `sweet and sour`, `hot and sour`, `mac and cheese`,
 * `cornflakes with milk`) and applying smart shared-noun carry-over
 * (e.g. `"Plain curd, imli & mint chutney"` -> `["Plain curd", "Imli chutney", "Mint chutney"]`,
 * `"Butter & mix jam"` -> `["Butter", "Mix jam"]`).
 * @param {unknown} rawLine
 * @returns {string[]}
 */
export function splitMultiDishLine(rawLine) {
  if (typeof rawLine !== 'string') {
    return [];
  }
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return [];
  }

  // If the entire line matches an exact known dish, never split it
  const cleanedWhole = cleanDishName(trimmed);
  if (cleanedWhole && buildRowsIndex(DISH_ROWS).exactMap.has(cleanedWhole)) {
    return [capitalizeFirst(trimmed)];
  }

  // Protect known multi-word single-dish phrases before splitting
  const placeholders = [];
  let protectedLine = trimmed;
  for (const re of PROTECTED_SINGLE_PHRASES) {
    protectedLine = protectedLine.replace(re, (match) => {
      const token = `__PROTECTED_DISH_${placeholders.length}__`;
      placeholders.push(match);
      return token;
    });
  }

  // Split on commas, &, standalone "and", /, and +
  const rawParts = protectedLine
    .split(/\s*(?:,|&|\/|\+|\band\b)\s*/i)
    .map((part) => {
      let restored = part.trim();
      for (let i = 0; i < placeholders.length; i += 1) {
        restored = restored.replace(`__PROTECTED_DISH_${i}__`, placeholders[i]);
      }
      return restored.trim();
    })
    .filter(Boolean);

  if (rawParts.length <= 1) {
    return rawParts.length === 1 ? [capitalizeFirst(rawParts[0])] : [];
  }

  // Right-to-left smart shared-noun carry-over
  const resolved = [...rawParts];
  let activeHeadNoun = null;

  for (let i = resolved.length - 1; i >= 0; i -= 1) {
    const part = resolved[i];
    const head = extractSharedHeadNoun(part);
    if (head) {
      activeHeadNoun = head;
      continue;
    }

    if (!activeHeadNoun) {
      continue;
    }

    const words = part.split(/\s+/).filter(Boolean);
    const lowerPart = part.toLowerCase();
    const alreadyHasHead = lowerPart.includes(activeHeadNoun);
    if (alreadyHasHead || words.length > 2) {
      activeHeadNoun = null;
      continue;
    }

    const standaloneMatch = matchDish(part);
    const combinedCandidate = `${part} ${activeHeadNoun}`;
    const combinedMatch = matchDish(combinedCandidate);

    if (!standaloneMatch) {
      // Bare modifier like "imli", "aloo", "green", "coconut" -> carry over head noun
      resolved[i] = combinedCandidate;
    } else if (
      words.length === 1 &&
      COMBINING_HEAD_NOUNS.has(activeHeadNoun) &&
      combinedMatch
    ) {
      // Single-word ingredient like "banana" before "mango shake" when "banana shake" is a real dish
      resolved[i] = combinedCandidate;
    } else {
      // Standalone dish like "Plain curd" or "Butter" stops carry-over
      activeHeadNoun = null;
    }
  }

  const seen = new Set();
  const result = [];
  for (const entry of resolved) {
    const formatted = capitalizeFirst(entry);
    const key = cleanDishName(formatted);
    if (!formatted || !key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(formatted);
  }

  return result;
}

function round1Local(value) {
  return Math.round(value * 10) / 10;
}

function isWholeUnitLocal(unit) {
  return unit === 'pieces' || unit === 'slice' || unit === 'handful';
}

function buildRepairedItem(dishName, originalItem, partCount) {
  const matched = matchDish(dishName);
  if (matched) {
    const unit = matched.unit;
    const quantity = 1;
    const grams = Math.max(1, Math.round(matched.gramsPerUnit));
    const factor = grams / 100;
    return {
      dish: dishName,
      item: dishName,
      unit,
      quantity,
      count: isWholeUnitLocal(unit) ? 1 : 1,
      grams,
      kcal: Math.round(factor * matched.per100g.kcal),
      protein: round1Local(factor * matched.per100g.protein),
      carbs: round1Local(factor * matched.per100g.carbs),
      fat: round1Local(factor * matched.per100g.fat),
      per100g: { ...matched.per100g },
      nutritionSource: 'typical-value',
    };
  }

  if (isCondimentDishName(dishName)) {
    const grams = 15;
    const per100g = originalItem?.per100g ? { ...originalItem.per100g } : null;
    const factor = grams / 100;
    return {
      dish: dishName,
      item: dishName,
      unit: 'tablespoon',
      quantity: 1,
      count: 1,
      grams,
      kcal: per100g ? Math.round(factor * (Number(per100g.kcal) || 0)) : Math.round((Number(originalItem?.kcal) || 0) / partCount),
      protein: per100g ? round1Local(factor * (Number(per100g.protein) || 0)) : round1Local((Number(originalItem?.protein) || 0) / partCount),
      carbs: per100g ? round1Local(factor * (Number(per100g.carbs) || 0)) : round1Local((Number(originalItem?.carbs) || 0) / partCount),
      fat: per100g ? round1Local(factor * (Number(per100g.fat) || 0)) : round1Local((Number(originalItem?.fat) || 0) / partCount),
      per100g,
      nutritionSource: originalItem?.nutritionSource || 'gemini-estimate',
    };
  }

  const origUnit = String(originalItem?.unit || 'katori').trim().toLowerCase() || 'katori';
  const minQty = isWholeUnitLocal(origUnit) ? 1 : 0.5;
  const origGrams = Number(originalItem?.grams) > 0 ? Number(originalItem.grams) : 150;
  const grams = Math.max(isWholeUnitLocal(origUnit) ? 15 : 75, Math.round(origGrams / partCount));
  const per100g = originalItem?.per100g ? { ...originalItem.per100g } : null;
  const factor = grams / 100;

  return {
    ...originalItem,
    dish: dishName,
    item: dishName,
    unit: origUnit,
    quantity: Math.max(minQty, round1Local((Number(originalItem?.quantity) || 1) / partCount)),
    count: isWholeUnitLocal(origUnit) ? 1 : 1,
    grams,
    kcal: per100g ? Math.round(factor * (Number(per100g.kcal) || 0)) : Math.round((Number(originalItem?.kcal) || 0) / partCount),
    protein: per100g ? round1Local(factor * (Number(per100g.protein) || 0)) : round1Local((Number(originalItem?.protein) || 0) / partCount),
    carbs: per100g ? round1Local(factor * (Number(per100g.carbs) || 0)) : round1Local((Number(originalItem?.carbs) || 0) / partCount),
    fat: per100g ? round1Local(factor * (Number(per100g.fat) || 0)) : round1Local((Number(originalItem?.fat) || 0) / partCount),
  };
}

/**
 * Repairs a saved day plan whose meals contain joined multi-dish names
 * (e.g. `"Plain curd, imli & mint chutney"` or `"Butter & mix jam"`).
 * Returns the original `plan` reference when nothing needed repair;
 * otherwise returns a new plan object with split items and recomputed totals.
 * @param {object | null | undefined} plan
 * @returns {object | null | undefined}
 */
export function repairPlanJoinedDishes(plan) {
  if (!plan || typeof plan !== 'object' || !plan.meals || typeof plan.meals !== 'object') {
    return plan;
  }

  let anyRepaired = false;
  const nextMeals = { ...plan.meals };
  const nextMealTotals = {
    ...(plan.mealTotals && typeof plan.mealTotals === 'object' ? plan.mealTotals : {}),
  };

  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;

  for (const mealType of Object.keys(plan.meals)) {
    const rawList = plan.meals[mealType];
    if (!Array.isArray(rawList)) {
      continue;
    }

    const seenInMeal = new Set();
    const rebuilt = [];
    let mealChanged = false;

    for (const entry of rawList) {
      if (!entry || typeof entry !== 'object') {
        rebuilt.push(entry);
        continue;
      }

      const rawName = String(entry.dish || entry.item || entry.name || '').trim();
      if (!rawName) {
        rebuilt.push(entry);
        continue;
      }

      const parts = splitMultiDishLine(rawName);
      if (parts.length <= 1) {
        const key = cleanDishName(rawName);
        if (key) seenInMeal.add(key);
        rebuilt.push(entry);
        continue;
      }

      mealChanged = true;
      anyRepaired = true;
      for (const partName of parts) {
        const key = cleanDishName(partName);
        if (!key || seenInMeal.has(key)) {
          continue;
        }
        seenInMeal.add(key);
        rebuilt.push(buildRepairedItem(partName, entry, parts.length));
      }
    }

    if (mealChanged) {
      nextMeals[mealType] = rebuilt;
    }

    let mKcal = 0;
    let mProtein = 0;
    let mCarbs = 0;
    let mFat = 0;
    for (const item of nextMeals[mealType]) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.kcal === 'number' && Number.isFinite(item.kcal)) mKcal += item.kcal;
      if (typeof item.protein === 'number' && Number.isFinite(item.protein)) mProtein += item.protein;
      if (typeof item.carbs === 'number' && Number.isFinite(item.carbs)) mCarbs += item.carbs;
      if (typeof item.fat === 'number' && Number.isFinite(item.fat)) mFat += item.fat;
    }

    nextMealTotals[mealType] = {
      kcal: Math.round(mKcal),
      protein: Math.round(mProtein),
      carbs: Math.round(mCarbs),
      fat: Math.round(mFat),
    };

    totalKcal += nextMealTotals[mealType].kcal;
    totalProtein += nextMealTotals[mealType].protein;
    totalCarbs += nextMealTotals[mealType].carbs;
    totalFat += nextMealTotals[mealType].fat;
  }

  if (!anyRepaired) {
    return plan;
  }

  return {
    ...plan,
    meals: nextMeals,
    mealTotals: nextMealTotals,
    totals: {
      kcal: Math.round(totalKcal),
      protein: Math.round(totalProtein),
      carbs: Math.round(totalCarbs),
      fat: Math.round(totalFat),
    },
  };
}
