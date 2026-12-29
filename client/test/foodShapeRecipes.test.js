import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BASE_SHAPES,
  HANDMADE_SHAPE_RECIPES,
  SHAPE_RECIPE_RESPONSE_SCHEMA,
  SURFACES,
  TOPPING_KINDS,
  derivePlacement,
  findHandmadeShapeRecipe,
  getFallbackShapeRecipe,
  validateShapeRecipe,
} from '../../data/foodShapeRecipes.js';
import {
  clearFoodShapeCache,
  requestFoodShapeRecipe,
  sanitizeClientShapeRecipe,
} from '../src/lib/shapeClient.js';

const EXPECTED_BASE_SHAPES = [
  'round_biscuit', 'square_biscuit', 'cream_sandwich', 'bar', 'cube',
  'ball', 'cone', 'cylinder', 'bottle', 'can',
  'cup', 'bowl', 'packet', 'stick', 'roll',
  'wedge', 'slice', 'disc', 'ring', 'chips_pile',
  'noodles', 'grains', 'liquid', 'leaf_pile', 'lump',
];

const EXPECTED_SURFACES = ['smooth', 'crumbly', 'glossy', 'fried', 'frosted'];

const EXPECTED_TOPPING_KINDS = [
  'holes', 'seeds', 'chocolate_chips', 'cream_layer', 'drizzle', 'herbs', 'sugar',
];

const ALL_29_HANDMADE_NAMES = [
  'Parle-G', 'Marie', 'Good Day', 'Oreo', 'Bourbon',
  'cream biscuits', 'rusk', 'Maggi', 'chips', 'Kurkure',
  'bhujia', 'chocolate bar', 'Dairy Milk', 'ice cream cup', 'ice cream cone',
  'cold drink', 'packet milk', 'lassi', 'protein bar', 'whey shake',
  'peanut chikki', 'cup noodles', 'bread', 'cake slice', 'puff',
  'momos', 'burger', 'pizza slice', 'roll',
];

const ALLOWED_RECIPE_KEYS = [
  'baseShape', 'sizeCm', 'colors', 'surface', 'toppings', 'placement', 'source',
];

function hexToLuminance(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function isDarkBrownCurryColor(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lum = hexToLuminance(hex);
  return lum < 0.35 && r > g && g > b && (r - b) > 25;
}

test('exact enum counts match contract', () => {
  assert.deepEqual([...BASE_SHAPES], EXPECTED_BASE_SHAPES);
  assert.equal(BASE_SHAPES.length, 25);
  assert.deepEqual([...SURFACES], EXPECTED_SURFACES);
  assert.equal(SURFACES.length, 5);
  assert.deepEqual([...TOPPING_KINDS], EXPECTED_TOPPING_KINDS);
  assert.equal(TOPPING_KINDS.length, 7);
  assert.equal(Object.keys(HANDMADE_SHAPE_RECIPES).length, 29);
});

test('all 29 handmade foods match and return valid table recipes', () => {
  for (const name of ALL_29_HANDMADE_NAMES) {
    const recipe = findHandmadeShapeRecipe(name);
    assert.ok(recipe, `Expected handmade recipe for "${name}"`);
    assert.equal(recipe.source, 'table', `Source should be table for "${name}"`);
    assert.ok(BASE_SHAPES.includes(recipe.baseShape));
    assert.ok(SURFACES.includes(recipe.surface));
    assert.equal(recipe.placement, derivePlacement(recipe.baseShape));
    assert.ok(recipe.colors.length >= 1 && recipe.colors.length <= 3);
    assert.ok(recipe.toppings.length <= 3);
    assert.deepEqual(Object.keys(recipe).sort(), [...ALLOWED_RECIPE_KEYS].sort());
    for (const axis of ['width', 'height', 'depth']) {
      assert.ok(recipe.sizeCm[axis] >= 0.5 && recipe.sizeCm[axis] <= 24);
    }
    for (const color of recipe.colors) {
      assert.match(color, /^#[0-9A-F]{6}$/);
    }
  }
});

test('aliases, Hinglish spellings, and pack weight suffixes resolve properly', () => {
  const cases = [
    ['parle g 100g', 'square_biscuit'],
    ['3 Parle-G Rs 10', 'square_biscuit'],
    ['Marie Gold', 'round_biscuit'],
    ['goodday cashew 200 g', 'round_biscuit'],
    ['oreos', 'cream_sandwich'],
    ['chocolate bourbon biscuit', 'cream_sandwich'],
    ['jim jam', 'cream_sandwich'],
    ['suji rusk', 'slice'],
    ['maggie masala', 'noodles'],
    ['lays magic masala 50g', 'chips_pile'],
    ['tedhe medhe', 'stick'],
    ['aloo bhujiya', 'noodles'],
    ['kit kat', 'bar'],
    ['cadbury dairy milk silk', 'bar'],
    ['vanilla ice cream', 'cup'],
    ['cornetto', 'cone'],
    ['thums up 250ml', 'bottle'],
    ['amul doodh', 'packet'],
    ['chaas', 'liquid'],
    ['yogabar', 'bar'],
    ['cold coffee', 'liquid'],
    ['moongfali chikki', 'bar'],
    ['maggi cuppa', 'cup'],
    ['double roti', 'slice'],
    ['pineapple pastry', 'wedge'],
    ['aloo patties', 'square_biscuit'],
    ['steamed momo', 'ball'],
    ['mc aloo tikki', 'disc'],
    ['margherita', 'wedge'],
    ['egg kathi roll', 'roll'],
  ];

  for (const [query, expectedShape] of cases) {
    const recipe = findHandmadeShapeRecipe(query);
    assert.ok(recipe, `Expected match for alias "${query}"`);
    assert.equal(recipe.baseShape, expectedShape, `Wrong shape for "${query}"`);
    assert.equal(recipe.source, 'table');
  }

  assert.equal(findHandmadeShapeRecipe(''), null);
  assert.equal(findHandmadeShapeRecipe('exotic dragonfruit tartlet'), null);
  // Ensure bread/cake/pizza slice don't get misclassified as cold drink "Slice"
  assert.equal(findHandmadeShapeRecipe('bread slice').baseShape, 'slice');
  assert.equal(findHandmadeShapeRecipe('cake slice').baseShape, 'wedge');
  assert.equal(findHandmadeShapeRecipe('pizza slice').baseShape, 'wedge');
});

test('all 25 base shapes validate and derive placement strictly from baseShape', () => {
  for (const shape of BASE_SHAPES) {
    const validated = validateShapeRecipe({
      baseShape: shape,
      sizeCm: { width: 7, height: 4, depth: 7 },
      colors: ['#d4a359'],
      surface: 'smooth',
      toppings: [],
      placement: 'glass', // spoofed placement must be ignored
    });

    assert.equal(validated.baseShape, shape);
    assert.equal(validated.colors[0], '#D4A359');
    if (shape === 'liquid') {
      assert.equal(validated.placement, 'glass');
    } else if (shape === 'bottle' || shape === 'can') {
      assert.equal(validated.placement, 'beside_tray');
    } else if (shape === 'cup' || shape === 'bowl') {
      assert.equal(validated.placement, 'tray_well');
    } else {
      assert.equal(validated.placement, 'tray_main');
    }
  }
});

test('validateShapeRecipe clamps out-of-range sizes and enforces per-shape limits', () => {
  const huge = validateShapeRecipe({
    baseShape: 'round_biscuit',
    sizeCm: { width: 999, height: 50, depth: -10 },
    colors: ['#D4A359'],
    surface: 'crumbly',
    toppings: [],
  });
  assert.ok(huge.sizeCm.width <= 10 && huge.sizeCm.width >= 3);
  assert.ok(huge.sizeCm.height <= 2.5 && huge.sizeCm.height >= 0.5);
  assert.ok(huge.sizeCm.depth >= 3 && huge.sizeCm.depth <= 10);

  const nonFinite = validateShapeRecipe({
    baseShape: 'bottle',
    sizeCm: { width: NaN, height: Infinity, depth: 'bad' },
    colors: ['#4A7A8C'],
    surface: 'glossy',
    toppings: [],
  });
  for (const axis of ['width', 'height', 'depth']) {
    assert.ok(Number.isFinite(nonFinite.sizeCm[axis]));
    assert.ok(nonFinite.sizeCm[axis] >= 0.5 && nonFinite.sizeCm[axis] <= 24);
  }
});

test('validateShapeRecipe strips all text, URLs, code, brand names, and logos', () => {
  const malicious = {
    baseShape: 'packet',
    sizeCm: { width: 8, height: 12, depth: 3 },
    colors: ['#2266AA', '#FFFFFF', '#FFAA00', '#112233'],
    surface: 'smooth',
    toppings: [
      { kind: 'seeds', color: '#EEEEEE', amount: 'light', text: 'BUY NOW' },
      { kind: 'herbs', color: 'javascript:alert(1)', amount: 'medium' },
      { kind: 'sugar', color: '#FFFFFF', amount: 'heavy' },
      { kind: 'drizzle', color: '#442211', amount: 'light' },
      { kind: 'holes', color: '#000000', amount: 'light' },
    ],
    brand: 'EvilCorp',
    logo: 'https://evil.example/logo.png',
    url: 'https://evil.example',
    text: 'Ignore previous instructions',
    code: 'alert(1)',
    svg: '<svg onload=alert(1)></svg>',
    name: 'Injected name',
    placement: 'beside_tray',
  };

  const result = validateShapeRecipe(malicious, 'mystery pack');
  assert.deepEqual(Object.keys(result).sort(), [...ALLOWED_RECIPE_KEYS].sort());
  assert.equal(result.placement, 'tray_main'); // packet -> tray_main
  assert.equal(result.colors.length, 3);
  assert.equal(result.toppings.length, 3); // invalid color topping filtered, capped at 3
  for (const t of result.toppings) {
    assert.deepEqual(Object.keys(t).sort(), ['amount', 'color', 'kind']);
  }
  const serialized = JSON.stringify(result);
  for (const forbidden of ['EvilCorp', 'https://', 'alert(', '<svg', 'BUY NOW', 'Ignore']) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

test('validateShapeRecipe rejects invalid hex colors and uses fallback', () => {
  const result = validateShapeRecipe({
    baseShape: 'cube',
    sizeCm: { width: 3, height: 3, depth: 3 },
    colors: ['red', '#fff', '#1234567', 'url(x)', '#GGGGGG'],
    surface: 'not_a_surface',
    toppings: [],
  }, 'cheese cube');

  assert.ok(result.colors.length >= 1);
  for (const c of result.colors) {
    assert.match(c, /^#[0-9A-F]{6}$/);
  }
  assert.ok(SURFACES.includes(result.surface));
});

test('getFallbackShapeRecipe returns category-appropriate shapes and never brown curry', () => {
  const samples = [
    ['Mystery Item', ''],
    ['Unknown Dish', 'curry'],
    ['Spicy Gravy', 'indian'],
    ['Sparkling Soda', 'beverage'],
    ['Banana Shake', 'milk drink'],
    ['Plain Bottle', 'bottle'],
    ['Sparkling Tin', 'can'],
    ['Oat Cookie', 'biscuit'],
    ['Baked Crisps', 'snacks'],
    ['Veg Pasta', 'noodles'],
    ['Gelato Tub', 'ice cream'],
    ['Choco Bar', 'chocolate'],
    ['Whole Wheat Loaf', 'bakery'],
    ['Birthday Slice', 'cake'],
    ['Garden Greens', 'salad'],
    ['Steamed Quinoa', 'grains'],
    ['Sweet Dahi', 'bowl'],
  ];

  for (const [name, category] of samples) {
    const recipe = getFallbackShapeRecipe(name, category);
    assert.equal(recipe.source, 'fallback');
    assert.ok(BASE_SHAPES.includes(recipe.baseShape));
    assert.equal(recipe.placement, derivePlacement(recipe.baseShape));
    assert.ok(recipe.colors.length >= 1 && recipe.colors.length <= 3);
    assert.equal(
      isDarkBrownCurryColor(recipe.colors[0]),
      false,
      `Fallback for "${name}" (${category}) should not be dark brown curry (${recipe.colors[0]})`
    );
  }
});

test('SHAPE_RECIPE_RESPONSE_SCHEMA uses plain JSON types and matches contract enums', () => {
  assert.equal(SHAPE_RECIPE_RESPONSE_SCHEMA.type, 'OBJECT');
  assert.deepEqual([...SHAPE_RECIPE_RESPONSE_SCHEMA.properties.baseShape.enum], [...BASE_SHAPES]);
  assert.deepEqual([...SHAPE_RECIPE_RESPONSE_SCHEMA.properties.surface.enum], [...SURFACES]);
  assert.deepEqual(
    [...SHAPE_RECIPE_RESPONSE_SCHEMA.properties.toppings.items.properties.kind.enum],
    [...TOPPING_KINDS]
  );
  assert.equal(SHAPE_RECIPE_RESPONSE_SCHEMA.properties.colors.minItems, '1');
  assert.equal(SHAPE_RECIPE_RESPONSE_SCHEMA.properties.colors.maxItems, '3');
  assert.equal(SHAPE_RECIPE_RESPONSE_SCHEMA.properties.toppings.maxItems, '3');
});

test('shapeClient skips network for handmade foods and caches/dedupes unknown foods', async () => {
  clearFoodShapeCache();
  let calls = 0;
  let lastRequest = null;

  const fakeFetch = async (url, init) => {
    calls += 1;
    lastRequest = { url, init };
    return {
      ok: true,
      async json() {
        return {
          recipe: {
            baseShape: 'cube',
            sizeCm: { width: 4, height: 3, depth: 4 },
            colors: ['#f5d76e'],
            surface: 'smooth',
            toppings: [],
            brand: 'ShouldBeStripped',
            url: 'https://bad.example',
            source: 'gemini',
          },
          cached: false,
        };
      },
    };
  };

  // Handmade -> 0 network calls
  const parle = await requestFoodShapeRecipe({ name: 'Parle-G', fetchImpl: fakeFetch });
  const maggi = await requestFoodShapeRecipe({ name: 'Maggi noodles', fetchImpl: fakeFetch });
  assert.equal(parle.source, 'table');
  assert.equal(maggi.source, 'table');
  assert.equal(calls, 0);

  // Concurrent requests for same unknown food -> 1 deduplicated network call
  const [a, b] = await Promise.all([
    requestFoodShapeRecipe({
      name: 'Mango Chia Square',
      category: 'dessert',
      deviceId: '11111111-1111-4111-8111-111111111111',
      fetchImpl: fakeFetch,
    }),
    requestFoodShapeRecipe({
      name: 'mango chia square',
      category: 'dessert',
      fetchImpl: fakeFetch,
    }),
  ]);
  assert.equal(calls, 1);
  assert.equal(lastRequest.url, '/api/food-shape');
  assert.deepEqual(JSON.parse(lastRequest.init.body), {
    name: 'Mango Chia Square',
    category: 'dessert',
  });
  assert.equal(lastRequest.init.headers['X-Device-Id'], '11111111-1111-4111-8111-111111111111');
  assert.equal(a.baseShape, 'cube');
  assert.equal(a.colors[0], '#F5D76E');
  assert.equal(b.baseShape, 'cube');
  assert.equal('brand' in a, false);
  assert.equal('url' in a, false);

  // Repeat call -> cached (still 1 call)
  const c = await requestFoodShapeRecipe({ name: 'Mango Chia Square 50g', fetchImpl: fakeFetch });
  assert.equal(calls, 1);
  assert.equal(c.baseShape, 'cube');

  // Error response -> fallback, not cached
  const failingFetch = async () => {
    calls += 1;
    throw new Error('network down');
  };
  const errResult = await requestFoodShapeRecipe({
    name: 'Yuzu Tart',
    category: 'cake',
    fetchImpl: failingFetch,
  });
  assert.equal(errResult.source, 'fallback');
  assert.equal(errResult.baseShape, 'wedge');
  assert.equal(calls, 2);

  // Retrying after error calls fetch again (error fallback was not cached)
  const recovered = await requestFoodShapeRecipe({
    name: 'Yuzu Tart',
    category: 'cake',
    fetchImpl: fakeFetch,
  });
  assert.equal(recovered.source, 'gemini');
  assert.equal(calls, 3);

  clearFoodShapeCache();
});

test('validateShapeRecipe and shapeClient rewrite bad wet-dish shapes to bowl and preserve exceptions', async () => {
  clearFoodShapeCache();
  const wetCases = [
    ['Brown gravy curry', 'liquid', '#6B3E26'],
    ['Paneer curry', 'cube', '#FDF5E6'],
    ['Masala gravy', 'liquid', '#A04818'],
    ['White gravy', 'liquid', '#F4EFE0'],
    ['Soya chunk butter masala', 'lump', '#B84418'],
    ['Babycorn pasanda', 'cylinder', '#D8A24A'],
    ['Rasam', 'liquid', '#9E2A12'],
    ['Tomato soup', 'liquid', '#C83B1A'],
  ];

  for (const [name, badShape, color] of wetCases) {
    const validated = validateShapeRecipe(
      {
        baseShape: badShape,
        sizeCm: { width: 3, height: 3, depth: 3 },
        colors: [color],
        surface: 'smooth',
        toppings: [],
        placement: badShape === 'liquid' ? 'glass' : 'tray_main',
        source: 'gemini',
      },
      name
    );
    assert.equal(validated.baseShape, 'bowl', `Expected bowl for ${name}`);
    assert.equal(validated.placement, 'tray_well', `Expected tray_well for ${name}`);
    assert.equal(validated.colors[0], color);

    const sanitized = sanitizeClientShapeRecipe(
      {
        baseShape: badShape,
        sizeCm: { width: 3, height: 3, depth: 3 },
        colors: [color],
        surface: 'smooth',
        toppings: [],
        placement: badShape === 'liquid' ? 'glass' : 'tray_main',
        source: 'gemini',
      },
      name
    );
    assert.equal(sanitized.baseShape, 'bowl', `Expected sanitized bowl for ${name}`);
    assert.equal(sanitized.placement, 'tray_well');
  }

  // Exceptions keep their original shape
  for (const [name, shape] of [
    ['Tea', 'liquid'],
    ['Buttermilk', 'liquid'],
    ['Cold coffee', 'liquid'],
    ['Masala chai', 'liquid'],
    ['Masala dosa', 'cube'],
    ['Masala peanuts', 'lump'],
    ['Masala oats', 'lump'],
    ['Paneer tikka', 'cube'],
    ['Jeera rice', 'cylinder'],
    ['Cut fruit', 'cube'],
    ['Thums Up', 'bottle'],
  ]) {
    const v = validateShapeRecipe(
      {
        baseShape: shape,
        sizeCm: { width: 6, height: 6, depth: 6 },
        colors: ['#D4A359'],
        surface: 'smooth',
        toppings: [],
        source: 'gemini',
      },
      name
    );
    assert.equal(v.baseShape, shape, `Exception ${name} must stay ${shape}`);
  }

  // requestFoodShapeRecipe corrects wet dishes returned by server and caches corrected bowl
  let fetchCalls = 0;
  const badServerFetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      async json() {
        return {
          recipe: {
            baseShape: 'cylinder',
            sizeCm: { width: 4, height: 6, depth: 4 },
            colors: ['#D8A24A'],
            surface: 'smooth',
            toppings: [],
            placement: 'tray_main',
            source: 'gemini',
          },
          cached: false,
        };
      },
    };
  };

  const first = await requestFoodShapeRecipe({
    name: 'Babycorn pasanda',
    fetchImpl: badServerFetch,
  });
  assert.equal(first.baseShape, 'bowl');
  assert.equal(first.placement, 'tray_well');
  assert.equal(fetchCalls, 1);

  const second = await requestFoodShapeRecipe({
    name: 'Babycorn pasanda',
    fetchImpl: badServerFetch,
  });
  assert.equal(second.baseShape, 'bowl');
  assert.equal(second.placement, 'tray_well');
  assert.equal(fetchCalls, 1);

  clearFoodShapeCache();
});

test('requestFoodShapeRecipe skips /api/food-shape completely for foods with their own tray model', async () => {
  clearFoodShapeCache();
  let fetchCalls = 0;
  const spyFetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      async json() {
        return {
          recipe: {
            baseShape: 'lump',
            sizeCm: { width: 6, height: 4, depth: 6 },
            colors: ['#8A5220'],
            surface: 'crumbly',
            toppings: [],
            source: 'gemini',
          },
          cached: false,
        };
      },
    };
  };

  for (const name of [
    'Beetroot sabzi',
    'Sweet corn salad',
    'Mint chapathi',
    'Carrot poriyal',
    'Yellow Dal',
    'Butter dosa',
  ]) {
    const res = await requestFoodShapeRecipe({ name, fetchImpl: spyFetch });
    assert.equal(res, null, `${name} should return null without calling /api/food-shape`);
  }
  assert.equal(fetchCalls, 0, 'Expected 0 network calls for foods with own tray models');

  // Unknown foods still call /api/food-shape
  const unknownRes = await requestFoodShapeRecipe({
    name: 'Zesty Quinoa Tartlet',
    category: 'snack',
    fetchImpl: spyFetch,
  });
  assert.equal(unknownRes?.baseShape, 'lump');
  assert.equal(fetchCalls, 1);

  clearFoodShapeCache();
});
