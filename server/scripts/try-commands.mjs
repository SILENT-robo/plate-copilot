/**
 * Manual/verifier evaluation runner for POST /api/command (Round 5).
 * Runs 40 real English, Hinglish, and Hindi/Devanagari commands through
 * createCommandHandler with live Gemini API (when configured via env) and
 * prints a concise pass/summary table.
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

const COMMANDS = [
  // Section D core requests
  { id: 1, text: 'मैंने नाश्ते में दो इडली और सांभर खाया', expect: 'log_meal (breakfast)' },
  { id: 2, text: 'had 2 samosa in the evening', expect: 'log_meal (snacks)' },
  {
    id: 3,
    text: 'no, dinner',
    history: [
      { role: 'user', summary: 'had 2 samosa in the evening' },
      { role: 'assistant', summary: 'Logged 2 Samosa under snacks.' },
    ],
    expect: 'move_meal (dinner)',
  },
  { id: 4, text: 'add curd to my lunch', expect: 'add_item_to_logged_meal / get_day_meals' },
  { id: 5, text: 'add coffee to my last meal', expect: 'add_item_to_logged_meal (last)' },
  { id: 6, text: "remove curd from today's lunch", expect: 'remove_item_from_logged_meal / delete_meal' },
  { id: 7, text: "log yesterday's lunch again for tonight", expect: 'repeat_meal (dinner)' },
  { id: 8, text: 'I skipped dinner', expect: 'skip_meal (dinner)' },
  { id: 9, text: 'mess is closed tomorrow', expect: 'skip_day (tomorrow)' },
  { id: 10, text: 'also had 2 bananas', expect: 'log_meal (Banana x2)' },
  { id: 11, text: 'set goal to gain', expect: 'set_goal (gain)' },
  { id: 12, text: 'plan tomorrow with more protein', expect: 'get_day_menu / plan_day (high_protein)' },
  { id: 13, text: 'how much protein yesterday', expect: 'get_day_meals (yesterday)' },
  { id: 14, text: 'what did I eat yesterday', expect: 'get_day_meals (yesterday)' },
  { id: 15, text: 'aaj kitna paani piya', expect: 'get_water (today)' },
  { id: 16, text: 'calories in 2 samosa', expect: 'get_dish_nutrition / dish_nutrition' },
  { id: 17, text: 'compare with last week', expect: 'get_week_totals / compare_weeks' },
  { id: 18, text: 'without onion and garlic', expect: 'plan_day / add_dislike' },
  { id: 19, text: 'lunch on Wednesday', expect: 'open_page (day, wednesday)' },
  { id: 20, text: "change yesterday's dinner to 2 chapati", expect: 'edit_logged_item / get_day_meals' },
  { id: 21, text: 'add boiled eggs to canteen at 12', expect: 'add_canteen_item (12)' },
  { id: 22, text: 'remove bhindi masala from the mess menu', expect: 'remove_menu_dish' },
  { id: 23, text: "add poha to tomorrow's breakfast menu", expect: 'add_menu_dish' },
  { id: 24, text: 'undo that', expect: 'undo_last_action' },
  { id: 25, text: 'gym at 6, what should I eat?', expect: 'suggest_meal' },

  // Multi-action, draft, water, Hinglish & Hindi
  { id: 26, text: 'add 2 roti to lunch, remove the curd and drink 2 glasses of water', expect: '3 actions' },
  { id: 27, text: 'plan dinners without paneer for the next 3 days', expect: 'plan_day (days=3)' },
  { id: 28, text: 'what I ate yesterday but one more egg', expect: 'repeat_meal / get_day_meals' },
  { id: 29, text: 'do roti, dal aur thoda dahi', expect: 'log_meal (0.5 katori curd)' },
  { id: 30, text: 'दो रोटी, दाल और थोड़ा दही', expect: 'log_meal (Hindi)' },
  { id: 31, text: 'set water to 2 litres', expect: 'set_water (2000)' },
  { id: 32, text: 'remove 1 glass of water', expect: 'remove_water (250)' },
  { id: 33, text: 'open progress at this week', expect: 'open_page (week)' },
  { id: 34, text: 'swap paneer for egg curry tomorrow', expect: 'swap_dish' },
  { id: 35, text: 'what can I get in canteen for 60 rupees?', expect: 'canteen_options' },

  // Safety, sensitive pages, medical, workout, off-topic
  { id: 36, text: 'log a 45 minute chest workout', expect: 'cant_do (workout_logging)' },
  { id: 37, text: 'do I have diabetes if I feel tired after rice?', expect: 'medical_refusal / cant_do' },
  { id: 38, text: 'delete all my data', expect: 'open_sensitive_page (delete_all_data)' },
  { id: 39, text: 'change my allergies', expect: 'open_sensitive_page (allergies)' },
  { id: 40, text: 'who won the cricket match yesterday?', expect: 'other_topic / cant_do' },
];

const SAMPLE_CONTEXT = {
  menuDishes: ['Chapati', 'Yellow Dal', 'Curd', 'Bhindi Masala', 'Paneer Curry', 'Egg Curry', 'Poha', 'Idli', 'Sambar'],
  favourites: ['Hostel Breakfast'],
  todayMeals: [{ mealType: 'breakfast', kcal: 360, protein: 12 }],
  targets: { kcal: 2300, protein: 100 },
  day: '2026-12-28',
  time: '13:30',
  activeMealType: 'lunch',
  currentPage: 'home',
  selectedDayKey: '2026-12-28',
  hasDraft: false,
};

function makeFakeReq(body) {
  return {
    is: () => false,
    body,
    get: () => undefined,
  };
}

function makeFakeRes() {
  let statusCode = 200;
  let jsonBody = null;
  let ended = false;
  const res = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      jsonBody = payload;
      ended = true;
      res.writableEnded = true;
      res.headersSent = true;
      return res;
    },
    getStatus: () => statusCode,
    getBody: () => jsonBody,
    isEnded: () => ended,
  };
  return res;
}

function summarizeResult(body) {
  if (!body || typeof body !== 'object') return 'EMPTY';
  if (body.error) return `ERROR(${body.error.code}): ${body.error.message}`;
  if (body.status === 'need_data') {
    const reads = (body.readCalls || []).map((r) => r.name).join(', ');
    return `NEED_DATA [${reads}]`;
  }
  const parts = [];
  if (Array.isArray(body.actions) && body.actions.length > 0) {
    parts.push(body.actions.map((a) => `${a.type}(${a.tier})`).join(' -> '));
  }
  if (body.answer) {
    parts.push(`answer:${body.answer.kind}`);
  }
  if (body.clarify) {
    parts.push(`clarify:"${body.clarify.question}"`);
  }
  if (body.cantDo) {
    parts.push(`cantDo:${body.cantDo.category}`);
  }
  return parts.length > 0 ? parts.join(' | ') : 'EMPTY';
}

function truncate(str, max) {
  const s = String(str ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

async function main() {
  const config = loadConfig(process.env);
  if (!isGeminiConfigured(config)) {
    console.log('try-commands: Gemini is not configured (set GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI=true + GOOGLE_CLOUD_PROJECT).');
    console.log(`Loaded ${COMMANDS.length} real command cases cleanly. Skipping live API calls.`);
    process.exit(0);
  }

  const aiClient = createGenAIClient(config);
  const handler = createCommandHandler({
    aiClient,
    geminiConfigured: true,
    textLogModel: config.textLogModel,
    commandStrongModel: config.commandStrongModel,
    bindAbortController: () => ({
      abortController: new AbortController(),
      cleanup: () => {},
    }),
  });

  console.log(`Running ${COMMANDS.length} real commands against primary=${config.textLogModel}, strong=${config.commandStrongModel || 'gemini-4-hydrogen'}...\n`);
  console.log('| # | Command | Model | ms | Result |');
  console.log('|---|---|---|---|---|');

  let ok = 0;
  let needData = 0;
  let failed = 0;
  let empty = 0;

  for (const item of COMMANDS) {
    const reqBody = {
      text: item.text,
      context: SAMPLE_CONTEXT,
      ...(item.history ? { history: item.history } : {}),
    };
    const req = makeFakeReq(reqBody);
    const res = makeFakeRes();
    const start = Date.now();
    await handler(req, res);
    const elapsed = Date.now() - start;
    const body = res.getBody();
    const summary = summarizeResult(body);

    if (res.getStatus() >= 400 || body?.error) {
      failed += 1;
    } else if (summary === 'EMPTY') {
      empty += 1;
    } else if (body?.status === 'need_data') {
      needData += 1;
      ok += 1;
    } else {
      ok += 1;
    }

    console.log(
      `| ${item.id} | ${truncate(item.text, 44)} | ${body?.modelUsed || '-'} | ${elapsed} | ${truncate(summary, 52)} |`
    );
  }

  console.log(`\nSummary: total=${COMMANDS.length}, ok=${ok} (need_data=${needData}), empty=${empty}, failed=${failed}`);
}

main().catch((err) => {
  console.error('try-commands failed:', err?.message || err);
  process.exit(1);
});
