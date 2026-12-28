import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { createProductResolver } from '../src/productsRoute.js';
import { VAGUE_DISH_NAMES, isVagueDishName } from '../../data/dishMatch.js';

async function startTestServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

test('server dishCatalog returns allergensKnown false and empty allergens for vague names while keeping weight and nutrition', () => {
  const catalog = getDefaultDishCatalog();

  for (const entry of VAGUE_DISH_NAMES) {
    const hit = catalog.findExact(entry.name);
    if (!hit) continue;
    assert.equal(hit.allergensKnown, false, `findExact(${entry.name}) must have allergensKnown: false`);
    assert.deepEqual(hit.allergens, [], `findExact(${entry.name}) must return empty allergens`);
    assert.ok(hit.gramsPerUnit > 0, `findExact(${entry.name}) must keep gramsPerUnit`);
    assert.ok(hit.per100g.kcal >= 0, `findExact(${entry.name}) must keep per100g`);
  }

  // Specific check for "curry"
  const curry = catalog.findExact('curry');
  assert.equal(curry.unit, 'katori');
  assert.equal(curry.gramsPerUnit, 150);
  assert.ok(curry.per100g.kcal > 0);
  assert.equal(curry.allergensKnown, false);
  assert.deepEqual(curry.allergens, []);

  // Precise rows stay known
  for (const precise of ['Mix Veg', 'Veg Biryani', 'Plain Dosa', 'Green Chutney', 'Yellow Dal', 'Paneer Butter Masala', 'Chapati']) {
    const hit = catalog.findExact(precise);
    assert.ok(hit, `${precise} should exist`);
    assert.equal(hit.allergensKnown, true, `${precise} must have allergensKnown: true`);
  }
  assert.deepEqual(catalog.findExact('Paneer Butter Masala').allergens, ['milk', 'tree_nuts']);
});

test('server dishCatalog.search sets allergensKnown false on vague primary rows (Veg Soup, Fruit Juice, Cake Slice)', () => {
  const catalog = getDefaultDishCatalog();
  const soupResults = catalog.search('veg soup', 5);
  assert.ok(soupResults.length > 0);
  const vegSoup = soupResults.find((r) => r.dish === 'Veg Soup');
  assert.ok(vegSoup);
  assert.equal(vegSoup.allergensKnown, false);
  assert.deepEqual(vegSoup.allergens, []);

  const cakeResults = catalog.search('cake slice', 5);
  const cakeSlice = cakeResults.find((r) => r.dish === 'Cake Slice');
  assert.ok(cakeSlice);
  assert.equal(cakeSlice.allergensKnown, false);
  assert.deepEqual(cakeSlice.allergens, []);

  const dalResults = catalog.search('yellow dal', 5);
  const yellowDal = dalResults.find((r) => r.dish === 'Yellow Dal');
  assert.ok(yellowDal);
  assert.equal(yellowDal.allergensKnown, true);
});

test('POST /api/foods/resolve returns allergensKnown false for vague/unknown names and true for precise rows', async (t) => {
  const baseUrl = await startTestServer(t);
  const res = await fetch(`${baseUrl}/api/foods/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      names: ['curry', 'chutney', 'sweet corn soup', 'mint chutney', 'cake', 'Mix Veg', 'Paneer Butter Masala', 'Unknown Mystery Dish']
    })
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  const byName = new Map(body.items.map((it) => [it.name, it]));

  for (const vague of ['curry', 'chutney', 'sweet corn soup', 'mint chutney', 'cake']) {
    const it = byName.get(vague);
    assert.equal(it.matched, true, `${vague} should still match for weight/nutrition`);
    assert.equal(it.allergensKnown, false, `${vague} must have allergensKnown: false`);
    assert.deepEqual(it.allergens, [], `${vague} must not return row allergens`);
  }

  assert.equal(byName.get('Mix Veg').allergensKnown, true);
  assert.equal(byName.get('Paneer Butter Masala').allergensKnown, true);
  assert.deepEqual(byName.get('Paneer Butter Masala').allergens, ['milk', 'tree_nuts']);
  assert.equal(byName.get('Unknown Mystery Dish').matched, false);
  assert.equal(byName.get('Unknown Mystery Dish').allergensKnown, false);
});

test('productResolver preserves vague display name and allergensKnown false while keeping weight and nutrition', async () => {
  const dishCatalog = getDefaultDishCatalog();
  const resolver = createProductResolver({ dishCatalog });

  const curryRes = await resolver.resolveProduct({ query: 'curry', allowGemini: false });
  assert.ok(curryRes.product);
  assert.equal(curryRes.product.allergensKnown, false);
  assert.deepEqual(curryRes.product.allergens, []);
  assert.equal(curryRes.item.item, 'Curry');
  assert.equal(curryRes.item.grams, 150);
  assert.equal(curryRes.item.allergensKnown, false);
  assert.deepEqual(curryRes.item.allergens, []);
  assert.ok(curryRes.item.kcal > 0);

  const paneerRes = await resolver.resolveProduct({ query: 'Paneer Butter Masala', allowGemini: false });
  assert.equal(paneerRes.product.allergensKnown, true);
  assert.deepEqual(paneerRes.product.allergens, ['milk', 'tree_nuts']);
  assert.equal(paneerRes.item.allergensKnown, true);
  assert.deepEqual(paneerRes.item.allergens, ['milk', 'tree_nuts']);

  assert.equal(isVagueDishName('curry'), true);
  assert.equal(isVagueDishName('Paneer Butter Masala'), false);
});
