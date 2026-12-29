import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { getUsualPackSize } from "../../data/packagedSizes.js";
import {
  CATEGORY_PRESETS,
  applyProductToItem,
  getBrandChoicesForFood
} from "../src/lib/brandFollowUp.js";
import {
  buildMealMacroLines,
  buildMealSentence,
  buildDoneSummary
} from "../src/home/homeLogic.js";
import { evaluateProfile } from "../src/onboarding/onboardingHelpers.js";
import {
  buildCheckLogSummary,
  buildCheckLogSummaryParts,
  buildPacketProductFromResponse,
  createItemFromProduct,
  formatCheckLogPortion
} from "../src/photo/checkLogLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let HomeView;
let CheckLogScreen;
let ResultScreen;
let FixScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ HomeView } = await vite.ssrLoadModule("/src/home/HomeView.jsx"));
  ({ CheckLogScreen } = await vite.ssrLoadModule("/src/photo/CheckLogScreen.jsx"));
  ({ ResultScreen } = await vite.ssrLoadModule("/src/photo/ResultScreen.jsx"));
  ({ FixScreen } = await vite.ssrLoadModule("/src/photo/FixScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

// ---------------------------------------------------------------------------
// Item 7: Setup targetSummary lists all 4 macros
// ---------------------------------------------------------------------------

test("Item 7: evaluateProfile targetSummary lists kcal, protein, carbs and fat", () => {
  const res = evaluateProfile({
    age: 20,
    sex: "male",
    weightKg: 68,
    heightCm: 174,
    activity: "walking",
    goal: "maintain",
    diet: "egg"
  });
  assert.equal(res.valid, true);
  assert.ok(res.targets.kcal >= 1500);
  const expectedKcal = res.targets.kcal.toLocaleString("en-IN");
  assert.equal(
    res.targetSummary,
    `About ${expectedKcal}\u00A0kcal, ${res.targets.protein}\u00A0g protein, ${res.targets.carbs}\u00A0g carbs and ${res.targets.fat}\u00A0g fat a day.`
  );

  // Verify BMI < 18.5 guardrail and 1,500 kcal floor remain intact
  const under = evaluateProfile({
    age: 20,
    sex: "male",
    weightKg: 48,
    heightCm: 175,
    activity: "walking",
    goal: "lose",
    diet: "veg"
  });
  assert.equal(under.valid, false);
  assert.equal(under.loseBlocked, true);
});

// ---------------------------------------------------------------------------
// Item 12: Brand unit preservation & Kurkure / savory snack "bar" bug
// ---------------------------------------------------------------------------

test("Item 12: tapping Kurkure on '1 packet (50 g)' chips keeps packet unit/count and takes product pack size (never bar)", () => {
  const chipsPacket = {
    id: "chips-1",
    item: "Chips",
    count: 1,
    quantity: 1,
    unit: "packet",
    portionType: "packet",
    grams: 50,
    packGrams: 50
  };

  // Even if server/OFF wrongly marks Kurkure as unit: "bar"
  const badKurkure = {
    id: "off:kurkure-1",
    brand: "Kurkure",
    displayName: "Kurkure",
    name: "Kurkure Masala Munch",
    unit: "bar",
    gramsPerUnit: 40,
    packGrams: 55,
    packSizesG: [25, 55, 75],
    per100g: { kcal: 551, protein: 6.3, carbs: 56.4, fat: 33.4 },
    nutritionSource: "open-food-facts",
    category: "chips",
    allergens: [],
    allergensKnown: false
  };

  const applied = applyProductToItem(chipsPacket, badKurkure);
  assert.equal(applied.unit, "packet");
  assert.equal(applied.portionType, "packet");
  assert.equal(applied.count, 1);
  assert.equal(applied.quantity, 1);
  assert.equal(applied.grams, 50);
  assert.equal(applied.packGrams, 50);
  assert.equal(applied.kcal, Math.round(551 * 0.50));
  assert.equal(formatCheckLogPortion(applied), "1\u00A0packet (50\u00A0g)");

  // Multiple packets preserved
  const twoPackets = { ...chipsPacket, count: 2, quantity: 2, grams: 100 };
  const appliedTwo = applyProductToItem(twoPackets, badKurkure);
  assert.equal(appliedTwo.unit, "packet");
  assert.equal(appliedTwo.count, 2);
  assert.equal(appliedTwo.grams, 100);
  assert.equal(appliedTwo.packGrams, 50);

  // When base packet has NO size set yet, fixed usual size (50 g) is used for chips
  const noSizePacket = { id: "chips-nosize", item: "Chips", count: 1, quantity: 1, unit: "packet" };
  const appliedNoSize = applyProductToItem(noSizePacket, badKurkure);
  assert.equal(appliedNoSize.unit, "packet");
  assert.equal(appliedNoSize.grams, 50);
  assert.equal(appliedNoSize.packGrams, 50);

  // Even with NO unit on base item or wrong "bar" on base item, chips/Kurkure/crisps/namkeen NEVER become "bar"
  for (const name of ["Chips", "Kurkure", "Potato crisps", "Aloo bhujia namkeen", "Masala mixture"]) {
    const prod = { ...badKurkure, displayName: name, name, category: "" };
    const created = createItemFromProduct(prod, "id-savory");
    assert.notEqual(created.unit, "bar", `${name} must never get unit "bar"`);
    assert.equal(created.unit, "packet", `${name} should get unit "packet"`);

    const fromBarBase = applyProductToItem({ id: "b1", item: name, unit: "bar", count: 1 }, prod);
    assert.notEqual(fromBarBase.unit, "bar", `${name} from bad base must never keep unit "bar"`);
    assert.equal(fromBarBase.unit, "packet", `${name} from bad base should coerce to "packet"`);
  }
});

test("Item 12: EVERY category in CATEGORY_PRESETS preserves user's unit/count and takes product pack size", () => {
  assert.ok(Array.isArray(CATEGORY_PRESETS) && CATEGORY_PRESETS.length >= 6);

  for (const preset of CATEGORY_PRESETS) {
    assert.ok(preset.brands.length > 0, `Preset ${preset.category} has brands`);

    const isSavoryNoBar = /\b(chips|crisps|kurkure|namkeen)\b/i.test(preset.category);
    if (isSavoryNoBar) {
      assert.notEqual(preset.typical.unit, "bar");
    }

    for (const brand of preset.brands) {
      if (isSavoryNoBar) {
        assert.notEqual(brand.unit, "bar", `${preset.category}/${brand.displayName} must never be "bar"`);
      }

      // 1) User starts with the preset's typical unit & count = 1
      const base1 = {
        id: `test-${preset.category}`,
        item: preset.typical.displayName,
        unit: preset.typical.unit,
        count: 1,
        quantity: 1,
        grams: preset.typical.gramsPerUnit
      };
      const res1 = applyProductToItem(base1, brand);
      assert.equal(res1.unit, preset.typical.unit, `${preset.category}/${brand.displayName} keeps unit ${preset.typical.unit}`);
      assert.equal(res1.count, 1, `${preset.category}/${brand.displayName} keeps count 1`);

      // 2) User starts with count = 2
      const base2 = { ...base1, count: 2, quantity: 2, grams: preset.typical.gramsPerUnit * 2 };
      const res2 = applyProductToItem(base2, brand);
      assert.equal(res2.unit, preset.typical.unit, `${preset.category}/${brand.displayName} keeps unit with count 2`);
      assert.equal(res2.count, 2, `${preset.category}/${brand.displayName} keeps count 2`);
      assert.equal(
        res2.grams,
        Math.round(res1.grams * 2 * 10) / 10,
        `${preset.category}/${brand.displayName} scales grams linearly`
      );

      // 3) User explicitly starts with "1 packet" (50 g) -> stays "packet" and keeps existing line size
      const basePacket = {
        id: `pkt-${preset.category}`,
        item: preset.typical.displayName,
        unit: "packet",
        count: 1,
        quantity: 1,
        grams: 50
      };
      const resPacket = applyProductToItem(basePacket, brand);
      assert.equal(resPacket.unit, "packet", `${preset.category}/${brand.displayName} keeps packet unit`);
      assert.equal(resPacket.count, 1, `${preset.category}/${brand.displayName} keeps packet count`);
      assert.equal(resPacket.grams, 50, `${preset.category}/${brand.displayName} keeps existing 50 g packet size`);

      // 3b) When base packet has NO size set yet -> falls back to brand's packGrams
      const basePacketNoSize = {
        id: `pkt-nosize-${preset.category}`,
        item: preset.typical.displayName,
        unit: "packet",
        count: 1,
        quantity: 1
      };
      const resPacketNoSize = applyProductToItem(basePacketNoSize, brand);
      assert.equal(resPacketNoSize.unit, "packet", `${preset.category}/${brand.displayName} keeps packet unit (no size)`);
      assert.equal(resPacketNoSize.count, 1, `${preset.category}/${brand.displayName} keeps packet count (no size)`);
      if (typeof brand.packGrams === "number" && brand.packGrams > 0) {
        const expectedNoSizeGrams = getUsualPackSize(brand, { unit: "packet" }) ?? brand.packGrams;
        assert.equal(
          resPacketNoSize.grams,
          expectedNoSizeGrams,
          `${preset.category}/${brand.displayName} takes usual pack size ${expectedNoSizeGrams} when line has no size`
        );
      }

      // 4) Even if a product from network had wrong unit: "bar" for non-bar categories, user's unit wins
      if (preset.category !== "chocolate" && preset.category !== "protein bar") {
        const wrongBarBrand = { ...brand, unit: "bar" };
        const resWrong = applyProductToItem(base1, wrongBarBrand);
        assert.equal(
          resWrong.unit,
          preset.typical.unit,
          `${preset.category}/${brand.displayName} ignores wrong product unit "bar"`
        );
      }
    }
  }

  // Verify getBrandChoicesForFood for "chips" returns Kurkure with packet unit
  const { choices } = getBrandChoicesForFood("chips");
  const kurkure = choices.find((c) => /kurkure/i.test(c.displayName || c.name));
  assert.ok(kurkure, "Kurkure should appear in chips choices");
  assert.equal(kurkure.unit, "packet");
  const appliedPresetKurkure = applyProductToItem(
    { id: "chips-preset", item: "Chips", count: 1, quantity: 1, unit: "packet", grams: 50 },
    kurkure
  );
  assert.equal(formatCheckLogPortion(appliedPresetKurkure), "1\u00A0packet (50\u00A0g)");
});

test("Item 9 helper safety: applyProductToItem and buildPacketProductFromResponse keep null macros for from-packet", () => {
  const existing = {
    id: "p1",
    item: "Chips",
    unit: "packet",
    count: 1,
    grams: 50,
    kcal: 268,
    protein: 3.3,
    carbs: 26,
    fat: 16.5,
    nutritionSource: "typical-value"
  };

  const packetProduct = buildPacketProductFromResponse(
    {
      nutritionTable: {
        productName: "Mystery Chips",
        basis: "per_100g",
        kcal: 520,
        protein: 6,
        carbs: null,
        fat: null
      }
    },
    existing
  );
  assert.equal(packetProduct.per100g.carbs, null);
  assert.equal(packetProduct.per100g.fat, null);

  const applied = applyProductToItem(existing, packetProduct);
  assert.equal(applied.kcal, 260);
  assert.equal(applied.protein, 3);
  assert.equal(applied.carbs, null, "Must never fall back to typical-value carbs for from-packet");
  assert.equal(applied.fat, null, "Must never fall back to typical-value fat for from-packet");
});

// ---------------------------------------------------------------------------
// Item 13: "Photograph the packet" moved to FIRST under "+ Add an item" search box
// ---------------------------------------------------------------------------

test("Item 13: CheckLogScreen places 'Photograph the packet' FIRST right under the search box as one small underlined line", () => {
  const checkSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CheckLogScreen.jsx"), "utf8");
  const cssSrc = fs.readFileSync(path.join(clientRoot, "src/photo/photo.css"), "utf8");

  const addRegionIdx = checkSrc.indexOf('aria-label="Add an item"');
  assert.ok(addRegionIdx > 0, "Expected Add an item region");
  const addSection = checkSrc.slice(addRegionIdx, addRegionIdx + 4500);

  const searchFormEndIdx = addSection.indexOf("</form>");
  const photoPacketIdx = addSection.indexOf("Photograph the packet");
  const matchListIdx = addSection.indexOf("pc-check-match-list");
  const ateOutsideIdx = addSection.indexOf("Ate outside");

  assert.ok(searchFormEndIdx > 0, "Expected search form in Add an item");
  assert.ok(photoPacketIdx > searchFormEndIdx, "Photograph the packet must appear right AFTER search form");
  assert.ok(matchListIdx > photoPacketIdx, "Photograph the packet must appear BEFORE the match list");
  assert.ok(ateOutsideIdx > photoPacketIdx, "Photograph the packet must appear BEFORE Ate outside");

  // Styled as one small underlined line (no heavy box/card)
  assert.match(checkSrc, /pc-check-add-packet-link/);
  assert.match(cssSrc, /\.pc-check-add-packet-link\s*\{[^}]*text-decoration:\s*underline/s);
  assert.match(cssSrc, /\.pc-check-add-packet-link\s*\{[^}]*background:\s*transparent/s);
});

// ---------------------------------------------------------------------------
// Item 1: Home 2 lines, over-target, compact 320px + aria-label, Tomorrow, missingMacrosNotice
// ---------------------------------------------------------------------------

test("Item 1: HomeView renders 2 macro lines, over-target line, compact 320px spans with full aria-label, Tomorrow 4 macros, and missingMacrosNotice", () => {
  const targets = { kcal: 2680, protein: 82, carbs: 408, fat: 80 };
  const mealItems = [
    { item: "Chapati", grams: 120, kcal: 360, protein: 12, carbs: 64, fat: 6 },
    { item: "Paneer", grams: 150, kcal: 540, protein: 22, carbs: 116, fat: 36 }
  ];

  // Under target (planned meal preview, 0 logged so far -> logged-only Left today: 82/408/80)
  const underLines = buildMealMacroLines({
    mealType: "dinner",
    isLogged: false,
    mealItems,
    dayMeals: [],
    targets,
    hasMenu: true
  });
  assert.equal(underLines.line1, "34\u00A0g protein, 180\u00A0g carbs, 42\u00A0g fat");
  assert.equal(underLines.line1Compact, "P 34\u00A0g, C 180\u00A0g, F 42\u00A0g");
  assert.equal(underLines.line2, "Left today: 82\u00A0g protein, 408\u00A0g carbs, 80\u00A0g fat");
  assert.equal(underLines.line2Compact, "Left: P 82\u00A0g, C 408\u00A0g, F 80\u00A0g");
  assert.equal(underLines.isOverTarget, false);

  // Over target (when any of protein/carbs/fat > target)
  const overLines = buildMealMacroLines({
    mealType: "dinner",
    isLogged: true,
    mealItems,
    dayTotals: { kcal: 2430, protein: 95, carbs: 310, fat: 90 },
    targets,
    hasMenu: true
  });
  assert.equal(overLines.isOverTarget, true);
  assert.equal(
    overLines.line2,
    "Today: 95 of 82\u00A0g protein, 310 of 408\u00A0g carbs, 90 of 80\u00A0g fat"
  );
  assert.equal(
    overLines.line2Compact,
    "Today: P 95/82\u00A0g, C 310/408\u00A0g, F 90/80\u00A0g"
  );

  // Tomorrow / future day shows all 4 macros
  const tomorrowLines = buildMealMacroLines({
    isTomorrow: true,
    isFutureDay: true,
    tomorrowTotals: { kcal: 2772, protein: 104, carbs: 380, fat: 82 },
    hasMenu: true
  });
  assert.equal(
    tomorrowLines.line1,
    "2,772\u00A0kcal, 104\u00A0g protein, 380\u00A0g carbs, 82\u00A0g fat"
  );
  assert.equal(tomorrowLines.line2, "");

  // SSR HomeView checks aria-label + compact spans + over-target + unknown legacy dish notice
  const homeHtml = renderToStaticMarkup(
    React.createElement(HomeView, {
      selectedDayKey: "2026-12-28",
      todayKey: "2026-12-28",
      tomorrowKey: "2026-12-29",
      activeMealType: "dinner",
      hasMenu: true,
      hasTargets: true,
      targets,
      dayMeals: [
        {
          id: "m1",
          mealType: "dinner",
          items: [
            { item: "Mystery hostel item", kcal: 250, protein: 10, carbs: null, fat: null }
          ]
        }
      ],
      dayTotals: { kcal: 250, protein: 10, carbs: 0, fat: 0 }
    })
  );
  assert.ok(homeHtml.includes('aria-label="10\u00A0g protein, 0\u00A0g carbs, 0\u00A0g fat"'));
  assert.ok(homeHtml.includes("P 10\u00A0g, C 0\u00A0g, F 0\u00A0g"));
  assert.ok(homeHtml.includes("carbs and fat not known for 1 food"));

  // Check CSS media query scopes compact mode strictly to max-width: 340px
  const homeCss = fs.readFileSync(path.join(clientRoot, "src/home/home.css"), "utf8");
  assert.match(homeCss, /@media\s*\(max-width:\s*340px\)\s*\{[\s\S]*?\.pc-macro-full\s*\{\s*display:\s*none;/);
  assert.match(homeCss, /@media\s*\(max-width:\s*340px\)\s*\{[\s\S]*?\.pc-macro-compact\s*\{\s*display:\s*inline;/);

  // Removed praise never appears in buildMealSentence or buildDoneSummary
  const s = buildMealSentence({
    mealType: "dinner",
    isLogged: false,
    mealItems,
    dayTotals: { kcal: 1500, protein: 50, carbs: 200, fat: 40 },
    targets,
    hasMenu: true
  });
  assert.doesNotMatch(s, /finishes today['’]s target|protein done for today/i);
  const done = buildDoneSummary({ dayTotals: { kcal: 2680, protein: 82, carbs: 408, fat: 80 }, targets });
  assert.ok(done.includes("2,680\u00A0kcal, 82\u00A0g protein, 408\u00A0g carbs, 80\u00A0g fat"));
});

// ---------------------------------------------------------------------------
// Item 2: Check, Result, Fix screens show kcal lg + macro line + packet missing note + legacy notice
// ---------------------------------------------------------------------------

test("Item 2: CheckLogScreen, ResultScreen, and FixScreen show kcal lg, macro line, 'not on the packet', and missingMacrosNotice", () => {
  const items = [
    {
      id: "pkt-1",
      item: "Test Chips",
      unit: "packet",
      count: 1,
      grams: 50,
      kcal: 260,
      protein: 3,
      carbs: null,
      fat: null,
      nutritionSource: "from-packet",
      missingMacros: ["carbs", "fat"]
    },
    {
      id: "meal-1",
      item: "Chapati",
      unit: "pieces",
      count: 2,
      grams: 80,
      kcal: 240,
      protein: 8,
      carbs: 42,
      fat: 3.5,
      per100g: { kcal: 300, protein: 10, carbs: 52.5, fat: 4.4 },
      nutritionSource: "typical-value"
    }
  ];

  const parts = buildCheckLogSummaryParts({ items });
  assert.equal(parts.kcalLine, "500\u00A0kcal");
  assert.equal(parts.macroLine, "11\u00A0g protein, 42\u00A0g carbs, 4\u00A0g fat");
  assert.equal(parts.missingMacrosNotice, "carbs and fat not known for 1 food");

  const summary = buildCheckLogSummary({ items });
  assert.doesNotMatch(summary, /finishes today['’]s target|protein done for today/i);

  const checkHtml = renderToStaticMarkup(
    React.createElement(CheckLogScreen, {
      mode: "draft",
      source: "photo",
      mealType: "lunch",
      items,
      dayTotals: { kcal: 2000, protein: 90, carbs: 300, fat: 70 },
      targets: { kcal: 2400, protein: 82, carbs: 300, fat: 70 }
    })
  );
  assert.ok(checkHtml.includes("500\u00A0kcal"));
  assert.ok(checkHtml.includes("11\u00A0g protein, 42\u00A0g carbs, 4\u00A0g fat"));
  assert.ok(checkHtml.includes("Carbs and fat: not on the packet"));
  assert.ok(checkHtml.includes("carbs and fat not known for 1 food"));
  assert.doesNotMatch(checkHtml, /protein done for today|finishes today['’]s target/i);

  const resultHtml = renderToStaticMarkup(
    React.createElement(ResultScreen, {
      mealType: "lunch",
      loggedMeal: { id: "m-1", mealType: "lunch", items },
      dayTotals: { kcal: 2500, protein: 101, carbs: 342, fat: 74 },
      targets: { kcal: 2400, protein: 82, carbs: 300, fat: 70 }
    })
  );
  assert.ok(resultHtml.includes("500\u00A0kcal"));
  assert.ok(resultHtml.includes("11\u00A0g protein, 42\u00A0g carbs, 4\u00A0g fat"));
  assert.ok(resultHtml.includes("Carbs and fat: not on the packet"));
  assert.ok(resultHtml.includes("carbs and fat not known for 1 food"));
  assert.doesNotMatch(resultHtml, /protein done for today|finishes today['’]s target/i);

  const fixHtml = renderToStaticMarkup(
    React.createElement(FixScreen, {
      mealType: "lunch",
      loggedMeal: { id: "m-1", mealType: "lunch", items },
      initialSelectedIndex: 0
    })
  );
  assert.ok(fixHtml.includes("260\u00A0kcal"));
  assert.ok(fixHtml.includes("3\u00A0g P"));
  assert.ok(fixHtml.includes("Carbs and fat: not on the packet"));
});

// ---------------------------------------------------------------------------
// Item 11: Audit wiring (weekMacro prop & banned copy check)
// ---------------------------------------------------------------------------

test("Item 11: App.jsx & SecondaryRoutes.jsx wire weekMacro to WeekScreen and zero banned praise exists in owned files", () => {
  const appSrc = fs.readFileSync(path.join(clientRoot, "src/App.jsx"), "utf8");
  const routerSrc = fs.readFileSync(path.join(clientRoot, "src/app/SecondaryRoutes.jsx"), "utf8");

  assert.match(appSrc, /weekMacro=\{appState\.weekMacro \|\| "protein"\}/);
  assert.match(appSrc, /onChangeWeekMacro=\{handleChangeWeekMacro\}/);
  assert.match(routerSrc, /<WeekScreen[\s\S]*weekMacro=\{weekMacro\}[\s\S]*onChangeWeekMacro=\{onChangeWeekMacro\}/);

  const ownedSourceFiles = [
    "src/home/homeLogic.js",
    "src/home/homeSwap.js",
    "src/home/HomeView.jsx",
    "src/photo/checkLogLogic.js",
    "src/photo/CheckLogScreen.jsx",
    "src/photo/ResultScreen.jsx",
    "src/photo/FixScreen.jsx",
    "src/lib/brandFollowUp.js",
    "src/onboarding/onboardingHelpers.js",
    "src/onboarding/SentenceProfileForm.jsx",
    "src/onboarding/YouOnboardingScreen.jsx",
    "src/pages/YouTargetsScreen.jsx",
    "src/pages/pagesHelpers.js",
    "src/pages/FavouritesScreen.jsx",
    "src/pages/CanteenScreen.jsx",
    "src/pages/MoreScreen.jsx",
    "src/lib/targets.js",
    "src/App.jsx",
    "src/app/AppRouter.jsx",
    "src/app/SecondaryRoutes.jsx",
    "src/app/deferredActions.js"
  ];

  for (const rel of ownedSourceFiles) {
    const src = fs.readFileSync(path.join(clientRoot, rel), "utf8");
    assert.doesNotMatch(
      src,
      /that finishes today['’]s target|that['’]s your protein done for today/i,
      `Banned phrase found in ${rel}`
    );
  }
});
