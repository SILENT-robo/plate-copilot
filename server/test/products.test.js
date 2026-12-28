import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import express from 'express';
import multer from 'multer';
import { createDishCatalog } from '../src/dishes.js';
import { createOffClient, OFF_USER_AGENT } from '../src/offClient.js';
import {
  estimateProductAndShape,
  isPlausiblePer100g,
  readPacketPhoto,
} from '../src/productEstimate.js';
import {
  cleanDisplayName,
  DEFAULT_PRODUCTS_GZ_PATH,
  openProductsDb,
  validateBarcodeCheckDigit,
} from '../src/productsDb.js';
import { createProductResolver, createProductsRouter } from '../src/productsRoute.js';

function createFixtureSqlite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-products-fixture-'));
  const dbPath = path.join(dir, 'fixture.sqlite');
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
    [1, 'Parle-G Original Gluco Biscuits', 'Parle', 1, 70, 5.5, 451, 6.7, 78.2, 12.5, 'wheat|milk', 500, 'biscuits'],
    [2, 'Parle-G Original Gluco Biscuits', 'Parle', 1, 100, 5.5, 453, 6.8, 78.0, 12.6, 'wheat|milk', 250, 'biscuits'],
    [3, 'Parle-G Original Gluco Biscuits', 'Parle', 1, 250, null, 455, 6.9, 77.8, 12.7, 'wheat|milk', 100, 'biscuits'],
    [4, 'Parle Hide &seek 200g(30)', 'Parle', 1, 200, 8.0, 502, 5.6, 67.2, 23.4, 'wheat|milk', 320, 'cookies'],
    [5, 'Good Day Butter Cookies', 'Britannia', 1, 100, 10.0, 512, 6.2, 67.0, 24.4, 'wheat|milk', 420, 'biscuits'],
    [6, 'Marie Gold Biscuits', 'Britannia', 1, 120, 6.0, 442, 7.6, 76.5, 11.7, 'wheat', 390, 'biscuits'],
    [7, 'Maggi 2-Minute Masala Noodles', 'Nestle', 1, 70, null, 427, 8.2, 63.5, 15.7, 'wheat', 610, 'instant noodles'],
    [8, 'Oreo Vanilla Cream Biscuits', 'Cadbury', 1, 120, 11.0, 483, 4.9, 70.1, 20.3, '', 360, 'biscuits'],
    [9, 'Zero Sugar Biscuits', 'TestBrand', 1, 80, 10.0, 320, 8.0, 48.0, 10.7, '', 90, 'biscuits'],
    [10, 'Foreign Luxury Biscuit', 'EuroCo', 0, 150, 12.0, 540, 5.0, 60.0, 31.1, 'wheat', 9999, 'biscuits'],
  ];
  const insertProduct = db.prepare('INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const r of rows) {
    insertProduct.run(...r);
  }
  const insertBarcode = db.prepare('INSERT INTO barcodes VALUES (?, ?)');
  // Valid EAN-13 for Parle-G (check digit computed: 8901719110016? Let's verify exact GS1!)
  insertBarcode.run('8901719110016', 1);
  // Valid UPC-A (12 digits) stored as EAN-13 with leading zero
  insertBarcode.run('0012345678905', 5);
  // Valid EAN-8
  insertBarcode.run('96385074', 8);

  db.exec("INSERT INTO search(search) VALUES('rebuild')");
  db.close();

  return {
    dbPath,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeFakeResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

function validJpegBuffer() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03]);
}

test('validateBarcodeCheckDigit validates GS1 Mod-10 strictly for 8/12/13/14 digits', () => {
  // Valid EAN-13, UPC-A, EAN-8, GTIN-14
  assert.equal(validateBarcodeCheckDigit('4006381333931'), true);
  assert.equal(validateBarcodeCheckDigit('036000291452'), true);
  assert.equal(validateBarcodeCheckDigit('96385074'), true);
  assert.equal(validateBarcodeCheckDigit('00012345678905'), true);
  assert.equal(validateBarcodeCheckDigit('8901719110016'), true);
  assert.equal(validateBarcodeCheckDigit('8901-7191-10016'), true);

  // Invalid check digits, lengths, placeholders, alpha
  assert.equal(validateBarcodeCheckDigit('4006381333932'), false);
  assert.equal(validateBarcodeCheckDigit('036000291453'), false);
  assert.equal(validateBarcodeCheckDigit('96385075'), false);
  assert.equal(validateBarcodeCheckDigit('123456'), false);
  assert.equal(validateBarcodeCheckDigit('0000000000000'), false);
  assert.equal(validateBarcodeCheckDigit('890171911001A'), false);
  assert.equal(validateBarcodeCheckDigit(''), false);
});

test('cleanDisplayName cleans messy shopper-typed names', () => {
  assert.equal(cleanDisplayName('Parle Hide &seek 200g(30)'), 'Parle Hide & Seek');
  assert.equal(cleanDisplayName('MAGGI MASALA NOODLES 70gm'), 'Maggi Masala Noodles');
  assert.equal(cleanDisplayName('britannia good day butter 100g (pack of 2)'), 'Britannia Good Day Butter');
  assert.equal(cleanDisplayName('parle-g original gluco 50 g'), 'Parle-G Original Gluco');
});

test('isPlausiblePer100g enforces bounds and 25% macro energy rule', () => {
  assert.equal(isPlausiblePer100g({ kcal: 451, protein: 6.7, carbs: 78.2, fat: 12.5 }), true);
  assert.equal(isPlausiblePer100g({ kcal: 0, protein: 0, carbs: 0, fat: 0 }), true);
  // Small-value tolerance when both <= 20
  assert.equal(isPlausiblePer100g({ kcal: 15, protein: 0.5, carbs: 2, fat: 0 }), true);

  // Reject > 900 kcal
  assert.equal(isPlausiblePer100g({ kcal: 950, protein: 0, carbs: 0, fat: 100 }), false);
  // Reject negative
  assert.equal(isPlausiblePer100g({ kcal: 100, protein: -1, carbs: 20, fat: 2 }), false);
  // Reject p + c + f > 104
  assert.equal(isPlausiblePer100g({ kcal: 420, protein: 30, carbs: 60, fat: 20 }), false);
  // Reject > 25% kcal vs 4p+4c+9f mismatch (computed = 400, stated = 650)
  assert.equal(isPlausiblePer100g({ kcal: 650, protein: 10, carbs: 90, fat: 0 }), false);
});

test('productsDb fixture: search order, typos, dedupe packSizesG, India ranking, barcodes, graceful missing', () => {
  const fixture = createFixtureSqlite();
  const db = openProductsDb({ dbPath: fixture.dbPath });
  try {
    assert.equal(db.available, true);

    // Dedupe near-duplicates into packSizesG and median nutrition
    const parle = db.searchProducts('parle g');
    assert.ok(parle.length >= 1);
    assert.equal(parle[0].brand, 'Parle');
    assert.deepEqual(parle[0].packSizesG, [70, 100, 250]);
    assert.equal(parle[0].per100g.kcal, 453);
    assert.equal(parle[0].allergensKnown, true);
    assert.deepEqual(parle[0].allergens, ['milk', 'wheat']);
    assert.equal(parle[0].nutritionSource, 'open-food-facts');

    // Brand + product in any order
    const reverseOrder = db.searchProducts('britannia butter good day');
    assert.equal(reverseOrder[0].name, 'Good Day Butter Cookies');

    // Typos & compound words
    assert.ok(db.searchProducts('parleg')[0].name.includes('Parle-G'));
    assert.ok(db.searchProducts('hideseek')[0].name.includes('Hide & Seek'));
    assert.ok(db.searchProducts('magi')[0].name.includes('Maggi'));
    assert.ok(db.searchProducts('biskut').length >= 3);

    // India ranked before foreign high-scan item
    const biscuits = db.searchProducts('biscuits', { limit: 10 });
    assert.equal(biscuits[0].india, true);
    const foreignIdx = biscuits.findIndex((p) => p.brand === 'EuroCo');
    assert.ok(foreignIdx > 0, 'Foreign product must rank below Indian products');

    // Empty allergens in OFF -> allergensKnown: false
    const oreo = db.searchProducts('oreo')[0];
    assert.equal(oreo.allergensKnown, false);
    assert.deepEqual(oreo.allergens, []);

    // Exact barcode lookups with EAN-13, UPC-A -> EAN-13, and EAN-8
    assert.equal(db.findByBarcode('8901719110016')?.brand, 'Parle');
    assert.equal(db.findByBarcode('012345678905')?.brand, 'Britannia');
    assert.equal(db.findByBarcode('96385074')?.name, 'Oreo Vanilla Cream Biscuits');
    assert.equal(db.findByBarcode('4006381333931'), null);
  } finally {
    db.close();
    fixture.cleanup();
  }

  // Graceful degradation when file is missing
  const missing = openProductsDb({ gzPath: path.join(os.tmpdir(), 'definitely-missing-products.sqlite.gz') });
  assert.equal(missing.available, false);
  assert.deepEqual(missing.searchProducts('parle g'), []);
  assert.equal(missing.findByBarcode('8901719110016'), null);
});

test('real data/products.sqlite.gz: median search completes in < 150 ms', () => {
  assert.ok(fs.existsSync(DEFAULT_PRODUCTS_GZ_PATH), 'data/products.sqlite.gz should exist');
  const db = openProductsDb({ gzPath: DEFAULT_PRODUCTS_GZ_PATH });
  try {
    assert.equal(db.available, true);
    // Warm up SQLite page cache once.
    db.searchProducts('parle g', { limit: 12 });

    const queries = [
      'parle g',
      'good day',
      'maggi',
      'kurkure',
      'oreo',
      'amul',
      'bourbon',
      'haldiram bhujia',
      'lays',
      'marie',
      'dairy milk',
      'thums up',
      'frooti',
      'hide seek',
      'monaco',
      'biscuits',
      'milk',
      'biskut',
      'magi',
      'parleg',
    ];

    const medians = [];
    for (const q of queries) {
      const warm = db.searchProducts(q, { limit: 12 });
      assert.ok(warm.length > 0, `Expected results for "${q}"`);

      const samples = [];
      for (let i = 0; i < 5; i += 1) {
        const start = performance.now();
        const results = db.searchProducts(q, { limit: 12 });
        const elapsed = performance.now() - start;
        assert.ok(results.length > 0, `Expected results for "${q}"`);
        samples.push(elapsed);
      }
      samples.sort((a, b) => a - b);
      const median = samples[Math.floor(samples.length / 2)];
      medians.push(median);
      assert.ok(
        median < 150,
        `Median search "${q}" took ${median.toFixed(2)} ms (must be < 150 ms)`
      );
    }
    medians.sort((a, b) => a - b);
    const overallMedian = medians[Math.floor(medians.length / 2)];
    const maxMedian = medians[medians.length - 1];
    console.log(
      `Real products DB (${queries.length} queries): median ${overallMedian.toFixed(2)} ms, max median ${maxMedian.toFixed(2)} ms`
    );
  } finally {
    db.close();
  }
});

test('offClient: generic UA, food words only, 24h cache, 8 calls/min cap, implausible filter', async () => {
  let currentTime = 1_000_000;
  const calls = [];
  const offClient = createOffClient({
    now: () => currentTime,
    timeoutMs: 3000,
    maxCallsPerMin: 8,
    fetchImpl: async (url, init) => {
      calls.push({ url, headers: init.headers });
      if (url.includes('/api/v2/product/')) {
        return makeFakeResponse({
          status: 1,
          code: '8901719110016',
          product: {
            product_name: 'Parle-G',
            brands: 'Parle',
            countries_tags: ['en:india'],
            quantity: '70 g',
            nutriments: {
              'energy-kcal_100g': 451,
              proteins_100g: 6.7,
              carbohydrates_100g: 78.2,
              fat_100g: 12.5,
            },
            allergens_tags: ['en:gluten', 'en:milk'],
          },
        });
      }
      return makeFakeResponse({
        hits: [
          {
            code: '1111111111111',
            product_name: 'Bad Implausible Snack',
            brands: 'BadCo',
            nutriments: {
              'energy-kcal_100g': 1200,
              proteins_100g: 10,
              carbohydrates_100g: 10,
              fat_100g: 10,
            },
          },
          {
            code: '2222222222222',
            product_name: 'Good Oat Biscuit',
            brands: 'OatCo',
            countries_tags: ['en:india'],
            quantity: '100 g',
            nutriments: {
              'energy-kcal_100g': 440,
              proteins_100g: 8,
              carbohydrates_100g: 66,
              fat_100g: 16,
            },
            allergens_tags: [],
          },
        ],
      });
    },
  });

  // Search filters implausible row, maps empty allergens to allergensKnown: false
  const res1 = await offClient.searchRemote('oat biscuit');
  assert.equal(res1.items.length, 1);
  assert.equal(res1.items[0].name, 'Good Oat Biscuit');
  assert.equal(res1.items[0].allergensKnown, false);
  assert.equal(calls[0].headers['User-Agent'], OFF_USER_AGENT);
  assert.ok(calls[0].url.startsWith('https://search.openfoodfacts.org/search?'));

  // Cached hit does not call fetch again
  const resCached = await offClient.searchRemote('oat biscuit');
  assert.equal(resCached.cached, true);
  assert.equal(calls.length, 1);

  // Cache expires after 24h
  currentTime += 24 * 60 * 60 * 1000 + 1000;
  await offClient.searchRemote('oat biscuit');
  assert.equal(calls.length, 2);

  // Invalid barcode never hits fetch
  const invalidBc = await offClient.lookupBarcode('4006381333932');
  assert.equal(invalidBc.invalidBarcode, true);
  assert.equal(calls.length, 2);

  // Valid barcode returns from-packet
  const validBc = await offClient.lookupBarcode('8901719110016');
  assert.equal(validBc.found, true);
  assert.equal(validBc.product.nutritionSource, 'from-packet');
  assert.deepEqual(validBc.product.allergens, ['milk', 'wheat']);
  assert.equal(calls.length, 3);

  // Rate limit cap: already 2 calls in current minute window (res2 + validBc). Make 6 more distinct calls -> 8 total.
  for (let i = 1; i <= 6; i += 1) {
    const r = await offClient.searchRemote(`fooditem${i}`);
    assert.equal(r.rateLimited, false);
  }
  assert.equal(calls.length, 9);
  const blocked = await offClient.searchRemote('fooditem99');
  assert.equal(blocked.rateLimited, true);
  assert.equal(calls.length, 9);

  // Timeout enforcement
  const slowClient = createOffClient({
    timeoutMs: 40,
    fetchImpl: async (_url, init) => {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 250);
        init.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal.reason || new DOMException('Aborted', 'AbortError'));
        });
      });
      return makeFakeResponse({ hits: [] });
    },
  });
  const timedOut = await slowClient.searchRemote('slowfood');
  assert.equal(timedOut.failed, true);
  assert.deepEqual(timedOut.items, []);
});

test('productEstimate: single combined call, NO Google Search, plausibility rejection, packet photo needsConfirm', async () => {
  const seenRequests = [];
  const fakeAi = {
    models: {
      async generateContent(req) {
        seenRequests.push(req);
        if (seenRequests.length === 1) {
          return {
            text: JSON.stringify({
              name: 'Millet Energy Puff',
              brand: 'DesiSnacks',
              category: 'snacks',
              kcalPer100g: 410,
              proteinPer100g: 10,
              carbsPer100g: 65,
              fatPer100g: 12,
              unit: 'packet',
              gramsPerUnit: 35,
              packGrams: 35,
              shapeRecipe: {
                baseShape: 'chips_pile',
                sizeCm: { width: 11, height: 4, depth: 11 },
                colors: ['#E6B85C', '#C9963B'],
                surface: 'fried',
                toppings: [{ kind: 'herbs', color: '#4E8C46', amount: 'light' }],
                evilUrl: 'https://evil.example',
              },
            }),
          };
        }
        if (seenRequests.length === 2) {
          // Implausible nutrition (> 900 kcal)
          return {
            text: JSON.stringify({
              name: 'Impossible Food',
              category: 'snacks',
              kcalPer100g: 1200,
              proteinPer100g: 5,
              carbsPer100g: 5,
              fatPer100g: 5,
              unit: 'packet',
              gramsPerUnit: 30,
            }),
          };
        }
        // Packet photo with bad barcode check digit and implausible printed nutrition table
        return {
          text: JSON.stringify({
            name: 'Hostel Protein Cookie',
            brand: 'FitCo',
            category: 'biscuits',
            barcodeDigits: '4006381333932', // BAD check digit!
            packGrams: 60,
            servingGrams: 30,
            nutritionBasis: 'per_serving',
            kcal: 250, // 833 kcal/100g vs computed ~380 kcal/100g -> mismatch > 25%!
            protein: 6,
            carbs: 15,
            fat: 3,
            allergens: ['wheat', 'milk'],
            allergensListed: true,
          }),
        };
      },
    },
  };

  const est = await estimateProductAndShape({
    aiClient: fakeAi,
    model: 'gemini-3.1-flash-lite',
    query: 'Millet Crunch Bites',
    includeShape: true,
  });
  assert.ok(est);
  assert.equal(est.nutritionSource, 'gemini-estimate');
  assert.equal(est.allergensKnown, false);
  assert.equal(est.shapeRecipe.baseShape, 'chips_pile');
  assert.equal(est.shapeRecipe.evilUrl, undefined);
  assert.equal(seenRequests[0].model, 'gemini-3.1-flash-lite');
  assert.equal(seenRequests[0].config.tools, undefined, 'Must NEVER pass Google Search tool');
  assert.equal(seenRequests[0].config.thinkingConfig.thinkingLevel, 'MINIMAL');

  // Implausible estimate rejected
  const bad = await estimateProductAndShape({
    aiClient: fakeAi,
    model: 'gemini-3.1-flash-lite',
    query: 'Impossible Food',
    includeShape: false,
  });
  assert.equal(bad, null);

  // Packet photo: bad barcode dropped, implausible printed numbers preserved with needsConfirm: true
  const pkt = await readPacketPhoto({
    aiClient: fakeAi,
    model: 'gemini-3.1-flash-lite',
    imageBuffer: validJpegBuffer(),
    mimeType: 'image/jpeg',
  });
  assert.ok(pkt);
  assert.equal(pkt.barcode, null, 'Bad check digit barcode must be rejected');
  assert.equal(pkt.needsConfirm, true);
  assert.ok(pkt.plausibilityWarning && pkt.plausibilityWarning.length > 0);
  assert.equal(pkt.nutritionTable.basis, 'per_serving');
  assert.equal(pkt.nutritionTable.servingGrams, 30);
  assert.equal(pkt.nutritionTable.per100g.kcal, 833);
  assert.equal(pkt.allergensKnown, true);
});

test('productsRoute: /search, /barcode, /resolve, and /packet-photo end-to-end', async () => {
  const fixture = createFixtureSqlite();
  const db = openProductsDb({ dbPath: fixture.dbPath });
  const dishCatalog = createDishCatalog();
  let remoteSearchCalls = 0;

  const offClient = {
    async searchRemote(query) {
      remoteSearchCalls += 1;
      return {
        items: [
          {
            id: 'off:999999',
            name: `Remote ${query}`,
            brand: 'RemoteCo',
            displayName: `Remote ${query}`,
            india: true,
            per100g: { kcal: 400, protein: 8, carbs: 60, fat: 14 },
            unit: 'packet',
            gramsPerUnit: 50,
            packGrams: 50,
            packSizesG: [50],
            allergens: [],
            allergensKnown: false,
            nutritionSource: 'open-food-facts',
            category: 'snacks',
            barcode: '999999',
            shapeRecipe: null,
          },
        ],
        rateLimited: false,
        failed: false,
        cached: false,
      };
    },
    async lookupBarcode(code) {
      if (code === '4006381333931') {
        return {
          found: true,
          product: {
            id: 'off:4006381333931',
            name: 'Remote Barcode Biscuit',
            brand: 'GlobalCo',
            displayName: 'Remote Barcode Biscuit',
            india: false,
            per100g: { kcal: 480, protein: 6, carbs: 70, fat: 20 },
            unit: 'pieces',
            gramsPerUnit: 10,
            packGrams: 100,
            packSizesG: [100],
            allergens: ['wheat'],
            allergensKnown: true,
            nutritionSource: 'from-packet',
            category: 'biscuits',
            barcode: '4006381333931',
            shapeRecipe: null,
          },
        };
      }
      return { found: false, product: null };
    },
  };

  const upload = multer({ storage: multer.memoryStorage() }).single('photo');
  const app = express();
  app.use(
    '/api/products',
    createProductsRouter({
      productsDb: db,
      offClient,
      aiClient: null,
      config: { textLogModel: 'gemini-3.1-flash-lite' },
      dishCatalog,
      uploadPhotoMiddleware: upload,
    })
  );

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/products`;

  try {
    // 1. Search with remote=0 never calls offClient
    const s1 = await fetch(`${baseUrl}/search?q=nonexistentzzz&remote=0`).then((r) => r.json());
    assert.equal(s1.source, 'none');
    assert.equal(remoteSearchCalls, 0);

    // 2. Search with remote=1 falls back to offClient
    const s2 = await fetch(`${baseUrl}/search?q=nonexistentzzz&remote=1`).then((r) => r.json());
    assert.equal(s2.source, 'open-food-facts');
    assert.equal(remoteSearchCalls, 1);

    // 3. Invalid barcode -> 400
    const bcBad = await fetch(`${baseUrl}/barcode/4006381333932`);
    assert.equal(bcBad.status, 400);

    // 4. Valid local barcode -> from-packet
    const bcLocal = await fetch(`${baseUrl}/barcode/8901719110016`).then((r) => r.json());
    assert.equal(bcLocal.found, true);
    assert.equal(bcLocal.nutritionSource, 'from-packet');
    assert.equal(bcLocal.product.brand, 'Parle');

    // 5. Valid remote barcode -> from-packet
    const bcRemote = await fetch(`${baseUrl}/barcode/4006381333931`).then((r) => r.json());
    assert.equal(bcRemote.found, true);
    assert.equal(bcRemote.nutritionSource, 'from-packet');

    // 6. Resolve generic "biscuits" -> needsBrandChoice: true (spread 320..540 > 10%)
    const resGeneric = await fetch(`${baseUrl}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'biscuits', quantity: 3 }),
    }).then((r) => r.json());
    assert.equal(resGeneric.needsBrandChoice, true);
    assert.equal(resGeneric.item.productId, null);
    assert.equal(resGeneric.item.brand, '');
    assert.equal(resGeneric.item.brandResolved, false);
    assert.equal(resGeneric.item.needsBrandChoice, true);
    assert.ok(resGeneric.candidates.length >= 2);
    assert.ok(resGeneric.shapeRecipe);

    // 7. Resolve branded "3 Parle-G" -> needsBrandChoice: false, plain code math
    const resBranded = await fetch(`${baseUrl}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Parle-G', quantity: 3, unit: 'pieces' }),
    }).then((r) => r.json());
    assert.equal(resBranded.needsBrandChoice, false);
    assert.equal(resBranded.item.grams, 17); // Math.round(3 * 5.5) = 17
    assert.equal(resBranded.item.kcal, Math.round((17 / 100) * 453));

    // 8. Resolve "a packet of Maggi" -> 70 g dry
    const resMaggi = await fetch(`${baseUrl}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'a packet of Maggi', quantity: 1, unit: 'packet' }),
    }).then((r) => r.json());
    assert.equal(resMaggi.needsBrandChoice, false);
    assert.equal(resMaggi.item.grams, 70);
    assert.equal(resMaggi.item.kcal, Math.round((70 / 100) * 427));

    // 9. Packet photo with barcode hint only (fast path, 0 Gemini calls)
    const form = new FormData();
    form.append('barcode', '8901719110016');
    const pktRes = await fetch(`${baseUrl}/packet-photo`, { method: 'POST', body: form }).then((r) => r.json());
    assert.equal(pktRes.nutritionSource, 'from-packet');
    assert.equal(pktRes.product.brand, 'Parle');

    // 10. Direct in-process resolver works identically for mess dishes
    const resolver = createProductResolver({
      productsDb: db,
      offClient,
      aiClient: null,
      dishCatalog,
    });
    const messRes = await resolver.resolveProduct({ query: 'Yellow Dal', quantity: 1, unit: 'katori' });
    assert.equal(messRes.nutritionSource, 'typical-value');
    assert.equal(messRes.needsBrandChoice, false);
    assert.equal(messRes.item.grams, 150);

    // 11. Injected productResolver override is reused directly by createProductsRouter
    let injectedCalls = 0;
    const customApp = express();
    customApp.use(
      '/api/products',
      createProductsRouter({
        productResolver: {
          async searchProductsCombined(q) {
            injectedCalls += 1;
            return { items: [{ id: 'custom:1', name: q }], source: 'local', elapsedMs: 0 };
          },
          async lookupBarcodeCombined() {
            return { found: false, product: null, nutritionSource: null };
          },
          async resolveProduct() {
            return { product: null, item: null, nutritionSource: null, candidates: [], needsBrandChoice: false, shapeRecipe: null };
          },
          async readPacketPhotoCombined() {
            return { product: null, nutritionTable: null, barcode: null, needsConfirm: false, plausibilityWarning: null, nutritionSource: null, candidates: [] };
          },
        },
      })
    );
    const customServer = await new Promise((resolve) => {
      const s = customApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const customPort = customServer.address().port;
      const customRes = await fetch(`http://127.0.0.1:${customPort}/api/products/search?q=injected`).then((r) => r.json());
      assert.equal(injectedCalls, 1);
      assert.equal(customRes.items[0].id, 'custom:1');
    } finally {
      await new Promise((resolve) => customServer.close(resolve));
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fixture.cleanup();
  }
});
