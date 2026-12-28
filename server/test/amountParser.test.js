import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyParsedAmountToItem,
  parseAmountForFood,
  parseAmountsFromText,
} from '../../data/amountParser.js';
import { buildCommandResponse } from '../src/commandValidate.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { validateProposedAction } from '../../client/src/agent/actionValidator.js';
import { normalizeUnquantifiedMealItems } from '../../client/src/lib/commandRouter.js';

const dishCatalog = getDefaultDishCatalog();

/**
 * 88 sentences in English, Hinglish, and Devanagari covering:
 * idli, roti, puri, vada, samosa, paratha, dosa, egg, biscuit, momos,
 * glasses (milk/lassi), katoris (dal/chole/curd/rice), grams, ml.
 */
const TABLE_CASES = [
  // Live-app failures & basic counts (English)
  { text: 'had 2 idli', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: '2 idli', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'idli 2', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'idli x2', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: '2x idli', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'idli x 3', items: ['Idli'], expected: [{ qty: 3, unit: 'pieces', grams: 120 }] },
  { text: 'had 4 idlis', items: ['Idli'], expected: [{ qty: 4, unit: 'pieces', grams: 160 }] },
  { text: 'had idli', items: ['Idli'], expected: [{ qty: 1, unit: 'pieces', grams: 40 }] },
  { text: '4 puri and chole', items: ['Puri', 'Chole'], expected: [{ qty: 4, unit: 'pieces', grams: 160 }, { qty: 1, unit: 'katori', grams: 150 }] },
  { text: '3 puris and 2 katori chole', items: ['Puri', 'Chole'], expected: [{ qty: 3, unit: 'pieces', grams: 120 }, { qty: 2, unit: 'katori', grams: 300 }] },
  { text: 'one roti', items: ['Chapati'], expected: [{ qty: 1, unit: 'pieces', grams: 40 }] },
  { text: 'two roti', items: ['Chapati'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'three roti', items: ['Chapati'], expected: [{ qty: 3, unit: 'pieces', grams: 120 }] },
  { text: 'four puri', items: ['Puri'], expected: [{ qty: 4, unit: 'pieces', grams: 160 }] },
  { text: 'five idli', items: ['Idli'], expected: [{ qty: 5, unit: 'pieces', grams: 200 }] },
  { text: 'six biscuits', items: ['Biscuit'], expected: [{ qty: 6, unit: 'pieces', grams: 240 }] },
  { text: 'seven momos', items: ['Veg Momos'], expected: [{ qty: 7, unit: 'pieces', grams: 175 }] },
  { text: 'eight momos', items: ['Veg Momos'], expected: [{ qty: 8, unit: 'pieces', grams: 200 }] },
  { text: 'nine biscuits', items: ['Biscuit'], expected: [{ qty: 9, unit: 'pieces', grams: 360 }] },
  { text: 'ten biscuits', items: ['Biscuit'], expected: [{ qty: 10, unit: 'pieces', grams: 400 }] },
  { text: 'eleven biscuits', items: ['Biscuit'], expected: [{ qty: 11, unit: 'pieces', grams: 440 }] },
  { text: 'twelve biscuits', items: ['Biscuit'], expected: [{ qty: 12, unit: 'pieces', grams: 480 }] },
  { text: 'a dozen eggs', items: ['Boiled Egg'], expected: [{ qty: 12, unit: 'pieces', grams: 600 }] },
  { text: 'half dozen eggs', items: ['Boiled Egg'], expected: [{ qty: 6, unit: 'pieces', grams: 300 }] },
  { text: 'a couple of idlis', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'couple of samosas', items: ['Samosa'], expected: [{ qty: 2, unit: 'pieces', grams: 130 }] },
  { text: 'an egg', items: ['Boiled Egg'], expected: [{ qty: 1, unit: 'pieces', grams: 50 }] },
  { text: 'a dosa', items: ['Plain Dosa'], expected: [{ qty: 1, unit: 'pieces', grams: 100 }] },
  { text: 'a paratha', items: ['Plain Paratha'], expected: [{ qty: 1, unit: 'pieces', grams: 70 }] },
  { text: 'half paratha', items: ['Plain Paratha'], expected: [{ qty: 0.5, unit: 'pieces', grams: 35 }] },
  { text: 'quarter paratha', items: ['Plain Paratha'], expected: [{ qty: 0.25, unit: 'pieces', grams: 18 }] },
  { text: '½ dosa', items: ['Plain Dosa'], expected: [{ qty: 0.5, unit: 'pieces', grams: 50 }] },
  { text: '¼ paratha', items: ['Plain Paratha'], expected: [{ qty: 0.25, unit: 'pieces', grams: 18 }] },
  { text: '¾ katori dal', items: ['Yellow Dal'], expected: [{ qty: 0.75, unit: 'katori', grams: 113 }] },
  { text: '1/2 katori curd', items: ['Curd'], expected: [{ qty: 0.5, unit: 'katori', grams: 75 }] },
  { text: '1.5 roti', items: ['Chapati'], expected: [{ qty: 1.5, unit: 'pieces', grams: 60 }] },
  { text: '2.5 puri', items: ['Puri'], expected: [{ qty: 2.5, unit: 'pieces', grams: 100 }] },
  { text: '2 ½ roti', items: ['Chapati'], expected: [{ qty: 2.5, unit: 'pieces', grams: 100 }] },
  { text: '2 vada', items: ['Medu Vada'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: '3 samosa', items: ['Samosa'], expected: [{ qty: 3, unit: 'pieces', grams: 195 }] },
  { text: '2 paratha', items: ['Plain Paratha'], expected: [{ qty: 2, unit: 'pieces', grams: 140 }] },
  { text: '2 dosa', items: ['Plain Dosa'], expected: [{ qty: 2, unit: 'pieces', grams: 200 }] },
  { text: '3 boiled eggs', items: ['Boiled Egg'], expected: [{ qty: 3, unit: 'pieces', grams: 150 }] },
  { text: '4 momos', items: ['Veg Momos'], expected: [{ qty: 4, unit: 'pieces', grams: 100 }] },
  { text: 'plate of momos', items: ['Veg Momos'], expected: [{ qty: 6, unit: 'pieces', grams: 150 }] },
  { text: '2 plate momos', items: ['Veg Momos'], expected: [{ qty: 12, unit: 'pieces', grams: 300 }] },
  { text: 'half plate momos', items: ['Veg Momos'], expected: [{ qty: 3, unit: 'pieces', grams: 75 }] },
  { text: '2 glass milk', items: ['Milk'], expected: [{ qty: 2, unit: 'glass', grams: 400 }] },
  { text: '1 glass of lassi', items: ['Sweet Lassi'], expected: [{ qty: 1, unit: 'glass', grams: 200 }] },
  { text: '3 katori dal', items: ['Yellow Dal'], expected: [{ qty: 3, unit: 'katori', grams: 450 }] },
  { text: '100 g paneer', items: ['Plain Paneer'], expected: [{ qty: 100, unit: 'grams', grams: 100 }] },
  { text: '150g rice', items: ['Steamed Rice'], expected: [{ qty: 150, unit: 'grams', grams: 150 }] },
  { text: '250 ml milk', items: ['Milk'], expected: [{ qty: 250, unit: 'ml', grams: 250 }] },
  { text: 'paneer 120 g', items: ['Plain Paneer'], expected: [{ qty: 120, unit: 'grams', grams: 120 }] },
  { text: 'milk 300ml', items: ['Milk'], expected: [{ qty: 300, unit: 'ml', grams: 300 }] },
  { text: '2 idli, 1 vada and sambar', items: ['Idli', 'Medu Vada', 'Sambar'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }, { qty: 1, unit: 'pieces', grams: 40 }, { qty: 1, unit: 'katori', grams: 150 }] },
  { text: 'had 3 paratha + curd', items: ['Plain Paratha', 'Curd'], expected: [{ qty: 3, unit: 'pieces', grams: 210 }, { qty: 1, unit: 'katori', grams: 150 }] },

  // Restricted "do" / "ek" / "a" and non-amounts
  { text: 'do add 2 roti', items: ['Chapati'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'do add roti', items: ['Chapati'], expected: [{ qty: 1, unit: 'pieces', grams: 40 }] },
  { text: 'roti add kar do', items: ['Chapati'], expected: [{ qty: 1, unit: 'pieces', grams: 40 }] },
  { text: 'dal jod do', items: ['Yellow Dal'], expected: [{ qty: 1, unit: 'katori', grams: 150 }] },
  { text: 'at 6 had 2 idli', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: '6 baje 2 roti khaya', items: ['Chapati'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: '8:30 had 3 puri', items: ['Puri'], expected: [{ qty: 3, unit: 'pieces', grams: 120 }] },
  { text: '₹10 wala chips', items: ['Chips'], expected: [{ qty: 1, unit: 'small_packet', grams: 35 }] },
  { text: '10 rupay wala biscuit', items: ['Biscuit'], expected: [{ qty: 1, unit: 'small_packet', grams: 35 }] },
  { text: 'on 12 dec had 2 samosa', items: ['Samosa'], expected: [{ qty: 2, unit: 'pieces', grams: 130 }] },
  { text: 'target 1800 kcal, had 2 egg', items: ['Boiled Egg'], expected: [{ qty: 2, unit: 'pieces', grams: 100 }] },
  { text: '2 5 grain roti', items: ['Chapati'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'had 50-50 biscuit', items: ['50-50 Biscuit'], expected: [{ qty: 1, unit: 'packet', grams: 70 }] },
  { text: 'had 5 star', items: ['5 Star'], expected: [{ qty: 1, unit: 'bar', grams: 40 }] },
  { text: 'had 7up', items: ['7Up'], expected: [{ qty: 1, unit: 'bottle', grams: 250 }] },

  // Hinglish
  { text: '2 roti aur dal khaya', items: ['Chapati', 'Yellow Dal'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }, { qty: 1, unit: 'katori', grams: 150 }] },
  { text: 'do roti kha li', items: ['Chapati'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: 'ek idli aur ek vada', items: ['Idli', 'Medu Vada'], expected: [{ qty: 1, unit: 'pieces', grams: 40 }, { qty: 1, unit: 'pieces', grams: 40 }] },
  { text: 'teen samosa khaya', items: ['Samosa'], expected: [{ qty: 3, unit: 'pieces', grams: 195 }] },
  { text: 'char puri aur chole', items: ['Puri', 'Chole'], expected: [{ qty: 4, unit: 'pieces', grams: 160 }, { qty: 1, unit: 'katori', grams: 150 }] },
  { text: 'chaar paratha', items: ['Plain Paratha'], expected: [{ qty: 4, unit: 'pieces', grams: 280 }] },
  { text: 'paanch biscuit', items: ['Biscuit'], expected: [{ qty: 5, unit: 'pieces', grams: 200 }] },
  { text: 'panch idli', items: ['Idli'], expected: [{ qty: 5, unit: 'pieces', grams: 200 }] },
  { text: 'chhe momos', items: ['Veg Momos'], expected: [{ qty: 6, unit: 'pieces', grams: 150 }] },
  { text: 'che egg', items: ['Boiled Egg'], expected: [{ qty: 6, unit: 'pieces', grams: 300 }] },
  { text: 'saat puri', items: ['Puri'], expected: [{ qty: 7, unit: 'pieces', grams: 280 }] },
  { text: 'aath biscuit', items: ['Biscuit'], expected: [{ qty: 8, unit: 'pieces', grams: 320 }] },
  { text: 'nau momos', items: ['Veg Momos'], expected: [{ qty: 9, unit: 'pieces', grams: 225 }] },
  { text: 'das biscuit', items: ['Biscuit'], expected: [{ qty: 10, unit: 'pieces', grams: 400 }] },
  { text: 'aadha paratha aur aadhi katori dal', items: ['Plain Paratha', 'Yellow Dal'], expected: [{ qty: 0.5, unit: 'pieces', grams: 35 }, { qty: 0.5, unit: 'katori', grams: 75 }] },
  { text: 'dedh dosa', items: ['Plain Dosa'], expected: [{ qty: 1.5, unit: 'pieces', grams: 150 }] },
  { text: 'dhai roti', items: ['Chapati'], expected: [{ qty: 2.5, unit: 'pieces', grams: 100 }] },

  // Devanagari words & digits
  { text: 'दो रोटी और दाल खाया', items: ['Chapati', 'Yellow Dal'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }, { qty: 1, unit: 'katori', grams: 150 }] },
  { text: 'एक इडली और एक वड़ा', items: ['Idli', 'Medu Vada'], expected: [{ qty: 1, unit: 'pieces', grams: 40 }, { qty: 1, unit: 'pieces', grams: 40 }] },
  { text: 'तीन समोसा', items: ['Samosa'], expected: [{ qty: 3, unit: 'pieces', grams: 195 }] },
  { text: 'चार पूरी और छोले', items: ['Puri', 'Chole'], expected: [{ qty: 4, unit: 'pieces', grams: 160 }, { qty: 1, unit: 'katori', grams: 150 }] },
  { text: 'पांच बिस्कुट', items: ['Biscuit'], expected: [{ qty: 5, unit: 'pieces', grams: 200 }] },
  { text: 'छह मोमोज', items: ['Veg Momos'], expected: [{ qty: 6, unit: 'pieces', grams: 150 }] },
  { text: 'सात पूरी', items: ['Puri'], expected: [{ qty: 7, unit: 'pieces', grams: 280 }] },
  { text: 'आठ बिस्कुट', items: ['Biscuit'], expected: [{ qty: 8, unit: 'pieces', grams: 320 }] },
  { text: 'नौ मोमोज', items: ['Veg Momos'], expected: [{ qty: 9, unit: 'pieces', grams: 225 }] },
  { text: 'दस बिस्कुट', items: ['Biscuit'], expected: [{ qty: 10, unit: 'pieces', grams: 400 }] },
  { text: 'आधा पराठा', items: ['Plain Paratha'], expected: [{ qty: 0.5, unit: 'pieces', grams: 35 }] },
  { text: 'डेढ़ डोसा', items: ['Plain Dosa'], expected: [{ qty: 1.5, unit: 'pieces', grams: 150 }] },
  { text: 'ढाई रोटी', items: ['Chapati'], expected: [{ qty: 2.5, unit: 'pieces', grams: 100 }] },
  { text: '२ इडली', items: ['Idli'], expected: [{ qty: 2, unit: 'pieces', grams: 80 }] },
  { text: '३ कटोरी दाल', items: ['Yellow Dal'], expected: [{ qty: 3, unit: 'katori', grams: 450 }] },
  { text: '२ गिलास दूध', items: ['Milk'], expected: [{ qty: 2, unit: 'glass', grams: 400 }] },
  { text: '१०० ग्राम पनीर', items: ['Plain Paneer'], expected: [{ qty: 100, unit: 'grams', grams: 100 }] },
  { text: '२५० एमएल दूध', items: ['Milk'], expected: [{ qty: 250, unit: 'ml', grams: 250 }] },
];

function makeBaseItem(name, overrides = {}) {
  const isPkg = name === 'Chips' || name === '50-50 Biscuit' || name === '5 Star' || name === '7Up';
  return {
    item: name,
    count: 1,
    quantity: 1,
    unit: name === '5 Star' ? 'bar' : name === '7Up' ? 'bottle' : isPkg ? 'packet' : undefined,
    grams: 100,
    low: 80,
    high: 120,
    kcalPer100g: 200,
    proteinPer100g: 5,
    carbsPer100g: 30,
    fatPer100g: 5,
    confidence: 'high',
    ...(isPkg ? { isPackaged: true } : {}),
    ...overrides,
  };
}

function buildFourModelFakes(tc) {
  return [
    {
      label: 'right',
      items: tc.items.map((name, i) => {
        const exp = tc.expected[i];
        return makeBaseItem(name, {
          count: exp.unit === 'pieces' || exp.unit === 'slice' ? Math.max(1, Math.round(exp.qty)) : 1,
          quantity: exp.qty,
          unit: exp.unit,
          grams: exp.grams,
          low: Math.round(exp.grams * 0.85),
          high: Math.round(exp.grams * 1.15),
          explicitAmount: true,
        });
      }),
    },
    {
      label: 'doubled',
      items: tc.items.map((name, i) => {
        const exp = tc.expected[i];
        const doubledQty = Math.min(exp.unit === 'grams' || exp.unit === 'ml' ? 2000 : 20, exp.qty * 2);
        const doubledGrams = Math.min(2000, exp.grams * 2);
        return makeBaseItem(name, {
          count: Math.min(50, Math.max(1, Math.round(doubledQty))),
          quantity: doubledQty,
          unit: exp.unit,
          grams: doubledGrams,
          low: Math.round(doubledGrams * 0.85),
          high: Math.round(doubledGrams * 1.15),
          explicitAmount: true,
        });
      }),
    },
    {
      label: 'one_with_explicit_false',
      items: tc.items.map((name) =>
        makeBaseItem(name, {
          count: 1,
          quantity: 1,
          grams: 50,
          low: 40,
          high: 60,
          explicitAmount: false,
        })
      ),
    },
    {
      label: 'six_with_category_momo',
      items: tc.items.map((name) =>
        makeBaseItem(name, {
          count: 6,
          quantity: 6,
          grams: 150,
          low: 120,
          high: 180,
          category: 'momo',
          explicitAmount: false,
        })
      ),
    },
  ];
}

test('amountParser table has at least 80 sentences and all 4 model fakes give identical results on server and client', () => {
  assert.ok(TABLE_CASES.length >= 80, `Expected >= 80 cases, got ${TABLE_CASES.length}`);

  for (const tc of TABLE_CASES) {
    const fakes = buildFourModelFakes(tc);
    const serverResults = [];
    const clientResults = [];

    for (const fake of fakes) {
      const resp = buildCommandResponse({
        functionCalls: [{ name: 'log_meal', args: { items: fake.items } }],
        transcript: tc.text,
        dishCatalog,
      });
      assert.equal(resp.actions.length, 1, `Server dropped log_meal for "${tc.text}" [${fake.label}]`);
      const outItems = resp.actions[0].nutrition.items.map((it) => ({
        item: it.item,
        count: it.count,
        quantity: it.quantity,
        unit: it.unit,
        grams: it.grams,
      }));
      serverResults.push({ label: fake.label, items: outItems });

      // Client validateProposedAction (pretending fake bypassed server!)
      const clientCheck = validateProposedAction(
        {
          id: 'c1',
          type: 'log_meal',
          tier: 'do',
          args: { items: fake.items },
        },
        {
          todayKey: '2026-12-28',
          screenDayKey: '2026-12-28',
          transcript: tc.text,
        }
      );
      assert.equal(clientCheck.ok, true, `Client rejected log_meal for "${tc.text}" [${fake.label}]: ${clientCheck.reason}`);
      const cItems = clientCheck.action.args.items.map((it) => ({
        item: it.item,
        count: it.count,
        quantity: it.quantity,
        unit: it.unit,
        grams: it.grams,
      }));
      clientResults.push({ label: fake.label, items: cItems });

      // Also verify expected values match directly
      for (let i = 0; i < tc.expected.length; i += 1) {
        const exp = tc.expected[i];
        const sIt = outItems[i];
        const cIt = cItems[i];
        assert.equal(sIt.quantity, exp.qty, `Server qty mismatch for "${tc.text}" [${fake.label}] item=${sIt.item}`);
        assert.equal(sIt.unit, exp.unit, `Server unit mismatch for "${tc.text}" [${fake.label}] item=${sIt.item}`);
        assert.equal(sIt.grams, exp.grams, `Server grams mismatch for "${tc.text}" [${fake.label}] item=${sIt.item}`);
        assert.equal(cIt.quantity, exp.qty, `Client qty mismatch for "${tc.text}" [${fake.label}] item=${cIt.item}`);
        assert.equal(cIt.unit, exp.unit, `Client unit mismatch for "${tc.text}" [${fake.label}] item=${cIt.item}`);
        assert.equal(cIt.grams, exp.grams, `Client grams mismatch for "${tc.text}" [${fake.label}] item=${cIt.item}`);
      }
    }

    // All 4 model fakes must be byte-for-byte identical on server and client!
    for (let f = 1; f < 4; f += 1) {
      assert.deepEqual(
        serverResults[f].items,
        serverResults[0].items,
        `Server mismatch for "${tc.text}" between ${serverResults[0].label} and ${serverResults[f].label}`
      );
      assert.deepEqual(
        clientResults[f].items,
        clientResults[0].items,
        `Client mismatch for "${tc.text}" between ${clientResults[0].label} and ${clientResults[f].label}`
      );
    }
  }
});

test('amountParser wins on draft_add_item, add_item_to_logged_meal, edit_logged_item, and repeat_meal', () => {
  // draft_add_item: model returns 6 with category momo, user said "add 2 idli"
  const draftResp = buildCommandResponse({
    functionCalls: [{
      name: 'draft_add_item',
      args: { item: 'Idli', count: 6, quantity: 6, category: 'momo', grams: 150 },
    }],
    transcript: 'add 2 idli',
    dishCatalog,
  });
  assert.equal(draftResp.actions[0].args.quantity, 2);
  assert.equal(draftResp.actions[0].args.count, 2);
  assert.equal(draftResp.actions[0].args.grams, 80);

  // add_item_to_logged_meal: model returns 1, user said "add 3 puri"
  const addResp = buildCommandResponse({
    functionCalls: [{
      name: 'add_item_to_logged_meal',
      args: { item: 'Puri', count: 1, quantity: 1, grams: 40 },
    }],
    transcript: 'add 3 puri',
    dishCatalog,
  });
  assert.equal(addResp.actions[0].args.quantity, 3);
  assert.equal(addResp.actions[0].args.count, 3);
  assert.equal(addResp.actions[0].args.grams, 120);

  // edit_logged_item: model returns 1, user said "make it 4 roti"
  const editResp = buildCommandResponse({
    functionCalls: [{
      name: 'edit_logged_item',
      args: { item: 'Chapati', count: 1, quantity: 1, grams: 40 },
    }],
    transcript: 'make it 4 roti',
    dishCatalog,
  });
  assert.equal(editResp.actions[0].args.quantity, 4);
  assert.equal(editResp.actions[0].args.count, 4);
  assert.equal(editResp.actions[0].args.grams, 160);

  // repeat_meal extraItem: model returns extraCount 6, user said "repeat lunch and add 2 egg"
  const repeatResp = buildCommandResponse({
    functionCalls: [{
      name: 'repeat_meal',
      args: { sourceDay: 'yesterday', mealType: 'lunch', extraItem: 'Boiled Egg', extraCount: 6 },
    }],
    transcript: 'repeat yesterday lunch and add 2 egg',
    dishCatalog,
  });
  assert.equal(repeatResp.actions[0].args.extraCount, 2);

  // Client normalizeUnquantifiedMealItems ignores explicitAmount: false when user typed a number
  const normalized = normalizeUnquantifiedMealItems(
    [{ item: 'Idli', count: 6, quantity: 6, category: 'momo', explicitAmount: false }],
    'had 2 idli'
  );
  assert.equal(normalized[0].count, 2);
  assert.equal(normalized[0].quantity, 2);
  assert.equal(normalized[0].grams, 80);

  // Direct pure-module check
  const parsedMulti = parseAmountsFromText('2 roti aur dal khaya', ['Chapati', 'Yellow Dal']);
  assert.equal(parsedMulti[0].explicit, true);
  assert.equal(parsedMulti[0].amount, 2);
  assert.equal(parsedMulti[1].explicit, false);
  const parsedSingle = parseAmountForFood('3 katori dal', 'Yellow Dal');
  assert.equal(parsedSingle.amount, 3);
  assert.equal(parsedSingle.unit, 'katori');
  const appliedIdli = applyParsedAmountToItem({ item: 'Idli', category: 'momo', count: 6 }, { found: true, explicit: true, amount: 2, unit: null });
  assert.equal(appliedIdli.count, 2);
  assert.equal(appliedIdli.grams, 80);
});
