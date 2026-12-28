import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { analyzePlatePhoto } from "../src/lib/analyzeClient.js";
import { normalizeAnalyzedItem } from "../src/lib/nutrition.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let CheckLogScreen;
let HomeView;
let mergeMod;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
  ({ HomeView } = await vite.ssrLoadModule("/src/home/HomeView.jsx"));
  try {
    mergeMod = await vite.ssrLoadModule("/src/photo/photoCheckMerge.js");
  } catch {
    mergeMod = null;
  }
});

after(async () => {
  if (vite) await vite.close();
});

test("2c: analyzePlatePhoto calls onDraft then resolves result; ignores draft after result; retries broken stream after draft", async () => {
  const encoder = new TextEncoder();

  // Normal stream: finding -> estimating -> draft -> result
  const order = [];
  const normalStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('{"type":"stage","stage":"finding","message":"Finding the food"}\n'));
      controller.enqueue(encoder.encode('{"type":"stage","stage":"estimating","message":"Estimating amounts"}\n'));
      controller.enqueue(encoder.encode('{"type":"draft","data":{"items":[{"item":"Lobia","count":1,"grams":120}]}}\n'));
      controller.enqueue(encoder.encode('{"type":"result","data":{"items":[{"item":"Beetroot sabzi","count":1,"grams":130}],"checked":true}}\n'));
      controller.close();
    }
  });
  const final1 = await analyzePlatePhoto({
    blob: new Blob(["x"], { type: "image/jpeg" }),
    filename: "p.jpg",
    deviceId: "dev-1",
    requestId: "req-1",
    onStage: (s) => order.push(`stage:${s.stage}`),
    onDraft: (d) => order.push(`draft:${d.items[0].item}`),
    fetchImpl: async () => new Response(normalStream, { status: 200, headers: { "Content-Type": "application/x-ndjson" } })
  });
  assert.deepEqual(order, ["stage:finding", "stage:estimating", "draft:Lobia"]);
  assert.equal(final1.items[0].item, "Beetroot sabzi");
  assert.equal(final1.checked, true);

  // Result before draft -> onDraft is NOT called and result wins
  let lateDraftCalled = false;
  const reverseStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('{"type":"result","data":{"items":[{"item":"Idli","count":3,"grams":120}],"checked":true}}\n'));
      controller.enqueue(encoder.encode('{"type":"draft","data":{"items":[{"item":"Wrong","count":1,"grams":50}]}}\n'));
      controller.close();
    }
  });
  const final2 = await analyzePlatePhoto({
    blob: new Blob(["x"], { type: "image/jpeg" }),
    filename: "p.jpg",
    deviceId: "dev-1",
    requestId: "req-2",
    onDraft: () => {
      lateDraftCalled = true;
    },
    fetchImpl: async () => new Response(reverseStream, { status: 200, headers: { "Content-Type": "application/x-ndjson" } })
  });
  assert.equal(lateDraftCalled, false);
  assert.equal(final2.items[0].item, "Idli");

  // Broken stream AFTER draft -> onDraft called, single non-streaming retry with same X-Request-Id resolves careful result
  const drafts = [];
  const calls = [];
  let sentDraftChunk = false;
  const brokenAfterDraft = new ReadableStream({
    pull(controller) {
      if (!sentDraftChunk) {
        sentDraftChunk = true;
        controller.enqueue(encoder.encode('{"type":"draft","data":{"items":[{"item":"Lobia","count":1,"grams":120}]}}\n'));
      } else {
        controller.error(new TypeError("ERR_QUIC_PROTOCOL_ERROR"));
      }
    }
  });
  const final3 = await analyzePlatePhoto({
    blob: new Blob(["x"], { type: "image/jpeg" }),
    filename: "p.jpg",
    deviceId: "dev-1",
    requestId: "req-broken-1",
    onDraft: (d) => drafts.push(d),
    fetchImpl: async (_url, init) => {
      calls.push({ accept: init.headers.Accept, reqId: init.headers["X-Request-Id"] });
      if (calls.length === 1) {
        return new Response(brokenAfterDraft, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
      }
      return new Response(
        JSON.stringify({ items: [{ item: "Beetroot sabzi", count: 1, grams: 130 }], checked: true }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].items[0].item, "Lobia");
  assert.deepEqual(calls, [
    { accept: "application/x-ndjson", reqId: "req-broken-1" },
    { accept: "application/json", reqId: "req-broken-1" }
  ]);
  assert.equal(final3.items[0].item, "Beetroot sabzi");
  assert.equal(final3.checked, true);
});

test("2c: matchPhotoLines matches by box overlap first, then name", () => {
  assert.ok(mergeMod, "client/src/photo/photoCheckMerge.js must exist");
  const { matchPhotoLines } = mergeMod;

  const oldItems = [
    { id: "o1", item: "Lobia", box_2d: [100, 100, 300, 300] },
    { id: "o2", item: "Chapati" }
  ];
  const newItems = [
    { item: "Beetroot sabzi", box_2d: [105, 105, 295, 295] },
    { item: "Roti" },
    { item: "Tea", box_2d: [50, 750, 220, 920] }
  ];

  const matched = matchPhotoLines(oldItems, newItems);
  assert.deepEqual(matched.pairs, [
    { oldIndex: 0, newIndex: 0, matchedBy: "box" },
    { oldIndex: 1, newIndex: 1, matchedBy: "name" }
  ]);
  assert.deepEqual(matched.unmatchedOldIndices, []);
  assert.deepEqual(matched.unmatchedNewIndices, [2]);
});

test("2c: mergeCarefulResultIntoDraft updates untouched lines in place and keeps changed/added/removed lines", () => {
  assert.ok(mergeMod, "client/src/photo/photoCheckMerge.js must exist");
  const { mergeCarefulResultIntoDraft } = mergeMod;

  const untouchedLobia = {
    id: "id-lobia",
    item: "Lobia",
    count: 1,
    unit: "katori",
    grams: 120,
    box_2d: [100, 100, 300, 300],
    labelPos: { x: 20, y: 20 }
  };
  const changedChapati = {
    id: "id-chapati",
    item: "Chapati",
    count: 4,
    unit: "pieces",
    grams: 160,
    box_2d: [350, 100, 650, 500]
  };
  const phantomNapkin = {
    id: "id-phantom",
    item: "Curd",
    count: 1,
    unit: "katori",
    grams: 100,
    box_2d: [700, 700, 850, 850]
  };
  const userAdded = {
    id: "id-added",
    item: "Boiled egg",
    count: 2,
    unit: "pieces",
    grams: 100
  };
  const userRemoved = {
    id: "id-removed",
    item: "Salad",
    count: 1,
    unit: "grams",
    grams: 80,
    box_2d: [50, 400, 200, 600]
  };

  const carefulItems = [
    {
      item: "Beetroot sabzi",
      count: 1,
      unit: "katori",
      grams: 140,
      low: 110,
      high: 170,
      kcal: 133,
      protein: 3.1,
      alternatives: ["Carrot sabzi"],
      box_2d: [105, 105, 295, 295],
      labelPos: { x: 20, y: 20 }
    },
    {
      item: "Chapati",
      count: 2,
      unit: "pieces",
      grams: 80,
      box_2d: [350, 100, 650, 500]
    },
    {
      item: "Kachumber", // same box as removed Salad -> MUST STAY REMOVED!
      count: 1,
      unit: "grams",
      grams: 90,
      box_2d: [52, 402, 198, 598]
    },
    {
      item: "Tea", // newly discovered by careful
      count: 1,
      unit: "cup",
      grams: 150,
      box_2d: [50, 750, 220, 920]
    }
  ];

  const merged = mergeCarefulResultIntoDraft({
    currentItems: [untouchedLobia, changedChapati, phantomNapkin, userAdded],
    carefulItems,
    changedIds: new Set(["id-chapati"]),
    addedIds: new Set(["id-added"]),
    removedItems: [userRemoved],
    normalizeItem: (raw, id) => normalizeAnalyzedItem({ ...raw, box_2d: raw.box_2d, labelPos: raw.labelPos }, id)
  });

  const names = merged.items.map((it) => it.item);
  assert.deepEqual(names, ["Beetroot sabzi", "Chapati", "Boiled egg", "Tea"]);
  // Untouched line kept stable id, updated name/amount/alternatives
  assert.equal(merged.items[0].id, "id-lobia");
  assert.equal(merged.items[0].grams, 140);
  assert.deepEqual(merged.items[0].alternatives, ["Carrot sabzi"]);
  // User-changed line kept user's count/grams
  assert.equal(merged.items[1].id, "id-chapati");
  assert.equal(merged.items[1].count, 4);
  assert.equal(merged.items[1].grams, 160);
  // User-added line stayed
  assert.equal(merged.items[2].id, "id-added");
  // Phantom removed, user-removed stayed removed even under renamed dish at same box
  assert.equal(names.includes("Curd"), false);
  assert.equal(names.includes("Kachumber"), false);
});

test("2c: CheckLogScreen shows 'Checking the names…' while keeping controls usable, then 'Checked.'", () => {
  const sampleItems = [
    {
      id: "i1",
      item: "Lobia",
      count: 1,
      unit: "katori",
      grams: 120,
      kcal: 150,
      protein: 8,
      per100g: { kcal: 125, protein: 6.7, carbs: 18, fat: 3 },
      confidence: "medium"
    }
  ];

  const checkingHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "lunch",
      items: sampleItems,
      checkingStatus: "checking"
    })
  );
  assert.match(checkingHtml, /Checking the names…/);
  assert.doesNotMatch(checkingHtml, /<button[^>]*Log lunch[^>]*disabled/);

  const checkedHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "lunch",
      items: sampleItems,
      checkingStatus: "checked"
    })
  );
  assert.match(checkedHtml, /Checked\./);
  assert.doesNotMatch(checkedHtml, /Checking the names…/);

  const idleHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "lunch",
      items: sampleItems,
      checkingStatus: ""
    })
  );
  assert.doesNotMatch(idleHtml, /Checking the names…|Checked\./);
});

test("2c: result after Log never mutates logged meal, prompts once on Home, and applies correction on tap", () => {
  assert.ok(mergeMod, "client/src/photo/photoCheckMerge.js must exist");
  const { findPostLogNameDiff, applyPostLogNameCorrection } = mergeMod;

  const loggedMeal = {
    id: "m1",
    mealType: "lunch",
    dayKey: "2026-12-28",
    items: [
      {
        id: "it-1",
        item: "Lobia",
        count: 1,
        unit: "katori",
        grams: 150,
        kcal: 195,
        protein: 10.5,
        per100g: { kcal: 130, protein: 7, carbs: 18, fat: 3 },
        box_2d: [100, 100, 300, 300]
      },
      {
        id: "it-2",
        item: "Chapati",
        count: 2,
        unit: "pieces",
        grams: 80,
        box_2d: [400, 100, 600, 400]
      }
    ]
  };
  const carefulItems = [
    {
      item: "Beetroot sabzi",
      count: 1,
      unit: "katori",
      grams: 120,
      low: 90,
      high: 150,
      per100g: { kcal: 95, protein: 2.2, carbs: 12, fat: 4.5 },
      nutritionSource: "gemini-estimate",
      alternatives: ["Carrot sabzi"],
      box_2d: [104, 104, 296, 296]
    },
    {
      item: "Chapati",
      count: 2,
      unit: "pieces",
      grams: 80,
      box_2d: [400, 100, 600, 400]
    }
  ];

  const diff = findPostLogNameDiff(loggedMeal.items, carefulItems);
  assert.ok(diff);
  assert.equal(diff.promptText, "Beetroot sabzi, not lobia?");
  assert.equal(diff.itemId, "it-1");

  // User already renamed that line -> no prompt
  assert.equal(findPostLogNameDiff(loggedMeal.items, carefulItems, { renamedIds: new Set(["it-1"]) }), null);

  // HomeView SSR displays exact prompt + "Change it" button
  const homeHtml = renderToStaticMarkup(
    React.createElement(HomeView, {
      selectedDayKey: "2026-12-28",
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      activeMealType: "lunch",
      dayMeals: [loggedMeal],
      hasMenu: true,
      hasTargets: true,
      targets: { kcal: 2000, protein: 80 },
      photoNameCorrection: { requestId: "req-1", mealId: "m1", ...diff },
      onAcceptPhotoNameCorrection: () => {},
      onDismissPhotoNameCorrection: () => {}
    })
  );
  assert.match(homeHtml, /Beetroot sabzi, not lobia\?/);
  assert.match(homeHtml, /Change it/);

  // Applying correction keeps user's logged grams (150 g) and updates name & nutrition
  const updated = applyPostLogNameCorrection(loggedMeal, diff);
  assert.equal(updated.items[0].item, "Beetroot sabzi");
  assert.equal(updated.items[0].id, "it-1");
  assert.equal(updated.items[0].grams, 150);
  assert.equal(updated.items[0].kcal, 143); // round(1.5 * 95)
  assert.equal(loggedMeal.items[0].item, "Lobia"); // original untouched
});
