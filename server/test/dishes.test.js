import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import {
  CANONICAL_ALLERGENS,
  cleanDishName,
  createDishCatalog,
  getDefaultDishCatalog,
} from '../src/dishes.js';

async function startTestServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

test('data/dishes.csv has ~150+ unique dishes with valid 4/4/9 macro agreement', () => {
  const catalog = getDefaultDishCatalog();
  assert.ok(catalog.entries.length >= 140, `Expected >= 140 dishes, got ${catalog.entries.length}`);

  const seenDishNames = new Set();
  const canonicalSet = new Set(CANONICAL_ALLERGENS);
  for (const entry of catalog.entries) {
    assert.ok(entry.cleanedDish.length > 0);
    assert.equal(seenDishNames.has(entry.cleanedDish), false, `Duplicate dish: ${entry.dish}`);
    seenDishNames.add(entry.cleanedDish);

    assert.ok(Array.isArray(entry.allergens), `Missing allergens array on ${entry.dish}`);
    for (const allergen of entry.allergens) {
      assert.ok(canonicalSet.has(allergen), `Invalid allergen "${allergen}" on ${entry.dish}`);
    }

    const { kcal, protein, carbs, fat } = entry.per100g;
    assert.ok(kcal >= 0 && kcal <= 900, `Out-of-range kcal on ${entry.dish}: ${kcal}`);
    assert.ok(protein >= 0 && protein <= 100);
    assert.ok(carbs >= 0 && carbs <= 100);
    assert.ok(fat >= 0 && fat <= 100);

    const macroKcal = 4 * protein + 4 * carbs + 9 * fat;
    const diff = Math.abs(kcal - macroKcal);
    const allowedDiff = Math.max(0.12 * kcal, 15);
    assert.ok(
      diff <= allowedDiff,
      `Macro mismatch on ${entry.dish}: kcal=${kcal}, 4/4/9=${macroKcal.toFixed(1)}, diff=${diff.toFixed(1)}`
    );
  }

  assert.deepEqual(catalog.findExact('Chapati')?.allergens, ['wheat']);
  assert.deepEqual(catalog.findExact('Curd')?.allergens, ['milk']);
  assert.deepEqual(catalog.findExact('Sambar')?.allergens, ['mustard']);
  assert.deepEqual(catalog.findExact('Paneer Butter Masala')?.allergens, ['milk', 'tree_nuts']);
  assert.deepEqual(catalog.findExact('Steamed Rice')?.allergens, []);
  assert.deepEqual(catalog.findExact('Chicken Curry')?.allergens, ['milk']);
  assert.deepEqual(catalog.findExact('Boondi Laddu')?.allergens, ['milk', 'tree_nuts']);
  assert.deepEqual(catalog.findExact('Fish Fry')?.allergens, ['fish', 'wheat']);
  assert.deepEqual(catalog.findExact('Kootu')?.allergens, ['mustard']);
  assert.deepEqual(catalog.findExact('Masala Dosa')?.allergens, ['mustard']);
});

test('findExact performs exact cleaned-name matching only and never substring matching', () => {
  const catalog = createDishCatalog({
    csvText: [
      'dish,other_names,kcal_per_100g,protein_per_100g,carbs_per_100g,fat_per_100g',
      'Paneer Tikka Roll,paneer kathi roll|paneer wrap,235,9.5,26,10.2',
      'Yellow Dal,dal tadka|dal fry,110,6,15,3',
      'Chapati,roti|phulka,300,10,53.3,4.4',
    ].join('\n'),
  });

  // Exact dish & alias matches (including case/whitespace/punctuation normalization)
  assert.equal(cleanDishName('  Dal-Tadka (Mess). '), 'dal tadka mess');
  assert.equal(catalog.findExact('Chapati')?.per100g.kcal, 300);
  assert.equal(catalog.findExact('  ROTI  ')?.dish, 'Chapati');
  assert.equal(catalog.findExact('dal-tadka')?.dish, 'Yellow Dal');
  assert.equal(catalog.findExact('Paneer (Tikka) Roll.')?.dish, 'Paneer Tikka Roll');

  // Strict non-matches: partial/substring queries MUST return null
  assert.equal(catalog.findExact('paneer'), null);
  assert.equal(catalog.findExact('tikka'), null);
  assert.equal(catalog.findExact('yellow'), null);
  assert.equal(catalog.findExact(''), null);
  assert.equal(catalog.findExact('   '), null);
});

test('GET /api/foods?q= searches data/dishes.csv without calling Gemini', async (t) => {
  const baseUrl = await startTestServer(t, {
    geminiConfigured: false,
  });

  // Empty query returns empty list
  const emptyRes = await fetch(`${baseUrl}/api/foods?q=%20%20`);
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(await emptyRes.json(), { items: [] });

  // Substring search ranks exact/prefix first and exposes expected shape
  const paneerRes = await fetch(`${baseUrl}/api/foods?q=paneer&limit=5`);
  assert.equal(paneerRes.status, 200);
  const paneerBody = await paneerRes.json();
  assert.ok(paneerBody.items.length > 0 && paneerBody.items.length <= 5);
  assert.ok(paneerBody.items[0].dish.toLowerCase().startsWith('paneer'));
  assert.equal(paneerBody.items[0].nutritionSource, 'typical-value');
  assert.equal(typeof paneerBody.items[0].defaultUnit, 'string');
  assert.equal(typeof paneerBody.items[0].defaultGrams, 'number');
  assert.ok(Array.isArray(paneerBody.items[0].otherNames));

  // Alias match (e.g. "kela" -> Banana, "chawal" -> Steamed Rice)
  const kelaRes = await fetch(`${baseUrl}/api/foods?q=kela`);
  assert.equal(kelaRes.status, 200);
  const kelaBody = await kelaRes.json();
  assert.equal(kelaBody.items[0].dish, 'Banana');
});
