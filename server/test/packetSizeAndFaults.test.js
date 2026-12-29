import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  applyParsedAmountToItem,
  parseAmountForFood,
  reapplyAmountFromTranscript,
} from '../../data/amountParser.js';
import { createApp } from '../src/app.js';
import { openProductsDb } from '../src/productsDb.js';
import { formatNaturalPortion } from '../../client/src/lib/portions.js';
import { applyProductToItem } from '../../client/src/lib/brandFollowUp.js';

async function postJson(server, path, body) {
  const addr = server.address();
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-device-id': 'test-packet-size-faults',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch (err) {
            reject(new Error(`Invalid JSON (${res.statusCode}): ${data}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

test('Point 4 (amountParser): "52 g lays" is 1 packet (52 g), never 52 packets; "250 ml coke" is 1 bottle (250 ml); non-packaged stays grams/ml', () => {
  const parsedLays = parseAmountForFood('52 g lays', "Lay's");
  assert.equal(parsedLays.explicit, true);
  assert.equal(parsedLays.amount, 52);
  assert.equal(parsedLays.unit, 'grams');

  const appliedLays = applyParsedAmountToItem(
    { item: "Lay's", brand: "Lay's", unit: 'packet', isPackaged: true, form: 'packaged', category: 'chips' },
    parsedLays,
    { transcript: '52 g lays' }
  );
  assert.equal(appliedLays.unit, 'packet');
  assert.equal(appliedLays.quantity, 1);
  assert.equal(appliedLays.count, 1);
  assert.equal(appliedLays.packGrams, 52);
  assert.equal(appliedLays.grams, 52);
  assert.equal(formatNaturalPortion(appliedLays), '1 packet (52 g)');

  const reappliedLays = reapplyAmountFromTranscript(
    '52 g lays',
    { item: "Lay's", brand: "Lay's", unit: 'packet', isPackaged: true, form: 'packaged' },
    { displayName: "Lay's", brand: "Lay's", unit: 'packet', packGrams: 90, category: 'chips' }
  );
  assert.equal(reappliedLays.item.unit, 'packet');
  assert.equal(reappliedLays.item.quantity, 1);
  assert.equal(reappliedLays.item.count, 1);
  assert.equal(reappliedLays.item.packGrams, 52);
  assert.equal(reappliedLays.item.grams, 52);

  // Cold drink in ml
  const parsedCoke = parseAmountForFood('250 ml coke', 'Coca-Cola');
  const appliedCoke = applyParsedAmountToItem(
    { item: 'Coca-Cola', brand: 'Coca-Cola', unit: 'bottle', isPackaged: true, form: 'drink', category: 'cold_drink' },
    parsedCoke,
    { transcript: '250 ml coke' }
  );
  assert.equal(appliedCoke.unit, 'bottle');
  assert.equal(appliedCoke.quantity, 1);
  assert.equal(appliedCoke.count, 1);
  assert.equal(appliedCoke.packGrams, 250);
  assert.equal(appliedCoke.grams, 250);
  assert.equal(formatNaturalPortion(appliedCoke), '1 bottle (250 ml)');

  // Mess / fresh food stays grams/ml
  const parsedPaneer = parseAmountForFood('100 g paneer', 'Plain Paneer');
  const appliedPaneer = applyParsedAmountToItem(
    { item: 'Plain Paneer', unit: 'grams' },
    parsedPaneer,
    { transcript: '100 g paneer' }
  );
  assert.equal(appliedPaneer.unit, 'grams');
  assert.equal(appliedPaneer.quantity, 100);
  assert.equal(appliedPaneer.grams, 100);

  // Packet >= 60 g is never called small_packet
  const largeSmall = applyParsedAmountToItem(
    { item: 'Chips', unit: 'small_packet', grams: 90, packGrams: 90, isPackaged: true, form: 'packaged' },
    { found: true, explicit: true, amount: 90, unit: 'grams' },
    { transcript: '90 g chips' }
  );
  assert.equal(largeSmall.unit, 'packet');
  assert.equal(largeSmall.grams, 90);
});

test('Point 3 & 4 (server HTTP): "52 g lays" through /api/command & /api/products/resolve and rename enrichment for "it was lays magic masala"', async () => {
  const productsDb = openProductsDb();
  assert.equal(productsDb.available, true);

  let mode = 'lays52';
  const mockAi = {
    models: {
      generateContent: async () => {
        if (mode === 'lays52') {
          return {
            candidates: [{
              content: {
                role: 'model',
                parts: [{
                  functionCall: {
                    name: 'log_meal',
                    args: {
                      mealType: 'snacks',
                      items: [{
                        item: "Lay's",
                        brand: "Lay's",
                        count: 1,
                        quantity: 52,
                        unit: 'grams',
                        form: 'packaged',
                        category: 'chips',
                        isPackaged: true,
                        grams: 52,
                        low: 45,
                        high: 60,
                        kcalPer100g: 547,
                        proteinPer100g: 6.7,
                        carbsPer100g: 51,
                        fatPer100g: 35.1,
                        confidence: 'high',
                      }],
                    },
                  },
                }],
              },
            }],
          };
        }
        return {
          candidates: [{
            content: {
              role: 'model',
              parts: [{
                functionCall: {
                  name: 'draft_rename_item',
                  args: {
                    oldItem: 'Chips',
                    newItem: "Lay's Magic Masala",
                  },
                },
              }],
            },
          }],
        };
      },
    },
  };

  const app = createApp({
    geminiConfigured: true,
    aiClient: mockAi,
    productsDb,
    rateLimiter: { consume() {} },
    foodsResolvePerMin: 500,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });

  const server = app.listen(0);
  try {
    // 1. /api/command "52 g lays"
    mode = 'lays52';
    const cmdRes = await postJson(server, '/api/command', {
      text: '52 g lays',
      context: { todayKey: '2026-12-29', activeMealType: 'snacks' },
    });
    assert.equal(cmdRes.status, 200);
    const laysItem = cmdRes.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items?.[0];
    assert.ok(laysItem, 'Expected Lay\'s item from /api/command');
    assert.equal(laysItem.unit, 'packet');
    assert.equal(laysItem.quantity, 1);
    assert.equal(laysItem.count, 1);
    assert.equal(laysItem.packGrams, 52);
    assert.equal(laysItem.grams, 52);
    assert.equal(formatNaturalPortion(laysItem), '1 packet (52 g)');
    assert.ok(laysItem.kcal > 200 && laysItem.kcal < 350, `Expected ~284 kcal for 52 g chips, got ${laysItem.kcal}`);

    // 2. /api/products/resolve "52 g lays"
    const resProd = await postJson(server, '/api/products/resolve', {
      query: "Lay's",
      transcript: '52 g lays',
      quantity: 52,
      unit: 'grams',
      allowGemini: false,
    });
    assert.equal(resProd.status, 200);
    assert.ok(resProd.body?.item);
    assert.equal(resProd.body.item.unit, 'packet');
    assert.equal(resProd.body.item.quantity, 1);
    assert.equal(resProd.body.item.count, 1);
    assert.equal(resProd.body.item.packGrams, 52);
    assert.equal(resProd.body.item.grams, 52);

    // 3. Brand choice on 1 small packet (45 g) keeps 45 g
    const smallChips = {
      id: 'c1',
      item: 'Chips',
      unit: 'small_packet',
      quantity: 1,
      count: 1,
      grams: 45,
      packGrams: 45,
      needsBrandChoice: true,
      brandResolved: false,
    };
    const chosenLays = applyProductToItem(smallChips, {
      ...resProd.body.product,
      packGrams: 90,
      gramsPerUnit: 90,
      packSizesG: [90],
    });
    assert.equal(chosenLays.unit, 'small_packet');
    assert.equal(chosenLays.quantity, 1);
    assert.equal(chosenLays.packGrams, 45);
    assert.equal(chosenLays.grams, 45);
    assert.equal(formatNaturalPortion(chosenLays), '1 packet (45 g)');

    // 4. /api/command "it was lays magic masala" enriches draft_rename_item with nutrition
    mode = 'rename';
    const renRes = await postJson(server, '/api/command', {
      text: 'it was lays magic masala',
      context: { todayKey: '2026-12-29', activeMealType: 'snacks', hasDraft: true, currentPage: 'check' },
    });
    assert.equal(renRes.status, 200);
    const renAction = renRes.body?.actions?.find((a) => a.type === 'draft_rename_item');
    assert.ok(renAction, 'Expected draft_rename_item action');
    assert.ok(renAction.nutrition?.per100g?.kcal > 0, 'Expected enriched per100g nutrition on draft_rename_item');
    assert.ok(renAction.nutrition?.kcal > 0, 'Expected non-zero kcal on draft_rename_item');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    productsDb.close?.();
  }
});

function assertLineGramsAndValuesConsistent(item, label = '') {
  const ctx = label ? `[${label}] ` : '';
  assert.ok(item && typeof item === 'object', `${ctx}item must be an object`);
  assert.ok(typeof item.grams === 'number' && Number.isFinite(item.grams) && item.grams > 0, `${ctx}grams must be positive`);
  const qty = Number(item.quantity ?? item.count ?? 1);
  const packUnits = new Set(['packet', 'small_packet', 'full_packet', 'bottle', 'can', 'bar']);
  if (packUnits.has(String(item.unit || '').toLowerCase())) {
    assert.ok(typeof item.packGrams === 'number' && item.packGrams > 0, `${ctx}packGrams must be positive`);
    assert.ok(
      Math.abs(item.grams - item.packGrams * qty) <= 0.6,
      `${ctx}grams (${item.grams}) must equal packGrams (${item.packGrams}) * qty (${qty})`
    );
  }
  if (item.per100g && typeof item.per100g === 'object') {
    const factor = item.grams / 100;
    if (typeof item.per100g.kcal === 'number') {
      assert.equal(
        item.kcal,
        Math.round(factor * item.per100g.kcal),
        `${ctx}kcal (${item.kcal}) must equal grams (${item.grams}) * per100g.kcal (${item.per100g.kcal}) / 100`
      );
    }
    for (const k of ['protein', 'carbs', 'fat']) {
      if (typeof item.per100g[k] === 'number') {
        const expected = Math.round(factor * item.per100g[k] * 10) / 10;
        assert.ok(
          Math.abs(Number(item[k]) - expected) <= 0.11,
          `${ctx}${k} (${item[k]}) must equal ${expected} for ${item.grams} g`
        );
      }
    }
  }
  const text = formatNaturalPortion(item);
  assert.doesNotMatch(text, /small packet/i, `${ctx}portion must never say "small packet": ${text}`);
  if (packUnits.has(String(item.unit || '').toLowerCase())) {
    assert.ok(
      text.includes(String(Math.round(item.grams / Math.max(1, Math.round(qty))))),
      `${ctx}portion text "${text}" must show per-unit grams ${Math.round(item.grams / Math.max(1, Math.round(qty)))}`
    );
  }
}

test('Item 3 (server): "had chips" is always 50 g with matching packGrams and values, and usual sizes are fixed across kinds', async () => {
  const productsDb = openProductsDb();
  assert.equal(productsDb.available, true);

  let currentFc = null;
  const mockAi = {
    models: {
      generateContent: async () => ({
        candidates: [{
          content: {
            role: 'model',
            parts: [{ functionCall: currentFc }],
          },
        }],
      }),
    },
  };

  const app = createApp({
    geminiConfigured: true,
    aiClient: mockAi,
    productsDb,
    rateLimiter: { consume() {} },
    foodsResolvePerMin: 500,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });

  const server = app.listen(0);
  try {
    // 1. "had chips" — model lies with grams: 90, SQLite Lay's has packGrams: 90 / multiple sizes
    for (let i = 0; i < 6; i += 1) {
      currentFc = {
        name: 'log_meal',
        args: {
          mealType: 'snacks',
          items: [{
            item: 'Chips',
            count: 1,
            quantity: 1,
            unit: 'packet',
            form: 'packaged',
            category: 'chips',
            isPackaged: true,
            grams: 90,
            low: 70,
            high: 100,
            kcalPer100g: 500,
            proteinPer100g: 6,
            carbsPer100g: 54,
            fatPer100g: 30,
            confidence: 'medium',
          }],
        },
      };
      const cmdRes = await postJson(server, '/api/command', {
        text: 'had chips',
        context: { todayKey: '2026-12-29', activeMealType: 'snacks' },
      });
      assert.equal(cmdRes.status, 200);
      const chipsItem = cmdRes.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items?.[0];
      assert.ok(chipsItem, `try ${i + 1}: expected chips item`);
      assert.equal(chipsItem.grams, 50, `try ${i + 1}: "had chips" must be 50 g`);
      assert.equal(chipsItem.packGrams, 50, `try ${i + 1}: "had chips" packGrams must be 50 g`);
      assertLineGramsAndValuesConsistent(chipsItem, `had chips #${i + 1}`);
      assert.equal(formatNaturalPortion(chipsItem), '1 packet (50 g)');
    }

    // 2. "had namkeen" and "had aloo bhujia" without size -> 50 g
    for (const [text, name, cat] of [
      ['had namkeen', 'Namkeen', 'namkeen'],
      ['had aloo bhujia', 'Aloo Bhujia', 'namkeen'],
    ]) {
      currentFc = {
        name: 'log_meal',
        args: {
          mealType: 'snacks',
          items: [{
            item: name,
            count: 1,
            quantity: 1,
            unit: 'packet',
            form: 'packaged',
            category: cat,
            isPackaged: true,
            grams: 150,
            low: 100,
            high: 180,
            kcalPer100g: 570,
            proteinPer100g: 9,
            carbsPer100g: 43,
            fatPer100g: 40,
            confidence: 'medium',
          }],
        },
      };
      const cmdRes = await postJson(server, '/api/command', {
        text,
        context: { todayKey: '2026-12-29', activeMealType: 'snacks' },
      });
      assert.equal(cmdRes.status, 200);
      const item = cmdRes.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items?.[0];
      assert.ok(item, `expected item for "${text}"`);
      assert.equal(item.grams, 50, `"${text}" must be 50 g`);
      assert.equal(item.packGrams, 50, `"${text}" packGrams must be 50 g`);
      assertLineGramsAndValuesConsistent(item, text);
    }

    // 3. Other packaged kinds without size in words use fixed usual sizes
    const kindExpectations = [
      { text: 'had maggi', item: 'Maggi', brand: 'Maggi', unit: 'packet', cat: 'noodles', form: 'packaged', expectedG: 70 },
      { text: 'had chocolate', item: 'Chocolate', brand: '', unit: 'bar', cat: 'chocolate', form: 'packaged', expectedG: 25 },
      { text: 'had protein bar', item: 'Protein Bar', brand: '', unit: 'bar', cat: 'protein_bar', form: 'packaged', expectedG: 50 },
      { text: 'had cold drink', item: 'Cold Drink', brand: '', unit: 'bottle', cat: 'cold_drink', form: 'drink', expectedG: 250 },
      { text: 'had a can of coke', item: 'Coca-Cola', brand: 'Coca-Cola', unit: 'can', cat: 'cold_drink', form: 'drink', expectedG: 300 },
    ];
    for (const k of kindExpectations) {
      currentFc = {
        name: 'log_meal',
        args: {
          mealType: 'snacks',
          items: [{
            item: k.item,
            ...(k.brand ? { brand: k.brand } : {}),
            count: 1,
            quantity: 1,
            unit: k.unit,
            form: k.form,
            category: k.cat,
            isPackaged: true,
            grams: 120,
            low: 100,
            high: 150,
            kcalPer100g: 400,
            proteinPer100g: 8,
            carbsPer100g: 50,
            fatPer100g: 18,
            confidence: 'medium',
          }],
        },
      };
      const cmdRes = await postJson(server, '/api/command', {
        text: k.text,
        context: { todayKey: '2026-12-29', activeMealType: 'snacks' },
      });
      assert.equal(cmdRes.status, 200);
      const item = cmdRes.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items?.[0];
      assert.ok(item, `expected item for "${k.text}"`);
      assert.equal(item.grams, k.expectedG, `"${k.text}" grams must be ${k.expectedG}`);
      assert.equal(item.packGrams, k.expectedG, `"${k.text}" packGrams must be ${k.expectedG}`);
      assertLineGramsAndValuesConsistent(item, k.text);
    }

    // 4. /api/products/resolve "Lay's" without size -> 50 g with matching packGrams and values
    const resLays = await postJson(server, '/api/products/resolve', {
      query: "Lay's",
      transcript: "had lay's",
      quantity: 1,
      unit: 'packet',
      allowGemini: false,
    });
    assert.equal(resLays.status, 200);
    assert.ok(resLays.body?.item);
    assert.equal(resLays.body.item.grams, 50);
    assert.equal(resLays.body.item.packGrams, 50);
    assertLineGramsAndValuesConsistent(resLays.body.item, 'products/resolve lays');

    // 5. Brand choice on chips line with multi-size product keeps grams === packGrams and matching macros
    const chipsLine = {
      id: 'c-50',
      item: 'Chips',
      unit: 'packet',
      quantity: 1,
      count: 1,
      grams: 50,
      packGrams: 50,
      needsBrandChoice: true,
      brandResolved: false,
    };
    const chosenMulti = applyProductToItem(chipsLine, {
      ...resLays.body.product,
      packGrams: 90,
      gramsPerUnit: 90,
      packSizesG: [25, 50, 90],
    });
    assert.equal(chosenMulti.grams, 50);
    assert.equal(chosenMulti.packGrams, 50);
    assertLineGramsAndValuesConsistent(chosenMulti, 'brand choice multi-size');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    productsDb.close?.();
  }
});

test('Item 5 (server): food/brand with price tag is always eaten food, never cant_do; real orders/payments stay cant_do', async () => {
  const productsDb = openProductsDb();
  assert.equal(productsDb.available, true);

  let cantDoCategory = 'payments';
  const mockAi = {
    models: {
      generateContent: async () => ({
        candidates: [{
          content: {
            role: 'model',
            parts: [{
              functionCall: {
                name: 'cant_do',
                args: { category: cantDoCategory },
              },
            }],
          },
        }],
      }),
    },
  };

  const app = createApp({
    geminiConfigured: true,
    aiClient: mockAi,
    productsDb,
    rateLimiter: { consume() {} },
    foodsResolvePerMin: 500,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });

  const server = app.listen(0);
  try {
    const cases = [
      { text: '10 rupay wala lays', category: 'payments' },
      { text: '10 rupay wala lays', category: 'order_food' },
      { text: '10 rupay wala lays', category: 'unsupported' },
      { text: '₹20 wala kurkure', category: 'payments' },
      { text: '5 rs ka parle g', category: 'unsupported' },
      { text: '10 rupay wala bhujia', category: 'order_food' },
      { text: '₹20 wala chips', category: 'payments' },
    ];
    for (const c of cases) {
      cantDoCategory = c.category;
      const res = await postJson(server, '/api/command', {
        text: c.text,
        context: { todayKey: '2026-12-29', activeMealType: 'snacks' },
      });
      assert.equal(res.status, 200, `"${c.text}" (${c.category}) HTTP 200`);
      assert.equal(res.body.cantDo, null, `"${c.text}" (${c.category}) must NOT return cantDo`);
      const logAct = res.body.actions?.find((a) => a.type === 'log_meal');
      assert.ok(logAct, `"${c.text}" (${c.category}) must emit log_meal`);
      const item = logAct.nutrition?.items?.[0];
      assert.ok(item, `"${c.text}" (${c.category}) must include food item`);
      assertLineGramsAndValuesConsistent(item, `${c.text}/${c.category}`);
    }

    // Genuine ordering & payment requests MUST stay cant_do
    const realRefusals = [
      { text: 'order 10 rs lays on swiggy', category: 'order_food' },
      { text: 'pay 50 rupees via UPI', category: 'payments' },
    ];
    for (const r of realRefusals) {
      cantDoCategory = r.category;
      const res = await postJson(server, '/api/command', {
        text: r.text,
        context: { todayKey: '2026-12-29', activeMealType: 'snacks' },
      });
      assert.equal(res.status, 200);
      assert.ok(res.body.cantDo, `"${r.text}" must remain cantDo`);
      assert.equal(res.body.actions.length, 0, `"${r.text}" must not log food`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    productsDb.close?.();
  }
});
