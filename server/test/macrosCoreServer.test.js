import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import multer from 'multer';
import { calculateDayPlan } from '../src/calculate.js';
import { getPlausibilityIssue, isPlausiblePer100g, readPacketPhoto } from '../src/productEstimate.js';
import { inferUnitAndGrams, rowToProductResult } from '../src/productsDb.js';
import { createProductResolver, createProductsRouter } from '../src/productsRoute.js';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { createDishCatalog } from '../src/dishes.js';

function validJpegBuffer() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03]);
}

test('calculateDayPlan balances all 4 targets and keeps fat <= 115% when menu allows', () => {
  const requestPayload = {
    targets: { kcal: 2100, protein: 80, carbs: 290, fat: 55 },
    mealMinKcal: { breakfast: 250, lunch: 350, snacks: 100, dinner: 350 },
    meals: {
      breakfast: ['Idli', 'Milk'],
      lunch: ['Steamed Rice', 'Yellow Dal', 'Chapati'],
      snacks: ['Roasted Peanuts', 'Banana'],
      dinner: ['Paneer Butter Masala', 'Chapati', 'Yellow Dal'],
    },
    canteenItems: [],
  };

  const validatedPlan = {
    meals: {
      breakfast: [
        { dish: 'Idli', quantity: 2, unit: 'pieces', grams: 80, kcalPer100g: 145, proteinPer100g: 4.5, carbsPer100g: 29, fatPer100g: 1.2 },
        { dish: 'Milk', quantity: 1, unit: 'cup', grams: 150, kcalPer100g: 62, proteinPer100g: 3.2, carbsPer100g: 4.8, fatPer100g: 3.2 },
      ],
      lunch: [
        { dish: 'Steamed Rice', quantity: 1, unit: 'katori', grams: 150, kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28.2, fatPer100g: 0.3 },
        { dish: 'Yellow Dal', quantity: 1, unit: 'katori', grams: 150, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3 },
        { dish: 'Chapati', quantity: 2, unit: 'pieces', grams: 80, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4 },
      ],
      snacks: [
        { dish: 'Roasted Peanuts', quantity: 2, unit: 'tablespoon', grams: 30, kcalPer100g: 575, proteinPer100g: 25, carbsPer100g: 18, fatPer100g: 45 },
        { dish: 'Banana', quantity: 1, unit: 'pieces', grams: 110, kcalPer100g: 90, proteinPer100g: 1.1, carbsPer100g: 22.8, fatPer100g: 0.3 },
      ],
      dinner: [
        { dish: 'Paneer Butter Masala', quantity: 1.5, unit: 'katori', grams: 225, kcalPer100g: 215, proteinPer100g: 7.5, carbsPer100g: 8.2, fatPer100g: 17 },
        { dish: 'Chapati', quantity: 2, unit: 'pieces', grams: 80, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4 },
        { dish: 'Yellow Dal', quantity: 1, unit: 'katori', grams: 150, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3 },
      ],
    },
    canteenAddOns: [],
  };

  const result = calculateDayPlan(validatedPlan, requestPayload);
  const maxFat = requestPayload.targets.fat * 1.15;
  assert.ok(result.totals.fat <= maxFat, `Expected fat <= ${maxFat}, got ${result.totals.fat}`);
  assert.ok(result.mealTotals.breakfast.kcal >= 250);
  assert.ok(result.mealTotals.lunch.kcal >= 350);
  assert.ok(result.mealTotals.snacks.kcal >= 100);
  assert.ok(result.mealTotals.dinner.kcal >= 350);
});

test('readPacketPhoto preserves null missing macros, sets missingMacros, and allows partial plausibility', async () => {
  const fakeAi = {
    models: {
      async generateContent() {
        return {
          text: JSON.stringify({
            name: 'Roasted Masala Chips',
            brand: 'SnackCo',
            category: 'chips',
            packGrams: 50,
            servingGrams: null,
            nutritionBasis: 'per_100g',
            kcal: 520,
            protein: 6.5,
            carbs: null,
            fat: null,
            allergens: [],
            allergensListed: false,
          }),
        };
      },
    },
  };

  const pkt = await readPacketPhoto({
    aiClient: fakeAi,
    model: 'gemini-3.1-flash-lite',
    imageBuffer: validJpegBuffer(),
    mimeType: 'image/jpeg',
  });

  assert.ok(pkt);
  assert.ok(pkt.nutritionTable);
  assert.equal(pkt.nutritionTable.per100g.kcal, 520);
  assert.equal(pkt.nutritionTable.per100g.protein, 6.5);
  assert.equal(pkt.nutritionTable.per100g.carbs, null);
  assert.equal(pkt.nutritionTable.per100g.fat, null);
  assert.deepEqual(pkt.missingMacros, ['carbs', 'fat']);
  assert.deepEqual(pkt.nutritionTable.missingMacros, ['carbs', 'fat']);
  assert.equal(pkt.needsConfirm, false);

  // Partial plausibility allows missing macros when present macros do not exceed kcal*1.25
  assert.equal(getPlausibilityIssue({ kcal: 520, protein: 6.5, carbs: null, fat: null }, { allowPartial: true }), null);
  // Strict mode (default) still rejects missing macros
  assert.equal(isPlausiblePer100g({ kcal: 520, protein: 6.5, carbs: null, fat: null }), false);
  // Present macros exceeding kcal * 1.25 are flagged even when partial
  assert.ok(getPlausibilityIssue({ kcal: 100, protein: 50, carbs: null, fat: null }, { allowPartial: true }));

  // Full /api/products/packet-photo and analyzeTrayPhoto handoff preserve null macros
  const upload = multer({ storage: multer.memoryStorage() }).single('photo');
  const app = express();
  const resolver = createProductResolver({
    productsDb: { available: false, searchProducts: () => [], findByBarcode: () => null },
    offClient: null,
    aiClient: fakeAi,
    config: { textLogModel: 'gemini-3.1-flash-lite' },
    dishCatalog: createDishCatalog(),
  });
  app.use('/api/products', createProductsRouter({ productResolver: resolver, uploadPhotoMiddleware: upload }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = server.address().port;
    const form = new FormData();
    form.append('photo', new Blob([validJpegBuffer()], { type: 'image/jpeg' }), 'pkt.jpg');
    const res = await fetch(`http://127.0.0.1:${port}/api/products/packet-photo`, { method: 'POST', body: form });
    const body = await res.json();
    assert.equal(body.product.nutritionSource, 'from-packet');
    assert.equal(body.product.per100g.carbs, null);
    assert.equal(body.product.per100g.fat, null);
    assert.deepEqual(body.product.missingMacros, ['carbs', 'fat']);
    assert.deepEqual(body.missingMacros, ['carbs', 'fat']);
    assert.equal(body.product.unit, 'packet');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const analyzed = await analyzeTrayPhoto({
    imageBuffer: validJpegBuffer(),
    mimeType: 'image/jpeg',
    analyzer: {
      async findFood() {
        return JSON.stringify({ items: [], showsPacketOrLabel: true });
      },
      async estimatePortions() {
        return JSON.stringify({ items: [] });
      },
    },
    readPacketPhoto: async (args) => resolver.readPacketPhotoCombined(args),
  });
  assert.equal(analyzed.fromPacketHandoff, true);
  assert.equal(analyzed.items[0].carbs, null);
  assert.equal(analyzed.items[0].fat, null);
  assert.deepEqual(analyzed.items[0].missingMacros, ['carbs', 'fat']);
  assert.equal(analyzed.totals.carbs, null);
  assert.equal(analyzed.totals.fat, null);
});

test('inferUnitAndGrams NEVER returns "bar" for chips, Kurkure, crisps, or namkeen', () => {
  const snackCases = [
    { name: 'Kurkure Masala Munch', brand: 'Kurkure', category: 'snacks', pack_g: 50 },
    { name: 'Kurkure Green Chutney', brand: 'Pepsico', category: 'chips', pack_g: 40 },
    { name: "Lay's Classic Salted Chips", brand: "Lay's", category: 'chips', pack_g: 50 },
    { name: 'Bingo Mad Angles Masala Munch', brand: 'Bingo', category: 'snacks', pack_g: 45 },
    { name: 'Salted Potato Crisps', brand: 'CrispCo', category: 'crisps', pack_g: 35 },
    { name: "Haldiram's Aloo Bhujia Namkeen", brand: "Haldiram's", category: 'namkeen', pack_g: 50 },
    { name: 'Bikaneri Bhujia Munch Mix', brand: 'Bikaji', category: 'namkeen', pack_g: 40 },
    { name: 'Dairy Milk Munch Pack Chips', brand: 'SnackCo', category: 'chips', pack_g: 30 },
  ];

  for (const row of snackCases) {
    const inferred = inferUnitAndGrams(row);
    assert.equal(inferred.unit, 'packet', `Expected packet for "${row.name}", got "${inferred.unit}"`);
  }

  // Genuine chocolate/protein bars remain "bar"
  assert.equal(inferUnitAndGrams({ name: 'Nestle Munch', brand: 'Nestle', category: 'chocolate', pack_g: 30 }).unit, 'bar');
  assert.equal(inferUnitAndGrams({ name: 'Yoga Bar Protein Bar', brand: 'Yoga Bar', category: 'protein bar', pack_g: 60 }).unit, 'bar');
  assert.equal(inferUnitAndGrams({ name: 'Dairy Milk Silk', brand: 'Cadbury', category: 'chocolate', pack_g: 60 }).unit, 'bar');

  // rowToProductResult keeps null macros when SQLite row has null carbs/fat
  const nullRow = rowToProductResult({
    id: 99,
    name: 'Test Chips',
    brand: 'TestCo',
    india: 1,
    pack_g: 50,
    piece_g: null,
    kcal: 500,
    protein: 6,
    carbs: null,
    fat: null,
    allergens: '',
    category: 'chips',
  });
  assert.equal(nullRow.unit, 'packet');
  assert.equal(nullRow.per100g.carbs, null);
  assert.equal(nullRow.per100g.fat, null);
});
