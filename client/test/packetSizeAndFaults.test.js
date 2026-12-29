import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

import {
  applyProductToItem,
  formatNaturalUnitLabel,
  getBrandChoicesForFood,
  getItemSizePickerConfig,
  getPackagedFoodKind,
  isExplicitAddNewLineUtterance,
  shouldAskWhichBrand,
} from '../src/lib/brandFollowUp.js';
import { matchReplyToOpenQuestion, selectOpenQuestionsForMeal } from '../src/lib/dishFollowUp.js';
import { formatNaturalPortion, formatStoryPortion } from '../src/lib/portions.js';
import { formatCleanPortion } from '../src/lib/commandRouter.js';
import { normalizeAnalyzedItem } from '../src/lib/nutrition.js';
import { createStorage, STORAGE_KEY } from '../src/lib/storage.js';
import { formatDiffPortion } from '../src/home/homeLogic.js';
import { buildDaySlots, formatDayDishLabel } from '../src/week/weekLogic.js';
import { validateProposedAction } from '../src/agent/actionValidator.js';
import * as checkLogLogic from '../src/photo/checkLogLogic.js';
import {
  applyAmountChoiceToItem,
  applyCustomGramsToItem,
  applyOneBiscuitToItem,
  applyPackSizeToItem,
  formatCheckLogPortion,
  parseBarSizeChangeCommand,
  stepCheckLogItem,
} from '../src/photo/checkLogLogic.js';
import { applyDraftCommand, submitAgentCommand } from '../src/app/agentController.js';
import { createAgentHandlers } from '../src/app/agentHandlers.js';
import { resolveRenamedItem } from '../src/agent/actionFoodLookup.js';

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

function makeMemoryBackend() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
  };
}

function makeChipsLine(overrides = {}) {
  return normalizeAnalyzedItem({
    id: 'chips-1',
    item: 'Chips',
    unit: 'packet',
    quantity: 1,
    count: 1,
    grams: 90,
    packGrams: 90,
    packSizesG: [90],
    per100g: { kcal: 536, protein: 6.5, carbs: 52, fat: 33 },
    kcal: Math.round(536 * 0.9),
    protein: Math.round(6.5 * 0.9 * 10) / 10,
    carbs: Math.round(52 * 0.9 * 10) / 10,
    fat: Math.round(33 * 0.9 * 10) / 10,
    category: 'chips',
    form: 'packaged',
    isPackaged: true,
    nutritionSource: 'typical-value',
    brandResolved: false,
    needsBrandChoice: true,
    ...overrides,
  }, overrides.id || 'chips-1');
}

const LAYS_PRODUCT = {
  id: 'local:lays-mm',
  name: "Lay's India's Magic Masala",
  displayName: "Lay's Magic Masala",
  brand: "Lay's",
  unit: 'packet',
  packGrams: 90,
  gramsPerUnit: 90,
  packSizesG: [90],
  per100g: { kcal: 534, protein: 6.7, carbs: 52.8, fat: 32.8 },
  category: 'chips',
  allergens: [],
  allergensKnown: false,
  nutritionSource: 'open-food-facts',
};

const KURKURE_PRODUCT = {
  id: 'local:kurkure',
  name: 'Kurkure Masala Munch',
  displayName: 'Kurkure',
  brand: 'Kurkure',
  unit: 'packet',
  packGrams: 75,
  gramsPerUnit: 75,
  packSizesG: [25, 50, 75],
  per100g: { kcal: 551, protein: 6.3, carbs: 56.4, fat: 33.4 },
  category: 'chips',
  allergens: [],
  allergensKnown: false,
  nutritionSource: 'open-food-facts',
};

// ───────────────────────────────────────────────────────────────────────────
// Point 1: Size / Amount picker options across all required foods
// ───────────────────────────────────────────────────────────────────────────

test('Point 1: getItemSizePickerConfig covers chips, namkeen, biscuits, chocolate, Maggi, cold drink, dal, and roti', () => {
  // Chips (owner's Lay's with only 90 g in data -> 25, 50, 90 g + Type grams)
  const chipsCfg = getItemSizePickerConfig(makeChipsLine());
  assert.equal(chipsCfg.mode, 'packaged');
  assert.equal(chipsCfg.label, 'Size:');
  assert.equal(chipsCfg.unitSuffix, 'g');
  assert.equal(chipsCfg.weightLabel, 'Weight');
  assert.equal(chipsCfg.currentWeight, 90);
  assert.deepEqual(chipsCfg.options.map((o) => o.grams), [25, 50, 90]);
  assert.equal(chipsCfg.options.find((o) => o.grams === 90)?.active, true);
  assert.equal(chipsCfg.options.find((o) => o.grams === 50)?.active, false);

  // Namkeen
  const namkeenCfg = getItemSizePickerConfig(normalizeAnalyzedItem({
    item: 'Namkeen',
    unit: 'packet',
    quantity: 1,
    count: 1,
    grams: 50,
    packGrams: 50,
    category: 'namkeen',
    isPackaged: true,
    per100g: { kcal: 570, protein: 9, carbs: 43, fat: 40 },
  }, 'namkeen-1'));
  assert.equal(namkeenCfg.label, 'Size:');
  assert.deepEqual(namkeenCfg.options.map((o) => o.grams), [25, 50, 90]);

  // Biscuits (50 g, 100 g, and 1 biscuit; existing brand question unchanged!)
  const biscuitsLine = normalizeAnalyzedItem({
    item: 'Biscuits',
    unit: 'pieces',
    quantity: 3,
    count: 3,
    grams: 21,
    gramsPerPiece: 7,
    category: 'biscuits',
    isPackaged: true,
    needsBrandChoice: true,
    per100g: { kcal: 460, protein: 7, carbs: 72, fat: 16 },
  }, 'bisc-1');
  assert.equal(shouldAskWhichBrand(biscuitsLine), true);
  assert.equal(getBrandChoicesForFood('Biscuits').choices.length, 6);
  const biscCfg = getItemSizePickerConfig(biscuitsLine);
  assert.equal(biscCfg.label, 'Size:');
  assert.equal(biscCfg.options[0].kind, 'one_biscuit');
  assert.equal(biscCfg.options[0].label, '1 biscuit');
  assert.equal(biscCfg.options[0].active, true);
  assert.deepEqual(
    biscCfg.options.filter((o) => o.kind !== 'one_biscuit').map((o) => o.grams).slice(0, 2),
    [50, 100]
  );

  // Chocolate (13, 25, 40 g)
  const chocCfg = getItemSizePickerConfig(normalizeAnalyzedItem({
    item: 'Dairy Milk',
    brand: 'Cadbury',
    unit: 'bar',
    quantity: 1,
    count: 1,
    grams: 25,
    packGrams: 25,
    category: 'chocolate',
    isPackaged: true,
    brandResolved: true,
    per100g: { kcal: 532, protein: 7.7, carbs: 59, fat: 29.4 },
  }, 'choc-1'));
  assert.equal(chocCfg.label, 'Size:');
  assert.deepEqual(chocCfg.options.map((o) => o.grams), [13, 25, 40]);
  assert.equal(chocCfg.options.find((o) => o.grams === 25)?.active, true);

  // Maggi (70 g and 4-pack, 280 g)
  const maggiCfg = getItemSizePickerConfig(normalizeAnalyzedItem({
    item: 'Maggi',
    brand: 'Maggi',
    unit: 'packet',
    quantity: 1,
    count: 1,
    grams: 70,
    packGrams: 70,
    packSizesG: [70, 280],
    category: 'noodles',
    isPackaged: true,
    brandResolved: true,
    per100g: { kcal: 427, protein: 8, carbs: 63.5, fat: 15.7 },
  }, 'maggi-1'));
  assert.equal(maggiCfg.label, 'Size:');
  assert.deepEqual(maggiCfg.options.map((o) => o.grams), [70, 280]);
  assert.equal(maggiCfg.options[1].label, '4-pack, 280\u00A0g');
  assert.equal(maggiCfg.autoOpen, true);

  // Cold drink (200, 250, 600, 750 ml)
  const drinkCfg = getItemSizePickerConfig(normalizeAnalyzedItem({
    item: 'Coca-Cola',
    brand: 'Coca-Cola',
    unit: 'bottle',
    quantity: 1,
    count: 1,
    grams: 250,
    packGrams: 250,
    category: 'cold drink',
    form: 'drink',
    isPackaged: true,
    brandResolved: true,
    per100g: { kcal: 44, protein: 0, carbs: 10.9, fat: 0 },
  }, 'coke-1'));
  assert.equal(drinkCfg.label, 'Size:');
  assert.equal(drinkCfg.unitSuffix, 'ml');
  assert.deepEqual(drinkCfg.options.map((o) => o.grams), [200, 250, 600, 750]);
  assert.equal(drinkCfg.options.find((o) => o.grams === 250)?.active, true);

  // Dal (other food: ½, 1, 1½, 2 katori + Type grams)
  const dalCfg = getItemSizePickerConfig(normalizeAnalyzedItem({
    item: 'Yellow Dal',
    unit: 'katori',
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
  }, 'dal-1'));
  assert.equal(dalCfg.mode, 'other');
  assert.equal(dalCfg.label, 'Amount:');
  assert.deepEqual(dalCfg.options.map((o) => o.qty), [0.5, 1, 1.5, 2]);
  assert.deepEqual(dalCfg.options.map((o) => o.label), ['½\u00A0katori', '1\u00A0katori', '1½\u00A0katori', '2\u00A0katori']);
  assert.equal(dalCfg.options[1].active, true);

  // Roti / Chapati (other food: ½, 1, 1½, 2 + Type grams)
  const rotiCfg = getItemSizePickerConfig(normalizeAnalyzedItem({
    item: 'Chapati',
    unit: 'pieces',
    quantity: 2,
    count: 2,
    grams: 80,
    gramsPerPiece: 40,
    per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
  }, 'roti-1'));
  assert.equal(rotiCfg.mode, 'other');
  assert.equal(rotiCfg.label, 'Amount:');
  assert.deepEqual(rotiCfg.options.map((o) => o.qty), [0.5, 1, 1.5, 2]);
  assert.deepEqual(rotiCfg.options.map((o) => o.label), ['½', '1', '1½', '2']);
  assert.equal(rotiCfg.options[3].active, true);
});

test('Point 1: applyPackSizeToItem, applyOneBiscuitToItem, applyAmountChoiceToItem, applyCustomGramsToItem, stepping, persistence, and Home/Day display', () => {
  // 2 packets of chips changed from 90 g -> 50 g -> "2 packets (50 g each)"
  const twoChips = makeChipsLine({ quantity: 2, count: 2, grams: 180, packGrams: 90 });
  const resized = applyPackSizeToItem(twoChips, 50);
  assert.equal(resized.quantity, 2);
  assert.equal(resized.count, 2);
  assert.equal(resized.packGrams, 50);
  assert.equal(resized.grams, 100);
  assert.equal(resized.kcal, 536);
  assert.equal(resized.protein, 6.5);
  assert.equal(resized.carbs, 52);
  assert.equal(resized.fat, 33);
  assert.equal(formatCheckLogPortion(resized), '2\u00A0packets (50\u00A0g each)');
  assert.equal(formatDiffPortion(resized), '2\u00A0packets (50\u00A0g each)');
  assert.equal(formatDayDishLabel(resized, 0), 'Chips, 2\u00A0packets (50\u00A0g each)');

  // − and + still change the NUMBER of packets at 50 g each
  const upThree = stepCheckLogItem([resized], 0, 1).items[0];
  assert.equal(upThree.count, 3);
  assert.equal(upThree.packGrams, 50);
  assert.equal(upThree.grams, 150);
  assert.equal(formatCheckLogPortion(upThree), '3\u00A0packets (50\u00A0g each)');

  // Custom grams (from-packet keeps null missing macros!)
  const packetWithMissing = makeChipsLine({
    quantity: 2,
    count: 2,
    grams: 180,
    packGrams: 90,
    nutritionSource: 'from-packet',
    per100g: { kcal: 540, protein: 7, carbs: null, fat: 33 },
    carbs: null,
  });
  const customPacket = applyCustomGramsToItem(packetWithMissing, 37);
  assert.equal(customPacket.quantity, 2);
  assert.equal(customPacket.packGrams, 37);
  assert.equal(customPacket.grams, 74);
  assert.equal(customPacket.kcal, Math.round(540 * 0.74));
  assert.equal(customPacket.carbs, null);

  // Small custom grams (e.g. 3 g) preserved by storage reload
  const tinyCustom = applyCustomGramsToItem(makeChipsLine({ quantity: 1, count: 1, grams: 50, packGrams: 50 }), 3);
  assert.equal(tinyCustom.customGrams, true);
  assert.equal(tinyCustom.grams, 3);

  // Biscuits toggle: pieces -> 50 g packet -> 1 biscuit
  const biscuits = normalizeAnalyzedItem({
    id: 'b1',
    item: 'Parle-G',
    brand: 'Parle',
    unit: 'pieces',
    quantity: 3,
    count: 3,
    grams: 16.5,
    gramsPerPiece: 5.5,
    per100g: { kcal: 451, protein: 6.7, carbs: 78.2, fat: 12.5 },
    category: 'biscuits',
    isPackaged: true,
    brandResolved: true,
  }, 'b1');
  const bisc50 = applyPackSizeToItem(biscuits, 50);
  assert.equal(bisc50.unit, 'packet');
  assert.equal(bisc50.packGrams, 50);
  assert.equal(bisc50.grams, 50);
  const biscOne = applyOneBiscuitToItem(bisc50, 5.5);
  assert.equal(biscOne.unit, 'pieces');
  assert.equal(biscOne.quantity, 1);
  assert.equal(biscOne.grams, 5.5);

  // Other food: Dal 1½ katori
  const dal = normalizeAnalyzedItem({
    id: 'd1',
    item: 'Yellow Dal',
    unit: 'katori',
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
  }, 'd1');
  const dal15 = applyAmountChoiceToItem(dal, 1.5);
  assert.equal(dal15.quantity, 1.5);
  assert.equal(dal15.grams, 225);
  assert.equal(dal15.kcal, Math.round(110 * 2.25));
  assert.equal(formatCheckLogPortion(dal15), '1½\u00A0katori');

  // Storage round-trip keeps packGrams, grams, quantity, count, customGrams
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);
  const saved = {
    meals: [{
      id: 'meal-1',
      dayKey: '2026-12-29',
      mealType: 'snacks',
      timestamp: Date.now(),
      items: [resized, tinyCustom],
    }],
  };
  storage.saveState({ ...storage.loadState().state, ...saved });
  const reloaded = storage.loadState().state;
  const reloadedChips = reloaded.meals[0].items[0];
  assert.equal(reloadedChips.packGrams, 50);
  assert.equal(reloadedChips.grams, 100);
  assert.equal(reloadedChips.quantity, 2);
  assert.equal(reloaded.meals[0].items[1].grams, 3);
  const slots = buildDaySlots(reloaded.meals, '2026-12-29');
  assert.ok(slots[2].summaryText.includes('2\u00A0packets (50\u00A0g each)'));
});

test('Point 1 (bar): "make it 50 g", "it was the small packet", "chote wala", "₹10 wala", "half the packet"', async () => {
  const chips90 = makeChipsLine({ quantity: 2, count: 2, grams: 180, packGrams: 90 });

  assert.deepEqual(parseBarSizeChangeCommand('make it 50 g', [chips90]), { kind: 'grams', grams: 50, unit: 'grams' });
  assert.deepEqual(parseBarSizeChangeCommand('it was the small packet', [chips90]), { kind: 'small_packet' });
  assert.deepEqual(parseBarSizeChangeCommand('chote wala', [chips90]), { kind: 'small_packet' });
  assert.deepEqual(parseBarSizeChangeCommand('₹10 wala', [chips90]), { kind: 'price_pack', rupees: 10 });
  assert.deepEqual(parseBarSizeChangeCommand('half the packet', [chips90]), { kind: 'half_packet' });

  const noSend = async () => {
    throw new Error('Size commands should work deterministically without calling the model');
  };

  // "make it 50 g" keeps 2 packets -> 2 packets (50 g each)
  const r50 = await applyDraftCommand({
    text: 'make it 50 g',
    draftMealType: 'snacks',
    draftItems: [chips90],
    sendCommand: noSend,
  });
  assert.equal(r50.ok, true);
  assert.equal(r50.nextItems[0].count, 2);
  assert.equal(r50.nextItems[0].packGrams, 50);
  assert.equal(r50.nextItems[0].grams, 100);
  assert.equal(formatCheckLogPortion(r50.nextItems[0]), '2\u00A0packets (50\u00A0g each)');

  // "it was the small packet" -> 25 g small packet for chips
  const rSmall = await applyDraftCommand({
    text: 'it was the small packet',
    draftMealType: 'snacks',
    draftItems: [makeChipsLine()],
    sendCommand: noSend,
  });
  assert.equal(rSmall.ok, true);
  assert.equal(rSmall.nextItems[0].unit, 'small_packet');
  assert.equal(rSmall.nextItems[0].packGrams, 25);
  assert.equal(rSmall.nextItems[0].grams, 25);

  // "chote wala" -> 25 g small packet
  const rChote = await applyDraftCommand({
    text: 'chote wala',
    draftMealType: 'snacks',
    draftItems: [makeChipsLine()],
    sendCommand: noSend,
  });
  assert.equal(rChote.ok, true);
  assert.equal(rChote.nextItems[0].packGrams, 25);
  assert.equal(rChote.nextItems[0].unit, 'small_packet');

  // "₹10 wala" -> 25 g for chips
  const r10 = await applyDraftCommand({
    text: '₹10 wala',
    draftMealType: 'snacks',
    draftItems: [makeChipsLine()],
    sendCommand: noSend,
  });
  assert.equal(r10.ok, true);
  assert.equal(r10.nextItems[0].packGrams, 25);
  assert.equal(r10.nextItems[0].grams, 25);

  // "half the packet" -> 90 g -> 45 g
  const rHalf = await applyDraftCommand({
    text: 'half the packet',
    draftMealType: 'snacks',
    draftItems: [makeChipsLine()],
    sendCommand: noSend,
  });
  assert.equal(rHalf.ok, true);
  assert.equal(rHalf.nextItems[0].packGrams, 45);
  assert.equal(rHalf.nextItems[0].grams, 45);
});

test('Point 1 (UI SSR & CSS): tappable amount button with dotted underline, 44px touch target, single open row, Edit mode, and 390/360/320 px responsiveness', () => {
  const chipsResolved = applyProductToItem(makeChipsLine(), {
    ...LAYS_PRODUCT,
    packSizesG: [25, 50, 90],
  });
  const dalItem = normalizeAnalyzedItem({
    id: 'dal-1',
    item: 'Yellow Dal',
    unit: 'katori',
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
    nutritionSource: 'typical-value',
  }, 'dal-1');

  const html = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: 'edit',
      source: 'edit',
      mealType: 'snacks',
      items: [chipsResolved, dalItem],
    })
  );

  // Every line's amount between - and + is a tappable button with dotted underline on both lines
  assert.equal((html.match(/pc-check-step-amount-btn/g) || []).length, 2);
  assert.equal((html.match(/pc-check-step-amount-tappable/g) || []).length, 4);
  // Multi-size resolved product auto-shows Pack size: row with Weight box first and Done
  assert.equal((html.match(/pc-check-pack-row/g) || []).length, 1);
  assert.match(html, /class="pc-check-pack-label"[^>]*>Weight<\/label>/);
  assert.match(html, />Done</);
  assert.doesNotMatch(html, /Type grams|Type ml/);
  assert.match(html, /pc-check-which-btn--active/);

  // CSS rules for dotted underline, 44px touch area, and narrow screens (390/360/320 px)
  const css = fs.readFileSync(path.join(clientRoot, 'src/photo/photo.css'), 'utf8');
  assert.match(css, /\.pc-check-step-amount-btn\s*\{[\s\S]*?min-height:\s*44px/);
  assert.match(css, /\.pc-check-step-amount-btn\s*\{[\s\S]*?min-width:\s*44px/);
  assert.match(css, /\.pc-check-step-amount-tappable\s*\{[\s\S]*?text-decoration-style:\s*dotted/);
  assert.match(css, /\.pc-check-size-input-row/);
  assert.match(css, /@media\s*\(max-width:\s*350px\)/);
});

// ───────────────────────────────────────────────────────────────────────────
// Point 2 (HIGH): brand answer replaces open "Which ones?" line, never duplicates
// ───────────────────────────────────────────────────────────────────────────

test('Point 2: typing "lays", "Lay\'s magic masala", or "kurkure" replaces Chips line (keeping count & size); "also/and/add/aur ek" adds a second line', async () => {
  assert.equal(isExplicitAddNewLineUtterance('lays'), false);
  assert.equal(isExplicitAddNewLineUtterance("Lay's magic masala"), false);
  assert.equal(isExplicitAddNewLineUtterance('kurkure'), false);
  assert.equal(isExplicitAddNewLineUtterance('also lays'), true);
  assert.equal(isExplicitAddNewLineUtterance('and a kurkure'), true);
  assert.equal(isExplicitAddNewLineUtterance('add lays'), true);
  assert.equal(isExplicitAddNewLineUtterance('aur ek lays'), true);
  assert.equal(getPackagedFoodKind('Chips'), 'chips');
  assert.equal(getPackagedFoodKind("Lay's magic masala"), 'chips');
  assert.equal(getPackagedFoodKind('kurkure'), 'chips');

  const chipsLine = makeChipsLine({ quantity: 2, count: 2, grams: 100, packGrams: 50 });
  const fakeResolve = async ({ query }) => {
    if (/magic\s*masala/i.test(query)) return { product: LAYS_PRODUCT };
    if (/kurkure/i.test(query)) return { product: KURKURE_PRODUCT };
    if (/lay'?s/i.test(query)) return { product: { ...LAYS_PRODUCT, displayName: "Lay's" } };
    return null;
  };

  for (const reply of ['lays', "Lay's magic masala", 'kurkure']) {
    const res = await applyDraftCommand({
      text: reply,
      draftMealType: 'snacks',
      draftItems: [chipsLine],
      resolveProductFn: fakeResolve,
      sendCommand: async () => {
        throw new Error(`Brand reply "${reply}" should replace the open line directly without duplicating`);
      },
    });
    assert.equal(res.ok, true, `"${reply}" ok`);
    assert.equal(res.nextItems.length, 1, `"${reply}" must NOT create a second line`);
    assert.equal(res.nextItems[0].count, 2, `"${reply}" keeps packet count 2`);
    assert.equal(res.nextItems[0].packGrams, 50, `"${reply}" keeps packet size 50 g`);
    assert.equal(res.nextItems[0].grams, 100, `"${reply}" keeps total grams 100 g`);
    assert.equal(res.nextItems[0].brandResolved, true, `"${reply}" closes question`);
    assert.equal(res.nextItems[0].needsBrandChoice, false, `"${reply}" closes question`);
    assert.ok(res.nextItems[0].kcal > 400, `"${reply}" computes real calories`);
  }

  // Even if server erroneously returns draft_add_item for a brand without add words, unbranded Chips is replaced!
  const serverAddRes = await applyDraftCommand({
    text: 'doritos',
    draftMealType: 'snacks',
    draftItems: [makeChipsLine({ quantity: 1, count: 1, grams: 50, packGrams: 50 })],
    resolveProductFn: async () => ({
      product: {
        id: 'local:doritos',
        name: 'Doritos Nacho Cheese',
        displayName: 'Doritos',
        brand: 'Doritos',
        unit: 'packet',
        packGrams: 82,
        per100g: { kcal: 500, protein: 7, carbs: 60, fat: 25 },
        category: 'chips',
        nutritionSource: 'open-food-facts',
      },
    }),
    sendCommand: async () => ({
      actions: [{
        type: 'draft_add_item',
        args: { item: 'Doritos', brand: 'Doritos', unit: 'packet', quantity: 1, isPackaged: true, category: 'chips' },
      }],
    }),
  });
  assert.equal(serverAddRes.nextItems.length, 1, 'Server draft_add_item without add word must replace unbranded Chips');
  assert.equal(serverAddRes.nextItems[0].packGrams, 50);

  // Explicit add words DO add a second line
  for (const addPhrase of ['also lays', 'and a kurkure', 'add lays', 'aur ek lays']) {
    const isKurkure = /kurkure/i.test(addPhrase);
    const openQs = selectOpenQuestionsForMeal([chipsLine], { source: 'text' });
    assert.equal(matchReplyToOpenQuestion(addPhrase, openQs), null, `"${addPhrase}" must NOT match open question`);

    const addRes = await applyDraftCommand({
      text: addPhrase,
      draftMealType: 'snacks',
      draftItems: [chipsLine],
      resolveProductFn: fakeResolve,
      sendCommand: async () => ({
        actions: [{
          type: 'draft_add_item',
          args: {
            item: isKurkure ? 'Kurkure' : "Lay's",
            brand: isKurkure ? 'Kurkure' : "Lay's",
            unit: 'packet',
            quantity: 1,
            isPackaged: true,
            category: 'chips',
          },
        }],
      }),
    });
    assert.equal(addRes.nextItems.length, 2, `"${addPhrase}" MUST add a second line`);
  }

  // submitAgentCommand also replaces line via open draft instead of adding
  let draftNow = { id: 'draft-1', dayKey: '2026-12-29', mealType: 'snacks', source: 'text', items: [chipsLine] };
  const submitRes = await submitAgentCommand({
    text: "Lay's magic masala",
    todayKey: '2026-12-29',
    screenDayKey: '2026-12-29',
    stateRef: { current: { mealDraft: draftNow, meals: [], menu: null, preferences: { allergies: [] }, rememberedProducts: [] } },
    resolveProductFn: fakeResolve,
    handlers: {
      open_draft_check: async (action) => {
        draftNow = { ...draftNow, items: action.args.items };
        return { ok: true, openedDraft: true };
      },
    },
    sendCommand: async () => { throw new Error('Must answer open question directly'); },
  });
  assert.equal(submitRes.action, 'answered_open_question');
  assert.equal(draftNow.items.length, 1);
  assert.equal(draftNow.items[0].packGrams, 50);
  assert.equal(draftNow.items[0].brandResolved, true);
});

// ───────────────────────────────────────────────────────────────────────────
// Point 3: "it was lays magic masala" looks up nutrition and closes question
// ───────────────────────────────────────────────────────────────────────────

test('Point 3: "it was lays magic masala" renames with real nutrition (never 0 kcal/0 g) and closes question', async () => {
  const chipsLine = makeChipsLine({ quantity: 1, count: 1, grams: 50, packGrams: 50 });

  const resolved = await resolveRenamedItem(chipsLine, "Lay's Magic Masala", {
    resolveProductFn: async () => ({ product: LAYS_PRODUCT }),
  });
  assert.equal(resolved.item, "Lay's Magic Masala");
  assert.equal(resolved.packGrams, 50);
  assert.equal(resolved.grams, 50);
  assert.ok(resolved.kcal > 200, `Expected non-zero kcal, got ${resolved.kcal}`);
  assert.equal(resolved.needsBrandChoice, false);
  assert.equal(resolved.brandResolved, true);
  assert.equal(resolved.notSure, false);

  // Via applyDraftCommand directly (no model call)
  const direct = await applyDraftCommand({
    text: 'it was lays magic masala',
    draftMealType: 'snacks',
    draftItems: [chipsLine],
    resolveProductFn: async () => ({ product: LAYS_PRODUCT }),
    sendCommand: async () => { throw new Error('Should resolve directly'); },
  });
  assert.equal(direct.nextItems.length, 1);
  assert.equal(direct.nextItems[0].grams, 50);
  assert.ok(direct.nextItems[0].kcal > 200);
  assert.equal(direct.nextItems[0].brandResolved, true);
  assert.equal(direct.nextItems[0].needsBrandChoice, false);

  // Via agentHandlers draft_rename_item & rename_logged_item
  let state = {
    deviceId: 'd-1',
    mealDraft: { id: 'dr-1', dayKey: '2026-12-29', mealType: 'snacks', items: [chipsLine] },
    meals: [{ id: 'm-1', dayKey: '2026-12-29', mealType: 'snacks', timestamp: Date.now(), items: [chipsLine] }],
  };
  const handlers = createAgentHandlers({
    stateRef: { get current() { return state; } },
    todayKey: '2026-12-29',
    tomorrowKey: '2026-12-30',
    activeMealType: 'snacks',
    lastActionUndoRef: { current: null },
    persistState: (fn) => { state = typeof fn === 'function' ? fn(state) : fn; },
    handleUpdateMeal: (meal) => { state = { ...state, meals: state.meals.map((m) => (m.id === meal.id ? meal : m)) }; },
    resolveProductFn: async () => ({ product: LAYS_PRODUCT }),
  });

  const draftRenRes = await handlers.draft_rename_item({
    type: 'draft_rename_item',
    args: { oldItem: 'Chips', newItem: "Lay's Magic Masala" },
  });
  assert.equal(draftRenRes.ok, true);
  assert.equal(state.mealDraft.items[0].item, "Lay's Magic Masala");
  assert.ok(state.mealDraft.items[0].kcal > 200);
  assert.equal(state.mealDraft.items[0].needsBrandChoice, false);
  assert.equal(state.mealDraft.items[0].brandResolved, true);

  const mealRenRes = await handlers.rename_logged_item({
    type: 'rename_logged_item',
    args: { oldItem: 'Chips', newItem: "Lay's Magic Masala" },
  });
  assert.equal(mealRenRes.ok, true);
  assert.equal(state.meals[0].items[0].item, "Lay's Magic Masala");
  assert.ok(state.meals[0].items[0].kcal > 200);
  assert.equal(state.meals[0].items[0].needsBrandChoice, false);
  assert.equal(state.meals[0].items[0].brandResolved, true);
});

// ───────────────────────────────────────────────────────────────────────────
// Point 4: "52 g lays" -> 1 packet (52 g), brand keeps size, >= 60 g never small
// ───────────────────────────────────────────────────────────────────────────

test('Point 4 (client): "52 g lays" validates and displays as "1 packet (52 g)", brand choice keeps 45 g, >= 60 g never called small', () => {
  const validated = validateProposedAction(
    {
      id: 'a-52',
      type: 'log_meal',
      tier: 'do',
      args: {
        mealType: 'snacks',
        items: [{
          item: "Lay's",
          brand: "Lay's",
          unit: 'grams',
          quantity: 52,
          count: 1,
          grams: 52,
          isPackaged: true,
          form: 'packaged',
          category: 'chips',
        }],
      },
    },
    { todayKey: '2026-12-29', screenDayKey: '2026-12-29', transcript: '52 g lays' }
  );
  assert.equal(validated.ok, true);
  const item52 = validated.action.args.items[0];
  assert.equal(item52.unit, 'packet');
  assert.equal(item52.quantity, 1);
  assert.equal(item52.count, 1);
  assert.equal(item52.packGrams, 52);
  assert.equal(item52.grams, 52);
  assert.equal(formatCheckLogPortion(item52), '1\u00A0packet (52\u00A0g)');
  assert.equal(formatDiffPortion(item52), '1\u00A0packet (52\u00A0g)');

  // Choosing Lay's on "1 small packet (45 g)" keeps 45 g
  const small45 = makeChipsLine({ unit: 'small_packet', quantity: 1, count: 1, grams: 45, packGrams: 45 });
  const afterLays = applyProductToItem(small45, LAYS_PRODUCT);
  assert.equal(afterLays.unit, 'small_packet');
  assert.equal(afterLays.packGrams, 45);
  assert.equal(afterLays.grams, 45);
  assert.equal(formatCheckLogPortion(afterLays), '1\u00A0packet (45\u00A0g)');

  // Packet >= 60 g is NEVER called small
  for (const g of [60, 70, 90]) {
    const big = normalizeAnalyzedItem({
      id: `big-${g}`,
      item: "Lay's",
      unit: 'small_packet',
      quantity: 1,
      count: 1,
      grams: g,
      packGrams: g,
      isPackaged: true,
    }, `big-${g}`);
    assert.equal(big.unit, 'packet', `${g} g must normalize from small_packet to packet`);
    assert.doesNotMatch(formatNaturalPortion(big), /small/i);
    assert.doesNotMatch(formatCheckLogPortion(big), /small/i);
  }
});

// ───────────────────────────────────────────────────────────────────────────
// Finish packet size change: Items 1, 2, 3, 4, 6
// ───────────────────────────────────────────────────────────────────────────

test('Items 1 & 2: two-line check screen amount, no ellipsis, never "small packet", dotted underline, one-line elsewhere', () => {
  // Never "small packet" anywhere — even for 25 g or 45 g small_packet items
  for (const g of [25, 45, 50]) {
    const item = normalizeAnalyzedItem({
      id: `sp-${g}`,
      item: "Lay's",
      brand: "Lay's",
      unit: 'small_packet',
      quantity: 1,
      count: 1,
      grams: g,
      packGrams: g,
      per100g: { kcal: 547, protein: 6.7, carbs: 51, fat: 35.1 },
      isPackaged: true,
      brandResolved: true,
    }, `sp-${g}`);
    for (const txt of [
      formatNaturalPortion(item),
      formatCheckLogPortion(item),
      formatStoryPortion(item),
      formatDayDishLabel(item, 0),
      formatCleanPortion(item),
      formatDiffPortion(item),
      formatNaturalUnitLabel('small_packet', 1),
      formatNaturalUnitLabel('small_packet', 2),
    ]) {
      assert.doesNotMatch(txt, /small packet/i, `Never show "small packet": got "${txt}"`);
    }
  }

  // formatCheckLogPortionParts
  assert.equal(typeof checkLogLogic.formatCheckLogPortionParts, 'function', 'formatCheckLogPortionParts must be exported');

  const chips1 = normalizeAnalyzedItem({
    id: 'c1',
    item: "Lay's",
    brand: "Lay's",
    unit: 'packet',
    quantity: 1,
    count: 1,
    grams: 50,
    packGrams: 50,
    per100g: { kcal: 547, protein: 6.7, carbs: 51, fat: 35.1 },
    nutritionSource: 'open-food-facts',
    brandResolved: true,
    isPackaged: true,
  }, 'c1');
  const chips2 = applyPackSizeToItem({ ...chips1, quantity: 2, count: 2, grams: 100 }, 50);
  const drink1 = normalizeAnalyzedItem({
    id: 'dr1',
    item: 'Coca-Cola',
    brand: 'Coca-Cola',
    unit: 'bottle',
    quantity: 1,
    count: 1,
    grams: 250,
    packGrams: 250,
    form: 'drink',
    category: 'cold drink',
    per100g: { kcal: 44, protein: 0, carbs: 10.9, fat: 0 },
    nutritionSource: 'open-food-facts',
    brandResolved: true,
    isPackaged: true,
  }, 'dr1');
  const dal = normalizeAnalyzedItem({
    id: 'dal1',
    item: 'Yellow Dal',
    unit: 'katori',
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
  }, 'dal1');
  const roti = normalizeAnalyzedItem({
    id: 'roti1',
    item: 'Chapati',
    unit: 'pieces',
    quantity: 2,
    count: 2,
    grams: 80,
    gramsPerPiece: 40,
    per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
  }, 'roti1');
  const tea = normalizeAnalyzedItem({
    id: 'tea1',
    item: 'Tea',
    unit: 'cup',
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 40, protein: 1.5, carbs: 5, fat: 1.5 },
  }, 'tea1');

  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(chips1), {
    primary: '1\u00A0packet',
    size: '50\u00A0g',
    text: '1\u00A0packet (50\u00A0g)',
  });
  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(chips2), {
    primary: '2\u00A0packets',
    size: '50\u00A0g each',
    text: '2\u00A0packets (50\u00A0g each)',
  });
  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(drink1), {
    primary: '1\u00A0bottle',
    size: '250\u00A0ml',
    text: '1\u00A0bottle (250\u00A0ml)',
  });
  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(dal), {
    primary: '1\u00A0katori',
    size: '150\u00A0g',
    text: '1\u00A0katori, 150\u00A0g',
  });
  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(roti), {
    primary: '2',
    size: '80\u00A0g',
    text: '2, 80\u00A0g',
  });
  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(tea), {
    primary: '1\u00A0cup',
    size: '150\u00A0ml',
    text: '1\u00A0cup, 150\u00A0ml',
  });

  // Home, Day, and bar keep one line
  assert.equal(formatDiffPortion(chips1), '1\u00A0packet (50\u00A0g)');
  assert.equal(formatDayDishLabel(chips1, 0), "Lay's, 1\u00A0packet (50\u00A0g)");
  assert.equal(formatCleanPortion(chips1), '1\u00A0packet (50\u00A0g)');

  // SSR render CheckLogScreen with packaged + plain rows
  const html = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: 'draft',
      source: 'text',
      mealType: 'snacks',
      items: [chips1, chips2, drink1, dal, roti, tea],
    })
  );
  assert.equal((html.match(/pc-check-step-amount-stack/g) || []).length, 6, 'All 6 rows use two-line amount + weight stack');
  assert.equal((html.match(/pc-check-step-amount-tappable/g) || []).length, 12, 'Both lines on all 6 rows have dotted underline');
  assert.equal((html.match(/pc-check-step-amount-size pc-check-step-amount-tappable/g) || []).length, 6);
  assert.equal((html.match(/pc-check-step-amount-primary pc-check-step-amount-tappable/g) || []).length, 6);
  assert.doesNotMatch(html, /small packet/i);

  // CSS: zero ellipsis truncation on amount/size
  const css = fs.readFileSync(path.join(clientRoot, 'src/photo/photo.css'), 'utf8');
  const tapMatch = /\.pc-check-step-amount-tappable\s*\{([^}]*)\}/.exec(css);
  assert.ok(tapMatch, '.pc-check-step-amount-tappable rule must exist');
  assert.match(tapMatch[1], /text-decoration-style:\s*dotted/);
  assert.doesNotMatch(tapMatch[1], /text-overflow:\s*ellipsis/);
  assert.doesNotMatch(tapMatch[1], /overflow:\s*hidden/);
  assert.doesNotMatch(tapMatch[1], /max-width:/);
  assert.doesNotMatch(css, /\.pc-check-step-amount-tappable\s*\{[^}]*max-width:/);
  assert.doesNotMatch(css, /\.pc-check-stepper\s*\{[^}]*max-width:/);
});

test('Item 3 (client): mismatched packGrams vs grams reconciled and every check/saved line matches grams * per100g', () => {
  const mismatched = normalizeAnalyzedItem({
    id: 'mis-1',
    item: 'Chips',
    unit: 'packet',
    quantity: 1,
    count: 1,
    grams: 50,
    packGrams: 90,
    per100g: { kcal: 500, protein: 6, carbs: 54, fat: 30 },
    kcal: 250,
    protein: 3,
    carbs: 27,
    fat: 15,
    category: 'chips',
    isPackaged: true,
  }, 'mis-1');
  assert.equal(mismatched.grams, 50);
  assert.equal(mismatched.packGrams, 50);
  assert.equal(mismatched.kcal, 250);
  assert.equal(mismatched.carbs, 27);
  assert.equal(formatCheckLogPortion(mismatched), '1\u00A0packet (50\u00A0g)');

  // Brand choice on chips line without size defaults to 50 g even if product says 90 g
  const noSizeChips = {
    id: 'chips-ns',
    item: 'Chips',
    unit: 'packet',
    quantity: 1,
    count: 1,
    category: 'chips',
    needsBrandChoice: true,
    brandResolved: false,
  };
  const resolvedChips = applyProductToItem(noSizeChips, {
    ...LAYS_PRODUCT,
    packGrams: 90,
    gramsPerUnit: 90,
    packSizesG: [25, 50, 90],
  });
  assert.equal(resolvedChips.grams, 50);
  assert.equal(resolvedChips.packGrams, 50);
  assert.equal(resolvedChips.kcal, Math.round(534 * 0.5));
  assert.equal(resolvedChips.carbs, Math.round(52.8 * 0.5 * 10) / 10);

  // Verify every saved line stays consistent through storage round-trip
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);
  const itemsToSave = [
    mismatched,
    resolvedChips,
    applyPackSizeToItem(resolvedChips, 90),
    applyCustomGramsToItem(resolvedChips, 33),
  ];
  storage.saveState({
    ...storage.loadState().state,
    meals: [{ id: 'm-cons', dayKey: '2026-12-29', mealType: 'snacks', timestamp: Date.now(), items: itemsToSave }],
  });
  const loaded = storage.loadState().state.meals[0].items;
  for (const it of loaded) {
    const qty = Number(it.quantity ?? it.count ?? 1);
    assert.equal(it.grams, it.packGrams * qty);
    assert.equal(it.kcal, Math.round((it.grams * it.per100g.kcal) / 100));
    assert.ok(Math.abs(it.carbs - Math.round((it.grams * it.per100g.carbs) / 10) / 10) <= 0.11);
    assert.ok(formatCheckLogPortion(it).includes(String(Math.round(it.packGrams))));
  }
});

test('Item 4: drinks show "Volume" / "ml", food rows show "Weight" / "g" with no "Type grams" link', () => {
  const drink = normalizeAnalyzedItem({
    id: 'dr-ml',
    item: 'Coca-Cola',
    brand: 'Coca-Cola',
    unit: 'bottle',
    quantity: 1,
    count: 1,
    grams: 250,
    packGrams: 250,
    packSizesG: [200, 250, 600, 750],
    category: 'cold drink',
    form: 'drink',
    isPackaged: true,
    brandResolved: true,
    per100g: { kcal: 44, protein: 0, carbs: 10.9, fat: 0 },
  }, 'dr-ml');
  const chips = makeChipsLine({ grams: 50, packGrams: 50, brandResolved: true, packSizesG: [25, 50, 90] });

  assert.equal(getItemSizePickerConfig(drink).weightLabel, 'Volume');
  assert.equal(getItemSizePickerConfig(drink).unitSuffix, 'ml');
  assert.equal(getItemSizePickerConfig(chips).weightLabel, 'Weight');
  assert.equal(getItemSizePickerConfig(chips).unitSuffix, 'g');

  const html = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: 'draft',
      source: 'text',
      mealType: 'snacks',
      items: [drink],
    })
  );
  assert.match(html, /class="pc-check-pack-label"[^>]*>Volume<\/label>/);
  assert.match(html, /class="pc-check-size-unit">ml<\/span>/);
  assert.doesNotMatch(html, /Type grams|Type ml/);
});

test('Item 6: weight input validation ("1 to 2,000 g"), typing 33, +, logging, and Edit', () => {
  assert.equal(typeof checkLogLogic.validateTypedGramsInput, 'function', 'validateTypedGramsInput must be exported');

  for (const bad of ['', '   ', '0', '5000', 'abc', '-5']) {
    const r = checkLogLogic.validateTypedGramsInput(bad, 'g');
    assert.equal(r.ok, false, `"${bad}" must fail validation`);
    assert.equal(r.error, '1 to 2,000 g');
  }
  assert.equal(checkLogLogic.validateTypedGramsInput('0', 'ml').error, '1 to 2,000 ml');
  assert.deepEqual(checkLogLogic.validateTypedGramsInput('33', 'g'), { ok: true, value: 33, error: '' });
  assert.deepEqual(checkLogLogic.validateTypedGramsInput('33g', 'g'), { ok: true, value: 33, error: '' });
  assert.deepEqual(checkLogLogic.validateTypedGramsInput('33.5 g', 'g'), { ok: true, value: 33.5, error: '' });

  // Form uses noValidate + type="text" inputMode="decimal" with no autoFocus so JS validation runs and keyboard stays closed on open
  const screenSrc = fs.readFileSync(path.join(clientRoot, 'src/photo/CheckLogScreen.jsx'), 'utf8');
  assert.match(screenSrc, /pc-check-size-input-row[\s\S]{0,120}noValidate/);
  assert.match(screenSrc, /type="text"[\s\S]{0,80}inputMode="decimal"[\s\S]{0,120}pc-check-size-input/);
  const inputBlock = screenSrc.match(/<input[\s\S]*?pc-check-size-input[\s\S]*?\/>/)?.[0] || '';
  assert.ok(inputBlock, 'Expected pc-check-size-input element');
  assert.doesNotMatch(inputBlock, /autoFocus/);

  // 33 g -> + -> save -> Edit keeps it
  const baseChips = normalizeAnalyzedItem({
    id: 'l-33',
    item: "Lay's",
    brand: "Lay's",
    unit: 'packet',
    quantity: 1,
    count: 1,
    grams: 50,
    packGrams: 50,
    per100g: { kcal: 547, protein: 6.7, carbs: 51, fat: 35.1 },
    nutritionSource: 'open-food-facts',
    brandResolved: true,
    isPackaged: true,
  }, 'l-33');
  const item33 = applyCustomGramsToItem(baseChips, 33);
  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(item33), {
    primary: '1\u00A0packet',
    size: '33\u00A0g',
    text: '1\u00A0packet (33\u00A0g)',
  });
  assert.equal(item33.kcal, Math.round(547 * 0.33));

  const two33 = stepCheckLogItem([item33], 0, 1).items[0];
  assert.deepEqual(checkLogLogic.formatCheckLogPortionParts(two33), {
    primary: '2\u00A0packets',
    size: '33\u00A0g each',
    text: '2\u00A0packets (33\u00A0g each)',
  });
  assert.equal(two33.grams, 66);
  assert.equal(two33.kcal, Math.round(547 * 0.66));

  const backend = makeMemoryBackend();
  const storage = createStorage(backend);
  storage.saveState({
    ...storage.loadState().state,
    meals: [{ id: 'm-33', dayKey: '2026-12-29', mealType: 'snacks', timestamp: Date.now(), items: [two33] }],
  });
  const saved = storage.loadState().state.meals[0].items[0];
  assert.equal(saved.packGrams, 33);
  assert.equal(saved.grams, 66);
  assert.equal(saved.kcal, Math.round(547 * 0.66));
  const editHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: 'edit',
      source: 'edit',
      mealType: 'snacks',
      loggedMeal: { id: 'm-33', mealType: 'snacks', items: [saved] },
      items: [saved],
    })
  );
  assert.ok(editHtml.includes('2\u00A0packets'));
  assert.ok(editHtml.includes('33\u00A0g each'));
  assert.ok(editHtml.includes(`${Math.round(547 * 0.66)}\u00A0kcal`));
});
