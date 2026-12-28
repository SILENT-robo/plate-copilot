import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMealNutrition,
  combineConfidence,
  resolvePer100g,
} from '../src/calculate.js';
import {
  parseModelJson,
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
