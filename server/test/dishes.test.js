import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISH_ROWS,
  MEAL_MAX_SHARE,
  KATORI_GRAMS,
  CUP_GRAMS,
  GLASS_GRAMS,
  TBSP_GRAMS,
  findDishSpec,
} from '../../data/dishesTable.js';
import { createApp } from '../src/app.js';
import {
  CANONICAL_ALLERGENS,
  DEFAULT_DISHES_CSV_PATH,
  cleanDishName,
  createDishCatalog,
  getDefaultDishCatalog,
  parseDishesCsv,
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

test('data/dishesTable.js matches data/dishes.csv row-for-row with valid portion units and limits', () => {
  const csvText = fs.readFileSync(DEFAULT_DISHES_CSV_PATH, 'utf8');
  const parsed = parseDishesCsv(csvText);

  assert.equal(DISH_ROWS.length, parsed.length, 'Row count mismatch between dishesTable.js and dishes.csv');
  assert.deepEqual(MEAL_MAX_SHARE, { breakfast: 0.30, lunch: 0.40, snacks: 0.20, dinner: 0.40 });
  assert.equal(KATORI_GRAMS, 150);
  assert.equal(CUP_GRAMS, 150);
  assert.equal(GLASS_GRAMS, 200);
  assert.equal(TBSP_GRAMS, 15);

  const validUnits = new Set(['pieces', 'katori', 'cup', 'glass', 'slice', 'plate', 'tablespoon', 'handful']);

  for (let i = 0; i < parsed.length; i += 1) {
    const csvRow = parsed[i];
    const tableRow = DISH_ROWS[i];

    assert.equal(tableRow.dish, csvRow.dish, `Row ${i} dish mismatch`);
    assert.deepEqual([...tableRow.otherNames], csvRow.otherNames, `Row ${i} (${csvRow.dish}) otherNames mismatch`);
    assert.deepEqual({ ...tableRow.per100g }, csvRow.per100g, `Row ${i} (${csvRow.dish}) per100g mismatch`);
    assert.deepEqual([...tableRow.allergens], csvRow.allergens, `Row ${i} (${csvRow.dish}) allergens mismatch`);
    assert.ok(validUnits.has(tableRow.unit), `Invalid unit on ${tableRow.dish}: ${tableRow.unit}`);
    assert.equal(tableRow.unit, csvRow.unit, `Row ${i} (${csvRow.dish}) unit mismatch`);
    assert.equal(tableRow.gramsPerUnit, csvRow.gramsPerUnit, `Row ${i} (${csvRow.dish}) gramsPerUnit mismatch`);
    assert.equal(tableRow.maxPerMeal, csvRow.maxPerMeal, `Row ${i} (${csvRow.dish}) maxPerMeal mismatch`);
    assert.ok(tableRow.gramsPerUnit > 0, `gramsPerUnit must be > 0 on ${tableRow.dish}`);
    assert.ok(tableRow.maxPerMeal > 0, `maxPerMeal must be > 0 on ${tableRow.dish}`);
  }

  // Spot-check key Round 1 requirements
  const chapati = findDishSpec('Chapati');
  assert.equal(chapati.unit, 'pieces');
  assert.equal(chapati.gramsPerUnit, 40);
  assert.equal(chapati.maxPerMeal, 4);
  assert.equal(Math.round((chapati.gramsPerUnit * chapati.per100g.kcal) / 100), 120);

  assert.equal(findDishSpec('Egg Curry').maxPerMeal, 1.5);
  assert.equal(findDishSpec('Paneer Butter Masala').maxPerMeal, 1.5);
  assert.equal(findDishSpec('Yellow Dal').maxPerMeal, 2);
  assert.equal(findDishSpec('Steamed Rice').maxPerMeal, 2);
  assert.equal(findDishSpec('Boiled Egg').maxPerMeal, 3);
  assert.equal(findDishSpec('Plain Omelette').maxPerMeal, 3);
  assert.equal(findDishSpec('Gulab Jamun').maxPerMeal, 2);
  assert.equal(findDishSpec('Samosa').maxPerMeal, 2);
  assert.equal(findDishSpec('Curd').maxPerMeal, 2);
  assert.equal(findDishSpec('Tea').unit, 'cup');
  assert.equal(findDishSpec('Tea').gramsPerUnit, 150);
  assert.equal(findDishSpec('Sweet Lassi').unit, 'glass');
  assert.equal(findDishSpec('Sweet Lassi').gramsPerUnit, 200);
  assert.equal(findDishSpec('Green Chutney').unit, 'tablespoon');
  assert.equal(findDishSpec('Green Chutney').gramsPerUnit, 15);
  assert.equal(findDishSpec('Green Chutney').maxPerMeal, 2);
});
