import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addWaterToDate,
  DEFAULT_WATER_GOAL_ML,
  formatWaterOfGoal,
  formatWaterTotal,
  getWaterForDay,
  getWaterGoalForDay,
  MAX_WATER_ML,
  removeWaterGlassFromDate,
  setWaterForDay,
  undoWaterFromDate,
  WATER_BOTTLE_ML,
  WATER_GLASS_ML
} from "../src/lib/water.js";
import {
  buildQuarterLitreMarks,
  buildWaterLineAriaLabel,
  clientYToGlassFill,
  clientYToWaterMl,
  computeFillRatio,
  computeGlassMaxMl,
  computeTumblerLiquidDimensions,
  formatSpokenWaterValue,
  getTumblerInnerRadiusAtY,
  snapWaterMl,
  stepWaterMl,
  TUMBLER_INNER_BOTTOM_R,
  TUMBLER_INNER_BOTTOM_Y,
  TUMBLER_INNER_TOP_R,
  TUMBLER_INNER_TOP_Y,
  WATER_GLASS_COLORS,
  WATER_STEP_ML
} from "../src/water/waterGlassLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("water constants and total formatting stay intact", () => {
  assert.equal(WATER_GLASS_ML, 250);
  assert.equal(WATER_BOTTLE_ML, 1000);
  assert.equal(DEFAULT_WATER_GOAL_ML, 2500);
  assert.equal(WATER_STEP_ML, 250);

  assert.equal(formatWaterTotal(0), "0 ml");
  assert.equal(formatWaterTotal(250), "250 ml");
  assert.equal(formatWaterTotal(750), "750 ml");
  assert.equal(formatWaterTotal(1000), "1 L");
  assert.equal(formatWaterTotal(1250), "1.25 L");
  assert.equal(formatWaterTotal(2500), "2.5 L");
});

test("formatWaterOfGoal strips trailing zeros and keeps up to 2 decimal places", () => {
  assert.equal(formatWaterOfGoal(0), "0 of 2.5 L");
  assert.equal(formatWaterOfGoal(-200, 2500), "0 of 2.5 L");
  assert.equal(formatWaterOfGoal(250, 2500), "0.25 of 2.5 L");
  assert.equal(formatWaterOfGoal(500, 2500), "0.5 of 2.5 L");
  assert.equal(formatWaterOfGoal(1000, 2500), "1 of 2.5 L");
  assert.equal(formatWaterOfGoal(1250, 2500), "1.25 of 2.5 L");
  assert.equal(formatWaterOfGoal(2500, 2500), "2.5 of 2.5 L");
  assert.equal(formatWaterOfGoal(3000, 3000), "3 of 3 L");
  assert.equal(formatWaterOfGoal(NaN, NaN), "0 of 2.5 L");
});

test("getWaterGoalForDay, setWaterForDay, and removeWaterGlassFromDate preserve goalMl and bounds", () => {
  const dayKey = "2026-12-28";
  assert.equal(getWaterGoalForDay(null, dayKey), DEFAULT_WATER_GOAL_ML);
  assert.equal(getWaterGoalForDay({}, dayKey), DEFAULT_WATER_GOAL_ML);
  assert.equal(getWaterGoalForDay({ [dayKey]: { ml: 500, goalMl: -10 } }, dayKey), DEFAULT_WATER_GOAL_ML);
  assert.equal(getWaterGoalForDay({ [dayKey]: { ml: 500, goalMl: 3000 } }, dayKey), 3000);

  let map = { [dayKey]: { ml: 500, goalMl: 3000 }, "2026-12-27": { ml: 750, goalMl: 2500 } };

  // Set exact value preserves custom goalMl and other dates
  map = setWaterForDay(map, dayKey, 1250);
  assert.equal(getWaterForDay(map, dayKey), 1250);
  assert.equal(getWaterGoalForDay(map, dayKey), 3000);
  assert.equal(getWaterForDay(map, "2026-12-27"), 750);

  // Clamping high and low
  map = setWaterForDay(map, dayKey, 99999);
  assert.equal(getWaterForDay(map, dayKey), MAX_WATER_ML);
  assert.equal(getWaterGoalForDay(map, dayKey), 3000);

  map = setWaterForDay(map, dayKey, -500);
  assert.equal(getWaterForDay(map, dayKey), 0);
  assert.equal(getWaterGoalForDay(map, dayKey), 3000);

  // Invalid values leave map untouched
  const unchanged = setWaterForDay(map, dayKey, Number.NaN);
  assert.equal(unchanged, map);

  // removeWaterGlassFromDate subtracts 250 ml down to 0
  map = setWaterForDay(map, dayKey, 500);
  map = removeWaterGlassFromDate(map, dayKey);
  assert.equal(getWaterForDay(map, dayKey), 250);
  assert.equal(getWaterGoalForDay(map, dayKey), 3000);

  map = removeWaterGlassFromDate(map, dayKey);
  assert.equal(getWaterForDay(map, dayKey), 0);

  map = removeWaterGlassFromDate(map, dayKey);
  assert.equal(getWaterForDay(map, dayKey), 0);
});

test("addWaterToDate and undoWaterFromDate add glass, bottle, and undo cleanly without going below 0", () => {
  const dayKey = "2026-12-28";
  let map = { "2026-12-27": { ml: 500, goalMl: 2500 } };

  assert.equal(getWaterForDay(map, dayKey), 0);

  map = addWaterToDate(map, dayKey, WATER_GLASS_ML);
  assert.equal(getWaterForDay(map, dayKey), 250);
  assert.equal(getWaterForDay(map, "2026-12-27"), 500);

  map = addWaterToDate(map, dayKey, WATER_BOTTLE_ML);
  assert.equal(getWaterForDay(map, dayKey), 1250);
  assert.equal(formatWaterTotal(getWaterForDay(map, dayKey)), "1.25 L");

  map = undoWaterFromDate(map, dayKey, WATER_BOTTLE_ML);
  assert.equal(getWaterForDay(map, dayKey), 250);

  map = undoWaterFromDate(map, dayKey, WATER_GLASS_ML);
  assert.equal(getWaterForDay(map, dayKey), 0);

  map = undoWaterFromDate(map, dayKey, WATER_GLASS_ML);
  assert.equal(getWaterForDay(map, dayKey), 0);
});

test("addWaterToDate respects MAX_WATER_ML cap", () => {
  let map = {};
  for (let i = 0; i < 15; i += 1) {
    map = addWaterToDate(map, "2026-12-28", WATER_BOTTLE_ML);
  }
  assert.equal(getWaterForDay(map, "2026-12-28"), MAX_WATER_ML);
});

test("waterGlassLogic snapping, stepping, and max scale math", () => {
  // computeGlassMaxMl
  assert.equal(computeGlassMaxMl(0, 2500), 2500);
  assert.equal(computeGlassMaxMl(1250, 2500), 2500);
  assert.equal(computeGlassMaxMl(2500, 2500), 2500);
  assert.equal(computeGlassMaxMl(2600, 2500), 2750);
  assert.equal(computeGlassMaxMl(3000, 2500), 3000);
  assert.equal(computeGlassMaxMl(15000, 2500), MAX_WATER_ML);

  // snapWaterMl snaps to nearest 250 ml within [0, maxMl]
  assert.equal(snapWaterMl(-100, 2500), 0);
  assert.equal(snapWaterMl(0, 2500), 0);
  assert.equal(snapWaterMl(124, 2500), 0);
  assert.equal(snapWaterMl(126, 2500), 250);
  assert.equal(snapWaterMl(1180, 2500), 1250);
  assert.equal(snapWaterMl(2490, 2500), 2500);
  assert.equal(snapWaterMl(4000, 2500), 2500);
  assert.equal(snapWaterMl(Number.NaN, 2500), 0);

  // stepWaterMl steps cleanly on 250 ml grid
  assert.equal(stepWaterMl(0, 1, 2500), 250);
  assert.equal(stepWaterMl(0, -1, 2500), 0);
  assert.equal(stepWaterMl(1250, 1, 2500), 1500);
  assert.equal(stepWaterMl(1250, -1, 2500), 1000);
  assert.equal(stepWaterMl(300, 1, 2500), 500);
  assert.equal(stepWaterMl(300, -1, 2500), 250);
  assert.equal(stepWaterMl(2500, 1, 2500), 2500);
  assert.equal(stepWaterMl(2500, 1, MAX_WATER_ML), 2750);
  assert.equal(stepWaterMl(MAX_WATER_ML, 1, MAX_WATER_ML), MAX_WATER_ML);
});

test("waterGlassLogic pointer drag coordinate mapping fills up and empties down", () => {
  const rect = { top: 100, height: 200 };
  // Default pads: topPadRatio=0.16 -> topY=132, bottomPadRatio=0.14 -> bottomY=272 (span=140)
  assert.equal(clientYToGlassFill(272, rect), 0);
  assert.equal(clientYToGlassFill(320, rect), 0);
  assert.equal(clientYToGlassFill(132, rect), 1);
  assert.equal(clientYToGlassFill(80, rect), 1);
  assert.ok(Math.abs(clientYToGlassFill(202, rect) - 0.5) < 1e-6);

  // Invalid rect safely returns 0
  assert.equal(clientYToGlassFill(150, null), 0);
  assert.equal(clientYToGlassFill(150, { top: 0, height: 0 }), 0);

  // clientYToWaterMl returns both smooth fillRatio and snapped 250 ml step
  const mid = clientYToWaterMl(202, rect, 2500);
  assert.ok(Math.abs(mid.fillRatio - 0.5) < 1e-6);
  assert.equal(mid.snappedMl, 1250);

  const bottom = clientYToWaterMl(275, rect, 2500);
  assert.equal(bottom.fillRatio, 0);
  assert.equal(bottom.snappedMl, 0);

  const top = clientYToWaterMl(120, rect, 2500);
  assert.equal(top.fillRatio, 1);
  assert.equal(top.snappedMl, 2500);

  // Monotonic upward drag (decreasing clientY -> non-decreasing snappedMl)
  let prev = 0;
  for (let y = 280; y >= 120; y -= 10) {
    const res = clientYToWaterMl(y, rect, 2500);
    assert.ok(res.snappedMl >= prev, `expected ${res.snappedMl} >= ${prev} at y=${y}`);
    assert.equal(res.snappedMl % 250, 0);
    prev = res.snappedMl;
  }
  assert.equal(prev, 2500);
});

test("waterGlassLogic fill ratio and 3D tumbler liquid geometry stay strictly inside steel walls", () => {
  assert.equal(computeFillRatio(0, 2500), 0);
  assert.equal(computeFillRatio(1250, 2500), 0.5);
  assert.equal(computeFillRatio(2500, 2500), 1);
  assert.equal(computeFillRatio(3500, 2500), 1);
  assert.equal(computeFillRatio(-100, 2500), 0);

  const empty = computeTumblerLiquidDimensions(0);
  assert.equal(empty.visible, false);

  const half = computeTumblerLiquidDimensions(0.5);
  assert.equal(half.visible, true);
  assert.ok(half.surfaceY > half.bottomY);
  assert.ok(half.topRadius < getTumblerInnerRadiusAtY(half.surfaceY));
  assert.ok(half.bottomRadius < getTumblerInnerRadiusAtY(half.bottomY));

  const full = computeTumblerLiquidDimensions(1);
  assert.equal(full.visible, true);
  assert.ok(full.surfaceY < TUMBLER_INNER_TOP_Y);
  assert.ok(full.bottomY > TUMBLER_INNER_BOTTOM_Y);
  assert.ok(full.topRadius < TUMBLER_INNER_TOP_R);
  assert.ok(full.bottomRadius >= TUMBLER_INNER_BOTTOM_R - 0.02);
});

test("waterGlassLogic spoken a11y labels are clear and contain zero health claims", () => {
  assert.equal(formatSpokenWaterValue(0, 2500), "0 of 2.5 litres, 0 glasses");
  assert.equal(formatSpokenWaterValue(250, 2500), "0.25 of 2.5 litres, 1 glass");
  assert.equal(formatSpokenWaterValue(1250, 2500), "1.25 of 2.5 litres, 5 glasses");
  assert.equal(formatSpokenWaterValue(2500, 2500), "2.5 of 2.5 litres, 10 glasses");

  assert.equal(
    buildWaterLineAriaLabel(1250, 2500),
    "Water, 1.25 of 2.5 litres. Tap to add 250 ml."
  );
  assert.equal(
    buildWaterLineAriaLabel(0, 2500),
    "Water, 0 of 2.5 litres. Tap to add 250 ml."
  );
});

test("waterGlassLogic quarter-litre graduation marks cover 0.25 L steps accurately", () => {
  const defaultMarks = buildQuarterLitreMarks(2500, 250);
  assert.equal(defaultMarks.length, 10);
  assert.equal(defaultMarks[0].ml, 250);
  assert.ok(Math.abs(defaultMarks[0].fillRatio - 0.1) < 1e-6);
  assert.equal(defaultMarks[0].isLitre, false);
  assert.equal(defaultMarks[0].isHalfLitre, false);
  assert.equal(defaultMarks[0].label, null);

  assert.equal(defaultMarks[1].ml, 500);
  assert.equal(defaultMarks[1].isHalfLitre, true);
  assert.equal(defaultMarks[1].label, "0.5");

  assert.equal(defaultMarks[3].ml, 1000);
  assert.equal(defaultMarks[3].isLitre, true);
  assert.equal(defaultMarks[3].label, "1 L");

  assert.equal(defaultMarks[7].ml, 2000);
  assert.equal(defaultMarks[7].isLitre, true);
  assert.equal(defaultMarks[7].label, "2 L");

  assert.equal(defaultMarks[9].ml, 2500);
  assert.equal(defaultMarks[9].fillRatio, 1);
  assert.equal(defaultMarks[9].label, "2.5 L");

  const extendedMarks = buildQuarterLitreMarks(3000, 250);
  assert.equal(extendedMarks.length, 12);
  assert.equal(extendedMarks[11].label, "3 L");
});

test("water glasses use clear glass, bright blue-tinted water, light studio, quarter marks, and reduced-motion wave", () => {
  const glassSrc = fs.readFileSync(path.resolve(__dirname, "../src/water/WaterGlass3D.jsx"), "utf8");
  const lineSrc = fs.readFileSync(path.resolve(__dirname, "../src/water/WaterLine.jsx"), "utf8");
  const cssSrc = fs.readFileSync(path.resolve(__dirname, "../src/water/water.css"), "utf8");

  // No dark opaque steel wall or dark studio box hiding the water inside
  assert.equal(glassSrc.includes("0x5d6163"), false, "dark studio box must be replaced with light studio");
  assert.equal(glassSrc.includes("steelMat"), false, "opaque steelMat must not hide water inside glass");
  assert.equal(glassSrc.includes("0x99aca8"), false, "muddy grey-green water must be replaced with bright blue tint");
  assert.match(glassSrc, /0xf4f7f9/i);
  assert.match(glassSrc, /depthWrite:\s*false/);
  assert.match(glassSrc, /makeQuarterMarksTexture/);
  assert.match(glassSrc, /buildQuarterLitreMarks/);
  assert.match(glassSrc, /setMaxMl/);
  assert.match(glassSrc, /prefers-reduced-motion:\s*reduce/);
  assert.match(glassSrc, /marksTex\.dispose\(\)/);
  assert.match(glassSrc, /waterWallTex\.dispose\(\)/);
  assert.match(glassSrc, /glassSheenTex\.dispose\(\)/);

  // Consistent bright blue-tinted water across 3D, SVG fallback, and Home WaterLine
  assert.equal(WATER_GLASS_COLORS.waterMidCss, "#38A3E8");
  assert.equal(WATER_GLASS_COLORS.waterBrightCss, "#5EC2F7");
  assert.equal(WATER_GLASS_COLORS.meniscusCss, "#E8F7FF");
  assert.match(lineSrc, /WATER_GLASS_COLORS\.waterBrightCss/);
  assert.match(lineSrc, /WATER_GLASS_COLORS\.meniscusCss/);
  assert.match(lineSrc, /pc-water-line-wave--idle/);
  assert.equal(lineSrc.includes("steelGradId"), false, "Home water glass should read as clear glass");

  // Slow wave animations must disable cleanly under prefers-reduced-motion
  assert.match(cssSrc, /@media \(prefers-reduced-motion: reduce\)[\s\S]*pc-water-line-wave--idle[\s\S]*pc-water-glass-wave-path[\s\S]*animation:\s*none/i);
});

test("water modules contain zero health claims in source or copy", () => {
  const forbidden = /\b(hydrat\w*|detox\w*|flush\w*|skin|energy|brain|kidney|headache|metabolism|weight\s*loss|healthy|benefits?|boosts?)\b/i;
  const filesToCheck = [
    path.resolve(__dirname, "../src/lib/water.js"),
    path.resolve(__dirname, "../src/water/waterGlassLogic.js"),
    path.resolve(__dirname, "../src/water/WaterLine.jsx"),
    path.resolve(__dirname, "../src/water/WaterGlass3D.jsx"),
    path.resolve(__dirname, "../src/water/water.css"),
    path.resolve(__dirname, "../src/water/index.js")
  ];

  for (const filePath of filesToCheck) {
    const src = fs.readFileSync(filePath, "utf8");
    const match = src.match(forbidden);
    assert.equal(
      match,
      null,
      `Found forbidden health-claim wording "${match?.[0]}" in ${path.basename(filePath)}`
    );
  }
});
