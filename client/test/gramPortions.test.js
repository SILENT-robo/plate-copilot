import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { mergeMealItems } from "../src/app/agentHandlers.js";
import { buildCodeAnswer } from "../src/agent/answerBuilder.js";
import { formatDiffPortion } from "../src/home/homeLogic.js";
import { formatCleanPortion, normalizeUnquantifiedMealItems } from "../src/lib/commandRouter.js";
import { normalizeAnalyzedItem, recalculateItemFromGrams } from "../src/lib/nutrition.js";
import { formatStoryPortion, getPortionStepGrams } from "../src/lib/portions.js";
import { formatCheckLogPortion, stepCheckLogItem } from "../src/photo/checkLogLogic.js";
import { formatPhotoPortion, stepPhotoItemPortion } from "../src/photo/labelBoxes.js";
import { buildProgressModel } from "../src/week/progressLogic.js";
import { buildDaySlots, formatDayDishLabel, formatDayMealSummary } from "../src/week/weekLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");
const TODAY = "2026-12-28";

let vite;
let AgentFlow;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ AgentFlow } = await vite.ssrLoadModule("/src/agent/AgentFlow.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

test("single-line Salad 120 g never shows 1 g on Check, Home, Day, Progress, or Bar", () => {
  // Photo-analyzed Salad with no table match -> unit: "grams", grams: 120, quantity: 120
  const salad = normalizeAnalyzedItem(
    {
      item: "Salad",
      unit: "grams",
      count: 1,
      grams: 120,
      low: 90,
      high: 150,
      kcal: 30,
      protein: 1.4,
      carbs: 5.4,
      fat: 0.2,
      per100g: { kcal: 25, protein: 1.2, carbs: 4.5, fat: 0.2 },
      confidence: "high",
      nutritionSource: "gemini-estimate"
    },
    "salad-1"
  );

  // Also test stale item missing quantity (exact bug trigger)
  const staleSalad = { ...salad };
  delete staleSalad.quantity;

  // Also test stale item with bogus quantity: 1 and grams: 120
  const bogusQtySalad = { ...salad, quantity: 1, grams: 120, unit: "grams" };

  for (const [label, item] of [
    ["normalized", salad],
    ["no-quantity", staleSalad],
    ["stale-qty-1", bogusQtySalad]
  ]) {
    assert.equal(formatCheckLogPortion(item), "120\u00A0g", `Check (${label})`);
    assert.equal(formatPhotoPortion(item), "120\u00A0g", `Photo (${label})`);
    assert.equal(formatStoryPortion(item), "120 g", `Story (${label})`);
    assert.equal(formatDiffPortion(item), "120\u00A0g", `Home (${label})`);
    assert.equal(formatCleanPortion(item), "120\u00A0g", `Bar (${label})`);
    assert.equal(formatDayDishLabel(item, 0), "Salad 120\u00A0g", `Day first (${label})`);
    assert.equal(formatDayDishLabel(item, 1), "salad 120\u00A0g", `Day later (${label})`);
    assert.equal(formatDayMealSummary([item]), "Salad 120\u00A0g", `Day summary (${label})`);

    const meal = { id: "m-1", dayKey: TODAY, mealType: "dinner", items: [item] };
    const daySlots = buildDaySlots([meal], TODAY);
    assert.equal(daySlots[3].summaryText, "Salad 120\u00A0g", `Day slot (${label})`);

    const progress = buildProgressModel({ meals: [meal], todayKey: TODAY });
    assert.equal(progress.today.slots[3].summaryText, "Salad 120\u00A0g", `Progress (${label})`);

    // Bar Logged screen SSR
    const html = renderToStaticMarkup(
      React.createElement(AgentFlow, {
        mode: "logged",
        transcript: "Salad",
        resultData: {
          doneActions: [
            {
              type: "log_meal",
              result: { ok: true, showLogged: true, meal }
            }
          ]
        },
        appContext: { meals: [meal], todayKey: TODAY },
        onClose: () => {}
      })
    );
    assert.match(html, /120(?:\s|\u00A0|&nbsp;)g/, `AgentFlow Logged (${label})`);
    assert.doesNotMatch(html, />1(?:\s|\u00A0|&nbsp;)g</, `AgentFlow must not show 1 g (${label})`);
  }

  // Bar answerBuilder getDisplayPortion via what_is_left plan preview
  const answer = buildCodeAnswer(
    { type: "what_is_left" },
    {
      todayKey: TODAY,
      dayMeals: [],
      targets: { kcal: 2000, protein: 80 },
      activePlan: { meals: { breakfast: [staleSalad] } }
    }
  );
  assert.equal(answer.sections[0].items[0].right, "120\u00A0g");
});

test("every unit displays cleanly for a single line across Check, Home, Day, Progress, and Bar", () => {
  const cases = [
    {
      item: { item: "Chapati", unit: "pieces", quantity: 2, count: 2, grams: 80, kcal: 240, protein: 8 },
      check: "2",
      home: "2",
      bar: "2",
      day: "2\u00A0chapati"
    },
    {
      item: { item: "Bread Slice", unit: "slice", quantity: 2, count: 2, grams: 70, kcal: 186, protein: 6 },
      check: "2",
      home: "2",
      bar: "2",
      day: "Bread slice"
    },
    {
      item: { item: "Yellow Dal", unit: "katori", quantity: 1.5, count: 1, grams: 225, kcal: 248, protein: 13.5 },
      check: "1½\u00A0katori",
      home: "1½\u00A0katori",
      bar: "1½\u00A0katori",
      day: "Yellow dal"
    },
    {
      item: { item: "Tea", unit: "cup", quantity: 1, count: 1, grams: 150, kcal: 83, protein: 2.7 },
      check: "1\u00A0cup",
      home: "1\u00A0cup",
      bar: "1\u00A0cup",
      day: "Tea"
    },
    {
      item: { item: "Sweet Lassi", unit: "glass", quantity: 1, count: 1, grams: 200, kcal: 190, protein: 6 },
      check: "1\u00A0glass",
      home: "1\u00A0glass",
      bar: "1\u00A0glass",
      day: "Sweet lassi"
    },
    {
      item: { item: "Green Chutney", unit: "tablespoon", quantity: 2, count: 1, grams: 30, kcal: 17, protein: 0.6 },
      check: "2\u00A0tbsp",
      home: "2\u00A0tbsp",
      bar: "2\u00A0tbsp",
      day: "Green chutney"
    },
    {
      item: { item: "Fryums", unit: "handful", quantity: 2, count: 2, grams: 30, kcal: 144, protein: 1.4 },
      check: "2\u00A0handfuls",
      home: "2\u00A0handfuls",
      bar: "2\u00A0handfuls",
      day: "Fryums"
    },
    {
      item: { item: "Salad", unit: "grams", quantity: 120, count: 1, grams: 120, kcal: 30, protein: 1.4 },
      check: "120\u00A0g",
      home: "120\u00A0g",
      bar: "120\u00A0g",
      day: "Salad 120\u00A0g"
    }
  ];

  for (const tc of cases) {
    const unit = tc.item.unit;
    assert.equal(formatCheckLogPortion(tc.item), tc.check, `Check for ${unit}`);
    assert.equal(formatDiffPortion(tc.item), tc.home, `Home for ${unit}`);
    assert.equal(formatCleanPortion(tc.item), tc.bar, `Bar for ${unit}`);
    assert.equal(formatDayDishLabel(tc.item, 0), tc.day, `Day for ${unit}`);
  }
});

test("mergeMealItems preserves real amounts and dish-table units for every unit", () => {
  const cases = [
    {
      name: "grams",
      a: { item: "Salad", unit: "grams", grams: 120, count: 1, kcal: 30, protein: 1.4, carbs: 5.4, fat: 0.2 },
      b: { item: "salad", unit: "grams", grams: 80, count: 1, kcal: 20, protein: 1, carbs: 3.6, fat: 0.2 },
      expectedUnit: "grams",
      expectedGrams: 200,
      expectedQty: 200,
      expectedCheck: "200\u00A0g",
      expectedHome: "200\u00A0g",
      expectedDay: "Salad 200\u00A0g",
      expectedBar: "200\u00A0g"
    },
    {
      name: "pieces",
      a: { item: "Chapati", unit: "pieces", quantity: 2, count: 2, grams: 80, kcal: 240, protein: 8 },
      b: { item: "roti", unit: "pieces", quantity: 1, count: 1, grams: 40, kcal: 120, protein: 4 },
      expectedUnit: "pieces",
      expectedGrams: 120,
      expectedQty: 3,
      expectedCheck: "3",
      expectedHome: "3",
      expectedDay: "3\u00A0chapati",
      expectedBar: "3"
    },
    {
      name: "slice",
      a: { item: "Bread Slice", unit: "slice", quantity: 1, count: 1, grams: 35, kcal: 93, protein: 3 },
      b: { item: "toast", unit: "slice", quantity: 2, count: 2, grams: 70, kcal: 186, protein: 6 },
      expectedUnit: "slice",
      expectedGrams: 105,
      expectedQty: 3,
      expectedCheck: "3",
      expectedHome: "3",
      expectedDay: "3\u00A0bread slice",
      expectedBar: "3"
    },
    {
      name: "katori",
      a: { item: "Yellow Dal", unit: "katori", quantity: 1, count: 1, grams: 150, kcal: 165, protein: 9 },
      b: { item: "dal", unit: "katori", quantity: 0.5, count: 1, grams: 75, kcal: 83, protein: 4.5 },
      expectedUnit: "katori",
      expectedGrams: 225,
      expectedQty: 1.5,
      expectedCheck: "1½\u00A0katori",
      expectedHome: "1½\u00A0katori",
      expectedDay: "Yellow dal",
      expectedBar: "1½\u00A0katori"
    },
    {
      name: "cup",
      a: { item: "Tea", unit: "cup", quantity: 1, count: 1, grams: 150, kcal: 83, protein: 2.7 },
      b: { item: "chai", unit: "cup", quantity: 0.5, count: 1, grams: 75, kcal: 41, protein: 1.4 },
      expectedUnit: "cup",
      expectedGrams: 225,
      expectedQty: 1.5,
      expectedCheck: "1½\u00A0cups",
      expectedHome: "1½\u00A0cups",
      expectedDay: "Tea",
      expectedBar: "1½\u00A0cups"
    },
    {
      name: "glass",
      a: { item: "Sweet Lassi", unit: "glass", quantity: 1, count: 1, grams: 200, kcal: 190, protein: 6 },
      b: { item: "lassi", unit: "glass", quantity: 1, count: 1, grams: 200, kcal: 190, protein: 6 },
      expectedUnit: "glass",
      expectedGrams: 400,
      expectedQty: 2,
      expectedCheck: "2\u00A0glasses",
      expectedHome: "2\u00A0glasses",
      expectedDay: "Sweet lassi",
      expectedBar: "2\u00A0glasses"
    },
    {
      name: "tablespoon",
      a: { item: "Green Chutney", unit: "tablespoon", quantity: 1, count: 1, grams: 15, kcal: 8, protein: 0.3 },
      b: { item: "mint chutney", unit: "tablespoon", quantity: 1, count: 1, grams: 15, kcal: 8, protein: 0.3 },
      expectedUnit: "tablespoon",
      expectedGrams: 30,
      expectedQty: 2,
      expectedCheck: "2\u00A0tbsp",
      expectedHome: "2\u00A0tbsp",
      expectedDay: "Green chutney",
      expectedBar: "2\u00A0tbsp"
    },
    {
      name: "handful",
      a: { item: "Fryums", unit: "handful", quantity: 1, count: 1, grams: 15, kcal: 72, protein: 0.7 },
      b: { item: "fryums", unit: "handful", quantity: 1, count: 1, grams: 15, kcal: 72, protein: 0.7 },
      expectedUnit: "handful",
      expectedGrams: 30,
      expectedQty: 2,
      expectedCheck: "2\u00A0handfuls",
      expectedHome: "2\u00A0handfuls",
      expectedDay: "Fryums",
      expectedBar: "2\u00A0handfuls"
    }
  ];

  for (const tc of cases) {
    const merged = mergeMealItems([tc.a], [tc.b]);
    assert.equal(merged.length, 1, `Merged length for ${tc.name}`);
    const item = merged[0];
    assert.equal(item.unit, tc.expectedUnit, `unit for ${tc.name}`);
    assert.equal(item.grams, tc.expectedGrams, `grams for ${tc.name}`);
    assert.equal(item.quantity, tc.expectedQty, `quantity for ${tc.name}`);
    assert.equal(formatCheckLogPortion(item), tc.expectedCheck, `Check merged for ${tc.name}`);
    assert.equal(formatDiffPortion(item), tc.expectedHome, `Home merged for ${tc.name}`);
    assert.equal(formatDayDishLabel(item, 0), tc.expectedDay, `Day merged for ${tc.name}`);
    assert.equal(formatCleanPortion(item), tc.expectedBar, `Bar merged for ${tc.name}`);
  }
});

test("normalizeUnquantifiedMealItems preserves gram amounts instead of turning quantity into 1", () => {
  const res = normalizeUnquantifiedMealItems(
    [{ item: "Salad", unit: "grams", grams: 120 }],
    "salad"
  );
  assert.equal(res[0].unit, "grams");
  assert.equal(res[0].grams, 120);
  assert.equal(res[0].quantity, 120);
});

test("stepping gram foods moves by 25 g and syncs quantity across Home and Check", () => {
  const salad = normalizeAnalyzedItem(
    {
      item: "Salad",
      unit: "grams",
      count: 1,
      grams: 120,
      low: 90,
      high: 150,
      kcal: 30,
      protein: 1.4,
      carbs: 5.4,
      fat: 0.2,
      per100g: { kcal: 25, protein: 1.2, carbs: 4.5, fat: 0.2 },
      confidence: "high",
      nutritionSource: "gemini-estimate"
    },
    "salad-step"
  );

  assert.equal(getPortionStepGrams(salad), 25);

  // + from 120 g snaps to 125 g, then + -> 150 g
  const up1 = stepCheckLogItem([salad], 0, 1).items[0];
  assert.equal(up1.grams, 125);
  assert.equal(up1.quantity, 125);
  assert.equal(formatDiffPortion(up1), "125\u00A0g");

  const up2 = stepCheckLogItem([up1], 0, 1).items[0];
  assert.equal(up2.grams, 150);
  assert.equal(up2.quantity, 150);
  assert.equal(formatDiffPortion(up2), "150\u00A0g");
  assert.equal(formatDiffPortion(up2, { oldQty: 120 }), "150\u00A0g, was 120\u00A0g");

  // - from 120 g snaps to 100 g -> 75 g -> 50 g -> 25 g -> removed
  let list = [salad];
  const expectedDown = [100, 75, 50, 25];
  for (const exp of expectedDown) {
    const res = stepCheckLogItem(list, 0, -1);
    assert.equal(res.removed, null);
    assert.equal(res.items[0].grams, exp);
    assert.equal(res.items[0].quantity, exp);
    list = res.items;
  }
  const removed = stepCheckLogItem(list, 0, -1);
  assert.equal(removed.items.length, 0);
  assert.ok(removed.removed);
  assert.equal(removed.removed.item.grams, 25);

  // Direct recalculateItemFromGrams keeps quantity synced for katori too
  const dal = {
    item: "Yellow Dal",
    unit: "katori",
    portionType: "katori",
    quantity: 1,
    count: 1,
    grams: 150,
    per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }
  };
  const dalUp = stepPhotoItemPortion(dal, 1);
  assert.equal(dalUp.grams, 225);
  assert.equal(dalUp.quantity, 1.5);
  assert.equal(formatDiffPortion(dalUp), "1½\u00A0katori");

  const direct = recalculateItemFromGrams(salad, 175);
  assert.equal(direct.grams, 175);
  assert.equal(direct.quantity, 175);
});
