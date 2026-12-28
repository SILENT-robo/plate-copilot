import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { openProductsDb } from '../src/productsDb.js';
import { shouldAskWhichBrand } from '../../client/src/lib/brandFollowUp.js';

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
          'x-device-id': 'test-brand-ask',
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

test('generic packaged category with NO brand in user words ALWAYS asks which brand, even if model guesses a brand', async () => {
  const productsDb = openProductsDb();
  assert.equal(productsDb.available, true);

  let caseConfig = null;
  const mockAi = {
    models: {
      generateContent: async () => ({
        candidates: [{
          content: {
            role: 'model',
            parts: [{
              functionCall: {
                name: 'log_meal',
                args: {
                  mealType: 'snacks',
                  items: [{
                    item: caseConfig.modelItem,
                    brand: caseConfig.modelBrand,
                    count: 1,
                    quantity: 1,
                    unit: caseConfig.unit,
                    form: caseConfig.form,
                    category: caseConfig.category,
                    isPackaged: true,
                    grams: 50,
                    low: 40,
                    high: 60,
                    kcalPer100g: 530,
                    proteinPer100g: 6.5,
                    carbsPer100g: 52,
                    fatPer100g: 33,
                    confidence: 'high',
                  }],
                },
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
    const genericCases = [
      { text: 'had a packet of chips', modelItem: "Lay's Classic Salted", modelBrand: "Lay's", unit: 'packet', form: 'packaged', category: 'chips' },
      { text: 'had 2 biscuits', modelItem: 'Parle-G', modelBrand: 'Parle', unit: 'pieces', form: 'packaged', category: 'biscuits' },
      { text: 'ate a chocolate bar', modelItem: 'Cadbury Dairy Milk', modelBrand: 'Cadbury', unit: 'bar', form: 'packaged', category: 'chocolate' },
      { text: 'had a packet of namkeen', modelItem: "Haldiram's Aloo Bhujia", modelBrand: "Haldiram's", unit: 'packet', form: 'packaged', category: 'namkeen' },
      { text: 'drank a cold drink', modelItem: 'Coca-Cola', modelBrand: 'Coca-Cola', unit: 'bottle', form: 'drink', category: 'cold_drink' },
      { text: 'ate a packet of instant noodles', modelItem: 'Maggi', modelBrand: 'Maggi', unit: 'packet', form: 'packaged', category: 'noodles' },
    ];

    for (const tc of genericCases) {
      caseConfig = tc;
      const res = await postJson(server, '/api/command', {
        text: tc.text,
        context: { todayKey: '2026-12-28', activeMealType: 'snacks' },
      });
      assert.equal(res.status, 200);
      const item = res.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items?.[0];
      assert.ok(item, `Missing item for "${tc.text}"`);
      assert.equal(item.needsBrandChoice, true, `"${tc.text}" MUST set needsBrandChoice=true even when model guessed "${tc.modelItem}"`);
      assert.equal(item.brandResolved, false, `"${tc.text}" must not mark brandResolved=true`);
      assert.equal(shouldAskWhichBrand(item), true, `shouldAskWhichBrand MUST return true for "${tc.text}"`);
    }

    // Negative test: user explicitly named the brand -> must NOT ask!
    caseConfig = {
      text: 'had a packet of lays',
      modelItem: "Lay's Classic Salted",
      modelBrand: "Lay's",
      unit: 'packet',
      form: 'packaged',
      category: 'chips',
    };
    const namedRes = await postJson(server, '/api/command', {
      text: caseConfig.text,
      context: { todayKey: '2026-12-28', activeMealType: 'snacks' },
    });
    const namedItem = namedRes.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items?.[0];
    assert.ok(namedItem);
    assert.equal(namedItem.needsBrandChoice, false, 'Named brand "lays" must NOT ask which brand');
    assert.equal(shouldAskWhichBrand(namedItem), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    productsDb.close?.();
  }
});
