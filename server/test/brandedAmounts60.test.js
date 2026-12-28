import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { openProductsDb } from '../src/productsDb.js';
import { applyProductToItem } from '../../client/src/lib/brandFollowUp.js';

/**
 * 60 sentences with branded/packaged foods in English, Hinglish, and Devanagari.
 * Every sentence has an explicit number > 1 (or 1 where noted for "1 5 star" check).
 * Run through:
 *  1) real Express POST /api/command with real data/products.sqlite.gz
 *  2) real Express POST /api/products/resolve
 *  3) brand choice re-application (applyProductToItem)
 */
const BRAND_CASES = [
  // English (22 sentences)
  { text: 'had 4 parle g biscuits', expectedQty: 4, modelItem: 'Biscuit', modelBrand: 'Parle-G', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'had 3 good day cashew cookies', expectedQty: 3, modelItem: 'Good Day Cashew Cookies', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'ate 2 hide and seek', expectedQty: 2, modelItem: 'Hide & Seek', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'had 4 parle g', expectedQty: 4, modelItem: 'Parle-G', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'ate 2 50-50', expectedQty: 2, modelItem: '50-50 Biscuit', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'had 1 5 star', expectedQty: 1, modelItem: '5 Star', modelBrand: 'Cadbury', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: 'had 2 5 star', expectedQty: 2, modelItem: '5 Star', modelBrand: 'Cadbury', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: 'drank 3 7up cans', expectedQty: 3, modelItem: '7Up', modelBrand: '7Up', unit: 'can', category: 'cold_drink', isPackaged: true, form: 'drink' },
  { text: 'ate 2 kitkat', expectedQty: 2, modelItem: 'KitKat', modelBrand: 'Nestle', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: 'had 5 marie gold biscuits', expectedQty: 5, modelItem: 'Marie Gold', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'ate 3 oreo cookies', expectedQty: 3, modelItem: 'Oreo', modelBrand: 'Cadbury', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'had 2 dairy milk', expectedQty: 2, modelItem: 'Dairy Milk', modelBrand: 'Cadbury', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: 'ate 4 monaco biscuits', expectedQty: 4, modelItem: 'Monaco', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'had 2 maggi packets', expectedQty: 2, modelItem: 'Maggi', modelBrand: 'Maggi', unit: 'packet', category: 'noodles', isPackaged: true, form: 'packaged' },
  { text: 'ate 3 lays packets', expectedQty: 3, modelItem: "Lay's", modelBrand: "Lay's", unit: 'packet', category: 'chips', isPackaged: true, form: 'packaged' },
  { text: 'had 2 kurkure packets', expectedQty: 2, modelItem: 'Kurkure', modelBrand: 'Kurkure', unit: 'packet', category: 'chips', isPackaged: true, form: 'packaged' },
  { text: 'ate 4 dark fantasy biscuits', expectedQty: 4, modelItem: 'Dark Fantasy', modelBrand: 'Sunfeast', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'had 3 bourbon biscuits', expectedQty: 3, modelItem: 'Bourbon', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'ate 2 jim jam biscuits', expectedQty: 2, modelItem: 'Jim Jam', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'had 4 krackjack biscuits', expectedQty: 4, modelItem: 'Krackjack', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'drank 2 thums up bottles', expectedQty: 2, modelItem: 'Thums Up', modelBrand: 'Thums Up', unit: 'bottle', category: 'cold_drink', isPackaged: true, form: 'drink' },
  { text: 'drank 3 sprite cans', expectedQty: 3, modelItem: 'Sprite', modelBrand: 'Sprite', unit: 'can', category: 'cold_drink', isPackaged: true, form: 'drink' },

  // Hinglish (20 sentences)
  { text: '4 parle g biscuit khaye', expectedQty: 4, modelItem: 'Biscuit', modelBrand: 'Parle-G', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'maine 3 good day khaye', expectedQty: 3, modelItem: 'Good Day', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 hide and seek biscuit khaye', expectedQty: 2, modelItem: 'Hide & Seek', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '3 7up can piye', expectedQty: 3, modelItem: '7Up', modelBrand: '7Up', unit: 'can', category: 'cold_drink', isPackaged: true, form: 'drink' },
  { text: '2 50-50 biscuit khaye', expectedQty: 2, modelItem: '50-50', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 kitkat khayi', expectedQty: 2, modelItem: 'KitKat', modelBrand: 'Nestle', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: '4 oreo biscuit khaye', expectedQty: 4, modelItem: 'Oreo', modelBrand: 'Cadbury', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 maggi packet banayi', expectedQty: 2, modelItem: 'Maggi', modelBrand: 'Maggi', unit: 'packet', category: 'noodles', isPackaged: true, form: 'packaged' },
  { text: '3 kurkure packet khaye', expectedQty: 3, modelItem: 'Kurkure', modelBrand: 'Kurkure', unit: 'packet', category: 'chips', isPackaged: true, form: 'packaged' },
  { text: '2 dairy milk khayi', expectedQty: 2, modelItem: 'Dairy Milk', modelBrand: 'Cadbury', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: '5 marie gold biscuit khaye', expectedQty: 5, modelItem: 'Marie Gold', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '4 bourbon biscuit khaye', expectedQty: 4, modelItem: 'Bourbon', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 frooti pi', expectedQty: 2, modelItem: 'Frooti', modelBrand: 'Frooti', unit: 'bottle', category: 'juice', isPackaged: true, form: 'drink' },
  { text: '3 lays packet khaye', expectedQty: 3, modelItem: "Lay's", modelBrand: "Lay's", unit: 'packet', category: 'chips', isPackaged: true, form: 'packaged' },
  { text: '2 thums up pi', expectedQty: 2, modelItem: 'Thums Up', modelBrand: 'Thums Up', unit: 'bottle', category: 'cold_drink', isPackaged: true, form: 'drink' },
  { text: '2 snickers khayi', expectedQty: 2, modelItem: 'Snickers', modelBrand: 'Snickers', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: '3 munch khayi', expectedQty: 3, modelItem: 'Munch', modelBrand: 'Nestle', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: '2 5 star khayi', expectedQty: 2, modelItem: '5 Star', modelBrand: 'Cadbury', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: 'do kit kat khayi', expectedQty: 2, modelItem: 'KitKat', modelBrand: 'Nestle', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: 'chaar parle g biscuit khaye', expectedQty: 4, modelItem: 'Parle-G', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },

  // Devanagari (18 sentences)
  { text: 'मैंने 4 पारले जी बिस्किट खाए', expectedQty: 4, modelItem: 'Parle-G', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '3 गुड डे बिस्कुट खाए', expectedQty: 3, modelItem: 'Good Day', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 हाइड एंड सीक खाए', expectedQty: 2, modelItem: 'Hide & Seek', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '4 पारले जी', expectedQty: 4, modelItem: 'Parle-G', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 50-50 बिस्किट खाए', expectedQty: 2, modelItem: '50-50', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 5 स्टार चॉकलेट खाई', expectedQty: 2, modelItem: '5 Star', modelBrand: 'Cadbury', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: '3 7 अप कैन पिए', expectedQty: 3, modelItem: '7Up', modelBrand: '7Up', unit: 'can', category: 'cold_drink', isPackaged: true, form: 'drink' },
  { text: '2 किटकैट खाई', expectedQty: 2, modelItem: 'KitKat', modelBrand: 'Nestle', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: '4 ओरियो बिस्किट खाए', expectedQty: 4, modelItem: 'Oreo', modelBrand: 'Cadbury', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '2 मैगी पैकेट खाए', expectedQty: 2, modelItem: 'Maggi', modelBrand: 'Maggi', unit: 'packet', category: 'noodles', isPackaged: true, form: 'packaged' },
  { text: '3 कुरकुरे पैकेट खाए', expectedQty: 3, modelItem: 'Kurkure', modelBrand: 'Kurkure', unit: 'packet', category: 'chips', isPackaged: true, form: 'packaged' },
  { text: '2 डेयरी मिल्क खाई', expectedQty: 2, modelItem: 'Dairy Milk', modelBrand: 'Cadbury', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: '5 मारी बिस्किट खाए', expectedQty: 5, modelItem: 'Marie Gold', modelBrand: 'Britannia', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: '3 लेस चिप्स पैकेट खाए', expectedQty: 3, modelItem: "Lay's", modelBrand: "Lay's", unit: 'packet', category: 'chips', isPackaged: true, form: 'packaged' },
  { text: '2 थम्स अप पी', expectedQty: 2, modelItem: 'Thums Up', modelBrand: 'Thums Up', unit: 'bottle', category: 'cold_drink', isPackaged: true, form: 'drink' },
  { text: 'चार पारले जी बिस्किट', expectedQty: 4, modelItem: 'Parle-G', modelBrand: 'Parle', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
  { text: 'दो किटकैट बार खाए', expectedQty: 2, modelItem: 'KitKat', modelBrand: 'Nestle', unit: 'bar', category: 'chocolate', isPackaged: true, form: 'packaged' },
  { text: 'तीन ओरियो बिस्कुट', expectedQty: 3, modelItem: 'Oreo', modelBrand: 'Cadbury', unit: 'pieces', category: 'biscuits', isPackaged: true, form: 'packaged' },
];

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
          'x-device-id': 'test-device-branded-60',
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

test('60 branded sentences keep user amount through /api/command, /api/products/resolve, and brand choice', async () => {
  assert.equal(BRAND_CASES.length, 60);

  const productsDb = openProductsDb();
  assert.equal(productsDb.available, true, 'Real data/products.sqlite.gz must be available');

  let currentCase = null;
  const mockAiClient = {
    models: {
      generateContent: async () => ({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'log_meal',
                    args: {
                      mealType: 'snacks',
                      items: [
                        {
                          item: currentCase.modelItem,
                          brand: currentCase.modelBrand,
                          count: 1,
                          quantity: 1,
                          unit: currentCase.unit,
                          category: currentCase.category,
                          form: currentCase.form,
                          isPackaged: currentCase.isPackaged,
                          grams: 20,
                          low: 16,
                          high: 24,
                          kcalPer100g: 451,
                          proteinPer100g: 6.7,
                          carbsPer100g: 78.2,
                          fatPer100g: 12.5,
                          confidence: 'high',
                        },
                      ],
                    },
                  },
                },
              ],
            },
          },
        ],
      }),
    },
  };

  const app = createApp({
    aiClient: mockAiClient,
    productsDb,
    geminiConfigured: true,
    foodsResolvePerMin: 500,
    rateLimiter: { consume() {} },
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });

  const server = app.listen(0);
  const failures = [];

  try {
    for (const tc of BRAND_CASES) {
      currentCase = tc;

      // 1. Through POST /api/command (real product DB, model lies with count: 1, quantity: 1)
      const cmdRes = await postJson(server, '/api/command', {
        text: tc.text,
        context: { todayKey: '2026-12-28', mealType: 'snacks' },
      });
      const logAction = cmdRes.body?.actions?.find((a) => a.type === 'log_meal');
      const item = logAction?.nutrition?.items?.[0];

      if (!item) {
        failures.push(`[command] "${tc.text}": missing item (status=${cmdRes.status}) body=${JSON.stringify(cmdRes.body).slice(0, 220)}`);
        continue;
      }
      const cmdQty = Number(item.quantity ?? item.count);
      if (cmdQty !== tc.expectedQty) {
        failures.push(
          `[command] "${tc.text}": expected qty ${tc.expectedQty}, got quantity=${item.quantity} count=${item.count} item="${item.item}" grams=${item.grams} kcal=${item.kcal}`
        );
      }

      // 2. Through POST /api/products/resolve directly with transcript
      const resolveRes = await postJson(server, '/api/products/resolve', {
        query: tc.modelItem,
        transcript: tc.text,
        quantity: 1,
        unit: tc.unit,
        allowGemini: false,
      });
      const rItem = resolveRes.body?.item;
      if (rItem) {
        const rQty = Number(rItem.quantity ?? rItem.count);
        if (rQty !== tc.expectedQty) {
          failures.push(
            `[resolve] "${tc.text}": expected qty ${tc.expectedQty}, got quantity=${rItem.quantity} count=${rItem.count} item="${rItem.item}"`
          );
        }
      }

      // 3. After choosing a brand on the check screen (applyProductToItem)
      const chosenProduct = resolveRes.body?.product || {
        id: 'test:chosen',
        name: tc.modelItem,
        displayName: tc.modelItem,
        brand: tc.modelBrand,
        unit: tc.unit,
        gramsPerUnit: tc.unit === 'packet' ? 50 : tc.unit === 'can' ? 300 : tc.unit === 'bottle' ? 250 : tc.unit === 'bar' ? 28 : 5.5,
        per100g: { kcal: 451, protein: 6.7, carbs: 78.2, fat: 12.5 },
        nutritionSource: 'open-food-facts',
      };
      const afterChoice = applyProductToItem(
        { ...item, sourceTranscript: tc.text },
        chosenProduct
      );
      const afterQty = Number(afterChoice.quantity ?? afterChoice.count);
      if (afterQty !== tc.expectedQty) {
        failures.push(
          `[brandChoice] "${tc.text}": expected qty ${tc.expectedQty}, got quantity=${afterChoice.quantity} count=${afterChoice.count}`
        );
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    productsDb.close?.();
  }

  assert.equal(failures.length, 0, `Failures (${failures.length}):\n${failures.join('\n')}`);
});
