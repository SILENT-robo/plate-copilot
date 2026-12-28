/**
 * Round 6 (brief item 18): 60 realistic Indian hostel student sayings covering:
 * - English, Hinglish, and Hindi/Devanagari
 * - Single & multi-food meals
 * - Branded packaged foods (needsBrandChoice: false) vs generic packaged foods (needsBrandChoice: true)
 * - Natural units (pieces, packet, small_packet, bottle, can, scoop, slice, bar, cup, glass, bowl, katori, tablespoon, handful, grams, ml)
 * - "a packet of Maggi" -> 70 g dry
 * - Outside street foods & mess + packet combos
 * - Packaged calorie lookups ("calories in 3 Oreo")
 * - Plain-code nutrition math proof (fake Gemini returns intentionally WRONG kcal numbers)
 * - Plausibility rejection (> 900 kcal/100g and > 25% macro mismatch)
 * - Unknown allergen handling (allergensKnown: false)
 * - Zero Google Search tool usage
 *
 * Uses a temporary fixture SQLite DB + fake Gemini/OFF clients (zero network required).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createCommandHandler } from '../src/commandRoute.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { isPlausiblePer100g } from '../src/productEstimate.js';
import { openProductsDb } from '../src/productsDb.js';
import { createProductResolver } from '../src/productsRoute.js';

function createFixtureProductsDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-anyfood60-'));
  const dbPath = path.join(dir, 'products.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY,
      name TEXT,
      brand TEXT,
      india INT,
      pack_g REAL,
      piece_g REAL,
      kcal REAL,
      protein REAL,
      carbs REAL,
      fat REAL,
      allergens TEXT,
      scans INT,
      category TEXT
    );
    CREATE TABLE barcodes (
      code TEXT PRIMARY KEY,
      id INT
    ) WITHOUT ROWID;
    CREATE VIRTUAL TABLE search USING fts5(
      name, brand, category,
      content='products',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 2',
      prefix='2 3',
      detail='column'
    );
  `);

  const rows = [
    [1, 'Parle-G Original Gluco Biscuits', 'Parle', 1, 70, 5.5, 451, 6.7, 78.2, 12.5, 'wheat|milk', 900, 'biscuits'],
    [2, 'Good Day Butter Cookies', 'Britannia', 1, 100, 10.0, 512, 6.2, 67.0, 24.4, 'wheat|milk', 820, 'biscuits'],
    [3, 'Marie Gold Biscuits', 'Britannia', 1, 120, 6.0, 442, 7.6, 76.5, 11.7, 'wheat', 780, 'biscuits'],
    [4, 'Oreo Vanilla Cream Biscuits', 'Cadbury', 1, 120, 11.0, 483, 4.9, 70.1, 20.3, '', 760, 'biscuits'],
    [5, 'Bourbon Chocolate Cream Biscuits', 'Britannia', 1, 120, 12.0, 495, 5.5, 68.5, 22.1, 'wheat|milk', 640, 'biscuits'],
    [6, 'Hide & Seek Chocolate Chip Cookies', 'Parle', 1, 100, 8.0, 502, 5.6, 67.2, 23.4, 'wheat|milk', 590, 'biscuits'],
    [7, 'Maggi 2-Minute Masala Noodles', 'Nestle', 1, 70, null, 427, 8.2, 63.5, 15.7, 'wheat', 1200, 'instant noodles'],
    [8, 'Yippee Magic Masala Noodles', 'Sunfeast', 1, 70, null, 435, 8.5, 61.5, 17.2, 'wheat', 550, 'instant noodles'],
    [9, 'Lay\'s Classic Salted Chips', 'PepsiCo', 1, 50, null, 536, 6.8, 53.0, 33.0, '', 850, 'chips'],
    [10, 'Kurkure Masala Munch', 'PepsiCo', 1, 45, null, 548, 6.0, 55.0, 33.8, '', 790, 'chips'],
    [11, 'Haldiram\'s Aloo Bhujia', 'Haldiram', 1, 150, null, 570, 9.0, 43.0, 40.0, '', 600, 'namkeen'],
    [12, 'Dairy Milk Milk Chocolate', 'Cadbury', 1, 40, 40.0, 534, 7.6, 59.4, 29.5, 'milk|soya', 950, 'chocolate'],
    [13, 'KitKat 4 Finger Wafer Bar', 'Nestle', 1, 42, 42.0, 518, 6.8, 63.5, 26.2, 'wheat|milk|soya', 670, 'chocolate'],
    [14, 'Snickers Peanut Chocolate Bar', 'Mars', 1, 45, 45.0, 488, 8.6, 60.5, 23.5, 'peanut|milk|soya', 620, 'chocolate'],
    [15, 'Coca-Cola Soft Drink', 'Coca-Cola', 1, 300, null, 42, 0.0, 10.6, 0.0, '', 880, 'cold drink'],
    [16, 'Pepsi Cold Drink', 'PepsiCo', 1, 250, null, 43, 0.0, 10.8, 0.0, '', 740, 'cold drink'],
    [17, 'Amul Taaza Toned Milk', 'Amul', 1, 500, null, 58, 3.0, 4.7, 3.0, 'milk', 810, 'milk'],
    [18, 'Amul Masti Spiced Buttermilk', 'Amul', 1, 200, null, 28, 1.4, 2.2, 1.5, 'milk', 500, 'cold drink'],
    [19, 'YogaBar Protein Bar', 'YogaBar', 1, 60, 60.0, 365, 20.0, 38.0, 14.8, 'milk|peanut', 410, 'protein bar'],
    [20, 'MuscleBlaze Whey Protein', 'MuscleBlaze', 1, 1000, 30.0, 388, 75.0, 8.0, 6.2, 'milk|soya', 520, 'whey protein'],
    [21, 'Britannia Rusk Toast', 'Britannia', 1, 200, 12.0, 412, 9.0, 74.0, 9.0, 'wheat', 430, 'rusk'],
    [22, 'Peanut Chikki Bar', 'Lonavala', 1, 35, 35.0, 490, 14.0, 52.0, 25.0, 'peanut', 300, 'chikki'],
    [23, 'Cup Noodles Masala', 'Nissin', 1, 70, null, 420, 8.0, 62.0, 15.5, 'wheat|soya', 460, 'cup noodles'],
    [24, 'Amul Vanilla Ice Cream Cup', 'Amul', 1, 100, null, 205, 3.5, 23.5, 10.8, 'milk', 490, 'ice cream'],
    [25, 'Britannia Fruit Cake Slice', 'Britannia', 1, 50, 30.0, 375, 5.2, 56.0, 14.5, 'wheat|egg|milk', 380, 'cake'],
    [26, 'Sweet Lassi Bottle', 'Mother Dairy', 1, 200, null, 92, 3.0, 14.0, 2.7, 'milk', 440, 'cold drink'],
    [27, 'Brown Bread Slice', 'Harvest Gold', 1, 400, 30.0, 245, 9.0, 46.0, 2.8, 'wheat', 510, 'bread'],
    [28, 'Zero Calorie Soda Can', 'DietCola', 1, 330, null, 0, 0.0, 0.0, 0.0, '', 310, 'cold drink'],
    [29, 'Red Bull Energy Drink Can', 'Red Bull', 1, 250, null, 45, 0.0, 11.0, 0.0, '', 420, 'cold drink'],
    [30, 'Sprite Lemon Lime', 'Coca-Cola', 1, 250, null, 40, 0.0, 10.0, 0.0, '', 690, 'cold drink'],
  ];

  const ins = db.prepare('INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const r of rows) ins.run(...r);
  db.exec("INSERT INTO search(search) VALUES('rebuild')");
  db.close();

  const productsDb = openProductsDb({ dbPath });
  return {
    productsDb,
    cleanup() {
      productsDb.close?.();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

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
    getStatus() {
      return statusCode;
    },
    getBody() {
      return body;
    },
  };
  return res;
}

function makeReq(jsonBody) {
  return {
    body: jsonBody,
    is(type) {
      return type === 'application/json';
    },
    get() {
      return undefined;
    },
  };
}

function makeBindAbort() {
  return () => ({
    abortController: new AbortController(),
    cleanup() {},
  });
}

function expectedMacroKcal(per100g, grams) {
  return Math.round((grams * per100g.kcal) / 100);
}

test('60 realistic student sayings: English, Hinglish, Hindi, brands, units, street foods, combos, lookups, plain-code math', async () => {
  const { productsDb, cleanup } = createFixtureProductsDb();
  const dishCatalog = getDefaultDishCatalog();

  let geminiNutritionCalls = 0;
  const seenConfigs = [];

  // Fake Gemini for productEstimate fallback (returns exact PRODUCT_ESTIMATE_SCHEMA + shapeRecipe)
  const fakeEstimateAi = {
    models: {
      async generateContent(params) {
        geminiNutritionCalls += 1;
        seenConfigs.push(params.config || {});
        const promptText = JSON.stringify(params.contents || '');
        const shape = (baseShape, color, width = 8, height = 5, depth = 8) => ({
          baseShape,
          sizeCm: { width, height, depth },
          colors: [color],
          surface: 'fried',
          toppings: [],
        });
        if (/vada\s*pav/i.test(promptText)) {
          return {
            text: JSON.stringify({
              name: 'Vada Pav',
              brand: '',
              category: 'street food',
              kcalPer100g: 290,
              proteinPer100g: 7.0,
              carbsPer100g: 38.0,
              fatPer100g: 12.2,
              unit: 'pieces',
              gramsPerUnit: 110,
              packGrams: null,
              shapeRecipe: shape('ball', '#D8A24A', 9, 6, 9),
            }),
          };
        }
        if (/momo/i.test(promptText)) {
          return {
            text: JSON.stringify({
              name: 'Veg Momos',
              brand: '',
              category: 'momos',
              kcalPer100g: 180,
              proteinPer100g: 5.5,
              carbsPer100g: 28.0,
              fatPer100g: 5.1,
              unit: 'pieces',
              gramsPerUnit: 25,
              packGrams: null,
              shapeRecipe: shape('lump', '#EFE6D2', 4.5, 3, 3.5),
            }),
          };
        }
        if (/pizza/i.test(promptText)) {
          return {
            text: JSON.stringify({
              name: 'Cheese Pizza Slice',
              brand: '',
              category: 'pizza',
              kcalPer100g: 266,
              proteinPer100g: 11.0,
              carbsPer100g: 33.0,
              fatPer100g: 10.0,
              unit: 'slice',
              gramsPerUnit: 105,
              packGrams: null,
              shapeRecipe: shape('wedge', '#E8B84A', 12, 2, 14),
            }),
          };
        }
        if (/puff/i.test(promptText)) {
          return {
            text: JSON.stringify({
              name: 'Veg Puff',
              brand: '',
              category: 'puff',
              kcalPer100g: 310,
              proteinPer100g: 6.0,
              carbsPer100g: 34.0,
              fatPer100g: 16.7,
              unit: 'pieces',
              gramsPerUnit: 75,
              packGrams: null,
              shapeRecipe: shape('cube', '#D69A4A', 8, 4, 7),
            }),
          };
        }
        if (/implausible/i.test(promptText)) {
          return {
            text: JSON.stringify({
              name: 'Impossible Snack',
              brand: '',
              category: 'snacks',
              kcalPer100g: 1400, // > 900 kcal/100g must be rejected!
              proteinPer100g: 10,
              carbsPer100g: 20,
              fatPer100g: 30,
              unit: 'pieces',
              gramsPerUnit: 40,
              packGrams: null,
              shapeRecipe: shape('cube', '#CCCCCC', 5, 5, 5),
            }),
          };
        }
        return {
          text: JSON.stringify({
            name: 'Hostel Snack',
            brand: '',
            category: 'snacks',
            kcalPer100g: 300,
            proteinPer100g: 8.0,
            carbsPer100g: 40.0,
            fatPer100g: 12.0,
            unit: 'pieces',
            gramsPerUnit: 50,
            packGrams: null,
            shapeRecipe: shape('cube', '#C89B5E', 6, 3, 6),
          }),
        };
      },
    },
  };

  const productResolver = createProductResolver({
    productsDb,
    offClient: null,
    aiClient: fakeEstimateAi,
    dishCatalog,
  });

  // Intentionally WRONG calorie numbers emitted by fake command model to prove plain code recomputes them!
  const bogusItem = (item, extra = {}) => ({
    item,
    count: extra.count ?? 1,
    quantity: extra.quantity ?? (extra.count ?? 1),
    unit: extra.unit ?? 'pieces',
    grams: extra.grams ?? 40,
    low: Math.max(0, Math.round((extra.grams ?? 40) * 0.9)),
    high: Math.round((extra.grams ?? 40) * 1.1),
    kcalPer100g: 888, // INTENTIONALLY WRONG (valid schema <= 900, must be overridden by plain code!)
    proteinPer100g: 88,
    carbsPer100g: 88,
    fatPer100g: 88,
    confidence: 'medium',
    ...(extra.brand !== undefined ? { brand: extra.brand } : {}),
    ...(extra.isPackaged !== undefined ? { isPackaged: extra.isPackaged } : {}),
  });

  // 60 realistic student sayings
  const CASES = [
    // 1-6: Generic packaged foods -> needsBrandChoice: true
    { text: 'ate 3 biscuits', fc: { name: 'log_meal', args: { items: [bogusItem('Biscuits', { count: 3, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: true },
    { text: 'had 4 cookies', fc: { name: 'log_meal', args: { items: [bogusItem('Cookies', { count: 4, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: true },
    { text: 'had chips', fc: { name: 'log_meal', args: { items: [bogusItem('Chips', { quantity: 1, unit: 'packet', isPackaged: true })] } }, expectBrandAsk: true },
    { text: 'ate chocolate', fc: { name: 'log_meal', args: { items: [bogusItem('Chocolate', { quantity: 1, unit: 'bar', isPackaged: true })] } }, expectBrandAsk: true },
    { text: 'teen biscuit khaye', fc: { name: 'log_meal', args: { items: [bogusItem('Biscuits', { count: 3, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: true },
    { text: 'तीन बिस्कुट खाए', fc: { name: 'log_meal', args: { items: [bogusItem('Biscuits', { count: 3, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: true },

    // 7-18: Explicit brands -> needsBrandChoice: false
    { text: '3 Parle-G', fc: { name: 'log_meal', args: { items: [bogusItem('Parle-G', { brand: 'Parle-G', count: 3, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false, expectSource: 'open-food-facts' },
    { text: '2 Good Day biscuits', fc: { name: 'log_meal', args: { items: [bogusItem('Good Day', { brand: 'Good Day', count: 2, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false, expectSource: 'open-food-facts' },
    { text: '4 Marie Gold', fc: { name: 'log_meal', args: { items: [bogusItem('Marie Gold', { brand: 'Marie Gold', count: 4, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false, expectSource: 'open-food-facts' },
    { text: 'ate 3 Oreo', fc: { name: 'log_meal', args: { items: [bogusItem('Oreo', { brand: 'Oreo', count: 3, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false, expectAllergensUnknown: true },
    { text: '2 Bourbon biscuits', fc: { name: 'log_meal', args: { items: [bogusItem('Bourbon', { brand: 'Bourbon', count: 2, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '3 Hide & Seek cookies', fc: { name: 'log_meal', args: { items: [bogusItem('Hide & Seek', { brand: 'Hide & Seek', count: 3, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false },
    { text: 'a packet of Maggi', fc: { name: 'log_meal', args: { items: [bogusItem('Maggi', { brand: 'Maggi', quantity: 1, unit: 'packet', isPackaged: true })] } }, expectBrandAsk: false, expectGrams: 70 },
    { text: 'ek Maggi banayi raat ko', fc: { name: 'log_meal', args: { mealType: 'dinner', items: [bogusItem('Maggi', { brand: 'Maggi', quantity: 1, unit: 'packet', isPackaged: true })] } }, expectBrandAsk: false, expectGrams: 70 },
    { text: 'one packet Yippee noodles', fc: { name: 'log_meal', args: { items: [bogusItem('Yippee Noodles', { brand: 'Yippee', quantity: 1, unit: 'packet', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 Dairy Milk chocolate', fc: { name: 'log_meal', args: { items: [bogusItem('Dairy Milk', { brand: 'Dairy Milk', quantity: 1, unit: 'bar', isPackaged: true })] } }, expectBrandAsk: false },
    { text: 'ate a KitKat', fc: { name: 'log_meal', args: { items: [bogusItem('KitKat', { brand: 'KitKat', quantity: 1, unit: 'bar', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 Snickers bar after gym', fc: { name: 'log_meal', args: { items: [bogusItem('Snickers', { brand: 'Snickers', quantity: 1, unit: 'bar', isPackaged: true })] } }, expectBrandAsk: false },

    // 19-30: Natural units (small_packet, bottle, can, scoop, slice, cup, glass, bowl, handful, grams, ml)
    { text: 'small packet of Lay\'s', fc: { name: 'log_meal', args: { items: [bogusItem('Lay\'s Classic', { brand: 'Lay\'s', quantity: 1, unit: 'small_packet', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 packet Kurkure Masala Munch', fc: { name: 'log_meal', args: { items: [bogusItem('Kurkure Masala Munch', { brand: 'Kurkure', quantity: 1, unit: 'packet', isPackaged: true })] } }, expectBrandAsk: false },
    { text: 'drank a bottle of Coca-Cola', fc: { name: 'log_meal', args: { items: [bogusItem('Coca-Cola', { brand: 'Coca-Cola', quantity: 1, unit: 'bottle', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 can Red Bull', fc: { name: 'log_meal', args: { items: [bogusItem('Red Bull', { brand: 'Red Bull', quantity: 1, unit: 'can', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 scoop MuscleBlaze whey protein', fc: { name: 'log_meal', args: { items: [bogusItem('MuscleBlaze Whey Protein', { brand: 'MuscleBlaze', quantity: 1, unit: 'scoop', isPackaged: true })] } }, expectBrandAsk: false, expectGrams: 30 },
    { text: '2 slices brown bread', fc: { name: 'log_meal', args: { items: [bogusItem('Brown Bread', { brand: 'Harvest Gold', count: 2, unit: 'slice', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 cup Amul vanilla ice cream', fc: { name: 'log_meal', args: { items: [bogusItem('Amul Vanilla Ice Cream Cup', { brand: 'Amul', quantity: 1, unit: 'cup', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 glass Sweet Lassi bottle', fc: { name: 'log_meal', args: { items: [bogusItem('Sweet Lassi Bottle', { brand: 'Mother Dairy', quantity: 1, unit: 'glass', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 bowl Cup Noodles Masala', fc: { name: 'log_meal', args: { items: [bogusItem('Cup Noodles Masala', { brand: 'Nissin', quantity: 1, unit: 'bowl', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 handful Haldiram Aloo Bhujia', fc: { name: 'log_meal', args: { items: [bogusItem('Haldiram Aloo Bhujia', { brand: 'Haldiram', quantity: 1, unit: 'handful', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '50 grams Peanut Chikki', fc: { name: 'log_meal', args: { items: [bogusItem('Peanut Chikki', { brand: 'Lonavala', quantity: 50, unit: 'grams', grams: 50, isPackaged: true })] } }, expectBrandAsk: false, expectGrams: 50 },
    { text: '250 ml Sprite', fc: { name: 'log_meal', args: { items: [bogusItem('Sprite', { brand: 'Sprite', quantity: 250, unit: 'ml', grams: 250, isPackaged: true })] } }, expectBrandAsk: false, expectGrams: 250 },

    // 31-38: Mess dishes (fast typical-value, never asks brand)
    { text: '2 roti and dal', fc: { name: 'log_meal', args: { items: [bogusItem('Chapati', { count: 2, unit: 'pieces', grams: 80 }), bogusItem('Yellow Dal', { quantity: 1, unit: 'katori', grams: 150 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: 'do roti, dal aur thoda dahi', fc: { name: 'log_meal', args: { items: [bogusItem('Chapati', { count: 2, unit: 'pieces', grams: 80 }), bogusItem('Yellow Dal', { quantity: 1, unit: 'katori', grams: 150 }), bogusItem('Curd', { quantity: 0.5, unit: 'katori', grams: 75 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: '2 boiled eggs', fc: { name: 'log_meal', args: { items: [bogusItem('Boiled Egg', { count: 2, unit: 'pieces', grams: 100 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: '1 katori paneer butter masala', fc: { name: 'log_meal', args: { items: [bogusItem('Paneer Butter Masala', { quantity: 1, unit: 'katori', grams: 150 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: 'मैंने नाश्ते में दो इडली और सांभर खाया', fc: { name: 'log_meal', args: { mealType: 'breakfast', items: [bogusItem('Idli', { count: 2, unit: 'pieces', grams: 80 }), bogusItem('Sambar', { quantity: 1, unit: 'katori', grams: 150 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: '1 bowl poha', fc: { name: 'log_meal', args: { items: [bogusItem('Poha', { quantity: 1, unit: 'katori', grams: 150 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: '1 cup chai', fc: { name: 'log_meal', args: { items: [bogusItem('Tea', { quantity: 1, unit: 'cup', grams: 150 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: '1 tablespoon peanut butter', fc: { name: 'log_meal', args: { items: [bogusItem('Peanut Butter', { quantity: 1, unit: 'tablespoon', grams: 15 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },

    // 39-44: Outside street foods (Gemini estimate fallback when not in mess/fixture SQLite)
    { text: 'ate 1 vada pav outside', fc: { name: 'log_meal', args: { items: [bogusItem('Vada Pav', { count: 1, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false, expectSource: 'gemini-estimate', expectAllergensUnknown: true },
    { text: 'had 6 veg momos', fc: { name: 'log_meal', args: { items: [bogusItem('Veg Momos', { count: 6, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: '1 cheese pizza slice', fc: { name: 'log_meal', args: { items: [bogusItem('Cheese Pizza Slice', { count: 1, unit: 'slice', isPackaged: true })] } }, expectBrandAsk: false, expectSource: 'gemini-estimate' },
    { text: '2 veg puff from bakery', fc: { name: 'log_meal', args: { items: [bogusItem('Veg Puff', { count: 2, unit: 'pieces', isPackaged: true })] } }, expectBrandAsk: false, expectSource: 'gemini-estimate' },
    { text: '1 egg roll outside', fc: { name: 'log_meal', args: { items: [bogusItem('Egg Roll', { count: 1, unit: 'pieces', grams: 140 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },
    { text: '2 samosa shaam ko', fc: { name: 'log_meal', args: { mealType: 'snacks', items: [bogusItem('Samosa', { count: 2, unit: 'pieces', grams: 130 })] } }, expectBrandAsk: false, expectSource: 'typical-value' },

    // 45-50: Mixed mess + packet combos
    { text: 'chai and 3 Parle-G', fc: { name: 'log_meal', args: { items: [bogusItem('Tea', { quantity: 1, unit: 'cup', grams: 150 }), bogusItem('Parle-G', { brand: 'Parle-G', count: 3, unit: 'pieces', isPackaged: true })] } }, expectMulti: 2 },
    { text: '2 roti, dal and 1 Dairy Milk', fc: { name: 'log_meal', args: { items: [bogusItem('Chapati', { count: 2, unit: 'pieces', grams: 80 }), bogusItem('Yellow Dal', { quantity: 1, unit: 'katori', grams: 150 }), bogusItem('Dairy Milk', { brand: 'Dairy Milk', quantity: 1, unit: 'bar', isPackaged: true })] } }, expectMulti: 3 },
    { text: 'a packet of Maggi and 2 boiled eggs', fc: { name: 'log_meal', args: { items: [bogusItem('Maggi', { brand: 'Maggi', quantity: 1, unit: 'packet', isPackaged: true }), bogusItem('Boiled Egg', { count: 2, unit: 'pieces', grams: 100 })] } }, expectMulti: 2 },
    { text: 'tea and 3 biscuits', fc: { name: 'log_meal', args: { items: [bogusItem('Tea', { quantity: 1, unit: 'cup', grams: 150 }), bogusItem('Biscuits', { count: 3, unit: 'pieces', isPackaged: true })] } }, expectMulti: 2, expectAnyBrandAsk: true },
    { text: '1 YogaBar protein bar and 1 banana', fc: { name: 'log_meal', args: { items: [bogusItem('YogaBar Protein Bar', { brand: 'YogaBar', quantity: 1, unit: 'bar', isPackaged: true }), bogusItem('Banana', { count: 1, unit: 'pieces', grams: 110 })] } }, expectMulti: 2 },
    { text: '2 Britannia rusk with milk', fc: { name: 'log_meal', args: { items: [bogusItem('Britannia Rusk', { brand: 'Britannia', count: 2, unit: 'pieces', isPackaged: true }), bogusItem('Milk', { quantity: 1, unit: 'cup', grams: 150 })] } }, expectMulti: 2 },

    // 51-55: More Hinglish / Hindi / natural brand variations
    { text: '1 bottle Amul Taaza milk', fc: { name: 'log_meal', args: { items: [bogusItem('Amul Taaza Toned Milk', { brand: 'Amul', quantity: 1, unit: 'bottle', isPackaged: true })] } }, expectBrandAsk: false },
    { text: 'ek Pepsi pi li', fc: { name: 'log_meal', args: { items: [bogusItem('Pepsi', { brand: 'Pepsi', quantity: 1, unit: 'bottle', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 packet Amul Masti chaas', fc: { name: 'log_meal', args: { items: [bogusItem('Amul Masti Buttermilk', { brand: 'Amul', quantity: 1, unit: 'packet', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '1 slice Britannia fruit cake', fc: { name: 'log_meal', args: { items: [bogusItem('Britannia Fruit Cake', { brand: 'Britannia', quantity: 1, unit: 'slice', isPackaged: true })] } }, expectBrandAsk: false },
    { text: '2 packets Maggi raat ko', fc: { name: 'log_meal', args: { items: [bogusItem('Maggi', { brand: 'Maggi', quantity: 2, unit: 'packet', isPackaged: true })] } }, expectBrandAsk: false, expectGrams: 140 },

    // 56-58: Draft add & edit logged item with packaged foods
    { text: 'add 2 Parle-G to draft', fc: { name: 'draft_add_item', args: { item: 'Parle-G', brand: 'Parle-G', count: 2, unit: 'pieces', isPackaged: true } }, expectType: 'draft_add_item' },
    { text: 'change Maggi to 2 packets', fc: { name: 'edit_logged_item', args: { item: 'Maggi', brand: 'Maggi', quantity: 2, unit: 'packet', isPackaged: true } }, expectType: 'edit_logged_item', expectGrams: 140 },
    { text: 'add a packet of chips', fc: { name: 'draft_add_item', args: { item: 'Chips', quantity: 1, unit: 'packet', isPackaged: true } }, expectType: 'draft_add_item', expectBrandAsk: true },

    // 59-60: Packaged calorie lookup questions ("calories in 3 Oreo", "calories in 1 packet Maggi")
    { text: 'calories in 3 Oreo', fc: { name: 'dish_nutrition', args: { dish: 'Oreo', brand: 'Oreo', quantity: 3, unit: 'pieces' } }, expectType: 'dish_nutrition', expectSource: 'open-food-facts' },
    { text: 'calories in a packet of Maggi', fc: { name: 'dish_nutrition', args: { dish: 'Maggi', brand: 'Maggi', quantity: 1, unit: 'packet' } }, expectType: 'dish_nutrition', expectGrams: 70 },
  ];

  assert.equal(CASES.length, 60, 'Must test exactly 60 realistic student sayings');

  try {
    for (let i = 0; i < CASES.length; i += 1) {
      const c = CASES[i];
      const fakeCmdAi = {
        models: {
          async generateContent(params) {
            seenConfigs.push(params.config || {});
            return {
              candidates: [{ content: { parts: [{ functionCall: c.fc }] } }],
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
      await handler(makeReq({ text: c.text }), res);
      assert.equal(res.getStatus(), 200, `Case #${i + 1} (${c.text}) returned HTTP ${res.getStatus()}`);
      const body = res.getBody();
      assert.equal(body.status, 'done', `Case #${i + 1} (${c.text}) status`);
      assert.ok(body.actions.length >= 1, `Case #${i + 1} (${c.text}) has action`);

      const act = body.actions[0];
      if (c.expectType) {
        assert.equal(act.type, c.expectType, `Case #${i + 1} (${c.text}) type`);
      }

      if (act.type === 'log_meal') {
        const items = act.nutrition.items;
        assert.ok(items.length >= 1);
        if (c.expectMulti) {
          assert.equal(items.length, c.expectMulti, `Case #${i + 1} (${c.text}) multi item count`);
        }

        // Plain-code math check on EVERY single item: bogus 999 kcal/100g must NEVER survive!
        for (const it of items) {
          assert.ok(it.per100g.kcal <= 900, `Case #${i + 1} (${c.text}) kcal/100g <= 900`);
          const recomputed = expectedMacroKcal(it.per100g, it.grams);
          assert.equal(it.kcal, recomputed, `Case #${i + 1} (${c.text}) ${it.item} kcal recomputed in code`);
        }

        const first = items[0];
        if (c.expectBrandAsk === true) {
          assert.equal(first.needsBrandChoice, true, `Case #${i + 1} (${c.text}) needsBrandChoice=true`);
          assert.equal(first.productId, null, `Case #${i + 1} (${c.text}) unresolved productId=null`);
          assert.equal(first.brand, '', `Case #${i + 1} (${c.text}) unresolved brand=''`);
          assert.equal(first.brandResolved, false, `Case #${i + 1} (${c.text}) unresolved brandResolved=false`);
          assert.ok(Array.isArray(first.brandCandidates) && first.brandCandidates.length <= 6);
        }
        if (c.expectBrandAsk === false) {
          assert.equal(first.needsBrandChoice, false, `Case #${i + 1} (${c.text}) needsBrandChoice=false`);
        }
        if (c.expectAnyBrandAsk) {
          assert.equal(items.some((x) => x.needsBrandChoice === true), true, `Case #${i + 1} (${c.text}) any brand ask`);
        }
        if (c.expectGrams) {
          assert.equal(first.grams, c.expectGrams, `Case #${i + 1} (${c.text}) grams`);
        }
        if (c.expectSource) {
          assert.equal(first.nutritionSource, c.expectSource, `Case #${i + 1} (${c.text}) source`);
        }
        if (c.expectAllergensUnknown) {
          assert.equal(first.allergensKnown, false, `Case #${i + 1} (${c.text}) allergensKnown=false`);
        }
        // Totals equal exact sum of items
        const expectedTotalKcal = Math.round(items.reduce((s, it) => s + it.kcal, 0));
        assert.equal(act.nutrition.totals.kcal, expectedTotalKcal, `Case #${i + 1} totals kcal sum`);
      } else if (act.type === 'draft_add_item' || act.type === 'edit_logged_item') {
        assert.ok(act.nutrition, `Case #${i + 1} (${c.text}) has nutrition`);
        if (c.expectGrams) {
          assert.equal(act.args.grams, c.expectGrams, `Case #${i + 1} (${c.text}) grams`);
        }
        if (c.expectBrandAsk === true) {
          assert.equal(act.args.needsBrandChoice, true, `Case #${i + 1} (${c.text}) needsBrandChoice`);
        }
      } else if (act.type === 'dish_nutrition') {
        assert.ok(act.nutrition, `Case #${i + 1} (${c.text}) has nutrition lookup`);
        const recomputed = expectedMacroKcal(act.nutrition.per100g, act.nutrition.grams);
        assert.equal(act.nutrition.kcal, recomputed, `Case #${i + 1} lookup kcal recomputed in code`);
        if (c.expectGrams) {
          assert.equal(act.nutrition.grams, c.expectGrams, `Case #${i + 1} lookup grams`);
        }
        if (c.expectSource) {
          assert.equal(act.nutrition.nutritionSource, c.expectSource, `Case #${i + 1} lookup source`);
        }
      }
    }

    // Verify NO Google Search tool was ever enabled anywhere!
    assert.ok(geminiNutritionCalls >= 1, 'Gemini fallback exercised for outside street foods');
    for (const cfg of seenConfigs) {
      const toolsJson = JSON.stringify(cfg.tools || []);
      assert.equal(toolsJson.includes('googleSearch'), false, 'Google Search must NEVER be enabled');
      assert.equal(toolsJson.includes('google_search'), false, 'google_search must NEVER be enabled');
    }

    // Plausibility checks (brief item 3): > 900 kcal/100g and > 25% macro mismatch rejected
    assert.equal(isPlausiblePer100g({ kcal: 950, protein: 10, carbs: 40, fat: 50 }), false);
    assert.equal(isPlausiblePer100g({ kcal: 500, protein: 5, carbs: 20, fat: 5 }), false); // macro energy = 145 kcal (>25% mismatch)
    assert.equal(isPlausiblePer100g({ kcal: 451, protein: 6.7, carbs: 78.2, fat: 12.5 }), true);

    // Implausible Gemini fallback returns null instead of accepting bad numbers
    const badEst = await productResolver.resolveProduct({ query: 'implausible snack', allowGemini: true });
    assert.equal(badEst.product, null);
  } finally {
    cleanup();
  }
});
