import assert from 'node:assert/strict';
import test from 'node:test';
import { PORTION_SCHEMA } from '../src/gemini.js';
import { resolvePhotoItemNames } from '../src/photoNameMatch.js';
import { calculateMealNutrition } from '../src/calculate.js';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { verifyAnswerNumbersAgainstToolResults } from '../src/commandValidate.js';

test('PORTION_SCHEMA exposes alternatives array capped at 3 items', () => {
  const itemProps = PORTION_SCHEMA.properties.items.items.properties;
  assert.ok(itemProps.alternatives, 'PORTION_SCHEMA must include alternatives');
  assert.equal(String(itemProps.alternatives.maxItems), '3');
});

test('resolvePhotoItemNames flags menuDisagrees and includes plausible menu dish without corrupting photo name', () => {
  const resolved = resolvePhotoItemNames({
    findItems: [
      { item: 'Beetroot sabzi', appearance: 'bright magenta-red diced sabzi', count: 1, confidence: 'medium' },
    ],
    portionItems: [
      {
        item: 'Beetroot sabzi',
        menuMatch: 'Lobia dry subzi',
        alternatives: ['Rajma', 'Beetroot poriyal'],
        count: 1,
        grams: 150,
        low: 120,
        high: 180,
        kcalPer100g: 95,
        proteinPer100g: 2.2,
        carbsPer100g: 14,
        fatPer100g: 3.5,
        confidence: 'medium',
      },
    ],
    hints: ['Lobia dry subzi', 'Yellow Dal'],
  });

  const item = resolved.portionItems[0];
  assert.equal(item.item, 'Beetroot sabzi', 'Must preserve photo name over contradicting menu name');
  assert.equal(item.menuDisagrees, true);
  assert.equal(item.menuCandidate, 'Lobia dry subzi');
  assert.ok(Array.isArray(item.alternatives) && item.alternatives.length <= 3);
  assert.ok(item.alternatives.includes('Lobia dry subzi'));
});

test('resolvePhotoItemNames flags twoCallsDisagree when FIND and PORTION return different dish names', () => {
  const resolved = resolvePhotoItemNames({
    findItems: [{ item: 'Rajma', count: 1, confidence: 'medium', box_2d: [100, 100, 400, 400] }],
    portionItems: [
      {
        item: 'Lobia',
        alternatives: ['Chole'],
        count: 1,
        grams: 150,
        low: 120,
        high: 180,
        kcalPer100g: 135,
        proteinPer100g: 6.5,
        carbsPer100g: 18.5,
        fatPer100g: 3.8,
        confidence: 'medium',
        box_2d: [100, 100, 400, 400],
      },
    ],
    hints: ['Beetroot sabzi'],
  });

  const item = resolved.portionItems[0];
  assert.equal(item.twoCallsDisagree, true);
  assert.equal(item.otherCallName, 'Rajma');
  assert.ok(item.alternatives.includes('Rajma'));
  assert.ok(item.alternatives.length <= 3);
});

test('calculateMealNutrition preserves alternatives, twoCallsDisagree, menuDisagrees, menuCandidate, otherCallName', () => {
  const calc = calculateMealNutrition(
    [
      {
        item: 'Rajma',
        count: 1,
        grams: 150,
        low: 120,
        high: 180,
        kcalPer100g: 135,
        proteinPer100g: 6.5,
        carbsPer100g: 18.5,
        fatPer100g: 3.8,
        confidence: 'low',
        alternatives: ['Lobia', 'Beetroot sabzi'],
        twoCallsDisagree: true,
        otherCallName: 'Lobia',
        menuDisagrees: true,
        menuCandidate: 'Beetroot sabzi',
      },
    ],
    [{ item: 'Rajma', count: 1, confidence: 'low' }]
  );

  const it = calc.items[0];
  assert.deepEqual(it.alternatives, ['Lobia', 'Beetroot sabzi']);
  assert.equal(it.twoCallsDisagree, true);
  assert.equal(it.otherCallName, 'Lobia');
  assert.equal(it.menuDisagrees, true);
  assert.equal(it.menuCandidate, 'Beetroot sabzi');
});

test('analyzeTrayPhoto propagates alternatives and twoCallsDisagree when FAST and CAREFUL disagree', async () => {
  const res = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('fake-jpeg'),
    mimeType: 'image/jpeg',
    hints: ['Beetroot sabzi'],
    analyzer: {
      findFood: async () =>
        JSON.stringify({
          scan: { trayCompartments: 'rajma', besideTheTray: 'none' },
          items: [{ appearance: 'reddish bean curry', item: 'Rajma', count: 1, confidence: 'medium', box_2d: [100, 100, 400, 400] }],
        }),
      estimatePortions: async () =>
        JSON.stringify({
          items: [
            {
              item: 'Rajma',
              alternatives: ['Lobia'],
              count: 1,
              grams: 150,
              low: 120,
              high: 180,
              kcalPer100g: 135,
              proteinPer100g: 6.5,
              carbsPer100g: 18.5,
              fatPer100g: 3.8,
              confidence: 'medium',
              box_2d: [100, 100, 400, 400],
            },
          ],
        }),
      readPhotoCareful: async () => {
        await new Promise((r) => setTimeout(r, 25));
        return JSON.stringify({
          scan: { trayCompartments: 'lobia', besideTheTray: 'none' },
          items: [
            {
              appearance: 'reddish-brown bean curry',
              item: 'Lobia',
              alternatives: ['Rajma', 'Beetroot sabzi'],
              count: 1,
              grams: 150,
              low: 120,
              high: 180,
              kcalPer100g: 125,
              proteinPer100g: 7,
              carbsPer100g: 18,
              fatPer100g: 2.5,
              confidence: 'medium',
              box_2d: [100, 100, 400, 400],
            },
          ],
        });
      },
    },
  });

  assert.equal(res.checked, true);
  assert.equal(res.items[0].twoCallsDisagree, true);
  assert.equal(res.items[0].otherCallName, 'Rajma');
  assert.ok(res.items[0].alternatives.includes('Rajma'));
});

test('Point 11 server check: verifyAnswerNumbersAgainstToolResults accepts target minus rounded eaten', () => {
  const check = verifyAnswerNumbersAgainstToolResults('You have 18 g of protein left today.', [
    {
      name: 'get_targets_left',
      result: {
        hasTargets: true,
        targetKcal: 2500,
        eatenKcal: 1800,
        targetProtein: 82,
        eatenProtein: 63.5,
        leftKcal: 700,
        leftProtein: 18,
      },
    },
  ]);
  assert.equal(check.ok, true);
});
