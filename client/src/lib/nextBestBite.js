import { getLogicalDayKey } from "./dayBoundary.js";
import {
  cleanDishName,
  matchesUserAllergyOrDislike
} from "./allergens.js";
import {
  calculateMealTotals,
  createItemFromFoodMatch,
  formatNumber
} from "./nutrition.js";
import { findMenuDayForDate } from "./planClient.js";
import { round1 } from "./portions.js";
import { generateUuidV4 } from "./uuid.js";

const ALLOWED_TYPES_BY_DIET = {
  veg: new Set(["veg"]),
  egg: new Set(["veg", "egg"]),
  nonveg: new Set(["veg", "egg", "nonveg", "unknown"])
};

function inferDefaultPortion(cleanedDish) {
  if (/^(butter|fruit jam|peanut butter|mango pickle|coconut chutney|green chutney|tamarind chutney|tomato ketchup)$/.test(cleanedDish)) {
    return { defaultUnit: "tablespoon", defaultGrams: 15 };
  }
  if (/^(bread slice|butter toast|jam toast|cheese slice)$/.test(cleanedDish)) {
    return {
      defaultUnit: "slice",
      defaultGrams: cleanedDish === "cheese slice" ? 20 : 35
    };
  }
  if (/^(tea|coffee|black tea|black coffee|milk)$/.test(cleanedDish)) {
    return { defaultUnit: "cup", defaultGrams: 150 };
  }
  if (/^(cold coffee|buttermilk|sweet lassi|banana shake|mango shake|nimbu pani)$/.test(cleanedDish)) {
    return { defaultUnit: "glass", defaultGrams: 200 };
  }
  if (/^(chapati|butter chapati|tandoori roti|missi roti|puri)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 30 };
  }
  if (/^(plain naan|butter naan|plain paratha|aloo paratha|paneer paratha|gobi paratha|onion paratha|methi paratha|laccha paratha|bhatura|kulcha|bhakri)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 70 };
  }
  if (/^(idli|medu vada|gulab jamun|rasgulla)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 40 };
  }
  if (/^(boiled egg)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 50 };
  }
  if (/^(samosa|kachori|bread pakora|onion pakora|aloo bonda|veg cutlet)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 65 };
  }
  if (/^(plain dosa|masala dosa|uttapam|besan chilla|moong dal chilla|plain omelette|bread omelette)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 100 };
  }
  if (/^(veg sandwich|cheese sandwich|paneer sandwich|veg burger|paneer tikka roll|chicken roll|egg roll)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 140 };
  }
  if (/^(papad|fried papad)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 15 };
  }
  if (/^(banana|apple)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: cleanedDish === "banana" ? 110 : 150 };
  }
  if (/^(veg momos)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 120 };
  }
  if (/^(besan laddu|boondi laddu)$/.test(cleanedDish)) {
    return { defaultUnit: "pieces", defaultGrams: 45 };
  }
  if (/^(rice kheer|suji halwa|gajar halwa|vermicelli kheer|custard|ice cream|jalebi)$/.test(cleanedDish)) {
    return { defaultUnit: "katori", defaultGrams: 100 };
  }
  if (/^(green salad|sprouts salad)$/.test(cleanedDish)) {
    return { defaultUnit: "katori", defaultGrams: 80 };
  }
  return { defaultUnit: "katori", defaultGrams: 150 };
}

/**
 * Typical cooked-and-served Indian hostel mess values synced with data/dishes.csv.
 * Format: [dish, other_names, kcal, protein, carbs, fat] per 100g.
 */
const TYPICAL_DISH_ROWS = [
  ["Chapati", "roti|phulka|fulka|tawa roti", 300, 10, 53.3, 4.4],
  ["Butter Chapati", "butter roti|ghee roti|ghee chapati", 340, 9.5, 50, 11],
  ["Tandoori Roti", "tandoori chapati", 295, 9.5, 55, 4],
  ["Plain Naan", "naan", 310, 9, 55, 6],
  ["Butter Naan", "garlic naan|garlic butter naan", 345, 8.5, 52, 11.5],
  ["Plain Paratha", "paratha|tawa paratha|triangle paratha", 315, 7.5, 46, 11],
  ["Aloo Paratha", "alu paratha|potato paratha", 265, 5.5, 38, 10],
  ["Paneer Paratha", "cottage cheese paratha", 285, 9.5, 35, 12],
  ["Gobi Paratha", "gobhi paratha|cauliflower paratha", 250, 5.5, 36, 9],
  ["Onion Paratha", "pyaz paratha|pyaaz paratha", 260, 5.5, 38, 9.5],
  ["Methi Paratha", "thepla|fenugreek paratha", 280, 7, 40, 10],
  ["Laccha Paratha", "lachha paratha|layered paratha", 340, 7, 45, 14.5],
  ["Puri", "poori|wheat poori", 350, 7.5, 46, 15],
  ["Bhatura", "bhature|bhatoora", 340, 7.5, 45, 14.5],
  ["Kulcha", "plain kulcha|aloo kulcha", 295, 8, 50, 7],
  ["Missi Roti", "besan roti", 290, 11, 46, 6.5],
  ["Bhakri", "jowar bhakri|bajra roti", 265, 7, 51, 3.5],
  ["Bread Slice", "white bread|brown bread|toast|bread", 265, 8.5, 49, 3.5],
  ["Butter Toast", "bread butter|toast with butter", 340, 7.5, 41, 16],
  ["Jam Toast", "bread jam|toast with jam", 280, 6, 56, 3],
  ["Steamed Rice", "plain rice|boiled rice|chawal|rice|white rice", 130, 2.7, 28.2, 0.3],
  ["Jeera Rice", "cumin rice", 165, 3.2, 29, 4],
  ["Veg Pulao", "vegetable pulao|veg pulav|pulao", 160, 3.5, 27, 4.2],
  ["Peas Pulao", "matar pulao|mattar pulao", 160, 3.8, 27.5, 3.8],
  ["Veg Biryani", "vegetable biryani", 175, 4, 27, 5.5],
  ["Chicken Biryani", "murgh biryani", 195, 11, 22, 7],
  ["Egg Biryani", "anda biryani", 185, 7.5, 23, 6.8],
  ["Curd Rice", "dahi chawal|thayir sadam", 125, 3.5, 19, 3.8],
  ["Lemon Rice", "chitranna|nimbu chawal", 170, 3, 29, 4.5],
  ["Tamarind Rice", "puliyogare|pulihora", 180, 3.2, 31, 4.8],
  ["Tomato Rice", "tamatar chawal", 155, 3, 26, 4.2],
  ["Khichdi", "dal khichdi|moong dal khichdi|masala khichdi", 125, 4.2, 20.5, 2.8],
  ["Veg Fried Rice", "fried rice|chinese fried rice", 175, 3.5, 27, 5.8],
  ["Egg Fried Rice", "anda fried rice", 190, 6.5, 25, 7],
  ["Schezwan Fried Rice", "schezwan rice", 180, 3.5, 27, 6.2],
  ["Yellow Dal", "dal tadka|dal fry|arhar dal|toor dal|moong dal|dal", 110, 6, 15, 3],
  ["Dal Makhani", "kaali dal|black dal|urad dal makhani", 150, 5.5, 14, 8],
  ["Masoor Dal", "red lentil dal", 108, 6.2, 14.8, 2.6],
  ["Chana Dal", "bengal gram dal", 125, 6.8, 17.5, 3],
  ["Dal Palak", "spinach dal", 105, 5.8, 13.5, 3],
  ["Rajma", "rajma masala|rajma curry|kidney beans curry", 135, 6.5, 18.5, 3.8],
  ["Chole", "chana masala|chhole|chickpea curry|kabuli chana", 150, 6.8, 20.5, 4.5],
  ["Kala Chana", "black chana curry|desi chana", 140, 7.5, 19, 3.8],
  ["Sambar", "sambhar|south indian sambar", 75, 3.2, 11, 2],
  ["Rasam", "tomato rasam", 40, 1.2, 6.5, 1],
  ["Kadhi Pakora", "kadhi|punjabi kadhi|besan kadhi", 120, 4, 11.5, 6.5],
  ["Kootu", "vegetable kootu", 95, 4, 12, 3.5],
  ["Aloo Gobi", "aloo gobhi|potato cauliflower", 115, 2.5, 14.5, 5.2],
  ["Aloo Matar", "aloo mutter|potato peas curry", 110, 3, 14, 4.5],
  ["Aloo Jeera", "jeera aloo|cumin potatoes", 135, 2.5, 19.5, 5.2],
  ["Dum Aloo", "kashmiri dum aloo|aloo dum", 145, 2.5, 16, 7.8],
  ["Aloo Palak", "spinach potato", 100, 2.8, 12, 4.5],
  ["Bhindi Masala", "aloo bhindi|bhindi do pyaza|okra fry", 125, 2.5, 11, 8],
  ["Mix Veg", "mixed vegetable curry|mix veg sabzi|veg jalfrezi", 115, 3, 11.5, 6.2],
  ["Baingan Bharta", "brinjal bharta|roasted eggplant", 105, 2, 9.5, 6.5],
  ["Aloo Baingan", "potato brinjal curry", 105, 2.2, 12.5, 5],
  ["Cabbage Sabzi", "patta gobhi|cabbage poriyal|cabbage peas", 85, 2.2, 8.5, 4.8],
  ["Lauki Sabzi", "ghiya|bottle gourd curry|lauki chana", 75, 1.8, 8.5, 3.8],
  ["Turai Sabzi", "tori|ridge gourd curry", 70, 1.5, 7.5, 3.8],
  ["Tinda Masala", "apple gourd curry", 75, 1.8, 8, 4],
  ["Karela Sabzi", "bharwa karela|bitter gourd fry", 120, 2.5, 10, 7.8],
  ["Matar Mushroom", "mushroom masala|mushroom mutter", 120, 4.2, 9, 7.5],
  ["Soya Chunks Curry", "nutrela|soybean curry|soya keema", 140, 12, 11, 5.2],
  ["Veg Kofta", "malai kofta|lauki kofta", 185, 4, 13, 13],
  ["Veg Korma", "vegetable kurma|navratan korma", 145, 3.2, 12, 9.2],
  ["Sukha Chana", "chana masala dry", 165, 8, 23, 4.5],
  ["Methi Aloo", "fenugreek potato", 120, 2.8, 15, 5.5],
  ["Shimla Mirch Aloo", "capsicum potato", 110, 2.2, 14, 5],
  ["Kathal Sabzi", "jackfruit curry", 135, 2.8, 16, 6.5],
  ["Gatte Ki Sabzi", "besan gatta", 155, 5.5, 15, 8],
  ["Veg Manchurian", "gobi manchurian|manchurian gravy", 165, 3.5, 20, 7.8],
  ["Chole Bhature", "chhole bhature", 270, 7, 34, 11.5],
  ["Paneer Butter Masala", "paneer makhani|shahi paneer", 215, 7.5, 8.2, 17],
  ["Kadai Paneer", "karahi paneer", 190, 8, 7.5, 14.2],
  ["Matar Paneer", "mutter paneer", 175, 7.8, 9.5, 11.8],
  ["Palak Paneer", "saag paneer", 160, 8, 6.5, 11.5],
  ["Paneer Bhurji", "scrambled paneer", 205, 11, 5.5, 15.5],
  ["Chilli Paneer", "chilli paneer dry|chilli paneer gravy", 195, 9, 11, 12.8],
  ["Paneer Tikka", "tandoori paneer", 210, 13, 6, 15],
  ["Paneer Do Pyaza", "paneer pyaaza", 185, 8.5, 8, 13.2],
  ["Paneer Tikka Roll", "paneer kathi roll|paneer wrap", 235, 9.5, 26, 10.2],
  ["Plain Paneer", "raw paneer|cottage cheese", 265, 18.3, 3.5, 20],
  ["Boiled Egg", "anda|egg boiled", 155, 13, 1.1, 10.6],
  ["Egg Curry", "anda curry", 155, 9.5, 6.5, 10],
  ["Egg Bhurji", "anda bhurji|scrambled eggs", 175, 11, 4.5, 12.5],
  ["Plain Omelette", "omelette|egg omelette|masala omelette", 185, 11.5, 3, 14],
  ["Bread Omelette", "egg sandwich|omelette bread", 235, 10.5, 24, 10.8],
  ["Chicken Curry", "murgh curry|home style chicken curry", 165, 15, 5, 9.5],
  ["Butter Chicken", "murgh makhani", 195, 13.5, 7.5, 12.2],
  ["Kadai Chicken", "karahi chicken", 175, 15.5, 5.5, 10],
  ["Chicken Tikka", "tandoori chicken", 180, 21, 3.5, 9],
  ["Chilli Chicken", "chicken manchurian", 185, 14.5, 11, 9.2],
  ["Chicken Roll", "chicken kathi roll|chicken wrap", 235, 13.5, 24, 9.5],
  ["Egg Roll", "anda roll|egg kathi roll", 225, 9.5, 25, 9.5],
  ["Fish Curry", "machli curry", 145, 14.5, 4.5, 7.5],
  ["Fish Fry", "fried fish", 215, 18, 7, 12.8],
  ["Poha", "kanda poha|aloo poha|flattened rice", 140, 3, 25, 3.2],
  ["Upma", "suji upma|rava upma", 145, 3.5, 23.5, 4],
  ["Idli", "plain idli|steamed idli|rava idli", 145, 4.5, 29, 1.2],
  ["Medu Vada", "vada|uzhunnu vada|sambar vada", 270, 7, 28, 14.5],
  ["Plain Dosa", "sada dosa", 215, 5, 36, 5.5],
  ["Masala Dosa", "aloo masala dosa", 195, 4.2, 30, 6.5],
  ["Uttapam", "onion uttapam|veg uttapam|uthappam", 175, 4.8, 28, 4.8],
  ["Besan Chilla", "besan cheela|gram flour pancake", 185, 9, 21, 7],
  ["Moong Dal Chilla", "moong chilla", 165, 9.5, 19, 5.5],
  ["Semiya Upma", "vermicelli upma|sevai", 155, 3.8, 26, 4],
  ["Pongal", "ven pongal|khara pongal", 160, 4.2, 23, 5.6],
  ["Daliya", "dalia|broken wheat porridge|sweet daliya", 115, 3.5, 21, 1.8],
  ["Oats Porridge", "masala oats|milk oats", 105, 4, 17, 2.3],
  ["Cornflakes with Milk", "cornflakes", 95, 3.2, 17.5, 1.4],
  ["Sprouts Salad", "moong sprouts|kala chana sprouts", 105, 7.5, 16.5, 1],
  ["Pav Bhaji", "pao bhaji", 180, 4, 25, 7],
  ["Misal Pav", "usal pav", 175, 5.5, 24, 6.2],
  ["Aloo Sabzi", "puri bhaji|aloo rasedar", 100, 2, 14.5, 3.8],
  ["Samosa", "aloo samosa|punjabi samosa", 275, 4.5, 32, 14.2],
  ["Kachori", "dal kachori|pyaz kachori", 310, 6, 33, 17],
  ["Bread Pakora", "bread pakoda", 265, 6, 28, 14.2],
  ["Onion Pakora", "pyaz pakoda|bhajiya|kanda bhaji", 285, 5.5, 28, 16.8],
  ["Aloo Bonda", "batata vada|aloo vada", 235, 4.2, 28, 11.8],
  ["Veg Cutlet", "vegetable cutlet|aloo tikki", 215, 4.5, 27, 10],
  ["Veg Sandwich", "grilled veg sandwich|club sandwich", 195, 5.5, 26, 7.5],
  ["Cheese Sandwich", "grilled cheese sandwich", 265, 9, 24, 14.8],
  ["Paneer Sandwich", "grilled paneer sandwich", 235, 10, 22, 11.8],
  ["Veg Burger", "aloo tikki burger", 245, 6, 30, 11.2],
  ["Veg Chowmein", "hakka noodles|veg noodles|chowmein", 165, 4, 25, 5.5],
  ["Egg Noodles", "egg chowmein", 185, 7, 23, 7.2],
  ["Masala Maggi", "maggi|instant noodles", 170, 4, 24, 6.5],
  ["White Sauce Pasta", "pasta|macaroni", 175, 5, 23, 7],
  ["Red Sauce Pasta", "masala pasta", 145, 4.5, 23.5, 3.6],
  ["Veg Momos", "steamed momos", 175, 5.5, 27, 5],
  ["French Fries", "finger chips", 295, 3.5, 38, 14.5],
  ["Dhokla", "khaman dhokla", 155, 5.5, 24, 4],
  ["Bhel Puri", "bhelpuri|jhalmuri", 195, 4.5, 31, 6],
  ["Roasted Peanuts", "singdana|moongfali", 575, 25, 18, 45],
  ["Curd", "dahi|plain yogurt|yogurt", 60, 3.5, 4.7, 3],
  ["Boondi Raita", "raita|veg raita|cucumber raita", 85, 3.5, 7.5, 4.5],
  ["Papad", "roasted papad", 355, 21, 58, 4],
  ["Fried Papad", "tala papad", 430, 17, 48, 19],
  ["Green Salad", "kachumber|cucumber tomato salad", 25, 1.2, 4.5, 0.2],
  ["Coconut Chutney", "nariyal chutney", 185, 2.8, 8, 16],
  ["Green Chutney", "mint chutney|pudina chutney|dhaniya chutney", 55, 2, 7.5, 2],
  ["Tamarind Chutney", "imli chutney|meethi chutney", 180, 1, 42, 0.5],
  ["Tomato Ketchup", "tomato sauce", 110, 1.2, 26, 0.2],
  ["Butter", "table butter|amul butter|salted butter", 720, 0.8, 0.1, 80],
  ["Fruit Jam", "jam|mixed fruit jam", 270, 0.4, 67, 0.1],
  ["Peanut Butter", "creamy peanut butter|crunchy peanut butter", 595, 25, 20, 46],
  ["Mango Pickle", "achar|achaar|pickle|mixed pickle", 185, 2, 10, 15],
  ["Milk", "boiled milk|toned milk|warm milk", 62, 3.2, 4.8, 3.2],
  ["Cheese Slice", "processed cheese|cheese cube", 310, 20, 2, 25],
  ["Tea", "chai|masala chai|milk tea", 55, 1.8, 7.5, 2],
  ["Coffee", "milk coffee|hot coffee|filter coffee", 65, 2, 8.5, 2.5],
  ["Black Tea", "lemon tea", 15, 0.2, 3.5, 0],
  ["Black Coffee", "americano", 5, 0.3, 0.8, 0],
  ["Cold Coffee", "iced coffee", 95, 2.8, 13, 3.5],
  ["Buttermilk", "chaas|chaach|mattha", 30, 1.5, 2.5, 1.5],
  ["Sweet Lassi", "lassi", 95, 3, 13.5, 3.2],
  ["Banana Shake", "banana milkshake", 105, 2.8, 17.5, 2.6],
  ["Mango Shake", "mango milkshake", 110, 2.5, 19, 2.6],
  ["Nimbu Pani", "lemonade|shikanji", 40, 0.1, 10, 0],
  ["Banana", "ripe banana|kela", 90, 1.1, 22.8, 0.3],
  ["Apple", "seb", 52, 0.3, 13.8, 0.2],
  ["Gulab Jamun", "gulab jamoon", 320, 4, 52, 11],
  ["Rasgulla", "rosogolla", 185, 4, 40, 1],
  ["Rice Kheer", "kheer|payasam", 140, 3.8, 22, 4],
  ["Suji Halwa", "sheera|rava kesari", 245, 3, 38, 9],
  ["Gajar Halwa", "carrot halwa", 225, 3.5, 30, 10],
  ["Jalebi", "crispy jalebi", 365, 3.2, 62, 11.5],
  ["Besan Laddu", "besan ladoo", 450, 9, 52, 23],
  ["Boondi Laddu", "motichoor laddu", 390, 5.5, 61, 14],
  ["Vermicelli Kheer", "seviyan kheer|semiya payasam", 145, 3.8, 23, 4.2],
  ["Custard", "fruit custard", 115, 3, 19, 3],
  ["Ice Cream", "vanilla ice cream", 205, 3.5, 24, 10.5]
];

const TYPICAL_DISH_MAP = new Map();
for (const [dish, otherNamesRaw, kcal, protein, carbs, fat] of TYPICAL_DISH_ROWS) {
  const cleanedDish = cleanDishName(dish);
  const { defaultUnit, defaultGrams } = inferDefaultPortion(cleanedDish);
  const record = {
    dish,
    cleanedDish,
    per100g: { kcal, protein, carbs, fat },
    defaultUnit,
    defaultGrams,
    nutritionSource: "typical-value"
  };
  if (!TYPICAL_DISH_MAP.has(cleanedDish)) {
    TYPICAL_DISH_MAP.set(cleanedDish, record);
  }
  for (const alias of otherNamesRaw.split("|")) {
    const cleanedAlias = cleanDishName(alias);
    if (cleanedAlias && !TYPICAL_DISH_MAP.has(cleanedAlias)) {
      TYPICAL_DISH_MAP.set(cleanedAlias, record);
    }
  }
}

/**
 * Exact cleaned-name lookup against the typical-values table.
 * @param {string} dishName
 * @returns {object | null}
 */
export function lookupTypicalDish(dishName) {
  const cleaned = cleanDishName(dishName);
  if (!cleaned) return null;
  const hit = TYPICAL_DISH_MAP.get(cleaned);
  if (!hit) return null;
  return {
    ...hit,
    per100g: { ...hit.per100g }
  };
}

function formatUnitLabel(unit, quantity) {
  if (unit === "pieces") return quantity === 1 ? "piece" : "pieces";
  if (unit === "slice") return quantity === 1 ? "slice" : "slices";
  if (unit === "tablespoon") return "tbsp";
  if (unit === "cup") return quantity === 1 ? "cup" : "cups";
  if (unit === "glass") return quantity === 1 ? "glass" : "glasses";
  if (unit === "serving") return quantity === 1 ? "serving" : "servings";
  return unit || "serving";
}

/**
 * Format suggestion string:
 * "Add 1 katori of dal: about 10 g protein, 165 kcal"
 * @param {{ dish: string, quantity: number, unit: string, protein: number, kcal: number }} suggestion
 * @returns {string}
 */
export function formatNextBestBiteText(suggestion) {
  if (!suggestion) return "";
  const qty = Number(suggestion.quantity) || 1;
  const unitLabel = formatUnitLabel(suggestion.unit, qty);
  const protein = formatNumber(Math.round(Number(suggestion.protein) || 0));
  const kcal = formatNumber(Math.round(Number(suggestion.kcal) || 0));
  return `Add ${qty} ${unitLabel} of ${suggestion.dish}: about ${protein} g protein, ${kcal} kcal`;
}

function resolveCandidateNutrition(menuEntry, planMealItems) {
  const dishName = typeof menuEntry?.dish === "string" ? menuEntry.dish.trim() : "";
  if (!dishName) return null;

  const typical = lookupTypicalDish(dishName);
  if (typical) {
    const grams = typical.defaultGrams;
    const per100g = typical.per100g;
    return {
      dish: dishName,
      canonicalKey: typical.cleanedDish,
      unit: typical.defaultUnit,
      grams,
      kcal: Math.round((grams * per100g.kcal) / 100),
      protein: round1((grams * per100g.protein) / 100),
      carbs: round1((grams * per100g.carbs) / 100),
      fat: round1((grams * per100g.fat) / 100),
      per100g,
      nutritionSource: "typical-value"
    };
  }

  // Fallback to explicit menu entry nutrition or planned item nutrition if available
  const explicitPer100g =
    menuEntry?.per100g && typeof menuEntry.per100g.kcal === "number" ? menuEntry.per100g : null;
  if (explicitPer100g) {
    const grams =
      typeof menuEntry.defaultGrams === "number" && menuEntry.defaultGrams > 0
        ? menuEntry.defaultGrams
        : 150;
    const unit = menuEntry.defaultUnit || "katori";
    return {
      dish: dishName,
      canonicalKey: cleanDishName(dishName),
      unit,
      grams,
      kcal: Math.round((grams * explicitPer100g.kcal) / 100),
      protein: round1((grams * (explicitPer100g.protein || 0)) / 100),
      carbs: round1((grams * (explicitPer100g.carbs || 0)) / 100),
      fat: round1((grams * (explicitPer100g.fat || 0)) / 100),
      per100g: { ...explicitPer100g },
      nutritionSource: menuEntry.nutritionSource || "typical-value"
    };
  }

  const cleaned = cleanDishName(dishName);
  const planMatch = (planMealItems || []).find((p) => cleanDishName(p?.dish) === cleaned);
  if (planMatch?.per100g && typeof planMatch.per100g.kcal === "number") {
    const qty = Number(planMatch.quantity) || 1;
    const grams = qty > 0 && planMatch.grams > 0 ? round1(planMatch.grams / qty) : 150;
    const per100g = planMatch.per100g;
    return {
      dish: dishName,
      canonicalKey: cleaned,
      unit: planMatch.unit || "katori",
      grams,
      kcal: Math.round((grams * per100g.kcal) / 100),
      protein: round1((grams * (per100g.protein || 0)) / 100),
      carbs: round1((grams * (per100g.carbs || 0)) / 100),
      fat: round1((grams * (per100g.fat || 0)) / 100),
      per100g: { ...per100g },
      nutritionSource: planMatch.nutritionSource || "gemini-estimate"
    };
  }

  return null;
}

/**
 * Compute one "Next best bite" suggestion for a logged meal:
 * - Suggests one dish from that meal's menu, NOT already on the plate
 * - Best closes the remaining protein gap for the day without passing the day's calorie target
 * - Respects diet, allergies (including unknown-ingredient exclusion), and dislikes
 * - Returns null if dismissed for that meal, day is on/over calorie or protein target,
 *   menu is missing, or no suitable dish exists.
 *
 * @param {{
 *   meal?: object | null,
 *   dayMeals?: Array<object>,
 *   menu?: object | null,
 *   todayPlan?: object | null,
 *   targets?: { kcal: number, protein: number } | null,
 *   diet?: "veg" | "egg" | "nonveg",
 *   preferences?: { allergies?: string[], dislikes?: string[] },
 *   dismissedIds?: Array<string> | Set<string>
 * }} params
 */
export function computeNextBestBite({
  meal = null,
  dayMeals = [],
  menu = null,
  todayPlan = null,
  targets = null,
  diet = "nonveg",
  preferences = {},
  dismissedIds = []
} = {}) {
  if (!meal || !meal.mealType || !menu) return null;
  if (!targets || typeof targets.kcal !== "number" || targets.kcal <= 0) return null;
  if (typeof targets.protein !== "number" || targets.protein <= 0) return null;

  const dismissedSet = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds || []);
  if (meal.id && dismissedSet.has(meal.id)) {
    return null;
  }

  const safeDayMeals = Array.isArray(dayMeals) && dayMeals.length > 0 ? dayMeals : [meal];
  const dayTotals = calculateMealTotals(
    safeDayMeals.flatMap((m) => (Array.isArray(m?.items) ? m.items : []))
  );

  const remainingKcal = Math.round(targets.kcal - dayTotals.kcal);
  const remainingProtein = Math.round(targets.protein - dayTotals.protein);
  if (remainingKcal <= 0 || remainingProtein <= 0) {
    return null;
  }

  const mealDayKey =
    meal.dayKey || (meal.timestamp ? getLogicalDayKey(meal.timestamp) : getLogicalDayKey(new Date()));
  const menuDay = findMenuDayForDate(menu, mealDayKey);
  const menuDishes = Array.isArray(menuDay?.meals?.[meal.mealType])
    ? menuDay.meals[meal.mealType]
    : [];
  if (menuDishes.length === 0) {
    return null;
  }

  const normalizedDiet = ALLOWED_TYPES_BY_DIET[diet] ? diet : "nonveg";
  const allowedTypes = ALLOWED_TYPES_BY_DIET[normalizedDiet];
  const userAllergies = Array.isArray(preferences?.allergies) ? preferences.allergies : [];
  const userDislikes = Array.isArray(preferences?.dislikes) ? preferences.dislikes : [];

  // Track dishes already on this meal's plate (exact cleaned name + canonical typical dish)
  const plateNames = new Set();
  const plateCanonical = new Set();
  for (const item of meal.items || []) {
    const cleaned = cleanDishName(item?.item);
    if (!cleaned) continue;
    plateNames.add(cleaned);
    const hit = lookupTypicalDish(cleaned);
    if (hit) {
      plateCanonical.add(hit.cleanedDish);
    }
  }

  const planMealItems = Array.isArray(todayPlan?.meals?.[meal.mealType])
    ? todayPlan.meals[meal.mealType]
    : [];

  const candidates = [];
  const seenCandidates = new Set();

  for (const entry of menuDishes) {
    if (!entry || typeof entry !== "object") continue;
    const dishName = typeof entry.dish === "string" ? entry.dish.trim() : "";
    if (!dishName) continue;

    const cleaned = cleanDishName(dishName);
    if (!cleaned || seenCandidates.has(cleaned)) continue;
    seenCandidates.add(cleaned);

    const dishType = ["veg", "egg", "nonveg", "unknown"].includes(entry.type)
      ? entry.type
      : "unknown";
    if (!allowedTypes.has(dishType)) continue;

    if (matchesUserAllergyOrDislike(dishName, userAllergies, userDislikes)) {
      continue;
    }

    const nutrition = resolveCandidateNutrition(entry, planMealItems);
    if (!nutrition) continue;

    // Exclude dishes already on the plate
    if (plateNames.has(cleaned) || plateCanonical.has(nutrition.canonicalKey)) {
      continue;
    }

    // Never pass the day's calorie target; must provide meaningful protein
    if (nutrition.kcal <= 0 || nutrition.kcal > remainingKcal || nutrition.protein <= 0) {
      continue;
    }

    candidates.push(nutrition);
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => {
    const aClosure = Math.min(a.protein, remainingProtein);
    const bClosure = Math.min(b.protein, remainingProtein);
    if (Math.abs(bClosure - aClosure) > 0.05) {
      return bClosure - aClosure;
    }
    const aDensity = a.protein / a.kcal;
    const bDensity = b.protein / b.kcal;
    if (Math.abs(bDensity - aDensity) > 0.001) {
      return bDensity - aDensity;
    }
    if (a.kcal !== b.kcal) {
      return a.kcal - b.kcal;
    }
    return a.dish.localeCompare(b.dish);
  });

  const best = candidates[0];
  const itemPayload = createItemFromFoodMatch(
    {
      dish: best.dish,
      per100g: best.per100g,
      defaultUnit: best.unit,
      defaultGrams: best.grams
    },
    generateUuidV4()
  );
  itemPayload.nutritionSource = best.nutritionSource;

  const suggestion = {
    mealId: meal.id || null,
    mealType: meal.mealType,
    dish: best.dish,
    quantity: 1,
    unit: best.unit,
    grams: best.grams,
    kcal: best.kcal,
    protein: best.protein,
    carbs: best.carbs,
    fat: best.fat,
    per100g: best.per100g,
    nutritionSource: best.nutritionSource,
    remainingKcal,
    remainingProtein,
    itemPayload
  };

  return {
    ...suggestion,
    text: formatNextBestBiteText(suggestion)
  };
}
