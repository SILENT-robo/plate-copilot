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
    assert.equal(formatNaturalPortion(chosenLays), '1 small packet (45 g)');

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
