import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { computeRemainingTarget, calculateMealTotals } from "../src/lib/nutrition.js";
import { buildMealSentence, buildDoneSummary } from "../src/home/homeLogic.js";
import { executeReadTool } from "../src/agent/readTools.js";
import { buildCodeAnswer } from "../src/agent/answerBuilder.js";
import { buildProgressModel } from "../src/week/progressLogic.js";
import { buildCheckLogSummary } from "../src/photo/checkLogLogic.js";
import { computeMessReportCard } from "../src/lib/messReportCard.js";
import { formatCanteenRowValue } from "../src/pages/pagesHelpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

test("Point 7: Mess menu & shared page CSS prevent horizontal scroll at 390, 360, and 320 px with long dish names", () => {
  const pagesCss = fs.readFileSync(path.join(clientRoot, "src/pages/pages.css"), "utf8");
  const uiCss = fs.readFileSync(path.join(clientRoot, "src/ui/ui.css"), "utf8");
  const photoCss = fs.readFileSync(path.join(clientRoot, "src/photo/photo.css"), "utf8");
  const weekCss = fs.readFileSync(path.join(clientRoot, "src/week/week.css"), "utf8");
  const globalCss = fs.readFileSync(path.join(clientRoot, "src/styles/global.css"), "utf8");

  // No negative right margin on Mess menu "+ Add dish" button
  const addBtnBlock = pagesCss.match(/\.pc-menu-add-btn\s*\{([^}]*)\}/)?.[1] || "";
  assert.match(addBtnBlock, /margin:\s*-10px\s+0;/, "Add dish keeps vertical tap margin with 0 horizontal margin");
  assert.doesNotMatch(addBtnBlock, /margin:\s*[^;\s]+\s+-\d+px/, "Add dish must not have negative horizontal margin");
  assert.doesNotMatch(addBtnBlock, /margin-right:\s*-/, "Add dish must not have negative right margin");
  assert.match(addBtnBlock, /white-space:\s*nowrap/);
  assert.match(addBtnBlock, /flex:\s*none/);

  // Long dish names wrap cleanly inside viewport
  const dishBtnBlock = pagesCss.match(/\.pc-menu-dish-btn\s*\{([^}]*)\}/)?.[1] || "";
  assert.match(dishBtnBlock, /overflow-wrap:\s*anywhere/);
  assert.match(dishBtnBlock, /max-width:\s*100%/);

  // Shared body and scroll containers clip sideways overflow
  assert.match(globalCss, /overflow-x:\s*hidden/);
  const bodyBlock = uiCss.match(/\.pc-body\s*\{([^}]*)\}/)?.[1] || "";
  assert.match(bodyBlock, /overflow-x:\s*hidden/);
  assert.match(bodyBlock, /max-width:\s*100%/);

  // Choice buttons on Check screen wrap cleanly instead of nowrap overflow
  const whichBtnBlock = photoCss.match(/\.pc-check-which-btn\s*\{([^}]*)\}/)?.[1] || "";
  assert.match(whichBtnBlock, /white-space:\s*normal/);
  assert.match(whichBtnBlock, /overflow-wrap:\s*anywhere/);

  // Report visual stays contained inside 320px width
  const reportVisBlock = weekCss.match(/\.pc-report-visual\s*\{([^}]*)\}/)?.[1] || "";
  assert.match(reportVisBlock, /overflow:\s*hidden/);
  assert.match(reportVisBlock, /max-width:\s*100%/);
});

test("Point 8: CameraScreen has underlined 'Type it instead' opening bar for the same meal and day", () => {
  const camSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CameraScreen.jsx"), "utf8");
  const flowSrc = fs.readFileSync(path.join(clientRoot, "src/photo/PhotoFlow.jsx"), "utf8");
  const appSrc = fs.readFileSync(path.join(clientRoot, "src/App.jsx"), "utf8");
  const photoCss = fs.readFileSync(path.join(clientRoot, "src/photo/photo.css"), "utf8");

  assert.match(camSrc, /Type it instead/);
  assert.match(camSrc, /onTypeInstead/);
  assert.match(camSrc, /dayKey:\s*targetDayKey \|\| todayKey/);
  assert.match(camSrc, /mealType:\s*localMealType/);
  assert.match(flowSrc, /onTypeInstead=\{onTypeInstead\}/);
  assert.match(appSrc, /onTypeInstead=\{\(\{ mealType: camMeal, dayKey: camDay \}\)/);
  assert.match(photoCss, /\.pc-camera-type-instead\s*\{[^}]*text-decoration:\s*underline/s);
  assert.match(photoCss, /\.pc-camera-type-instead\s*\{[^}]*min-height:\s*44px/s);
});

test("Point 9: Home top bar has 44px underlined Tomorrow/Today toggle fitting beside Progress & menu icon at 320px", () => {
  const homeSrc = fs.readFileSync(path.join(clientRoot, "src/home/HomeView.jsx"), "utf8");
  const homeCss = fs.readFileSync(path.join(clientRoot, "src/home/home.css"), "utf8");

  assert.match(homeSrc, /pc-home-day-toggle-btn/);
  assert.match(homeSrc, /isNotToday \? "Today" : "Tomorrow"/);
  assert.match(homeCss, /\.pc-home-day-toggle-btn\s*\{[^}]*min-height:\s*44px/s);
  assert.match(homeCss, /\.pc-home-day-toggle-btn\s*\{[^}]*text-decoration:\s*underline/s);
  assert.match(homeCss, /@media \(max-width:\s*359px\)/);
  assert.match(homeCss, /\.pc-home-progress-short\s*\{\s*display:\s*inline;\s*\}/);
});

test("Point 10: Canteen prices in MoreScreen, dotted underline on Check screen, DayScreen disclaimer once, hidden sample untouched", () => {
  const moreSrc = fs.readFileSync(path.join(clientRoot, "src/pages/MoreScreen.jsx"), "utf8");
  const routerSrc = fs.readFileSync(path.join(clientRoot, "src/app/SecondaryRoutes.jsx"), "utf8");
  const checkSrc = fs.readFileSync(path.join(clientRoot, "src/photo/CheckLogScreen.jsx"), "utf8");
  const photoCss = fs.readFileSync(path.join(clientRoot, "src/photo/photo.css"), "utf8");
  const daySrc = fs.readFileSync(path.join(clientRoot, "src/week/DayScreen.jsx"), "utf8");
  const menuAskSrc = fs.readFileSync(path.join(clientRoot, "src/onboarding/MenuAskScreen.jsx"), "utf8");

  assert.match(moreSrc, /id:\s*"canteen"/);
  assert.match(moreSrc, /label:\s*"Canteen prices"/);
  assert.match(routerSrc, /onOpenCanteen=\{\(\) => pushPage\("canteen"\)\}/);
  assert.equal(formatCanteenRowValue(null), "Not added");
  assert.equal(formatCanteenRowValue({ items: [{ id: "1" }] }), "1 item");
  assert.equal(formatCanteenRowValue({ items: [{ id: "1" }, { id: "2" }] }), "2 items");

  assert.match(checkSrc, /pc-check-row-name-tappable/);
  assert.match(photoCss, /\.pc-check-row-name-tappable\s*\{[^}]*dotted/s);

  const dayDisclaimers = daySrc.match(/<Disclaimer\s*\/>/g) || [];
  assert.equal(dayDisclaimers.length, 1);
  assert.match(daySrc, /\{!commandBar\s*&&\s*<Disclaimer\s*\/>\}/);

  // Hidden "Try a sample" remains gated by isSampleVisible
  assert.match(menuAskSrc, /\{isSampleVisible\s*&&/);
});

test("Point 11: Home, Bar, Progress, Check screen, and Report card all show identical 18 g left for 63.5 g logged of 82 g", () => {
  const todayKey = "2026-12-28";
  const targets = { kcal: 2500, protein: 82, carbs: 300, fat: 70 };
  const meals = [
    {
      id: "m1",
      dayKey: todayKey,
      mealType: "lunch",
      timestamp: Date.parse("2026-12-28T13:00:00Z"),
      items: [{ id: "i1", item: "Dal & Paneer", kcal: 1500, protein: 63.5, carbs: 180, fat: 40 }]
    }
  ];

  // Shared helper
  const totals = calculateMealTotals(meals[0].items);
  assert.equal(totals.protein, 64, "Shown eaten protein rounds 63.5 -> 64 g");
  assert.equal(computeRemainingTarget(82, 63.5), 18, "82 - round(63.5) = 18 g");

  // 1. Home
  const homeLine = buildMealSentence({
    mealType: "lunch",
    isLogged: true,
    mealItems: meals[0].items,
    dayTotals: totals,
    targets
  });
  assert.match(homeLine, /18\u00A0g protein/);
  assert.match(homeLine, /Left today: 18\u00A0g protein/);

  const doneLine = buildDoneSummary({ dayTotals: totals, targets });
  assert.match(doneLine, /Left today: 18\u00A0g protein/);

  // 2. Bar (readTools + answerBuilder)
  const toolLeft = executeReadTool("get_targets_left", { day: "today" }, { meals, targets }, { todayKey });
  assert.equal(toolLeft.eatenProtein, 64);
  assert.equal(toolLeft.leftProtein, 18);

  const barAns = buildCodeAnswer({ type: "what_is_left", args: {} }, { dayMeals: meals, targets, todayKey });
  assert.match(barAns.heading, /18\u00A0g protein/);

  // 3. Progress
  const progressModel = buildProgressModel({ meals, targets, todayKey });
  assert.equal(progressModel.today.totals.protein, 64);
  assert.equal(progressModel.today.remaining.protein, 18);

  // 4. Check screen (e.g. adding 18 g more hits 82 g target exactly; no removed praise phrase)
  const checkMsg = buildCheckLogSummary({
    items: [{ id: "i2", item: "Egg", kcal: 200, protein: 18, carbs: 1, fat: 14 }],
    dayTotals: totals,
    targets,
    mode: "draft"
  });
  assert.equal(checkMsg, "200\u00A0kcal. 18\u00A0g protein, 1\u00A0g carbs, 14\u00A0g fat.");
  assert.doesNotMatch(checkMsg, /done for today|finishes today['’]s target/i);

  // 5. Report card
  const rc = computeMessReportCard({ meals, targets, todayKey });
  const todayRc = rc.days.find((d) => d.dayKey === todayKey);
  assert.equal(todayRc.protein, 64);
  assert.equal(todayRc.proteinLeftG, 18);
});

test("Point 12: Your progress places Report card inside page after This week, not fixed in footer; disclaimer once", () => {
  const weekSrc = fs.readFileSync(path.join(clientRoot, "src/week/WeekScreen.jsx"), "utf8");

  const weekSectionEnd = weekSrc.indexOf("</section>", weekSrc.indexOf('id="progress-week"'));
  const reportBtnIdx = weekSrc.indexOf("onClick={onOpenReport}");
  const footerIdx = weekSrc.indexOf('<footer className="pc-footer pc-progress-footer">');

  assert.ok(weekSectionEnd > 0);
  assert.ok(reportBtnIdx > weekSectionEnd, "Report card must appear AFTER This week section");
  assert.ok(reportBtnIdx < footerIdx, "Report card must be inside scrollable page body, NOT inside fixed footer");

  const footerSlice = weekSrc.slice(footerIdx);
  assert.doesNotMatch(footerSlice, /Report card/);
  assert.match(footerSlice, /\{commandBar\}/);
  assert.match(footerSlice, /\{!commandBar\s*&&\s*<Disclaimer\s*\/>\}/);
});
