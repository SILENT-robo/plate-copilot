import test from "node:test";
import assert from "node:assert/strict";
import {
  addWaterToDate,
  formatWaterTotal,
  getWaterForDay,
  MAX_WATER_ML,
  undoWaterFromDate,
  WATER_BOTTLE_ML,
  WATER_GLASS_ML
} from "../src/lib/water.js";

test("water constants and formatting", () => {
  assert.equal(WATER_GLASS_ML, 250);
  assert.equal(WATER_BOTTLE_ML, 1000);

  assert.equal(formatWaterTotal(0), "0 ml");
  assert.equal(formatWaterTotal(250), "250 ml");
  assert.equal(formatWaterTotal(750), "750 ml");
  assert.equal(formatWaterTotal(1000), "1 L");
  assert.equal(formatWaterTotal(1250), "1.25 L");
  assert.equal(formatWaterTotal(2500), "2.5 L");
});

test("addWaterToDate and undoWaterFromDate add glass, bottle, and undo cleanly without going below 0", () => {
  const dayKey = "2026-12-28";
  let map = { "2026-12-27": { ml: 500, goalMl: 2500 } };

  assert.equal(getWaterForDay(map, dayKey), 0);

  // + glass (250 ml)
  map = addWaterToDate(map, dayKey, WATER_GLASS_ML);
  assert.equal(getWaterForDay(map, dayKey), 250);
  assert.equal(getWaterForDay(map, "2026-12-27"), 500);

  // + bottle (1000 ml) -> 1250 ml (1.25 L)
  map = addWaterToDate(map, dayKey, WATER_BOTTLE_ML);
  assert.equal(getWaterForDay(map, dayKey), 1250);
  assert.equal(formatWaterTotal(getWaterForDay(map, dayKey)), "1.25 L");

  // Undo bottle -> 250 ml
  map = undoWaterFromDate(map, dayKey, WATER_BOTTLE_ML);
  assert.equal(getWaterForDay(map, dayKey), 250);

  // Undo glass -> 0 ml
  map = undoWaterFromDate(map, dayKey, WATER_GLASS_ML);
  assert.equal(getWaterForDay(map, dayKey), 0);

  // Extra undo stays at 0 ml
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
