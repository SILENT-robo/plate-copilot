import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  VAGUE_DISH_NAMES,
  getVagueDishInfo,
  isDietUnknownForVagueDish,
  isVagueDishName,
  matchDish
} from "../../data/dishMatch.js";
import { findDishSpec } from "../../data/dishesTable.js";
import {
  ALLERGEN_OPTIONS,
  cleanDishName,
  getDishAllergenInfo,
  getMealAllergenInfo,
  isDishAllowedForPreferences
} from "../src/lib/allergens.js";
import { filterMenuForDiet } from "../src/lib/dietFilter.js";
import { generateDayPlan, PlanError } from "../src/lib/planClient.js";
import { lookupDishPortion } from "../src/lib/portions.js";
import { resolvePlanSwap } from "../src/lib/commandRouter.js";
import { computeNextBestBite } from "../src/lib/nextBestBite.js";
import { buildDraftItemsFromAction } from "../src/agent/actionFoodLookup.js";
import { executeReadTool, filterFoodItemsForUser } from "../src/agent/readTools.js";
import { buildCodeAnswer } from "../src/agent/answerBuilder.js";
import {
  createItemFromCatalogEntry,
  getAllergenAddWarning
} from "../src/photo/checkLogLogic.js";
import { classifyAllergyMenuDishes } from "../src/home/homeLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DISHES_CSV_PATH = path.resolve(__dirname, "../../data/dishes.csv");
const CANTEEN_SCREEN_PATH = path.resolve(__dirname, "../src/pages/CanteenScreen.jsx");
const CHECK_LOG_SCREEN_PATH = path.resolve(__dirname, "../src/photo/CheckLogScreen.jsx");

function parseDishesCsv(csvText) {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = lines[0].split(",").map((c) => c.trim());
  const dishIdx = header.indexOf("dish");
  const otherIdx = header.indexOf("other_names");
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",");
    const dish = (cols[dishIdx] || "").trim();
    if (!dish) continue;
    const otherNames = (cols[otherIdx] || "")
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
    rows.push({ dish, otherNames });
  }
  return rows;
}

const MEAT_OR_EGG_VAGUE = [
  "curry",
  "biryani",
  "roll",
  "sandwich",
  "burger",
  "soup",
  "pulao",
  "fried rice",
  "noodles",
  "momos",
  "cutlet",
  "gravy"
];

const VEG_COMPAT_VAGUE = [
  "sabzi",
  "salad",
  "chutney",
  "halwa",
  "dosa",
  "juice",
  "shake",
  "milkshake"
];

const EGG_ONLY_VAGUE = ["cake", "pastry"];

const VAGUE_ONLY_MENU = {
  uploadedAt: Date.now(),
  days: [
    {
      day: "any",
      meals: {
        breakfast: [
          { id: "b1", dish: "Sandwich", type: "veg" },
          { id: "b2", dish: "Dosa", type: "veg" },
          { id: "b3", dish: "Cake", type: "veg" }
        ],
        lunch: [
          { id: "l1", dish: "Curry", type: "veg" },
          { id: "l2", dish: "Biryani", type: "veg" },
          { id: "l3", dish: "Pulao", type: "veg" },
          { id: "l4", dish: "Sabzi", type: "veg" },
          { id: "l5", dish: "Chutney", type: "veg" }
        ],
        snacks: [
          { id: "s1", dish: "Roll", type: "veg" },
          { id: "s2", dish: "Burger", type: "veg" },
          { id: "s3", dish: "Momos", type: "veg" },
          { id: "s4", dish: "Cutlet", type: "veg" },
          { id: "s5", dish: "Juice", type: "veg" }
        ],
        dinner: [
          { id: "d1", dish: "Soup", type: "veg" },
          { id: "d2", dish: "Fried Rice", type: "veg" },
          { id: "d3", dish: "Noodles", type: "veg" },
          { id: "d4", dish: "Gravy", type: "veg" },
          { id: "d5", dish: "Salad", type: "veg" },
          { id: "d6", dish: "Halwa", type: "veg" }
        ]
      }
    }
  ]
};

const VAGUE_ONLY_CANTEEN = [
  { id: "c1", name: "Curry", priceRupees: 60, type: "veg" },
  { id: "c2", name: "Biryani", priceRupees: 80, type: "veg" },
  { id: "c3", name: "Chutney", priceRupees: 15, type: "veg" },
  { id: "c4", name: "Shake", priceRupees: 40, type: "veg" }
];

test("every one of the 10 canonical allergens × all 3 diets excludes vague-only menu and shows Ingredients not known", async () => {
  const diets = ["veg", "egg", "nonveg"];
  const allMenuDishes = Object.values(VAGUE_ONLY_MENU.days[0].meals).flat();

  for (const allergen of ALLERGEN_OPTIONS) {
    for (const diet of diets) {
      const filtered = filterMenuForDiet(
        VAGUE_ONLY_MENU.days[0],
        VAGUE_ONLY_CANTEEN,
        diet,
        [],
        [allergen.id]
      );
      const totalKept =
        filtered.meals.breakfast.length +
        filtered.meals.lunch.length +
        filtered.meals.snacks.length +
        filtered.meals.dinner.length;
      assert.equal(totalKept, 0, `${allergen.id}/${diet}: expected 0 vague menu dishes kept`);
      assert.equal(
        filtered.canteenItems.length,
        0,
        `${allergen.id}/${diet}: expected 0 vague canteen items kept`
      );

      let fetchCalled = false;
      await assert.rejects(
        () =>
          generateDayPlan({
            dateKey: "2026-12-28",
            targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
            menu: VAGUE_ONLY_MENU,
            canteen: { uploadedAt: Date.now(), items: VAGUE_ONLY_CANTEEN },
            diet,
            allergies: [allergen.id],
            fetchImpl: async () => {
              fetchCalled = true;
              throw new Error("Should not call /api/plan when only vague dishes exist");
            }
          }),
        (err) => err instanceof PlanError && err.code === "NO_MATCHING_DISHES"
      );
      assert.equal(fetchCalled, false, `${allergen.id}/${diet}: must not call /api/plan`);
    }

    // Direct Ingredients not known check for vague names without literal allergen words
    for (const name of ["Curry", "Chutney", "Biryani", "Roll", "Sandwich", "Burger", "Soup", "Salad", "Halwa", "Juice", "Sabzi", "Dosa"]) {
      const info = getDishAllergenInfo(name, [allergen.id]);
      assert.equal(info.inTable, false, `${name} should not be in allergen table`);
      assert.equal(info.isUnknownIngredients, true, `${name} must be unknown for ${allergen.id}`);
      assert.equal(info.badgeText, "Ingredients not known", `${name} badge for ${allergen.id}`);

      const warn = getAllergenAddWarning(name, [allergen.id]);
      assert.equal(warn.warn, true);
      assert.equal(warn.isUnknown, true);
      assert.equal(warn.message, "Ingredients not known. Add anyway?");
    }

    const classified = classifyAllergyMenuDishes(allMenuDishes, [], [allergen.id]);
    assert.ok(classified.unknownRows.length > 0, `classifyAllergyMenuDishes should list unknownRows for ${allergen.id}`);

    const mealInfo = getMealAllergenInfo([{ item: "Curry" }, { item: "Chutney" }], [allergen.id]);
    assert.equal(mealInfo.isUnknownIngredients, true);
    assert.equal(mealInfo.badgeText, "Ingredients not known");
  }
});

test("diet-only filtering leaves out ambiguous meat/egg vague names for veg and egg, while no-allergy nonveg gets all vague names", () => {
  const vegFiltered = filterMenuForDiet(VAGUE_ONLY_MENU.days[0], VAGUE_ONLY_CANTEEN, "veg", [], []);
  const vegKept = Object.values(vegFiltered.meals).flat().map((d) => d.toLowerCase());
  for (const name of [...MEAT_OR_EGG_VAGUE, ...EGG_ONLY_VAGUE]) {
    assert.equal(vegKept.includes(name), false, `veg must exclude ${name}`);
  }
  for (const name of ["dosa", "sabzi", "chutney", "juice", "salad", "halwa"]) {
    assert.equal(vegKept.includes(name), true, `veg with no allergies should keep ${name}`);
  }
  assert.ok(vegFiltered.excludedUnknownCount > 0);

  const eggFiltered = filterMenuForDiet(VAGUE_ONLY_MENU.days[0], VAGUE_ONLY_CANTEEN, "egg", [], []);
  const eggKept = Object.values(eggFiltered.meals).flat().map((d) => d.toLowerCase());
  for (const name of MEAT_OR_EGG_VAGUE) {
    assert.equal(eggKept.includes(name), false, `veg+egg must exclude ${name}`);
  }
  assert.equal(eggKept.includes("cake"), true, "veg+egg with no allergies may keep cake");
  assert.equal(eggKept.includes("sabzi"), true, "veg+egg with no allergies should keep sabzi");
  assert.ok(eggFiltered.excludedUnknownCount > 0);

  const nonvegFiltered = filterMenuForDiet(VAGUE_ONLY_MENU.days[0], VAGUE_ONLY_CANTEEN, "nonveg", [], []);
  const nonvegKept = Object.values(nonvegFiltered.meals).flat().map((d) => d.toLowerCase());
  assert.equal(nonvegKept.length, 19, "nonveg with no allergies gets all vague dishes");
  assert.equal(nonvegFiltered.canteenItems.length, 4, "nonveg with no allergies gets all vague canteen items");
  assert.equal(nonvegFiltered.excludedUnknownCount, 0);

  // Also test "veg and egg" diet string normalization
  assert.equal(isDietUnknownForVagueDish("curry", "veg and egg"), true);
  assert.equal(isDietUnknownForVagueDish("cake", "veg and egg"), false);
  assert.equal(isDietUnknownForVagueDish("cake", "veg"), true);
  assert.equal(isDietUnknownForVagueDish("curry", "nonveg"), false);
});

test("had curry still logs with sensible weight, unit, and typical nutrition while keeping allergensKnown false", () => {
  const draft = buildDraftItemsFromAction(
    {
      type: "log_meal",
      transcript: "had curry",
      nutrition: {
        items: [{ item: "curry" }]
      }
    },
    { transcript: "had curry" }
  );
  assert.equal(draft.length, 1);
  const item = draft[0];
  assert.equal(item.item, "Curry", "Must preserve vague label Curry instead of rewriting to Mix Veg");
  assert.equal(item.grams, 150);
  assert.equal(item.unit, "katori");
  assert.ok(item.kcal > 0, "Expected typical nutrition kcal for curry");
  assert.equal(item.allergensKnown, false);
  assert.deepEqual(item.allergens, []);

  // Portions lookup still gives weight/unit/nutrition but allergensKnown: false
  const portion = lookupDishPortion("curry");
  assert.equal(portion.unit, "katori");
  assert.equal(portion.gramsPerUnit, 150);
  assert.equal(portion.allergensKnown, false);
  assert.deepEqual(portion.allergens, []);

  // Check screen catalog item creation preserves vague label and allergensKnown: false
  const created = createItemFromCatalogEntry({ dish: "Curry", spec: findDishSpec("curry") }, "id-curry");
  assert.equal(created.item, "Curry");
  assert.equal(created.grams, 150);
  assert.equal(created.allergensKnown, false);
  assert.deepEqual(created.allergens, []);
});

test("bar, readTools, answerBuilder, swaps, suggestions, canteen, and check screen all honor vague dish rules", () => {
  const appStateAllergic = {
    profile: { diet: "veg" },
    preferences: { allergies: ["milk"], dislikes: [] },
    menu: VAGUE_ONLY_MENU,
    canteen: { items: VAGUE_ONLY_CANTEEN },
    plansByDate: {
      "2026-12-28": {
        dateKey: "2026-12-28",
        meals: {
          breakfast: [{ dish: "Idli", quantity: 2, unit: "pieces", grams: 80, kcal: 116, protein: 3.6, carbs: 23.2, fat: 1 }],
          lunch: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 }],
          snacks: [],
          dinner: []
        }
      }
    }
  };

  // readTools: filterFoodItemsForUser must ALWAYS filter out vague items when allergic
  const filtered = filterFoodItemsForUser(
    [{ dish: "Curry", type: "veg" }, { dish: "Chutney", type: "veg" }, { dish: "Yellow Dal", type: "veg" }],
    appStateAllergic
  );
  assert.deepEqual(
    filtered.items.map((x) => x.dish),
    ["Yellow Dal"]
  );
  assert.equal(filtered.filteredOutCount, 2);

  // readTools: get_dish_nutrition checks rawName ("curry"), not "Mix Veg"
  const curryNutrition = executeReadTool("get_dish_nutrition", { dish: "curry" }, appStateAllergic);
  assert.equal(curryNutrition.found, true);
  assert.equal(curryNutrition.dish, "Curry");
  assert.equal(curryNutrition.allergensKnown, false);
  assert.deepEqual(curryNutrition.allergens, []);
  assert.equal(curryNutrition.allowedForDiet, false);
  assert.equal(curryNutrition.conflictsWithPreferences, true);

  // readTools: get_canteen_items filters vague items for allergic user
  const canteenRes = executeReadTool("get_canteen_items", {}, appStateAllergic);
  assert.equal(canteenRes.items.length, 0);

  // answerBuilder: dish_nutrition surfaces "Ingredients not known."
  const answerCtx = {
    ...appStateAllergic,
    diet: "veg",
    allergies: ["milk"],
    dislikes: [],
    canteenItems: VAGUE_ONLY_CANTEEN
  };
  const nutCard = buildCodeAnswer(
    { type: "dish_nutrition", args: { dish: "curry" } },
    answerCtx
  );
  assert.match(nutCard.copy, /Ingredients not known/i);

  // answerBuilder: canteen_options excludes vague items for allergic user
  const canteenCard = buildCodeAnswer(
    { type: "canteen_options", args: { budgetRupees: 100 } },
    answerCtx
  );
  assert.match(canteenCard.heading, /Nothing listed/i);

  // swaps: blocks swapping to vague "curry" when allergic or veg/egg, allows for nonveg with no allergies
  const swapAllergic = resolvePlanSwap({
    plansByDate: appStateAllergic.plansByDate,
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    menu: VAGUE_ONLY_MENU,
    diet: "nonveg",
    allergies: ["milk"],
    fromDish: "Yellow Dal",
    toDish: "Curry",
    day: "today",
    resolvedFood: { dish: "Mix Veg", allergensKnown: false, allergens: [], per100g: { kcal: 115, protein: 3, carbs: 11.5, fat: 6.2 } }
  });
  assert.equal(swapAllergic.ok, false);
  assert.match(swapAllergic.reason, /Ingredients not known/i);

  const swapVeg = resolvePlanSwap({
    plansByDate: appStateAllergic.plansByDate,
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    menu: VAGUE_ONLY_MENU,
    diet: "veg",
    allergies: [],
    fromDish: "Yellow Dal",
    toDish: "Curry",
    day: "today"
  });
  assert.equal(swapVeg.ok, false);
  assert.match(swapVeg.reason, /vegetarian diet/i);

  const swapNonveg = resolvePlanSwap({
    plansByDate: appStateAllergic.plansByDate,
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    menu: VAGUE_ONLY_MENU,
    diet: "nonveg",
    allergies: [],
    fromDish: "Yellow Dal",
    toDish: "Curry",
    day: "today",
    resolvedFood: { dish: "Mix Veg", allergensKnown: false, allergens: [], per100g: { kcal: 115, protein: 3, carbs: 11.5, fat: 6.2 } }
  });
  assert.equal(swapNonveg.ok, true);
  assert.equal(swapNonveg.newItem.dish, "Curry");
  assert.equal(swapNonveg.newItem.grams, 150);

  // suggestions: computeNextBestBite excludes vague items for allergic user
  const bite = computeNextBestBite({
    meal: { id: "m1", mealType: "lunch", dayKey: "2026-12-28", items: [{ item: "Steamed Rice", kcal: 200, protein: 4, grams: 150 }] },
    dayMeals: [],
    menu: VAGUE_ONLY_MENU,
    canteen: { items: VAGUE_ONLY_CANTEEN },
    targets: { kcal: 2200, protein: 100 },
    diet: "nonveg",
    preferences: { allergies: ["peanut"], dislikes: [] }
  });
  assert.equal(bite, null);

  // CanteenScreen source contract + computed values for vague items
  const canteenSrc = fs.readFileSync(CANTEEN_SCREEN_PATH, "utf8");
  assert.match(canteenSrc, /getDishAllergenInfo\(item\.name,\s*normalizedAllergies\)/);
  assert.match(canteenSrc, /isDishAllowedForPreferences\(item\.name,\s*\{\s*diet:\s*normalizedDiet,\s*dishType:\s*item\.type\s*\}\)/);
  assert.equal(getDishAllergenInfo("Curry", ["milk"]).badgeText, "Ingredients not known");
  assert.equal(isDishAllowedForPreferences("Curry", { diet: "veg", dishType: "veg" }), false);
  assert.equal(isDishAllowedForPreferences("Curry", { diet: "egg", dishType: "veg" }), false);
  assert.equal(isDishAllowedForPreferences("Curry", { diet: "nonveg", dishType: "veg" }), true);

  // CheckLogScreen source contract + computed values for vague rows & Ate outside picks
  const checkSrc = fs.readFileSync(CHECK_LOG_SCREEN_PATH, "utf8");
  assert.match(checkSrc, /spec\.allergensKnown === false \? label : spec\.dish/);
  assert.match(checkSrc, /getDishAllergenInfo\(item\.item \|\| displayName,\s*allergies\)/);
  assert.match(checkSrc, /rowAllergenInfo\?\.badgeText/);
  assert.equal(getAllergenAddWarning("Curry", ["milk"]).message, "Ingredients not known. Add anyway?");
  assert.equal(getAllergenAddWarning("Biryani", ["egg"]).message, "Ingredients not known. Add anyway?");

  // Precise rows stay allergensKnown: true
  for (const precise of ["Mix Veg", "Veg Biryani", "Plain Dosa", "Green Chutney", "Yellow Dal", "Rice Kheer", "Idli", "Medu Vada", "Plain Paratha", "Orange Juice", "Paneer Tikka Roll", "Chapati"]) {
    const spec = findDishSpec(precise);
    assert.equal(spec.allergensKnown, true, `${precise} must stay allergensKnown: true`);
    assert.equal(isVagueDishName(precise), false, `${precise} must not be vague`);
  }
});

test("hidden-allergen aliases (old and new) all return allergensKnown: false and inTable: false", () => {
  const hiddenAllergenAliases = [
    "sweet corn soup",
    "manchow soup",
    "mint chutney",
    "pudina chutney",
    "dhaniya chutney",
    "meethi chutney",
    "cake",
    "cake slice",
    "pastry",
    "sponge cake",
    "fruit cake",
    "rava idli",
    "vada",
    "sambar vada",
    "puri bhaji",
    "kheer",
    "payasam",
    "sevai",
    "seviyan",
    "semiya",
    "sweet daliya",
    "masala oats",
    "mushroom masala",
    "club sandwich",
    "grilled veg sandwich",
    "aloo tikki burger",
    "steamed momos",
    "hakka noodles",
    "chowmein",
    "instant noodles",
    "manchurian gravy",
    "jhalmuri",
    "raita",
    "pickle",
    "achar",
    "achaar",
    "mixed pickle",
    "paratha",
    "bread",
    "toast",
    "dal",
    "pasta",
    "macaroni",
    "masala pasta",
    "bhajiya",
    "tomato soup",
    "veg soup",
    "veg roll",
    "kathi roll",
    "fruit juice",
    "mixed fruit juice",
    "chinese fried rice",
    "schezwan rice",
    // plurals and Indian-English spellings
    "curries",
    "sabji",
    "subzi",
    "biriyani",
    "chatni",
    "pulav",
    "sandwitch",
    "halva",
    "pudina chatni",
    "chaumin",
    "momo"
  ];

  for (const name of hiddenAllergenAliases) {
    assert.equal(isVagueDishName(name), true, `${name} must be on vague list`);
    const info = getDishAllergenInfo(name, ["soya"]);
    assert.equal(info.inTable, false, `getDishAllergenInfo(${name}) must have inTable: false`);
    assert.equal(info.isUnknownIngredients, true, `getDishAllergenInfo(${name}) must be unknown`);

    if (name === "momo") {
      // Singular "momo" isn't in dishes.csv, so it is safely unknown without needing a row match
      continue;
    }

    const spec = findDishSpec(name);
    assert.ok(spec, `${name} should still resolve to a weight/nutrition row`);
    assert.equal(spec.allergensKnown, false, `${name} must have allergensKnown: false`);
    assert.deepEqual(spec.allergens, [], `${name} must not carry row allergens`);

    const matched = matchDish(name);
    assert.ok(matched, `matchDish(${name}) should match a row`);
    assert.equal(matched.allergensKnown, false, `matchDish(${name}) must have allergensKnown: false`);
  }

  // Ensure VAGUE_DISH_NAMES entries all declare allergensKnown: false
  for (const entry of VAGUE_DISH_NAMES) {
    assert.equal(entry.allergensKnown, false);
    assert.ok(getVagueDishInfo(entry.name));
  }
});

// Audited precise 1- and 2-word synonyms in data/dishes.csv that name one specific dish
const AUDITED_PRECISE_SHORT_ALIASES = new Set([
  "roti", "phulka", "fulka", "tawa roti",
  "butter roti", "ghee roti", "ghee chapati",
  "tandoori chapati", "naan", "garlic naan",
  "tawa paratha", "triangle paratha", "alu paratha", "potato paratha",
  "gobi paratha", "gobhi paratha", "cauliflower paratha",
  "pyaz paratha", "pyaaz paratha", "thepla", "fenugreek paratha",
  "lachha paratha", "layered paratha",
  "poori", "wheat poori", "bhature", "bhatoora",
  "plain kulcha", "aloo kulcha", "besan roti",
  "jowar bhakri", "bajra roti",
  "white bread", "brown bread", "bread butter", "bread jam",
  "plain rice", "boiled rice", "chawal", "rice", "white rice", "cumin rice",
  "vegetable pulao", "veg pulav", "matar pulao", "mattar pulao",
  "vegetable biryani", "murgh biryani", "anda biryani",
  "dahi chawal", "thayir sadam", "chitranna", "nimbu chawal",
  "puliyogare", "pulihora", "tamatar chawal",
  "dal khichdi", "masala khichdi", "anda fried rice",
  "dal tadka", "dal fry", "arhar dal", "toor dal", "moong dal",
  "kaali dal", "black dal", "red lentil dal", "bengal gram dal", "spinach dal",
  "rajma masala", "rajma curry", "chana masala", "chhole", "chickpea curry",
  "kabuli chana", "desi chana", "sambhar", "tomato rasam",
  "kadhi", "punjabi kadhi", "besan kadhi", "vegetable kootu",
  "aloo gobhi", "potato cauliflower", "aloo mutter", "jeera aloo", "cumin potatoes",
  "aloo dum", "spinach potato", "aloo bhindi", "okra fry",
  "brinjal bharta", "roasted eggplant", "patta gobhi", "cabbage poriyal", "cabbage peas",
  "veg jalfrezi", "ghiya", "lauki chana", "tori", "bharwa karela", "mushroom mutter",
  "nutrela", "soybean curry", "soya keema",
  "malai kofta", "lauki kofta", "vegetable kurma", "navratan korma",
  "fenugreek potato", "capsicum potato", "jackfruit curry", "besan gatta",
  "gobi manchurian", "chhole bhature",
  "paneer makhani", "shahi paneer", "karahi paneer", "mutter paneer", "saag paneer",
  "scrambled paneer", "tandoori paneer", "paneer pyaaza", "paneer wrap",
  "raw paneer", "cottage cheese",
  "anda", "egg boiled", "anda curry", "anda bhurji", "scrambled eggs",
  "omelette", "egg omelette", "masala omelette", "omelette bread",
  "murgh curry", "murgh makhani", "karahi chicken", "tandoori chicken",
  "chicken manchurian", "chicken wrap", "anda roll", "machli curry", "fried fish",
  "kanda poha", "aloo poha", "flattened rice", "suji upma", "rava upma",
  "plain idli", "steamed idli", "uzhunnu vada", "sada dosa",
  "onion uttapam", "veg uttapam", "uthappam", "besan cheela", "moong chilla",
  "vermicelli upma", "ven pongal", "khara pongal", "dalia", "milk oats", "cornflakes",
  "moong sprouts", "pao bhaji", "usal pav", "aloo rasedar",
  "aloo samosa", "punjabi samosa", "dal kachori", "pyaz kachori", "bread pakoda",
  "pyaz pakoda", "kanda bhaji", "batata vada", "aloo vada",
  "vegetable cutlet", "aloo tikki", "veg noodles", "egg chowmein", "maggi",
  "finger chips", "khaman dhokla", "bhelpuri", "singdana", "moongfali",
  "dahi", "plain yogurt", "yogurt", "veg raita", "cucumber raita",
  "roasted papad", "tala papad", "kachumber", "nariyal chutney",
  "imli chutney", "ketchup", "tomato sauce", "table butter", "amul butter", "salted butter",
  "jam", "boiled milk", "toned milk", "warm milk", "processed cheese", "cheese cube",
  "chai", "masala chai", "milk tea", "milk coffee", "hot coffee", "filter coffee",
  "lemon tea", "americano", "iced coffee", "chaas", "chaach", "mattha", "lassi",
  "banana milkshake", "mango milkshake", "lemonade", "shikanji",
  "ripe banana", "kela", "seb", "gulab jamoon", "rosogolla",
  "sheera", "rava kesari", "carrot halwa", "crispy jalebi",
  "besan ladoo", "motichoor laddu", "seviyan kheer", "semiya payasam",
  "fruit custard", "fryum", "papad pieces", "papad curls", "farfar", "kachri", "wheel fryums",
  "orange juice", "mango juice", "desi ghee", "clarified butter",
  "white sugar", "brown sugar", "cheeni", "chini"
]);

const BARE_CATEGORY_WORDS = new Set([
  "curry", "sabzi", "sabji", "subzi", "gravy", "biryani", "pulao", "pulav",
  "roll", "wrap", "sandwich", "burger", "soup", "salad", "chutney", "chatni",
  "sauce", "dip", "shake", "milkshake", "smoothie", "juice", "halwa", "cake",
  "pastry", "sweet", "dessert", "mithai", "noodles", "pasta", "momos", "momo",
  "cutlet", "tikki", "pakora", "pakoda", "fry", "roast", "masala", "dosa",
  "idli", "vada", "paratha", "bread", "toast", "dal", "kheer", "raita",
  "pickle", "achar", "achaar", "snack", "meal", "thali", "combo", "platter"
]);

function findUnlistedShortAliases(csvRows) {
  const problems = [];
  for (const row of csvRows) {
    for (const alias of row.otherNames) {
      const cleaned = cleanDishName(alias);
      if (!cleaned) continue;
      const words = cleaned.split(" ").filter(Boolean);
      if (words.length > 2) continue;
      if (isVagueDishName(alias)) continue;
      if (words.length === 1 && BARE_CATEGORY_WORDS.has(words[0])) {
        problems.push({ dish: row.dish, alias, reason: "bare category word not on vague list" });
        continue;
      }
      if (!AUDITED_PRECISE_SHORT_ALIASES.has(cleaned)) {
        problems.push({ dish: row.dish, alias, reason: "new 1-2 word alias not audited or on vague list" });
      }
    }
  }
  return problems;
}

test("guard: no new 1- or 2-word general alias can be added to data/dishes.csv without being on the vague list", () => {
  const csvRows = parseDishesCsv(fs.readFileSync(DISHES_CSV_PATH, "utf8"));
  const problems = findUnlistedShortAliases(csvRows);
  assert.deepEqual(
    problems,
    [],
    `Unlisted 1-2 word aliases found in data/dishes.csv: ${JSON.stringify(problems)}`
  );

  // Verify the guard actually catches synthetic unreviewed 1-2 word aliases
  const syntheticProblems = findUnlistedShortAliases([
    { dish: "Veg Thali", otherNames: ["thali", "veg wrap", "wrap"] }
  ]);
  assert.equal(syntheticProblems.length, 3);
  assert.equal(syntheticProblems[0].alias, "thali");
  assert.equal(syntheticProblems[1].alias, "veg wrap");
  assert.equal(syntheticProblems[2].alias, "wrap");
});
