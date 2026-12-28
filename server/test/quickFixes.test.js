import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '@google/genai';
import { createAccountStore } from '../src/accountStore.js';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { createApp } from '../src/app.js';
import { mapToAppError } from '../src/errors.js';
import { createGeminiAnalyzer, FIND_SCHEMA } from '../src/gemini.js';
import * as imageValMod from '../src/imageValidation.js';
import { calculateMealNutrition } from '../src/calculate.js';
import { findDishSpec } from '../../data/dishesTable.js';
import {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
} from '../../data/limits.js';
import * as validateMod from '../src/validate.js';
import { validateFindOutput } from '../src/validate.js';

// ---------------------------------------------------------------------------
// Fault 1: Whole-picture FIND prompt with `scan` field (drinks beside the tray)
// ---------------------------------------------------------------------------

test('Fault 1: FIND_SCHEMA puts scan first with trayCompartments and besideTheTray, keeping naming menu-free', async () => {
  const schemaKeys = Object.keys(FIND_SCHEMA.properties);
  assert.equal(schemaKeys[0], 'scan', 'scan must be the first property in FIND_SCHEMA');
  assert.deepEqual(FIND_SCHEMA.required, ['scan', 'items']);
  assert.ok(FIND_SCHEMA.properties.scan.properties.trayCompartments);
  assert.ok(FIND_SCHEMA.properties.scan.properties.besideTheTray);
  assert.deepEqual(FIND_SCHEMA.properties.scan.required, ['trayCompartments', 'besideTheTray']);

  const itemProps = FIND_SCHEMA.properties.items.items.properties;
  assert.deepEqual(FIND_SCHEMA.properties.items.items.required, ['appearance', 'item', 'count', 'confidence']);
  assert.equal(itemProps.menuMatch, undefined);
  assert.equal(itemProps.looksLikeMenuDish, undefined);

  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-3.1-flash-lite',
    aiClient: {
      models: {
        async generateContent(req) {
          captured.push(req);
          return {
            text: JSON.stringify({
              scan: {
                trayCompartments: 'chapati, yellow dal, rice',
                besideTheTray: 'cup of tea',
              },
              items: [
                { appearance: 'round flatbreads', item: 'Chapati', count: 3, confidence: 'high' },
                { appearance: 'pale brown milky tea in steel cup', item: 'Tea', count: 1, confidence: 'high' },
              ],
            }),
          };
        },
      },
    },
  });

  await analyzer.findFood({
    imageBase64: Buffer.from('img').toString('base64'),
    mimeType: 'image/jpeg',
    hints: ['Coffee', 'Lobia dry subzi'],
  });

  const req = captured[0];
  const sys = req.config.systemInstruction;
  const userText = req.contents[0].parts[1].text;

  // Must scan the whole picture, not focus ONLY on the main tray
  assert.equal(/Focus ONLY on the main tray/i.test(sys), false);
  assert.match(sys, /whole picture/i);
  assert.match(sys, /scan/i);
  assert.match(sys, /trayCompartments|tray compartments/i);
  assert.match(sys, /besideTheTray|beside the tray/i);
  assert.match(sys, /side bowls/i);
  assert.match(sys, /cups/i);
  assert.match(sys, /glasses/i);
  assert.match(sys, /bottles/i);
  assert.match(sys, /packets/i);
  assert.match(sys, /fruit/i);
  assert.match(sys, /plates/i);
  assert.match(sys, /another person/i);

  assert.match(userText, /whole picture/i);
  assert.match(userText, /scan/i);
  assert.match(userText, /beside the tray/i);
  assert.equal(sys.includes('untrusted_menu_hints_json'), false);
  assert.equal(userText.includes('Coffee'), false);
  assert.equal(userText.includes('Lobia dry subzi'), false);

  // validateFindOutput accepts both WITH and WITHOUT scan
  const withScan = validateFindOutput({
    scan: { trayCompartments: 'dal, roti', besideTheTray: 'cup of tea' },
    items: [
      { appearance: 'round flatbread', item: 'Chapati', count: 2, confidence: 'high' },
      { appearance: 'milky tea in cup', item: 'Tea', count: 1, confidence: 'high' },
    ],
  });
  assert.equal(withScan.length, 2);
  assert.equal(withScan[1].item, 'Tea');

  const withoutScan = validateFindOutput({
    items: [{ appearance: 'milky tea in cup', item: 'Tea', count: 1, confidence: 'high' }],
  });
  assert.equal(withoutScan.length, 1);
  assert.equal(withoutScan[0].item, 'Tea');
});

// ---------------------------------------------------------------------------
// Fault 2: Small counted pieces & two-way grams vs count * grams_per_unit check
// ---------------------------------------------------------------------------

test('Fault 2: FIND prompt instructs piece counts for piles/groups and Onion Pakora is 20 g per piece', async () => {
  const pakora = findDishSpec('Onion Pakora');
  assert.ok(pakora);
  assert.equal(pakora.unit, 'pieces');
  assert.equal(pakora.gramsPerUnit, 20);
  assert.equal(pakora.maxPerMeal, 6);

  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-3.1-flash-lite',
    aiClient: {
      models: {
        async generateContent(req) {
          captured.push(req);
          return { text: '{"scan":{"trayCompartments":"pakora","besideTheTray":"none"},"items":[]}' };
        },
      },
    },
  });

  await analyzer.findFood({ imageBase64: 'AA==', mimeType: 'image/jpeg' });
  const sys = captured[0].config.systemInstruction;
  assert.match(sys, /pakora/i);
  assert.match(sys, /bhaji/i);
  assert.match(sys, /nuggets/i);
  assert.match(sys, /cut fruit/i);
  assert.match(sys, /piles or groups|best estimate/i);
  assert.match(sys, /medium/i);
  assert.match(sys, /Fryums/i);
  assert.match(sys, /whole/i);
});

test('Fault 2: calculateMealNutrition checks grams against count * grams_per_unit both ways', () => {
  const baseMacros = { kcalPer100g: 285, proteinPer100g: 5.5, carbsPer100g: 28, fatPer100g: 16.8 };

  // Way 1: count=1 on a multi-piece pile, grams says several pieces
  const way1 = calculateMealNutrition([
    { item: 'Onion Pakora', count: 1, grams: 120, low: 100, high: 140, ...baseMacros, confidence: 'high' },
    { item: 'Idli', count: 1, grams: 160, low: 140, high: 180, kcalPer100g: 145, proteinPer100g: 4.5, carbsPer100g: 29, fatPer100g: 1.2, confidence: 'high' },
    { item: 'Chicken Nuggets', count: 1, grams: 120, low: 100, high: 140, kcalPer100g: 290, proteinPer100g: 14, carbsPer100g: 16, fatPer100g: 18, confidence: 'high' },
    { item: 'Cut Watermelon', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 30, proteinPer100g: 0.6, carbsPer100g: 8, fatPer100g: 0.2, confidence: 'high' },
  ]);

  const byName1 = new Map(way1.items.map((i) => [i.item, i]));
  assert.equal(byName1.get('Onion Pakora').count, 6);
  assert.equal(byName1.get('Onion Pakora').grams, 120);
  assert.equal(byName1.get('Onion Pakora').confidence, 'medium');

  assert.equal(byName1.get('Idli').count, 4);
  assert.equal(byName1.get('Idli').grams, 160);
  assert.equal(byName1.get('Idli').confidence, 'medium');

  assert.equal(byName1.get('Chicken Nuggets').count, 6);
  assert.equal(byName1.get('Chicken Nuggets').grams, 120);
  assert.equal(byName1.get('Chicken Nuggets').confidence, 'medium');

  assert.equal(byName1.get('Cut Watermelon').count, 6);
  assert.equal(byName1.get('Cut Watermelon').grams, 150);
  assert.equal(byName1.get('Cut Watermelon').confidence, 'medium');

  // Way 2: count > 1, grams is far too small (single-piece weight given instead of total)
  const way2 = calculateMealNutrition([
    { item: 'Onion Pakora', count: 6, grams: 20, low: 15, high: 25, ...baseMacros, confidence: 'high' },
    { item: 'Chapati', count: 3, grams: 40, low: 35, high: 45, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4, confidence: 'high' },
    { item: 'Chicken Nuggets', count: 6, grams: 20, low: 15, high: 25, kcalPer100g: 290, proteinPer100g: 14, carbsPer100g: 16, fatPer100g: 18, confidence: 'high' },
  ]);

  const byName2 = new Map(way2.items.map((i) => [i.item, i]));
  assert.equal(byName2.get('Onion Pakora').count, 6);
  assert.equal(byName2.get('Onion Pakora').grams, 120);
  assert.ok(byName2.get('Onion Pakora').low <= 120 && byName2.get('Onion Pakora').high >= 120);
  assert.equal(byName2.get('Onion Pakora').confidence, 'medium');

  assert.equal(byName2.get('Chapati').count, 3);
  assert.equal(byName2.get('Chapati').grams, 120);
  assert.equal(byName2.get('Chapati').confidence, 'medium');

  assert.equal(byName2.get('Chicken Nuggets').count, 6);
  assert.equal(byName2.get('Chicken Nuggets').grams, 120);
  assert.equal(byName2.get('Chicken Nuggets').confidence, 'medium');

  // Sanity: normal small discrepancy keeps confidence 'high'
  const sanity = calculateMealNutrition([
    { item: 'Chapati', count: 3, grams: 90, low: 75, high: 105, kcalPer100g: 300, proteinPer100g: 10, carbsPer100g: 53.3, fatPer100g: 4.4, confidence: 'high' },
    { item: 'Yellow Dal', count: 1, grams: 300, low: 260, high: 340, kcalPer100g: 110, proteinPer100g: 6, carbsPer100g: 15, fatPer100g: 3, confidence: 'high' },
  ]);
  assert.equal(sanity.items[0].count, 3);
  assert.equal(sanity.items[0].grams, 120);
  assert.equal(sanity.items[0].confidence, 'high');
  assert.equal(sanity.items[1].count, 1);
  assert.equal(sanity.items[1].grams, 300);
});

// ---------------------------------------------------------------------------
// Fault 3: Bhatura vs Puri (prompt + chole context support)
// ---------------------------------------------------------------------------

test('Fault 3: Bhatura is in dishes table, FIND distinguishes it from Puri, and chole supports Bhatura', async () => {
  const bhatura = findDishSpec('Bhatura');
  assert.ok(bhatura, 'Bhatura must exist in dishes.csv / dishesTable.js');
  assert.equal(bhatura.unit, 'pieces');
  assert.equal(bhatura.gramsPerUnit, 70);
  assert.equal(bhatura.maxPerMeal, 2);

  const captured = [];
  const analyzer = createGeminiAnalyzer({
    findModel: 'gemini-3.1-flash-lite',
    portionModel: 'gemini-3.1-flash-lite',
    aiClient: {
      models: {
        async generateContent(req) {
          captured.push(req);
          return { text: '{"scan":{"trayCompartments":"bhatura, chole","besideTheTray":"none"},"items":[]}' };
        },
      },
    },
  });

  await analyzer.findFood({ imageBase64: 'AA==', mimeType: 'image/jpeg' });
  const sys = captured[0].config.systemInstruction;
  assert.match(sys, /bhatura/i);
  assert.match(sys, /15\s*cm/i);
  assert.match(sys, /oval/i);
  assert.match(sys, /chole/i);
  assert.match(sys, /puri/i);

  // Case 1: Chole + Puri (count 2, NO menu hints) -> promoted to Bhatura (2 * 70 = 140 g), box_2d preserved
  const noHints = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    analyzer: {
      async findFood() {
        return JSON.stringify({
          items: [
            { appearance: 'large puffed golden oval flatbreads', item: 'Puri', count: 2, confidence: 'medium', box_2d: [150, 150, 550, 650] },
            { appearance: 'brown spiced chickpea curry', item: 'Chole', count: 1, confidence: 'high', box_2d: [180, 680, 420, 920] },
          ],
        });
      },
      async estimatePortions() {
        return JSON.stringify({
          items: [
            { item: 'Puri', count: 2, grams: 140, low: 110, high: 170, kcalPer100g: 340, proteinPer100g: 7.5, carbsPer100g: 45, fatPer100g: 14.5, confidence: 'medium' },
            { item: 'Chole', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 150, proteinPer100g: 6.8, carbsPer100g: 20.5, fatPer100g: 4.5, confidence: 'high' },
          ],
        });
      },
    },
  });
  const promo1 = noHints.items.find((i) => i.item === 'Bhatura');
  assert.ok(promo1, 'Expected Puri with Chole (count 2) to promote to Bhatura');
  assert.equal(promo1.grams, 140);
  assert.deepEqual(promo1.box_2d, [150, 150, 550, 650]);

  // Case 2: Chole + Puri (count 4, small round) -> stays Puri (4 * 40 = 160 g)
  const manyPuri = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    analyzer: {
      async findFood() {
        return JSON.stringify({
          items: [
            { appearance: 'small round puffed breads', item: 'Puri', count: 4, confidence: 'high' },
            { appearance: 'brown chickpea curry', item: 'Chole', count: 1, confidence: 'high' },
          ],
        });
      },
      async estimatePortions() {
        return JSON.stringify({
          items: [
            { item: 'Puri', count: 4, grams: 160, low: 140, high: 180, kcalPer100g: 350, proteinPer100g: 7.5, carbsPer100g: 46, fatPer100g: 15, confidence: 'high' },
            { item: 'Chole', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 150, proteinPer100g: 6.8, carbsPer100g: 20.5, fatPer100g: 4.5, confidence: 'high' },
          ],
        });
      },
    },
  });
  const keptPuri = manyPuri.items.find((i) => i.item === 'Puri');
  assert.ok(keptPuri, 'Expected 4 small puris with chole to stay Puri');
  assert.equal(keptPuri.grams, 160);

  // Case 3: Aloo Sabzi + Puri (count 2, NO chole) -> stays Puri (2 * 40 = 80 g)
  const withAloo = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    analyzer: {
      async findFood() {
        return JSON.stringify({
          items: [
            { appearance: 'puffed golden breads', item: 'Puri', count: 2, confidence: 'high' },
            { appearance: 'yellow potato curry', item: 'Aloo Sabzi', count: 1, confidence: 'high' },
          ],
        });
      },
      async estimatePortions() {
        return JSON.stringify({
          items: [
            { item: 'Puri', count: 2, grams: 80, low: 70, high: 90, kcalPer100g: 350, proteinPer100g: 7.5, carbsPer100g: 46, fatPer100g: 15, confidence: 'high' },
            { item: 'Aloo Sabzi', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 100, proteinPer100g: 2, carbsPer100g: 14.5, fatPer100g: 3.8, confidence: 'high' },
          ],
        });
      },
    },
  });
  assert.equal(withAloo.items.find((i) => i.item === 'Puri').grams, 80);

  // Case 4: Chole + Puri (count 2) + menu hints -> promoted to Bhatura
  const withHints = await analyzeTrayPhoto({
    imageBuffer: Buffer.from('img'),
    mimeType: 'image/jpeg',
    hints: ['Chole Bhature'],
    analyzer: {
      async findFood() {
        return JSON.stringify({
          items: [
            { appearance: 'puffed golden oval bread', item: 'Puri', count: 2, confidence: 'medium' },
            { appearance: 'dark chickpea curry', item: 'Chole', count: 1, confidence: 'high' },
          ],
        });
      },
      async estimatePortions() {
        return JSON.stringify({
          items: [
            { item: 'Puri', count: 2, grams: 140, low: 110, high: 170, kcalPer100g: 340, proteinPer100g: 7.5, carbsPer100g: 45, fatPer100g: 14.5, confidence: 'medium' },
            { item: 'Chole', count: 1, grams: 150, low: 120, high: 180, kcalPer100g: 150, proteinPer100g: 6.8, carbsPer100g: 20.5, fatPer100g: 4.5, confidence: 'high' },
          ],
        });
      },
    },
  });
  assert.equal(withHints.items.find((i) => i.item === 'Bhatura').grams, 140);
});

// ---------------------------------------------------------------------------
// Fault 4: Auth rate limiter (10 / 15m per email+IP, 40 / 15m per IP,
//          clear on success, timing parity, never log emails)
// ---------------------------------------------------------------------------

async function startTestServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

test('Fault 4: /api/auth/login limits 10 tries per 15 min per email+IP, clears on success, and sends Retry-After', async (t) => {
  let fakeNow = Date.UTC(2026, 11, 28, 12, 0, 0);
  const baseUrl = await startTestServer(t, { now: () => fakeNow });

  // Create account first (counts as 1 try for alice on IP 198.51.100.1)
  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'correct-password-1' }),
  });
  assert.equal(signupRes.status, 201);

  // 9 wrong passwords -> 401; correct password on try 10 -> 200 (clears count for alice)
  for (let i = 0; i < 9; i += 1) {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'wrong-password' }),
    });
    assert.equal(r.status, 401);
  }

  const okRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'correct-password-1' }),
  });
  assert.equal(okRes.status, 200);

  // Count for alice was cleared -> 10 more wrong passwords allowed, 11th -> 429 with Retry-After
  for (let i = 0; i < 10; i += 1) {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'wrong-password' }),
    });
    assert.equal(r.status, 401, `Expected 401 on try ${i + 1} after clear`);
  }

  const blocked = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'wrong-password' }),
  });
  assert.equal(blocked.status, 429);
  const retryAfter = Number(blocked.headers.get('retry-after'));
  assert.ok(Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 900);
  const blockedBody = await blocked.json();
  assert.equal(
    blockedBody.error.message,
    'Too many tries. Wait 15 minutes, or keep using the app without signing in.'
  );

  // Advance 15 minutes -> allowed again
  fakeNow += 15 * 60 * 1000;
  const afterWindow = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
    body: JSON.stringify({ email: 'alice@example.com', password: 'correct-password-1' }),
  });
  assert.equal(afterWindow.status, 200);
});

test('Fault 4: network limit is 40 tries per 15 min across login and signup, with same reply, timing parity, and zero email logs', async (t) => {
  const logs = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  const origInfo = console.info;
  console.log = (...a) => logs.push(a.join(' '));
  console.warn = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  console.info = (...a) => logs.push(a.join(' '));
  t.after(() => {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
    console.info = origInfo;
  });

  let fakeNow = Date.UTC(2026, 11, 28, 12, 0, 0);
  const baseUrl = await startTestServer(t, { now: () => fakeNow });

  // Create one known user on a separate IP so it doesn't affect the 40-try network test
  await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.99' },
    body: JSON.stringify({ email: 'secretuser@example.com', password: 'good-password-99' }),
  });

  // Same reply & timing parity for unknown email vs wrong password
  const t0 = performance.now();
  const unknownRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.50' },
    body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password-1' }),
  });
  const unknownMs = performance.now() - t0;
  const unknownBody = await unknownRes.json();

  const t1 = performance.now();
  const wrongRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.50' },
    body: JSON.stringify({ email: 'secretuser@example.com', password: 'wrong-password-1' }),
  });
  const wrongMs = performance.now() - t1;
  const wrongBody = await wrongRes.json();

  assert.equal(unknownRes.status, 401);
  assert.equal(wrongRes.status, 401);
  assert.deepEqual(unknownBody, wrongBody);
  // Both must perform real scrypt work (unknown email must not short-circuit in < 10 ms)
  assert.ok(unknownMs >= 10, `Expected unknown email to perform scrypt work, got ${unknownMs.toFixed(1)} ms (wrong password: ${wrongMs.toFixed(1)} ms)`);

  // 40 tries across 5 emails (8 each) on IP 198.51.100.2 mixing signup & login
  for (let e = 0; e < 5; e += 1) {
    for (let i = 0; i < 8; i += 1) {
      const path = i % 2 === 0 ? '/api/auth/login' : '/api/auth/signup';
      const r = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2' },
        body: JSON.stringify({ email: `net${e}@example.com`, password: 'wrong-password-1' }),
      });
      assert.notEqual(r.status, 429, `Try ${e * 8 + i + 1} should be allowed`);
    }
  }

  // Try 41 on a brand-new email from same IP -> 429
  const blocked41 = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2' },
    body: JSON.stringify({ email: 'brandnew@example.com', password: 'good-password-123' }),
  });
  assert.equal(blocked41.status, 429);
  assert.ok(Number(blocked41.headers.get('retry-after')) > 0);
  const blocked41Body = await blocked41.json();
  assert.equal(
    blocked41Body.error.message,
    'Too many tries. Wait 15 minutes, or keep using the app without signing in.'
  );

  // Different IP is still allowed
  const otherIp = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.3' },
    body: JSON.stringify({ email: 'brandnew@example.com', password: 'good-password-123' }),
  });
  assert.equal(otherIp.status, 201);

  // Emails are never logged
  const combinedLogs = logs.join('\n').toLowerCase();
  for (const em of ['secretuser@example.com', 'nobody@example.com', 'brandnew@example.com', 'net0@example.com']) {
    assert.equal(combinedLogs.includes(em), false, `Email ${em} must never be logged`);
  }
});

// ---------------------------------------------------------------------------
// Fault 5: One shared profile range across form, bar, targets, and server
// ---------------------------------------------------------------------------

test('Fault 5: server validateProfileBounds and saveUserState enforce shared 25-250 kg, 100-250 cm, 18-100 ranges', async () => {
  assert.equal(typeof validateMod.validateProfileBounds, 'function', 'validateProfileBounds must be exported');
  assert.equal(validateMod.WEIGHT_MIN_KG, WEIGHT_MIN_KG);
  assert.equal(validateMod.WEIGHT_MAX_KG, WEIGHT_MAX_KG);
  assert.equal(validateMod.HEIGHT_MIN_CM, HEIGHT_MIN_CM);
  assert.equal(validateMod.HEIGHT_MAX_CM, HEIGHT_MAX_CM);
  assert.equal(validateMod.AGE_MIN, AGE_MIN);
  assert.equal(validateMod.AGE_MAX, AGE_MAX);

  const store = createAccountStore();
  const user = await store.createUser({ email: 'bounds@example.com', passwordHash: 'scrypt$00000000000000000000000000000000$' + '0'.repeat(128) });

  // Out-of-range profiles rejected with 400 INVALID_PROFILE
  const badProfiles = [
    { weightKg: 20, heightCm: 170, age: 20 },
    { weightKg: 251, heightCm: 170, age: 20 },
    { weightKg: 60, heightCm: 99, age: 20 },
    { weightKg: 60, heightCm: 251, age: 20 },
    { weightKg: 60, heightCm: 170, age: 17 },
    { weightKg: 60, heightCm: 170, age: 101 },
  ];
  for (const profile of badProfiles) {
    assert.throws(
      () => validateMod.validateProfileBounds(profile),
      (err) => err.code === 'INVALID_PROFILE' && err.status === 400
    );
    await assert.rejects(
      () => store.saveUserState(user.id, { profile }),
      (err) => err.code === 'INVALID_PROFILE' && err.status === 400
    );
  }

  // Boundary values and null/missing profile accepted
  await store.saveUserState(user.id, { profile: null });
  await store.saveUserState(user.id, {});
  await store.saveUserState(user.id, { profile: { weightKg: 25, heightCm: 100, age: 18 } });
  await store.saveUserState(user.id, { profile: { weightKg: 250, heightCm: 250, age: 100 } });
});

// ---------------------------------------------------------------------------
// Fault 7: Damaged / half-downloaded photo detection on server
// ---------------------------------------------------------------------------

const VALID_1X1_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010101004800480000ffc0000b080001000101011100ffda0008010100003f00ffd9',
  'hex'
);
const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const VALID_1X1_WEBP = Buffer.from(
  '524946461c000000574542505650384c100000002f000000000000000000000000000000',
  'hex'
);

test('Fault 7: validateImageBuffer detects damaged/truncated JPEG, PNG, and WebP and /api/analyze returns DAMAGED_IMAGE without calling Gemini', async (t) => {
  assert.equal(typeof imageValMod.validateImageBuffer, 'function', 'validateImageBuffer must be exported');
  assert.equal(imageValMod.DAMAGED_IMAGE_CODE, 'DAMAGED_IMAGE');
  assert.equal(
    imageValMod.DAMAGED_IMAGE_MESSAGE,
    'This photo is damaged. Take it again or choose another.'
  );

  // Valid complete images pass
  assert.deepEqual(imageValMod.validateImageBuffer(VALID_1X1_JPEG), { valid: true, reason: null, mimeType: 'image/jpeg' });
  assert.deepEqual(imageValMod.validateImageBuffer(VALID_1X1_PNG), { valid: true, reason: null, mimeType: 'image/png' });
  assert.deepEqual(imageValMod.validateImageBuffer(VALID_1X1_WEBP), { valid: true, reason: null, mimeType: 'image/webp' });

  // Truncated / half-downloaded images are flagged as damaged
  const truncatedJpeg = VALID_1X1_JPEG.subarray(0, VALID_1X1_JPEG.length - 4);
  const truncatedPng = VALID_1X1_PNG.subarray(0, VALID_1X1_PNG.length - 16);
  const truncatedWebp = VALID_1X1_WEBP.subarray(0, VALID_1X1_WEBP.length - 8);
  assert.equal(imageValMod.validateImageBuffer(truncatedJpeg).reason, 'damaged');
  assert.equal(imageValMod.validateImageBuffer(truncatedPng).reason, 'damaged');
  assert.equal(imageValMod.validateImageBuffer(truncatedWebp).reason, 'damaged');
  assert.equal(imageValMod.validateImageBuffer(Buffer.from('not an image at all')).reason, 'invalid');

  // POST /api/analyze rejects truncated photos with 400 DAMAGED_IMAGE and NEVER calls Gemini
  let geminiCalls = 0;
  const baseUrl = await startTestServer(t, {
    geminiConfigured: true,
    aiClient: {
      models: {
        async generateContent() {
          geminiCalls += 1;
          return { text: '{"scan":{"trayCompartments":"x","besideTheTray":"none"},"items":[]}' };
        },
      },
    },
  });

  for (const [name, buf, type] of [
    ['half.jpg', truncatedJpeg, 'image/jpeg'],
    ['half.png', truncatedPng, 'image/png'],
    ['half.webp', truncatedWebp, 'image/webp'],
  ]) {
    const form = new FormData();
    form.append('photo', new Blob([buf], { type }), name);
    const res = await fetch(`${baseUrl}/api/analyze`, { method: 'POST', body: form });
    assert.equal(res.status, 400, `Expected 400 for ${name}`);
    const body = await res.json();
    assert.equal(body.error.code, 'DAMAGED_IMAGE');
    assert.equal(body.error.message, 'This photo is damaged. Take it again or choose another.');
  }
  assert.equal(geminiCalls, 0);

  // mapToAppError maps Gemini image-decode 400 to DAMAGED_IMAGE, leaving generic 400 as 502 UPSTREAM_ERROR
  const decodedErr = mapToAppError(new ApiError({ status: 400, message: 'Unable to process input image.' }));
  assert.equal(decodedErr.status, 400);
  assert.equal(decodedErr.code, 'DAMAGED_IMAGE');
  assert.equal(decodedErr.message, 'This photo is damaged. Take it again or choose another.');

  const genericBadReq = mapToAppError(new ApiError({ status: 400, message: 'Bad argument.' }));
  assert.equal(genericBadReq.status, 502);
  assert.equal(genericBadReq.code, 'UPSTREAM_ERROR');
});
