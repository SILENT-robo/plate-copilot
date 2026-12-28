import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { CAREFUL_PHOTO_SCHEMA, CAREFUL_SYSTEM_INSTRUCTION } from '../src/gemini.js';
import { DEFAULT_PRODUCTS_GZ_PATH, openProductsDb } from '../src/productsDb.js';
import { createProductResolver } from '../src/productsRoute.js';
import { isFlatbreadForEdgesSeen, validatePortionOutput } from '../src/validate.js';

const TINY_JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

test('Item 2: CAREFUL schema and prompt include edgesSeen ONLY for flat breads', () => {
  const props = CAREFUL_PHOTO_SCHEMA?.properties?.items?.items?.properties || {};
  assert.ok(props.edgesSeen, 'CAREFUL_PHOTO_SCHEMA must include edgesSeen');
  assert.equal(props.edgesSeen.nullable, true);
  assert.match(CAREFUL_SYSTEM_INSTRUCTION, /edgesSeen/);
  assert.match(CAREFUL_SYSTEM_INSTRUCTION, /roti.*chapati.*phulka.*puri.*naan.*kulcha/i);

  for (const name of ['Roti', 'Chapati', 'Phulka', 'Puri', 'Plain Naan', 'Butter Naan', 'Kulcha']) {
    assert.equal(isFlatbreadForEdgesSeen(name), true, `Expected flatbread: ${name}`);
  }
  for (const name of ['Idli', 'Medu Vada', 'Aloo Paratha', 'Plain Paratha', 'Plain Dosa', 'Onion Pakora', 'Samosa', 'Bhatura', 'Pani Puri']) {
    assert.equal(isFlatbreadForEdgesSeen(name), false, `Must NOT be edgesSeen flatbread: ${name}`);
  }
});

test('Item 2: stacked/folded flatbreads use max(pieceBoxes, edgesSeen) capped at 6 with medium confidence when differing', () => {
  const baseMacros = {
    kcalPer100g: 300,
    proteinPer100g: 9,
    carbsPer100g: 53,
    fatPer100g: 4,
    low: 30,
    high: 50,
    confidence: 'high',
    box_2d: [100, 100, 400, 400],
  };

  const validated = validatePortionOutput({
    items: [
      // 2 stacked rotis: 1 outline box, edgesSeen: 2 -> count 2, medium confidence
      { ...baseMacros, item: 'Chapati', count: 1, grams: 40, pieces: [[110, 110, 390, 390]], edgesSeen: 2 },
      // 3 stacked puris: 1 outline box, edgesSeen: 3 -> count 3, medium confidence
      { ...baseMacros, item: 'Puri', count: 1, grams: 25, low: 20, high: 35, pieces: [[110, 110, 390, 390]], edgesSeen: 3 },
      // 1 folded roti: 1 outline box, edgesSeen: 1 -> count 1, high confidence
      { ...baseMacros, item: 'Roti', count: 1, grams: 40, pieces: [[110, 110, 390, 390]], edgesSeen: 1 },
      // 2 separate naan boxes + edgesSeen: 2 -> count 2, high confidence
      { ...baseMacros, item: 'Plain Naan', count: 2, grams: 140, low: 120, high: 160, pieces: [[110, 110, 240, 240], [260, 260, 390, 390]], edgesSeen: 2 },
      // Cap at 6 even if model reports edgesSeen: 8
      { ...baseMacros, item: 'Phulka', count: 2, grams: 80, low: 60, high: 100, pieces: [[110, 110, 300, 300]], edgesSeen: 8 },
      // Non-flatbreads ignore edgesSeen completely!
      { ...baseMacros, item: 'Idli', count: 1, grams: 40, pieces: [[110, 110, 250, 250]], edgesSeen: 5 },
      { ...baseMacros, item: 'Medu Vada', count: 1, grams: 40, pieces: [[110, 110, 250, 250]], edgesSeen: 5 },
      { ...baseMacros, item: 'Aloo Paratha', count: 1, grams: 70, low: 60, high: 80, pieces: [[110, 110, 300, 300]], edgesSeen: 5 },
      { ...baseMacros, item: 'Plain Dosa', count: 1, grams: 100, low: 80, high: 120, pieces: [[110, 110, 350, 350]], edgesSeen: 5 },
      { ...baseMacros, item: 'Onion Pakora', count: 2, grams: 40, low: 30, high: 50, pieces: [[110, 110, 180, 180], [200, 200, 270, 270]], edgesSeen: 5 },
      { ...baseMacros, item: 'Samosa', count: 1, grams: 65, low: 55, high: 75, pieces: [[110, 110, 260, 260]], edgesSeen: 5 },
    ],
  });

  const byItem = Object.fromEntries(validated.map((it) => [it.item, it]));

  assert.equal(byItem['Chapati'].count, 2);
  assert.equal(byItem['Chapati'].confidence, 'medium');
  assert.equal(byItem['Chapati'].grams, 80);
  assert.equal(byItem['Chapati'].edgesSeen, 2);

  assert.equal(byItem['Puri'].count, 3);
  assert.equal(byItem['Puri'].confidence, 'medium');
  assert.equal(byItem['Puri'].grams, 75);

  assert.equal(byItem['Roti'].count, 1);
  assert.equal(byItem['Roti'].confidence, 'high');

  assert.equal(byItem['Plain Naan'].count, 2);
  assert.equal(byItem['Plain Naan'].confidence, 'high');

  assert.equal(byItem['Phulka'].count, 6);
  assert.equal(byItem['Phulka'].confidence, 'medium');
  assert.equal(byItem['Phulka'].edgesSeen, 6);

  assert.equal(byItem['Idli'].count, 1);
  assert.equal(byItem['Idli'].edgesSeen, undefined);
  assert.equal(byItem['Medu Vada'].count, 1);
  assert.equal(byItem['Aloo Paratha'].count, 1);
  assert.equal(byItem['Plain Dosa'].count, 1);
  assert.equal(byItem['Onion Pakora'].count, 2);
  assert.equal(byItem['Samosa'].count, 1);
});

test('Item 2: analyzeTrayPhoto keeps careful edgesSeen count when quick saw fewer, and keeps careful when quick saw +1', async () => {
  // Quick saw 1 roti, careful saw 1 box + edgesSeen: 2 -> keeps 2
  const resLowQuick = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG_BUFFER,
    mimeType: 'image/jpeg',
    analyzer: {
      findFood: async () => JSON.stringify({ items: [{ item: 'Chapati', count: 1, confidence: 'high', box_2d: [100, 100, 400, 400] }] }),
      estimatePortions: async () => JSON.stringify({
        items: [{ item: 'Chapati', count: 1, grams: 40, low: 30, high: 50, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53, fatPer100g: 4, confidence: 'high', box_2d: [100, 100, 400, 400] }],
      }),
      readPhotoCareful: async () => {
        await new Promise((r) => setTimeout(r, 25));
        return JSON.stringify({
          scan: { trayCompartments: 'stacked rotis', besideTheTray: 'none' },
          items: [{
            appearance: 'two stacked rotis',
            item: 'Chapati',
            count: 2,
            grams: 80,
            low: 60,
            high: 100,
            kcalPer100g: 300,
            proteinPer100g: 10,
            carbsPer100g: 53,
            fatPer100g: 4,
            confidence: 'high',
            box_2d: [100, 100, 400, 400],
            pieces: [[110, 110, 390, 390]],
            edgesSeen: 2,
          }],
        });
      },
    },
  });
  assert.equal(resLowQuick.items[0].count, 2);
  assert.equal(resLowQuick.items[0].confidence, 'medium');

  // Quick saw 3, careful saw 2 -> quick > careful by 1, keep careful's 2
  const resHighQuick = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG_BUFFER,
    mimeType: 'image/jpeg',
    analyzer: {
      findFood: async () => JSON.stringify({ items: [{ item: 'Chapati', count: 3, confidence: 'high', box_2d: [100, 100, 400, 400] }] }),
      estimatePortions: async () => JSON.stringify({
        items: [{ item: 'Chapati', count: 3, grams: 120, low: 100, high: 140, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53, fatPer100g: 4, confidence: 'high', box_2d: [100, 100, 400, 400] }],
      }),
      readPhotoCareful: async () => {
        await new Promise((r) => setTimeout(r, 25));
        return JSON.stringify({
          scan: { trayCompartments: 'stacked rotis', besideTheTray: 'none' },
          items: [{
            appearance: 'two stacked rotis',
            item: 'Chapati',
            count: 2,
            grams: 80,
            low: 60,
            high: 100,
            kcalPer100g: 300,
            proteinPer100g: 10,
            carbsPer100g: 53,
            fatPer100g: 4,
            confidence: 'high',
            box_2d: [100, 100, 400, 400],
            pieces: [[110, 110, 390, 390]],
            edgesSeen: 2,
          }],
        });
      },
    },
  });
  assert.equal(resHighQuick.items[0].count, 2);
});

test('Item 4B: real products.sqlite.gz chips list shows Balaji at most once', async () => {
  assert.ok(fs.existsSync(DEFAULT_PRODUCTS_GZ_PATH));
  const productsDb = openProductsDb({ gzPath: DEFAULT_PRODUCTS_GZ_PATH });
  try {
    const resolver = createProductResolver({ productsDb, offClient: null, aiClient: null });
    const res = await resolver.resolveProduct({ query: 'chips', allowGemini: false });
    const labels = (res.candidates || []).map((c) => String(c.choiceLabel || c.displayName || c.name || '').toLowerCase());
    const balajiCount = labels.filter((l) => l.includes('balaji')).length;
    assert.equal(balajiCount, 1, `Expected Balaji once in chips candidates, got: ${JSON.stringify(labels)}`);
  } finally {
    productsDb.close?.();
  }
});
