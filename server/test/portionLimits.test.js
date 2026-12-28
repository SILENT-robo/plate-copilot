import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDayPlan } from '../src/calculate.js';
import { validateSingleToolCall } from '../src/commandValidate.js';
import { findDishSpec } from '../../data/dishesTable.js';

function baseRequest(meals = {}) {
  return {
    targets: { kcal: 2400, protein: 90, carbs: 300, fat: 70 },
    mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
    meals: {
      breakfast: [],
      lunch: [],
      snacks: [],
      dinner: [],
      ...meals,
    },
    canteenItems: [],
  };
}

test('Fault 1 (server): calculateDayPlan compares grams with grams for Dum peas pulav and non-table kinds', () => {
  const req = baseRequest({
    breakfast: ['Garlic Tandoor Flatbread', 'Badam Milk Drink'],
    lunch: ['Dum peas pulav', 'Chef Special Veg Handi'],
    snacks: ['Kaju Katli Mithai'],
    dinner: ['Kashmiri Pulav', 'Panchmel Dal Tadka'],
  });

  const validated = {
    meals: {
      breakfast: [
        { dish: 'Garlic Tandoor Flatbread', unit: 'grams', quantity: 300, grams: 300, kcalPer100g: 265, proteinPer100g: 8, carbsPer100g: 50, fatPer100g: 3.5 },
        { dish: 'Badam Milk Drink', unit: 'ml', quantity: 400, grams: 400, kcalPer100g: 65, proteinPer100g: 2, carbsPer100g: 10, fatPer100g: 1.8 },
      ],
      lunch: [
        { dish: 'Dum peas pulav', unit: 'grams', quantity: 300, grams: 300, kcalPer100g: 140, proteinPer100g: 3, carbsPer100g: 24, fatPer100g: 3.5 },
        { dish: 'Chef Special Veg Handi', unit: 'grams', quantity: 400, grams: 400, kcalPer100g: 120, proteinPer100g: 5, carbsPer100g: 14, fatPer100g: 4.5 },
      ],
      snacks: [
        { dish: 'Kaju Katli Mithai', unit: 'grams', quantity: 150, grams: 150, kcalPer100g: 450, proteinPer100g: 9, carbsPer100g: 50, fatPer100g: 24 },
      ],
      dinner: [
        { dish: 'Kashmiri Pulav', unit: 'grams', quantity: 450, grams: 450, kcalPer100g: 140, proteinPer100g: 3, carbsPer100g: 28, fatPer100g: 2 },
        { dish: 'Panchmel Dal Tadka', unit: 'grams', quantity: 350, grams: 350, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3 },
      ],
    },
    canteenAddOns: [],
  };

  const plan = calculateDayPlan(validated, req);

  const pulav = plan.meals.lunch[0];
  assert.equal(pulav.unit, 'grams');
  assert.equal(pulav.grams, 300);
  assert.equal(pulav.quantity, 300);
  assert.equal(pulav.kcal, 420);

  const handi = plan.meals.lunch[1];
  assert.equal(handi.unit, 'grams');
  assert.equal(handi.grams, 225);
  assert.equal(handi.quantity, 225);

  const bread = plan.meals.breakfast[0];
  assert.equal(bread.unit, 'grams');
  assert.equal(bread.grams, 160);
  assert.equal(bread.quantity, 160);

  const drink = plan.meals.breakfast[1];
  assert.equal(drink.unit, 'ml');
  assert.equal(drink.grams, 200);
  assert.equal(drink.quantity, 200);

  const sweet = plan.meals.snacks[0];
  assert.equal(sweet.unit, 'grams');
  assert.equal(sweet.grams, 40);
  assert.equal(sweet.quantity, 40);

  const kashmiri = plan.meals.dinner[0];
  assert.equal(kashmiri.unit, 'grams');
  assert.equal(kashmiri.grams, 300);
  assert.equal(kashmiri.quantity, 300);

  const dal = plan.meals.dinner[1];
  assert.equal(dal.unit, 'grams');
  assert.equal(dal.grams, 225);
  assert.equal(dal.quantity, 225);
});

test('Fault 1 (server): calculateDayPlan handles table dishes across every unit without clamping grams to katori count', () => {
  const units = [
    'grams',
    'ml',
    'katori',
    'cup',
    'glass',
    'pieces',
    'slice',
    'plate',
    'bowl',
    'handful',
    'tablespoon',
    'serving',
  ];
  const spec = findDishSpec('Peas Pulao');
  const maxGrams = Math.round(spec.maxPerMeal * spec.gramsPerUnit);
  for (const unit of units) {
    const req = baseRequest({ lunch: ['Peas Pulao'] });
    const qty = unit === 'grams' || unit === 'ml' ? maxGrams : 10;
    const plan = calculateDayPlan(
      {
        meals: {
          breakfast: [],
          lunch: [{ dish: 'Peas Pulao', unit, quantity: qty, grams: qty * 100, kcalPer100g: 160, proteinPer100g: 3.8, carbsPer100g: 27.5, fatPer100g: 3.8 }],
          snacks: [],
          dinner: [],
        },
        canteenAddOns: [],
      },
      req
    );
    const out = plan.meals.lunch[0];
    assert.ok(out.grams <= maxGrams + 1, `Peas Pulao in ${unit} exceeded ${maxGrams} g: ${out.grams} g`);
    if (unit === 'grams' || unit === 'ml') {
      assert.equal(out.grams, maxGrams);
      assert.equal(out.quantity, maxGrams);
    }
  }
});

test('Fault 1 (server): validateSingleToolCall preserves gram/ml quantities in add_dish_to_plan and draft_step_item', () => {
  const addPulav = validateSingleToolCall(
    'add_dish_to_plan',
    { dish: 'Dum peas pulav', mealType: 'lunch', quantity: 300, unit: 'grams' },
    { transcript: '' }
  );
  const addLassi = validateSingleToolCall(
    'add_dish_to_plan',
    { dish: 'Sweet Lassi', mealType: 'lunch', quantity: 200, unit: 'ml' },
    { transcript: '' }
  );
  const addOver = validateSingleToolCall(
    'add_dish_to_plan',
    { dish: 'Dum peas pulav', mealType: 'dinner', quantity: 600, unit: 'grams' },
    { transcript: '' }
  );
  const stepPulav = validateSingleToolCall(
    'draft_step_item',
    { item: 'Dum peas pulav', quantity: 300, unit: 'grams' },
    { transcript: '' }
  );
  const stepMilk = validateSingleToolCall(
    'draft_step_item',
    { item: 'Milk', quantity: 250, unit: 'ml' },
    { transcript: '' }
  );

  assert.equal(addPulav.args.unit, 'grams');
  assert.equal(addPulav.args.quantity, 300);
  assert.equal(addLassi.args.unit, 'ml');
  assert.equal(addLassi.args.quantity, 200);
  assert.equal(addOver.args.unit, 'grams');
  assert.equal(addOver.args.quantity, 300);
  assert.equal(stepPulav.args.unit, 'grams');
  assert.equal(stepPulav.args.quantity, 300);
  assert.equal(stepMilk.args.unit, 'ml');
  assert.equal(stepMilk.args.quantity, 250);
});
