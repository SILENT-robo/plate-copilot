import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { calculateItemNutrition, reconcileCountAndGrams } from '../src/calculate.js';
import {
  CAREFUL_PHOTO_SCHEMA,
  CAREFUL_SYSTEM_INSTRUCTION,
  FIND_SCHEMA,
  FIND_SYSTEM_INSTRUCTION,
  PORTION_SYSTEM_INSTRUCTION,
} from '../src/gemini.js';
import { doesBrandMatchProduct, extractLeadingUnknownBrand } from '../src/foodCatalogRules.js';
import { inferUnitAndGrams, parseNetWeightOrVolume } from '../src/productsDb.js';
import { estimateProductAndShape, readPacketPhoto } from '../src/productEstimate.js';
import { createProductResolver } from '../src/productsRoute.js';
import { dedupePieceBoxes, validatePortionOutput } from '../src/validate.js';
import { cleanDay } from '../src/commandValidate.js';

const TINY_JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

function makeMockProductsDb(rows = []) {
  return {
    available: true,
    searchProducts(query) {
      const q = String(query || '').toLowerCase();
      return rows.filter((r) => {
        const hay = `${r.name} ${r.brand} ${r.category} ${r.displayName || ''}`.toLowerCase();
        return q.split(/\s+/).some((tok) => tok.length >= 3 && hay.includes(tok));
      });
    },
    getByBarcode(code) {
      return rows.find((r) => r.barcode === code) || null;
    },
    getById(id) {
      return rows.find((r) => r.id === id) || null;
    },
  };
}

function makeFakeServer(options) {
  const app = createApp({
    geminiConfigured: true,
    ...options,
  });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function closeServer(server) {
  await new Promise((resolve) => server.close(resolve));
}

// ── ITEM 1: Photo piece counts ──────────────────────────────────────────────

test('Item 1: schemas and prompts ask for piece boxes & stackHidesMore without hidden-piece wording', () => {
  const carefulItemProps = CAREFUL_PHOTO_SCHEMA?.properties?.items?.items?.properties || {};
  assert.ok(carefulItemProps.pieces, 'CAREFUL_PHOTO_SCHEMA must include pieces');
  assert.ok(carefulItemProps.stackHidesMore, 'CAREFUL_PHOTO_SCHEMA must include stackHidesMore');
  assert.ok(FIND_SCHEMA?.properties?.showsPacketOrLabel, 'FIND_SCHEMA must include showsPacketOrLabel');
  assert.ok(CAREFUL_PHOTO_SCHEMA?.properties?.showsPacketOrLabel, 'CAREFUL_PHOTO_SCHEMA must include showsPacketOrLabel');

  for (const [label, prompt] of [
    ['FIND_SYSTEM_INSTRUCTION', FIND_SYSTEM_INSTRUCTION],
    ['PORTION_SYSTEM_INSTRUCTION', PORTION_SYSTEM_INSTRUCTION],
    ['CAREFUL_SYSTEM_INSTRUCTION', CAREFUL_SYSTEM_INSTRUCTION],
  ]) {
    assert.equal(typeof prompt, 'string', `${label} must be exported`);
    assert.ok(
      !/partly hidden beneath/i.test(prompt),
      `${label} must not suggest adding hidden pieces`
    );
    assert.ok(/folded|cut/i.test(prompt), `${label} must state folded/cut food is one piece`);
  }
});

test('Item 1: dedupePieceBoxes drops >60% overlap and nested boxes while keeping separate boxes', () => {
  const boxA = [100, 100, 300, 300]; // area 40000
  const boxAOverlap = [120, 120, 310, 310]; // large overlap > 60% with boxA
  const boxANested = [150, 150, 220, 220]; // strictly inside boxA
  const boxB = [100, 400, 300, 600]; // separate box
  const kept = dedupePieceBoxes([boxA, boxAOverlap, boxANested, boxB]);
  assert.equal(kept.length, 2);
  assert.deepEqual(kept[0], boxA);
  assert.deepEqual(kept[1], boxB);
});

test('Item 1: 2 aloo parathas, 2 idli + 1 vada, 1 folded dosa, and stacked food cap counts strictly', () => {
  const parsed = {
    items: [
      {
        item: 'Aloo Paratha',
        count: 3,
        grams: 450,
        low: 390,
        high: 510,
        kcalPer100g: 260,
        proteinPer100g: 6,
        carbsPer100g: 36,
        fatPer100g: 10,
        confidence: 'high',
        box_2d: [100, 100, 500, 500],
        pieces: [
          [110, 110, 300, 300],
          [280, 280, 480, 480],
        ],
        stackHidesMore: false,
      },
      {
        item: 'Idli',
        count: 3,
        grams: 150,
        low: 120,
        high: 180,
        kcalPer100g: 146,
        proteinPer100g: 4,
        carbsPer100g: 30,
        fatPer100g: 0.4,
        confidence: 'high',
        box_2d: [520, 100, 800, 500],
        pieces: [
          [530, 110, 650, 230],
          [540, 120, 645, 225], // >60% overlap duplicate
          [530, 280, 650, 400],
        ],
        stackHidesMore: false,
      },
      {
        item: 'Vada',
        count: 2,
        grams: 120,
        low: 90,
        high: 150,
        kcalPer100g: 290,
        proteinPer100g: 7,
        carbsPer100g: 32,
        fatPer100g: 15,
        confidence: 'high',
        box_2d: [520, 520, 760, 760],
        pieces: [
          [540, 540, 720, 720],
          [580, 580, 660, 660], // nested inner box
        ],
        stackHidesMore: false,
      },
      {
        item: 'Dosa',
        count: 2,
        grams: 240,
        low: 200,
        high: 280,
        kcalPer100g: 168,
        proteinPer100g: 3.9,
        carbsPer100g: 29,
        fatPer100g: 3.7,
        confidence: 'high',
        box_2d: [100, 520, 480, 900],
        pieces: [[120, 540, 460, 880]],
        stackHidesMore: false,
      },
      {
        item: 'Chapati',
        count: 5,
        grams: 200,
        low: 160,
        high: 240,
        kcalPer100g: 300,
        proteinPer100g: 9,
        carbsPer100g: 55,
        fatPer100g: 4,
        confidence: 'high',
        box_2d: [700, 100, 950, 350],
        pieces: [
          [710, 110, 820, 220],
          [760, 160, 880, 280],
        ],
        stackHidesMore: true,
      },
    ],
  };

  const validated = validatePortionOutput(parsed);
  const byName = Object.fromEntries(validated.map((it) => [it.item, it]));

  assert.equal(byName['Aloo Paratha'].count, 2);
  assert.equal(byName['Aloo Paratha'].pieceBoxCount, 2);
  assert.equal(byName['Aloo Paratha'].grams, 300);

  assert.equal(byName['Idli'].count, 2);
  assert.equal(byName['Idli'].pieceBoxCount, 2);

  assert.equal(byName['Vada'].count, 1);
  assert.equal(byName['Vada'].pieceBoxCount, 1);

  assert.equal(byName['Dosa'].count, 1);
  assert.equal(byName['Dosa'].pieceBoxCount, 1);

  // Stacked food: at most boxes + 1, confidence capped at medium
  assert.equal(byName['Chapati'].count, 3);
  assert.equal(byName['Chapati'].confidence, 'medium');
  assert.equal(byName['Chapati'].pieceBoxCount, 2);

  // reconcileCountAndGrams must NOT bump folded dosa back up to 2 even with 2x grams
  const dosaCalc = calculateItemNutrition({
    ...byName['Dosa'],
    grams: 240,
  });
  assert.equal(dosaCalc.count, 1);
  assert.equal(dosaCalc.pieceBoxCount, 1);

  const rec = reconcileCountAndGrams(
    { item: 'Dosa', count: 1, grams: 240, low: 200, high: 280, confidence: 'high', pieceBoxCount: 1 },
    { unit: 'pieces', gramsPerUnit: 100 }
  );
  assert.equal(rec.count, 1);
  assert.equal(rec.grams, 100);
});

test('Item 1: analyzeTrayPhoto uses lower count when quick & careful disagree without separate boxes', async () => {
  const resultNoBoxes = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG_BUFFER,
    mimeType: 'image/jpeg',
    analyzer: {
      findFood: async () => JSON.stringify({
        items: [{ item: 'Aloo Paratha', count: 2, confidence: 'high', box_2d: [100, 100, 500, 500] }],
      }),
      estimatePortions: async () => JSON.stringify({
        items: [{
          item: 'Aloo Paratha',
          count: 2,
          grams: 140,
          low: 120,
          high: 160,
          kcalPer100g: 260,
          proteinPer100g: 6,
          carbsPer100g: 36,
          fatPer100g: 10,
          confidence: 'high',
          box_2d: [100, 100, 500, 500],
        }],
      }),
      readPhotoCareful: async () => {
        await new Promise((r) => setTimeout(r, 30));
        return JSON.stringify({
          scan: { trayCompartments: 'parathas', besideTheTray: 'none' },
          items: [{
            appearance: 'stuffed flatbread',
            item: 'Aloo Paratha',
            count: 3,
            grams: 210,
            low: 180,
            high: 240,
            kcalPer100g: 260,
            proteinPer100g: 6,
            carbsPer100g: 36,
            fatPer100g: 10,
            confidence: 'high',
            box_2d: [100, 100, 500, 500],
          }],
        });
      },
    },
  });

  assert.equal(resultNoBoxes.items[0].count, 2);
  assert.equal(resultNoBoxes.totals.kcal, resultNoBoxes.items[0].kcal);

  // Now careful has 3 separate non-overlapping piece boxes -> keeps 3
  const resultWithBoxes = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG_BUFFER,
    mimeType: 'image/jpeg',
    analyzer: {
      findFood: async () => JSON.stringify({
        items: [{ item: 'Idli', count: 2, confidence: 'high', box_2d: [100, 100, 500, 600] }],
      }),
      estimatePortions: async () => JSON.stringify({
        items: [{
          item: 'Idli',
          count: 2,
          grams: 100,
          low: 80,
          high: 120,
          kcalPer100g: 146,
          proteinPer100g: 4,
          carbsPer100g: 30,
          fatPer100g: 0.4,
          confidence: 'high',
          box_2d: [100, 100, 500, 600],
        }],
      }),
      readPhotoCareful: async () => {
        await new Promise((r) => setTimeout(r, 30));
        return JSON.stringify({
          scan: { trayCompartments: 'idlis', besideTheTray: 'none' },
          items: [{
            appearance: 'three white steamed cakes',
            item: 'Idli',
            count: 3,
            grams: 150,
            low: 120,
            high: 180,
            kcalPer100g: 146,
            proteinPer100g: 4,
            carbsPer100g: 30,
            fatPer100g: 0.4,
            confidence: 'high',
            box_2d: [100, 100, 500, 600],
            pieces: [
              [120, 120, 260, 260],
              [120, 280, 260, 420],
              [120, 440, 260, 580],
            ],
            stackHidesMore: false,
          }],
        });
      },
    },
  });

  assert.equal(resultWithBoxes.items[0].count, 3);
  assert.equal(resultWithBoxes.items[0].pieceBoxCount, 3);
});

// ── ITEM 2: 5 AM day boundary (server command side) ─────────────────────────

test('Item 2: cleanDay maps tonight -> today and POST /api/command forces what_is_left for today amounts', async () => {
  assert.equal(cleanDay('tonight'), 'today');
  assert.equal(cleanDay('aaj raat'), 'today');

  const fakeAiClient = {
    models: {
      generateContent: async () => ({
        candidates: [{
          content: {
            parts: [{
              functionCall: {
                name: 'data_answer',
                args: { heading: 'Protein left', text: 'You have 82 g protein left.' },
              },
            }],
          },
        }],
      }),
    },
  };

  const { server, baseUrl } = await makeFakeServer({ aiClient: fakeAiClient });
  try {
    const res = await fetch(`${baseUrl}/api/command`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': 'test-device-1' },
      body: JSON.stringify({
        text: 'how much protein is left',
        context: { day: '2026-04-12', time: '00:20' },
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const hasWhatIsLeft = Array.isArray(body.actions) && body.actions.some((a) => a.type === 'what_is_left');
    assert.equal(hasWhatIsLeft, true, `expected what_is_left action, got ${JSON.stringify(body)}`);
  } finally {
    await closeServer(server);
  }
});

// ── ITEM 3: Unknown brand matching ──────────────────────────────────────────

test('Item 3: doesBrandMatchProduct handles spelling typos and rejects mismatched brands', () => {
  assert.equal(doesBrandMatchProduct('Haldiram', { brand: "Haldiram's", name: 'Classic Salted Chips' }), true);
  assert.equal(doesBrandMatchProduct('Britania', { brand: 'Britannia', name: 'Marie Gold' }), true);
  assert.equal(doesBrandMatchProduct('TestCo', { brand: "Haldiram's", name: 'Masala Chips' }), false);
  assert.equal(doesBrandMatchProduct('TestCo', { brand: "Lay's", name: 'Classic Chips' }), false);

  const extracted = extractLeadingUnknownBrand('TestCo Masala Chips');
  assert.ok(extracted);
  assert.equal(extracted.brand.toLowerCase(), 'testco');
});

test('Item 3: readPacketPhotoCombined & resolveProduct do not turn TestCo Masala Chips into Haldiram Chips', async () => {
  const haldiramRow = {
    id: 'local:haldiram-chips',
    name: 'Masala Chips',
    brand: "Haldiram's",
    displayName: "Haldiram's Masala Chips",
    category: 'chips',
    india: true,
    per100g: { kcal: 540, protein: 6.5, carbs: 55, fat: 33 },
    unit: 'packet',
    gramsPerUnit: 50,
    packGrams: 50,
    packSizesG: [25, 50],
    allergens: [],
    allergensKnown: false,
    nutritionSource: 'typical-value',
  };
  const db = makeMockProductsDb([haldiramRow]);
  const fakeAi = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          name: 'Masala Chips',
          brand: 'TestCo',
          category: 'chips',
          barcodeDigits: null,
          netQuantityText: '50 g',
          packGrams: 50,
          servingGrams: null,
          nutritionBasis: 'none',
          kcal: null,
          protein: null,
          carbs: null,
          fat: null,
          allergens: [],
          allergensListed: false,
        }),
      }),
    },
  };

  const resolver = createProductResolver({ productsDb: db, aiClient: fakeAi });
  const packetRes = await resolver.readPacketPhotoCombined({
    imageBuffer: TINY_JPEG_BUFFER,
    mimeType: 'image/jpeg',
  });
  assert.equal(packetRes.brandMismatch, true);
  assert.equal(packetRes.needsBrandChoice, true);
  assert.equal(packetRes.questionPrompt, 'Which one?');
  assert.equal(packetRes.photoActionLabel, 'Photograph the nutrition table');
  assert.equal(packetRes.nutritionSource, 'typical-value');
  assert.match(packetRes.product.displayName, /TestCo/i);
  assert.equal(packetRes.candidates.length, 1);
  assert.match(packetRes.candidates[0].displayName, /Haldiram/i);

  const resolveRes = await resolver.resolveProduct({
    query: 'TestCo Masala Chips',
    allowGemini: false,
  });
  assert.equal(resolveRes.brandMismatch, true);
  assert.equal(resolveRes.needsBrandChoice, true);
  assert.equal(resolveRes.questionPrompt, 'Which one?');
  assert.equal(resolveRes.photoActionLabel, 'Photograph the nutrition table');
  assert.match(resolveRes.product.displayName, /TestCo/i);
  assert.equal(resolveRes.nutritionSource, 'typical-value');
});

// ── ITEM 4: Non-food and gibberish rejection ────────────────────────────────

test('Item 4: estimateProductAndShape rejects petrol and zzqqxx while keeping rare real foods', async () => {
  const makeAiReturning = (payload) => ({
    models: {
      generateContent: async () => ({ text: JSON.stringify(payload) }),
    },
  });

  const petrol = await estimateProductAndShape({
    aiClient: makeAiReturning({ edible: 'no' }),
    query: 'petrol',
    includeShape: false,
  });
  assert.equal(petrol.edible, 'no');
  assert.equal(petrol.product, null);
  assert.equal(petrol.message, "Petrol isn't a food I can log.");

  const gibberish = await estimateProductAndShape({
    aiClient: makeAiReturning({ edible: 'cant_tell' }),
    query: 'zzqqxx',
    includeShape: false,
  });
  assert.equal(gibberish.edible, 'cant_tell');
  assert.equal(gibberish.product, null);
  assert.equal(gibberish.unknownTerm, 'zzqqxx');
  assert.equal(gibberish.message, "I don't know zzqqxx. What is it?");

  for (const rareFood of ['makhana ladoo', 'dragonfruit', 'thekua', 'litti chokha', 'phuchka', 'zunka bhakar']) {
    const res = await estimateProductAndShape({
      aiClient: makeAiReturning({
        edible: 'yes',
        name: rareFood,
        brand: null,
        category: 'snack',
        kcalPer100g: 250,
        proteinPer100g: 6,
        carbsPer100g: 38,
        fatPer100g: 8,
        unit: 'pieces',
        gramsPerUnit: 40,
        packGrams: null,
      }),
      query: rareFood,
      includeShape: false,
    });
    assert.ok(res && (res.product || res.per100g), `expected rare food "${rareFood}" to resolve`);
  }
});

test('Item 4: /api/log-text and /api/command never log petrol or zzqqxx', async () => {
  const aiClient = {
    models: {
      generateContent: async (req) => {
        const txt = JSON.stringify(req.contents || '');
        if (/petrol/i.test(txt)) {
          return { text: JSON.stringify({ edible: 'no' }) };
        }
        return { text: JSON.stringify({ edible: 'cant_tell' }) };
      },
    },
  };
  const productResolver = createProductResolver({ productsDb: makeMockProductsDb([]), aiClient });
  const analyzer = {
    parseHinglishMeal: async ({ text }) => JSON.stringify({
      items: [{
        item: text,
        count: 1,
        grams: 100,
        low: 80,
        high: 120,
        kcalPer100g: 463,
        proteinPer100g: 5,
        carbsPer100g: 40,
        fatPer100g: 30,
        confidence: 'low',
      }],
    }),
  };

  const { server, baseUrl } = await makeFakeServer({ aiClient, productResolver, analyzer });
  try {
    const rPetrol = await fetch(`${baseUrl}/api/log-text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': 'dev-4' },
      body: JSON.stringify({ text: 'petrol' }),
    });
    const bPetrol = await rPetrol.json();
    assert.equal(bPetrol.items.length, 0);
    assert.equal(bPetrol.edible, 'no');
    assert.equal(bPetrol.message, "Petrol isn't a food I can log.");

    const rGib = await fetch(`${baseUrl}/api/log-text`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': 'dev-4' },
      body: JSON.stringify({ text: 'zzqqxx' }),
    });
    const bGib = await rGib.json();
    assert.equal(bGib.items.length, 0);
    assert.equal(bGib.edible, 'cant_tell');
    assert.equal(bGib.message, "I don't know zzqqxx. What is it?");
  } finally {
    await closeServer(server);
  }
});

// ── ITEM 5: Main camera packet auto-handoff ─────────────────────────────────

test('Item 5: analyzeTrayPhoto hands off packet photo ONCE automatically and returns Check item', async () => {
  let packetCalls = 0;
  const result = await analyzeTrayPhoto({
    imageBuffer: TINY_JPEG_BUFFER,
    mimeType: 'image/jpeg',
    analyzer: {
      findFood: async () => JSON.stringify({ items: [], showsPacketOrLabel: true }),
      estimatePortions: async () => JSON.stringify({ items: [] }),
      readPhotoCareful: async () => JSON.stringify({
        scan: { trayCompartments: 'packet only', besideTheTray: 'none' },
        items: [],
        showsPacketOrLabel: true,
      }),
    },
    readPacketPhoto: async () => {
      packetCalls += 1;
      return {
        product: {
          id: 'packet:8901234567890',
          name: 'Oats Biscuit',
          brand: 'Sunfeast',
          displayName: 'Sunfeast Oats Biscuit',
          per100g: { kcal: 480, protein: 8, carbs: 64, fat: 21 },
          unit: 'packet',
          gramsPerUnit: 75,
          packGrams: 75,
          packSizesG: [75],
          allergens: ['wheat'],
          allergensKnown: true,
          nutritionSource: 'from-packet',
        },
        barcode: '8901234567890',
        nutritionSource: 'from-packet',
        needsConfirm: false,
        plausibilityWarning: null,
        candidates: [],
      };
    },
  });

  assert.equal(packetCalls, 1);
  assert.equal(result.fromPacketHandoff, true);
  assert.equal(result.showsPacketOrLabel, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].item, 'Sunfeast Oats Biscuit');
  assert.equal(result.items[0].nutritionSource, 'from-packet');
  assert.equal(result.items[0].kcal, 360);
});

// ── ITEM 6: Net weight / volume pack size + large bottle 250 ml ─────────────

test('Item 6: parseNetWeightOrVolume, readPacketPhoto, and inferUnitAndGrams handle 1 L & kg packs', async () => {
  assert.deepEqual(parseNetWeightOrVolume('Net volume: 1 L'), { amount: 1000, unit: 'ml', isLiquid: true });
  assert.deepEqual(parseNetWeightOrVolume('1 l'), { amount: 1000, unit: 'ml', isLiquid: true });
  assert.deepEqual(parseNetWeightOrVolume('1.5 kg'), { amount: 1500, unit: 'g', isLiquid: false });
  assert.deepEqual(parseNetWeightOrVolume('500 g'), { amount: 500, unit: 'g', isLiquid: false });
  assert.deepEqual(parseNetWeightOrVolume('250 ml'), { amount: 250, unit: 'ml', isLiquid: true });

  const inferred = inferUnitAndGrams({ name: 'Sprite', brand: 'Coca-Cola', category: 'cold_drink', pack_g: 1000 });
  assert.equal(inferred.packGrams, 1000);
  assert.equal(inferred.unit, 'glass');
  assert.equal(inferred.gramsPerUnit, 250);

  const fakeAi = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          name: 'Orange Juice',
          brand: 'Tropicana',
          category: 'juice',
          barcodeDigits: null,
          netQuantityText: 'Net volume: 1 L',
          packGrams: null,
          servingGrams: 200,
          nutritionBasis: 'per_100g',
          kcal: 45,
          protein: 0.7,
          carbs: 10.5,
          fat: 0.1,
          allergens: [],
          allergensListed: false,
        }),
      }),
    },
  };
  const read = await readPacketPhoto({ aiClient: fakeAi, imageBuffer: TINY_JPEG_BUFFER, mimeType: 'image/jpeg' });
  assert.equal(read.packGrams, 1000);
  assert.equal(read.isLiquid, true);

  const resolver = createProductResolver({ productsDb: makeMockProductsDb([]), aiClient: fakeAi });
  const combined = await resolver.readPacketPhotoCombined({ imageBuffer: TINY_JPEG_BUFFER, mimeType: 'image/jpeg' });
  assert.equal(combined.product.packGrams, 1000);
  assert.equal(combined.product.unit, 'glass');
  assert.equal(combined.product.gramsPerUnit, 250);
});
