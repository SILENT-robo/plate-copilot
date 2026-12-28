import test from "node:test";
import assert from "node:assert/strict";
import {
  formatDayKey,
  formatShortDate,
  getDefaultMealType,
  getLogicalDayKey,
  getMealLabel,
  getWeekdayName,
  inferMealTypeFromClockAndText,
  pickMealTypeOnReopen,
  shiftDayKey
} from "../src/lib/dayBoundary.js";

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
  assert.equal(getDefaultMealType(new Date(2026, 4, 15, 0, 30)), "dinner"); // 12:30 AM before 5 AM, no dinner logged -> dinner
  assert.equal(getMealLabel("dinner"), "Dinner");
});

test("formatDayKey formats dates as 'Mon 28 Dec' and never YYYY-MM-DD", () => {
  assert.equal(formatDayKey("2026-12-28"), "Mon 28 Dec");
  assert.equal(formatDayKey("2026-05-14"), "Thu 14 May");
  assert.equal(formatShortDate("2026-12-28"), "28 Dec");
  assert.equal(getWeekdayName("2026-12-28"), "monday");
  assert.equal(shiftDayKey("2026-12-28", -1), "2026-12-27");
  assert.equal(shiftDayKey("2026-01-01", -1), "2025-12-31");
});

test("inferMealTypeFromClockAndText respects Hindi/Hinglish/English words and never returns breakfast at 8 PM", () => {
  const at8pm = new Date(2026, 11, 28, 20, 15);
  const at1230am = new Date(2026, 11, 29, 0, 30);
  const at9am = new Date(2026, 11, 28, 9, 0);
  const at1pm = new Date(2026, 11, 28, 13, 0);
  const at5pm = new Date(2026, 11, 28, 17, 0);

  // Explicit words beat clock
  assert.equal(inferMealTypeFromClockAndText("मैंने नाश्ते में दो इडली और सांभर खाया", at8pm), "breakfast");
  assert.equal(inferMealTypeFromClockAndText("subah poha khaya", at8pm), "breakfast");
  assert.equal(inferMealTypeFromClockAndText("breakfast with chai", at8pm), "breakfast");
  assert.equal(inferMealTypeFromClockAndText("दोपहर का खाना", at9am), "lunch");
  assert.equal(inferMealTypeFromClockAndText("had lunch late", at8pm), "lunch");
  assert.equal(inferMealTypeFromClockAndText("शाम को समोसा खाया", at9am), "snacks");
  assert.equal(inferMealTypeFromClockAndText("samosa and chai", at8pm), "snacks");
  assert.equal(inferMealTypeFromClockAndText("had 2 samosa in the evening", at9am), "snacks");
  assert.equal(inferMealTypeFromClockAndText("रात का खाना", at9am), "dinner");
  assert.equal(inferMealTypeFromClockAndText("raat ko 2 roti", at9am), "dinner");
  assert.equal(inferMealTypeFromClockAndText("dinner samosa", at1pm), "dinner");

  // Clock fallback (5-10 breakfast, 11-15 lunch, 16-19 snacks, 20-4 dinner)
  assert.equal(inferMealTypeFromClockAndText("2 chapati dal", at9am), "breakfast");
  assert.equal(inferMealTypeFromClockAndText("2 chapati dal", at1pm), "lunch");
  assert.equal(inferMealTypeFromClockAndText("biscuits", at5pm), "snacks");
  assert.equal(inferMealTypeFromClockAndText("2 chapati dal", at8pm), "dinner");
  assert.equal(inferMealTypeFromClockAndText("maggi", at1230am), "snacks");
  assert.equal(inferMealTypeFromClockAndText("", at1230am), "dinner");
  assert.equal(inferMealTypeFromClockAndText("dal rice", at1230am), "dinner");
});

test("pickMealTypeOnReopen stays on dinner when dinner or all meals are logged", () => {
  const at9pm = new Date(2026, 11, 28, 21, 0);
  const at10am = new Date(2026, 11, 28, 10, 0);
  const at1pm = new Date(2026, 11, 28, 13, 0);
  const at1am = new Date(2026, 11, 29, 1, 0);

  const allFour = [
    { id: "1", mealType: "breakfast", items: [{ item: "Poha" }] },
    { id: "2", mealType: "lunch", items: [{ item: "Dal" }] },
    { id: "3", mealType: "snacks", items: [{ item: "Tea" }] },
    { id: "4", mealType: "dinner", items: [{ item: "Roti" }] }
  ];

  // After dinner time and before 5 AM: dinner if not logged, else snacks of the same day
  assert.equal(pickMealTypeOnReopen(allFour, at9pm), "dinner");
  assert.equal(pickMealTypeOnReopen(allFour, at1am), "snacks");
  assert.equal(pickMealTypeOnReopen(allFour, at10am), "dinner");
  assert.equal(pickMealTypeOnReopen([{ id: "4", mealType: "dinner", items: [{ item: "Roti" }] }], at9pm), "dinner");
  assert.equal(pickMealTypeOnReopen([{ id: "4", mealType: "dinner", items: [{ item: "Roti" }] }], at1am), "snacks");

  // Unlogged day follows clock
  assert.equal(pickMealTypeOnReopen([], at10am), "breakfast");
  assert.equal(pickMealTypeOnReopen([], at1pm), "lunch");
  assert.equal(pickMealTypeOnReopen([], at9pm), "dinner");
  assert.equal(pickMealTypeOnReopen([], at1am), "dinner");

  // Partially logged day advances forward, never backward
  assert.equal(
    pickMealTypeOnReopen([{ id: "1", mealType: "breakfast", items: [{ item: "Poha" }] }], at10am),
    "lunch"
  );
});
