import test from 'node:test';
import assert from 'node:assert/strict';
import { DISH_ROWS, HANDFUL_GRAMS, findDishSpec } from '../../data/dishesTable.js';
import {
  isCondimentDishName,
  matchDish,
  normalizeDishPhoneticKey,
  repairPlanJoinedDishes,
  splitMultiDishLine,
} from '../../data/dishMatch.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import {
  ALLOWED_PLAN_UNITS,
  formatPhotoLikelyRange,
  normalizePhotoUnit,
  validateMenuOutput,
} from '../src/validate.js';
import { createGeminiAnalyzer, PLAN_SCHEMA } from '../src/gemini.js';
import { calculateDayPlan, calculateMealNutrition, dedupeFindItems } from '../src/calculate.js';
import { analyzeTrayPhoto } from '../src/analyze.js';
import {
  classifyPortionType,
  computeDishNutrition,
  formatPortionAmount,
  formatStoryPortion,
  getPortionStepGrams,
  lookupDishPortion,
} from '../../client/src/lib/portions.js';
import {
  formatPhotoLikelyRangeText,
  formatPhotoPortion,
  layoutPhotoLabels,
} from '../../client/src/photo/labelBoxes.js';
import { buildMealSentence, enforcePlanLimits } from '../../client/src/home/homeLogic.js';

test('Item 16: 40 misspellings and spelling variations match the exact dish across matchDish, server catalog, and client portions', () => {
  const catalog = getDefaultDishCatalog();

  const cases = [
    // 1-10: parata/th/t/double letters/sambar/roti/subji/dahi
    ['Aloo parata', 'Aloo Paratha'],
    ['Alu paratha', 'Aloo Paratha'],
    ['Aloo pratha', 'Aloo Paratha'],
    ['Alooparatha', 'Aloo Paratha'],
    ['Sambhar', 'Sambar'],
    ['Sambaar', 'Sambar'],
    ['Chappathi', 'Chapati'],
    ['Chappati', 'Chapati'],
    ['Rotti', 'Chapati'],
    ['Cabbage subji', 'Cabbage Sabzi'],

    // 11-20: dahi/curd, gobhi/gobi, mutter/matar, chhole/chole, poori/puri, daal/dal
    ['Dahee', 'Curd'],
    ['Plain curd', 'Curd'],
    ['Yoghurt', 'Curd'],
    ['Gobhi parata', 'Gobi Paratha'],
    ['Aloo gobhi', 'Aloo Gobi'],
    ['Gobi aloo', 'Aloo Gobi'],
    ['Mutter panner', 'Matar Paneer'],
    ['Aloo muttar', 'Aloo Matar'],
    ['Chhole', 'Chole'],
    ['Chholay', 'Chole'],

    // 21-30: poori, daal, pakoda, ladoo, biriyani, pulav, khichadi, omlette, uthappam, cheela
    ['Poori', 'Puri'],
    ['Pooree', 'Puri'],
    ['Daal tadka', 'Yellow Dal'],
    ['Dhal fry', 'Yellow Dal'],
    ['Dal makhni', 'Dal Makhani'],
    ['Bread pakoda', 'Bread Pakora'],
    ['Pyaz pakoda', 'Onion Pakora'],
    ['Besan ladoo', 'Besan Laddu'],
    ['Besan laddoo', 'Besan Laddu'],
    ['Chiken biriyani', 'Chicken Biryani'],

    // 31-40: more Indian hostel misspellings
    ['Veg pulav', 'Veg Pulao'],
    ['Moong dal khichadi', 'Khichdi'],
    ['Omlette', 'Plain Omelette'],
    ['Uthappam', 'Uttapam'],
    ['Besan cheela', 'Besan Chilla'],
    ['Karahi panner', 'Kadai Paneer'],
    ['Paneer buter masla', 'Paneer Butter Masala'],
    ['Palak paner', 'Palak Paneer'],
    ['Mixed veg', 'Mix Veg'],
    ['Friums', 'Fryums'],
  ];

  assert.equal(cases.length, 40);

  for (const [raw, expectedDish] of cases) {
    const matched = matchDish(raw);
    assert.ok(matched, `Expected matchDish("${raw}") to match "${expectedDish}", got null`);
    assert.equal(matched.dish, expectedDish, `matchDish("${raw}")`);

    const catalogHit = catalog.findExact(raw);
    assert.ok(catalogHit, `Expected catalog.findExact("${raw}") to match "${expectedDish}"`);
    assert.equal(catalogHit.dish, expectedDish, `catalog.findExact("${raw}")`);

    const portionHit = lookupDishPortion(raw);
    assert.ok(portionHit, `Expected lookupDishPortion("${raw}") to match "${expectedDish}"`);
    assert.equal(portionHit.dish, expectedDish, `lookupDishPortion("${raw}")`);
  }

  // Verify "Aloo parata" specifically resolves to countable pieces (70 g), NEVER katori curry
  assert.equal(classifyPortionType({ item: 'Aloo parata', count: 2 }), 'countable');
  assert.equal(getPortionStepGrams({ item: 'Aloo parata', count: 2 }), 70);
});

test('Item 16: forbidden pairs and unrelated words MUST NEVER false-match', () => {
  const byDish = (dishName) => DISH_ROWS.filter((r) => r.dish === dishName);

  // Explicit forbidden pairs tested pairwise (query against target row alone)
  const forbiddenPairs = [
    ['dal', 'Curd'], // dal vs dahi
    ['dahi', 'Yellow Dal'], // dahi vs dal
    ['paneer', 'Plain Paneer'], // Wait: paper vs paneer!
    ['paper', 'Plain Paneer'],
    ['rajma', 'Rasgulla'],
    ['rasmalai', 'Rajma'],
    ['aloo paratha', 'Aloo Gobi'],
    ['aloo gobi', 'Aloo Paratha'],
    ['puri', 'Curd'],
    ['curd', 'Puri'],
    ['idli', 'Tamarind Chutney'], // idli vs imli
    ['imli', 'Idli'],
    ['kheer', 'Green Salad'],
    ['kheera', 'Rice Kheer'],
    ['roti', 'Boondi Raita'],
    ['raita', 'Chapati'],
  ].filter(([q, target]) => !(q === 'paneer' && target === 'Plain Paneer'));

  for (const [query, forbiddenTargetDish] of forbiddenPairs) {
    const subset = byDish(forbiddenTargetDish);
    assert.ok(subset.length === 1, `Missing dish "${forbiddenTargetDish}" in DISH_ROWS`);
    assert.equal(
      matchDish(query, subset),
      null,
      `Forbidden match: "${query}" MUST NEVER match "${forbiddenTargetDish}"`
    );
  }

  // Full table checks: genuinely unknown words must return null
  for (const unknown of ['paper', 'rasmalai', 'imli', 'kheera', 'Mystery Hostel Curry', 'Special Hostel Gravy', '']) {
    assert.equal(matchDish(unknown), null, `Expected null for "${unknown}"`);
  }

  // Distinct phonetic keys for key pairs
  assert.notEqual(normalizeDishPhoneticKey('dal'), normalizeDishPhoneticKey('dahi'));
  assert.notEqual(normalizeDishPhoneticKey('paneer'), normalizeDishPhoneticKey('paper'));
  assert.notEqual(normalizeDishPhoneticKey('rajma'), normalizeDishPhoneticKey('rasmalai'));
  assert.notEqual(normalizeDishPhoneticKey('aloo paratha'), normalizeDishPhoneticKey('aloo gobi'));
  assert.notEqual(normalizeDishPhoneticKey('puri'), normalizeDishPhoneticKey('curd'));
  assert.notEqual(normalizeDishPhoneticKey('idli'), normalizeDishPhoneticKey('imli'));
  assert.notEqual(normalizeDishPhoneticKey('kheer'), normalizeDishPhoneticKey('kheera'));
  assert.notEqual(normalizeDishPhoneticKey('roti'), normalizeDishPhoneticKey('raita'));
});

test('Item 17: splitMultiDishLine splits joined menu lines, carries over shared nouns, preserves exceptions, and repairs saved plans', () => {
  // Smart shared-noun carry-over
  assert.deepEqual(splitMultiDishLine('Plain curd, imli & mint chutney'), [
    'Plain curd',
    'Imli chutney',
    'Mint chutney',
  ]);
  assert.deepEqual(splitMultiDishLine('Butter & mix jam'), ['Butter', 'Mix jam']);
  assert.deepEqual(splitMultiDishLine('Aloo & gobi paratha'), ['Aloo paratha', 'Gobi paratha']);
  assert.deepEqual(splitMultiDishLine('Green, coconut & imli chutney'), [
    'Green chutney',
    'Coconut chutney',
    'Imli chutney',
  ]);

  // All supported separators: , & and / +
  assert.deepEqual(splitMultiDishLine('Chapati / Puri'), ['Chapati', 'Puri']);
  assert.deepEqual(splitMultiDishLine('Samosa + Tea'), ['Samosa', 'Tea']);
  assert.deepEqual(splitMultiDishLine('Idli and vada'), ['Idli', 'Vada']);

  // Known single-dish exceptions MUST NOT be split
  const exceptions = [
    'Rajma chawal',
    'Dal fry',
    'Bread and butter pudding',
    'Chole bhature',
    'Pav bhaji',
    'Sweet and sour veg',
    'Hot and sour soup',
    'Mac and cheese',
    'Cornflakes with milk',
  ];
  for (const single of exceptions) {
    assert.deepEqual(splitMultiDishLine(single), [single], `Must not split "${single}"`);
  }

  // validateMenuOutput applies splitMultiDishLine automatically
  const menu = validateMenuOutput({
    isMenu: true,
    days: [
      {
        day: 'monday',
        meals: {
          breakfast: [
            { dish: 'Butter & mix jam', type: 'veg' },
            { dish: 'Bread and butter pudding', type: 'veg' },
          ],
          lunch: [{ dish: 'Plain curd, imli & mint chutney', type: 'veg' }],
          snacks: [{ dish: 'Samosa + Tea', type: 'veg' }],
          dinner: [{ dish: 'Chapati / Puri', type: 'veg' }],
        },
      },
    ],
  });
  assert.deepEqual(
    menu.days[0].meals.breakfast.map((d) => d.dish),
    ['Butter', 'Mix jam', 'Bread and butter pudding']
  );
  assert.deepEqual(
    menu.days[0].meals.lunch.map((d) => d.dish),
    ['Plain curd', 'Imli chutney', 'Mint chutney']
  );
  assert.deepEqual(
    menu.days[0].meals.snacks.map((d) => d.dish),
    ['Samosa', 'Tea']
  );
  assert.deepEqual(
    menu.days[0].meals.dinner.map((d) => d.dish),
    ['Chapati', 'Puri']
  );

  // Saved plan repair via repairPlanJoinedDishes + enforcePlanLimits
  const stalePlan = {
    meals: {
      breakfast: [
        { dish: 'Butter & mix jam', unit: 'tablespoon', quantity: 1, grams: 15, kcal: 80, protein: 0.2 },
      ],
      lunch: [
        { dish: 'Plain curd, imli & mint chutney', unit: 'katori', quantity: 1, grams: 150, kcal: 120, protein: 4 },
      ],
      snacks: [],
      dinner: [],
    },
  };

  const repairedDirect = repairPlanJoinedDishes(stalePlan);
  assert.notEqual(repairedDirect, stalePlan);
  assert.deepEqual(
    repairedDirect.meals.breakfast.map((i) => i.dish),
    ['Butter', 'Mix jam']
  );
  assert.deepEqual(
    repairedDirect.meals.lunch.map((i) => i.dish),
    ['Plain curd', 'Imli chutney', 'Mint chutney']
  );
  assert.equal(repairedDirect.meals.lunch[0].unit, 'katori');
  assert.equal(repairedDirect.meals.lunch[1].unit, 'tablespoon');
  assert.equal(repairedDirect.meals.lunch[2].unit, 'tablespoon');

  const enforced = enforcePlanLimits(stalePlan, 2400);
  assert.equal(enforced.changed, true);
  assert.deepEqual(
    enforced.plan.meals.breakfast.map((i) => i.dish),
    ['Butter', 'Mix jam']
  );
  assert.equal(enforced.plan.meals.breakfast[0].unit, 'tablespoon');
  assert.equal(enforced.plan.meals.breakfast[1].unit, 'tablespoon');
});

test('Item 18: never show or save "0 katori", smallest step enforced, and condiments always use tablespoons', () => {
  // Condiments ALWAYS tablespoon
  const condiments = [
    'Green Chutney',
    'Mint chutney',
    'Imli chutney',
    'Dahi chutney',
    'Mango Pickle',
    'Tomato Ketchup',
    'Butter',
    'Mix jam',
    'Peanut Butter',
    'Chilli sauce',
    'Garlic dip',
    'Cheese spread',
  ];
  for (const name of condiments) {
    assert.equal(isCondimentDishName(name), true, `Expected condiment: ${name}`);
    assert.equal(classifyPortionType({ item: name, unit: 'katori', grams: 15 }), 'tbsp', `classifyPortionType(${name})`);
    assert.equal(normalizePhotoUnit(name, 'katori'), 'tablespoon', `normalizePhotoUnit(${name})`);
    assert.equal(computeDishNutrition(name, 1).unit, 'tablespoon', `computeDishNutrition(${name})`);
    const story = formatStoryPortion({ dish: name, unit: 'katori', grams: 15 });
    assert.match(story, /tbsp/, `formatStoryPortion(${name}) = ${story}`);
    assert.equal(story.includes('0 katori'), false);
    const photo = formatPhotoPortion({ item: name, unit: 'katori', grams: 15 });
    assert.match(photo, /tbsp/, `formatPhotoPortion(${name}) = ${photo}`);
    assert.equal(photo.includes('0 katori'), false);
  }

  // Non-condiments must NOT be misclassified as condiments
  for (const dish of ['Butter Chicken', 'Paneer Butter Masala', 'Butter Naan', 'Buttermilk', 'Gulab Jamun', 'White Sauce Pasta', 'Red Sauce Pasta']) {
    assert.equal(isCondimentDishName(dish), false, `Must NOT be condiment: ${dish}`);
  }

  // Zero / tiny katori values NEVER format as "0 katori"
  const tinyKatoriItems = [
    { dish: 'Yellow Dal', item: 'Yellow Dal', unit: 'katori', quantity: 0, grams: 0, low: 0, high: 15 },
    { dish: 'Yellow Dal', item: 'Yellow Dal', unit: 'katori', quantity: 0.1, grams: 15, low: 10, high: 20 },
    { dish: 'Curd', item: 'Curd', unit: 'katori', grams: 10, low: 5, high: 15 },
  ];
  for (const item of tinyKatoriItems) {
    assert.equal(formatStoryPortion(item).includes('0 katori'), false);
    assert.equal(formatPhotoPortion(item).includes('0 katori'), false);
    assert.equal(formatPortionAmount(item).includes('0 katori'), false);
    assert.equal(formatPhotoLikelyRange(item).includes('0\u00A0katori'), false);
    assert.equal(formatPhotoLikelyRangeText(item).includes('0\u00A0katori'), false);
  }

  // Saved plan with 0 katori or condiment in katori is repaired on load and in calculateDayPlan
  const badPlan = {
    meals: {
      breakfast: [
        { dish: 'Mint Chutney', unit: 'katori', quantity: 0.1, grams: 15, kcal: 8, protein: 0.3 },
      ],
      lunch: [
        { dish: 'Yellow Dal', unit: 'katori', quantity: 0, grams: 0, kcal: 0, protein: 0 },
      ],
      snacks: [],
      dinner: [],
    },
  };
  const fixed = enforcePlanLimits(badPlan, 2400);
  assert.equal(fixed.changed, true);
  assert.equal(fixed.plan.meals.breakfast[0].unit, 'tablespoon');
  assert.ok(fixed.plan.meals.breakfast[0].quantity >= 0.5);
  assert.equal(fixed.plan.meals.lunch[0].quantity, 0.5);
  assert.equal(fixed.plan.meals.lunch[0].grams, 75);

  const serverPlan = calculateDayPlan(
    {
      meals: {
        breakfast: [
          {
            dish: 'Green Chutney',
            quantity: 0.1,
            unit: 'katori',
            grams: 15,
            kcalPer100g: 55,
            proteinPer100g: 2,
            carbsPer100g: 7.5,
            fatPer100g: 2,
          },
        ],
        lunch: [
          {
            dish: 'Yellow Dal',
            quantity: 0.1,
            unit: 'katori',
            grams: 15,
            kcalPer100g: 110,
            proteinPer100g: 6,
            carbsPer100g: 15,
            fatPer100g: 3,
          },
        ],
        snacks: [],
        dinner: [],
      },
      canteenAddOns: [],
    },
    {
      targets: { kcal: 2200, protein: 80, carbs: 280, fat: 65 },
      mealMinKcal: { breakfast: 0, lunch: 0, snacks: 0, dinner: 0 },
      meals: { breakfast: ['Green Chutney'], lunch: ['Yellow Dal'], snacks: [], dinner: [] },
      canteenItems: [],
    }
  );
  assert.equal(serverPlan.meals.breakfast[0].unit, 'tablespoon');
  assert.ok(serverPlan.meals.breakfast[0].quantity >= 0.5);
  assert.ok(serverPlan.meals.lunch[0].quantity >= 0.5);
});

test('Item 19: Fryums (handful, 15 g), Papad whole discs, and Gemini prompts support handful and recheckNotice', async () => {
  assert.equal(HANDFUL_GRAMS, 15);
  assert.equal(ALLOWED_PLAN_UNITS.has('handful'), true);
  assert.equal(
    PLAN_SCHEMA.properties.meals.properties.lunch.items.properties.unit.enum.includes('handful'),
    true
  );

  const catalog = getDefaultDishCatalog();
  const fryums = catalog.findExact('Fryums');
  assert.ok(fryums, 'Fryums must exist in catalog');
  assert.equal(fryums.unit, 'handful');
  assert.equal(fryums.gramsPerUnit, 15);
  assert.equal(fryums.maxPerMeal, 2);

  assert.equal(classifyPortionType({ item: 'Fryums', grams: 15 }), 'handful');
  assert.equal(getPortionStepGrams({ item: 'Fryums', grams: 15 }), 15);
  assert.equal(formatStoryPortion({ dish: 'Fryums', quantity: 1, unit: 'handful' }), '1 handful');
  assert.equal(formatStoryPortion({ dish: 'Fryums', quantity: 2, unit: 'handful' }), '2 handfuls');
  assert.equal(formatPhotoPortion({ item: 'Fryums', grams: 15 }), '1\u00A0handful');
  assert.equal(formatPhotoPortion({ item: 'Fryums', grams: 30 }), '2\u00A0handfuls');
  assert.equal(formatPortionAmount({ item: 'Fryums', grams: 15 }), '1 handful');
  assert.equal(formatPortionAmount({ item: 'Fryums', grams: 30 }), '2 handfuls');

  // Verify Gemini prompts include Fryums/Papad rules and recheckNotice
  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-3.1-flash-lite',
    aiClient: {
      models: {
        async generateContent(req) {
          captured.push(req);
          return { text: '{"items":[]}' };
        },
      },
    },
  });

  await analyzer.findFood({ imageBase64: 'AA==', mimeType: 'image/jpeg' });
  await analyzer.estimatePortions({
    imageBase64: 'AA==',
    mimeType: 'image/jpeg',
    findItems: [{ item: 'Papad', count: 15, confidence: 'high' }],
    recheckNotice: 'Papad was estimated at 15 pieces (above twice the usual max of 2 per meal).',
  });

  assert.match(captured[0].config.systemInstruction, /Fryums/i);
  assert.match(captured[0].config.systemInstruction, /whole/i);
  assert.match(captured[1].config.systemInstruction, /Fryums/i);
  assert.match(captured[1].contents[0].parts[1].text, /15 pieces/);
});

test('Item 19: photo high-amount (> 2x max_per_meal or > 1,600 kcal) triggers exactly ONE re-ask, and keeps still-high amounts as low confidence without silent clamping', async () => {
  // Case A: 15 papad (> 2 * 2 = 4) -> re-asked once, Gemini corrects to 1 handful Fryums
  {
    const portionCalls = [];
    const fakeAnalyzer = {
      async findFood() {
        return JSON.stringify({
          items: [{ item: 'Papad', count: 15, confidence: 'high', box_2d: [200, 200, 400, 450] }],
        });
      },
      async estimatePortions(params) {
        portionCalls.push(params);
        if (portionCalls.length === 1) {
          return JSON.stringify({
            items: [
              {
                item: 'Papad',
                count: 15,
                grams: 225,
                low: 180,
                high: 270,
                kcalPer100g: 355,
                proteinPer100g: 21,
                carbsPer100g: 58,
                fatPer100g: 4,
                confidence: 'high',
              },
            ],
          });
        }
        return JSON.stringify({
          items: [
            {
              item: 'Fryums',
              count: 1,
              grams: 15,
              low: 10,
              high: 20,
              kcalPer100g: 460,
              proteinPer100g: 4,
              carbsPer100g: 68,
              fatPer100g: 19,
              confidence: 'high',
            },
          ],
        });
      },
    };

    const res = await analyzeTrayPhoto({
      imageBuffer: Buffer.from('img'),
      mimeType: 'image/jpeg',
      analyzer: fakeAnalyzer,
    });
    assert.equal(portionCalls.length, 2);
    assert.match(portionCalls[1].recheckNotice, /Papad/);
    assert.match(portionCalls[1].recheckNotice, /15/);
    assert.equal(res.items[0].item, 'Fryums');
    assert.equal(res.items[0].unit, 'handful');
    assert.equal(res.items[0].grams, 15);
    assert.equal(res.items[0].confidence, 'high');
  }

  // Case B: Still > 2x max_per_meal after single retry (10 chapatis > 2*4=8) -> KEPT without clamping, marked confidence: 'low'
  {
    const portionCalls = [];
    const fakeAnalyzer = {
      async findFood() {
        return JSON.stringify({
          items: [{ item: 'Chapati', count: 10, confidence: 'high' }],
        });
      },
      async estimatePortions(params) {
        portionCalls.push(params);
        return JSON.stringify({
          items: [
            {
              item: 'Chapati',
              count: 10,
              grams: 400,
              low: 360,
              high: 440,
              kcalPer100g: 300,
              proteinPer100g: 10,
              carbsPer100g: 53.3,
              fatPer100g: 4.4,
              confidence: 'high',
            },
          ],
        });
      },
    };

    const res = await analyzeTrayPhoto({
      imageBuffer: Buffer.from('img'),
      mimeType: 'image/jpeg',
      analyzer: fakeAnalyzer,
    });
    assert.equal(portionCalls.length, 2, 'Must re-ask exactly once');
    assert.equal(res.items[0].count, 10, 'Must NEVER silently cut count');
    assert.equal(res.items[0].grams, 400, 'Must NEVER silently cut grams');
    assert.equal(res.items[0].confidence, 'low', 'Must mark still-high item low confidence ("not sure")');
  }

  // Case C: Meal total > 1,600 kcal (no single item > 2x max_per_meal) -> single re-ask, kept as low confidence
  {
    const portionCalls = [];
    const fakeAnalyzer = {
      async findFood() {
        return JSON.stringify({
          items: [
            { item: 'Butter Naan', count: 3, confidence: 'high' },
            { item: 'Paneer Butter Masala', count: 1, confidence: 'high' },
            { item: 'Dal Makhani', count: 1, confidence: 'high' },
            { item: 'Gulab Jamun', count: 3, confidence: 'high' },
          ],
        });
      },
      async estimatePortions(params) {
        portionCalls.push(params);
        return JSON.stringify({
          items: [
            { item: 'Butter Naan', count: 3, grams: 210, low: 190, high: 230, kcalPer100g: 345, proteinPer100g: 8.5, carbsPer100g: 52, fatPer100g: 11.5, confidence: 'high' },
            { item: 'Paneer Butter Masala', count: 1, grams: 250, low: 220, high: 280, kcalPer100g: 215, proteinPer100g: 7.5, carbsPer100g: 8.2, fatPer100g: 17, confidence: 'high' },
            { item: 'Dal Makhani', count: 1, grams: 250, low: 220, high: 280, kcalPer100g: 150, proteinPer100g: 5.5, carbsPer100g: 14, fatPer100g: 8, confidence: 'high' },
            { item: 'Gulab Jamun', count: 3, grams: 120, low: 110, high: 130, kcalPer100g: 320, proteinPer100g: 4, carbsPer100g: 52, fatPer100g: 11, confidence: 'high' },
          ],
        });
      },
    };

    const res = await analyzeTrayPhoto({
      imageBuffer: Buffer.from('img'),
      mimeType: 'image/jpeg',
      analyzer: fakeAnalyzer,
    });
    assert.equal(portionCalls.length, 2);
    assert.match(portionCalls[1].recheckNotice, /1,600 kcal/);
    assert.ok(res.totals.kcal > 1600, 'Must keep exact meal kcal without clamping');
    assert.ok(
      res.items.some((item) => item.confidence === 'low'),
      'At least one high item must be marked confidence: low'
    );
  }
});

test('Item 20: two bowls of the same dal produce ONE line with 2 katori (~300 g) and TWO labels (one on each bowl)', async () => {
  const bowl1 = [120, 80, 320, 280];
  const bowl2 = [120, 360, 320, 560];

  // dedupeFindItems keeps both boxes & bowls: 2
  const deduped = dedupeFindItems([
    { item: 'Yellow Dal', count: 1, confidence: 'high', box_2d: bowl1 },
    { item: 'yellow dal', count: 1, confidence: 'high', box_2d: bowl2 },
  ]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].bowls, 2);
  assert.deepEqual(deduped[0].box_2d, bowl1);
  assert.deepEqual(deduped[0].boxes_2d, [bowl1, bowl2]);
  assert.equal(deduped[0].labelPositions.length, 2);

  // Full analyzeTrayPhoto where PORTION returns a single bowl (150 g) -> scales to 300 g (2 katori) with 2 boxes
  const fakeAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          { item: 'Yellow Dal', count: 1, confidence: 'high', box_2d: bowl1 },
          { item: 'Dal Tadka', count: 1, confidence: 'high', box_2d: bowl2 },
          { item: 'Chapati', count: 2, confidence: 'high', box_2d: [420, 480, 780, 900] },
        ],
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: 'Yellow Dal',
            count: 1,
            grams: 150,
            low: 130,
            high: 170,
            kcalPer100g: 110,
            proteinPer100g: 6,
            carbsPer100g: 15,
            fatPer100g: 3,
            confidence: 'high',
          },
          {
            item: 'Chapati',
            count: 2,
            grams: 80,
            low: 70,
            high: 90,
            kcalPer100g: 300,
            proteinPer100g: 10,
            carbsPer100g: 53.3,
            fatPer100g: 4.4,
            confidence: 'high',
          },
        ],
      });
    },
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    analyzer: fakeAnalyzer,
  });

  // One row for Yellow Dal with 300 g (2 katori)
  assert.equal(result.items.length, 2);
  const dal = result.items.find((i) => i.item === 'Yellow Dal');
  assert.equal(dal.grams, 300);
  assert.equal(formatPhotoPortion(dal), '2\u00A0katori');
  assert.deepEqual(dal.boxes_2d, [bowl1, bowl2]);
  assert.equal(dal.labelPositions.length, 2);

  // layoutPhotoLabels places TWO separate labels for Yellow Dal (one on each bowl) + 1 for Chapati = 3 total labels
  const placed = layoutPhotoLabels(result.items, {
    containerWidth: 390,
    containerHeight: 292,
  });
  const dalLabels = placed.filter((p) => p.item.item === 'Yellow Dal');
  assert.equal(dalLabels.length, 2);
  assert.notEqual(dalLabels[0].x, dalLabels[1].x);
  assert.equal(placed.length, 3);

  // Also test Case A where PORTION returns two separate 150 g entries -> sums to 300 g without double-scaling
  const merged = calculateMealNutrition(
    [
      { item: 'Yellow Dal', count: 1, grams: 150, low: 130, high: 170, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3, confidence: 'high' },
      { item: 'yellow dal', count: 1, grams: 150, low: 130, high: 170, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3, confidence: 'high' },
    ],
    [
      { item: 'Yellow Dal', count: 1, confidence: 'high', box_2d: bowl1 },
      { item: 'yellow dal', count: 1, confidence: 'high', box_2d: bowl2 },
    ]
  );
  assert.equal(merged.items.length, 1);
  assert.equal(merged.items[0].grams, 300);
  assert.deepEqual(merged.items[0].boxes_2d, [bowl1, bowl2]);
});

test('Item 21: truthful meal macro sentence when target is already met/exceeded for the day', () => {
  const breakfastLoggedAfterDinner = buildMealSentence({
    mealType: 'breakfast',
    isLogged: true,
    mealItems: [
      { dish: 'Aloo Paratha', kcal: 370, protein: 8, carbs: 40, fat: 12 },
      { dish: 'Curd', kcal: 90, protein: 5, carbs: 4, fat: 3 },
      { dish: 'Tea', kcal: 83, protein: 2, carbs: 1, fat: 0 },
    ],
    dayTotals: { kcal: 2400, protein: 107 },
    targets: { kcal: 2400, protein: 82 },
    hasMenu: true,
  });

  assert.equal(
    breakfastLoggedAfterDinner,
    '15\u00A0g protein, 45\u00A0g carbs, 15\u00A0g fat Today: 107 of 82\u00A0g protein'
  );
  assert.doesNotMatch(breakfastLoggedAfterDinner, /finishes today['’]s target|protein done for today/i);
});
