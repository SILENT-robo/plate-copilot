/**
 * Runs 40 real Indian hostel student sayings through the FULL path:
 *   - real createCommandHandler (real Gemini text model when configured)
 *   - real productsDb (data/products.sqlite.gz)
 *   - real offClient (Open Food Facts remote fallback, 3s timeout, 8 calls/min)
 *   - real client display pipeline:
 *       normalizeAnalyzedItem -> normalizePhotoItemForDisplay ->
 *       formatItemDisplayName / formatCheckLogPortion / formatStoryPortion /
 *       formatDayDishLabel / shouldAskWhichBrand / getBrandChoicesForFood /
 *       buildTrayLayout (for fruit checks)
 *
 * Prints an honest summary table and judges each row on:
 *   (a) right food (no wrong product / no unasked variant / no flavour match)
 *   (b) right unit consistent across Check & Home (no katori for packets/biscuits/bottles/fruit)
 *   (c) believable calories for the serving
 *   (d) right brand-ask flag
 *
 * Usage: node server/scripts/try-foods.mjs
 */

import { isGeminiConfigured, loadConfig } from '../src/config.js';
import { createCommandHandler } from '../src/commandRoute.js';
import { getDefaultDishCatalog } from '../src/dishes.js';
import { createGenAIClient } from '../src/gemini.js';
import { createOffClient } from '../src/offClient.js';
import { openProductsDb } from '../src/productsDb.js';
import { createProductResolver } from '../src/productsRoute.js';
import {
  getBrandChoicesForFood,
  shouldAskWhichBrand,
} from '../../client/src/lib/brandFollowUp.js';
import { formatItemDisplayName } from '../../client/src/lib/dishFormat.js';
import { normalizeAnalyzedItem } from '../../client/src/lib/nutrition.js';
import { formatStoryPortion } from '../../client/src/lib/portions.js';
import { formatCheckLogPortion } from '../../client/src/photo/checkLogLogic.js';
import { normalizePhotoItemForDisplay } from '../../client/src/photo/labelBoxes.js';
import { buildTrayLayout } from '../../client/src/tray/dishMapper.js';

const SAYINGS = [
  { text: 'half pizza from dominos', expectForm: 'restaurant_dish', rejectName: /pringles|crisps|chips/i, expectUnitRe: /slice/i, kcalMin: 600, kcalMax: 1600, expectAsk: false },
  { text: 'Dragonfruit', expectForm: 'fruit', rejectName: /drink|juice|bottle|cola/i, expectUnitRe: /piece/i, kcalMin: 80, kcalMax: 300, expectAsk: false, checkTrayFruit: true },
  { text: 'momos', expectForm: 'fresh_dish', rejectName: /pringles|biscuit|chips|bar/i, expectUnitRe: /piece/i, kcalMin: 150, kcalMax: 450, expectAsk: false },
  { text: '1 plate momos', expectForm: 'fresh_dish', rejectName: /pringles|biscuit|chips/i, expectUnitRe: /6.*piece/i, kcalMin: 150, kcalMax: 450, expectAsk: false },
  { text: '3 parle g', expectForm: 'packaged', rejectName: /oats|berries|royale|dark|zero|diet|sugar\s*free/i, expectNoKatori: true, kcalMin: 50, kcalMax: 130, expectAsk: false },
  { text: 'ate a packet of chips', expectForm: 'packaged', expectUnitRe: /packet/i, kcalMin: 150, kcalMax: 400, expectAsk: true },
  { text: '1 packet Maggi', expectForm: 'packaged', expectUnitRe: /1.*packet/i, kcalMin: 240, kcalMax: 420, expectAsk: false },
  { text: 'Thums Up', expectForm: 'drink', expectUnitRe: /ml|bottle|can/i, kcalMin: 60, kcalMax: 180, expectAsk: false },
  { text: 'ek anda roll', expectForm: 'fresh_dish', expectNoKatori: true, kcalMin: 220, kcalMax: 650, expectAsk: false },
  { text: '2 Oreo', expectForm: 'packaged', rejectName: /cake|ice\s*cream|milkshake|shake|mint|strawberry/i, expectNoKatori: true, kcalMin: 70, kcalMax: 160, expectAsk: false },
  { text: 'Amul Kool', expectForm: 'drink', expectUnitRe: /ml|bottle|can/i, kcalMin: 90, kcalMax: 240, expectAsk: false },
  { text: 'a Kinder Joy', expectForm: 'packaged', expectNoKatori: true, kcalMin: 70, kcalMax: 160, expectAsk: false },
  { text: 'bhelpuri', expectForm: 'fresh_dish', kcalMin: 150, kcalMax: 520, expectAsk: false },
  { text: '1 plate chole kulche', expectForm: 'fresh_dish', kcalMin: 300, kcalMax: 850, expectAsk: false },
  { text: 'KFC zinger', expectForm: 'restaurant_dish', expectNoKatori: true, kcalMin: 320, kcalMax: 800, expectAsk: false },
  { text: 'haldiram aloo bhujia 10 rupay wala', expectForm: 'packaged', expectUnitRe: /packet/i, kcalMin: 80, kcalMax: 300, expectAsk: false },
  { text: 'banana chips', expectForm: 'packaged', expectNoKatori: true, kcalMin: 120, kcalMax: 400, expectAsk: false },
  { text: 'a protein bar', expectForm: 'packaged', expectUnitRe: /bar/i, kcalMin: 120, kcalMax: 350, expectAsk: true },
  { text: 'ate 3 biscuits', expectForm: 'packaged', expectNoKatori: true, kcalMin: 60, kcalMax: 220, expectAsk: true },
  { text: '2 Good Day', expectForm: 'packaged', rejectName: /pistachio|choco\s*chip|jeera/i, expectNoKatori: true, kcalMin: 50, kcalMax: 150, expectAsk: false },
  { text: '4 Marie Gold', expectForm: 'packaged', expectNoKatori: true, kcalMin: 70, kcalMax: 180, expectAsk: false },
  { text: '2 Bourbon', expectForm: 'packaged', expectNoKatori: true, kcalMin: 70, kcalMax: 180, expectAsk: false },
  { text: '3 Hide & Seek', expectForm: 'packaged', expectNoKatori: true, kcalMin: 70, kcalMax: 180, expectAsk: false },
  { text: '1 packet Yippee noodles', expectForm: 'packaged', expectUnitRe: /packet/i, kcalMin: 220, kcalMax: 420, expectAsk: false },
  { text: "1 packet Lay's Classic Salted", expectForm: 'packaged', expectUnitRe: /packet/i, kcalMin: 120, kcalMax: 400, expectAsk: false },
  { text: '1 packet Kurkure', expectForm: 'packaged', expectUnitRe: /packet/i, kcalMin: 120, kcalMax: 400, expectAsk: false },
  { text: '1 Dairy Milk', expectForm: 'packaged', expectNoKatori: true, kcalMin: 60, kcalMax: 350, expectAsk: false },
  { text: '1 KitKat', expectForm: 'packaged', expectNoKatori: true, kcalMin: 60, kcalMax: 320, expectAsk: false },
  { text: 'Coca-Cola', expectForm: 'drink', expectUnitRe: /ml|bottle|can/i, kcalMin: 60, kcalMax: 200, expectAsk: false },
  { text: '1 glass Amul Taaza milk', expectForm: 'drink', expectUnitRe: /ml|glass|bottle/i, kcalMin: 80, kcalMax: 220, expectAsk: false },
  { text: '1 scoop whey protein', expectForm: 'packaged', expectUnitRe: /scoop/i, kcalMin: 90, kcalMax: 180, expectAsk: false },
  { text: '6 pani puri', expectForm: 'fresh_dish', expectNoKatori: true, kcalMin: 120, kcalMax: 420, expectAsk: false },
  { text: '2 samosa', expectForm: 'fresh_dish', expectNoKatori: true, kcalMin: 250, kcalMax: 750, expectAsk: false },
  { text: '1 vada pav', expectForm: 'fresh_dish', expectNoKatori: true, kcalMin: 200, kcalMax: 450, expectAsk: false },
  { text: '1 masala dosa', expectForm: 'fresh_dish', expectNoKatori: true, kcalMin: 180, kcalMax: 550, expectAsk: false },
  { text: '2 roti and yellow dal', expectMulti: 2, kcalMin: 250, kcalMax: 600, expectAsk: false },
  { text: '2 bananas', expectForm: 'fruit', expectUnitRe: /2.*piece/i, kcalMin: 120, kcalMax: 300, expectAsk: false },
  { text: '1 apple', expectForm: 'fruit', expectUnitRe: /1.*piece/i, kcalMin: 50, kcalMax: 160, expectAsk: false },
  { text: '2 Britannia rusk', expectForm: 'packaged', expectNoKatori: true, kcalMin: 60, kcalMax: 200, expectAsk: false },
  { text: 'Amul vanilla ice cream cup', expectForm: 'packaged', kcalMin: 80, kcalMax: 320, expectAsk: false },
];

function pad(str, width) {
  const s = String(str ?? '').replace(/\u00A0/g, ' ');
  return s.length >= width ? `${s.slice(0, width - 1)}…` : s.padEnd(width, ' ');
}

function makeFakeRes() {
  let statusCode = 200;
  let body = null;
  const res = {
    writableEnded: false,
    writableFinished: false,
    destroyed: false,
    headersSent: false,
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      res.writableEnded = true;
      res.writableFinished = true;
      res.headersSent = true;
      return res;
    },
    getStatus: () => statusCode,
    getBody: () => body,
  };
  return res;
}

function makeReq(jsonBody) {
  return {
    body: jsonBody,
    is: (type) => type === 'application/json',
    get: () => undefined,
  };
}

function makeBindAbort() {
  return () => ({
    abortController: new AbortController(),
    cleanup() {},
  });
}

function judgeRow(spec, items) {
  const reasons = [];
  if (!Array.isArray(items) || items.length === 0) {
    return ['NO_ITEMS'];
  }
  const firstRaw = items[0];
  const analyzed = normalizeAnalyzedItem(firstRaw);
  const photo = normalizePhotoItemForDisplay(analyzed);
  const displayName = formatItemDisplayName(photo);
  const checkUnit = formatCheckLogPortion(photo).replace(/\u00A0/g, ' ');
  const homeUnit = formatStoryPortion(photo).replace(/\u00A0/g, ' ');
  const ask = shouldAskWhichBrand(photo);
  const totalKcal = Math.round(items.reduce((s, it) => s + (Number(it.kcal) || 0), 0));

  if (spec.expectMulti && items.length < spec.expectMulti) {
    reasons.push(`items=${items.length}<${spec.expectMulti}`);
  }
  if (spec.rejectName && spec.rejectName.test(displayName)) {
    reasons.push(`badName("${displayName}")`);
  }
  if (spec.expectForm && firstRaw.form && firstRaw.form !== spec.expectForm) {
    reasons.push(`form=${firstRaw.form}!=${spec.expectForm}`);
  }
  if (spec.expectUnitRe && !spec.expectUnitRe.test(checkUnit)) {
    reasons.push(`unit("${checkUnit}")`);
  }
  if (spec.expectNoKatori && /katori/i.test(`${checkUnit} ${homeUnit}`)) {
    reasons.push(`katori("${checkUnit}")`);
  }
  if (checkUnit !== homeUnit) {
    reasons.push(`mismatch(check="${checkUnit}",home="${homeUnit}")`);
  }
  if (spec.kcalMin !== undefined && totalKcal < spec.kcalMin) {
    reasons.push(`lowKcal(${totalKcal}<${spec.kcalMin})`);
  }
  if (spec.kcalMax !== undefined && totalKcal > spec.kcalMax) {
    reasons.push(`highKcal(${totalKcal}>${spec.kcalMax})`);
  }
  if (spec.expectAsk !== undefined && ask !== spec.expectAsk) {
    reasons.push(`ask=${ask}!=${spec.expectAsk}`);
  }
  if (spec.checkTrayFruit) {
    const layout = buildTrayLayout([photo]);
    if (layout.glass) {
      reasons.push(`trayGlass(${layout.glass.kind || 'glass'})`);
    }
    const allTray = [...(layout.wells || []), ...(layout.bigArea || []), ...(layout.besideTray || [])];
    if (!allTray.some((s) => s.kind === 'cut_fruit' || s.kind === 'whole_fruit')) {
      reasons.push(`trayNotFruit(${allTray.map((s) => s.kind).join(',')})`);
    }
  }
  if (ask && spec.expectAsk === true && /chips/i.test(spec.text)) {
    const { choices } = getBrandChoicesForFood(photo.item, [], photo.brandCandidates || []);
    if (choices.length < 4) {
      reasons.push(`fewChoices(${choices.length})`);
    }
  }
  return reasons;
}

async function main() {
  try {
    process.loadEnvFile?.('.env');
  } catch {
    // .env optional when env vars are already set
  }
  const config = loadConfig(process.env);
  if (!isGeminiConfigured(config)) {
    console.log(
      'Notice: No Gemini API key or Vertex AI project configured (GEMINI_API_KEY / GOOGLE_CLOUD_PROJECT). Skipping live Gemini run and exiting 0.'
    );
    process.exit(0);
  }

  const productsDb = openProductsDb();
  const offClient = createOffClient();
  const aiClient = createGenAIClient(config);
  const dishCatalog = getDefaultDishCatalog();
  const productResolver = createProductResolver({
    productsDb,
    offClient,
    aiClient,
    config,
    dishCatalog,
  });
  const commandHandler = createCommandHandler({
    aiClient,
    config,
    geminiConfigured: true,
    dishCatalog,
    productResolver,
    bindAbortController: makeBindAbort(),
  });

  console.log(`Products DB available: ${productsDb.available} | Model: ${config.textLogModel}`);
  console.log('');

  const header = [
    pad('#', 3),
    pad('Saying', 30),
    pad('Form', 15),
    pad('Display Name', 26),
    pad('Check', 17),
    pad('Home', 17),
    pad('g/ml', 5),
    pad('kcal', 5),
    pad('Ask', 4),
    pad('Source', 15),
    'Judge',
  ].join(' | ');
  const rule = '-'.repeat(header.length + 12);
  console.log(header);
  console.log(rule);

  let passCount = 0;
  const failures = [];

  for (let i = 0; i < SAYINGS.length; i += 1) {
    const spec = SAYINGS[i];
    try {
      const res = makeFakeRes();
      await commandHandler(makeReq({ text: spec.text }), res);
      const body = res.getBody();
      const act = body?.actions?.[0];
      const items = act?.nutrition?.items || [];
      if (items.length === 0) {
        const altType = act?.type || body?.answer?.kind || body?.status || 'none';
        failures.push({ idx: i + 1, text: spec.text, reasons: [`NO_ITEMS(${altType})`] });
        console.log(
          [
            pad(i + 1, 3),
            pad(spec.text, 30),
            pad('-', 15),
            pad(`MISS (${altType})`, 26),
            pad('-', 17),
            pad('-', 17),
            pad('-', 5),
            pad('-', 5),
            pad('-', 4),
            pad('-', 15),
            `FAIL: NO_ITEMS(${altType})`,
          ].join(' | ')
        );
        continue;
      }

      const first = items[0];
      const analyzed = normalizeAnalyzedItem(first);
      const photo = normalizePhotoItemForDisplay(analyzed);
      const displayName = items.length > 1
        ? items.map((it) => formatItemDisplayName(normalizePhotoItemForDisplay(normalizeAnalyzedItem(it)))).join(' + ')
        : formatItemDisplayName(photo);
      const checkUnit = formatCheckLogPortion(photo);
      const homeUnit = formatStoryPortion(photo);
      const totalGrams = Math.round(items.reduce((s, it) => s + (Number(it.grams) || 0), 0));
      const totalKcal = Math.round(items.reduce((s, it) => s + (Number(it.kcal) || 0), 0));
      const ask = shouldAskWhichBrand(photo);
      const reasons = judgeRow(spec, items);
      const ok = reasons.length === 0;
      if (ok) passCount += 1;
      else failures.push({ idx: i + 1, text: spec.text, reasons });

      console.log(
        [
          pad(i + 1, 3),
          pad(spec.text, 30),
          pad(first.form || '-', 15),
          pad(displayName, 26),
          pad(checkUnit, 17),
          pad(homeUnit, 17),
          pad(totalGrams, 5),
          pad(totalKcal, 5),
          pad(ask ? 'yes' : 'no', 4),
          pad(first.nutritionSource || '-', 15),
          ok ? 'OK' : `FAIL: ${reasons.join(', ')}`,
        ].join(' | ')
      );
    } catch (err) {
      const msg = err?.message || String(err);
      failures.push({ idx: i + 1, text: spec.text, reasons: [msg] });
      console.log(
        [
          pad(i + 1, 3),
          pad(spec.text, 30),
          pad('-', 15),
          pad('ERROR', 26),
          pad('-', 17),
          pad('-', 17),
          pad('-', 5),
          pad('-', 5),
          pad('-', 4),
          pad('error', 15),
          `FAIL: ${msg}`,
        ].join(' | ')
      );
    }
  }

  console.log(rule);
  console.log(`SCORE: ${passCount}/${SAYINGS.length} passed.`);
  if (failures.length > 0) {
    console.log('Failures:');
    for (const f of failures) {
      console.log(`  #${f.idx} "${f.text}": ${f.reasons.join(', ')}`);
    }
  }

  productsDb.close?.();
}

main().catch((err) => {
  console.error('try-foods.mjs fatal error:', err?.message || err);
  process.exit(1);
});
