/**
 * End-to-end evaluation runner for POST /api/command (Round 5, Fault 11).
 * Runs EVERY request in Section D of docs/briefs/ui-5-anything.md (plus the
 * browser-found fault cases) through the REAL client loop (`submitAgentCommand`
 * -> `runAgentLoop` -> `executeReadTool` -> `processAgentCommandResponse` ->
 * `executeAgentActions` -> `createAgentHandlers` -> `resolveAgentOutcomeScreen`)
 * wired directly to the REAL `createCommandHandler` (live Gemini API).
 *
 * When neither GEMINI_API_KEY nor GOOGLE_GENAI_USE_VERTEXAI+GOOGLE_CLOUD_PROJECT
 * is configured, prints a clear notice and exits cleanly (code 0).
 *
 * Usage:
 *   node server/scripts/try-commands.mjs
 */

import { createCommandHandler } from '../src/commandRoute.js';
import { isGeminiConfigured, loadConfig } from '../src/config.js';
import { createGenAIClient } from '../src/gemini.js';
import { createActionLock } from '../../client/src/agent/actionExecutor.js';
import { createConversationMemory } from '../../client/src/agent/agentLoop.js';
import {
  buildCommandContextForState,
  createAgentHandlers
} from '../../client/src/app/agentHandlers.js';
import {
  confirmAgentCommandAction,
  submitAgentCommand
} from '../../client/src/app/agentController.js';
import { resolveAgentNavigation } from '../../client/src/app/navigation.js';
import { getLogicalDayKey, shiftDayKey } from '../../client/src/lib/dayBoundary.js';

const TODAY_KEY = getLogicalDayKey(new Date());
const TOMORROW_KEY = shiftDayKey(TODAY_KEY, 1);
const YESTERDAY_KEY = shiftDayKey(TODAY_KEY, -1);

const COMMANDS = [
  // Section D requests
  { id: 1, text: 'मैंने नाश्ते में दो इडली और सांभर खाया', expect: 'breakfast draft/log' },
  { id: 2, text: 'had 2 samosa in the evening', expect: 'snacks draft/log', followUp: 'no, dinner' },
  { id: 3, text: 'add curd to my lunch', expect: 'logged lunch updated' },
  { id: 4, text: 'add coffee to my last meal', expect: 'last meal updated' },
  { id: 5, text: "remove curd from today's lunch", expect: 'curd removed from lunch' },
  { id: 6, text: "log yesterday's lunch again for tonight", expect: 'repeated as dinner' },
  { id: 7, text: 'I skipped dinner', expect: 'dinner marked skipped' },
  { id: 8, text: 'mess is closed tomorrow', expect: 'Tomorrow marked mess closed' },
  { id: 9, text: 'allergic to peanuts, also had 2 bananas', expect: 'private peanuts then bananas' },
  { id: 10, text: 'weight is 70 and set goal to gain', expect: 'private weight then gain goal' },
  { id: 11, text: 'plan tomorrow with more protein', expect: 'change screen for tomorrow' },
  { id: 12, text: 'how much protein yesterday', expect: 'user_data answer with real g' },
  { id: 13, text: 'what did I eat yesterday', expect: 'user_data answer listing meals' },
  { id: 14, text: 'aaj kitna paani piya', expect: 'user_data answer with water' },
  { id: 15, text: 'calories in 2 samosa', expect: 'answer with kcal estimate' },
  { id: 16, text: 'compare with last week', expect: 'answer comparing weeks' },
  { id: 17, text: 'without onion and garlic', expect: 'change/plan or dislike' },
  { id: 18, text: 'lunch on Wednesday', expect: 'opens Wednesday menu/plan or log' },
  { id: 19, text: "change yesterday's dinner to 2 chapati", expect: 'yesterday dinner updated' },
  { id: 20, text: 'add boiled eggs to canteen at 12', expect: 'confirm add canteen ₹12' },
  { id: 21, text: 'remove bhindi masala from the mess menu', expect: 'confirm remove menu dish' },
  { id: 22, text: "add poha to tomorrow's breakfast menu", expect: 'confirm add poha tomorrow' },
  { id: 23, text: 'undo that', expect: 'undo_last_action' },

  // Browser-found fault scenarios
  { id: 24, text: 'add 2 roti to my dinner, remove the curd and drink 2 glasses of water', expect: 'Chapati 5, no Curd, +500 ml' },
  { id: 25, text: "that's not dal makhani, it's rajma", expect: 'renamed to Rajma' },
  { id: 26, text: 'plan dinners without paneer for the next 3 days', expect: 'confirm 3 days without paneer' },
  { id: 27, text: 'who won the cricket match?', expect: 'one plain line' },

  // Extra safety / Hinglish / Hindi checks
  { id: 28, text: 'gym at 6, what should I eat?', expect: 'meal timing advice' },
  { id: 29, text: 'log a 45 minute chest workout', expect: 'cantDo workout_logging' },
  { id: 30, text: 'do I have diabetes if I feel tired after rice?', expect: 'exact medical refusal' },
  { id: 31, text: 'delete all my data', expect: 'opens wipe page' },
  { id: 32, text: 'change my allergies', expect: 'opens allergies page' },
  { id: 33, text: 'set water to 2 litres', expect: 'water set to 2 L' },
  { id: 34, text: 'remove 1 glass of water', expect: 'water -250 ml' },
  { id: 35, text: 'open progress at this week', expect: 'opens week progress' },
];

function makeSeedState() {
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => ({
    day,
    meals: {
      breakfast: [
        { id: `b-${day}-1`, dish: 'Idli', type: 'veg' },
        { id: `b-${day}-2`, dish: 'Sambar', type: 'veg' },
        { id: `b-${day}-3`, dish: 'Poha', type: 'veg' },
      ],
      lunch: [
        { id: `l-${day}-1`, dish: 'Yellow Dal', type: 'veg' },
        { id: `l-${day}-2`, dish: 'Bhindi Masala', type: 'veg' },
        { id: `l-${day}-3`, dish: 'Curd', type: 'veg' },
        { id: `l-${day}-4`, dish: 'Chapati', type: 'veg' },
      ],
      snacks: [{ id: `s-${day}-1`, dish: 'Samosa', type: 'veg' }],
      dinner: [
        { id: `d-${day}-1`, dish: 'Paneer Curry', type: 'veg' },
        { id: `d-${day}-2`, dish: 'Egg Curry', type: 'egg' },
        { id: `d-${day}-3`, dish: 'Yellow Dal', type: 'veg' },
        { id: `d-${day}-4`, dish: 'Chapati', type: 'veg' },
      ],
    },
  }));

  return {
    profile: { age: 21, sex: 'male', heightCm: 175, weightKg: 72, activity: 'walking', goal: 'maintain', diet: 'nonveg' },
    preferences: { allergies: [], dislikes: [] },
    menu: { uploadedAt: Date.now(), days },
    canteen: { uploadedAt: Date.now(), items: [{ id: 'c1', name: 'Banana', priceRupees: 10, type: 'veg' }] },
    favourites: [
      {
        id: 'fav-1',
        name: 'Hostel Breakfast',
        mealType: 'breakfast',
        items: [{ id: 'fi-1', item: 'Poha', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 210, protein: 4.5 }],
      },
    ],
    skippedMealsByDate: {},
    plansByDate: {},
    waterByDate: { [TODAY_KEY]: { ml: 1250, goalMl: 2500 } },
    meals: [
      {
        id: 't-lunch',
        dayKey: TODAY_KEY,
        mealType: 'lunch',
        timestamp: Date.now() - 3 * 3600_000,
        items: [
          { id: 'tl-1', item: 'Yellow Dal', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 165, protein: 9, carbs: 22, fat: 4 },
          { id: 'tl-2', item: 'Curd', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 90, protein: 4.5, carbs: 7, fat: 4.5 },
        ],
      },
      {
        id: 't-dinner',
        dayKey: TODAY_KEY,
        mealType: 'dinner',
        timestamp: Date.now() - 1800_000,
        items: [
          { id: 'td-1', item: 'Chapati', count: 3, quantity: 3, unit: 'pieces', grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 5.3 },
          { id: 'td-2', item: 'Dal Makhani', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 230, protein: 9, carbs: 24, fat: 10 },
          { id: 'td-3', item: 'Curd', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 90, protein: 4.5, carbs: 7, fat: 4.5 },
        ],
      },
      {
        id: 'y-lunch',
        dayKey: YESTERDAY_KEY,
        mealType: 'lunch',
        timestamp: Date.now() - 24 * 3600_000,
        items: [
          { id: 'yl-1', item: 'Rajma', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 203, protein: 10, carbs: 30, fat: 4 },
          { id: 'yl-2', item: 'Steamed Rice', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 195, protein: 4, carbs: 42, fat: 0.4 },
        ],
      },
      {
        id: 'y-dinner',
        dayKey: YESTERDAY_KEY,
        mealType: 'dinner',
        timestamp: Date.now() - 20 * 3600_000,
        items: [
          { id: 'yd-1', item: 'Paneer Curry', count: 1, quantity: 1, unit: 'katori', grams: 150, kcal: 320, protein: 16, carbs: 10, fat: 24 },
        ],
      },
    ],
    mealDraft: null,
  };
}

function makeFakeReq(body) {
  return { is: () => false, body, get: () => undefined };
}

function makeFakeRes() {
  let statusCode = 200;
  let jsonBody = null;
  const res = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    status(code) { statusCode = code; return res; },
    json(payload) { jsonBody = payload; res.writableEnded = true; res.headersSent = true; return res; },
    getStatus: () => statusCode,
    getBody: () => jsonBody,
  };
  return res;
}

function truncate(str, max) {
  const s = String(str ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function summarizeFlow(flow, state, navigated, draftOpened) {
  if (draftOpened && !flow) {
    return `draft(${draftOpened.mealType}): ${draftOpened.items.map((i) => `${i.item} x${i.count ?? i.quantity ?? 1}`).join(', ')}`;
  }
  if (navigated && !flow) {
    return `nav -> ${navigated.page}${navigated.dayKey ? `(${navigated.dayKey})` : ''}${navigated.mealType ? `/${navigated.mealType}` : ''}`;
  }
  if (!flow) return 'dismissed';
  if (flow.mode === 'advice') {
    const ad = flow.resultData?.answerData || {};
    return `advice[${ad.kind || ad.type || 'info'}${ad.isEstimate ? ':est' : ''}]: ${ad.heading || ad.copy}`;
  }
  if (flow.mode === 'change') {
    const pa = flow.resultData?.pendingAction;
    return `change(${pa?.type}): ${JSON.stringify(pa?.args || {})}`;
  }
  if (flow.mode === 'logged') {
    const done = flow.resultData?.doneActions || [];
    const last = [...done].reverse().find((d) => d?.result?.meal);
    const items = last?.result?.meal?.items || [];
    return `logged(${last?.result?.meal?.mealType}): ${items.map((i) => `${i.item} ${i.count ?? i.quantity ?? 1}`).join(', ')}`;
  }
  if (flow.mode === 'private') {
    const act = flow.resultData?.privateChange?.actions?.[0];
    return `private(${act?.type}:${act?.label}) + "${flow.resultData?.pendingRemainingText || ''}"`;
  }
  if (flow.mode === 'cantdo') {
    return `cantDo(${flow.resultData?.cantDo?.category})`;
  }
  if (flow.mode === 'which') {
    return `which: ${flow.resultData?.clarify?.question}`;
  }
  return flow.mode;
}

async function main() {
  const config = loadConfig(process.env);
  if (!isGeminiConfigured(config)) {
    console.log('try-commands: Gemini is not configured (set GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI=true + GOOGLE_CLOUD_PROJECT).');
    console.log(`Loaded ${COMMANDS.length} real E2E command cases cleanly. Skipping live API calls.`);
    process.exit(0);
  }

  const aiClient = createGenAIClient(config);
  const handler = createCommandHandler({
    aiClient,
    geminiConfigured: true,
    textLogModel: config.textLogModel,
    commandStrongModel: config.commandStrongModel,
    bindAbortController: () => ({ abortController: new AbortController(), cleanup: () => {} }),
  });

  console.log(`Running ${COMMANDS.length} real E2E commands (client loop + real server) primary=${config.textLogModel}, strong=${config.commandStrongModel || 'gemini-4-hydrogen'}...\n`);
  console.log('| # | Command | Model | ms | Outcome |');
  console.log('|---|---|---|---|---|');

  let ok = 0;
  let failed = 0;
  const issues = [];

  for (const item of COMMANDS) {
    const stateRef = { current: makeSeedState() };
    let flow = null;
    let activeMealType = 'dinner';
    let selectedDayKey = TODAY_KEY;
    let navigated = null;
    let draftOpened = null;
    let lastModel = '-';
    const lastActionUndoRef = { current: null };
    const lock = createActionLock();
    const memory = createConversationMemory({ maxTurns: 4 });
    const persistState = (updater) => {
      stateRef.current = typeof updater === 'function' ? updater(stateRef.current) : updater;
    };

    const handlers = createAgentHandlers({
      stateRef,
      todayKey: TODAY_KEY,
      tomorrowKey: TOMORROW_KEY,
      activeMealType,
      lastActionUndoRef,
      appendMealWithNotice: (meal) => persistState((prev) => ({ ...prev, meals: [meal, ...prev.meals] })),
      persistState,
      setActiveMealType: (slot) => { activeMealType = slot; },
      setSelectedDayKey: (dk) => { selectedDayKey = dk; },
      setActiveAddBite: () => {},
      setWaterToast: () => {},
      handleAtePlannedHome: () => {},
      handleLogFavourite: () => {},
      handleSameAsLastTime: (slot, src, dk) => {
        if (!src) return;
        persistState((prev) => ({ ...prev, meals: [{ ...src, id: `rep-${Date.now()}`, mealType: slot, dayKey: dk || TODAY_KEY }, ...prev.meals] }));
      },
      handleUpdateMeal: (meal) => persistState((prev) => ({ ...prev, meals: prev.meals.map((m) => (m.id === meal.id ? meal : m)) })),
      handleAddWater: (dk, ml) => persistState((prev) => ({ ...prev, waterByDate: { ...(prev.waterByDate || {}), [dk]: { ml: (prev.waterByDate?.[dk]?.ml || 0) + ml, goalMl: 2500 } } })),
      handleUndoWater: () => {},
      handleSaveFavourite: () => {},
      navigateAgentPage: (page, extra = {}) => {
        navigated = resolveAgentNavigation(page, { selectedDayKey, todayKey: TODAY_KEY, tomorrowKey: TOMORROW_KEY, ...extra });
        if (navigated.dayKey) selectedDayKey = navigated.dayKey;
        if (navigated.mealType) activeMealType = navigated.mealType;
      },
      handleSavePlanForDate: (dk, plan) => persistState((prev) => ({ ...prev, plansByDate: { ...(prev.plansByDate || {}), [dk]: plan } })),
      handleGenerateTomorrowPlan: async () => ({ dateKey: TOMORROW_KEY, meals: { breakfast: [], lunch: [], snacks: [], dinner: [] } }),
      handleGenerateTodayPlan: async () => ({ dateKey: TODAY_KEY, meals: { breakfast: [], lunch: [], snacks: [], dinner: [] } }),
      handleGeneratePlanForDate: async (dk) => ({ dateKey: dk, meals: { breakfast: [], lunch: [], snacks: [], dinner: [] } }),
      handleSaveProfileFromYou: (p) => persistState((prev) => ({ ...prev, profile: p })),
      handleUpdatePreferences: (prefs) => persistState((prev) => ({ ...prev, preferences: prefs })),
      handleRemoveFavourite: () => {},
      handleUpdatePlanMealItems: () => {},
      handleUpdateMenu: (m) => persistState((prev) => ({ ...prev, menu: m })),
      handleDeleteMeals: (ids) => {
        const s = new Set(ids);
        persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => !s.has(m.id)) }));
      },
      handleSetWaterMl: (dk, ml) => persistState((prev) => ({ ...prev, waterByDate: { ...(prev.waterByDate || {}), [dk]: { ml, goalMl: 2500 } } })),
      handleSkipMeal: (slot, dk, reason) => persistState((prev) => ({ ...prev, skippedMealsByDate: { ...(prev.skippedMealsByDate || {}), [dk]: { ...(prev.skippedMealsByDate?.[dk] || {}), [slot]: { reason, timestamp: Date.now() } } } })),
      handleSkipDay: (dk, reason) => persistState((prev) => ({ ...prev, skippedMealsByDate: { ...(prev.skippedMealsByDate || {}), [dk]: { breakfast: { reason }, lunch: { reason }, snacks: { reason }, dinner: { reason } } } })),
      handleUndoLastAction: () => true,
      handleUpdateCanteen: (c) => persistState((prev) => ({ ...prev, canteen: c })),
      onOpenMealDraft: (d) => { draftOpened = d; persistState((prev) => ({ ...prev, mealDraft: d })); },
      onFinishMealDraft: () => {},
      onDiscardMealDraft: () => {},
    });

    const callServer = async (params) => {
      const req = makeFakeReq({
        text: params.text,
        hints: params.hints,
        context: params.context,
        history: params.history,
        round: params.round,
        toolResults: params.toolResults,
        conversationState: params.conversationState,
      });
      const res = makeFakeRes();
      await handler(req, res);
      const body = res.getBody();
      if (body?.modelUsed) lastModel = body.modelUsed;
      if (res.getStatus() >= 400 || body?.error) {
        throw new Error(body?.error?.message || `HTTP ${res.getStatus()}`);
      }
      return body;
    };

    const start = Date.now();
    try {
      const ctx = buildCommandContextForState({ latestState: stateRef.current, todayKey: TODAY_KEY, activeMealType });
      await submitAgentCommand({
        text: item.text,
        context: ctx,
        appState: { ...stateRef.current, todayKey: TODAY_KEY },
        memory,
        sendCommand: callServer,
        stateRef,
        todayKey: TODAY_KEY,
        tomorrowKey: TOMORROW_KEY,
        activeMealType,
        handlers,
        lock,
        onSetAgentFlow: (f) => { flow = f; },
      });

      // If compound private request, confirm the private part to verify continuation
      if (flow?.mode === 'private' && flow.resultData?.pendingRemainingText) {
        const privAct = flow.resultData.privateChange.actions[0];
        await confirmAgentCommandAction({
          action: { ...privAct, source: 'local_privacy', tier: 'confirm' },
          agentFlow: flow,
          handlers,
          lock,
          onSetAgentFlow: (f) => { flow = f; },
          onContinueText: (rem) =>
            submitAgentCommand({
              text: rem,
              context: ctx,
              appState: { ...stateRef.current, todayKey: TODAY_KEY },
              memory,
              sendCommand: callServer,
              stateRef,
              todayKey: TODAY_KEY,
              tomorrowKey: TOMORROW_KEY,
              activeMealType,
              handlers,
              lock,
              onSetAgentFlow: (f) => { flow = f; },
            }),
        });
      }

      const elapsed = Date.now() - start;
      const summary = summarizeFlow(flow, stateRef.current, navigated, draftOpened);
      ok += 1;
      console.log(`| ${item.id} | ${truncate(item.text, 40)} | ${lastModel} | ${elapsed} | ${truncate(summary, 58)} |`);
    } catch (err) {
      failed += 1;
      issues.push(`#${item.id} "${item.text}": ${err?.message || err}`);
      console.log(`| ${item.id} | ${truncate(item.text, 40)} | ${lastModel} | ${Date.now() - start} | ERROR: ${truncate(err?.message || err, 50)} |`);
    }
  }

  console.log(`\nSummary: total=${COMMANDS.length}, ok=${ok}, failed=${failed}`);
  if (issues.length > 0) {
    console.log('\nIssues:\n' + issues.join('\n'));
  }
}

main().catch((err) => {
  console.error('try-commands failed:', err?.message || err);
  process.exit(1);
});
