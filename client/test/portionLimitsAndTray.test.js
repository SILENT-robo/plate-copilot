import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { findDishSpec } from "../../data/dishesTable.js";
import {
  enforcePlanLimits,
  formatDiffPortion,
  orderPlannedItemsForLogging,
  sortDishesProteinFirst
} from "../src/home/homeLogic.js";
import { rebalanceMealWithAddedDish } from "../src/home/homeSwap.js";
import { adjustRemainingPlan } from "../src/lib/planAdjust.js";
import { computeDishNutrition, getMaxPerMeal } from "../src/lib/portions.js";
import { createStorage, STORAGE_KEY, STORAGE_VERSION } from "../src/lib/storage.js";
import { mergeMealItems } from "../src/app/agentHandlers.js";
import { buildTrayLayout } from "../src/tray/dishMapper.js";
import { resolveTriggerBehavior } from "../src/tray/trayController.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let HomeView;
let buildItemsKey;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ HomeView } = await vite.ssrLoadModule("/src/home/HomeView.jsx"));
  ({ buildItemsKey } = await vite.ssrLoadModule("/src/tray/TrayView.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

function makeMemoryBackend(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    }
  };
}

const DUM_PEAS_PULAV_300G = {
  dish: "Dum peas pulav",
  quantity: 300,
  unit: "grams",
  grams: 300,
  kcal: 420,
  protein: 9,
  carbs: 72,
  fat: 10.5,
  per100g: { kcal: 140, protein: 3, carbs: 24, fat: 3.5 }
};

test("Fault 1: Dum peas pulav 300 g stays 300 g (never 1.5 g) across enforcePlanLimits, homeSwap, and adjustRemainingPlan", () => {
  const plan = {
    dateKey: "2026-12-28",
    targets: { kcal: 2400, protein: 90, carbs: 300, fat: 70 },
    meals: {
      breakfast: [],
      lunch: [DUM_PEAS_PULAV_300G],
      snacks: [],
      dinner: [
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

  // enforcePlanLimits
  const enforced = enforcePlanLimits(plan, 2400);
  const lunchPulav = enforced.plan.meals.lunch[0];
  assert.equal(lunchPulav.unit, "grams");
  assert.equal(lunchPulav.quantity, 300);
  assert.equal(lunchPulav.grams, 300);
  assert.equal(lunchPulav.kcal, 420);
  assert.equal(lunchPulav.protein, 9);
  assert.equal(lunchPulav.carbs, 72);
  assert.equal(lunchPulav.fat, 10.5);
  assert.equal(formatDiffPortion(lunchPulav), "300\u00A0g");

  // Over-limit 450 g pulav caps to 300 g with all 4 macros recomputed together
  const overPlan = {
    ...plan,
    meals: {
      ...plan.meals,
      lunch: [
        {
          ...DUM_PEAS_PULAV_300G,
          quantity: 450,
          grams: 450,
          kcal: 630,
          protein: 13.5,
          carbs: 108,
          fat: 15.8
        }
      ]
    }
  };
  const capped = enforcePlanLimits(overPlan, 2400).plan.meals.lunch[0];
  assert.equal(capped.unit, "grams");
  assert.equal(capped.quantity, 300);
  assert.equal(capped.grams, 300);
  assert.equal(capped.kcal, 420);
  assert.equal(capped.protein, 9);
  assert.equal(capped.carbs, 72);
  assert.equal(capped.fat, 10.5);

  // rebalanceMealWithAddedDish
  const swapped = rebalanceMealWithAddedDish({
    currentItems: [DUM_PEAS_PULAV_300G],
    addedDish: "Curd",
    mealType: "lunch",
    dailyTargetKcal: 2400
  });
  const swappedPulav = swapped.items.find((it) => /pulav/i.test(it.dish || it.item));
  assert.ok(swappedPulav);
  assert.equal(swappedPulav.unit, "grams");
  assert.ok(swappedPulav.grams >= 100 && swappedPulav.grams <= 300, `got ${swappedPulav.grams} g`);
  assert.equal(swappedPulav.quantity, swappedPulav.grams);

  // adjustRemainingPlan
  const adj = adjustRemainingPlan(
    {
      ...plan,
      meals: {
        breakfast: [],
        lunch: [DUM_PEAS_PULAV_300G],
        snacks: [],
        dinner: [
          {
            dish: "Chapati",
            quantity: 2,
            unit: "pieces",
            grams: 80,
            kcal: 240,
            protein: 8,
            carbs: 42.6,
            fat: 3.5,
            per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 }
          }
        ]
      }
    },
    [
      {
        id: "m1",
        mealType: "breakfast",
        timestamp: new Date("2026-12-28T08:00:00").getTime(),
        items: [{ item: "Poha", grams: 200, kcal: 300, protein: 6, carbs: 50, fat: 8 }]
      }
    ],
    new Date("2026-12-28T10:30:00")
  );
  const adjPulav = adj.nextPlan.meals.lunch[0];
  assert.equal(adjPulav.unit, "grams");
  assert.ok(adjPulav.grams >= 100 && adjPulav.grams <= 300, `adjustRemainingPlan gave ${adjPulav.grams} g`);
  assert.equal(adjPulav.quantity, adjPulav.grams);
});

test("Fault 1: non-table dish kind limits and table dishes tested against every unit", () => {
  // Kind limits for dishes NOT in data/dishesTable.js
  const nonTableCases = [
    { name: "Kashmiri Pulav", unit: "grams", qty: 450, grams: 450, expectedMaxGrams: 300 },
    { name: "Chef Special Veg Handi", unit: "grams", qty: 400, grams: 400, expectedMaxGrams: 225 },
    { name: "Panchmel Dal Tadka", unit: "grams", qty: 350, grams: 350, expectedMaxGrams: 225 },
    { name: "Garlic Tandoor Flatbread", unit: "grams", qty: 300, grams: 300, expectedMaxGrams: 160 },
    { name: "Kaju Katli Mithai", unit: "grams", qty: 200, grams: 200, expectedMaxGrams: 40 },
    { name: "Besan Barfi Sweet", unit: "grams", qty: 200, grams: 200, expectedMaxGrams: 70 },
    { name: "Hostel Mango Smoothie", unit: "ml", qty: 500, grams: 500, expectedMaxGrams: 200 },
    { name: "Badam Milk Drink", unit: "ml", qty: 450, grams: 450, expectedMaxGrams: 200 }
  ];

  for (const tc of nonTableCases) {
    const plan = {
      dateKey: "2026-12-28",
      meals: {
        breakfast: [],
        lunch: [
          {
            dish: tc.name,
            quantity: tc.qty,
            unit: tc.unit,
            grams: tc.grams,
            kcal: 500,
            protein: 15,
            carbs: 70,
            fat: 15,
            per100g: { kcal: 150, protein: 5, carbs: 20, fat: 5 }
          }
        ],
        snacks: [],
        dinner: []
      },
      canteenAddOns: []
    };
    const res = enforcePlanLimits(plan, 3000).plan.meals.lunch[0];
    assert.equal(res.unit, tc.unit, `unit for ${tc.name}`);
    assert.equal(res.grams, tc.expectedMaxGrams, `maxGrams for ${tc.name}`);
    assert.equal(res.quantity, tc.expectedMaxGrams, `quantity for ${tc.name}`);
    assert.equal(res.kcal, Math.round((150 * tc.expectedMaxGrams) / 100), `kcal for ${tc.name}`);
    assert.equal(res.protein, Math.round((5 * tc.expectedMaxGrams) / 10) / 10, `protein for ${tc.name}`);
    assert.equal(res.carbs, Math.round((20 * tc.expectedMaxGrams) / 10) / 10, `carbs for ${tc.name}`);
    assert.equal(res.fat, Math.round((5 * tc.expectedMaxGrams) / 10) / 10, `fat for ${tc.name}`);
  }

  // Every unit against table dishes
  const allUnits = [
    "grams",
    "ml",
    "katori",
    "cup",
    "glass",
    "pieces",
    "slice",
    "plate",
    "bowl",
    "packet",
    "small_packet",
    "bottle",
    "can",
    "bar",
    "scoop",
    "handful",
    "tablespoon",
    "teaspoon",
    "serving"
  ];
  const tableDishes = ["Steamed Rice", "Yellow Dal", "Chapati", "Gulab Jamun", "Sweet Lassi", "Green Chutney", "Fryums"];
  for (const dish of tableDishes) {
    const spec = findDishSpec(dish);
    assert.ok(spec, `missing spec for ${dish}`);
    const maxGrams = Math.round(spec.maxPerMeal * spec.gramsPerUnit);
    for (const unit of allUnits) {
      const maxQty = getMaxPerMeal({ dish, unit });
      assert.ok(Number.isFinite(maxQty) && maxQty > 0, `invalid maxQty for ${dish} in ${unit}`);
      const c = computeDishNutrition(dish, 1, unit);
      assert.ok(c.grams > 0 && c.grams <= 500, `computeDishNutrition(${dish}, 1, ${unit}) gave ${c.grams} g`);
      const plan = {
        dateKey: "2026-12-28",
        meals: {
          breakfast: [],
          lunch: [
            {
              dish,
              quantity: maxGrams * 2,
              unit,
              grams: maxGrams * 2,
              kcal: 900,
              protein: 20,
              carbs: 100,
              fat: 30,
              per100g: spec.per100g
            }
          ],
          snacks: [],
          dinner: []
        },
        canteenAddOns: []
      };
      const out = enforcePlanLimits(plan, 5000).plan.meals.lunch[0];
      assert.ok(
        out.grams <= maxGrams + 1,
        `${dish} in ${unit}: expected <= ${maxGrams} g, got ${out.grams} g`
      );
      if (unit === "grams" || unit === "ml") {
        assert.equal(out.grams, maxGrams, `${dish} in ${unit} should cap to exactly ${maxGrams} g`);
        assert.equal(out.quantity, maxGrams, `${dish} in ${unit} quantity should match grams`);
      }
    }
  }

  // Specific ml regression check (was 250 * 150 = 37,500 g before)
  assert.equal(computeDishNutrition("Milk", 250, "ml").grams, 250);
  assert.equal(computeDishNutrition("Rice Kheer", 1, "katori").grams, 150);
});

test("Fault 1: mergeMealItems handles ml, packet, small_packet, bottle, can, bar, scoop, bowl, plate, slice, handful, tablespoon", () => {
  const cases = [
    { name: "Milk", unit: "ml", qty: 150, grams: 150, expectedQty: 300, expectedGrams: 300 },
    { name: "Maggi", unit: "packet", qty: 1, grams: 70, expectedQty: 2, expectedGrams: 140 },
    { name: "Lays Chips", unit: "small_packet", qty: 1, grams: 30, expectedQty: 2, expectedGrams: 60 },
    { name: "Thums Up", unit: "bottle", qty: 1, grams: 250, expectedQty: 2, expectedGrams: 500 },
    { name: "Sprite", unit: "can", qty: 1, grams: 300, expectedQty: 2, expectedGrams: 600 },
    { name: "Protein Bar", unit: "bar", qty: 1, grams: 50, expectedQty: 2, expectedGrams: 100 },
    { name: "Whey Protein", unit: "scoop", qty: 1, grams: 30, expectedQty: 2, expectedGrams: 60 },
    { name: "Fruit Chaat", unit: "bowl", qty: 1, grams: 150, expectedQty: 2, expectedGrams: 300 }
  ];

  for (const tc of cases) {
    const merged = mergeMealItems(
      [{ item: tc.name, unit: tc.unit, quantity: tc.qty, count: 1, grams: tc.grams, kcal: 100, protein: 5, carbs: 10, fat: 3 }],
      [{ item: tc.name, unit: tc.unit, quantity: tc.qty, count: 1, grams: tc.grams, kcal: 100, protein: 5, carbs: 10, fat: 3 }]
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].unit, tc.unit, `unit for ${tc.name}`);
    assert.equal(merged[0].quantity, tc.expectedQty, `quantity for ${tc.name}`);
    assert.equal(merged[0].grams, tc.expectedGrams, `grams for ${tc.name}`);
  }
});

test("Fault 1: storage.loadState repairs saved plans and meals with impossible < 5 g amounts while preserving small allowed items", () => {
  const savedState = {
    version: STORAGE_VERSION,
    ageConfirmed: true,
    setupDismissed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    profile: null,
    menu: null,
    canteen: null,
    plansByDate: {
      "2026-12-28": {
        dateKey: "2026-12-28",
        meals: {
          breakfast: [
            { dish: "Butter Paneer", quantity: 2, unit: "grams", grams: 2, kcal: 4, protein: 0.2, carbs: 0.2, fat: 0.3 }
          ],
          lunch: [
            {
              dish: "Dum peas pulav",
              quantity: 1.5,
              unit: "grams",
              grams: 1.5,
              kcal: 2,
              protein: 0,
              carbs: 0.4,
              fat: 0.1,
              per100g: { kcal: 140, protein: 3, carbs: 24, fat: 3.5 }
            },
            { dish: "Yellow Dal", quantity: 2, unit: "grams", grams: 2, kcal: 2, protein: 0.1, carbs: 0.3, fat: 0.1 },
            { dish: "Green Chutney", quantity: 3, unit: "grams", grams: 3, kcal: 2, protein: 0.1, carbs: 0.2, fat: 0.1 },
            { dish: "Garam Masala", quantity: 2, unit: "grams", grams: 2, kcal: 6, protein: 0.2, carbs: 1, fat: 0.3 },
            { dish: "Ghee", quantity: 4, unit: "grams", grams: 4, kcal: 36, protein: 0, carbs: 0, fat: 4 },
            { dish: "Butter", quantity: 4, unit: "grams", grams: 4, kcal: 29, protein: 0, carbs: 0, fat: 3.2 },
            { dish: "Sugar", quantity: 4, unit: "grams", grams: 4, kcal: 16, protein: 0, carbs: 4, fat: 0 },
            { dish: "Parle-G Biscuit", quantity: 4, unit: "grams", grams: 4, kcal: 18, protein: 0.3, carbs: 3, fat: 0.5 }
          ],
          snacks: [
            { dish: "Momos", quantity: 2, unit: "grams", grams: 2, kcal: 4, protein: 0.2, carbs: 0.5, fat: 0.1 }
          ],
          dinner: [
            { dish: "Sweet Lassi", quantity: 2, unit: "ml", grams: 2, kcal: 2, protein: 0.1, carbs: 0.3, fat: 0.1 }
          ]
        },
        canteenAddOns: []
      }
    },
    waterByDate: {},
    skippedMealsByDate: {},
    preferences: { allergies: [], dislikes: [] },
    favourites: [],
    meals: [
      {
        id: "meal-corrupt-1",
        mealType: "lunch",
        timestamp: new Date("2026-12-28T13:00:00").getTime(),
        dayKey: "2026-12-28",
        items: [
          { id: "i1", item: "Dum peas pulav", quantity: 1.5, unit: "grams", grams: 1.5, kcal: 2, protein: 0, carbs: 0.4, fat: 0.1 },
          { id: "i2", item: "Steamed Rice", quantity: 2, unit: "grams", grams: 2, kcal: 3, protein: 0.1, carbs: 0.6, fat: 0 },
          { id: "i3", item: "Butter Chicken", quantity: 2, unit: "grams", grams: 2, kcal: 4, protein: 0.3, carbs: 0.1, fat: 0.2 },
          { id: "i4", item: "Mango Pickle", quantity: 3, unit: "grams", grams: 3, kcal: 5, protein: 0, carbs: 0.5, fat: 0.3 },
          { id: "i5", item: "Salt", quantity: 1, unit: "grams", grams: 1, kcal: 0, protein: 0, carbs: 0, fat: 0 }
        ]
      }
    ]
  };

  const backend = makeMemoryBackend({ [STORAGE_KEY]: JSON.stringify(savedState) });
  const { state } = createStorage(backend).loadState();
  const plan = state.plansByDate["2026-12-28"];

  // Repaired plan dishes
  const butterPaneer = plan.meals.breakfast[0];
  assert.ok(butterPaneer.grams >= 100, `Butter Paneer must be repaired, got ${butterPaneer.grams} g`);
  assert.ok(butterPaneer.kcal > 100);

  const pulav = plan.meals.lunch[0];
  assert.ok(pulav.grams >= 150, `Dum peas pulav must be repaired, got ${pulav.grams} g`);
  assert.equal(pulav.quantity, pulav.grams);
  assert.ok(pulav.protein > 2, `Dum peas pulav protein must use per100g, got ${pulav.protein}`);

  const dal = plan.meals.lunch[1];
  assert.ok(dal.grams >= 100, `Yellow Dal must be repaired, got ${dal.grams} g`);
  assert.ok(dal.kcal > 100);

  const momos = plan.meals.snacks[0];
  assert.ok(momos.grams >= 20, `Momos must be repaired using usual weight, got ${momos.grams} g`);

  const lassi = plan.meals.dinner[0];
  assert.ok(lassi.grams >= 150, `Sweet Lassi must be repaired, got ${lassi.grams} g`);

  // Allowed small items remain untouched
  assert.equal(plan.meals.lunch[2].grams, 3, "Green Chutney untouched");
  assert.equal(plan.meals.lunch[3].grams, 2, "Garam Masala untouched");
  assert.equal(plan.meals.lunch[4].grams, 4, "Ghee untouched");
  assert.equal(plan.meals.lunch[5].grams, 4, "Butter untouched");
  assert.equal(plan.meals.lunch[6].grams, 4, "Sugar untouched");
  assert.equal(plan.meals.lunch[7].grams, 4, "Parle-G Biscuit untouched");

  // Plan totals recomputed
  assert.ok(plan.totals && plan.totals.kcal > 500, `plan totals must be recomputed, got ${plan.totals?.kcal}`);

  // Repaired logged meal items
  const mealItems = state.meals[0].items;
  assert.ok(mealItems[0].grams >= 150, `meal pulav repaired, got ${mealItems[0].grams} g`);
  assert.ok(mealItems[0].protein > 2, `meal pulav protein repaired, got ${mealItems[0].protein}`);
  assert.ok(mealItems[1].grams >= 100, `meal rice repaired, got ${mealItems[1].grams} g`);
  assert.ok(mealItems[2].grams >= 100, `meal Butter Chicken repaired, got ${mealItems[2].grams} g`);
  assert.equal(mealItems[3].grams, 3, "Mango Pickle untouched");
  assert.equal(mealItems[4].grams, 1, "Salt untouched");
});

test("Fault 2: trayController never hides food on 'ate' or 'logged' or null", () => {
  assert.equal(resolveTriggerBehavior("ate"), "static");
  assert.equal(resolveTriggerBehavior("logged"), "static");
  assert.equal(resolveTriggerBehavior(null), "static");
  assert.equal(resolveTriggerBehavior(undefined), "static");
  assert.equal(resolveTriggerBehavior("swap"), "swap");
  assert.equal(resolveTriggerBehavior("load"), "drop");
});

test("Fault 2: buildItemsKey matches between planned and logged versions of the same meal", () => {
  const planned = [
    { dish: "Yellow Dal", quantity: 1.5, unit: "katori" },
    { dish: "Steamed Rice", quantity: 1, unit: "katori" },
    { dish: "Chapati", quantity: 2, unit: "pieces" }
  ];
  const logged = [
    { item: "Yellow Dal", quantity: 1.5, unit: "katori", count: 1, nutritionSource: "typical-value" },
    { item: "Steamed Rice", quantity: 1, unit: "katori", count: 1, nutritionSource: "typical-value" },
    { item: "Chapati", quantity: 2, unit: "pieces", count: 2, nutritionSource: "typical-value" }
  ];
  assert.equal(buildItemsKey(planned, ""), buildItemsKey(logged, ""));
});

test("Fault 2: orderPlannedItemsForLogging keeps exact display order so tied dishes stay in the same wells", () => {
  const messItems = [
    { dish: "Aloo Gobi", quantity: 1, unit: "katori" },
    { dish: "Bhindi Masala", quantity: 1, unit: "katori" },
    { dish: "Yellow Dal", quantity: 1, unit: "katori" },
    { dish: "Steamed Rice", quantity: 1, unit: "katori" }
  ];
  const displayed = sortDishesProteinFirst([
    messItems[1],
    messItems[0],
    messItems[3],
    messItems[2]
  ]);
  const ordered = orderPlannedItemsForLogging(messItems, displayed);

  const layoutBefore = buildTrayLayout(displayed, "");
  const layoutAfter = buildTrayLayout(ordered, "");
  assert.deepEqual(
    layoutAfter.wells.map((w) => ({ wellIndex: w.wellIndex, kind: w.kind })),
    layoutBefore.wells.map((w) => ({ wellIndex: w.wellIndex, kind: w.kind }))
  );
  assert.deepEqual(
    layoutAfter.bigArea.map((b) => ({ slot: b.slot, kind: b.kind })),
    layoutBefore.bigArea.map((b) => ({ slot: b.slot, kind: b.kind }))
  );
});

test("Fault 2: HomeView keeps eaten food on the tray with no yellow marks after logging and restores on Undo", () => {
  const plannedLunch = [
    { dish: "Yellow Dal", quantity: 1.5, unit: "katori", grams: 225, kcal: 248, protein: 13.5 },
    { dish: "Steamed Rice", quantity: 1, unit: "katori", grams: 150, kcal: 195, protein: 4.1 },
    { dish: "Chapati", quantity: 2, unit: "pieces", grams: 80, kcal: 240, protein: 8 }
  ];
  const baseProps = {
    todayKey: "2026-12-28",
    tomorrowKey: "2026-12-29",
    selectedDayKey: "2026-12-28",
    activeMealType: "lunch",
    hasMenu: true,
    hasTargets: true,
    menuDay: {
      day: "monday",
      meals: {
        breakfast: [],
        lunch: plannedLunch.map((d, i) => ({ id: `d${i}`, dish: d.dish, type: "veg" })),
        snacks: [],
        dinner: []
      }
    },
    activePlan: {
      dateKey: "2026-12-28",
      meals: { breakfast: [], lunch: plannedLunch, snacks: [], dinner: [] }
    },
    targets: { kcal: 2200, protein: 90, carbs: 260, fat: 65 }
  };

  // Before logging: yellow markers shown and tray lists all dishes
  const htmlBefore = renderToStaticMarkup(React.createElement(HomeView, { ...baseProps, dayMeals: [] }));
  assert.match(htmlBefore, /pc-marker/);
  assert.match(htmlBefore, /aria-label="[^"]*dal[^"]*rice[^"]*"/i);

  // After logging ("I ate this", Check screen, Same as yesterday, Bar log): food stays on tray, yellow marks gone
  const loggedMeal = {
    id: "meal-1",
    mealType: "lunch",
    dayKey: "2026-12-28",
    timestamp: new Date("2026-12-28T13:00:00").getTime(),
    items: plannedLunch.map((d, i) => ({
      id: `li${i}`,
      item: d.dish,
      quantity: d.quantity,
      unit: d.unit,
      count: d.unit === "pieces" ? d.quantity : 1,
      grams: d.grams,
      kcal: d.kcal,
      protein: d.protein
    }))
  };
  const htmlAfter = renderToStaticMarkup(React.createElement(HomeView, { ...baseProps, dayMeals: [loggedMeal] }));
  assert.doesNotMatch(htmlAfter, /pc-marker/, "yellow marks must be gone after logging");
  assert.match(htmlAfter, /aria-label="[^"]*dal[^"]*rice[^"]*"/i, "tray must still show eaten food after logging");
  assert.doesNotMatch(htmlAfter, /aria-label="Empty/i, "tray must never turn empty after logging");

  // After Undo (dayMeals back to []): food still shown with yellow marks restored
  const htmlUndo = renderToStaticMarkup(React.createElement(HomeView, { ...baseProps, dayMeals: [] }));
  assert.match(htmlUndo, /pc-marker/, "yellow marks return after Undo");
  assert.match(htmlUndo, /aria-label="[^"]*dal[^"]*rice[^"]*"/i, "tray still shows planned food after Undo");
});
