import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeDailyCalorieBalance } from "../src/lib/calorieBalance.js";
import {
  ACTIVITY_PRESETS,
  DEFAULT_WEIGHT_KG,
  buildMachineNote,
  buildMachineSpokenText,
  buildMachineSteps,
  buildQuickWorkoutLog,
  buildWorkoutLogFromSuggestion,
  clampDurationMinutes,
  computeWorkoutBurnKcal,
  countWorkoutSets,
  countWorkoutsThisWeek,
  formatBurnKcal,
  formatExerciseSetsReps,
  formatVideoError,
  formatWeekCountLabel,
  formatWorkoutDuration,
  pickSuggestedWorkout,
  safeWeightKg,
  sortWorkoutsNewestFirst,
} from "../src/gym/gymLogic.js";

test("safeWeightKg clamps bounds and defaults invalid inputs", () => {
  assert.equal(safeWeightKg(68), 68);
  assert.equal(safeWeightKg(10), 30);
  assert.equal(safeWeightKg(400), 250);
  assert.equal(safeWeightKg(null), DEFAULT_WEIGHT_KG);
  assert.equal(safeWeightKg(Number.NaN), DEFAULT_WEIGHT_KG);
  assert.equal(safeWeightKg(-5), DEFAULT_WEIGHT_KG);
});

test("clampDurationMinutes enforces 5..240 integer minutes", () => {
  assert.equal(clampDurationMinutes(30), 30);
  assert.equal(clampDurationMinutes(2), 5);
  assert.equal(clampDurationMinutes(300), 240);
  assert.equal(clampDurationMinutes(42.6), 43);
  assert.equal(clampDurationMinutes("bad", 25), 25);
});

test("computeWorkoutBurnKcal computes deterministic MET burn", () => {
  // 5.0 MET * 60 kg * (30/60) h = 150 kcal
  assert.equal(
    computeWorkoutBurnKcal({ met: 5.0, weightKg: 60, durationMinutes: 30 }),
    150
  );
  // 5.5 MET * 70 kg * (40/60) h = 256.67 -> 257 kcal
  assert.equal(
    computeWorkoutBurnKcal({ met: 5.5, weightKg: 70, durationMinutes: 40 }),
    257
  );
  assert.equal(
    computeWorkoutBurnKcal({ met: 5.0, weightKg: 60, durationMinutes: 0 }),
    0
  );
});

test("formatExerciseSetsReps formats sets x reps with non-breaking spaces", () => {
  assert.equal(formatExerciseSetsReps(3, 12), "3\u00A0×\u00A012");
  assert.equal(formatExerciseSetsReps(3, 10), "3\u00A0×\u00A010");
  assert.equal(formatExerciseSetsReps(1, "20 min"), "20\u00A0min");
  assert.equal(formatExerciseSetsReps(2, "30 s"), "2\u00A0×\u00A030\u00A0s");
});

test("formatWorkoutDuration and formatBurnKcal use non-breaking spaces", () => {
  assert.equal(formatWorkoutDuration(45), "45\u00A0s");
  assert.equal(formatWorkoutDuration(1800), "30\u00A0min");
  assert.equal(formatWorkoutDuration(3600), "1\u00A0h");
  assert.equal(formatWorkoutDuration(4500), "1\u00A0h 15\u00A0min");
  assert.equal(formatBurnKcal(170), "170\u00A0kcal");
  assert.equal(formatBurnKcal(1240), "1,240\u00A0kcal");
});

test("countWorkoutsThisWeek counts only workouts inside the 7-day window", () => {
  const ref = "2026-12-28";
  const logs = [
    { id: "a", dateKey: "2026-12-28", timestamp: 4 },
    { id: "b", dateKey: "2026-12-22", timestamp: 3 }, // exactly 6 days prior (included)
    { id: "c", dateKey: "2026-12-21", timestamp: 2 }, // 7 days prior (excluded)
    { id: "d", dateKey: "2026-12-29", timestamp: 5 }, // future (excluded)
    {
      id: "e",
      timestamp: new Date(2026, 11, 26, 18, 0, 0).getTime(), // fallback to timestamp
    },
  ];
  assert.equal(countWorkoutsThisWeek(logs, ref), 3);
  assert.equal(formatWeekCountLabel(3), "3 this week");
  assert.equal(countWorkoutsThisWeek([], ref), 0);
  assert.equal(formatWeekCountLabel(0), "0 this week");
});

test("sortWorkoutsNewestFirst sorts without mutating and countWorkoutSets handles both formats", () => {
  const input = [
    { id: "old", timestamp: 100, exercises: [{ sets: [{}, {}] }] },
    { id: "new", timestamp: 300, totalSets: 9, exercises: [] },
    { id: "mid", timestamp: 200, exercises: [{ sets: [{}] }, { sets: [{}, {}] }] },
  ];
  const sorted = sortWorkoutsNewestFirst(input);
  assert.deepEqual(
    sorted.map((x) => x.id),
    ["new", "mid", "old"]
  );
  assert.equal(input[0].id, "old");
  assert.equal(countWorkoutSets(sorted[0]), 9);
  assert.equal(countWorkoutSets(sorted[1]), 3);
  assert.equal(countWorkoutSets(sorted[2]), 2);
});

test("pickSuggestedWorkout selects deterministic suggestions from goal, activity, and balance", () => {
  const defaultRec = pickSuggestedWorkout({
    profile: { goal: "maintain", activity: "walking", weightKg: 68 },
    dayTotals: { kcal: 1200 },
    targets: { kcal: 2400 },
    balance: { workoutBurnNeededKcal: 0 },
  });
  assert.equal(defaultRec.heading, "30\u00A0minutes of strength today.");
  assert.equal(defaultRec.exercises.length, 3);
  assert.equal(defaultRec.exercises[0].name, "Goblet squat");
  assert.equal(defaultRec.exercises[0].repsLabel, "3\u00A0×\u00A012");
  assert.ok(defaultRec.note.includes("Picked from your goal and today’s meals."));
  assert.ok(defaultRec.note.includes("\u00A0kcal."));

  const loseHighBurn = pickSuggestedWorkout({
    profile: { goal: "lose", activity: "walking", weightKg: 70 },
    dayTotals: { kcal: 1900 },
    targets: { kcal: 2000 },
    balance: { workoutBurnNeededKcal: 300 },
  });
  assert.equal(loseHighBurn.heading, "35\u00A0minutes of cardio and strength today.");

  const loseSitting = pickSuggestedWorkout({
    profile: { goal: "lose", activity: "sitting", weightKg: 65 },
    dayTotals: { kcal: 900 },
    targets: { kcal: 2000 },
    balance: { workoutBurnNeededKcal: 0 },
  });
  assert.equal(loseSitting.heading, "30\u00A0minutes of brisk walking today.");

  const gainSport = pickSuggestedWorkout({
    profile: { goal: "gain", activity: "sport", weightKg: 72 },
    dayTotals: { kcal: 600 },
    targets: { kcal: 2900 },
    balance: { workoutBurnNeededKcal: 0 },
  });
  assert.equal(gainSport.id, "upper");
  assert.ok(gainSport.note.includes("Eat something light"));
});

test("logged suggested and quick workouts raise today's food budget via calorieBalance", () => {
  const suggestion = pickSuggestedWorkout({
    profile: { goal: "maintain", activity: "walking", weightKg: 68 },
  });
  const log = buildWorkoutLogFromSuggestion(suggestion, {
    dayKey: "2026-12-28",
    weightKg: 68,
    id: "wk-1",
    timestamp: 1000,
  });
  assert.equal(log.source, "recommended");
  assert.equal(log.durationSeconds, 1800);
  assert.ok(log.estimatedKcalBurned > 0);

  const quickLog = buildQuickWorkoutLog({
    presetKey: "badminton",
    customName: "Evening badminton",
    durationMinutes: 40,
    dayKey: "2026-12-28",
    weightKg: 68,
    id: "wk-2",
    timestamp: 2000,
  });
  assert.equal(quickLog.name, "Evening badminton");
  assert.equal(quickLog.durationSeconds, 2400);
  const badmintonPreset = ACTIVITY_PRESETS.find((p) => p.key === "badminton");
  assert.equal(
    quickLog.estimatedKcalBurned,
    Math.round(badmintonPreset.met * 68 * (40 / 60))
  );

  const baseBalance = computeDailyCalorieBalance({
    targetsResult: { kcal: 2400, restingKcal: 1600, maintenanceKcal: 2400 },
    dayMeals: [],
    dayWorkouts: [],
    profile: { weightKg: 68, goal: "maintain" },
  });
  const withWorkouts = computeDailyCalorieBalance({
    targetsResult: { kcal: 2400, restingKcal: 1600, maintenanceKcal: 2400 },
    dayMeals: [],
    dayWorkouts: [log, quickLog],
    profile: { weightKg: 68, goal: "maintain" },
  });
  assert.equal(
    withWorkouts.effectiveIntakeBudgetKcal,
    baseBalance.effectiveIntakeBudgetKcal +
      log.estimatedKcalBurned +
      quickLog.estimatedKcalBurned
  );
});

test("machine helpers merge steps, deduplicate, build calm note, and map errors", () => {
  const result = {
    name: "Lat pulldown",
    targetMuscles: ["Back", "Arms"],
    setupSteps: ["Set the pad so your thighs sit under it."],
    howToSteps: [
      "Set the pad so your thighs sit under it.",
      "Hold the bar a little wider than your shoulders.",
      "Pull to the top of your chest, then let it up slowly.",
    ],
  };
  const steps = buildMachineSteps(result);
  assert.equal(steps.length, 3);
  assert.equal(
    buildMachineNote(result),
    "Works your back and arms. Start light, and ask the trainer if anything hurts."
  );
  assert.equal(
    buildMachineNote({ targetMuscles: [] }),
    "Start light, and ask the trainer if anything hurts."
  );
  assert.ok(buildMachineSpokenText(result).includes("Lat pulldown"));
  assert.ok(
    buildMachineSpokenText({ spokenSummary: "Custom summary." }) ===
      "Custom summary."
  );

  assert.ok(formatVideoError({ code: "VIDEO_FILTERED" }).includes("safety filter"));
  assert.ok(formatVideoError({ code: "VIDEO_NOT_CONFIGURED" }).includes("aren’t switched on"));
  assert.ok(formatVideoError({ code: "TIMEOUT" }).includes("too long"));
});

test("MachineScreen wraps Photograph machine button in ButtonRow inside footer so it stays 54px", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(path.resolve(__dirname, "../src/gym/MachineScreen.jsx"), "utf8");
  const footerMatch = src.match(/<footer className="pc-footer">([\s\S]*?)<\/footer>/);
  assert.ok(footerMatch, "Expected footer.pc-footer in MachineScreen.jsx");
  assert.match(
    footerMatch[1],
    /<ButtonRow>[\s\S]*Photograph machine[\s\S]*<\/ButtonRow>/,
    "Photograph machine button must be inside ButtonRow in footer"
  );
  assert.match(
    footerMatch[1],
    /Try another photo/,
    "Try another photo label must stay inside footer ButtonRow"
  );
});
