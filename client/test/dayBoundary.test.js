import test from "node:test";
import assert from "node:assert/strict";
import { getDefaultMealType, getLogicalDayKey, getMealLabel } from "../src/lib/dayBoundary.js";

test("5 AM day boundary assigns 12:30 AM and 4:59 AM to previous calendar day", () => {
  const afterMidnight = new Date(2026, 4, 15, 0, 30, 0); // May 15, 12:30 AM
  const beforeCutoff = new Date(2026, 4, 15, 4, 59, 59); // May 15, 4:59:59 AM
  const atCutoff = new Date(2026, 4, 15, 5, 0, 0); // May 15, 5:00 AM

  assert.equal(getLogicalDayKey(afterMidnight), "2026-05-14");
  assert.equal(getLogicalDayKey(beforeCutoff), "2026-05-14");
  assert.equal(getLogicalDayKey(atCutoff), "2026-05-15");
});

test("5 AM day boundary handles month and year rollovers cleanly", () => {
  const janFirstLate = new Date(2026, 0, 1, 2, 15, 0); // Jan 1, 2:15 AM
  const marFirstLate = new Date(2026, 2, 1, 1, 0, 0); // Mar 1, 1:00 AM (non-leap year)

  assert.equal(getLogicalDayKey(janFirstLate), "2025-12-31");
  assert.equal(getLogicalDayKey(marFirstLate), "2026-02-28");
});

test("getDefaultMealType follows local time cutoffs (11, 16, 19)", () => {
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 8, 30)), "breakfast");
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 10, 59)), "breakfast");
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 11, 0)), "lunch");
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 15, 59)), "lunch");
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 16, 0)), "snacks");
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 18, 59)), "snacks");
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 19, 0)), "dinner");
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 0, 30)), "breakfast"); // 12:30 AM < 11
  assert.equal(getMealLabel("dinner"), "Dinner");
});
