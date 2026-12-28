import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMealNutrition,
  combineConfidence,
  resolvePer100g,
} from '../src/calculate.js';
import {
  deriveLabelPosFromBox2d,
  formatPhotoLikelyRange,
  isKatoriDishName,
  normalizePhotoUnit,
  parseModelJson,
  validateBox2d,
  validateFindOutput,
  validatePortionOutput,
} from '../src/validate.js';

test('parseModelJson rejects empty or malformed JSON with UNREADABLE_REPLY', () => {
  for (const bad of ['', '   ', null, undefined, '{bad json', '[]']) {
    if (bad === '[]') {
      assert.throws(() => validateFindOutput(parseModelJson(bad)), {
        code: 'UNREADABLE_REPLY',
      });
    } else {
      assert.throws(() => parseModelJson(bad), {
        code: 'UNREADABLE_REPLY',
      });
    }
  }
});

test('validateFindOutput allows empty items array and trims/caps valid items', () => {
  assert.deepEqual(validateFindOutput({ items: [] }), []);

  const longName = `  ${'A'.repeat(100)}  `;
  const result = validateFindOutput({
    items: [
      { item: longName, count: 2, confidence: 'HIGH' },
      { item: 'Yellow Dal', count: 1, confidence: 'medium' },
      { item: '', count: 1, confidence: 'high' }, // dropped: empty name
      { item: 'Bad Count', count: 1.5, confidence: 'high' }, // dropped: non-integer
      { item: 'Zero Count', count: 0, confidence: 'high' }, // dropped: < 1
      { item: 'Bad Conf', count: 1, confidence: 'certain' }, // dropped: invalid confidence
    ],
  });

  assert.equal(result.length, 2);
  assert.equal(result[0].item.length, 80);
  assert.equal(result[0].confidence, 'high');
  assert.deepEqual(result[1], {
    item: 'Yellow Dal',
    count: 1,
    confidence: 'medium',
  });
});

test('validateFindOutput throws UNREADABLE_REPLY when all items in non-empty reply are invalid', () => {
  assert.throws(
    () =>
      validateFindOutput({
        items: [{ item: '   ', count: 1, confidence: 'high' }],
      }),
    { code: 'UNREADABLE_REPLY' }
  );
});

test('validatePortionOutput enforces bounds, finite whole numbers, max 30 items, and 80-char names', () => {
  const validItem = {
    item: 'Chapati',
    count: 3,
    grams: 90,
    low: 75,
    high: 105,
    kcalPer100g: 300,
    proteinPer100g: 10,
    carbsPer100g: 53.3,
    fatPer100g: 4.4,
    confidence: 'high',
  };

  const invalidVariants = [
    { ...validItem, grams: 0 }, // < 1
    { ...validItem, grams: 2001 }, // > 2000
    { ...validItem, grams: 90.5 }, // non-integer
    { ...validItem, low: 95, grams: 90 }, // low > grams
    { ...validItem, grams: 90, high: 85 }, // grams > high
    { ...validItem, low: -1 }, // negative low
    { ...validItem, kcalPer100g: 901 }, // > 900 kcal/100g
    { ...validItem, kcalPer100g: 250.5 }, // non-integer kcalPer100g
    { ...validItem, proteinPer100g: 101 }, // > 100 g protein/100g
    { ...validItem, carbsPer100g: Number.NaN }, // non-finite
    { ...validItem, fatPer100g: Number.POSITIVE_INFINITY }, // non-finite
    { ...validItem, count: 0 }, // count < 1
    { ...validItem, count: 2.5 }, // non-integer count
  ];

  // Dropping bad items keeps valid item
  const mixed = validatePortionOutput({
    items: [...invalidVariants, { ...validItem, item: `  ${'B'.repeat(95)}  ` }],
  });
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].item.length, 80);

  // All bad items from non-empty reply -> UNREADABLE_REPLY
  assert.throws(() => validatePortionOutput({ items: invalidVariants }), {
    code: 'UNREADABLE_REPLY',
  });

  // Cap at 30 items
  const thirtyFive = Array.from({ length: 35 }, (_, i) => ({
    ...validItem,
    item: `Item ${i + 1}`,
  }));
  const capped = validatePortionOutput({ items: thirtyFive });
  assert.equal(capped.length, 30);
});

test('calculateMealNutrition computes totals, rounds macros, uses lower confidence, and exposes resolvePer100g', () => {
  assert.equal(combineConfidence('low', 'high'), 'low');
  assert.equal(combineConfidence('high', 'medium'), 'medium');
  assert.equal(combineConfidence(undefined, 'high'), 'high');

  const resolvedKnown = resolvePer100g({
    item: 'Chapati',
    kcalPer100g: 315,
    proteinPer100g: 9,
    carbsPer100g: 50,
    fatPer100g: 5,
  });
  assert.deepEqual(resolvedKnown, {
    per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
    nutritionSource: 'typical-value',
  });

  const resolvedUnknown = resolvePer100g({
    item: 'Mystery Hostel Curry',
    kcalPer100g: 210,
    proteinPer100g: 6.5,
    carbsPer100g: 18.22,
    fatPer100g: 12.14,
  });
  assert.deepEqual(resolvedUnknown, {
    per100g: { kcal: 210, protein: 6.5, carbs: 18.2, fat: 12.1 },
    nutritionSource: 'gemini-estimate',
  });

  const meal = calculateMealNutrition(
    [
      {
        item: 'Chapati',
        count: 3,
        grams: 90,
        low: 75,
        high: 105,
        kcalPer100g: 300,
        proteinPer100g: 10,
        carbsPer100g: 53.3,
        fatPer100g: 4.4,
        confidence: 'high',
      },
      {
        item: 'Mystery Hostel Curd',
        count: 1,
        grams: 100,
        low: 80,
        high: 120,
        kcalPer100g: 60,
        proteinPer100g: 3.5,
        carbsPer100g: 4.7,
        fatPer100g: 3.0,
        confidence: 'medium',
      },
    ],
    [{ item: 'chapati', count: 3, confidence: 'low' }]
  );

  assert.equal(meal.items.length, 2);
  // Existing item takes lower of FIND ('low') and PORTION ('high')
  // Chapati is countable: 3 * 40 g = 120 g -> 360 kcal, 12 g protein, 64 g carbs, 5.3 g fat
  assert.equal(meal.items[0].confidence, 'low');
  assert.equal(meal.items[0].kcal, 360);
  assert.equal(meal.items[0].protein, 12);
  assert.equal(meal.items[0].carbs, 64);
  assert.equal(meal.items[0].fat, 5.3);
  assert.equal(meal.items[0].nutritionSource, 'typical-value');

  // Added unknown item during PORTION keeps PORTION confidence ('medium') and uses Gemini estimate
  assert.equal(meal.items[1].confidence, 'medium');
  assert.equal(meal.items[1].nutritionSource, 'gemini-estimate');
  assert.deepEqual(meal.totals, {
    kcal: 420,
    protein: 15.5,
    carbs: 68.7,
    fat: 8.3,
  });
});

test('isKatoriDishName, normalizePhotoUnit, and formatPhotoLikelyRange enforce katori for spoonable dishes', () => {
  for (const dish of [
    'Paneer Curry',
    'Paneer Butter Masala',
    'Yellow Dal',
    'Mix Veg',
    'Curd',
    'Raita',
    'Sambar',
    'Kadhi Pakora',
    'Rasam',
    'Rajma',
    'Chole',
    'Veg Biryani',
    'Khichdi',
    'Steamed Rice',
    'पनीर करी',
    'कढ़ी पकोड़ा',
  ]) {
    assert.equal(isKatoriDishName(dish), true, `Expected katori for ${dish}`);
    assert.equal(normalizePhotoUnit(dish, 'pieces'), 'katori');
  }

  for (const dish of [
    'Chapati',
    'Paneer Pakora',
    'Paneer Paratha',
    'Paneer Tikka',
    'Boiled Egg',
    'Dal Kachori',
    'Curry Puff',
    'पनीर पराठा',
  ]) {
    assert.equal(isKatoriDishName(dish), false, `Expected non-katori for ${dish}`);
    assert.equal(normalizePhotoUnit(dish, 'pieces'), 'pieces');
  }

  const found = validateFindOutput({
    items: [
      { item: 'Paneer Curry', count: 5, confidence: 'high' },
      { item: 'Yellow Dal', count: 2, confidence: 'medium' },
      { item: 'Chapati', count: 3, confidence: 'high' },
    ],
  });
  assert.equal(found[0].count, 1);
  assert.equal(found[1].count, 1);
  assert.equal(found[2].count, 3);

  const portioned = validatePortionOutput({
    items: [
      {
        item: 'Paneer Curry',
        count: 4,
        grams: 165,
        low: 112,
        high: 188,
        kcalPer100g: 215,
        proteinPer100g: 7.5,
        carbsPer100g: 8.2,
        fatPer100g: 17,
        confidence: 'high',
      },
    ],
  });
  assert.equal(portioned[0].count, 1);
  assert.equal(portioned[0].grams, 165);
  assert.equal(
    formatPhotoLikelyRange({
      item: 'Paneer Curry',
      unit: 'pieces',
      low: 112,
      high: 188,
    }),
    'Likely ¾ to 1¼\u00A0katori'
  );
  assert.equal(
    formatPhotoLikelyRange({
      item: 'Paneer Curry',
      low: 150,
      high: 150,
    }),
    'About 1\u00A0katori'
  );
});

test('validateBox2d accepts tight boxes, rejects invalid/whole-frame boxes, and derives [5,95] labelPos', () => {
  assert.deepEqual(validateBox2d([100, 200, 400, 600]), [100, 200, 400, 600]);
  assert.deepEqual(deriveLabelPosFromBox2d([100, 200, 400, 600]), { x: 40, y: 25 });
  assert.deepEqual(deriveLabelPosFromBox2d([0, 0, 20, 20]), { x: 5, y: 5 });
  assert.deepEqual(deriveLabelPosFromBox2d([980, 980, 1000, 1000]), { x: 95, y: 95 });

  const badBoxes = [
    null,
    undefined,
    'box',
    [0, 0, 100],
    [0, 0, 100, 200, 300],
    [0, 0, 1000, 1000],
    [10, 10, 990, 990],
    [50, 50, 950, 950], // area 0.81 >= 0.8
    [400, 100, 400, 300], // ymin === ymax
    [400, 100, 200, 300], // ymin > ymax
    [100, 400, 300, 400], // xmin === xmax
    [100, 500, 300, 400], // xmin > xmax
    [-5, 100, 300, 400],
    [100, 100, 300, 1005],
    [Number.NaN, 100, 300, 400],
    [100, Number.POSITIVE_INFINITY, 300, 400],
    ['100', 200, 300, 400],
  ];

  for (const box of badBoxes) {
    assert.equal(validateBox2d(box), null, `Expected null for ${JSON.stringify(box)}`);
  }

  // Legitimate large dish under 80% area stays accepted
  assert.deepEqual(validateBox2d([100, 100, 800, 800]), [100, 100, 800, 800]);
});

test('validateFindOutput gates menuMatch strictly on looksLikeMenuDish === "true"', () => {
  const result = validateFindOutput({
    items: [
      {
        appearance: 'thin pale yellow lentil curry',
        seenAs: 'Dal',
        menuMatch: 'Yellow dal',
        looksLikeMenuDish: 'true',
        count: 1,
        confidence: 'high',
      },
      {
        appearance: 'bright magenta-red diced dry vegetable',
        seenAs: 'Beetroot sabzi',
        menuMatch: 'Lobia dry subzi',
        looksLikeMenuDish: 'false',
        item: 'Lobia dry subzi', // contradictory legacy field must be ignored
        count: 1,
        confidence: 'high',
      },
      {
        appearance: 'brownish dry vegetable stir fry',
        seenAs: 'Dry vegetable sabzi',
        menuMatch: 'Lobia dry subzi',
        looksLikeMenuDish: 'unsure',
        count: 1,
        confidence: 'medium',
      },
      {
        appearance: 'round whole wheat flatbreads',
        seenAs: 'Chapati',
        menuMatch: 'none',
        looksLikeMenuDish: 'true',
        count: 3,
        confidence: 'high',
      },
      {
        appearance: 'white steamed grains',
        seenAs: 'Steamed rice',
        menuMatch: null,
        looksLikeMenuDish: 'true',
        count: 1,
        confidence: 'high',
      },
      {
        appearance: 'fresh cucumber and onion slices',
        seenAs: 'Salad',
        menuMatch: '',
        looksLikeMenuDish: 'true',
        count: 1,
        confidence: 'high',
      },
    ],
  });

  assert.equal(result.length, 6);
  assert.equal(result[0].item, 'Yellow dal');
  assert.equal(result[0].seenAs, 'Dal');
  assert.equal(result[0].menuMatch, 'Yellow dal');
  assert.equal(result[0].looksLikeMenuDish, 'true');

  assert.equal(result[1].item, 'Beetroot sabzi');
  assert.equal(result[1].seenAs, 'Beetroot sabzi');
  assert.equal(result[1].menuMatch, 'Lobia dry subzi');
  assert.equal(result[1].looksLikeMenuDish, 'false');

  assert.equal(result[2].item, 'Dry vegetable sabzi');
  assert.equal(result[2].looksLikeMenuDish, 'unsure');

  assert.equal(result[3].item, 'Chapati');
  assert.equal(result[3].menuMatch, null);

  assert.equal(result[4].item, 'Steamed rice');
  assert.equal(result[4].menuMatch, null);

  assert.equal(result[5].item, 'Salad');
  assert.equal(result[5].menuMatch, null);
});
