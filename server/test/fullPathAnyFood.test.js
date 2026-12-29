/**
 * Full-path integration test against the REAL data/products.sqlite.gz covering
 * every single point of the any-food fix brief (Points 1–10):
 *  - Typed text -> createCommandHandler -> productResolver (real SQLite) ->
 *    client normalizeAnalyzedItem / normalizePhotoItemForDisplay /
 *    formatItemDisplayName / formatCheckLogPortion / formatStoryPortion /
 *    formatDayDishLabel / shouldAskWhichBrand / getBrandChoicesForFood /
 *    buildTrayLayout
 *  - Zero network calls (fake command/estimate Gemini, offClient: null).
 *  - Verifies zero Google Search tool usage in all Gemini configs.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCommandHandler } from '../src/commandRoute.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { estimateProductAndShape } from '../src/productEstimate.js';
import { cleanDisplayName, DEFAULT_PRODUCTS_GZ_PATH, openProductsDb } from '../src/productsDb.js';
import { createProductResolver } from '../src/productsRoute.js';
import {
  applyProductToItem,
  getBrandChoicesForFood,
  getPackSizeChoices,
  shouldAskWhichBrand,
} from '../../client/src/lib/brandFollowUp.js';
import { formatCleanPortion } from '../../client/src/lib/commandRouter.js';
import { formatDishName, formatItemDisplayName } from '../../client/src/lib/dishFormat.js';
import { normalizeAnalyzedItem } from '../../client/src/lib/nutrition.js';
import { formatStoryPortion } from '../../client/src/lib/portions.js';
import {
  findExistingLineToReplaceForPacket,
  formatCheckLogPortion,
} from '../../client/src/photo/checkLogLogic.js';
import { normalizePhotoItemForDisplay } from '../../client/src/photo/labelBoxes.js';
import { buildTrayLayout } from '../../client/src/tray/dishMapper.js';
import { formatDayDishLabel } from '../../client/src/week/weekLogic.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHECK_SCREEN_PATH = path.resolve(__dirname, '../../client/src/photo/CheckLogScreen.jsx');

function makeFakeRes() {
  let statusCode = 200;
  let body = null;
  const res = {
    writableEnded: false,
    writableFinished: false,
    destroyed: false,
    headersSent: false,
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      res.writableEnded = true;
      res.writableFinished = true;
      res.headersSent = true;
      return res;
    },
    getStatus: () => statusCode,
    getBody: () => body,
  };
  return res;
}

function makeReq(jsonBody) {
  return {
    body: jsonBody,
    is: (type) => type === 'application/json',
    get: () => undefined,
  };
}

function makeBindAbort() {
  return () => ({
    abortController: new AbortController(),
    cleanup() {},
  });
}

function runClientDisplayPipeline(serverItem) {
  const analyzed = normalizeAnalyzedItem(serverItem);
  const photo = normalizePhotoItemForDisplay(analyzed);
  return {
    analyzed,
    photo,
    displayName: formatItemDisplayName(photo),
    checkUnit: formatCheckLogPortion(photo),
    homeUnit: formatStoryPortion(photo),
    dayLabel: formatDayDishLabel(photo, 0),
    barUnit: formatCleanPortion(photo),
    askBrand: shouldAskWhichBrand(photo),
  };
}

function makeFakeEstimateAi(seenConfigs) {
  return {
    models: {
      async generateContent(params) {
        seenConfigs.push(params.config || {});
        const text = JSON.stringify(params.contents || '');
        if (/pizza/i.test(text)) {
          return {
            text: JSON.stringify({
              name: "Domino's Pizza",
              brand: "Domino's",
              category: 'pizza',
              kcalPer100g: 266,
              proteinPer100g: 11,
              carbsPer100g: 33,
              fatPer100g: 10,
              unit: 'slice',
              gramsPerUnit: 100,
              packGrams: null,
              shapeRecipe: {
                baseShape: 'wedge',
                sizeCm: { width: 12, height: 2, depth: 14 },
                colors: ['#E8B84A', '#C8432A'],
                surface: 'baked',
                toppings: [],
              },
            }),
          };
        }
        if (/dragon\s*fruit|pitaya/i.test(text)) {
          return {
            text: JSON.stringify({
              name: 'Dragonfruit',
              brand: '',
              category: 'fruit',
              kcalPer100g: 60,
              proteinPer100g: 1.2,
              carbsPer100g: 13,
              fatPer100g: 0.4,
              unit: 'pieces',
              gramsPerUnit: 250,
              packGrams: null,
              // Intentionally bad drink shapeRecipe to verify fruit guard!
              shapeRecipe: {
                baseShape: 'liquid',
                sizeCm: { width: 6, height: 12, depth: 6 },
                colors: ['#D93878'],
                surface: 'smooth',
                toppings: [],
              },
            }),
          };
        }
        if (/momo/i.test(text)) {
          return {
            text: JSON.stringify({
              name: 'Momos',
              brand: '',
              category: 'momo',
              kcalPer100g: 185,
              proteinPer100g: 5.5,
              carbsPer100g: 28,
              fatPer100g: 5.6,
              unit: 'pieces',
              gramsPerUnit: 25,
              packGrams: null,
              shapeRecipe: {
                baseShape: 'lump',
                sizeCm: { width: 4.5, height: 3, depth: 3.5 },
                colors: ['#EFE6D2'],
                surface: 'steamed',
                toppings: [],
              },
            }),
          };
        }
        return {
          text: JSON.stringify({
            name: 'Estimated Food',
            brand: '',
            category: 'dish',
            kcalPer100g: 240,
            proteinPer100g: 8,
            carbsPer100g: 30,
            fatPer100g: 9.8,
            unit: 'pieces',
            gramsPerUnit: 80,
            packGrams: null,
            shapeRecipe: {
              baseShape: 'cube',
              sizeCm: { width: 6, height: 3, depth: 6 },
              colors: ['#C89B5E'],
              surface: 'baked',
              toppings: [],
            },
          }),
        };
      },
    },
  };
}

test('full path with real data/products.sqlite.gz covers all 10 brief points', async () => {
  assert.ok(fs.existsSync(DEFAULT_PRODUCTS_GZ_PATH), 'data/products.sqlite.gz must exist');
  const productsDb = openProductsDb({ gzPath: DEFAULT_PRODUCTS_GZ_PATH });
  const dishCatalog = getDefaultDishCatalog();
  const seenConfigs = [];
  const fakeEstimateAi = makeFakeEstimateAi(seenConfigs);

  const productResolver = createProductResolver({
    productsDb,
    offClient: null,
    aiClient: fakeEstimateAi,
    dishCatalog,
  });

  const SAYINGS = [
    {
      label: 'half pizza from dominos',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: "Domino's Pizza",
              brand: "Domino's",
              form: 'restaurant_dish',
              category: 'pizza',
              count: 4,
              quantity: 4,
              unit: 'slice',
              grams: 400,
              low: 360,
              high: 440,
              kcalPer100g: 266,
              proteinPer100g: 11,
              carbsPer100g: 33,
              fatPer100g: 10,
              confidence: 'medium',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.form, 'restaurant_dish');
        assert.equal(item.category, 'pizza');
        assert.doesNotMatch(ui.displayName, /pringles|crisps|chips/i);
        assert.equal(item.unit, 'slice');
        assert.equal(item.quantity, 4);
        assert.equal(item.grams, 400);
        assert.match(ui.checkUnit, /4[\s\u00A0]slices/i);
        assert.match(ui.homeUnit, /4[\s\u00A0]slices/i);
        assert.match(ui.dayLabel, /4[\s\u00A0]slices/i);
        assert.equal(ui.askBrand, false);
      },
    },
    {
      label: 'Dragonfruit',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: 'Dragonfruit',
              form: 'fruit',
              category: 'fruit',
              count: 1,
              quantity: 1,
              unit: 'pieces',
              grams: 250,
              low: 200,
              high: 300,
              kcalPer100g: 60,
              proteinPer100g: 1.2,
              carbsPer100g: 13,
              fatPer100g: 0.4,
              confidence: 'medium',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.form, 'fruit');
        assert.doesNotMatch(ui.displayName, /drink|juice|bottle|cola/i);
        assert.equal(item.unit, 'pieces');
        assert.ok(item.grams >= 150 && item.grams <= 380, `Dragonfruit grams believable: ${item.grams}`);
        assert.match(ui.checkUnit, /1[\s\u00A0]piece/i);
        assert.match(ui.homeUnit, /1[\s\u00A0]piece/i);
        assert.doesNotMatch(ui.checkUnit, /katori/i);
        // Verify 3D tray renders fruit (cut_fruit/whole_fruit or fruit slice recipe_shape), NEVER a glass/liquid
        const layout = buildTrayLayout([ui.photo]);
        const allTray = [...(layout.wells || []), ...(layout.bigArea || []), ...(layout.besideTray || [])];
        assert.equal(layout.glass, null, 'Dragonfruit must never render as a glass/drink');
        assert.ok(allTray.length >= 1, 'Dragonfruit should appear on tray');
        assert.ok(
          allTray.some(
            (slot) =>
              slot.kind === 'cut_fruit' ||
              slot.kind === 'whole_fruit' ||
              (slot.kind === 'recipe_shape' &&
                ['slice', 'wedge', 'ball', 'disc'].includes(slot.recipe?.baseShape) &&
                !['liquid', 'bottle', 'can', 'leaf_pile'].includes(slot.recipe?.baseShape))
          ),
          `Expected fruit kind/shape on tray, got: ${JSON.stringify(allTray.map((s) => ({ kind: s.kind, baseShape: s.recipe?.baseShape })))}`
        );
      },
    },
    {
      label: '1 plate momos',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: 'Momos',
              form: 'fresh_dish',
              category: 'momo',
              count: 1,
              quantity: 1,
              unit: 'plate',
              grams: 150,
              low: 130,
              high: 170,
              kcalPer100g: 185,
              proteinPer100g: 5.5,
              carbsPer100g: 28,
              fatPer100g: 5.6,
              confidence: 'medium',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.form, 'fresh_dish');
        assert.equal(item.quantity, 6);
        assert.equal(item.grams, 150);
        assert.match(ui.checkUnit, /6[\s\u00A0]pieces/i);
        assert.match(ui.homeUnit, /6[\s\u00A0]pieces/i);
        assert.doesNotMatch(ui.checkUnit, /katori/i);
      },
    },
    {
      label: '3 parle g',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: 'Parle-G',
              brand: 'Parle',
              form: 'packaged',
              category: 'biscuits',
              isPackaged: true,
              count: 3,
              quantity: 3,
              unit: 'pieces',
              grams: 17,
              low: 15,
              high: 18,
              kcalPer100g: 451,
              proteinPer100g: 6.7,
              carbsPer100g: 78.2,
              fatPer100g: 12.5,
              confidence: 'high',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.needsBrandChoice, false);
        assert.equal(ui.askBrand, false);
        assert.match(ui.displayName, /Parle-G/);
        assert.doesNotMatch(ui.displayName, /oats|berries|royale|dark|zero|diet|sugar\s*free/i);
        assert.equal(item.unit, 'pieces');
        assert.doesNotMatch(ui.checkUnit, /katori/i);
      },
    },
    {
      label: 'ate a packet of chips',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: 'Chips',
              form: 'packaged',
              category: 'chips',
              isPackaged: true,
              count: 1,
              quantity: 1,
              unit: 'packet',
              grams: 50,
              low: 45,
              high: 55,
              kcalPer100g: 536,
              proteinPer100g: 6.5,
              carbsPer100g: 52,
              fatPer100g: 33,
              confidence: 'medium',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.needsBrandChoice, true);
        assert.equal(ui.askBrand, true);
        assert.equal(item.unit, 'packet');
        assert.equal(item.grams, 50);
        assert.match(ui.checkUnit, /1[\s\u00A0]packet/i);
        assert.match(ui.homeUnit, /1[\s\u00A0]packet/i);
        assert.match(ui.barUnit, /1[\s\u00A0]packet/i);
        assert.doesNotMatch(ui.checkUnit, /katori/i);
        const { choices } = getBrandChoicesForFood(item.item, [], item.brandCandidates || []);
        const names = choices.map((c) => c.displayName);
        for (const expected of ["Lay's", 'Kurkure', 'Bingo', 'Balaji', 'Uncle Chipps', 'Too Yumm']) {
          assert.ok(
            names.some((n) => n.toLowerCase().includes(expected.toLowerCase())),
            `Expected chips choice "${expected}" in ${JSON.stringify(names)}`
          );
        }
      },
    },
    {
      label: '1 packet Maggi',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: 'Maggi',
              brand: 'Maggi',
              form: 'packaged',
              category: 'noodles',
              isPackaged: true,
              count: 1,
              quantity: 1,
              unit: 'packet',
              grams: 70,
              low: 70,
              high: 70,
              kcalPer100g: 427,
              proteinPer100g: 8,
              carbsPer100g: 63.5,
              fatPer100g: 15.7,
              confidence: 'high',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.unit, 'packet');
        assert.equal(item.grams, 70);
        assert.equal(ui.checkUnit.replace(/\u00A0/g, ' '), '1 packet (70 g)');
        assert.equal(ui.homeUnit.replace(/\u00A0/g, ' '), '1 packet (70 g)');
        assert.equal(ui.barUnit.replace(/\u00A0/g, ' '), '1 packet (70 g)');
        assert.match(ui.dayLabel.replace(/\u00A0/g, ' '), /1 packet \(70 g\)/);
        assert.doesNotMatch(ui.checkUnit, /katori/i);
        assert.doesNotMatch(ui.homeUnit, /katori/i);
      },
    },
    {
      label: 'Thums Up',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: 'Thums Up',
              brand: 'Thums Up',
              form: 'drink',
              category: 'cold_drink',
              isPackaged: true,
              count: 1,
              quantity: 1,
              unit: 'bottle',
              grams: 250,
              low: 250,
              high: 250,
              kcalPer100g: 40,
              proteinPer100g: 0,
              carbsPer100g: 10,
              fatPer100g: 0,
              confidence: 'high',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.form, 'drink');
        assert.ok(item.unit === 'bottle' || item.unit === 'ml' || item.unit === 'can');
        assert.match(ui.checkUnit, /ml/i);
        assert.match(ui.homeUnit, /ml/i);
        assert.match(ui.dayLabel, /ml/i);
        assert.match(ui.barUnit, /ml/i);
        assert.doesNotMatch(ui.checkUnit, /katori|\bg\b/i);
        assert.doesNotMatch(ui.homeUnit, /katori|\bg\b/i);
      },
    },
    {
      label: 'ate 3 biscuits',
      fc: {
        name: 'log_meal',
        args: {
          items: [
            {
              item: 'Biscuits',
              form: 'packaged',
              category: 'biscuits',
              isPackaged: true,
              count: 3,
              quantity: 3,
              unit: 'pieces',
              grams: 21,
              low: 18,
              high: 25,
              kcalPer100g: 460,
              proteinPer100g: 7,
              carbsPer100g: 72,
              fatPer100g: 16,
              confidence: 'medium',
            },
          ],
        },
      },
      check(item, ui) {
        assert.equal(item.needsBrandChoice, true);
        assert.equal(ui.askBrand, true);
        const { choices } = getBrandChoicesForFood(item.item, [], item.brandCandidates || []);
        assert.ok(choices.length >= 4 && choices.length <= 6);
        for (const c of choices) {
          assert.doesNotMatch(c.displayName, /\bbiscuits?$/i, `Choice should be short without trailing Biscuits: ${c.displayName}`);
        }
      },
    },
  ];

  try {
    for (const s of SAYINGS) {
      const fakeCmdAi = {
        models: {
          async generateContent(params) {
            seenConfigs.push(params.config || {});
            return {
              candidates: [{ content: { parts: [{ functionCall: s.fc }] } }],
            };
          },
        },
      };
      const handler = createCommandHandler({
        aiClient: fakeCmdAi,
        geminiConfigured: true,
        dishCatalog,
        productResolver,
        bindAbortController: makeBindAbort(),
      });
      const res = makeFakeRes();
      await handler(makeReq({ text: s.label }), res);
      assert.equal(res.getStatus(), 200, `${s.label} returned HTTP ${res.getStatus()}`);
      const body = res.getBody();
      assert.ok(
        body?.actions?.[0]?.nutrition?.items?.[0],
        `${s.label} returned no logged item: ${JSON.stringify(body)}`
      );
      const item = body.actions[0].nutrition.items[0];
      const ui = runClientDisplayPipeline(item);
      s.check(item, ui);
    }

    // Zero Google Search tool usage
    for (const cfg of seenConfigs) {
      assert.ok(!cfg.tools?.some?.((t) => t.googleSearch), 'Google Search tool must never be enabled');
    }
  } finally {
    productsDb.close?.();
  }
});

test('Point 5: packet photo replaces existing line and keeps its amount', () => {
  const existing = [
    {
      id: 'line-1',
      item: 'Chips',
      count: 2,
      quantity: 2,
      unit: 'packet',
      category: 'chips',
      needsBrandChoice: true,
      brandResolved: false,
    },
    {
      id: 'line-2',
      item: 'Yellow Dal',
      count: 1,
      quantity: 1,
      unit: 'katori',
      grams: 150,
    },
  ];
  const scanned = {
    id: 'packet:123',
    name: 'Cruncho Masala Rings',
    displayName: 'Cruncho Masala Rings',
    brand: 'Cruncho',
    category: 'chips',
    per100g: { kcal: 520, protein: 6.5, carbs: 58, fat: 29 },
    unit: 'packet',
    gramsPerUnit: 50,
    packGrams: 50,
    packSizesG: [50],
    allergens: [],
    allergensKnown: false,
    nutritionSource: 'from-packet',
  };
  const targetIdx = findExistingLineToReplaceForPacket(existing, scanned, null);
  assert.equal(targetIdx, 0);
  const replaced = normalizePhotoItemForDisplay(applyProductToItem(existing[targetIdx], scanned));
  const nextList = existing.map((it, i) => (i === targetIdx ? replaced : it));
  assert.equal(nextList.length, 2, 'Must replace existing line, never append a third line');
  assert.equal(nextList[0].item, 'Cruncho Masala Rings');
  assert.equal(nextList[0].quantity, 2);
  assert.equal(nextList[0].count, 2);
  assert.equal(nextList[0].grams, 100);
});

test('Point 6: brand capitals & misspellings fixed cleanly', () => {
  assert.equal(
    cleanDisplayName('brityana good day cashew cookies'),
    'Britannia Good Day Cashew Cookies'
  );
  assert.equal(
    formatItemDisplayName({ item: 'Britannia Good Day Cashew Cookies', brand: 'Britannia' }),
    'Britannia Good Day Cashew Cookies'
  );
  assert.equal(formatItemDisplayName({ item: 'parle-g', brand: 'Parle' }), 'Parle-G');
  assert.equal(
    formatItemDisplayName({ item: 'cruncho masala rings', isPackaged: true }),
    'Cruncho Masala Rings'
  );
});

test('Point 7: pack sizes show actual size & multipack count, no duplicate Regular, no 1000 g', () => {
  const choices = getPackSizeChoices({
    category: 'noodles',
    unit: 'packet',
    packGrams: 70,
    packSizesG: [70, 280, 1000],
  });
  assert.deepEqual(choices, [
    { grams: 70, label: '70\u00A0g' },
    { grams: 280, label: '4-pack, 280\u00A0g' },
  ]);
});

test('Point 8: Save favourite is a small underlined text link inside list scroll, not footer', () => {
  const src = fs.readFileSync(CHECK_SCREEN_PATH, 'utf8');
  const favIdx = src.indexOf('pc-check-save-fav-link');
  const footerIdx = src.indexOf('pc-check-footer');
  const addIdx = src.indexOf('pc-check-add-trigger');
  assert.ok(favIdx > 0, 'Must render pc-check-save-fav-link');
  assert.ok(footerIdx > 0, 'Must have pc-check-footer');
  assert.ok(addIdx > 0 && favIdx > addIdx, 'Save favourite should appear after + Add an item');
  assert.ok(favIdx < footerIdx, 'Save favourite must be inside list scroll BEFORE pc-check-footer');
});

test('Point 10: estimateProductAndShape retries once when serving weight is >2x off', async () => {
  let calls = 0;
  const fakeAi = {
    models: {
      async generateContent() {
        calls += 1;
        return {
          text: JSON.stringify({
            name: 'Veg Momos',
            brand: '',
            category: 'momo',
            kcalPer100g: 185,
            proteinPer100g: 5.5,
            carbsPer100g: 28,
            fatPer100g: 5.6,
            unit: 'pieces',
            gramsPerUnit: calls === 1 ? 7 : 25,
            packGrams: null,
            shapeRecipe: {
              baseShape: 'lump',
              sizeCm: { width: 4.5, height: 3, depth: 3.5 },
              colors: ['#EFE6D2'],
              surface: 'steamed',
              toppings: [],
            },
          }),
        };
      },
    },
  };
  const prod = await estimateProductAndShape({
    aiClient: fakeAi,
    query: 'veg momos',
    form: 'fresh_dish',
    category: 'momo',
    requestedUnit: 'pieces',
    includeShape: false,
  });
  assert.equal(calls, 2, 'Should retry once when 7 g momo is >2x off typical 25 g');
  assert.equal(prod.gramsPerUnit, 25);
});
