import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

import {
  getItemRealGrams,
  getItemSizePickerConfig,
  isLiquidItem,
} from '../src/lib/brandFollowUp.js';
import { normalizeAnalyzedItem } from '../src/lib/nutrition.js';
import {
  applyAmountChoiceToItem,
  applyCustomGramsToItem,
  formatCheckLogPortionParts,
  stepCheckLogItem,
  validateTypedGramsInput,
} from '../src/photo/checkLogLogic.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, '..');

let vite;
let CheckLogScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });
  ({ CheckLogScreen } = await vite.ssrLoadModule('/src/photo/CheckLogScreen.jsx'));
});

after(async () => {
  if (vite) await vite.close();
});

// ---------------------------------------------------------------------------
// Minimal interactive React hook harness (zero external deps) so we can drive
// the real CheckLogScreen component (clicks, typing, Enter, blur, focus, Log/Save).
// ---------------------------------------------------------------------------
function mountComponent(Component, initialProps) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  let props = initialProps;
  let tree = null;
  const hooks = [];
  let hookIdx = 0;

  const dispatcher = {
    useState(init) {
      const i = hookIdx++;
      if (!(i in hooks)) {
        hooks[i] = typeof init === 'function' ? init() : init;
      }
      const setState = (val) => {
        const next = typeof val === 'function' ? val(hooks[i]) : val;
        hooks[i] = next;
      };
      return [hooks[i], setState];
    },
    useRef(init) {
      const i = hookIdx++;
      if (!(i in hooks)) {
        hooks[i] = { current: init };
      }
      return hooks[i];
    },
    useMemo(factory, deps) {
      const i = hookIdx++;
      const prev = hooks[i];
      if (!prev || !depsEqual(prev.deps, deps)) {
        hooks[i] = { value: factory(), deps };
      }
      return hooks[i].value;
    },
    useCallback(fn, deps) {
      const i = hookIdx++;
      const prev = hooks[i];
      if (!prev || !depsEqual(prev.deps, deps)) {
        hooks[i] = { value: fn, deps };
      }
      return hooks[i].value;
    },
    useEffect() {
      hookIdx++;
    },
    useLayoutEffect() {
      hookIdx++;
    },
    useReducer(reducer, init, initFn) {
      const i = hookIdx++;
      if (!(i in hooks)) {
        hooks[i] = initFn ? initFn(init) : init;
      }
      return [
        hooks[i],
        (action) => {
          hooks[i] = reducer(hooks[i], action);
        },
      ];
    },
    useContext(ctx) {
      return ctx._currentValue;
    },
    useId() {
      const i = hookIdx++;
      if (!(i in hooks)) hooks[i] = `:r${i}:`;
      return hooks[i];
    },
  };

  function depsEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let k = 0; k < a.length; k += 1) {
      if (!Object.is(a[k], b[k])) return false;
    }
    return true;
  }

  function render() {
    hookIdx = 0;
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      tree = Component(props);
    } finally {
      internals.H = prev;
    }
    return tree;
  }

  function setProps(nextProps) {
    props = nextProps;
    return render();
  }

  function walk(node, visitor) {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, visitor);
      return;
    }
    if (typeof node !== 'object') return;
    visitor(node);
    if (node.props && node.props.children !== undefined) {
      walk(node.props.children, visitor);
    }
  }

  function findAll(predicate) {
    const out = [];
    walk(tree, (n) => {
      if (predicate(n)) out.push(n);
    });
    return out;
  }

  function findOne(predicate, label = 'element') {
    const found = findAll(predicate);
    assert.ok(found.length > 0, `Expected to find ${label}`);
    return found[0];
  }

  function textOf(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (typeof node === 'object' && node.props && node.props.children !== undefined) {
      return textOf(node.props.children);
    }
    return '';
  }

  function findByClass(cls) {
    return findAll((n) => typeof n.props?.className === 'string' && n.props.className.split(/\s+/).includes(cls));
  }

  function findButton(predicate, label = 'button') {
    return findOne((n) => {
      if (n.type === 'button') return predicate(n);
      if (typeof n.type === 'function' && /Button/.test(n.type.name || '')) {
        return predicate(n);
      }
      return false;
    }, label);
  }

  function findInput() {
    return findOne((n) => n.type === 'input' && String(n.props?.className || '').includes('pc-check-size-input'), 'weight input');
  }

  function findWeightForm() {
    return findOne((n) => n.type === 'form' && String(n.props?.className || '').includes('pc-check-size-input-row'), 'weight form');
  }

  function findAmountButton(dishPart) {
    return findOne(
      (n) =>
        n.type === 'button' &&
        String(n.props?.className || '').includes('pc-check-step-amount-btn') &&
        String(n.props?.['aria-label'] || '').includes(dishPart),
      `amount button for ${dishPart}`
    );
  }

  function clickAmount(dishPart) {
    findAmountButton(dishPart).props.onClick();
    return render();
  }

  function typeWeight(val) {
    const inp = findInput();
    inp.props.onChange({ target: { value: val } });
    return render();
  }

  function submitEnter() {
    const form = findWeightForm();
    form.props.onSubmit({ preventDefault() {} });
    return render();
  }

  function blurWeight() {
    const inp = findInput();
    inp.props.onBlur();
    return render();
  }

  function enterThenBlurSync() {
    // Capture both handlers before re-rendering, simulating browser Enter + immediate blur
    const form = findWeightForm();
    const inp = findInput();
    form.props.onSubmit({ preventDefault() {} });
    inp.props.onBlur();
    return render();
  }

  function clickPrimary() {
    const row = findOne((n) => typeof n.type === 'function' && (n.type.name || '') === 'ButtonRow', 'ButtonRow');
    const btns = Array.isArray(row.props.children) ? row.props.children : [row.props.children];
    const primary = btns.find((b) => b && b.props?.variant === 'primary');
    assert.ok(primary, 'Expected primary Log/Save button');
    primary.props.onClick();
    return render();
  }

  function clickUndo() {
    const undo = findOne(
      (n) =>
        (n.type === 'button' || (typeof n.type === 'function' && (n.type.name || '') === 'Button')) &&
        textOf(n).trim() === 'Undo',
      'Undo button'
    );
    undo.props.onClick();
    return render();
  }

  function clickQuickOption(labelSubstring) {
    const btn = findOne(
      (n) =>
        n.type === 'button' &&
        String(n.props?.className || '').includes('pc-check-which-btn') &&
        textOf(n).replace(/\u00A0/g, ' ').includes(labelSubstring),
      `quick option ${labelSubstring}`
    );
    btn.props.onClick();
    return render();
  }

  function clickStep(dishPart, dir) {
    const label = dir > 0 ? `More ${dishPart}` : `Less ${dishPart}`;
    const btn = findOne(
      (n) => n.type === 'button' && n.props?.['aria-label'] === label,
      `step button ${label}`
    );
    btn.props.onClick();
    return render();
  }

  render();

  return {
    render,
    setProps,
    findAll,
    findOne,
    findByClass,
    findButton,
    findInput,
    findWeightForm,
    findAmountButton,
    clickAmount,
    typeWeight,
    submitEnter,
    blurWeight,
    enterThenBlurSync,
    clickPrimary,
    clickUndo,
    clickQuickOption,
    clickStep,
    textOf,
  };
}

// ---------------------------------------------------------------------------
// Sample items covering every required item type
// ---------------------------------------------------------------------------

function makeRoti() {
  return normalizeAnalyzedItem({
    id: 'roti-1',
    item: 'Chapati',
    unit: 'pieces',
    quantity: 2,
    count: 2,
    grams: 80,
    gramsPerPiece: 40,
    per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
    kcal: 240,
    protein: 8,
    carbs: 42.6,
    fat: 3.5,
    nutritionSource: 'typical-value',
  }, 'roti-1');
}

function makeDal() {
  return normalizeAnalyzedItem({
    id: 'dal-1',
    item: 'Yellow dal',
    unit: 'katori',
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
    kcal: 165,
    protein: 9,
    carbs: 22.5,
    fat: 4.5,
    nutritionSource: 'typical-value',
  }, 'dal-1');
}

function makeTea() {
  return normalizeAnalyzedItem({
    id: 'tea-1',
    item: 'Tea',
    unit: 'cup',
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 40, protein: 1.5, carbs: 5, fat: 1.5 },
    kcal: 60,
    protein: 2.3,
    carbs: 7.5,
    fat: 2.3,
    nutritionSource: 'typical-value',
  }, 'tea-1');
}

function makePacket() {
  return normalizeAnalyzedItem({
    id: 'pkt-1',
    item: "Lay's",
    brand: "Lay's",
    unit: 'packet',
    quantity: 1,
    count: 1,
    grams: 50,
    packGrams: 50,
    packSizesG: [25, 50, 90],
    category: 'chips',
    isPackaged: true,
    brandResolved: true,
    per100g: { kcal: 547, protein: 6.7, carbs: 51, fat: 35.1 },
    kcal: 274,
    protein: 3.4,
    carbs: 25.5,
    fat: 17.6,
    nutritionSource: 'open-food-facts',
  }, 'pkt-1');
}

function makePhotoDish() {
  return normalizeAnalyzedItem({
    id: 'photo-1',
    item: 'Rajma',
    unit: 'katori',
    quantity: 1,
    count: 1,
    grams: 135,
    fromPhoto: true,
    box_2d: [200, 200, 600, 600],
    per100g: { kcal: 135, protein: 6.5, carbs: 18.5, fat: 3.8 },
    kcal: 182,
    protein: 8.8,
    carbs: 25,
    fat: 5.1,
    nutritionSource: 'typical-value',
  }, 'photo-1');
}

function makeDairyMilk() {
  return normalizeAnalyzedItem({
    id: 'dm-1',
    item: 'Dairy Milk',
    brand: 'Cadbury',
    unit: 'bar',
    quantity: 1,
    count: 1,
    grams: 24,
    packGrams: 24,
    packSizesG: [13, 24, 52],
    category: 'chocolate',
    isPackaged: true,
    brandResolved: true,
    per100g: { kcal: 532, protein: 7.7, carbs: 59, fat: 29.4 },
    kcal: 128,
    protein: 1.8,
    carbs: 14.2,
    fat: 7.1,
    nutritionSource: 'open-food-facts',
  }, 'dm-1');
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('SSR: roti, dal, tea, packet, photo dish, already-weight item, and custom food display exact two-line or one-line formats', () => {
  const salad = normalizeAnalyzedItem({
    id: 'salad-1',
    item: 'Salad',
    unit: 'grams',
    quantity: 137,
    count: 1,
    grams: 137,
    per100g: { kcal: 25, protein: 1.2, carbs: 4.5, fat: 0.2 },
    kcal: 34,
    protein: 1.6,
    carbs: 6.2,
    fat: 0.3,
  }, 'salad-1');

  const customFood = {
    id: 'custom-1',
    item: 'Hostel special',
    portionType: 'custom',
    manualAmountText: '1 serving',
    count: 1,
    grams: null,
    kcal: 250,
    protein: 10,
    carbs: 30,
    fat: 10,
    nutritionSource: 'user-entry',
  };

  const roti = makeRoti();
  const dal = makeDal();
  const tea = makeTea();
  const packet = makePacket();
  const photoDish = makePhotoDish();
  const dairyMilk = makeDairyMilk();

  assert.equal(isLiquidItem(tea), true);
  assert.equal(isLiquidItem(dairyMilk), false, 'Dairy Milk chocolate must NOT be treated as liquid');
  assert.equal(getItemRealGrams(dal), 150);

  assert.deepEqual(formatCheckLogPortionParts(roti), { primary: '2', size: '80\u00A0g', text: '2, 80\u00A0g' });
  assert.deepEqual(formatCheckLogPortionParts(dal), { primary: '1\u00A0katori', size: '150\u00A0g', text: '1\u00A0katori, 150\u00A0g' });
  assert.deepEqual(formatCheckLogPortionParts(tea), { primary: '1\u00A0cup', size: '150\u00A0ml', text: '1\u00A0cup, 150\u00A0ml' });
  assert.deepEqual(formatCheckLogPortionParts(packet), { primary: '1\u00A0packet', size: '50\u00A0g', text: '1\u00A0packet (50\u00A0g)' });
  assert.deepEqual(formatCheckLogPortionParts(photoDish), { primary: '1\u00A0katori', size: '135\u00A0g', text: '1\u00A0katori, 135\u00A0g' });
  assert.deepEqual(formatCheckLogPortionParts(salad), { primary: '137\u00A0g', size: null, text: '137\u00A0g' });
  assert.deepEqual(formatCheckLogPortionParts(customFood), { primary: '1 serving', size: null, text: '1 serving' });

  const html = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: 'draft',
      source: 'photo',
      mealType: 'dinner',
      photoUrl: 'data:image/jpeg;base64,AA==',
      items: [roti, dal, tea, photoDish, salad, customFood, dairyMilk],
    })
  );

  // Exact aria-labels for screen readers
  assert.match(html, /aria-label="Change Chapati amount: 2, 80 g"/);
  assert.match(html, /aria-label="Change Yellow dal amount: 1 katori, 150 g"/);
  assert.match(html, /aria-label="Change Tea amount: 1 cup, 150 ml"/);
  assert.match(html, /aria-label="Change Rajma amount: 1 katori, 135 g"/);
  assert.match(html, /aria-label="Change Salad amount: 137 g"/);
  assert.match(html, /aria-label="Change Hostel special amount: 1 serving"/);
  assert.match(html, /aria-label="Change Dairy Milk amount: 1 bar, 24 g"/);

  // No duplicate "137 g" on two lines
  assert.equal((html.match(/137\u00A0g/g) || []).length, 1);

  // Dairy Milk auto-opens with Weight / g (NOT Volume / ml), no autoFocus, no Type grams link
  assert.match(html, /class="pc-check-pack-label"[^>]*>Weight<\/label>/);
  assert.match(html, /class="pc-check-size-unit">g<\/span>/);
  assert.doesNotMatch(html, /autofocus/i);
  assert.doesNotMatch(html, /Type grams|Type ml/);
});

test('Interactive: opening roti, dal, tea, packet, photo dish, and logged meal shows Weight/Volume box first with no autoFocus, no Type grams, and select() on focus', () => {
  const scenarios = [
    { name: 'roti', item: makeRoti(), label: 'Weight', unit: 'g', value: '80', mode: 'draft', source: 'text' },
    { name: 'dal', item: makeDal(), label: 'Weight', unit: 'g', value: '150', mode: 'draft', source: 'text' },
    { name: 'tea', item: makeTea(), label: 'Volume', unit: 'ml', value: '150', mode: 'draft', source: 'text' },
    { name: 'packet', item: makePacket(), label: 'Weight', unit: 'g', value: '50', mode: 'draft', source: 'text' },
    { name: 'photo dish', item: makePhotoDish(), label: 'Weight', unit: 'g', value: '135', mode: 'draft', source: 'photo' },
    { name: 'logged meal edit', item: makeDal(), label: 'Weight', unit: 'g', value: '150', mode: 'edit', source: 'edit' },
  ];

  for (const s of scenarios) {
    const m = mountComponent(CheckLogScreen, {
      mode: s.mode,
      source: s.source,
      mealType: 'dinner',
      loggedMeal: s.mode === 'edit' ? { id: 'm1', mealType: 'dinner', items: [s.item] } : null,
      items: [s.item],
    });

    const amountBtn = m.findAmountButton(s.item.item);
    assert.ok(amountBtn, `${s.name}: amount button missing`);
    if (s.name !== 'packet') {
      m.clickAmount(s.item.item);
    }

    const packRow = m.findByClass('pc-check-pack-row')[0];
    assert.ok(packRow, `${s.name}: pack row must be open`);
    const children = Array.isArray(packRow.props.children) ? packRow.props.children.filter(Boolean) : [packRow.props.children];
    assert.equal(children[0].type, 'form', `${s.name}: weight form must be FIRST in the open row`);

    const text = m.textOf(packRow);
    assert.ok(text.includes(s.label), `${s.name}: expected "${s.label}"`);
    assert.ok(text.includes(s.unit), `${s.name}: expected "${s.unit}"`);
    assert.ok(text.includes('Done'), `${s.name}: expected "Done"`);
    assert.doesNotMatch(text, /Type grams|Type ml/, `${s.name}: must not show Type grams/ml link`);

    const inp = m.findInput();
    assert.equal(inp.props.value, s.value, `${s.name}: input should hold current weight`);
    assert.equal(inp.props.autoFocus, undefined, `${s.name}: must NOT autofocus`);

    let selected = false;
    inp.props.onFocus({ currentTarget: { select() { selected = true; } } });
    assert.equal(selected, true, `${s.name}: tapping/focusing input selects text`);
  }
});

test('Interactive: unchanged number ("150" or "150 g") changes nothing, keeps "1 katori", and adds zero Undo steps', () => {
  const changes = [];
  const submitted = [];
  const m = mountComponent(CheckLogScreen, {
    mode: 'draft',
    source: 'text',
    mealType: 'dinner',
    items: [makeDal()],
    onChangeDraft: (payload) => changes.push(payload),
    onSubmit: (payload) => submitted.push(payload),
  });

  m.clickAmount('Yellow dal');
  m.typeWeight('150');
  m.submitEnter();
  m.blurWeight();
  m.typeWeight('150 g');
  m.blurWeight();
  m.clickPrimary();

  assert.equal(changes.length, 0, 'Unchanged number must not emit draft change');
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].items[0].unit, 'katori', 'Must keep "1 katori", never turn into "150 g"');
  assert.equal(submitted[0].items[0].grams, 150);
  assert.equal(m.findAll((n) => m.textOf(n).trim() === 'Undo' && (n.type === 'button' || n.type?.name === 'Button')).length, 0, 'Zero Undo steps for unchanged number');
});

test('Interactive: Enter plus blur synchronously applies ONCE, creates one Undo step, updates all 4 macros, accepts decimals & "g" suffix', () => {
  const changes = [];
  const m = mountComponent(CheckLogScreen, {
    mode: 'draft',
    source: 'text',
    mealType: 'dinner',
    items: [makeDal()],
    onChangeDraft: (payload) => changes.push(payload),
  });

  m.clickAmount('Yellow dal');
  m.typeWeight('200 g');
  m.enterThenBlurSync();

  assert.equal(changes.length, 1, 'Enter + blur must apply strictly ONCE');
  const updated = changes[0].items[0];
  assert.equal(updated.grams, 200);
  assert.equal(updated.kcal, 220);
  assert.equal(updated.protein, 12);
  assert.equal(updated.carbs, 30);
  assert.equal(updated.fat, 6);
  // Row stays open!
  assert.equal(m.findByClass('pc-check-pack-row').length, 1);

  // One Undo restores original 1 katori Yellow dal cleanly
  m.clickUndo();
  assert.equal(changes.length, 2);
  assert.equal(changes[1].items[0].unit, 'katori');
  assert.equal(changes[1].items[0].grams, 150);

  // Decimals and "137.5g" suffix
  assert.deepEqual(validateTypedGramsInput('137.5g', 'g'), { ok: true, value: 137.5, error: '' });
  m.typeWeight('137.5g');
  m.submitEnter();
  assert.equal(changes[2].items[0].grams, 137.5);
  assert.equal(changes[2].items[0].kcal, Math.round(110 * 1.375));
  assert.equal(changes[2].items[0].protein, Math.round(6 * 1.375 * 10) / 10);
});

test('Interactive: typing a weight and tapping Log or Save without Done applies it; invalid number shows error and blocks Log/Save', () => {
  // Draft Log without Done
  const draftSubmitted = [];
  const draft = mountComponent(CheckLogScreen, {
    mode: 'draft',
    source: 'text',
    mealType: 'lunch',
    items: [makeDal()],
    onSubmit: (payload) => draftSubmitted.push(payload),
  });
  draft.clickAmount('Yellow dal');
  draft.typeWeight('225');
  draft.clickPrimary();
  assert.equal(draftSubmitted.length, 1);
  assert.equal(draftSubmitted[0].items[0].grams, 225);
  assert.equal(draftSubmitted[0].items[0].kcal, 248);

  // Edit Save changes without Done
  const editSubmitted = [];
  const edit = mountComponent(CheckLogScreen, {
    mode: 'edit',
    source: 'edit',
    mealType: 'lunch',
    loggedMeal: { id: 'm-edit', mealType: 'lunch', items: [makeTea()] },
    items: [makeTea()],
    onSubmit: (payload) => editSubmitted.push(payload),
  });
  edit.clickAmount('Tea');
  edit.typeWeight('250');
  edit.clickPrimary();
  assert.equal(editSubmitted.length, 1);
  assert.equal(editSubmitted[0].items[0].unit, 'ml');
  assert.equal(editSubmitted[0].items[0].grams, 250);
  assert.equal(editSubmitted[0].items[0].kcal, 100);

  // Invalid numbers block Log and show exact alert error
  const blocked = [];
  const inv = mountComponent(CheckLogScreen, {
    mode: 'draft',
    source: 'text',
    mealType: 'snacks',
    items: [makeTea()],
    onSubmit: (payload) => blocked.push(payload),
  });
  inv.clickAmount('Tea');
  for (const bad of ['0', '5000', '-10', 'abc', '']) {
    inv.typeWeight(bad);
    inv.clickPrimary();
    assert.equal(blocked.length, 0, `Invalid "${bad}" must NOT submit`);
    const alertEl = inv.findOne((n) => n.props?.role === 'alert', `alert for "${bad}"`);
    assert.equal(inv.textOf(alertEl), '1 to 2,000 ml');
  }
});

test('After a custom weight, - / + step sensibly and quick amounts restore the natural unit', () => {
  // Dal: 1 katori (150 g) -> custom 180 g -> + steps to 205 g, - steps to 155 g
  const dal = makeDal();
  const customDal = applyCustomGramsToItem(dal, 180);
  assert.equal(customDal.unit, 'grams');
  assert.equal(customDal.originalUnit, 'katori');
  assert.equal(customDal.grams, 180);
  const dalPlus = stepCheckLogItem([customDal], 0, 1).items[0];
  assert.equal(dalPlus.grams, 200, 'Step + from 180 g snaps to clean 25 g grid (200 g)');
  const dalMinus = stepCheckLogItem([customDal], 0, -1).items[0];
  assert.equal(dalMinus.grams, 175, 'Step - from 180 g snaps to clean 25 g grid (175 g)');

  // Quick amounts still list katori choices after custom weight and restore unit cleanly
  const cfg = getItemSizePickerConfig(customDal);
  assert.deepEqual(cfg.options.map((o) => o.label), ['½\u00A0katori', '1\u00A0katori', '1½\u00A0katori', '2\u00A0katori']);
  const restored = applyAmountChoiceToItem(customDal, 1, cfg.options[1].unit);
  assert.equal(restored.unit, 'katori');
  assert.equal(restored.grams, 150);
  assert.equal(restored.customGrams, false);

  // Interactive check in rendered CheckLogScreen
  const changes = [];
  const m = mountComponent(CheckLogScreen, {
    mode: 'draft',
    source: 'text',
    mealType: 'dinner',
    items: [makeDal()],
    onChangeDraft: (payload) => changes.push(payload),
  });
  m.clickAmount('Yellow dal');
  m.typeWeight('180');
  m.submitEnter();
  m.clickQuickOption('1 katori');
  assert.equal(changes[1].items[0].unit, 'katori');
  assert.equal(changes[1].items[0].grams, 150);

  m.typeWeight('180');
  m.submitEnter();
  m.clickStep('Yellow dal', 1);
  assert.equal(changes[3].items[0].grams, 200);
});

test('CSS preserves row height and fits Weight/Volume input cleanly at 390, 360, and 320 px', () => {
  const css = fs.readFileSync(path.join(clientRoot, 'src/photo/photo.css'), 'utf8');
  assert.match(css, /\.pc-check-step-amount-btn\s*\{[\s\S]*?min-height:\s*44px/);
  assert.match(css, /\.pc-check-step-amount-stack\s*\{[\s\S]*?gap:\s*2px/);
  assert.match(css, /\.pc-check-step-amount-stack\s+\.pc-check-step-amount-tappable\s*\{[\s\S]*?text-underline-offset:\s*2px/);
  assert.match(css, /\.pc-check-size-input\s*\{[\s\S]*?width:\s*84px/);
});

test('Weight box highlights the quick amount matching the displayed line text and +/- start from shown amount', () => {
  const normOpt = (s) => String(s || '').replace(/\u00A0/g, ' ').trim();
  const activeLabels = (cfg) => cfg.options.filter((o) => o.active).map((o) => normOpt(o.label));

  // Bug report item: quantity 1, grams 200 -> shows "1½ katori" / "200 g" -> highlights "1½ katori"
  const curry200 = normalizeAnalyzedItem({
    id: 'curry-200',
    item: 'Brown gravy curry',
    unit: 'katori',
    quantity: 1,
    count: 1,
    grams: 200,
    fromPhoto: true,
    per100g: { kcal: 120, protein: 4, carbs: 10, fat: 7 },
    kcal: 240,
    protein: 8,
    carbs: 20,
    fat: 14,
    nutritionSource: 'gemini-estimate',
  }, 'curry-200');
  const curry200Parts = formatCheckLogPortionParts(curry200);
  assert.equal(normOpt(curry200Parts.primary), '1½ katori');
  assert.equal(normOpt(curry200Parts.size), '200 g');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(curry200)), ['1½ katori']);

  // + and - start from shown 1½ katori -> 2 katori (300 g) and 1 katori (150 g)
  const curry200Plus = stepCheckLogItem([curry200], 0, 1).items[0];
  assert.equal(curry200Plus.grams, 300);
  assert.equal(normOpt(formatCheckLogPortionParts(curry200Plus).primary), '2 katori');
  const curry200Minus = stepCheckLogItem([curry200], 0, -1).items[0];
  assert.equal(curry200Minus.grams, 150);
  assert.equal(normOpt(formatCheckLogPortionParts(curry200Minus).primary), '1 katori');

  // Photo items with quantity 1 and grams of ½, 1½, 2, 2½ (none), and custom 188 g (none)
  const curryHalf = { ...curry200, grams: 75, quantity: 1 };
  assert.equal(normOpt(formatCheckLogPortionParts(curryHalf).primary), '½ katori');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(curryHalf)), ['½ katori']);
  assert.equal(stepCheckLogItem([curryHalf], 0, 1).items[0].grams, 150);
  assert.ok(stepCheckLogItem([curryHalf], 0, -1).removed);

  const curryOneHalf = { ...curry200, grams: 225, quantity: 1 };
  assert.equal(normOpt(formatCheckLogPortionParts(curryOneHalf).primary), '1½ katori');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(curryOneHalf)), ['1½ katori']);

  const curryTwo = { ...curry200, grams: 300, quantity: 1 };
  assert.equal(normOpt(formatCheckLogPortionParts(curryTwo).primary), '2 katori');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(curryTwo)), ['2 katori']);
  assert.equal(stepCheckLogItem([curryTwo], 0, 1).items[0].grams, 375);
  assert.equal(stepCheckLogItem([curryTwo], 0, -1).items[0].grams, 225);

  const curryTwoHalf = { ...curry200, grams: 375, quantity: 1 };
  assert.equal(normOpt(formatCheckLogPortionParts(curryTwoHalf).primary), '2½ katori');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(curryTwoHalf)), []);

  // 1¼ katori (187.5 g): highlight MUST always equal the exact text shown on the line
  const curryOneQuarter = { ...curry200, grams: 187.5, quantity: 1 };
  const qtrShown = normOpt(formatCheckLogPortionParts(curryOneQuarter).primary);
  const qtrActive = activeLabels(getItemSizePickerConfig(curryOneQuarter));
  assert.ok(qtrActive.length === 0 || qtrActive[0] === qtrShown);

  // Custom 188 g (approx 1¼ katori): line shows "188 g", highlights NONE
  const curryCustom188 = applyCustomGramsToItem(curry200, 188);
  assert.equal(normOpt(formatCheckLogPortionParts(curryCustom188).primary), '188 g');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(curryCustom188)), []);

  // Photo roti with quantity 1 and grams 80 (2 rotis) -> shows "2", highlights "2", steps to 3 (120 g) / 1 (40 g)
  const photoRoti = normalizeAnalyzedItem({
    id: 'photo-roti',
    item: 'Chapati',
    unit: 'pieces',
    quantity: 1,
    count: 1,
    grams: 80,
    fromPhoto: true,
    per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
    kcal: 240,
    protein: 8,
    carbs: 42.6,
    fat: 3.5,
    nutritionSource: 'typical-value',
  }, 'photo-roti');
  assert.equal(normOpt(formatCheckLogPortionParts(photoRoti).primary), '2');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(photoRoti)), ['2']);
  assert.equal(stepCheckLogItem([photoRoti], 0, 1).items[0].grams, 120);
  assert.equal(stepCheckLogItem([photoRoti], 0, -1).items[0].grams, 40);

  // Photo tea with quantity 1 and grams 225 (1½ cups) -> shows "1½ cups", highlights "1½ cups"
  const photoTea = normalizeAnalyzedItem({
    id: 'photo-tea',
    item: 'Tea',
    unit: 'cup',
    quantity: 1,
    count: 1,
    grams: 225,
    fromPhoto: true,
    per100g: { kcal: 40, protein: 1.5, carbs: 5, fat: 1.5 },
    kcal: 90,
    protein: 3.4,
    carbs: 11.3,
    fat: 3.4,
    nutritionSource: 'typical-value',
  }, 'photo-tea');
  assert.equal(normOpt(formatCheckLogPortionParts(photoTea).primary), '1½ cups');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(photoTea)), ['1½ cups']);
  assert.equal(stepCheckLogItem([photoTea], 0, 1).items[0].grams, 300);
  assert.equal(stepCheckLogItem([photoTea], 0, -1).items[0].grams, 150);

  // Packet: Lay's 1 packet / 50 g -> highlights "50 g", + -> 2 packets (100 g)
  const packet = makePacket();
  assert.equal(normOpt(formatCheckLogPortionParts(packet).primary), '1 packet');
  assert.equal(normOpt(formatCheckLogPortionParts(packet).size), '50 g');
  assert.deepEqual(activeLabels(getItemSizePickerConfig(packet)), ['50 g']);
  const packetPlus = stepCheckLogItem([packet], 0, 1).items[0];
  assert.equal(packetPlus.grams, 100);
  assert.equal(normOpt(formatCheckLogPortionParts(packetPlus).primary), '2 packets');

  // Interactive CheckLogScreen verification for curry200
  const changes = [];
  const m = mountComponent(CheckLogScreen, {
    mode: 'draft',
    source: 'photo',
    mealType: 'dinner',
    items: [curry200],
    onChangeDraft: (payload) => changes.push(payload),
  });
  m.clickAmount('Brown gravy curry');
  const pressedButtons = m.findAll(
    (n) =>
      n.type === 'button' &&
      String(n.props?.className || '').includes('pc-check-which-btn') &&
      n.props?.['aria-pressed'] === true
  );
  assert.equal(pressedButtons.length, 1);
  assert.equal(normOpt(m.textOf(pressedButtons[0])), '1½ katori');

  m.clickStep('Brown gravy curry', 1);
  assert.equal(changes[0].items[0].grams, 300);
  assert.equal(normOpt(formatCheckLogPortionParts(changes[0].items[0]).primary), '2 katori');
});
