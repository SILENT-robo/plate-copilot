/**
 * Client-side allergen awareness and filtering.
 * User allergy and dislike lists stay strictly in the browser and are never sent to the server or Gemini.
 */

export const ALLERGEN_OPTIONS = [
  { id: "milk", label: "Milk", buttonLabel: "Milk / dairy" },
  { id: "egg", label: "Egg", buttonLabel: "Egg" },
  { id: "peanut", label: "Peanut", buttonLabel: "Peanut" },
  { id: "tree_nuts", label: "Tree nuts", buttonLabel: "Tree nuts" },
  { id: "wheat", label: "Wheat", buttonLabel: "Wheat / gluten" },
  { id: "soya", label: "Soya", buttonLabel: "Soya" },
  { id: "fish", label: "Fish", buttonLabel: "Fish" },
  { id: "shellfish", label: "Shellfish", buttonLabel: "Shellfish" },
  { id: "sesame", label: "Sesame", buttonLabel: "Sesame" },
  { id: "mustard", label: "Mustard", buttonLabel: "Mustard" }
];

export const ALLERGY_BANNER_TEXT =
  "A mess menu may not list every ingredient. If you have an allergy, check with the mess staff.";

const ALLERGEN_MAP_BY_ID = new Map(ALLERGEN_OPTIONS.map((opt) => [opt.id, opt]));

/**
 * Normalize a dish or ingredient name using the exact same cleaning rule as data/dishes.csv lookup.
 * @param {unknown} name
 * @returns {string}
 */
export function cleanDishName(name) {
  if (typeof name !== "string") return "";
  return name
    .toLowerCase()
    .replace(/[()[\].,'"-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalize a user's selected allergen IDs into canonical deduplicated order.
 * @param {Array<string> | null | undefined} allergies
 * @returns {string[]}
 */
export function normalizeAllergies(allergies) {
  if (!Array.isArray(allergies) || allergies.length === 0) return [];
  const selected = new Set();
  for (const raw of allergies) {
    if (typeof raw !== "string") continue;
    const key = raw.trim().toLowerCase();
    if (ALLERGEN_MAP_BY_ID.has(key)) {
      selected.add(key);
    }
  }
  return ALLERGEN_OPTIONS.filter((opt) => selected.has(opt.id)).map((opt) => opt.id);
}

/**
 * Return the clean display label for a canonical allergen ID.
 * @param {string} id
 * @returns {string}
 */
export function getAllergenLabel(id) {
  return ALLERGEN_MAP_BY_ID.get(id)?.label || String(id || "");
}

/**
 * Synced with data/dishes.csv rows and other_names.
 * Format: [dish, other_names, allergens[]]
 */
const DISH_ALLERGEN_ROWS = [
  ["Chapati", "roti|phulka|fulka|tawa roti", ["wheat"]],
  ["Butter Chapati", "butter roti|ghee roti|ghee chapati", ["milk", "wheat"]],
  ["Tandoori Roti", "tandoori chapati", ["wheat"]],
  ["Plain Naan", "naan", ["milk", "wheat"]],
  ["Butter Naan", "garlic naan|garlic butter naan", ["milk", "wheat"]],
  ["Plain Paratha", "paratha|tawa paratha|triangle paratha", ["wheat"]],
  ["Aloo Paratha", "alu paratha|potato paratha", ["wheat"]],
  ["Paneer Paratha", "cottage cheese paratha", ["milk", "wheat"]],
  ["Gobi Paratha", "gobhi paratha|cauliflower paratha", ["wheat"]],
  ["Onion Paratha", "pyaz paratha|pyaaz paratha", ["wheat"]],
  ["Methi Paratha", "thepla|fenugreek paratha", ["wheat"]],
  ["Laccha Paratha", "lachha paratha|layered paratha", ["wheat"]],
  ["Puri", "poori|wheat poori", ["wheat"]],
  ["Bhatura", "bhature|bhatoora", ["milk", "wheat"]],
  ["Kulcha", "plain kulcha|aloo kulcha", ["milk", "wheat"]],
  ["Missi Roti", "besan roti", ["wheat"]],
  ["Bhakri", "jowar bhakri|bajra roti", []],
  ["Bread Slice", "white bread|brown bread|toast|bread", ["wheat"]],
  ["Butter Toast", "bread butter|toast with butter", ["milk", "wheat"]],
  ["Jam Toast", "bread jam|toast with jam", ["wheat"]],
  ["Steamed Rice", "plain rice|boiled rice|chawal|rice|white rice", []],
  ["Jeera Rice", "cumin rice", []],
  ["Veg Pulao", "vegetable pulao|veg pulav|pulao", []],
  ["Peas Pulao", "matar pulao|mattar pulao", []],
  ["Veg Biryani", "biryani|vegetable biryani", ["milk"]],
  ["Chicken Biryani", "murgh biryani", ["milk"]],
  ["Egg Biryani", "anda biryani", ["egg", "milk"]],
  ["Curd Rice", "dahi chawal|thayir sadam", ["milk", "mustard"]],
  ["Lemon Rice", "chitranna|nimbu chawal", ["peanut", "mustard"]],
  ["Tamarind Rice", "puliyogare|pulihora", ["peanut", "sesame", "mustard"]],
  ["Tomato Rice", "tamatar chawal", ["mustard"]],
  ["Khichdi", "dal khichdi|moong dal khichdi|masala khichdi", []],
  ["Veg Fried Rice", "fried rice|chinese fried rice", ["soya"]],
  ["Egg Fried Rice", "anda fried rice", ["egg", "soya"]],
  ["Schezwan Fried Rice", "schezwan rice", ["soya"]],
  ["Yellow Dal", "dal tadka|dal fry|arhar dal|toor dal|moong dal|dal", []],
  ["Dal Makhani", "kaali dal|black dal|urad dal makhani", ["milk"]],
  ["Masoor Dal", "red lentil dal", []],
  ["Chana Dal", "bengal gram dal", []],
  ["Dal Palak", "spinach dal", []],
  ["Rajma", "rajma masala|rajma curry|kidney beans curry", []],
  ["Chole", "chana masala|chhole|chickpea curry|kabuli chana", []],
  ["Kala Chana", "black chana curry|desi chana", []],
  ["Sambar", "sambhar|south indian sambar", ["mustard"]],
  ["Rasam", "tomato rasam", ["mustard"]],
  ["Kadhi Pakora", "kadhi|punjabi kadhi|besan kadhi", ["milk", "mustard"]],
  ["Kootu", "vegetable kootu", ["mustard"]],
  ["Aloo Gobi", "aloo gobhi|potato cauliflower", []],
  ["Aloo Matar", "aloo mutter|potato peas curry", []],
  ["Aloo Jeera", "jeera aloo|cumin potatoes", []],
  ["Dum Aloo", "kashmiri dum aloo|aloo dum", ["milk"]],
  ["Aloo Palak", "spinach potato", []],
  ["Bhindi Masala", "aloo bhindi|bhindi do pyaza|okra fry", []],
  ["Mix Veg", "sabzi|curry|mixed vegetable curry|mix veg sabzi|veg jalfrezi", []],
  ["Baingan Bharta", "brinjal bharta|roasted eggplant", []],
  ["Aloo Baingan", "potato brinjal curry", []],
  ["Cabbage Sabzi", "patta gobhi|cabbage poriyal|cabbage peas", ["mustard"]],
  ["Lauki Sabzi", "ghiya|bottle gourd curry|lauki chana", []],
  ["Turai Sabzi", "tori|ridge gourd curry", []],
  ["Tinda Masala", "apple gourd curry", []],
  ["Karela Sabzi", "bharwa karela|bitter gourd fry", []],
  ["Matar Mushroom", "mushroom masala|mushroom mutter", []],
  ["Soya Chunks Curry", "nutrela|soybean curry|soya keema", ["soya"]],
  ["Veg Kofta", "malai kofta|lauki kofta", ["milk", "tree_nuts"]],
  ["Veg Korma", "vegetable kurma|navratan korma", ["milk", "tree_nuts"]],
  ["Sukha Chana", "chana masala dry", []],
  ["Methi Aloo", "fenugreek potato", []],
  ["Shimla Mirch Aloo", "capsicum potato", []],
  ["Kathal Sabzi", "jackfruit curry", []],
  ["Gatte Ki Sabzi", "besan gatta", ["milk"]],
  ["Veg Manchurian", "gobi manchurian|manchurian gravy", ["wheat", "soya"]],
  ["Chole Bhature", "chhole bhature", ["milk", "wheat"]],
  ["Paneer Butter Masala", "paneer makhani|shahi paneer", ["milk", "tree_nuts"]],
  ["Kadai Paneer", "karahi paneer", ["milk"]],
  ["Matar Paneer", "mutter paneer", ["milk"]],
  ["Palak Paneer", "saag paneer", ["milk"]],
  ["Paneer Bhurji", "scrambled paneer", ["milk"]],
  ["Chilli Paneer", "chilli paneer dry|chilli paneer gravy", ["milk", "wheat", "soya"]],
  ["Paneer Tikka", "tandoori paneer", ["milk"]],
  ["Paneer Do Pyaza", "paneer pyaaza", ["milk"]],
  ["Paneer Tikka Roll", "roll|veg roll|kathi roll|paneer kathi roll|paneer wrap", ["milk", "wheat"]],
  ["Plain Paneer", "raw paneer|cottage cheese", ["milk"]],
  ["Boiled Egg", "anda|egg boiled", ["egg"]],
  ["Egg Curry", "anda curry", ["egg"]],
  ["Egg Bhurji", "anda bhurji|scrambled eggs", ["egg"]],
  ["Plain Omelette", "omelette|egg omelette|masala omelette", ["egg"]],
  ["Bread Omelette", "egg sandwich|omelette bread", ["egg", "wheat"]],
  ["Chicken Curry", "murgh curry|home style chicken curry", ["milk"]],
  ["Butter Chicken", "murgh makhani", ["milk", "tree_nuts"]],
  ["Kadai Chicken", "karahi chicken", []],
  ["Chicken Tikka", "tandoori chicken", ["milk"]],
  ["Chilli Chicken", "chicken manchurian", ["wheat", "soya"]],
  ["Chicken Roll", "chicken kathi roll|chicken wrap", ["wheat"]],
  ["Egg Roll", "anda roll|egg kathi roll", ["egg", "wheat"]],
  ["Fish Curry", "machli curry", ["fish", "mustard"]],
  ["Fish Fry", "fried fish", ["fish", "wheat"]],
  ["Poha", "kanda poha|aloo poha|flattened rice", ["peanut", "mustard"]],
  ["Upma", "suji upma|rava upma", ["wheat", "mustard"]],
  ["Idli", "plain idli|steamed idli|rava idli", []],
  ["Medu Vada", "vada|uzhunnu vada|sambar vada", []],
  ["Plain Dosa", "dosa|sada dosa", []],
  ["Masala Dosa", "aloo masala dosa", ["mustard"]],
  ["Uttapam", "onion uttapam|veg uttapam|uthappam", []],
  ["Besan Chilla", "besan cheela|gram flour pancake", []],
  ["Moong Dal Chilla", "moong chilla", []],
  ["Semiya Upma", "vermicelli upma|sevai", ["wheat", "mustard"]],
  ["Pongal", "ven pongal|khara pongal", ["milk", "tree_nuts"]],
  ["Daliya", "dalia|broken wheat porridge|sweet daliya", ["wheat"]],
  ["Oats Porridge", "masala oats|milk oats", ["milk"]],
  ["Cornflakes with Milk", "cornflakes", ["milk"]],
  ["Sprouts Salad", "moong sprouts|kala chana sprouts", []],
  ["Pav Bhaji", "pao bhaji", ["milk", "wheat"]],
  ["Misal Pav", "usal pav", ["wheat"]],
  ["Aloo Sabzi", "puri bhaji|aloo rasedar", []],
  ["Samosa", "aloo samosa|punjabi samosa", ["wheat"]],
  ["Kachori", "dal kachori|pyaz kachori", ["wheat"]],
  ["Bread Pakora", "bread pakoda", ["wheat"]],
  ["Onion Pakora", "pyaz pakoda|bhajiya|kanda bhaji", []],
  ["Aloo Bonda", "batata vada|aloo vada", ["mustard"]],
  ["Veg Cutlet", "vegetable cutlet|aloo tikki", ["wheat"]],
  ["Veg Sandwich", "sandwich|grilled veg sandwich|club sandwich", ["wheat"]],
  ["Cheese Sandwich", "grilled cheese sandwich", ["milk", "wheat"]],
  ["Paneer Sandwich", "grilled paneer sandwich", ["milk", "wheat"]],
  ["Veg Burger", "burger|aloo tikki burger", ["wheat", "sesame"]],
  ["Veg Chowmein", "hakka noodles|veg noodles|chowmein", ["wheat", "soya"]],
  ["Egg Noodles", "egg chowmein", ["egg", "wheat", "soya"]],
  ["Masala Maggi", "maggi|instant noodles", ["wheat"]],
  ["White Sauce Pasta", "pasta|macaroni", ["milk", "wheat"]],
  ["Red Sauce Pasta", "masala pasta", ["wheat"]],
  ["Veg Momos", "steamed momos", ["wheat"]],
  ["French Fries", "finger chips", []],
  ["Dhokla", "khaman dhokla", ["sesame", "mustard"]],
  ["Bhel Puri", "bhelpuri|jhalmuri", ["peanut", "wheat"]],
  ["Roasted Peanuts", "singdana|moongfali", ["peanut"]],
  ["Curd", "dahi|plain yogurt|yogurt", ["milk"]],
  ["Boondi Raita", "raita|veg raita|cucumber raita", ["milk"]],
  ["Papad", "roasted papad", []],
  ["Fried Papad", "tala papad", []],
  ["Green Salad", "salad|kachumber|cucumber tomato salad", []],
  ["Coconut Chutney", "nariyal chutney", ["mustard"]],
  ["Green Chutney", "chutney|mint chutney|pudina chutney|dhaniya chutney", []],
  ["Tamarind Chutney", "imli chutney|meethi chutney", []],
  ["Tomato Ketchup", "ketchup|tomato sauce", []],
  ["Butter", "table butter|amul butter|salted butter", ["milk"]],
  ["Fruit Jam", "jam|mixed fruit jam", []],
  ["Peanut Butter", "creamy peanut butter|crunchy peanut butter", ["peanut"]],
  ["Mango Pickle", "achar|achaar|pickle|mixed pickle", ["mustard"]],
  ["Milk", "boiled milk|toned milk|warm milk", ["milk"]],
  ["Cheese Slice", "processed cheese|cheese cube", ["milk"]],
  ["Tea", "chai|masala chai|milk tea", ["milk"]],
  ["Coffee", "milk coffee|hot coffee|filter coffee", ["milk"]],
  ["Black Tea", "lemon tea", []],
  ["Black Coffee", "americano", []],
  ["Cold Coffee", "iced coffee", ["milk"]],
  ["Buttermilk", "chaas|chaach|mattha", ["milk"]],
  ["Sweet Lassi", "lassi", ["milk"]],
  ["Banana Shake", "shake|milkshake|banana milkshake", ["milk"]],
  ["Mango Shake", "mango milkshake", ["milk"]],
  ["Nimbu Pani", "lemonade|shikanji", []],
  ["Banana", "ripe banana|kela", []],
  ["Apple", "seb", []],
  ["Gulab Jamun", "gulab jamoon", ["milk", "wheat"]],
  ["Rasgulla", "rosogolla", ["milk"]],
  ["Rice Kheer", "kheer|payasam", ["milk", "tree_nuts"]],
  ["Suji Halwa", "halwa|sheera|rava kesari", ["milk", "tree_nuts", "wheat"]],
  ["Gajar Halwa", "carrot halwa", ["milk", "tree_nuts"]],
  ["Jalebi", "crispy jalebi", ["wheat"]],
  ["Besan Laddu", "besan ladoo", ["milk"]],
  ["Boondi Laddu", "motichoor laddu", ["milk", "tree_nuts"]],
  ["Vermicelli Kheer", "seviyan kheer|semiya payasam", ["milk", "tree_nuts", "wheat"]],
  ["Custard", "fruit custard", ["milk"]],
  ["Ice Cream", "vanilla ice cream", ["milk"]],
  ["Fryums", "fryum|papad pieces|papad curls|farfar|kachri|wheel fryums", []],
  ["Fruit Juice", "juice|mixed fruit juice|orange juice|mango juice", []],
  ["Veg Soup", "soup|tomato soup|sweet corn soup|manchow soup", []],
  ["Cake Slice", "cake|pastry|sponge cake|fruit cake", ["egg", "milk", "wheat"]],
  ["Ghee", "desi ghee|clarified butter", ["milk"]],
  ["Sugar", "white sugar|brown sugar|cheeni|chini", []]
];

export const DISH_ALLERGEN_MAP = (() => {
  const map = Object.create(null);
  for (const [dish, otherNames, allergens] of DISH_ALLERGEN_ROWS) {
    const cleanMain = cleanDishName(dish);
    const list = Object.freeze(normalizeAllergies(allergens));
    if (cleanMain && !(cleanMain in map)) {
      map[cleanMain] = list;
    }
    if (otherNames) {
      for (const rawAlias of otherNames.split(/[|;]/)) {
        const cleanAlias = cleanDishName(rawAlias);
        if (cleanAlias && !(cleanAlias in map)) {
          map[cleanAlias] = list;
        }
      }
    }
  }
  return Object.freeze(map);
})();

const INGREDIENT_PATTERNS = [
  {
    id: "milk",
    pattern:
      /\b(milk|paneer|curd|dahi|butter|ghee|cream|cheese|lassi|chaas|chaach|mattha|khoya|mawa|malai|yogurt|yoghurt|buttermilk|whey|casein|raita|kheer|milkshake|makhani|custard|ice cream)\b/
  },
  {
    id: "egg",
    pattern: /\b(egg|eggs|anda|ande|omelette|omlette)\b/,
    exclude: /\beggless\b/
  },
  {
    id: "peanut",
    pattern: /\b(peanut|peanuts|moongfali|mungfali|singdana|groundnut|groundnuts)\b/
  },
  {
    id: "tree_nuts",
    pattern:
      /\b(kaju|cashew|cashews|badam|almond|almonds|walnut|walnuts|akhrot|pistachio|pistachios|pista|hazelnut|hazelnuts|pecan|pecans|macadamia|dry fruit|dry fruits|dryfruit)\b/
  },
  {
    id: "wheat",
    pattern:
      /\b(wheat|atta|roti|chapati|chapatti|phulka|fulka|naan|bread|paratha|parantha|maida|suji|sooji|rava|semolina|dalia|daliya|vermicelli|sevai|seviyan|puri|poori|bhatura|bhature|kulcha|pav|pao|noodles|chowmein|maggi|pasta|macaroni|momos|samosa|kachori|pakora|pakoda|jalebi|toast|gluten)\b/
  },
  {
    id: "soya",
    pattern: /\b(soya|soy|soybean|soyabean|tofu|nutrela|edamame|tempeh|miso)\b/
  },
  {
    id: "fish",
    pattern: /\b(fish|machli|machhli|macchi|rohu|katla|pomfret|hilsa|tuna|salmon|sardine|mackerel|surmai|basa|seafood)\b/
  },
  {
    id: "shellfish",
    pattern: /\b(prawn|prawns|shrimp|shrimps|crab|crabs|lobster|jhinga|shellfish|squid|calamari|mussel|clam|oyster)\b/
  },
  {
    id: "sesame",
    pattern: /\b(til|sesame|tahini|gingelly)\b/
  },
  {
    id: "mustard",
    pattern: /\b(sarson|sarso|rai|mustard|kasundi)\b/
  }
];

/**
 * Infer possible allergens from ingredient words in a dish name not found in data/dishes.csv.
 * @param {string} dishName
 * @returns {string[]}
 */
export function matchIngredientWords(dishName) {
  const cleaned = cleanDishName(dishName);
  if (!cleaned) return [];
  const matched = [];
  for (const rule of INGREDIENT_PATTERNS) {
    if (rule.exclude && rule.exclude.test(cleaned)) continue;
    if (rule.pattern.test(cleaned)) {
      matched.push(rule.id);
    }
  }
  return matched;
}

/**
 * Inspect a dish against the user's allergen list.
 * Never says a dish is safe.
 * @param {string} dishName
 * @param {Array<string>} [userAllergies]
 * @returns {{
 *   inTable: boolean,
 *   matchedAllergens: string[],
 *   isUnknownIngredients: boolean,
 *   badgeText: string | null,
 *   labels: string[]
 * }}
 */
export function getDishAllergenInfo(dishName, userAllergies = []) {
  const cleaned = cleanDishName(dishName);
  const normalizedUser = normalizeAllergies(userAllergies);

  if (!cleaned) {
    return {
      inTable: false,
      matchedAllergens: [],
      isUnknownIngredients: false,
      badgeText: null,
      labels: []
    };
  }

  const hasAnyAllergy = normalizedUser.length > 0;
  const userSet = new Set(normalizedUser);

  if (Object.prototype.hasOwnProperty.call(DISH_ALLERGEN_MAP, cleaned)) {
    const tableAllergens = DISH_ALLERGEN_MAP[cleaned];
    const matchedAllergens = hasAnyAllergy
      ? tableAllergens.filter((id) => userSet.has(id))
      : [];
    const labels = matchedAllergens.map(getAllergenLabel);
    return {
      inTable: true,
      matchedAllergens,
      isUnknownIngredients: false,
      badgeText: labels.length > 0 ? `Contains ${labels.join(", ")}` : null,
      labels
    };
  }

  const inferred = hasAnyAllergy ? matchIngredientWords(cleaned) : [];
  const matchedAllergens = hasAnyAllergy
    ? inferred.filter((id) => userSet.has(id))
    : [];
  const labels = matchedAllergens.map(getAllergenLabel);
  const isUnknownIngredients = hasAnyAllergy;

  let badgeText = null;
  if (labels.length > 0) {
    badgeText = `May contain ${labels.join(", ")}`;
  } else if (isUnknownIngredients) {
    badgeText = "Ingredients not known";
  }

  return {
    inTable: false,
    matchedAllergens,
    isUnknownIngredients,
    badgeText,
    labels
  };
}

/**
 * Expand dislike phrases like "without onion and garlic" or "no onion no garlic"
 * into concrete normalized terms.
 * @param {Array<string> | null | undefined} dislikes
 * @returns {string[]}
 */
export function normalizeDislikes(dislikes) {
  if (!Array.isArray(dislikes) || dislikes.length === 0) return [];
  const seen = new Set();
  const terms = [];
  const pushTerm = (t) => {
    const clean = cleanDishName(t);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    terms.push(clean);
  };

  for (const raw of dislikes) {
    if (typeof raw !== "string") continue;
    const cleaned = cleanDishName(raw);
    if (!cleaned) continue;

    if (
      /\b(without|no|avoid)\s+onion\s*(?:and|,|&|no)?\s*garlic\b/.test(cleaned) ||
      cleaned === "onion and garlic" ||
      cleaned === "jain"
    ) {
      pushTerm("onion");
      pushTerm("garlic");
      continue;
    }

    const stripped = cleaned
      .replace(/^(without|no|avoid|skip|exclude)\s+/, "")
      .trim();

    if (/\band\b/.test(stripped) && /^(onion|garlic)\s+and\s+(onion|garlic)$/.test(stripped)) {
      pushTerm("onion");
      pushTerm("garlic");
      continue;
    }

    pushTerm(stripped || cleaned);
  }
  return terms;
}

const ONION_KEYWORD_RE =
  /\b(onion|onions|pyaz|pyaaz|pyaaza|kanda|shallot|shallots|scallion|scallions|do pyaza|do pyaaza)\b/;
const ONION_FREE_RE =
  /\b(no onion|without onion|onion free|no onion and garlic|without onion and garlic|no onion no garlic|jain)\b/;
const GARLIC_KEYWORD_RE =
  /\b(garlic|lahsun|lasun|lasoon|lasooni|lehsun|lehsan)\b/;
const GARLIC_FREE_RE =
  /\b(no garlic|without garlic|garlic free|no onion and garlic|without onion and garlic|no onion no garlic|jain)\b/;

/**
 * Return true if dishName matches any disliked dish or ingredient term.
 * Handles "onion", "garlic", and "without onion and garlic" cleanly while
 * avoiding false positives on explicitly onion/garlic-free or unrelated dishes.
 * @param {string} dishName
 * @param {Array<string>} [userDislikes]
 * @returns {boolean}
 */
export function matchesUserDislike(dishName, userDislikes = []) {
  const cleanedName = cleanDishName(dishName);
  if (!cleanedName) return false;
  const terms = normalizeDislikes(userDislikes);
  for (const term of terms) {
    if (term === "onion" || term === "onions") {
      if (ONION_FREE_RE.test(cleanedName)) continue;
      if (ONION_KEYWORD_RE.test(cleanedName)) return true;
      continue;
    }
    if (term === "garlic") {
      if (GARLIC_FREE_RE.test(cleanedName)) continue;
      if (GARLIC_KEYWORD_RE.test(cleanedName)) return true;
      continue;
    }
    if (term.length >= 2) {
      if (cleanedName.includes(term)) return true;
    } else {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}\\b`).test(cleanedName)) return true;
    }
  }
  return false;
}

const ALLOWED_TYPES_BY_DIET_PREF = {
  veg: new Set(["veg"]),
  egg: new Set(["veg", "egg"]),
  nonveg: new Set(["veg", "egg", "nonveg", "unknown"])
};

const MEAT_FISH_KEYWORD_RE =
  /\b(chicken|murgh|mutton|lamb|goat|pork|beef|meat|fish|machli|machhli|macchi|rohu|katla|pomfret|hilsa|tuna|salmon|sardine|mackerel|surmai|basa|prawn|prawns|shrimp|shrimps|crab|crabs|lobster|jhinga|shellfish|seafood|squid|calamari|bacon|ham|sausage|salami|pepperoni|turkey|duck|nonveg|non veg)\b/;
const KEEMA_KEYWORD_RE = /\b(keema|kheema)\b/;
const PLANT_KEEMA_RE = /\b(veg|soya|soy|nutrela|mock|plant|paneer|mushroom)\s+(keema|kheema)\b/;
const EGG_KEYWORD_RE = /\b(egg|eggs|anda|ande|omelette|omlette)\b/;
const EGGLESS_KEYWORD_RE = /\beggless\b/;

/**
 * Normalize diet string aliases ("veg", "veg and egg", "eggetarian", "non-veg") to canonical values.
 * @param {string | null | undefined} diet
 * @returns {"veg" | "egg" | "nonveg"}
 */
export function normalizeDietPreference(diet) {
  const raw = cleanDishName(String(diet || ""));
  if (raw === "veg" || raw === "vegetarian") return "veg";
  if (raw === "egg" || raw === "eggetarian" || raw === "veg and egg" || raw === "veg egg") {
    return "egg";
  }
  return "nonveg";
}

/**
 * Return true if the dish name clearly indicates meat, poultry, fish, or shellfish.
 * Allows explicit plant-based forms such as "soya keema" or "veg keema".
 * @param {string} dishName
 * @returns {boolean}
 */
export function isNonVegDishName(dishName) {
  const cleaned = cleanDishName(dishName);
  if (!cleaned) return false;
  if (MEAT_FISH_KEYWORD_RE.test(cleaned)) return true;
  if (KEEMA_KEYWORD_RE.test(cleaned) && !PLANT_KEEMA_RE.test(cleaned)) return true;
  const tableAllergens = Object.prototype.hasOwnProperty.call(DISH_ALLERGEN_MAP, cleaned)
    ? DISH_ALLERGEN_MAP[cleaned]
    : [];
  return tableAllergens.includes("fish") || tableAllergens.includes("shellfish");
}

/**
 * Return true if the dish name clearly indicates egg (excluding "eggless" and "eggplant").
 * @param {string} dishName
 * @returns {boolean}
 */
export function isEggDishName(dishName) {
  const cleaned = cleanDishName(dishName);
  if (!cleaned) return false;
  if (EGGLESS_KEYWORD_RE.test(cleaned)) return false;
  if (EGG_KEYWORD_RE.test(cleaned)) return true;
  const tableAllergens = Object.prototype.hasOwnProperty.call(DISH_ALLERGEN_MAP, cleaned)
    ? DISH_ALLERGEN_MAP[cleaned]
    : [];
  return tableAllergens.includes("egg");
}

function extractDishNameAndType(dishOrName, explicitDishType) {
  if (typeof dishOrName === "string") {
    return {
      name: dishOrName.trim(),
      dishType: explicitDishType || null
    };
  }
  if (dishOrName && typeof dishOrName === "object") {
    const name =
      typeof dishOrName.dish === "string"
        ? dishOrName.dish.trim()
        : typeof dishOrName.name === "string"
          ? dishOrName.name.trim()
          : typeof dishOrName.item === "string"
            ? dishOrName.item.trim()
            : "";
    const dishType = explicitDishType ?? dishOrName.type ?? dishOrName.dishType ?? null;
    return { name, dishType };
  }
  return { name: "", dishType: explicitDishType || null };
}

/**
 * Strict unified check used everywhere food is offered or suggested:
 * enforces diet (name keywords AND dishType), allergies (including unknown-ingredient
 * exclusion when user has any allergy), and dislikes (incl. "without onion and garlic").
 * @param {string | object} dishOrName
 * @param {{
 *   diet?: "veg" | "egg" | "nonveg" | string,
 *   allergies?: string[],
 *   dislikes?: string[],
 *   dishType?: string | null
 * }} [prefs]
 * @returns {boolean}
 */
export function isDishAllowedForPreferences(
  dishOrName,
  { diet = "nonveg", allergies = [], dislikes = [], dishType = null } = {}
) {
  const { name, dishType: resolvedType } = extractDishNameAndType(dishOrName, dishType);
  if (!name) return false;

  const normalizedDiet = normalizeDietPreference(diet);
  if (normalizedDiet !== "nonveg") {
    const allowedSet = ALLOWED_TYPES_BY_DIET_PREF[normalizedDiet];
    if (resolvedType && typeof resolvedType === "string") {
      const cleanType = resolvedType.trim().toLowerCase();
      if (cleanType && !allowedSet.has(cleanType)) {
        return false;
      }
    }
    // Always enforce dish-name check even if a dish was mislabeled as "veg" or "egg"
    if (isNonVegDishName(name)) {
      return false;
    }
    if (normalizedDiet === "veg" && isEggDishName(name)) {
      return false;
    }
  }

  if (matchesUserAllergyOrDislike(name, allergies, dislikes)) {
    return false;
  }

  return true;
}

/**
 * Filter any list of dish strings or dish objects against diet, allergies, and dislikes.
 * @template T
 * @param {Array<T>} list
 * @param {{
 *   diet?: "veg" | "egg" | "nonveg" | string,
 *   allergies?: string[],
 *   dislikes?: string[]
 * }} [prefs]
 * @returns {Array<T>}
 */
export function filterDishesForPreferences(list, prefs = {}) {
  if (!Array.isArray(list) || list.length === 0) return [];
  return list.filter((entry) => isDishAllowedForPreferences(entry, prefs));
}

/**
 * Warning helper for manual dish additions: when a person explicitly adds a dish
 * containing their allergen (or with unknown ingredients while they have an allergy),
 * return `{ blocked, matchedAllergens, isUnknownIngredients, message }` so the UI can warn first.
 * @param {string} dishName
 * @param {Array<string>} [allergies]
 * @returns {{
 *   blocked: boolean,
 *   matchedAllergens: string[],
 *   isUnknownIngredients: boolean,
 *   message: string
 * }}
 */
export function getAllergenWarningForManualAdd(dishName, allergies = []) {
  const cleanName = typeof dishName === "string" ? dishName.trim() : "";
  const normalizedUser = normalizeAllergies(allergies);
  if (!cleanName || normalizedUser.length === 0) {
    return {
      blocked: false,
      matchedAllergens: [],
      isUnknownIngredients: false,
      message: ""
    };
  }

  const info = getDishAllergenInfo(cleanName, normalizedUser);
  if (info.matchedAllergens.length > 0) {
    const verb = info.inTable ? "contains" : "may contain";
    return {
      blocked: true,
      matchedAllergens: info.matchedAllergens,
      isUnknownIngredients: info.isUnknownIngredients,
      message: `${cleanName} ${verb} ${info.labels.join(", ")}. Are you sure you want to add it?`
    };
  }

  if (info.isUnknownIngredients) {
    return {
      blocked: true,
      matchedAllergens: [],
      isUnknownIngredients: true,
      message: `Ingredients in ${cleanName} aren't listed here, so check with the mess staff. Are you sure you want to add it?`
    };
  }

  return {
    blocked: false,
    matchedAllergens: [],
    isUnknownIngredients: false,
    message: ""
  };
}

/**
 * Uniform filter across plans, add-ons, next best bite, and menu picker:
 * returns true if a dish matches a user's allergies (including unknown-ingredient
 * dishes not in data/dishes.csv when user has any allergy) or dislikes.
 * @param {string} dishName
 * @param {Array<string>} [userAllergies]
 * @param {Array<string>} [userDislikes]
 * @returns {boolean}
 */
export function matchesUserAllergyOrDislike(dishName, userAllergies = [], userDislikes = []) {
  if (matchesUserDislike(dishName, userDislikes)) return true;
  const info = getDishAllergenInfo(dishName, userAllergies);
  return info.matchedAllergens.length > 0 || info.isUnknownIngredients;
}

/**
 * Inspect all items in a saved meal or favourite against the user's allergen list.
 * Never says a meal is safe.
 * @param {Array<object | string>} items
 * @param {Array<string>} [userAllergies]
 * @returns {{
 *   matchedAllergens: string[],
 *   isUnknownIngredients: boolean,
 *   badgeText: string | null,
 *   labels: string[]
 * }}
 */
export function getMealAllergenInfo(items = [], userAllergies = []) {
  const normalizedUser = normalizeAllergies(userAllergies);
  if (normalizedUser.length === 0 || !Array.isArray(items) || items.length === 0) {
    return {
      matchedAllergens: [],
      isUnknownIngredients: false,
      badgeText: null,
      labels: []
    };
  }

  const matchedSet = new Set();
  let hasConfirmedMatch = false;
  let hasUnknownIngredients = false;

  for (const entry of items) {
    const rawName =
      typeof entry === "string"
        ? entry
        : typeof entry?.item === "string"
          ? entry.item
          : typeof entry?.dish === "string"
            ? entry.dish
            : typeof entry?.name === "string"
              ? entry.name
              : "";
    if (!rawName.trim()) continue;
    const info = getDishAllergenInfo(rawName, normalizedUser);
    for (const id of info.matchedAllergens) {
      matchedSet.add(id);
    }
    if (info.inTable && info.matchedAllergens.length > 0) {
      hasConfirmedMatch = true;
    }
    if (info.isUnknownIngredients) {
      hasUnknownIngredients = true;
    }
  }

  const matchedAllergens = ALLERGEN_OPTIONS.map((opt) => opt.id).filter((id) =>
    matchedSet.has(id)
  );
  const labels = matchedAllergens.map(getAllergenLabel);

  let badgeText = null;
  if (labels.length > 0) {
    badgeText = hasConfirmedMatch
      ? `Contains ${labels.join(", ")}`
      : `May contain ${labels.join(", ")}`;
  } else if (hasUnknownIngredients) {
    badgeText = "Ingredients not known";
  }

  return {
    matchedAllergens,
    isUnknownIngredients: hasUnknownIngredients,
    badgeText,
    labels
  };
}
