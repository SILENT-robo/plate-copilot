import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getBrandChoicesForFood } from '../src/lib/brandFollowUp.js';
import { inferContextualMealType } from '../src/lib/commandRouter.js';
import { inferMealTypeFromClockAndText } from '../src/lib/dayBoundary.js';
import { buildHowMadeQuestion, tagTranscriptPrepSpecificity } from '../src/lib/dishFollowUp.js';
import { validateProposedAction } from '../src/agent/actionValidator.js';
import { resolveFoodAddActions } from '../src/agent/mealAddRouting.js';
import { mergeCarefulResultIntoDraft } from '../src/photo/photoCheckMerge.js';
import { submitCheckCommandTask } from '../src/app/deferredActions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, '..');

test('Item 2: mergeCarefulResultIntoDraft keeps flatbread edgesSeen count over lower quick draft and keeps careful when quick is +1', () => {
  const quickDraftLow = [{
    id: 'r1',
    item: 'Chapati',
    count: 1,
    unit: 'pieces',
    portionType: 'countable',
    grams: 40,
    low: 30,
    high: 50,
    per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
    kcal: 120,
    protein: 4,
    carbs: 21.3,
    fat: 1.8,
    box_2d: [100, 100, 400, 400],
  }];
  const carefulEdges = [{
    item: 'Chapati',
    count: 2,
    unit: 'pieces',
    portionType: 'countable',
    grams: 80,
    low: 60,
    high: 100,
    per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
    kcal: 240,
    protein: 8,
    carbs: 42.6,
    fat: 3.5,
    box_2d: [100, 100, 400, 400],
    pieceBoxCount: 1,
    edgesSeen: 2,
  }];
  const merged = mergeCarefulResultIntoDraft({
    currentItems: quickDraftLow,
    carefulItems: carefulEdges,
  });
  assert.equal(merged.items[0].count, 2);
  assert.equal(merged.items[0].kcal, 240);

  // Quick saw 3, careful saw 2 -> keeps careful's 2
  const quickDraftHigh = [{ ...quickDraftLow[0], count: 3, grams: 120, kcal: 360 }];
  const mergedHigh = mergeCarefulResultIntoDraft({
    currentItems: quickDraftHigh,
    carefulItems: carefulEdges,
  });
  assert.equal(mergedHigh.items[0].count, 2);
});

test('Item 3: typing "2 idli" from a past day does NOT join today open draft', () => {
  const todayKey = '2026-12-28';
  const pastDayKey = '2026-12-26';
  const todayDraft = {
    id: 'draft-today-1',
    dayKey: todayKey,
    mealType: 'dinner',
    source: 'photo',
    items: [{ id: 'd1', item: 'Yellow Dal', quantity: 1, unit: 'katori', grams: 150 }],
  };

  // Case A: model returns log_meal
  const routedLog = resolveFoodAddActions(
    [{
      id: 'a1',
      type: 'log_meal',
      tier: 'do',
      args: { mealType: 'dinner', items: [{ item: 'Idli', count: 2, quantity: 2, unit: 'pieces', grams: 80 }] },
    }],
    {
      transcript: '2 idli',
      todayKey,
      screenDayKey: pastDayKey,
      activeMealType: 'dinner',
      meals: [],
      mealDraft: todayDraft,
    }
  );
  assert.equal(routedLog.length, 1);
  assert.equal(routedLog[0].type, 'log_meal', 'Must NOT convert to draft_add_item for today draft');

  // Case B: model mistakenly returns draft_add_item for past day
  const routedDraft = resolveFoodAddActions(
    [{
      id: 'a2',
      type: 'draft_add_item',
      tier: 'do',
      args: { item: 'Idli', count: 2, quantity: 2, unit: 'pieces', grams: 80 },
    }],
    {
      transcript: '2 idli',
      todayKey,
      screenDayKey: pastDayKey,
      activeMealType: 'dinner',
      meals: [],
      mealDraft: todayDraft,
    }
  );
  assert.equal(routedDraft.length, 1);
  assert.equal(routedDraft[0].type, 'log_meal', 'Must open past day check screen instead of joining today draft');
  assert.equal(routedDraft[0].args.resolvedDayKey, pastDayKey);
  assert.equal(todayDraft.items.length, 1, 'Today draft must remain untouched');

  // Case C: validateProposedAction on past day binds resolvedDayKey to pastDayKey
  const validated = validateProposedAction(routedLog[0], {
    todayKey,
    screenDayKey: pastDayKey,
    activeMealType: 'dinner',
    transcript: '2 idli',
  });
  assert.equal(validated.ok, true);
  assert.equal(validated.action.args.resolvedDayKey, pastDayKey);
  assert.equal(validated.action.args.items[0].quantity, 2);
});

test('Item 4A: "How was it made?" is never asked for packaged foods', () => {
  assert.equal(buildHowMadeQuestion({ item: 'Potato chips', unit: 'packet', grams: 50 }), null);
  assert.equal(buildHowMadeQuestion({ item: 'Chips', isPackaged: true, grams: 50 }), null);
  assert.equal(buildHowMadeQuestion({ item: 'Balaji Wafers', grams: 50 }), null);
  assert.equal(buildHowMadeQuestion({ item: 'Milk', brand: 'Amul', grams: 250 }), null);
  assert.equal(buildHowMadeQuestion({ item: 'Tea', nutritionSource: 'open-food-facts', grams: 150 }), null);
  assert.equal(buildHowMadeQuestion({ item: 'Chapati', nutritionSource: 'from-packet', grams: 80 }), null);
  assert.equal(buildHowMadeQuestion({ item: 'Papad', productId: 'local:1', grams: 15 }), null);

  // Unpackaged mess foods still ask normally
  assert.ok(buildHowMadeQuestion({ item: 'Chapati', count: 2, unit: 'pieces', grams: 80 }));
  assert.ok(buildHowMadeQuestion({ item: 'Papad', count: 2, unit: 'pieces', grams: 30 }));
  assert.ok(buildHowMadeQuestion({ item: 'Milk', count: 1, unit: 'cup', grams: 150 }));

  const untagged = tagTranscriptPrepSpecificity(
    [{ id: 'p1', item: 'Milk', unit: 'packet', isPackaged: true }],
    'had milk'
  );
  assert.equal(untagged[0].prepUnspecified, undefined);
});

test('Item 4B: Balaji shows once in client chips list even with duplicate server rows', () => {
  const duplicateCandidates = [
    { id: 'db:1', name: 'Balaji Simply Salted Wafers', brand: 'Balaji', category: 'chips', per100g: { kcal: 540 } },
    { id: 'db:2', name: 'Balaji Masala Masti Wafers', brand: 'Balaji', category: 'chips', per100g: { kcal: 545 } },
    { id: 'db:3', name: "Lay's Classic Salted", brand: "Lay's", category: 'chips', per100g: { kcal: 547 } },
    { id: 'db:4', name: 'Kurkure Masala Munch', brand: 'Kurkure', category: 'chips', per100g: { kcal: 551 } },
  ];
  const { choices } = getBrandChoicesForFood('chips', [], duplicateCandidates);
  const balajiCount = choices.filter((c) => /balaji/i.test(c.displayName || c.name || '')).length;
  assert.equal(balajiCount, 1, `Expected Balaji once, got ${JSON.stringify(choices.map((c) => c.displayName))}`);
});

test('Item 4C: after 9 PM and before 5 AM with dinner logged, meal foods go to dinner and snacks go to snacks', () => {
  const dinnerLogged = [{ id: 'd1', mealType: 'dinner', items: [{ item: 'Chapati' }] }];
  const times = [
    new Date(2026, 11, 28, 21, 30), // 9:30 PM
    new Date(2026, 11, 29, 1, 0),   // 1:00 AM
    new Date(2026, 11, 29, 3, 45),  // 3:45 AM
  ];

  const dinnerTexts = [
    '2 roti aur dal khaya',
    'had bread and sabzi',
    'rice and curry',
    'दो रोटी और दाल खाया',
  ];
  const snackTexts = [
    'had biscuits',
    'tea',
    'maggi',
    'chips',
    'banana',
  ];

  for (const now of times) {
    for (const text of dinnerTexts) {
      assert.equal(inferMealTypeFromClockAndText(text, now, dinnerLogged), 'dinner', `${now.getHours()}h "${text}"`);
      assert.equal(inferContextualMealType(text, now, dinnerLogged), 'dinner', `ctx ${now.getHours()}h "${text}"`);
      const v = validateProposedAction(
        { id: 'l1', type: 'log_meal', tier: 'do', args: { mealType: 'snacks', items: [{ item: 'Chapati', count: 2 }] } },
        { todayKey: '2026-12-28', screenDayKey: '2026-12-28', activeMealType: 'snacks', transcript: text, now }
      );
      assert.equal(v.action.args.mealType, 'dinner', `validator ${now.getHours()}h "${text}"`);
    }
    for (const text of snackTexts) {
      assert.equal(inferMealTypeFromClockAndText(text, now, dinnerLogged), 'snacks', `${now.getHours()}h "${text}"`);
      assert.equal(inferContextualMealType(text, now, dinnerLogged), 'snacks', `ctx ${now.getHours()}h "${text}"`);
      const v = validateProposedAction(
        { id: 'l2', type: 'log_meal', tier: 'do', args: { mealType: 'dinner', items: [{ item: 'Biscuit', count: 2 }] } },
        { todayKey: '2026-12-28', screenDayKey: '2026-12-28', activeMealType: 'dinner', transcript: text, now }
      );
      assert.equal(v.action.args.mealType, 'snacks', `validator ${now.getHours()}h "${text}"`);
    }
  }
});

test('Merge regression: SecondaryRoutes passes dayKey and returnToDayKey on DayScreen CommandBar', () => {
  const secondarySrc = fs.readFileSync(path.join(clientRoot, 'src/app/SecondaryRoutes.jsx'), 'utf8');
  const dayBlock = secondarySrc.match(/case\s+"day":[\s\S]*?<DayScreen[\s\S]*?\/>/)?.[0] || '';
  assert.ok(dayBlock, 'Expected DayScreen case in SecondaryRoutes.jsx');
  assert.match(dayBlock, /onOpenAsk=\{\(\) => handleOpenAsk\("", \{ dayKey, returnToDayKey: dayKey \}\)\}/);
  assert.match(dayBlock, /onCamera=\{\(\) => handleOpenCameraFlow\(activeMealType, dayKey, \{ returnToDayKey: dayKey \}\)\}/);
  assert.doesNotMatch(dayBlock, /commandBar=\{globalCommandBar\}/);
});

test('Merge regression: deferredActions keeps today mealDraft untouched for past-day flows', async () => {
  const todayKey = '2026-12-28';
  const pastDayKey = '2026-12-26';
  const todayDraft = {
    id: 'draft-today',
    dayKey: todayKey,
    mealType: 'dinner',
    source: 'photo',
    items: [{ id: 'd1', item: 'Yellow Dal', quantity: 1, unit: 'katori', grams: 150 }],
  };
  const pastItem = { id: 'p1', item: 'Idli', quantity: 2, unit: 'pieces', grams: 80 };

  const deferredSrc = fs.readFileSync(path.join(clientRoot, 'src/app/deferredActions.js'), 'utf8');
  assert.match(
    deferredSrc,
    /persistMealDraft:\s*\(val\)\s*=>\s*\{\s*if\s*\(targetDayKey\s*!==\s*todayKey\)\s*return;/
  );

  for (const scenario of [
    { name: 'edit', response: { nextMealType: 'lunch', nextItems: [pastItem], finished: false, discarded: false } },
    { name: 'finish', response: { nextMealType: 'lunch', nextItems: [pastItem], finished: true, discarded: false } },
    { name: 'discard', response: { nextMealType: 'lunch', nextItems: [], finished: false, discarded: true } },
  ]) {
    let state = { deviceId: 'dev-1', meals: [], menu: null, mealDraft: todayDraft };
    let persistCalls = 0;
    let discardCalls = 0;
    let closeCalls = 0;
    let appendedMeals = [];

    await submitCheckCommandTask({
      clean: scenario.name,
      pf: {
        mode: 'check',
        checkMode: 'draft',
        source: 'text',
        draftId: 'draft-past',
        mealType: 'lunch',
        dayKey: pastDayKey,
        targetDayKey: pastDayKey,
        items: [pastItem],
      },
      draftSlot: 'lunch',
      draftItemsNow: [pastItem],
      isOffline: false,
      getAgentRuntime: async () => ({
        buildCommandContextForState: () => ({}),
        applyDraftCommand: async () => scenario.response,
      }),
      stateRef: { current: state },
      todayKey,
      activeMealType: 'lunch',
      conversationMemoryRef: { current: null },
      handleRecordDishMemory: () => {},
      handleDiscardMealDraft: () => {
        discardCalls += 1;
        state = { ...state, mealDraft: null };
      },
      setCheckCommandNotice: () => {},
      setIsCommandBusy: () => {},
      setPhotoFlow: () => {},
      persistState: (updater) => {
        persistCalls += 1;
        state = typeof updater === 'function' ? updater(state) : updater;
      },
      loggedPhotoRequestIdsRef: { current: new Set() },
      closePhotoFlow: () => { closeCalls += 1; },
      resetToHome: () => {},
      photoMergeRef: { current: null },
      draftEditsRef: { current: null },
      pendingPostLogCheckRef: { current: null },
      appendMealWithNotice: (meal) => { appendedMeals.push(meal); },
      setActiveMealType: () => {},
      showMealLoggedToast: () => {},
    });

    assert.equal(persistCalls, 0, `${scenario.name}: must not persist/clear mealDraft for past day`);
    assert.equal(discardCalls, 0, `${scenario.name}: must not discard today draft for past day`);
    assert.deepEqual(state.mealDraft, todayDraft, `${scenario.name}: today mealDraft must remain untouched`);
    if (scenario.name === 'discard') {
      assert.equal(closeCalls, 1, 'discard on past day must closePhotoFlow');
    }
    if (scenario.name === 'finish') {
      assert.equal(appendedMeals.length, 1, 'finish on past day must still log meal');
      assert.equal(appendedMeals[0].dayKey, pastDayKey);
    }
  }
});
