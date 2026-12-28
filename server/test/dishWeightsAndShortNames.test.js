import assert from 'node:assert/strict';
import test from 'node:test';
import { DISH_ROWS, findDishSpec } from '../../data/dishesTable.js';
import { isCondimentDishName } from '../../data/dishMatch.js';
import { applyParsedAmountToItem, parseAmountsFromText } from '../../data/amountParser.js';
import { findUsualWeight } from '../../data/usualWeights.js';
import { buildCommandResponse } from '../src/commandValidate.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { buildDraftItemsFromAction } from '../../client/src/agent/actionFoodLookup.js';

const dishCatalog = getDefaultDishCatalog();

const REQUIRED_SHORT_NAMES = [
  'dosa', 'chutney', 'paratha', 'omelette', 'sandwich', 'biryani', 'pulao',
  'curry', 'sabzi', 'dal', 'rice', 'roti', 'puri', 'vada', 'salad', 'raita',
  'halwa', 'kheer', 'juice', 'shake', 'lassi', 'soup', 'roll', 'burger',
  'cake', 'pickle', 'papad',
];

const CONDIMENT_NAMES = ['chutney', 'pickle', 'butter', 'jam', 'ketchup', 'ghee', 'sugar'];

// Usual single-serving weight (grams) for EVERY row in data/dishes.csv and EVERY short name.
const USUAL_WEIGHTS_TABLE = Object.freeze({
  Chapati: 40,
  'Butter Chapati': 40,
  'Tandoori Roti': 40,
  'Plain Naan': 70,
  'Butter Naan': 70,
  'Plain Paratha': 70,
  'Aloo Paratha': 70,
  'Paneer Paratha': 70,
  'Gobi Paratha': 70,
  'Onion Paratha': 70,
  'Methi Paratha': 70,
  'Laccha Paratha': 70,
  Puri: 25,
  Bhatura: 70,
  Kulcha: 70,
  'Missi Roti': 40,
  Bhakri: 70,
  'Bread Slice': 35,
  'Butter Toast': 35,
  'Jam Toast': 35,
  'Steamed Rice': 150,
  'Jeera Rice': 150,
  'Veg Pulao': 150,
  'Peas Pulao': 150,
  'Veg Biryani': 150,
  'Chicken Biryani': 150,
  'Egg Biryani': 150,
  'Curd Rice': 150,
  'Lemon Rice': 150,
  'Tamarind Rice': 150,
  'Tomato Rice': 150,
  Khichdi: 150,
  'Veg Fried Rice': 150,
  'Egg Fried Rice': 150,
  'Schezwan Fried Rice': 150,
  'Yellow Dal': 150,
  'Dal Makhani': 150,
  'Masoor Dal': 150,
  'Chana Dal': 150,
  'Dal Palak': 150,
  Rajma: 150,
  Chole: 150,
  'Kala Chana': 150,
  Sambar: 150,
  Rasam: 150,
  'Kadhi Pakora': 150,
  Kootu: 150,
  'Aloo Gobi': 150,
  'Aloo Matar': 150,
  'Aloo Jeera': 150,
  'Dum Aloo': 150,
  'Aloo Palak': 150,
  'Bhindi Masala': 150,
  'Mix Veg': 150,
  'Baingan Bharta': 150,
  'Aloo Baingan': 150,
  'Cabbage Sabzi': 150,
  'Lauki Sabzi': 150,
  'Turai Sabzi': 150,
  'Tinda Masala': 150,
  'Karela Sabzi': 150,
  'Matar Mushroom': 150,
  'Soya Chunks Curry': 150,
  'Veg Kofta': 150,
  'Veg Korma': 150,
  'Sukha Chana': 150,
  'Methi Aloo': 150,
  'Shimla Mirch Aloo': 150,
  'Kathal Sabzi': 150,
  'Gatte Ki Sabzi': 150,
  'Veg Manchurian': 150,
  'Chole Bhature': 350,
  'Paneer Butter Masala': 150,
  'Kadai Paneer': 150,
  'Matar Paneer': 150,
  'Palak Paneer': 150,
  'Paneer Bhurji': 150,
  'Chilli Paneer': 150,
  'Paneer Tikka': 30,
  'Paneer Do Pyaza': 150,
  'Paneer Tikka Roll': 140,
  'Plain Paneer': 150,
  'Boiled Egg': 50,
  'Egg Curry': 150,
  'Egg Bhurji': 150,
  'Plain Omelette': 100,
  'Bread Omelette': 140,
  'Chicken Curry': 150,
  'Butter Chicken': 150,
  'Kadai Chicken': 150,
  'Chicken Tikka': 30,
  'Chilli Chicken': 150,
  'Chicken Roll': 140,
  'Egg Roll': 140,
  'Fish Curry': 150,
  'Fish Fry': 80,
  Poha: 150,
  Upma: 150,
  Idli: 40,
  'Medu Vada': 40,
  'Plain Dosa': 100,
  'Masala Dosa': 180,
  Uttapam: 150,
  'Besan Chilla': 100,
  'Moong Dal Chilla': 100,
  'Semiya Upma': 150,
  Pongal: 150,
  Daliya: 150,
  'Oats Porridge': 150,
  'Cornflakes with Milk': 150,
  'Sprouts Salad': 80,
  'Pav Bhaji': 150,
  'Misal Pav': 150,
  'Aloo Sabzi': 150,
  Samosa: 65,
  Kachori: 65,
  'Bread Pakora': 65,
  'Onion Pakora': 20,
  'Aloo Bonda': 65,
  'Veg Cutlet': 65,
  'Veg Sandwich': 140,
  'Cheese Sandwich': 140,
  'Paneer Sandwich': 140,
  'Veg Burger': 140,
  'Veg Chowmein': 150,
  'Egg Noodles': 150,
  'Masala Maggi': 150,
  'White Sauce Pasta': 150,
  'Red Sauce Pasta': 150,
  'Veg Momos': 30,
  'French Fries': 100,
  Dhokla: 35,
  'Bhel Puri': 150,
  'Roasted Peanuts': 15,
  Curd: 150,
  'Boondi Raita': 150,
  Papad: 15,
  'Fried Papad': 15,
  'Green Salad': 80,
  'Coconut Chutney': 15,
  'Green Chutney': 15,
  'Tamarind Chutney': 15,
  'Tomato Ketchup': 15,
  Butter: 15,
  'Fruit Jam': 15,
  'Peanut Butter': 15,
  'Mango Pickle': 15,
  Milk: 150,
  'Cheese Slice': 20,
  Tea: 150,
  Coffee: 150,
  'Black Tea': 150,
  'Black Coffee': 150,
  'Cold Coffee': 200,
  Buttermilk: 200,
  'Sweet Lassi': 200,
  'Banana Shake': 200,
  'Mango Shake': 200,
  'Nimbu Pani': 200,
  Banana: 110,
  Apple: 150,
  'Gulab Jamun': 40,
  Rasgulla: 40,
  'Rice Kheer': 100,
  'Suji Halwa': 100,
  'Gajar Halwa': 100,
  Jalebi: 40,
  'Besan Laddu': 45,
  'Boondi Laddu': 45,
  'Vermicelli Kheer': 100,
  Custard: 100,
  'Ice Cream': 100,
  Fryums: 15,
  'Fruit Juice': 200,
  'Veg Soup': 150,
  'Cake Slice': 60,
  Ghee: 15,
  Sugar: 15,
  // Short names
  dosa: 100,
  chutney: 15,
  paratha: 70,
  omelette: 100,
  sandwich: 140,
  biryani: 150,
  pulao: 150,
  curry: 150,
  sabzi: 150,
  dal: 150,
  rice: 150,
  roti: 40,
  puri: 25,
  vada: 40,
  salad: 80,
  raita: 150,
  halwa: 100,
  kheer: 100,
  juice: 200,
  shake: 200,
  lassi: 200,
  soup: 150,
  roll: 140,
  burger: 140,
  cake: 60,
  pickle: 15,
  papad: 15,
  butter: 15,
  jam: 15,
  ketchup: 15,
  ghee: 15,
  sugar: 15,
});

function assertWeightInRange(label, actualGrams, usualGrams) {
  const minG = usualGrams * 0.5;
  const maxG = usualGrams * 2.0;
  assert.ok(
    Number.isFinite(actualGrams) && actualGrams >= minG && actualGrams <= maxG,
    `${label}: expected weight in [${minG}, ${maxG}] g (usual ${usualGrams} g), got ${actualGrams} g`
  );
}

test('Every DISH_ROWS entry is in USUAL_WEIGHTS_TABLE and every short name resolves to a real row', () => {
  for (const row of DISH_ROWS) {
    assert.ok(
      Object.hasOwn(USUAL_WEIGHTS_TABLE, row.dish),
      `Missing "${row.dish}" in USUAL_WEIGHTS_TABLE`
    );
  }

  for (const name of [...REQUIRED_SHORT_NAMES, ...CONDIMENT_NAMES]) {
    const spec = findDishSpec(name);
    const cat = dishCatalog.findExact(name);
    assert.ok(spec, `Short name "${name}" must resolve via findDishSpec`);
    assert.ok(cat, `Short name "${name}" must resolve via dishCatalog.findExact`);
  }

  // Spot-check JOB 1 known weights & units
  assert.equal(findDishSpec('Plain Dosa').gramsPerUnit, 100);
  assert.equal(findDishSpec('Masala Dosa').gramsPerUnit, 180);
  assert.equal(findDishSpec('Uttapam').gramsPerUnit, 150);
  assert.equal(findDishSpec('Puri').gramsPerUnit, 25);
  assert.equal(findDishSpec('Bread Omelette').gramsPerUnit, 140);
  assert.equal(findDishSpec('Dhokla').unit, 'pieces');
  assert.equal(findDishSpec('Dhokla').gramsPerUnit, 35);
  assert.equal(findDishSpec('Chicken Tikka').unit, 'pieces');
  assert.equal(findDishSpec('Chicken Tikka').gramsPerUnit, 30);
  assert.equal(findDishSpec('Paneer Tikka').unit, 'pieces');
  assert.equal(findDishSpec('Paneer Tikka').gramsPerUnit, 30);
  assert.equal(findDishSpec('Chole Bhature').unit, 'plate');
  assert.equal(findDishSpec('Chole Bhature').gramsPerUnit, 350);
  assert.equal(findDishSpec('French Fries').unit, 'plate');
  assert.equal(findDishSpec('French Fries').gramsPerUnit, 100);
});

test('Every row and every short name gives sensible weight for "1 X", "2 X", and "X"', () => {
  const targets = [
    ...DISH_ROWS.map((r) => r.dish),
    ...REQUIRED_SHORT_NAMES,
    ...CONDIMENT_NAMES,
  ];

  for (const name of targets) {
    const usual = USUAL_WEIGHTS_TABLE[name];
    for (const [qty, text] of [
      [1, name],
      [1, `1 ${name}`],
      [2, `2 ${name}`],
    ]) {
      const [parsed] = parseAmountsFromText(text, [name], { dishCatalog });
      const applied = applyParsedAmountToItem({ item: name }, parsed, { dishCatalog, transcript: text });
      // Unquantified "Veg Momos" defaults to 1 plate of 6 pieces (150 g) by design.
      const expectedUsual = name === 'Veg Momos' && text === 'Veg Momos' ? 150 : usual * qty;
      assertWeightInRange(`amountParser "${text}"`, applied.grams, expectedUsual);

      // Client draft item lookup path
      const draftItems = buildDraftItemsFromAction(
        {
          type: 'log_meal',
          transcript: text,
          args: { mealType: 'lunch', items: [{ item: name, quantity: qty }] },
        },
        {}
      );
      assert.equal(draftItems.length, 1, `Expected 1 draft item for "${text}"`);
      assertWeightInRange(`draftLookup "${text}"`, draftItems[0].grams, expectedUsual);

      // Server buildCommandResponse path (even with fake model sending wrong katori/grams!)
      const resp = buildCommandResponse({
        transcript: text,
        dishCatalog,
        functionCalls: [{
          name: 'log_meal',
          args: {
            items: [{
              item: name,
              count: qty,
              quantity: qty,
              unit: 'katori',
              grams: qty * 150,
              low: qty * 120,
              high: qty * 180,
              kcalPer100g: 150,
              proteinPer100g: 5,
              carbsPer100g: 20,
              fatPer100g: 5,
              confidence: 'high',
            }],
          },
        }],
      });
      const outItem = resp.actions[0]?.nutrition?.items?.[0];
      assert.ok(outItem, `Expected server item for "${text}"`);
      assertWeightInRange(`server "${text}"`, outItem.grams, expectedUsual);
    }
  }
});

test('1 dosa is 100 g; condiments are always tablespoon (15 g) or teaspoon (5 g), never katori', () => {
  const [dosaParsed] = parseAmountsFromText('1 dosa', ['dosa'], { dishCatalog });
  const dosa = applyParsedAmountToItem({ item: 'dosa' }, dosaParsed, { dishCatalog, transcript: '1 dosa' });
  assert.equal(dosa.grams, 100);
  assert.equal(dosa.unit, 'pieces');

  for (const cond of CONDIMENT_NAMES) {
    assert.equal(isCondimentDishName(cond), true, `${cond} must be a condiment`);

    // "2 X" -> 2 tablespoons (30 g), never katori
    const [p2] = parseAmountsFromText(`2 ${cond}`, [cond], { dishCatalog });
    const a2 = applyParsedAmountToItem({ item: cond, unit: 'katori', grams: 300 }, p2, {
      dishCatalog,
      transcript: `2 ${cond}`,
    });
    assert.equal(a2.unit, 'tablespoon', `2 ${cond} must be tablespoon`);
    assert.equal(a2.grams, 30, `2 ${cond} must be 30 g`);

    // "2 katori X" -> still tablespoon (never katori)
    const [pk] = parseAmountsFromText(`2 katori ${cond}`, [cond], { dishCatalog });
    const ak = applyParsedAmountToItem({ item: cond, unit: 'katori', grams: 300 }, pk, {
      dishCatalog,
      transcript: `2 katori ${cond}`,
    });
    assert.equal(ak.unit, 'tablespoon', `2 katori ${cond} must never stay katori`);
    assert.equal(ak.grams, 30);

    // "1 tsp X" / "2 teaspoons X" -> teaspoon (5 g / 10 g)
    const [pt1] = parseAmountsFromText(`1 tsp ${cond}`, [cond], { dishCatalog });
    const at1 = applyParsedAmountToItem({ item: cond }, pt1, { dishCatalog, transcript: `1 tsp ${cond}` });
    assert.equal(at1.unit, 'teaspoon', `1 tsp ${cond} must be teaspoon`);
    assert.equal(at1.grams, 5, `1 tsp ${cond} must be 5 g`);

    const [pt2] = parseAmountsFromText(`2 teaspoons ${cond}`, [cond], { dishCatalog });
    const at2 = applyParsedAmountToItem({ item: cond }, pt2, { dishCatalog, transcript: `2 teaspoons ${cond}` });
    assert.equal(at2.unit, 'teaspoon', `2 teaspoons ${cond} must be teaspoon`);
    assert.equal(at2.grams, 10, `2 teaspoons ${cond} must be 10 g`);
  }
});

test('Uncatalogued counted foods use usualWeights or /api/products/resolve, never flat 40 g', () => {
  for (const [food, expectedTypical] of [
    ['vada pav', 130],
    ['litti', 75],
    ['biscuit', 8],
    ['dragonfruit', 250],
    ['kaju katli', 20],
  ]) {
    const usual = findUsualWeight(food, 'pieces');
    assert.ok(usual, `Expected usual weight for ${food}`);
    assert.equal(usual.typical, expectedTypical);
    assert.notEqual(usual.typical, 40);

    const [parsed] = parseAmountsFromText(`1 ${food}`, [food], { dishCatalog });
    const applied = applyParsedAmountToItem({ item: food }, parsed, { dishCatalog, transcript: `1 ${food}` });
    assert.equal(applied.grams, expectedTypical);
  }

  // Completely unknown counted food leaves lookupStatus: "loading" so it resolves via /api/products/resolve
  const unknownDraft = buildDraftItemsFromAction(
    {
      type: 'log_meal',
      transcript: '1 zorbian puffroll',
      args: { mealType: 'snacks', items: [{ item: 'zorbian puffroll', quantity: 1 }] },
    },
    {}
  );
  assert.equal(unknownDraft.length, 1);
  assert.equal(unknownDraft[0].lookupStatus, 'loading');
  assert.equal(unknownDraft[0].grams, null);
});
