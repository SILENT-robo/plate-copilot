import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDayPlan } from '../src/calculate.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createGeminiAnalyzer } from '../src/gemini.js';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { normalizePhotoUnit } from '../src/validate.js';
import { buildCommandResponse, validateSingleToolCall } from '../src/commandValidate.js';
import { estimateProductAndShape } from '../src/productEstimate.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { findDishSpec } from '../../data/dishesTable.js';
import { applyParsedAmountToItem, parseAmountForFood } from '../../data/amountParser.js';

const dishCatalog = getDefaultDishCatalog();

function round1(value) {
  return Math.round(value * 10) / 10;
}

function assertFourValuesMatch(item, per100g, label) {
  const factor = item.grams / 100;
  assert.equal(item.kcal, Math.round(per100g.kcal * factor), `${label} kcal`);
  assert.equal(item.protein, round1(per100g.protein * factor), `${label} protein`);
  assert.equal(item.carbs, round1(per100g.carbs * factor), `${label} carbs`);
  assert.equal(item.fat, round1(per100g.fat * factor), `${label} fat`);
}

function basePlanRequest(meals = {}, canteenItems = []) {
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
    canteenItems,
  };
}

function buildPlateReplyFixture() {
  return {
    meals: {
      breakfast: [
        { dish: 'Ginger Chai', unit: 'plate', quantity: 0.5, grams: 150, kcalPer100g: 55, proteinPer100g: 1.8, carbsPer100g: 7.5, fatPer100g: 2 },
        { dish: 'Mango Cooler', unit: 'plate', quantity: 0.5, grams: 200, kcalPer100g: 45, proteinPer100g: 0.4, carbsPer100g: 11, fatPer100g: 0.1 },
      ],
      lunch: [
        { dish: 'Jeera Rice', unit: 'plate', quantity: 0.5, grams: 125, kcalPer100g: 165, proteinPer100g: 3.2, carbsPer100g: 29, fatPer100g: 4 },
        { dish: 'Rajma', unit: 'plate', quantity: 0.5, grams: 125, kcalPer100g: 135, proteinPer100g: 6.5, carbsPer100g: 18.5, fatPer100g: 3.8 },
        { dish: 'Yellow Dal', unit: 'plate', quantity: 1, grams: 250, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3 },
        { dish: 'Curd', unit: 'plate', quantity: 0.5, grams: 75, kcalPer100g: 60, proteinPer100g: 3.5, carbsPer100g: 4.7, fatPer100g: 3 },
        { dish: 'Chapati', unit: 'plate', quantity: 0.5, grams: 120, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4 },
        { dish: 'Malabar Veg Curry', unit: 'plate', quantity: 0.5, grams: 125, kcalPer100g: 140, proteinPer100g: 5, carbsPer100g: 12, fatPer100g: 8 },
      ],
      snacks: [
        { dish: 'Masala Dahi', unit: 'plate', quantity: 0.5, grams: 125, kcalPer100g: 65, proteinPer100g: 3.5, carbsPer100g: 5, fatPer100g: 3 },
      ],
      dinner: [
        { dish: 'Garlic Tandoor Flatbread', unit: 'plate', quantity: 0.5, grams: 120, kcalPer100g: 290, proteinPer100g: 9, carbsPer100g: 52, fatPer100g: 4 },
        { dish: 'Beetroot Sabzi', unit: 'plate', quantity: 0.5, grams: 125, kcalPer100g: 90, proteinPer100g: 2, carbsPer100g: 12, fatPer100g: 3.5 },
      ],
    },
    canteenAddOns: [
      { name: 'Boiled Egg', meal: 'breakfast', unit: 'plate', quantity: 0.5, grams: 100, kcalPer100g: 155, proteinPer100g: 13, carbsPer100g: 1.1, fatPer100g: 10.6 },
    ],
  };
}

function assertPlanConvertedFromPlate(plan) {
  const byName = new Map();
  for (const slot of ['breakfast', 'lunch', 'snacks', 'dinner']) {
    for (const item of plan.meals[slot]) {
      assert.notEqual(item.unit, 'plate', `${item.dish} must not use unit "plate"`);
      byName.set(item.dish, item);
    }
  }

  const katoriDishes = [
    ['Jeera Rice', findDishSpec('Jeera Rice').per100g],
    ['Rajma', findDishSpec('Rajma').per100g],
    ['Yellow Dal', findDishSpec('Yellow Dal').per100g],
    ['Curd', findDishSpec('Curd').per100g],
    ['Malabar Veg Curry', { kcal: 140, protein: 5, carbs: 12, fat: 8 }],
    ['Masala Dahi', { kcal: 65, protein: 3.5, carbs: 5, fat: 3 }],
    ['Beetroot Sabzi', { kcal: 90, protein: 2, carbs: 12, fat: 3.5 }],
  ];
  for (const [dish, per100g] of katoriDishes) {
    const it = byName.get(dish);
    assert.ok(it, `missing ${dish}`);
    assert.equal(it.unit, 'katori', `${dish} unit`);
    assert.ok(it.quantity >= 0.5, `${dish} quantity >= 0.5`);
    assert.ok(Number.isInteger(it.quantity * 2), `${dish} quantity must be on 0.5 steps: ${it.quantity}`);
    assert.equal(it.grams, Math.round(it.quantity * 150), `${dish} grams`);
    assertFourValuesMatch(it, per100g, dish);
  }

  for (const [dish, per100g] of [
    ['Chapati', findDishSpec('Chapati').per100g],
    ['Garlic Tandoor Flatbread', { kcal: 290, protein: 9, carbs: 52, fat: 4 }],
  ]) {
    const it = byName.get(dish);
    assert.ok(it, `missing ${dish}`);
    assert.equal(it.unit, 'pieces', `${dish} unit`);
    assert.ok(Number.isInteger(it.quantity) && it.quantity >= 1, `${dish} whole piece count: ${it.quantity}`);
    assert.equal(it.grams, Math.round(it.quantity * 40), `${dish} grams`);
    assertFourValuesMatch(it, per100g, dish);
  }

  assert.equal(byName.get('Ginger Chai').unit, 'cup');
  assert.equal(byName.get('Mango Cooler').unit, 'glass');

  const eggAddon = plan.canteenAddOns[0];
  assert.ok(eggAddon, 'missing Boiled Egg canteen add-on');
  assert.equal(eggAddon.unit, 'pieces');
  assert.equal(eggAddon.quantity, 2);
  assert.equal(eggAddon.grams, 100);
  assertFourValuesMatch(eggAddon, findDishSpec('Boiled Egg').per100g, 'Boiled Egg');
}

test('calculateDayPlan converts plate to row/kind unit for rice, rajma, dal, curd, chapati, and unknown curry', () => {
  const req = basePlanRequest(
    {
      breakfast: ['Ginger Chai', 'Mango Cooler'],
      lunch: ['Jeera Rice', 'Rajma', 'Yellow Dal', 'Curd', 'Chapati', 'Malabar Veg Curry'],
      snacks: ['Masala Dahi'],
      dinner: ['Garlic Tandoor Flatbread', 'Beetroot Sabzi'],
    },
    [{ name: 'Boiled Egg', priceRupees: 15, type: 'egg' }]
  );

  const plan = calculateDayPlan(buildPlateReplyFixture(), req, { dishCatalog });
  assertPlanConvertedFromPlate(plan);
});

test('POST /api/plan converts plate reply to row/kind units end-to-end', async (t) => {
  const reqBody = basePlanRequest(
    {
      breakfast: ['Ginger Chai', 'Mango Cooler'],
      lunch: ['Jeera Rice', 'Rajma', 'Yellow Dal', 'Curd', 'Chapati', 'Malabar Veg Curry'],
      snacks: ['Masala Dahi'],
      dinner: ['Garlic Tandoor Flatbread', 'Beetroot Sabzi'],
    },
    [{ name: 'Boiled Egg', priceRupees: 15, type: 'egg' }]
  );

  const app = createApp({
    config: loadConfig({ GEMINI_API_KEY: 'dummy-key' }),
    aiClient: {
      models: {
        async generateContent() {
          return { text: JSON.stringify(buildPlateReplyFixture()) };
        },
      },
    },
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();

  const res = await fetch(`http://127.0.0.1:${addr.port}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reqBody),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assertPlanConvertedFromPlate(body);
});

test('generateDayPlan offers "plate" ONLY when the menu contains a plate-unit dish', async () => {
  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-3.1-flash-lite',
    planModel: 'gemini-3.1-flash-lite',
    aiClient: {
      models: {
        async generateContent(params) {
          captured.push(params);
          return { text: JSON.stringify({ meals: { breakfast: [], lunch: [], snacks: [], dinner: [] }, canteenAddOns: [] }) };
        },
      },
    },
  });

  // Without plate-unit rows
  await analyzer.generateDayPlan({
    planInput: basePlanRequest({ lunch: ['Jeera Rice', 'Rajma', 'Yellow Dal', 'Curd', 'Chapati'] }),
  });
  const noPlateCall = captured[0];
  const noPlateLunchEnum = noPlateCall.config.responseSchema.properties.meals.properties.lunch.items.properties.unit.enum;
  const noPlateAddonEnum = noPlateCall.config.responseSchema.properties.canteenAddOns.items.properties.unit.enum;
  assert.equal(noPlateLunchEnum.includes('plate'), false, 'lunch schema must not offer plate without plate dish');
  assert.equal(noPlateAddonEnum.includes('plate'), false, 'addon schema must not offer plate without plate dish');
  assert.equal(/"plate"/.test(noPlateCall.config.systemInstruction), false, 'systemInstruction must not list "plate"');

  // With Chole Bhature (plate row)
  await analyzer.generateDayPlan({
    planInput: basePlanRequest({ lunch: ['Chole Bhature', 'Jeera Rice'] }),
  });
  const withPlateCall = captured[1];
  const withPlateLunchEnum = withPlateCall.config.responseSchema.properties.meals.properties.lunch.items.properties.unit.enum;
  assert.equal(withPlateLunchEnum.includes('plate'), true, 'lunch schema must offer plate when Chole Bhature is on menu');

  // Model returns Chole Bhature as plate and Jeera Rice as plate -> keep Chole Bhature, convert Jeera Rice
  const plan = calculateDayPlan(
    {
      meals: {
        breakfast: [],
        lunch: [
          { dish: 'Chole Bhature', unit: 'plate', quantity: 1, grams: 350, kcalPer100g: 270, proteinPer100g: 7, carbsPer100g: 34, fatPer100g: 11.5 },
          { dish: 'Jeera Rice', unit: 'plate', quantity: 0.5, grams: 125, kcalPer100g: 165, proteinPer100g: 3.2, carbsPer100g: 29, fatPer100g: 4 },
        ],
        snacks: [],
        dinner: [],
      },
      canteenAddOns: [],
    },
    {
      ...basePlanRequest({ lunch: ['Chole Bhature', 'Jeera Rice'] }),
      targets: { kcal: 3500, protein: 110, carbs: 430, fat: 95 },
    },
    { dishCatalog }
  );
  assert.equal(plan.meals.lunch[0].unit, 'plate');
  assert.equal(plan.meals.lunch[0].quantity, 1);
  assert.equal(plan.meals.lunch[0].grams, 350);
  assert.equal(plan.meals.lunch[1].unit, 'katori');
  assert.notEqual(plan.meals.lunch[1].unit, 'plate');
});

test('the bar keeps "1 plate momos", converts "1 plate poha"/"1 plate rajma" to row unit, and rejects model-invented plate', () => {
  // 1 plate momos -> 6 pieces, 150 g
  const momos = applyParsedAmountToItem(
    { item: 'Veg Momos', unit: 'plate', quantity: 1, grams: 150 },
    parseAmountForFood('1 plate momos', 'Veg Momos'),
    { dishCatalog, transcript: '1 plate momos' }
  );
  assert.equal(momos.unit, 'pieces');
  assert.equal(momos.quantity, 6);
  assert.equal(momos.grams, 150);

  // 1 plate poha -> 250 g in katori (0.5 step) -> 1.5 katori, 225 g
  const pohaResp = buildCommandResponse({
    functionCalls: [
      {
        name: 'log_meal',
        args: {
          items: [
            { item: 'Poha', unit: 'plate', quantity: 1, count: 1, grams: 250, low: 210, high: 290, kcalPer100g: 140, proteinPer100g: 3, carbsPer100g: 25, fatPer100g: 3.2, confidence: 'high' },
          ],
        },
      },
    ],
    transcript: '1 plate poha',
    dishCatalog,
  });
  const poha = pohaResp.actions[0].nutrition.items[0];
  assert.equal(poha.unit, 'katori');
  assert.equal(poha.quantity, 1.5);
  assert.equal(poha.grams, 225);
  assertFourValuesMatch(poha, findDishSpec('Poha').per100g, 'Poha');

  // 1 plate rajma -> 1.5 katori, 225 g
  const rajmaResp = buildCommandResponse({
    functionCalls: [
      {
        name: 'log_meal',
        args: {
          items: [
            { item: 'Rajma', unit: 'plate', quantity: 1, count: 1, grams: 250, low: 210, high: 290, kcalPer100g: 135, proteinPer100g: 6.5, carbsPer100g: 18.5, fatPer100g: 3.8, confidence: 'high' },
          ],
        },
      },
    ],
    transcript: '1 plate rajma',
    dishCatalog,
  });
  const rajma = rajmaResp.actions[0].nutrition.items[0];
  assert.equal(rajma.unit, 'katori');
  assert.equal(rajma.quantity, 1.5);
  assert.equal(rajma.grams, 225);
  assertFourValuesMatch(rajma, findDishSpec('Rajma').per100g, 'Rajma');

  // 1 plate chole bhature -> stays 1 plate, 350 g
  const cbResp = buildCommandResponse({
    functionCalls: [
      {
        name: 'log_meal',
        args: {
          items: [
            { item: 'Chole Bhature', unit: 'plate', quantity: 1, count: 1, grams: 350, low: 300, high: 400, kcalPer100g: 270, proteinPer100g: 7, carbsPer100g: 34, fatPer100g: 11.5, confidence: 'high' },
          ],
        },
      },
    ],
    transcript: '1 plate chole bhature',
    dishCatalog,
  });
  const cb = cbResp.actions[0].nutrition.items[0];
  assert.equal(cb.unit, 'plate');
  assert.equal(cb.quantity, 1);
  assert.equal(cb.grams, 350);

  // "had jeera rice and rajma" with model returning plate -> both become katori, 1, 150 g
  const riceRajma = buildCommandResponse({
    functionCalls: [
      {
        name: 'log_meal',
        args: {
          items: [
            { item: 'Jeera Rice', unit: 'plate', quantity: 0.5, count: 1, grams: 125, low: 100, high: 150, kcalPer100g: 165, proteinPer100g: 3.2, carbsPer100g: 29, fatPer100g: 4, confidence: 'high' },
            { item: 'Rajma', unit: 'plate', quantity: 0.5, count: 1, grams: 125, low: 100, high: 150, kcalPer100g: 135, proteinPer100g: 6.5, carbsPer100g: 18.5, fatPer100g: 3.8, confidence: 'high' },
          ],
        },
      },
    ],
    transcript: 'had jeera rice and rajma',
    dishCatalog,
  });
  for (const it of riceRajma.actions[0].nutrition.items) {
    assert.equal(it.unit, 'katori', `${it.item} unit`);
    assert.equal(it.quantity, 1, `${it.item} quantity`);
    assert.equal(it.grams, 150, `${it.item} grams`);
  }

  // Empty transcript with model sending unit: 'plate' across all bar tools
  const emptyLog = buildCommandResponse({
    functionCalls: [
      {
        name: 'log_meal',
        args: {
          items: [
            { item: 'Malabar Veg Curry', unit: 'plate', quantity: 1, count: 1, grams: 250, low: 200, high: 300, kcalPer100g: 140, proteinPer100g: 5, carbsPer100g: 12, fatPer100g: 8, confidence: 'medium' },
          ],
        },
      },
    ],
    transcript: '',
    dishCatalog,
  });
  assert.equal(emptyLog.actions[0].nutrition.items[0].unit, 'katori');

  const addPlan = validateSingleToolCall(
    'add_dish_to_plan',
    { dish: 'Jeera Rice', mealType: 'lunch', quantity: 0.5, unit: 'plate' },
    { transcript: '', dishCatalog }
  );
  assert.equal(addPlan.args.unit, 'katori');

  const draftAdd = validateSingleToolCall(
    'draft_add_item',
    { item: 'Chapati', quantity: 0.5, unit: 'plate', grams: 120 },
    { transcript: '', dishCatalog }
  );
  assert.equal(draftAdd.args.unit, 'pieces');

  const draftStep = validateSingleToolCall(
    'draft_step_item',
    { item: 'Rajma', op: 'set', quantity: 0.5, unit: 'plate' },
    { transcript: '', dishCatalog }
  );
  assert.equal(draftStep.args.unit, 'katori');

  const editItem = validateSingleToolCall(
    'edit_logged_item',
    { item: 'Yellow Dal', quantity: 1, unit: 'plate' },
    { transcript: '', dishCatalog }
  );
  assert.equal(editItem.args.unit, 'katori');

  const addLogged = validateSingleToolCall(
    'add_item_to_logged_meal',
    { item: 'Curd', quantity: 0.5, unit: 'plate' },
    { transcript: '', dishCatalog }
  );
  assert.equal(addLogged.args.unit, 'katori');
});

test('photo readings and productEstimate never return "plate" for non-plate dishes', async () => {
  assert.equal(normalizePhotoUnit('Jeera Rice', 'plate'), 'katori');
  assert.equal(normalizePhotoUnit('Rajma', 'plate'), 'katori');
  assert.equal(normalizePhotoUnit('Chapati', 'plate'), 'pieces');
  assert.equal(normalizePhotoUnit('Malabar Veg Curry', 'plate'), 'katori');
  assert.equal(normalizePhotoUnit('Chole Bhature', 'plate'), 'plate');

  const photoItems = [
    { item: 'Jeera Rice', unit: 'plate', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 165, proteinPer100g: 3.2, carbsPer100g: 29, fatPer100g: 4, confidence: 'high' },
    { item: 'Rajma', unit: 'plate', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 135, proteinPer100g: 6.5, carbsPer100g: 18.5, fatPer100g: 3.8, confidence: 'high' },
    { item: 'Yellow Dal', unit: 'plate', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3, confidence: 'high' },
    { item: 'Curd', unit: 'plate', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 60, proteinPer100g: 3.5, carbsPer100g: 4.7, fatPer100g: 3, confidence: 'high' },
    { item: 'Chapati', unit: 'plate', count: 2, grams: 80, low: 70, high: 90, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4, confidence: 'high' },
    { item: 'Poha', unit: 'plate', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 140, proteinPer100g: 3, carbsPer100g: 25, fatPer100g: 3.2, confidence: 'high' },
    { item: 'Tea', unit: 'plate', count: 1, grams: 150, low: 130, high: 170, kcalPer100g: 55, proteinPer100g: 1.8, carbsPer100g: 7.5, fatPer100g: 2, confidence: 'high' },
    { item: 'Sweet Lassi', unit: 'plate', count: 1, grams: 200, low: 180, high: 220, kcalPer100g: 95, proteinPer100g: 3, carbsPer100g: 13.5, fatPer100g: 3.2, confidence: 'high' },
    { item: 'Chole Bhature', unit: 'plate', count: 1, grams: 350, low: 300, high: 400, kcalPer100g: 270, proteinPer100g: 7, carbsPer100g: 34, fatPer100g: 11.5, confidence: 'high' },
    { item: 'Malabar Veg Curry', unit: 'plate', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 140, proteinPer100g: 5, carbsPer100g: 12, fatPer100g: 8, confidence: 'medium' },
  ];

  const analyzed = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    dishCatalog,
    analyzer: {
      async findFood() {
        return JSON.stringify({
          items: photoItems.map((p) => ({ item: p.item, count: p.count, confidence: p.confidence })),
        });
      },
      async estimatePortions() {
        return JSON.stringify({ items: photoItems });
      },
    },
  });

  const byItem = new Map(analyzed.items.map((it) => [it.item, it]));
  assert.equal(byItem.get('Jeera Rice').unit, 'katori');
  assert.equal(byItem.get('Rajma').unit, 'katori');
  assert.equal(byItem.get('Yellow Dal').unit, 'katori');
  assert.equal(byItem.get('Curd').unit, 'katori');
  assert.equal(byItem.get('Chapati').unit, 'pieces');
  assert.equal(byItem.get('Poha').unit, 'katori');
  assert.equal(byItem.get('Tea').unit, 'cup');
  assert.equal(byItem.get('Sweet Lassi').unit, 'glass');
  assert.equal(byItem.get('Chole Bhature').unit, 'plate');
  assert.equal(byItem.get('Malabar Veg Curry').unit, 'katori');

  const estimated = await estimateProductAndShape({
    aiClient: {
      models: {
        async generateContent() {
          return {
            text: JSON.stringify({
              edible: 'yes',
              name: 'Malabar Veg Curry',
              category: 'curry',
              kcalPer100g: 140,
              proteinPer100g: 5,
              carbsPer100g: 12,
              fatPer100g: 8,
              unit: 'plate',
              gramsPerUnit: 250,
            }),
          };
        },
      },
    },
    query: 'Malabar Veg Curry',
    includeShape: false,
  });
  assert.equal(estimated.unit, 'katori');
});
