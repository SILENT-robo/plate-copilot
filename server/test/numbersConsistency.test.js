import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISH_ROWS,
  MEAL_MAX_SHARE,
  KATORI_GRAMS,
  CUP_GRAMS,
  GLASS_GRAMS,
  TBSP_GRAMS,
  findDishSpec,
} from '../../data/dishesTable.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import {
  calculateDayPlan,
  calculateMealNutrition,
} from '../src/calculate.js';
import {
  computeDishNutrition,
  computeNutritionFromGrams,
  getMaxPerMeal,
  lookupDishPortion,
} from '../../client/src/lib/portions.js';
import { lookupTypicalDish } from '../../client/src/lib/nextBestBite.js';
import { adjustRemainingPlan } from '../../client/src/lib/planAdjust.js';

test('same dish and amount produces exact same calories across dishes.js, calculate.js, portions.js, nextBestBite.js, and planAdjust.js', () => {
  const catalog = getDefaultDishCatalog();

  const cases = [
    { name: 'Chapati', qty: 3, unit: 'pieces', expectedGrams: 120, expectedKcal: 360 },
    { name: 'Boiled Egg', qty: 2, unit: 'pieces', expectedGrams: 100, expectedKcal: 155 },
    { name: 'Yellow Dal', qty: 1, unit: 'katori', expectedGrams: 150, expectedKcal: 165 },
    { name: 'Egg Curry', qty: 1.5, unit: 'katori', expectedGrams: 225, expectedKcal: 349 },
    { name: 'Paneer Butter Masala', qty: 1, unit: 'katori', expectedGrams: 150, expectedKcal: 323 },
    { name: 'Tea', qty: 1, unit: 'cup', expectedGrams: 150, expectedKcal: 83 },
    { name: 'Sweet Lassi', qty: 1, unit: 'glass', expectedGrams: 200, expectedKcal: 190 },
    { name: 'Green Chutney', qty: 2, unit: 'tablespoon', expectedGrams: 30, expectedKcal: 17 },
  ];

  for (const c of cases) {
    const tableSpec = findDishSpec(c.name);
    const catalogSpec = catalog.findExact(c.name);
    const portionSpec = lookupDishPortion(c.name);
    const nbbSpec = lookupTypicalDish(c.name);

    assert.ok(tableSpec && catalogSpec && portionSpec && nbbSpec, `Missing spec for ${c.name}`);
    assert.equal(catalogSpec.gramsPerUnit, tableSpec.gramsPerUnit, `${c.name} catalog gramsPerUnit`);
    assert.equal(portionSpec.gramsPerUnit, tableSpec.gramsPerUnit, `${c.name} portion gramsPerUnit`);
    assert.equal(nbbSpec.gramsPerUnit, tableSpec.gramsPerUnit, `${c.name} nextBestBite gramsPerUnit`);
    assert.equal(getMaxPerMeal(c.name), tableSpec.maxPerMeal, `${c.name} maxPerMeal`);

    // portions.js
    const viaPortions = computeDishNutrition(c.name, c.qty, c.unit);
    assert.equal(viaPortions.grams, c.expectedGrams, `${c.name} portions grams`);
    assert.equal(viaPortions.kcal, c.expectedKcal, `${c.name} portions kcal`);

    // dishes.js + computeNutritionFromGrams
    const viaDishes = computeNutritionFromGrams(catalogSpec.per100g, c.qty * catalogSpec.gramsPerUnit);
    assert.equal(viaDishes.kcal, c.expectedKcal, `${c.name} dishes.js kcal`);

    // nextBestBite.js
    const viaNbb = computeNutritionFromGrams(nbbSpec.per100g, c.qty * nbbSpec.gramsPerUnit);
    assert.equal(viaNbb.kcal, c.expectedKcal, `${c.name} nextBestBite kcal`);

    // calculate.js (photo meal calculation)
    const isCountable = c.unit === 'pieces' || c.unit === 'slice';
    const viaCalc = calculateMealNutrition(
      [
        {
          item: c.name,
          count: isCountable ? c.qty : 1,
          // Deliberately pass stale 30g/piece for countable to prove canonical override
          grams: isCountable ? c.qty * 30 : c.expectedGrams,
          low: isCountable ? c.qty * 25 : c.expectedGrams - 20,
          high: isCountable ? c.qty * 35 : c.expectedGrams + 20,
          kcalPer100g: 999,
          proteinPer100g: 0,
          carbsPer100g: 0,
          fatPer100g: 0,
          confidence: 'high',
        },
      ],
      [],
      { dishCatalog: catalog }
    );
    assert.equal(viaCalc.items[0].grams, c.expectedGrams, `${c.name} calculate.js grams`);
    assert.equal(viaCalc.items[0].kcal, c.expectedKcal, `${c.name} calculate.js kcal`);

    // planAdjust.js (via clamping / scaling an item, starting from stale 30g/piece for countable)
    const staleGrams = isCountable ? c.qty * 30 : c.expectedGrams;
    const staleMacros = computeNutritionFromGrams(catalogSpec.per100g, staleGrams);
    const plan = {
      targets: { kcal: 2400, protein: 80, carbs: 300, fat: 70 },
      meals: {
        breakfast: [],
        lunch: [],
        snacks: [],
        dinner: [
          {
            dish: c.name,
            quantity: c.qty,
            unit: c.unit,
            grams: staleGrams,
            kcal: staleMacros.kcal,
            protein: staleMacros.protein,
            carbs: staleMacros.carbs,
            fat: staleMacros.fat,
            per100g: catalogSpec.per100g,
          },
        ],
      },
      canteenAddOns: [],
    };
    const adj = adjustRemainingPlan(
      plan,
      [{ id: 'l1', mealType: 'lunch', items: [{ item: 'Lunch', kcal: 1000, protein: 30 }] }],
      new Date(2026, 11, 28, 14, 0)
    );
    const adjustedDish = adj.nextPlan.meals.dinner[0];
    const expectedAdjusted = computeDishNutrition(c.name, adjustedDish.quantity, adjustedDish.unit);
    assert.equal(adjustedDish.grams, expectedAdjusted.grams, `${c.name} planAdjust grams match portions.js`);
    assert.equal(adjustedDish.kcal, expectedAdjusted.kcal, `${c.name} planAdjust kcal match portions.js`);
  }
});

test('calculateMealNutrition keeps Gemini photo grams for curry/dal/curd/rice and overrides countable food with count * grams_per_unit', () => {
  const result = calculateMealNutrition([
    {
      item: 'Chapati',
      count: 3,
      grams: 90, // Gemini thought 30g each -> overridden to 3 * 40 = 120g
      low: 75,
      high: 105,
      kcalPer100g: 300,
      proteinPer100g: 10,
      carbsPer100g: 53.3,
      fatPer100g: 4.4,
      confidence: 'high',
    },
    {
      item: 'Yellow Dal',
      count: 1,
      grams: 185, // Photo grams MUST be preserved
      low: 150,
      high: 220,
      kcalPer100g: 110,
      proteinPer100g: 6,
      carbsPer100g: 15,
      fatPer100g: 3,
      confidence: 'medium',
    },
    {
      item: 'Curd',
      count: 1,
      grams: 95, // Photo grams MUST be preserved
      low: 80,
      high: 110,
      kcalPer100g: 60,
      proteinPer100g: 3.5,
      carbsPer100g: 4.7,
      fatPer100g: 3,
      confidence: 'medium',
    },
    {
      item: 'Steamed Rice',
      count: 1,
      grams: 210, // Photo grams MUST be preserved
      low: 180,
      high: 240,
      kcalPer100g: 130,
      proteinPer100g: 2.7,
      carbsPer100g: 28.2,
      fatPer100g: 0.3,
      confidence: 'medium',
    },
    {
      item: 'Egg Curry',
      count: 1,
      grams: 175, // Photo grams MUST be preserved
      low: 145,
      high: 205,
      kcalPer100g: 155,
      proteinPer100g: 9.5,
      carbsPer100g: 6.5,
      fatPer100g: 10,
      confidence: 'medium',
    },
  ]);

  const byName = new Map(result.items.map((i) => [i.item, i]));
  assert.equal(byName.get('Chapati').grams, 120);
  assert.equal(byName.get('Chapati').kcal, 360);
  assert.equal(byName.get('Yellow Dal').grams, 185);
  assert.equal(byName.get('Curd').grams, 95);
  assert.equal(byName.get('Steamed Rice').grams, 210);
  assert.equal(byName.get('Egg Curry').grams, 175);
});

test('calculateDayPlan enforces max_per_meal and MEAL_MAX_SHARE caps', () => {
  const plan = calculateDayPlan(
    {
      meals: {
        breakfast: [],
        lunch: [],
        snacks: [],
        dinner: [
          {
            dish: 'Chapati',
            quantity: 3,
            unit: 'pieces',
            grams: 120,
            kcalPer100g: 300,
            proteinPer100g: 10,
            carbsPer100g: 53.3,
            fatPer100g: 4.4,
          },
          {
            dish: 'Egg Curry',
            quantity: 3, // above 1.5 limit -> clamped to 1.5
            unit: 'katori',
            grams: 450,
            kcalPer100g: 155,
            proteinPer100g: 9.5,
            carbsPer100g: 6.5,
            fatPer100g: 10,
          },
        ],
      },
      canteenAddOns: [],
    },
    {
      targets: { kcal: 3220, protein: 120, carbs: 380, fat: 90 },
      mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
      meals: {
        breakfast: [],
        lunch: [],
        snacks: [],
        dinner: ['Chapati', 'Egg Curry'],
      },
      canteenItems: [],
    }
  );

  const eggCurry = plan.meals.dinner.find((i) => i.dish === 'Egg Curry');
  const chapati = plan.meals.dinner.find((i) => i.dish === 'Chapati');
  assert.ok(eggCurry.quantity <= 1.5);
  assert.ok(chapati.quantity <= 4);
  assert.ok(plan.mealTotals.dinner.kcal <= Math.round(3220 * MEAL_MAX_SHARE.dinner));
  assert.equal(KATORI_GRAMS, 150);
  assert.equal(CUP_GRAMS, 150);
  assert.equal(GLASS_GRAMS, 200);
  assert.equal(TBSP_GRAMS, 15);
  assert.ok(DISH_ROWS.length >= 170);
});
