import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDayKey,
  formatShortDate,
  getCurrentMealType,
  getDefaultMealType,
  getLogicalDayKey,
  getWeekdayName,
  inferMealTypeFromClockAndText,
  pickMealTypeOnReopen,
} from '../src/lib/dayBoundary.js';
import { pickInitialMealType } from '../src/home/homeLogic.js';
import { buildCommandContext } from '../src/agent/privacyGuard.js';
import { executeReadTool, resolveReadDayKey } from '../src/agent/readTools.js';
import { resolveDayToken } from '../src/agent/actionValidator.js';
import { buildCodeAnswer } from '../src/agent/answerBuilder.js';
import { buildTimeAwareSuggestions } from '../src/agent/suggestions.js';
import { detectDay } from '../src/lib/commandRouter.js';
import { mergeCarefulResultIntoDraft, normalizeRawPhotoItemWith } from '../src/photo/photoCheckMerge.js';
import { shouldAskWhichBrand, buildTypicalProductForFood } from '../src/lib/brandFollowUp.js';
import { selectOpenQuestionsForMeal } from '../src/lib/dishFollowUp.js';
import { resolveUnknownDishAddition } from '../src/photo/checkLogLogic.js';

// ── ITEM 1: Client draft merge respects lower count unless careful has boxes ─

test('Item 1: mergeCarefulResultIntoDraft keeps lower quick count when careful lacks separate piece boxes', () => {
  const quickDraft = [{
    id: 'p1',
    item: 'Aloo Paratha',
    count: 2,
    unit: 'pieces',
    portionType: 'countable',
    grams: 240,
    low: 200,
    high: 280,
    per100g: { kcal: 260, protein: 6, carbs: 36, fat: 10 },
    kcal: 624,
    protein: 14.4,
    carbs: 86.4,
    fat: 24,
    box_2d: [100, 100, 500, 500],
  }];

  const carefulNoBoxes = [{
    item: 'Aloo Paratha',
    count: 3,
    unit: 'pieces',
    portionType: 'countable',
    grams: 360,
    low: 300,
    high: 420,
    per100g: { kcal: 260, protein: 6, carbs: 36, fat: 10 },
    kcal: 936,
    protein: 21.6,
    carbs: 129.6,
    fat: 36,
    box_2d: [100, 100, 500, 500],
  }];

  const mergedNoBoxes = mergeCarefulResultIntoDraft({
    currentItems: quickDraft,
    carefulItems: carefulNoBoxes,
  });
  assert.equal(mergedNoBoxes.items[0].count, 2);
  assert.equal(mergedNoBoxes.items[0].kcal, 624);

  const carefulWithBoxes = [{
    ...carefulNoBoxes[0],
    pieceBoxCount: 3,
    hasSeparatePieceBoxes: true,
  }];
  const mergedWithBoxes = mergeCarefulResultIntoDraft({
    currentItems: quickDraft,
    carefulItems: carefulWithBoxes,
  });
  assert.equal(mergedWithBoxes.items[0].count, 3);
});

// ── ITEM 2: 5 AM day boundary & unified meal-of-day at 4 critical times ─────

test('Item 2: 5 AM day boundary consistent at 11:50 PM, 12:20 AM, 4:55 AM, 5:05 AM', () => {
  const times = [
    { label: '11:50 PM', now: new Date(2026, 3, 12, 23, 50), expectedDay: '2026-04-12', expectedWeekday: 'sunday', expectedLeft: 26 },
    { label: '12:20 AM', now: new Date(2026, 3, 13, 0, 20), expectedDay: '2026-04-12', expectedWeekday: 'sunday', expectedLeft: 26 },
    { label: '4:55 AM',  now: new Date(2026, 3, 13, 4, 55), expectedDay: '2026-04-12', expectedWeekday: 'sunday', expectedLeft: 26 },
    { label: '5:05 AM',  now: new Date(2026, 3, 13, 5, 5),  expectedDay: '2026-04-13', expectedWeekday: 'monday', expectedLeft: 82 },
  ];

  const meals = [
    {
      id: 'm1',
      dayKey: '2026-04-12',
      mealType: 'lunch',
      items: [{ item: 'Dal Rice', grams: 300, kcal: 500, protein: 56, carbs: 60, fat: 10 }],
    },
  ];
  const targets = { kcal: 2000, protein: 82 };

  for (const t of times) {
    assert.equal(getLogicalDayKey(t.now), t.expectedDay, `${t.label} logical day`);
    assert.equal(getWeekdayName(t.now), t.expectedWeekday, `${t.label} weekday`);
    assert.equal(formatDayKey(t.now), formatDayKey(t.expectedDay), `${t.label} formatDayKey`);
    assert.equal(formatShortDate(t.now), formatShortDate(t.expectedDay), `${t.label} formatShortDate`);

    const ctx = buildCommandContext({ todayMeals: [], targets }, targets, t.now);
    const expectedDayName = t.expectedWeekday.charAt(0).toUpperCase() + t.expectedWeekday.slice(1);
    assert.equal(ctx.day, expectedDayName, `${t.label} context.day must be the app weekday name`);
    assert.equal(/\d{4}-\d{2}-\d{2}/.test(JSON.stringify(ctx)), false, `${t.label} context must never contain a calendar date`);

    assert.equal(resolveReadDayKey('tonight', t.expectedDay), t.expectedDay);
    assert.equal(resolveDayToken('tonight', t.expectedDay), t.expectedDay);
    assert.equal(detectDay('tonight dinner'), 'today');

    const toolRes = executeReadTool(
      { name: 'get_targets_left', args: { day: 'today' } },
      { meals, targets, todayKey: t.expectedDay }
    );
    assert.equal(toolRes.result.proteinLeft, t.expectedLeft, `${t.label} get_targets_left proteinLeft`);

    const codeAns = buildCodeAnswer(
      { type: 'what_is_left', args: { day: 'today' } },
      { meals, todayMeals: meals.filter((m) => m.dayKey === t.expectedDay), targets, todayKey: t.expectedDay }
    );
    assert.ok(
      String(codeAns?.text || codeAns?.heading || '').includes(`${t.expectedLeft} g`) ||
      String(codeAns?.text || codeAns?.heading || '').includes(`${t.expectedLeft}\u00a0g`),
      `${t.label} what_is_left must include ${t.expectedLeft} g, got ${JSON.stringify(codeAns)}`
    );
  }
});

test('Item 2: Home, Check, and suggestions use one meal-of-day function at 1 AM', () => {
  const at1am = new Date(2026, 3, 13, 1, 0);
  const at505am = new Date(2026, 3, 13, 5, 5);
  const noMeals = [];
  const dinnerLogged = [{ id: 'd1', mealType: 'dinner', items: [{ item: 'Roti' }] }];

  // No dinner logged at 1 AM -> dinner everywhere
  assert.equal(getCurrentMealType(noMeals, at1am), 'dinner');
  assert.equal(getDefaultMealType(at1am, noMeals), 'dinner');
  assert.equal(pickMealTypeOnReopen(noMeals, at1am), 'dinner');
  assert.equal(pickInitialMealType(noMeals, at1am), 'dinner');
  assert.equal(inferMealTypeFromClockAndText('2 chapati', at1am, noMeals), 'dinner');

  // Dinner already logged at 1 AM -> dinner for meal foods, snacks for snack foods/default
  assert.equal(getCurrentMealType(dinnerLogged, at1am), 'snacks');
  assert.equal(getDefaultMealType(at1am, dinnerLogged), 'snacks');
  assert.equal(pickMealTypeOnReopen(dinnerLogged, at1am), 'snacks');
  assert.equal(pickInitialMealType(dinnerLogged, at1am), 'snacks');
  assert.equal(inferMealTypeFromClockAndText('2 chapati', at1am, dinnerLogged), 'dinner');
  assert.equal(inferMealTypeFromClockAndText('2 roti aur dal khaya', at1am, dinnerLogged), 'dinner');
  assert.equal(inferMealTypeFromClockAndText('biscuits and tea', at1am, dinnerLogged), 'snacks');
  assert.equal(inferMealTypeFromClockAndText('', at1am, dinnerLogged), 'snacks');

  // 5:05 AM starts a fresh day -> breakfast
  assert.equal(getCurrentMealType(noMeals, at505am), 'breakfast');
  const sug = buildTimeAwareSuggestions({ now: at1am, dayMeals: dinnerLogged });
  assert.ok(Array.isArray(sug));
});

// ── ITEM 3: Client unknown brand mismatch prompt ────────────────────────────

test('Item 3: brandMismatch asks "Which one?" with "Photograph the nutrition table" and keeps read name on Not sure', () => {
  const item = {
    id: 'b1',
    item: 'TestCo Masala Chips',
    brand: 'TestCo',
    brandMismatch: true,
    needsBrandChoice: true,
    questionPrompt: 'Which one?',
    photoActionLabel: 'Photograph the nutrition table',
    brandCandidates: [{ id: 'local:haldiram', displayName: "Haldiram's Masala Chips", per100g: { kcal: 540, protein: 6.5, carbs: 55, fat: 33 } }],
  };

  assert.equal(shouldAskWhichBrand(item), true);
  const questions = selectOpenQuestionsForMeal([item], {
    productCandidatesByItem: { b1: item.brandCandidates },
  });
  const q = questions.get(0);
  assert.ok(q);
  assert.equal(q.kind, 'which_brand');
  assert.equal(q.prompt, 'Which one?');
  assert.equal(q.photoActionLabel, 'Photograph the nutrition table');

  const typical = buildTypicalProductForFood(item);
  assert.equal(typical.displayName, 'TestCo Masala Chips');
});

// ── ITEM 4: Client resolveUnknownDishAddition rejects non-food / gibberish ──

test('Item 4: resolveUnknownDishAddition returns rejection and never creates offline item', async () => {
  const petrolRes = await resolveUnknownDishAddition({
    text: 'petrol',
    isOffline: false,
    logTextFn: async () => ({
      items: [],
      edible: 'no',
      message: "Petrol isn't a food I can log.",
    }),
  });
  assert.equal(petrolRes.items.length, 0);
  assert.equal(petrolRes.rejected?.edible, 'no');
  assert.equal(petrolRes.rejected?.message, "Petrol isn't a food I can log.");

  const gibRes = await resolveUnknownDishAddition({
    text: 'zzqqxx',
    isOffline: false,
    logTextFn: async () => ({
      items: [],
      edible: 'cant_tell',
      unknownTerm: 'zzqqxx',
      message: "I don't know zzqqxx. What is it?",
    }),
  });
  assert.equal(gibRes.items.length, 0);
  assert.equal(gibRes.rejected?.edible, 'cant_tell');
  assert.equal(gibRes.rejected?.message, "I don't know zzqqxx. What is it?");
});

// ── ITEM 5: normalizeRawPhotoItemWith preserves packet metadata ─────────────

test('Item 5: normalizeRawPhotoItemWith preserves packet handoff metadata', () => {
  const norm = normalizeRawPhotoItemWith(
    {
      item: 'TestCo Masala Chips',
      count: 1,
      unit: 'packet',
      grams: 50,
      brand: 'TestCo',
      productId: null,
      barcode: '8901234567890',
      packGrams: 50,
      nutritionSource: 'typical-value',
      needsBrandChoice: true,
      brandMismatch: true,
      brandCandidates: [{ id: 'local:haldiram', displayName: "Haldiram's Chips" }],
      questionPrompt: 'Which one?',
      photoActionLabel: 'Photograph the nutrition table',
    },
    (raw, id) => ({ ...raw, id }),
    'pkt-1'
  );
  assert.equal(norm.brandMismatch, true);
  assert.equal(norm.needsBrandChoice, true);
  assert.equal(norm.packGrams, 50);
  assert.equal(norm.barcode, '8901234567890');
  assert.equal(norm.questionPrompt, 'Which one?');
  assert.equal(norm.photoActionLabel, 'Photograph the nutrition table');
  assert.equal(norm.nutritionSource, 'typical-value');
});
