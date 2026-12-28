import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import {
  applyParsedAmountToItem,
  extractMentionedFoodsFromText,
} from '../../data/amountParser.js';
import { getDefaultDishCatalog } from '../src/dishes.js';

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
          'x-device-id': 'test-missing-food',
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

test('extractMentionedFoodsFromText ignores non-food context phrases', () => {
  assert.equal(typeof extractMentionedFoodsFromText, 'function');
  const dishCatalog = getDefaultDishCatalog();

  const a = extractMentionedFoodsFromText('had 1 dosa with friends in the mess at night', { dishCatalog });
  assert.deepEqual(a.map((m) => m.name.toLowerCase()), ['dosa']);

  const b = extractMentionedFoodsFromText('2 idli after gym at hostel with roommate', { dishCatalog });
  assert.deepEqual(b.map((m) => m.name.toLowerCase()), ['idli']);

  const c = extractMentionedFoodsFromText('1 dosa with 2 chutney', { dishCatalog });
  assert.equal(c.length, 2);
  assert.equal(c[0].name.toLowerCase(), 'dosa');
  assert.equal(c[0].amount, 1);
  assert.equal(c[1].name.toLowerCase(), 'chutney');
  assert.equal(c[1].amount, 2);
});

test('missing dosa in "1 dosa with 2 chutney" is recovered from dish table with user amount', async () => {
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
                  mealType: 'breakfast',
                  items: [{
                    item: 'Coconut Chutney',
                    count: 2,
                    quantity: 2,
                    unit: 'tablespoon',
                    grams: 30,
                    low: 25,
                    high: 35,
                    kcalPer100g: 160,
                    proteinPer100g: 3,
                    carbsPer100g: 10,
                    fatPer100g: 12,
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

  const app = createApp({ geminiConfigured: true, aiClient: mockAi, rateLimiter: { consume() {} } });
  const server = app.listen(0);
  try {
    const res = await postJson(server, '/api/command', {
      text: '1 dosa with 2 chutney',
      context: { todayKey: '2026-12-28', activeMealType: 'breakfast' },
    });
    assert.equal(res.status, 200);
    const items = res.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items || [];
    assert.equal(items.length, 2, `Expected 2 items (dosa + chutney), got ${JSON.stringify(items.map((i) => i.item))}`);
    const dosa = items.find((i) => /dosa/i.test(i.item));
    assert.ok(dosa, 'Missing dosa must be recovered');
    assert.equal(dosa.quantity, 1);
    assert.ok(dosa.grams > 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('missing unknown food retries once and shows Couldn\'t look this up. Try again if still missing', async () => {
  let calls = 0;
  const mockAi = {
    models: {
      generateContent: async () => {
        calls += 1;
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
                      item: 'Plain Dosa',
                      count: 1,
                      quantity: 1,
                      unit: 'pieces',
                      grams: 100,
                      low: 85,
                      high: 115,
                      kcalPer100g: 168,
                      proteinPer100g: 4,
                      carbsPer100g: 29,
                      fatPer100g: 4,
                      confidence: 'high',
                    }],
                  },
                },
              }],
            },
          }],
        };
      },
    },
  };

  const app = createApp({ geminiConfigured: true, aiClient: mockAi, rateLimiter: { consume() {} } });
  const server = app.listen(0);
  try {
    const res = await postJson(server, '/api/command', {
      text: '1 dosa and 2 zorbax tart',
      context: { todayKey: '2026-12-28', activeMealType: 'snacks' },
    });
    assert.equal(res.status, 200);
    const items = res.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items || [];
    assert.ok(calls >= 2, `Expected 1 retry call for missing unknown food, got ${calls} call(s)`);
    const missing = items.find((i) => /zorbax/i.test(i.item));
    assert.ok(missing, 'Missing unknown food must never be lost in silence');
    assert.equal(missing.lookupStatus, 'failed');
    assert.equal(missing.lookupError, "Couldn't look this up. Try again");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('non-food phrases do not become food lines in /api/command', async () => {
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
                  mealType: 'dinner',
                  items: [{
                    item: 'Plain Dosa',
                    count: 1,
                    quantity: 1,
                    unit: 'pieces',
                    grams: 100,
                    low: 85,
                    high: 115,
                    kcalPer100g: 168,
                    proteinPer100g: 4,
                    carbsPer100g: 29,
                    fatPer100g: 4,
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

  const app = createApp({ geminiConfigured: true, aiClient: mockAi, rateLimiter: { consume() {} } });
  const server = app.listen(0);
  try {
    const res = await postJson(server, '/api/command', {
      text: 'had 1 dosa with friends in the mess at night',
      context: { todayKey: '2026-12-28', activeMealType: 'dinner' },
    });
    const items = res.body?.actions?.find((a) => a.type === 'log_meal')?.nutrition?.items || [];
    assert.equal(items.length, 1, `Expected only dosa, got ${JSON.stringify(items.map((i) => i.item))}`);
    assert.match(items[0].item, /dosa/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('chutney without an amount is ALWAYS 2 tablespoons (30 g), explicit amount wins', () => {
  const unquantified = applyParsedAmountToItem(
    { item: 'Coconut Chutney', unit: 'tablespoon', count: 1, quantity: 1, grams: 15 },
    { found: true, explicit: false, amount: null, unit: null },
    { transcript: '2 idli with sambar and chutney' }
  );
  assert.equal(unquantified.unit, 'tablespoon');
  assert.equal(unquantified.quantity, 2);
  assert.equal(unquantified.grams, 30);

  const explicit1 = applyParsedAmountToItem(
    { item: 'Coconut Chutney', unit: 'tablespoon', count: 1, quantity: 1, grams: 15 },
    { found: true, explicit: true, amount: 1, unit: 'tablespoon' },
    { transcript: '1 tbsp chutney' }
  );
  assert.equal(explicit1.unit, 'tablespoon');
  assert.equal(explicit1.quantity, 1);
  assert.equal(explicit1.grams, 15);
});
