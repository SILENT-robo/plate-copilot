import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import { buildProgressModel } from "../src/week/progressLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let HomeView;
let ReportScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ HomeView } = await vite.ssrLoadModule("/src/home/HomeView.jsx"));
  ({ ReportScreen } = await vite.ssrLoadModule("/src/week/ReportScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

const SAMPLE_TARGETS = { kcal: 2400, protein: 82, carbs: 320, fat: 70 };

function makeDishes(count) {
  const base = [
    { dish: "Chapati", unit: "pieces", quantity: 3, grams: 120, kcal: 360, protein: 12, carbs: 63, fat: 5 },
    { dish: "Paneer curry", unit: "katori", quantity: 1, grams: 150, kcal: 280, protein: 12, carbs: 10, fat: 18 },
    { dish: "Yellow dal", unit: "katori", quantity: 1, grams: 150, kcal: 165, protein: 9, carbs: 24, fat: 4 },
    { dish: "Curd", unit: "katori", quantity: 1, grams: 150, kcal: 90, protein: 5, carbs: 7, fat: 4 },
    { dish: "Steamed rice", unit: "katori", quantity: 1, grams: 150, kcal: 195, protein: 4, carbs: 42, fat: 1 },
    { dish: "Mixed veg", unit: "katori", quantity: 1, grams: 150, kcal: 130, protein: 3, carbs: 18, fat: 5 }
  ];
  return base.slice(0, count);
}

function makeHomeProps({ dishCount = 4, isLogged = false, isTomorrow = false } = {}) {
  const items = makeDishes(dishCount);
  const todayKey = "2026-12-28";
  const tomorrowKey = "2026-12-29";
  return {
    selectedDayKey: isTomorrow ? tomorrowKey : todayKey,
    todayKey,
    tomorrowKey,
    activeMealType: isTomorrow ? "breakfast" : "dinner",
    hasMenu: true,
    hasTargets: true,
    targets: SAMPLE_TARGETS,
    menuDay: {
      day: "monday",
      meals: {
        dinner: [...items.map((d) => ({ dish: d.dish, type: "veg" })), { dish: "Gulab jamun", type: "veg" }],
        breakfast: items.map((d) => ({ dish: d.dish, type: "veg" }))
      }
    },
    activePlan: isLogged
      ? null
      : {
          dateKey: isTomorrow ? tomorrowKey : todayKey,
          meals: {
            breakfast: isTomorrow ? items : [],
            lunch: [],
            snacks: [],
            dinner: isTomorrow ? [] : items
          },
          totals: { kcal: 1220, protein: 45, carbs: 164, fat: 37 }
        },
    dayMeals: isLogged
      ? [
          {
            id: "log-1",
            dayKey: todayKey,
            mealType: "dinner",
            items
          }
        ]
      : [],
    dayTotals: isLogged
      ? items.reduce(
          (acc, d) => ({
            kcal: acc.kcal + d.kcal,
            protein: acc.protein + d.protein,
            carbs: acc.carbs + d.carbs,
            fat: acc.fat + d.fat
          }),
          { kcal: 0, protein: 0, carbs: 0, fat: 0 }
        )
      : { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    sameAsLastCandidate: isLogged || isTomorrow ? null : { meal: { id: "prev-1", items }, label: "Same as yesterday" },
    onRepeatLastMeal: isLogged || isTomorrow ? undefined : () => {},
    onSkipMeal: isLogged || isTomorrow ? undefined : () => {},
    onAtePlannedMeal: () => {},
    onAddWaterGlass: () => {},
    onRemoveWaterGlass: () => {}
  };
}

function makeThreeDayMealsForReport() {
  return [
    {
      id: "r1",
      dayKey: "2026-12-26",
      mealType: "breakfast",
      items: [
        { item: "Poha", unit: "katori", quantity: 1, grams: 150, kcal: 240, protein: 5, carbs: 42, fat: 6 },
        { item: "Banana", unit: "pieces", quantity: 1, count: 1, grams: 110, kcal: 99, protein: 1, carbs: 25, fat: 0 }
      ]
    },
    {
      id: "r2",
      dayKey: "2026-12-26",
      mealType: "lunch",
      items: [
        { item: "Chapati", unit: "pieces", quantity: 6, count: 6, grams: 240, gramsPerPiece: 40, kcal: 720, protein: 24, carbs: 126, fat: 10 },
        { item: "Yellow dal", unit: "katori", quantity: 2, grams: 300, kcal: 330, protein: 18, carbs: 48, fat: 8 }
      ]
    },
    {
      id: "r3",
      dayKey: "2026-12-27",
      mealType: "lunch",
      items: [
        { item: "Chapati", unit: "pieces", quantity: 6, count: 6, grams: 240, gramsPerPiece: 40, kcal: 720, protein: 24, carbs: 126, fat: 10 },
        { item: "Steamed rice", unit: "katori", quantity: 2, grams: 300, kcal: 390, protein: 8, carbs: 84, fat: 1 }
      ]
    },
    {
      id: "r4",
      dayKey: "2026-12-28",
      mealType: "dinner",
      items: [
        { item: "Chapati", unit: "pieces", quantity: 5, count: 5, grams: 200, gramsPerPiece: 40, kcal: 600, protein: 20, carbs: 105, fat: 8 },
        { item: "Paneer curry", unit: "katori", quantity: 2, grams: 300, kcal: 560, protein: 24, carbs: 20, fat: 36 }
      ]
    }
  ];
}

// ---------------------------------------------------------------------------
// Fault 1: Home macros always visible outside scrolling list, dense rows, links
// ---------------------------------------------------------------------------

test("Fault 1: HomeView puts tray and macro slot outside scroll region, applies dense class at 4+, and puts links under full-width button", () => {
  for (const scenario of [
    { name: "planned 2 dishes", dishCount: 2, isLogged: false, isTomorrow: false, expectDense: false },
    { name: "planned 4 dishes", dishCount: 4, isLogged: false, isTomorrow: false, expectDense: true },
    { name: "planned 6 dishes", dishCount: 6, isLogged: false, isTomorrow: false, expectDense: true },
    { name: "logged 4 dishes", dishCount: 4, isLogged: true, isTomorrow: false, expectDense: true },
    { name: "tomorrow 4 dishes", dishCount: 4, isLogged: false, isTomorrow: true, expectDense: true }
  ]) {
    const html = renderToStaticMarkup(React.createElement(HomeView, makeHomeProps(scenario)));
    const trayIdx = html.indexOf("pc-home-tray-wrap");
    const scrollIdx = html.indexOf("pc-home-scroll");
    const macroSlotIdx = html.indexOf("pc-home-macro-slot");
    const waterIdx = html.indexOf("pc-home-water-slot");
    const actionsIdx = html.indexOf("pc-home-actions");
    const primaryBlockIdx = html.indexOf("pc-home-primary-block");

    assert.ok(trayIdx > -1, `${scenario.name}: missing tray`);
    assert.ok(scrollIdx > -1, `${scenario.name}: missing scroll region`);
    assert.ok(trayIdx < scrollIdx, `${scenario.name}: tray must be outside and above .pc-home-scroll`);
    assert.ok(macroSlotIdx > scrollIdx, `${scenario.name}: .pc-home-macro-slot must be outside and after .pc-home-scroll`);

    // Ensure macro group is inside .pc-home-macro-slot, not before it
    const macroGroupIdx = html.indexOf("pc-home-macro-group");
    assert.ok(macroGroupIdx > macroSlotIdx, `${scenario.name}: .pc-home-macro-group must live inside .pc-home-macro-slot`);

    if (!scenario.isTomorrow) {
      assert.ok(waterIdx > macroSlotIdx, `${scenario.name}: .pc-home-macro-slot must sit right above .pc-home-water-slot`);
    } else {
      assert.ok(actionsIdx > macroSlotIdx, `${scenario.name}: .pc-home-macro-slot must sit above actions on tomorrow`);
    }

    const hasDense = html.includes("pc-home--dense");
    assert.equal(hasDense, scenario.expectDense, `${scenario.name}: pc-home--dense expected ${scenario.expectDense}`);

    if (!scenario.isLogged && !scenario.isTomorrow) {
      assert.ok(primaryBlockIdx > -1, `${scenario.name}: missing primary block`);
      assert.equal(html.includes("pc-home-ate-row"), false, `${scenario.name}: button must be full width, not inside .pc-home-ate-row`);
      const secondaryIdx = html.indexOf("pc-home-secondary-links");
      assert.ok(secondaryIdx > primaryBlockIdx, `${scenario.name}: secondary links must sit under the primary button`);
      assert.ok(html.indexOf("Same as yesterday") > secondaryIdx, `${scenario.name}: Same as yesterday inside secondary links`);
      assert.ok(html.indexOf("Didn’t eat") > secondaryIdx, `${scenario.name}: Didn't eat inside secondary links`);
    }
  }
});

test("Fault 1 CSS: dense rows <= 40px, tray <= 15% smaller, line 2 hidden at 320x640", () => {
  const homeCss = fs.readFileSync(path.join(clientRoot, "src/home/home.css"), "utf8");

  assert.match(homeCss, /\.pc-home--dense\s*\{[\s\S]*?--pc-row-min-h:\s*(?:[1-3]?\d|40)px/);
  assert.match(homeCss, /\.pc-home--dense\s*\{[\s\S]*?--pc-home-row-min-h:\s*(?:[1-3]?\d|40)px/);

  // Tray shrink <= 15% at 390x844 (default height 234px -> >= 199px)
  const denseTrayMatch = homeCss.match(/\.pc-home--dense\s*\{[\s\S]*?--pc-home-tray-h:\s*(\d+)px/);
  assert.ok(denseTrayMatch, "Expected --pc-home-tray-h inside .pc-home--dense");
  const denseH = Number(denseTrayMatch[1]);
  assert.ok(denseH >= Math.ceil(234 * 0.85) && denseH < 234, `Expected dense tray height between 199 and 233, got ${denseH}`);

  // 320x640 hides line 2 (.pc-home-macro-sub)
  assert.match(
    homeCss,
    /@media\s*\(max-height:\s*660px\),\s*\(max-width:\s*340px\)\s*\{[\s\S]*?\.pc-home-macro-sub\s*\{\s*display:\s*none;/
  );
});

// ---------------------------------------------------------------------------
// Fault 2: Report card has no bar, disclaimer once on yellow, whole stack, clean wrap
// ---------------------------------------------------------------------------

test("Fault 2: ReportScreen has no command bar, one disclaimer on yellow, responsive bread stack, and wrap after protein,", () => {
  const secondarySrc = fs.readFileSync(path.join(clientRoot, "src/app/SecondaryRoutes.jsx"), "utf8");
  const reportBlock = secondarySrc.match(/case\s+"report":[\s\S]*?<ReportScreen[\s\S]*?\/>/)?.[0] || "";
  assert.ok(reportBlock, "Expected ReportScreen in SecondaryRoutes.jsx");
  assert.doesNotMatch(reportBlock, /commandBar=/, "SecondaryRoutes must not pass commandBar to ReportScreen");

  const meals = makeThreeDayMealsForReport();
  const fullHtml = renderToStaticMarkup(
    React.createElement(ReportScreen, {
      meals,
      targets: SAMPLE_TARGETS,
      todayKey: "2026-12-28",
      onClose: () => {}
    })
  );
  assert.doesNotMatch(fullHtml, /pc-command-wrap|Say or type anything/, "Unlocked ReportScreen must not render command bar");
  const fullDisclaimerCount = (fullHtml.match(/Estimates only\. General meal planning, not medical advice\./g) || []).length;
  assert.equal(fullDisclaimerCount, 1, "Unlocked ReportScreen must render disclaimer exactly once");
  assert.match(fullHtml, /class="pc-report-avg-part"[\s\S]*protein,[\s\S]*class="pc-report-avg-part"/, "Averages line must split cleanly after protein,");

  const gatedHtml = renderToStaticMarkup(
    React.createElement(ReportScreen, {
      meals: [],
      targets: SAMPLE_TARGETS,
      todayKey: "2026-12-28",
      onClose: () => {}
    })
  );
  assert.doesNotMatch(gatedHtml, /pc-command-wrap|Say or type anything/, "Gated ReportScreen must not render command bar");
  const gatedDisclaimerCount = (gatedHtml.match(/Estimates only\. General meal planning, not medical advice\./g) || []).length;
  assert.equal(gatedDisclaimerCount, 1, "Gated ReportScreen must render disclaimer exactly once");

  const weekCss = fs.readFileSync(path.join(clientRoot, "src/week/week.css"), "utf8");
  assert.match(weekCss, /\.pc-report-screen\s+\.pc-disclaimer\s*\{[^}]*background:\s*transparent/s);
  assert.match(weekCss, /\.pc-report-screen\s+\.pc-disclaimer\s*\{[^}]*color:\s*var\(--ink\)/s);

  const breadViewSrc = fs.readFileSync(path.join(clientRoot, "src/tray/BreadStackView.jsx"), "utf8");
  assert.match(breadViewSrc, /ResizeObserver/, "BreadStackView must observe container size for responsive framing");
});

// ---------------------------------------------------------------------------
// Fault 3: This week insight follows selected macro (protein advice, others plain fact)
// ---------------------------------------------------------------------------

test("Fault 3: This week insight follows selected macro; protein keeps advice, carbs/fat/kcal show plain fact only", () => {
  const meals = [
    // 3 days where breakfast has lowest protein (10g total), lunch has highest carbs and kcal, dinner has highest fat
    {
      id: "w1",
      dayKey: "2026-12-26",
      mealType: "breakfast",
      items: [{ item: "Poha", kcal: 200, protein: 4, carbs: 36, fat: 4 }]
    },
    {
      id: "w2",
      dayKey: "2026-12-26",
      mealType: "lunch",
      items: [{ item: "Rice and dal", kcal: 1200, protein: 28, carbs: 240, fat: 12 }]
    },
    {
      id: "w3",
      dayKey: "2026-12-26",
      mealType: "dinner",
      items: [{ item: "Paneer curry", kcal: 700, protein: 26, carbs: 24, fat: 50 }]
    },
    {
      id: "w4",
      dayKey: "2026-12-27",
      mealType: "breakfast",
      items: [{ item: "Tea", kcal: 80, protein: 2, carbs: 10, fat: 3 }]
    },
    {
      id: "w5",
      dayKey: "2026-12-27",
      mealType: "lunch",
      items: [{ item: "Chapati", kcal: 900, protein: 26, carbs: 180, fat: 10 }]
    },
    {
      id: "w6",
      dayKey: "2026-12-28",
      mealType: "dinner",
      items: [{ item: "Paneer bhurji", kcal: 650, protein: 28, carbs: 18, fat: 48 }]
    },
    {
      id: "w7",
      dayKey: "2026-12-28",
      mealType: "snacks",
      items: [{ item: "Sprouts chaat", kcal: 160, protein: 12, carbs: 24, fat: 2 }]
    }
  ];

  const proteinModel = buildProgressModel({
    meals,
    targets: SAMPLE_TARGETS,
    profile: { diet: "nonveg" },
    weekMacro: "protein",
    todayKey: "2026-12-28"
  });
  assert.match(proteinModel.week.insight, /lightest slot/i);
  assert.match(proteinModel.week.insight, /Two eggs would fix it/i);

  const carbsModel = buildProgressModel({
    meals,
    targets: SAMPLE_TARGETS,
    profile: { diet: "nonveg" },
    weekMacro: "carbs",
    todayKey: "2026-12-28"
  });
  assert.equal(carbsModel.week.insight, "Most carbs come from lunch.");
  assert.doesNotMatch(carbsModel.week.insight, /fix|egg|would|try|should|lightest/i);

  const fatModel = buildProgressModel({
    meals,
    targets: SAMPLE_TARGETS,
    profile: { diet: "nonveg" },
    weekMacro: "fat",
    todayKey: "2026-12-28"
  });
  assert.equal(fatModel.week.insight, "Most fat comes from dinner.");
  assert.doesNotMatch(fatModel.week.insight, /fix|egg|would|try|should|lightest/i);

  const kcalModel = buildProgressModel({
    meals,
    targets: SAMPLE_TARGETS,
    profile: { diet: "nonveg" },
    weekMacro: "kcal",
    todayKey: "2026-12-28"
  });
  assert.equal(kcalModel.week.insight, "Most calories come from lunch.");
  assert.doesNotMatch(kcalModel.week.insight, /fix|egg|would|try|should|lightest/i);
});
