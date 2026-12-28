import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  getAllergenWarningForManualAdd,
  isDishAllowedForPreferences,
  filterDishesForPreferences,
  matchesUserDislike
} from "../src/lib/allergens.js";
import {
  filterMenuForDiet,
  filterPlanForPreferences,
  reconcilePlansForPreferences,
  reconcileTodayPlanWithMenuChange
} from "../src/lib/dietFilter.js";
import { computeNextBestBite } from "../src/lib/nextBestBite.js";
import {
  adjustRemainingPlan,
  splitPlanMealAndExtras
} from "../src/lib/planAdjust.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MESS_MENU_SCREEN_PATH = path.resolve(__dirname, "../src/pages/MessMenuScreen.jsx");
const CANTEEN_SCREEN_PATH = path.resolve(__dirname, "../src/pages/CanteenScreen.jsx");

// ---------------------------------------------------------------------------
// Item 12 — Canteen extras separated
// ---------------------------------------------------------------------------

test("Item 12: splitPlanMealAndExtras separates mess items and canteen extras with price and detail", () => {
  const plan = {
    dateKey: "2026-12-28",
    targets: { kcal: 2200, protein: 80, carbs: 280, fat: 65 },
    meals: {
      breakfast: [
        { dish: "Poha", quantity: 1.5, unit: "katori", grams: 225, kcal: 315, protein: 6.8, carbs: 56, fat: 7.2 },
        { dish: "Tea", quantity: 1, unit: "cup", grams: 150, kcal: 83, protein: 2.7, carbs: 11.3, fat: 3 },
        {
          id: "extra-inline-1",
          dish: "Banana Shake",
          source: "canteen",
          quantity: 1,
          unit: "glass",
          grams: 250,
          kcal: 190,
          protein: 6,
          carbs: 32,
          fat: 4
        }
      ],
      lunch: [
        { dish: "Chapati", quantity: 3, unit: "pieces", grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 4.8 }
      ],
      snacks: [],
      dinner: []
    },
    canteenAddOns: [
      {
        id: "addon-egg-1",
        name: "Boiled Egg",
        meal: "breakfast",
        quantity: 2,
        unit: "pieces",
        grams: 100,
        kcal: 155,
        protein: 13,
        carbs: 1.1,
        fat: 10.6,
        priceRupees: 20
      },
      {
        id: "addon-curd-2",
        name: "Curd",
        meal: "lunch",
        quantity: 1,
        unit: "katori",
        grams: 150,
        kcal: 90,
        protein: 4.5,
        carbs: 6,
        fat: 4.5,
        priceRupees: 15
      }
    ]
  };

  const canteen = {
    items: [
      { id: "c1", name: "Boiled Egg", priceRupees: 20, type: "egg" },
      { id: "c2", name: "Banana Shake", priceRupees: 40, type: "veg" }
    ]
  };

  const bf = splitPlanMealAndExtras(plan, "breakfast", canteen);
  assert.deepEqual(
    bf.messItems.map((it) => it.dish),
    ["Poha", "Tea"]
  );
  assert.equal(bf.canteenExtras.length, 2);

  const egg = bf.canteenExtras.find((e) => e.name === "Boiled Egg");
  assert.ok(egg);
  assert.equal(egg.id, "addon-egg-1");
  assert.equal(egg.dish, "Boiled Egg");
  assert.equal(egg.quantity, 2);
  assert.equal(egg.unit, "pieces");
  assert.equal(egg.grams, 100);
  assert.equal(egg.kcal, 155);
  assert.equal(egg.protein, 13);
  assert.equal(egg.carbs, 1.1);
  assert.equal(egg.fat, 10.6);
  assert.equal(egg.priceRupees, 20);
  assert.equal(egg.detail, "+ 155 kcal, 13 g protein, Rs 20");

  // Inline canteen extra enriched with priceRupees from canteen list
  const shake = bf.canteenExtras.find((e) => e.name === "Banana Shake");
  assert.ok(shake);
  assert.equal(shake.priceRupees, 40);
  assert.ok(shake.detail.includes("Rs 40"));

  // Lunch extra stays strictly on lunch
  const lunch = splitPlanMealAndExtras(plan, "lunch", canteen);
  assert.deepEqual(lunch.messItems.map((it) => it.dish), ["Chapati"]);
  assert.deepEqual(lunch.canteenExtras.map((e) => e.name), ["Curd"]);
});

// ---------------------------------------------------------------------------
// Item 13 — Allergies, dislikes & diet everywhere
// ---------------------------------------------------------------------------

test("Item 13: diet 'egg' NEVER allows chicken, mutton, fish, meat, prawn, keema, chicken biryani, or nonveg", () => {
  const blockedForEgg = [
    { dish: "Chicken Curry", type: "nonveg" },
    { dish: "Chicken Biryani", type: "egg" }, // even if mislabeled as egg!
    { dish: "Biryani with Chicken", type: "veg" }, // even if mislabeled as veg!
    { dish: "Mutton Rogan Josh", type: "unknown" },
    { dish: "Fish Curry", type: "egg" },
    { dish: "Prawn Masala" },
    { dish: "Keema Matar" },
    { dish: "Meat Ball Curry" },
    { dish: "Mystery Dish", type: "nonveg" },
    { dish: "Unknown Roll", type: "unknown" }
  ];

  for (const entry of blockedForEgg) {
    assert.equal(
      isDishAllowedForPreferences(entry, { diet: "egg", dishType: entry.type }),
      false,
      `Expected blocked for egg diet: ${JSON.stringify(entry)}`
    );
  }

  // Allowed for egg diet (veg + egg + plant-based soya keema)
  const allowedForEgg = [
    { dish: "Boiled Egg", type: "egg" },
    { dish: "Omelette", type: "egg" },
    { dish: "Yellow Dal", type: "veg" },
    { dish: "Paneer Curry", type: "veg" },
    { dish: "Soya Keema", type: "veg" }
  ];
  for (const entry of allowedForEgg) {
    assert.equal(
      isDishAllowedForPreferences(entry, { diet: "egg", dishType: entry.type }),
      true,
      `Expected allowed for egg diet: ${JSON.stringify(entry)}`
    );
  }

  // Veg diet blocks egg AND nonveg
  assert.equal(isDishAllowedForPreferences({ dish: "Boiled Egg", type: "egg" }, { diet: "veg" }), false);
  assert.equal(isDishAllowedForPreferences("Anda Bhurji", { diet: "veg" }), false);
  assert.equal(isDishAllowedForPreferences("Chicken Curry", { diet: "veg" }), false);
  assert.equal(isDishAllowedForPreferences("Yellow Dal", { diet: "veg", dishType: "veg" }), true);

  // filterDishesForPreferences handles both strings and objects
  const filtered = filterDishesForPreferences(
    [
      { dish: "Poha", type: "veg" },
      { dish: "Boiled Egg", type: "egg" },
      { dish: "Chicken Biryani", type: "egg" },
      { dish: "Fish Fry", type: "nonveg" }
    ],
    { diet: "egg" }
  );
  assert.deepEqual(
    filtered.map((d) => d.dish),
    ["Poha", "Boiled Egg"]
  );
});

test("Item 13: filterMenuForDiet blocks mislabeled chicken/fish dishes for veg and egg diets", () => {
  const menuDay = {
    day: "monday",
    meals: {
      breakfast: [
        { id: "1", dish: "Poha", type: "veg" },
        { id: "2", dish: "Boiled Egg", type: "egg" }
      ],
      lunch: [
        { id: "3", dish: "Chicken Biryani", type: "egg" },
        { id: "4", dish: "Yellow Dal", type: "veg" }
      ],
      snacks: [{ id: "5", dish: "Mutton Samosa", type: "veg" }],
      dinner: [{ id: "6", dish: "Prawn Curry", type: "egg" }]
    }
  };
  const canteen = [
    { id: "c1", name: "Chicken Roll", priceRupees: 70, type: "egg" },
    { id: "c2", name: "Boiled Egg", priceRupees: 15, type: "egg" }
  ];

  const eggResult = filterMenuForDiet(menuDay, canteen, "egg");
  assert.deepEqual(eggResult.meals.breakfast, ["Poha", "Boiled Egg"]);
  assert.deepEqual(eggResult.meals.lunch, ["Yellow Dal"]);
  assert.deepEqual(eggResult.meals.snacks, []);
  assert.deepEqual(eggResult.meals.dinner, []);
  assert.deepEqual(eggResult.canteenItems.map((i) => i.name), ["Boiled Egg"]);
});

test("Item 13: dislikes handle onion, garlic, and 'without onion and garlic' without obvious false positives", () => {
  assert.equal(matchesUserDislike("Onion Paratha", ["onion"]), true);
  assert.equal(matchesUserDislike("Kanda Poha", ["onion"]), true);
  assert.equal(matchesUserDislike("Bhindi Do Pyaza", ["onion"]), true);
  assert.equal(matchesUserDislike("Steamed Rice", ["onion"]), false);

  assert.equal(matchesUserDislike("Garlic Naan", ["garlic"]), true);
  assert.equal(matchesUserDislike("Lasooni Palak", ["garlic"]), true);
  assert.equal(matchesUserDislike("Curd", ["garlic"]), false);

  const jainDislikes = ["without onion and garlic"];
  assert.equal(matchesUserDislike("Onion Paratha", jainDislikes), true);
  assert.equal(matchesUserDislike("Pyaz Kachori", jainDislikes), true);
  assert.equal(matchesUserDislike("Paneer Do Pyaza", jainDislikes), true);
  assert.equal(matchesUserDislike("Garlic Naan", jainDislikes), true);
  assert.equal(matchesUserDislike("Lasooni Dal", jainDislikes), true);
  assert.equal(matchesUserDislike("Lehsun Chutney", jainDislikes), true);

  // Obvious non-onion/garlic or explicitly onion-free dishes stay allowed
  assert.equal(matchesUserDislike("Steamed Rice", jainDislikes), false);
  assert.equal(matchesUserDislike("Curd", jainDislikes), false);
  assert.equal(matchesUserDislike("Banana", jainDislikes), false);
  assert.equal(matchesUserDislike("Chapati", jainDislikes), false);
  assert.equal(matchesUserDislike("Jain Poha", jainDislikes), false);
  assert.equal(matchesUserDislike("Dal (without onion and garlic)", jainDislikes), false);
});

test("Item 13: getAllergenWarningForManualAdd warns before adding allergen or unknown-ingredient dish", () => {
  const known = getAllergenWarningForManualAdd("Paneer Butter Masala", ["milk"]);
  assert.equal(known.blocked, true);
  assert.deepEqual(known.matchedAllergens, ["milk"]);
  assert.equal(known.isUnknownIngredients, false);
  assert.match(known.message, /milk/i);

  const unknown = getAllergenWarningForManualAdd("Hostel Mystery Curry", ["peanut"]);
  assert.equal(unknown.blocked, true);
  assert.deepEqual(unknown.matchedAllergens, []);
  assert.equal(unknown.isUnknownIngredients, true);
  assert.ok(unknown.message.length > 0);

  const safe = getAllergenWarningForManualAdd("Steamed Rice", ["milk", "peanut"]);
  assert.equal(safe.blocked, false);
  assert.deepEqual(safe.matchedAllergens, []);
  assert.equal(safe.isUnknownIngredients, false);
  assert.equal(safe.message, "");

  const noAllergy = getAllergenWarningForManualAdd("Paneer Butter Masala", []);
  assert.equal(noAllergy.blocked, false);
});

test("Item 13: filterPlanForPreferences replaces removed dish with safe dish from same meal menu", () => {
  const menu = {
    uploadedAt: 1000,
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [{ id: "b1", dish: "Poha", type: "veg" }],
          lunch: [
            { id: "l1", dish: "Chapati", type: "veg" },
            { id: "l2", dish: "Paneer Butter Masala", type: "veg" },
            { id: "l3", dish: "Rajma", type: "veg" }
          ],
          snacks: [{ id: "s1", dish: "Banana", type: "veg" }],
          dinner: [{ id: "d1", dish: "Yellow Dal", type: "veg" }]
        }
      }
    ]
  };
  const plan = {
    dateKey: "2026-12-28", // Monday
    targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150, kcal: 210, protein: 4.5, carbs: 37, fat: 5 }],
      lunch: [
        { dish: "Chapati", quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8, carbs: 42, fat: 3 },
        { dish: "Paneer Butter Masala", quantity: 1, unit: "katori", grams: 150, kcal: 323, protein: 11.3, carbs: 12, fat: 25 }
      ],
      snacks: [{ dish: "Banana", quantity: 1, unit: "pieces", grams: 118, kcal: 105, protein: 1.3, carbs: 27, fat: 0.4 }],
      dinner: [{ dish: "Yellow Dal", quantity: 2, unit: "katori", grams: 300, kcal: 330, protein: 18, carbs: 45, fat: 6 }]
    },
    canteenAddOns: []
  };

  const result = filterPlanForPreferences(plan, {
    allergies: ["milk"],
    diet: "veg",
    menu
  });

  assert.equal(result.changed, true);
  assert.equal(result.removedForAllergy, true);
  assert.deepEqual(
    result.plan.meals.lunch.map((d) => d.dish),
    ["Chapati", "Rajma"]
  );
  assert.ok(result.replacedDishes.length === 1);
  assert.equal(result.replacedDishes[0].removedDish, "Paneer Butter Masala");
  assert.equal(result.replacedDishes[0].replacementDish, "Rajma");

  // Reconcile propagates replacement cleanly
  const reconciled = reconcilePlansForPreferences(
    { "2026-12-28": plan },
    { todayKey: "2026-12-28", tomorrowKey: "2026-12-29", allergies: ["milk"], diet: "veg", menu }
  );
  assert.deepEqual(
    reconciled.plansByDate["2026-12-28"].meals.lunch.map((d) => d.dish),
    ["Chapati", "Rajma"]
  );
});

test("Item 13: nextBestBite strictly blocks mislabeled chicken for egg diet and respects onion/garlic dislike", () => {
  const menu = {
    uploadedAt: 1000,
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [{ id: "b1", dish: "Poha", type: "veg" }],
          lunch: [
            { id: "l1", dish: "Steamed Rice", type: "veg" },
            { id: "l2", dish: "Chicken Curry", type: "egg" }, // mislabeled!
            { id: "l3", dish: "Egg Curry", type: "egg" }
          ],
          snacks: [],
          dinner: []
        }
      }
    ]
  };
  const meal = {
    id: "m1",
    mealType: "lunch",
    dayKey: "2026-12-28",
    timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
    items: [{ id: "i1", item: "Steamed Rice", kcal: 200, protein: 4 }]
  };

  const pick = computeNextBestBite({
    meal,
    dayMeals: [meal],
    menu,
    targets: { kcal: 2200, protein: 80 },
    diet: "egg"
  });
  assert.ok(pick);
  assert.equal(pick.dish, "Egg Curry");

  // Canteen fallback respects diet/allergies/dislikes strictly
  const canteenPick = computeNextBestBite({
    meal: { ...meal, mealType: "snacks" },
    dayMeals: [meal],
    menu,
    canteen: {
      items: [
        { id: "c1", name: "Chicken Roll", priceRupees: 70, type: "egg" },
        { id: "c2", name: "Onion Pakora", priceRupees: 30, type: "veg" },
        { id: "c3", name: "Boiled Egg", priceRupees: 20, type: "egg" }
      ]
    },
    targets: { kcal: 2200, protein: 80 },
    diet: "egg",
    preferences: { allergies: [], dislikes: ["without onion and garlic"] }
  });
  assert.ok(canteenPick);
  assert.equal(canteenPick.dish, "Boiled Egg");
});

// ---------------------------------------------------------------------------
// Item 19 — Menu changes reconcile today's plan
// ---------------------------------------------------------------------------

test("Item 19: reconcileTodayPlanWithMenuChange updates renamed or removed planned dishes and sets Plan again otherwise", () => {
  const prevMenu = {
    uploadedAt: 1000,
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [{ id: "b1", dish: "Poha", type: "veg" }],
          lunch: [
            { id: "l1", dish: "Chapati", type: "veg" },
            { id: "l2", dish: "Bhindi Masala", type: "veg" },
            { id: "l3", dish: "Rajma", type: "veg" }
          ],
          snacks: [{ id: "s1", dish: "Tea", type: "veg" }],
          dinner: [{ id: "d1", dish: "Yellow Dal", type: "veg" }]
        }
      }
    ]
  };
  const todayPlan = {
    dateKey: "2026-12-28", // Monday
    targets: { kcal: 2000, protein: 70, carbs: 260, fat: 60 },
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1, unit: "katori", grams: 150, kcal: 210, protein: 4.5, carbs: 37, fat: 5 }],
      lunch: [
        { dish: "Chapati", quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8, carbs: 42, fat: 3 },
        { dish: "Bhindi Masala", quantity: 1, unit: "katori", grams: 150, kcal: 150, protein: 3, carbs: 14, fat: 9 }
      ],
      snacks: [],
      dinner: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9, carbs: 22, fat: 4 }]
    },
    canteenAddOns: []
  };

  // Case 1: planned dish renamed (Bhindi Masala -> Aloo Gobi)
  const renamedMenu = {
    uploadedAt: 2000,
    days: [
      {
        day: "monday",
        meals: {
          ...prevMenu.days[0].meals,
          lunch: [
            { id: "l1", dish: "Chapati", type: "veg" },
            { id: "l2", dish: "Aloo Gobi", type: "veg" },
            { id: "l3", dish: "Rajma", type: "veg" }
          ]
        }
      }
    ]
  };
  const renameRes = reconcileTodayPlanWithMenuChange({
    todayPlan,
    prevMenu,
    nextMenu: renamedMenu,
    todayKey: "2026-12-28",
    prefs: { diet: "veg", allergies: [], dislikes: [] },
    targets: todayPlan.targets
  });
  assert.equal(renameRes.changed, true);
  assert.equal(renameRes.shouldOfferPlanAgain, false);
  assert.deepEqual(
    renameRes.plan.meals.lunch.map((d) => d.dish),
    ["Chapati", "Aloo Gobi"]
  );
  assert.equal(renameRes.updatedDishes.length, 1);

  // Case 2: planned dish removed (Bhindi Masala removed) -> replaced with safe dish (Rajma)
  const removedMenu = {
    uploadedAt: 2000,
    days: [
      {
        day: "monday",
        meals: {
          ...prevMenu.days[0].meals,
          lunch: [
            { id: "l1", dish: "Chapati", type: "veg" },
            { id: "l3", dish: "Rajma", type: "veg" }
          ]
        }
      }
    ]
  };
  const removeRes = reconcileTodayPlanWithMenuChange({
    todayPlan,
    prevMenu,
    nextMenu: removedMenu,
    todayKey: "2026-12-28",
    prefs: { diet: "veg", allergies: [], dislikes: [] },
    targets: todayPlan.targets
  });
  assert.equal(removeRes.changed, true);
  assert.equal(removeRes.shouldOfferPlanAgain, false);
  assert.deepEqual(
    removeRes.plan.meals.lunch.map((d) => d.dish),
    ["Chapati", "Rajma"]
  );
  assert.equal(removeRes.updatedDishes.length, 1);

  // Case 3: menu changed WITHOUT affecting planned dishes -> leave untouched, offer Plan again
  const unrelatedMenu = {
    uploadedAt: 2000,
    days: [
      {
        day: "monday",
        meals: {
          ...prevMenu.days[0].meals,
          snacks: [
            { id: "s1", dish: "Tea", type: "veg" },
            { id: "s2", dish: "Samosa", type: "veg" }
          ]
        }
      }
    ]
  };
  const unrelatedRes = reconcileTodayPlanWithMenuChange({
    todayPlan,
    prevMenu,
    nextMenu: unrelatedMenu,
    todayKey: "2026-12-28",
    prefs: { diet: "veg", allergies: [], dislikes: [] },
    targets: todayPlan.targets
  });
  assert.equal(unrelatedRes.changed, false);
  assert.equal(unrelatedRes.shouldOfferPlanAgain, true);
  assert.deepEqual(unrelatedRes.updatedDishes, []);
  assert.equal(unrelatedRes.plan, todayPlan);
});

// ---------------------------------------------------------------------------
// Item 25 — Empty menu label & actionable copy only
// ---------------------------------------------------------------------------

test("Item 25: planAdjust kindMessage removes 'that's fine for one day' / unactionable shortfall copy", () => {
  const plan = {
    dateKey: "2026-12-28",
    targets: { kcal: 3220, protein: 120, carbs: 380, fat: 90 },
    meals: {
      breakfast: [],
      lunch: [],
      snacks: [
        {
          dish: "Samosa",
          quantity: 1,
          unit: "pieces",
          grams: 65,
          kcal: 179,
          protein: 2.9,
          carbs: 20.8,
          fat: 9.2,
          per100g: { kcal: 275, protein: 4.5, carbs: 32, fat: 14.2 }
        }
      ],
      dinner: [
        {
          dish: "Chapati",
          quantity: 3,
          unit: "pieces",
          grams: 120,
          kcal: 360,
          protein: 12,
          carbs: 64,
          fat: 5.3,
          per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 }
        },
        {
          dish: "Yellow Dal",
          quantity: 1,
          unit: "katori",
          grams: 150,
          kcal: 165,
          protein: 9,
          carbs: 22.5,
          fat: 4.5,
          per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }
        }
      ]
    },
    canteenAddOns: []
  };

  const twoThirtyPm = new Date(2026, 11, 28, 14, 30, 0);
  const res = adjustRemainingPlan(
    plan,
    [
      {
        id: "lunch-1",
        mealType: "lunch",
        timestamp: twoThirtyPm.getTime(),
        items: [{ id: "i1", item: "Mess lunch", kcal: 698, protein: 28, carbs: 90, fat: 22 }]
      }
    ],
    twoThirtyPm
  );

  assert.equal(res.adjusted, true);
  assert.doesNotMatch(res.kindMessage, /that'?s fine/i);
  assert.doesNotMatch(res.kindMessage, /end about .* kcal (under|over)/i);
  assert.ok(res.changesSummary.includes("Dinner:"));
});

test("Item 19 & 25: MessMenuScreen shows 'Add your menu' when empty, 'Replace it' when set, and quiet 'Plan again' offer", () => {
  const src = fs.readFileSync(MESS_MENU_SCREEN_PATH, "utf8");
  assert.match(src, /Add your menu/);
  assert.match(src, /Replace it/);
  assert.match(src, /Plan again/);
  assert.match(src, /menuPlanNeedsRefresh/);
  assert.match(src, /onPlanAgain/);

  const canteenSrc = fs.readFileSync(CANTEEN_SCREEN_PATH, "utf8");
  assert.match(canteenSrc, /overflowWrap/);
  assert.match(canteenSrc, /isDishAllowedForPreferences|getDishAllergenInfo/);
});
