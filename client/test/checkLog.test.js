import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MEAL_TYPE_OPTIONS,
  buildCheckLogSummary,
  buildDishCatalog,
  createItemFromCatalogEntry,
  findCloseDishMatches,
  formatCheckLogPortion,
  formatLogButtonLabel,
  formatRemovedNotice,
  formatSecondaryButtonLabel,
  normalizeMenuDishes,
  renameItemToCatalogEntry,
  resolveUnknownDishAddition,
  restoreRemovedItem,
  sanitizeCheckLogItems,
  searchDishes,
  stepCheckLogItem
} from "../src/photo/checkLogLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

function makeSampleItems() {
  return [
    {
      id: "i-chapati",
      item: "Chapati",
      count: 3,
      unit: "pieces",
      portionType: "countable",
      grams: 120,
      gramsPerPiece: 40,
      low: 120,
      high: 120,
      baseGrams: 120,
      baseLow: 120,
      baseHigh: 120,
      kcal: 360,
      protein: 12,
      carbs: 64,
      fat: 5.3,
      per100g: { kcal: 300, protein: 10, carbs: 53.3, fat: 4.4 },
      confidence: "high",
      nutritionSource: "typical-value",
      box_2d: [300, 500, 600, 900]
    },
    {
      id: "i-dal",
      item: "Yellow Dal",
      count: 1,
      unit: "katori",
      portionType: "katori",
      grams: 150,
      low: 120,
      high: 180,
      baseGrams: 150,
      baseLow: 120,
      baseHigh: 180,
      kcal: 165,
      protein: 9,
      carbs: 22.5,
      fat: 4.5,
      per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 },
      confidence: "high",
      nutritionSource: "typical-value",
      box_2d: [400, 100, 600, 400]
    },
    {
      id: "i-curd",
      item: "Curd",
      count: 1,
      unit: "katori",
      portionType: "katori",
      grams: 75,
      low: 75,
      high: 75,
      baseGrams: 75,
      baseLow: 75,
      baseHigh: 75,
      kcal: 45,
      protein: 2.6,
      carbs: 3.5,
      fat: 2.3,
      per100g: { kcal: 60, protein: 3.5, carbs: 4.7, fat: 3 },
      confidence: "low",
      nutritionSource: "typical-value",
      box_2d: [650, 200, 900, 500]
    }
  ];
}

test("button labels match draft/edit modes and photo/text/voice sources", () => {
  assert.deepEqual(MEAL_TYPE_OPTIONS, ["breakfast", "lunch", "snacks", "dinner"]);

  assert.equal(formatLogButtonLabel("breakfast", "draft"), "Log breakfast");
  assert.equal(formatLogButtonLabel("lunch", "draft"), "Log lunch");
  assert.equal(formatLogButtonLabel("snacks", "draft"), "Log snacks");
  assert.equal(formatLogButtonLabel("dinner", "draft"), "Log dinner");
  assert.equal(formatLogButtonLabel("dinner", "edit"), "Save changes");
  assert.equal(formatLogButtonLabel("breakfast", "edit"), "Save changes");

  assert.equal(formatSecondaryButtonLabel("photo", "draft"), "Retake");
  assert.equal(formatSecondaryButtonLabel("text", "draft"), "Cancel");
  assert.equal(formatSecondaryButtonLabel("voice", "draft"), "Cancel");
  assert.equal(formatSecondaryButtonLabel("photo", "edit"), "Cancel");
  assert.equal(formatSecondaryButtonLabel("edit", "edit"), "Cancel");
});

test("buildCheckLogSummary updates live with NBSP and never falsely claims target finished when already over", () => {
  const items = makeSampleItems();
  const base = buildCheckLogSummary({ items, mode: "draft" });
  // 12 + 9 + 2.6 = 23.6 -> 24 g protein; 360 + 165 + 45 = 570 kcal
  assert.equal(base, "24\u00A0g protein, 570\u00A0kcal.");

  // Stepping chapati up updates the live sentence immediately
  const stepped = stepCheckLogItem(items, 0, 1).items;
  const updated = buildCheckLogSummary({ items: stepped, mode: "draft" });
  // +40 g chapati -> +120 kcal, +4 g protein -> 28 g, 690 kcal
  assert.equal(updated, "28\u00A0g protein, 690\u00A0kcal.");

  // Large meal formatting with comma separator
  const bigMeal = buildCheckLogSummary({
    mealTotals: { protein: 56, kcal: 1200, uncountedCount: 0 },
    mode: "draft"
  });
  assert.equal(bigMeal, "56\u00A0g protein, 1,200\u00A0kcal.");

  // Day protein ALREADY at/over target (e.g. 92 g logged at dinner, now logging 15 g breakfast vs 82 g target)
  const alreadyOver = buildCheckLogSummary({
    mealTotals: { protein: 15, kcal: 320, uncountedCount: 0 },
    dayTotals: { protein: 92, kcal: 1600 },
    targets: { protein: 82, kcal: 2400 },
    mode: "draft"
  });
  assert.equal(alreadyOver, "15\u00A0g protein, 320\u00A0kcal. 107 of 82\u00A0g today.");
  assert.equal(alreadyOver.includes("done for today"), false);
  assert.equal(alreadyOver.includes("finishes"), false);

  // Day protein BELOW target before this meal, and THIS meal finishes target
  const finishesNow = buildCheckLogSummary({
    mealTotals: { protein: 30, kcal: 600, uncountedCount: 0 },
    dayTotals: { protein: 60, kcal: 1200 },
    targets: { protein: 82, kcal: 2400 },
    mode: "draft"
  });
  assert.equal(finishesNow, "30\u00A0g protein, 600\u00A0kcal. That’s your protein done for today.");

  // Edit mode never double-counts or claims done
  const editSummary = buildCheckLogSummary({
    mealTotals: { protein: 56, kcal: 1200, uncountedCount: 0 },
    dayTotals: { protein: 100, kcal: 2000 },
    targets: { protein: 82, kcal: 2400 },
    mode: "edit"
  });
  assert.equal(editSummary, "56\u00A0g protein, 1,200\u00A0kcal.");

  // Uncounted items notice
  const withUncounted = buildCheckLogSummary({
    mealTotals: { protein: 20, kcal: 400, uncountedCount: 1 },
    mode: "draft"
  });
  assert.equal(withUncounted, "20\u00A0g protein, 400\u00A0kcal. 1 item not counted.");
});

test("stepCheckLogItem steps deterministically with zero network calls and removes below smallest step with exact Undo restore", () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error("Model/server must NEVER be called when stepping!");
  };

  try {
    const items = makeSampleItems();

    // Step Yellow Dal down from 1 katori (150 g) to ½ katori (75 g)
    const step1 = stepCheckLogItem(items, 1, -1);
    assert.equal(step1.removed, null);
    assert.equal(step1.items.length, 3);
    assert.equal(step1.items[1].grams, 75);
    assert.equal(step1.items[1].kcal, 83);
    assert.equal(formatCheckLogPortion(step1.items[1]), "½\u00A0katori");

    // Step Curd down from ½ katori (75 g = smallest step) -> REMOVES line, never shows 0 katori!
    const step2 = stepCheckLogItem(step1.items, 2, -1);
    assert.equal(step2.items.length, 2);
    assert.ok(step2.removed);
    assert.equal(step2.removed.index, 2);
    assert.equal(step2.removed.item.id, "i-curd");
    assert.equal(step2.removed.item.grams, 75);
    assert.equal(formatRemovedNotice(step2.removed), "Removed curd.");

    // Undo restores exact item at exact previous position and amount
    const restored = restoreRemovedItem(step2.items, step2.removed);
    assert.equal(restored.length, 3);
    assert.equal(restored[2].id, "i-curd");
    assert.equal(restored[2].grams, 75);
    assert.equal(restored[2].kcal, 45);

    // Step countable Chapati down from 1 piece -> removes item cleanly
    const oneChapati = [{ ...items[0], count: 1, grams: 40, kcal: 120, protein: 4 }];
    const removedChapati = stepCheckLogItem(oneChapati, 0, -1);
    assert.equal(removedChapati.items.length, 0);
    assert.equal(removedChapati.removed.index, 0);
    assert.equal(formatRemovedNotice(removedChapati.removed), "Removed chapati.");

    // Step item with off-grid grams below step (< 75 g) -> removes cleanly
    const tinyDal = [{ ...items[1], grams: 50 }];
    const removedTiny = stepCheckLogItem(tinyDal, 0, -1);
    assert.equal(removedTiny.items.length, 0);
    assert.ok(removedTiny.removed);

    // Hindi / Devanagari dish name preserved untouched in undo notice
    assert.equal(formatRemovedNotice({ dishName: "पनीर करी" }), "Removed पनीर करी.");

    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("formatCheckLogPortion and sanitizeCheckLogItems never show or save 0 katori", () => {
  const zeroKatori = {
    id: "bad-zero",
    item: "Yellow Dal",
    unit: "katori",
    portionType: "katori",
    grams: 0,
    kcal: 0,
    protein: 0
  };
  const display = formatCheckLogPortion(zeroKatori);
  assert.equal(display.includes("0"), false);
  assert.equal(display, "½\u00A0katori");

  const sanitized = sanitizeCheckLogItems([zeroKatori, makeSampleItems()[0]]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].id, "i-chapati");
});

test("findCloseDishMatches and renameItemToCatalogEntry update name, unit, and nutrition deterministically with zero model call", () => {
  const menuDishes = ["Baingan Bharta", { dish: "Paneer Butter Masala" }, "Yellow Dal"];
  const closeToMix = findCloseDishMatches("Mixed veg", menuDishes, { limit: 8 });
  assert.ok(closeToMix.length > 0);
  // Today's menu dishes and close matches are surfaced
  const names = closeToMix.map((m) => m.dish);
  assert.ok(names.includes("Mix Veg") || names.includes("Baingan Bharta"));

  // Typing a query filters close matches
  const bainganMatches = findCloseDishMatches("Mixed veg", menuDishes, { query: "baingan", limit: 6 });
  assert.equal(bainganMatches[0].dish, "Baingan Bharta");
  assert.equal(bainganMatches[0].fromMenu, true);

  // Renaming katori -> katori preserves grams (150 g), recalculates macros, clears "not sure", preserves box_2d
  const unsureVeg = {
    id: "veg-1",
    item: "Mixed veg",
    unit: "katori",
    portionType: "katori",
    count: 1,
    grams: 150,
    kcal: 173,
    protein: 4.5,
    confidence: "low",
    nutritionSource: "gemini-estimate",
    box_2d: [100, 500, 300, 750],
    boxes_2d: [[100, 500, 300, 750]]
  };

  const renamedSameUnit = renameItemToCatalogEntry(unsureVeg, bainganMatches[0]);
  assert.equal(renamedSameUnit.id, "veg-1");
  assert.equal(renamedSameUnit.item, "Baingan bharta");
  assert.equal(renamedSameUnit.grams, 150);
  assert.equal(renamedSameUnit.kcal, Math.round((150 * 105) / 100)); // 158
  assert.equal(renamedSameUnit.protein, 3);
  assert.equal(renamedSameUnit.confidence, "high");
  assert.equal(renamedSameUnit.nutritionSource, "typical-value");
  assert.deepEqual(renamedSameUnit.box_2d, [100, 500, 300, 750]);
  assert.deepEqual(renamedSameUnit.boxes_2d, [[100, 500, 300, 750]]);

  // Renaming katori -> countable switches cleanly to 1 piece with canonical gramsPerUnit
  const chapatiMatch = searchDishes("chapati", menuDishes)[0];
  const renamedDiffUnit = renameItemToCatalogEntry(unsureVeg, chapatiMatch);
  assert.equal(renamedDiffUnit.item, "Chapati");
  assert.equal(renamedDiffUnit.portionType, "countable");
  assert.equal(renamedDiffUnit.count, 1);
  assert.equal(renamedDiffUnit.grams, 40);
  assert.equal(renamedDiffUnit.kcal, 120);
  assert.equal(renamedDiffUnit.protein, 4);
});

test("searchDishes prioritizes today's menuDishes and handles spelling variations with zero model call", () => {
  const menuDishes = normalizeMenuDishes([
    "Aloo Paratha",
    { dish: "Palak Paneer" },
    { name: "Palak Paneer" }, // duplicate removed
    { item: "Boondi Raita" }
  ]);
  assert.deepEqual(menuDishes, ["Aloo Paratha", "Palak Paneer", "Boondi Raita"]);

  const catalog = buildDishCatalog(menuDishes);
  assert.equal(catalog[0].dish, "Aloo Paratha");
  assert.equal(catalog[0].fromMenu, true);
  assert.equal(catalog[1].dish, "Palak Paneer");
  assert.equal(catalog[1].fromMenu, true);

  // Empty query returns today's menu dishes first
  const initial = searchDishes("", menuDishes, { limit: 6 });
  assert.equal(initial[0].fromMenu, true);
  assert.equal(initial[0].dish, "Aloo Paratha");

  // Query matching both menu dish and general dishes prioritizes today's menu dish
  const paneerResults = searchDishes("paneer", menuDishes, { limit: 8 });
  assert.equal(paneerResults[0].dish, "Palak Paneer");
  assert.equal(paneerResults[0].fromMenu, true);

  // Spelling typo "aloo parata" finds "Aloo Paratha"
  const typoResults = searchDishes("aloo parata", menuDishes, { limit: 5 });
  assert.equal(typoResults[0].dish, "Aloo Paratha");

  // One-tap create from catalog entry produces deterministic typical-value item
  const created = createItemFromCatalogEntry(paneerResults[0], "id-palak");
  assert.equal(created.id, "id-palak");
  assert.equal(created.item, "Palak paneer");
  assert.equal(created.grams, 150);
  assert.equal(created.kcal, 240);
  assert.equal(created.protein, 12);
  assert.equal(created.nutritionSource, "typical-value");
  assert.equal(created.confidence, "high");
});

test("resolveUnknownDishAddition calls logMealFromText with strictly { text, mealType, deviceId } online and falls back cleanly offline", async () => {
  // Known dish -> zero model call
  let called = false;
  const knownRes = await resolveUnknownDishAddition({
    text: "Yellow Dal",
    mealType: "lunch",
    deviceId: "dev-1",
    logTextFn: async () => {
      called = true;
      return { items: [] };
    }
  });
  assert.equal(called, false);
  assert.equal(knownRes.usedModel, false);
  assert.equal(knownRes.items.length, 1);
  assert.equal(knownRes.items[0].nutritionSource, "typical-value");

  // Unknown dish online -> calls logTextFn with ONLY { text, mealType, deviceId } (zero PII)
  let capturedArgs = null;
  const onlineRes = await resolveUnknownDishAddition({
    text: "hostel special choco lava cake",
    mealType: "snacks",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    isOffline: false,
    logTextFn: async (args) => {
      capturedArgs = args;
      return {
        items: [
          {
            item: "Choco Lava Cake",
            count: 1,
            grams: 90,
            kcal: 340,
            protein: 5,
            carbs: 42,
            fat: 17,
            confidence: "medium"
          }
        ]
      };
    }
  });
  assert.deepEqual(Object.keys(capturedArgs).sort(), ["deviceId", "mealType", "text"]);
  assert.equal(capturedArgs.text, "hostel special choco lava cake");
  assert.equal(capturedArgs.mealType, "snacks");
  assert.equal(capturedArgs.deviceId, "550e8400-e29b-41d4-a716-446655440000");
  assert.equal(onlineRes.usedModel, true);
  assert.equal(onlineRes.offlineFallback, false);
  assert.equal(onlineRes.items.length, 1);
  assert.equal(onlineRes.items[0].nutritionSource, "gemini-estimate");
  assert.equal(onlineRes.items[0].kcal, 340);

  // Unknown dish offline -> zero network call, clean fallback marked gemini-estimate
  let offlineCalled = false;
  const offlineRes = await resolveUnknownDishAddition({
    text: "canteen special wrap",
    mealType: "dinner",
    deviceId: "dev-1",
    isOffline: true,
    logTextFn: async () => {
      offlineCalled = true;
      throw new Error("Should not call network offline");
    }
  });
  assert.equal(offlineCalled, false);
  assert.equal(offlineRes.offlineFallback, true);
  assert.equal(offlineRes.items.length, 1);
  assert.equal(offlineRes.items[0].item, "Canteen special wrap");
  assert.equal(offlineRes.items[0].nutritionSource, "gemini-estimate");
  assert.equal(offlineRes.items[0].kcal, null);
  assert.equal(offlineRes.items[0].protein, null);

  // Network error online -> clean fallback marked gemini-estimate
  const errRes = await resolveUnknownDishAddition({
    text: "mystery sweet",
    mealType: "dinner",
    deviceId: "dev-1",
    isOffline: false,
    logTextFn: async () => {
      throw new Error("Network down");
    }
  });
  assert.equal(errRes.offlineFallback, true);
  assert.equal(errRes.items.length, 1);
  assert.equal(errRes.items[0].nutritionSource, "gemini-estimate");
});

test("CheckLogScreen, PhotoFlow, photo.css, and photo/index.js satisfy storyboard & contract requirements", () => {
  const screenSrc = fs.readFileSync(
    path.join(clientRoot, "src/photo/CheckLogScreen.jsx"),
    "utf8"
  );
  const flowSrc = fs.readFileSync(
    path.join(clientRoot, "src/photo/PhotoFlow.jsx"),
    "utf8"
  );
  const cssSrc = fs.readFileSync(
    path.join(clientRoot, "src/photo/photo.css"),
    "utf8"
  );
  const indexSrc = fs.readFileSync(
    path.join(clientRoot, "src/photo/index.js"),
    "utf8"
  );

  // Contract props present in CheckLogScreen
  for (const prop of [
    "mode = \"draft\"",
    "source = \"photo\"",
    "mealType = \"dinner\"",
    "photoUrl = \"\"",
    "items = []",
    "menuDishes = []",
    "dayTotals",
    "targets = null",
    "deviceId = \"\"",
    "isOffline = false",
    "onChangeDraft",
    "onSubmit",
    "onSecondary",
    "onBack"
  ]) {
    assert.ok(screenSrc.includes(prop), `CheckLogScreen missing prop: ${prop}`);
  }

  // Disclaimer always rendered, layoutPhotoLabels used, multi-bowl unique renderKey, + Add an item present
  assert.match(screenSrc, /<Disclaimer\s*\/>/);
  assert.match(screenSrc, /layoutPhotoLabels/);
  assert.match(screenSrc, /pc-photo-hero--result/);
  assert.match(screenSrc, /\+ Add an item/);
  assert.match(screenSrc, /not sure/);
  assert.match(screenSrc, /renderKey/);

  // PhotoFlow wires mode="check" and preserves CameraScreen & ReadingScreen
  assert.match(flowSrc, /CheckLogScreen/);
  assert.match(flowSrc, /mode === "check"/);
  assert.match(flowSrc, /<CameraScreen/);
  assert.match(flowSrc, /<ReadingScreen/);

  // photo/index.js exports CheckLogScreen
  assert.match(indexSrc, /export\s*\{\s*CheckLogScreen\s*\}/);

  // photo.css: 44x44 steppers, flat storyboard style (no gradients or box-shadows), responsive breakpoints
  assert.match(cssSrc, /\.pc-check-step-btn\s*\{[^}]*min-width:\s*44px/s);
  assert.match(cssSrc, /\.pc-check-step-btn\s*\{[^}]*min-height:\s*44px/s);
  assert.match(cssSrc, /\.pc-check-add-trigger\s*\{[^}]*min-height:\s*44px/s);
  assert.match(cssSrc, /\.pc-check-meal-option\s*\{[^}]*min-height:\s*44px/s);
  assert.match(cssSrc, /@media\s*\(max-height:\s*760px\)/);
  assert.match(cssSrc, /@media\s*\(max-height:\s*660px\)/);
  assert.match(cssSrc, /@media\s*\(max-width:\s*350px\)/);
  assert.doesNotMatch(cssSrc, /linear-gradient|radial-gradient/i);
  assert.doesNotMatch(cssSrc, /box-shadow\s*:(?!\s*none)/i);
});

test("Round 5: no-food, wrong-file Choose another, meal header with day, dish rename, allergen warning, current-meal dishes first, Delete meal confirm, Save favourite/Saved", async () => {
  const logic = await import("../src/photo/checkLogLogic.js");
  const cameraSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CameraScreen.jsx"), "utf8");
  const flowSrc = fs.readFileSync(path.join(clientRoot, "src/photo/PhotoFlow.jsx"), "utf8");
  const readingSrc = fs.readFileSync(path.join(clientRoot, "src/photo/ReadingScreen.jsx"), "utf8");
  const fixSrc = fs.readFileSync(path.join(clientRoot, "src/photo/FixScreen.jsx"), "utf8");
  const checkSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CheckLogScreen.jsx"), "utf8");
  const resultSrc = fs.readFileSync(path.join(clientRoot, "src/photo/ResultScreen.jsx"), "utf8");

  // Item 14: exact no food message & wrong-file detection
  assert.equal(logic.NO_FOOD_MESSAGE, "No food found. Try again closer.");
  assert.equal(logic.isWrongFileError("Please choose a photo (JPEG, PNG, or WebP)."), true);
  assert.equal(logic.isWrongFileError("Invalid file type."), true);
  assert.equal(logic.isWrongFileError("Network timeout"), false);
  assert.match(cameraSrc, /Choose another/);
  assert.match(cameraSrc, /value = ""/);
  assert.match(flowSrc, /NO_FOOD_MESSAGE/);
  assert.match(readingSrc, /NO_FOOD_MESSAGE/);

  // Item 15 & 33: meal header label with past day weekday
  assert.equal(logic.formatMealHeaderLabel("lunch", "2026-12-28", "2026-12-28"), "Lunch");
  assert.equal(logic.formatMealHeaderLabel("lunch", "2026-12-22", "2026-12-28"), "Lunch · Tuesday");
  assert.match(cameraSrc, /onChangeMealType/);
  assert.match(cameraSrc, /formatMealHeaderLabel/);
  assert.match(checkSrc, /formatMealHeaderLabel/);

  // Item 16 & 17: Delete meal confirmation & Undo edit only & last-dish delete
  assert.match(fixSrc, /Delete meal/);
  assert.match(fixSrc, /Delete this meal\?/);
  assert.match(fixSrc, /onRemoveLastDish/);
  assert.match(checkSrc, /Delete meal/);
  assert.match(checkSrc, /Delete this meal\?/);
  assert.match(checkSrc, /onRemoveLastDish/);

  // Item 18: Rename dish inside FixScreen as well as CheckLogScreen
  assert.match(fixSrc, /renameItemToCatalogEntry/);
  assert.match(fixSrc, /findCloseDishMatches/);

  // Item 13 & 36: Allergen warning for manual add + current meal dishes listed FIRST
  const warn = logic.getAllergenAddWarning("Paneer Butter Masala", ["milk"]);
  assert.equal(warn.warn, true);
  assert.equal(warn.message, "Contains milk. Add anyway?");
  const noWarn = logic.getAllergenAddWarning("Yellow Dal", ["milk"]);
  assert.equal(noWarn.warn, false);
  assert.match(checkSrc, /getAllergenAddWarning/);
  assert.match(checkSrc, /Add anyway/);
  assert.match(checkSrc, /currentMealMenuDishes/);

  const menuDay = {
    meals: {
      breakfast: [{ dish: "Poha", type: "veg" }],
      lunch: [{ dish: "Rajma", type: "veg" }, { dish: "Chicken Curry", type: "nonveg" }],
      dinner: [{ dish: "Palak Paneer", type: "veg" }]
    }
  };
  const lunchDishes = logic.getMealMenuDishesForSlot(menuDay, "lunch");
  assert.deepEqual(lunchDishes, ["Rajma", "Chicken Curry"]);

  const lunchAddList = searchDishes("", ["Poha"], {
    currentMealDishes: lunchDishes,
    limit: 6,
    preferences: { diet: "egg", allergies: ["milk"], dislikes: [], menuDay }
  });
  assert.equal(lunchAddList[0].dish, "Rajma");
  assert.equal(lunchAddList.some((d) => /chicken/i.test(d.dish)), false);
  assert.equal(lunchAddList.some((d) => /paneer/i.test(d.dish)), false);

  // Item 23: Duplicate favourite detection & Saved button label
  const favs = [
    { id: "f1", mealType: "lunch", items: [{ item: "Yellow Dal" }, { item: "Chapati" }] }
  ];
  assert.equal(
    logic.isFavouriteDuplicate(favs, { mealType: "lunch", items: [{ item: "chapati" }, { item: "yellow dal" }] }),
    true
  );
  assert.equal(
    logic.isFavouriteDuplicate(favs, { mealType: "dinner", items: [{ item: "chapati" }, { item: "yellow dal" }] }),
    false
  );
  assert.match(fixSrc, /Save favourite/);
  assert.match(fixSrc, /Saved/);
  assert.match(checkSrc, /Save favourite/);
  assert.match(checkSrc, /Saved/);
  assert.match(resultSrc, /Save favourite/);
  assert.match(resultSrc, /Saved/);
});

test("Round 6: CheckLogScreen brand follow-up, packet photo, never-blocking Log, trust source, Ate outside, remote=0 typeahead", async () => {
  const logic = await import("../src/photo/checkLogLogic.js");
  const checkSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CheckLogScreen.jsx"), "utf8");
  const questionSrc = fs.readFileSync(path.join(clientRoot, "src/photo/ItemQuestionLine.jsx"), "utf8");
  const cssSrc = fs.readFileSync(path.join(clientRoot, "src/photo/photo.css"), "utf8");

  // Optional Round 6 props present
  for (const prop of [
    "rememberedProducts = []",
    "recentOutsideFoods = []",
    "onRememberProduct",
    "onRecordOutsideFood",
    "onResolveProduct",
    "onPacketPhoto"
  ]) {
    assert.ok(checkSrc.includes(prop), `CheckLogScreen missing prop: ${prop}`);
  }

  // Unified ItemQuestionLine component handles all 3 kinds ("Which ones?", "Not sure. Is it", "How was it made?")
  assert.match(checkSrc, /<ItemQuestionLine/);
  assert.match(questionSrc, /which_brand/);
  assert.match(questionSrc, /which_dish/);
  assert.match(questionSrc, /how_made/);
  assert.match(checkSrc, /searchProductsTypeahead/);
  assert.doesNotMatch(checkSrc, /searchProductsRemote/);
  assert.match(checkSrc, /detectBarcodeInImageFile/);
  assert.match(checkSrc, /formatTrustSourceLabel/);
  assert.match(checkSrc, /Ate outside/);
  assert.match(checkSrc, /Photograph the packet/);
  assert.match(checkSrc, /capture="environment"/);
  assert.match(checkSrc, /needsConfirm/);

  // Primary Log button is NEVER disabled by unanswered questions
  assert.match(
    checkSrc,
    /const primaryDisabled = mode === "draft" && sanitizeCheckLogItems\(draftItems\)\.length === 0;/
  );
  assert.doesNotMatch(checkSrc, /disabled=\{[^}]*openQuestions/);

  // Packaged items arriving from commandRoute with allergensKnown: false or productId/source show allergen note without requiring manual brandResolved
  assert.match(checkSrc, /item\.allergensKnown === false/);
  assert.match(checkSrc, /Boolean\(item\.productId\)/);
  assert.match(checkSrc, /"open-food-facts", "from-packet", "gemini-estimate"/);

  // pendingBrandAllergen confirm dialog renders outside ItemQuestionLine block so packet photos on non-ask rows never hide it
  const askCloseIdx = checkSrc.indexOf("{pendingBrandAllergen && pendingBrandAllergen.index === idx ?");
  const askOpenIdx = checkSrc.indexOf("{activeQuestion ?");
  assert.ok(askOpenIdx > 0 && askCloseIdx > askOpenIdx);
  const between = checkSrc.slice(askOpenIdx, askCloseIdx);
  assert.match(between, /\)\s*:\s*null\}\s*$/);

  // Allergen warning for product with unknown allergens
  const unknownWarn = logic.getAllergenAddWarning(
    { displayName: "Mystery Wafer", allergens: [], allergensKnown: false },
    ["peanut"]
  );
  assert.equal(unknownWarn.warn, true);
  assert.equal(unknownWarn.isUnknown, true);
  assert.match(unknownWarn.message, /Allergens unknown/);

  // createItemFromProduct calculates plain-code nutrition and preserves shapeRecipe
  const created = logic.createItemFromProduct(
    {
      id: "local:42",
      brand: "Maggi",
      displayName: "Maggi",
      per100g: { kcal: 427, protein: 8, carbs: 63.5, fat: 15.7 },
      unit: "packet",
      gramsPerUnit: 70,
      packGrams: 70,
      packSizesG: [35, 70],
      allergens: ["wheat"],
      allergensKnown: true,
      nutritionSource: "open-food-facts",
      shapeRecipe: { baseShape: "noodles" }
    },
    "id-maggi",
    { quantity: 1, unit: "packet" }
  );
  assert.equal(created.grams, 70);
  assert.equal(created.kcal, Math.round(427 * 0.7));
  assert.equal(created.nutritionSource, "open-food-facts");
  assert.deepEqual(created.shapeRecipe, { baseShape: "noodles" });

  // Flat calm CSS tokens (still zero gradients or drop shadows)
  assert.match(cssSrc, /\.pc-check-which\s*\{/);
  assert.doesNotMatch(cssSrc, /linear-gradient|radial-gradient/i);
  assert.doesNotMatch(cssSrc, /box-shadow\s*:(?!\s*none)/i);
});
