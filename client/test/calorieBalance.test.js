import test from "node:test";
import assert from "node:assert/strict";
import {
  computeDailyCalorieBalance,
  estimateWorkoutBurnKcal,
  getWorkoutsForDay
} from "../src/lib/calorieBalance.js";
import {
  CAMERA_COACHED_EXERCISES,
  EXERCISE_LIBRARY,
  findExerciseById,
  findExerciseByName,
  MUSCLE_GROUPS,
  searchExercises
} from "../src/lib/exerciseLibrary.js";

test("exerciseLibrary has 45+ exercises, all muscle groups, and exactly 5 camera-coached moves", () => {
  assert.equal(EXERCISE_LIBRARY.length >= 45, true);
  assert.deepEqual(MUSCLE_GROUPS, ["Chest", "Back", "Legs", "Shoulders", "Arms", "Core", "Cardio"]);
  assert.equal(CAMERA_COACHED_EXERCISES.length, 5);

  const coachedKeys = CAMERA_COACHED_EXERCISES.map((ex) => ex.cameraExerciseKey).sort();
  assert.deepEqual(coachedKeys, ["bicep_curl", "lunge", "pushup", "shoulder_press", "squat"]);

  assert.equal(findExerciseById("squat")?.met, 5.0);
  assert.equal(findExerciseByName("Push-ups")?.id, "pushup");
  assert.equal(findExerciseByName("pushups")?.id, "pushup");

  const legSquats = searchExercises("squat", "Legs");
  assert.equal(legSquats.some((e) => e.id === "squat"), true);
  assert.equal(legSquats.every((e) => e.muscleGroup === "Legs"), true);
});

test("estimateWorkoutBurnKcal computes MET burn from duration or completed sets", () => {
  // 60 min of squats (MET 5.0) at 60 kg => 5.0 * 60 * 1 = 300 kcal
  const durationBurn = estimateWorkoutBurnKcal(
    {
      durationSeconds: 3600,
      exercises: [{ id: "squat", sets: 4 }]
    },
    60
  );
  assert.equal(durationBurn, 300);

  // Short duration falls back to completed sets * 1.5 min/set
  // 10 sets * 1.5 min = 15 min (0.25 hr) of squats (MET 5.0) at 80 kg => 5.0 * 80 * 0.25 = 100 kcal
  const setsBurn = estimateWorkoutBurnKcal(
    {
      durationSeconds: 60,
      exercises: [{ name: "Squats", completedSets: 10 }]
    },
    80
  );
  assert.equal(setsBurn, 100);

  // Default MET 4.5 for unknown exercise
  const defaultMetBurn = estimateWorkoutBurnKcal(
    {
      durationSeconds: 3600,
      exercises: [{ name: "Unknown Move" }]
    },
    60
  );
  assert.equal(defaultMetBurn, 270);

  // Zero duration and zero sets yields 0
  assert.equal(estimateWorkoutBurnKcal({ durationSeconds: 0, exercises: [] }, 65), 0);
});

test("getWorkoutsForDay filters by dateKey or logical day fallback and sorts newest first", () => {
  const may15_0030 = new Date(2026, 4, 15, 0, 30).getTime(); // belongs to 2026-05-14
  const may14_1900 = new Date(2026, 4, 14, 19, 0).getTime();
  const may15_0900 = new Date(2026, 4, 15, 9, 0).getTime();

  const logs = [
    { id: "w-early", dateKey: "2026-05-14", timestamp: may14_1900 },
    { id: "w-late", timestamp: may15_0030 },
    { id: "w-next", timestamp: may15_0900 }
  ];

  const may14 = getWorkoutsForDay(logs, "2026-05-14");
  assert.deepEqual(
    may14.map((w) => w.id),
    ["w-late", "w-early"]
  );
  assert.deepEqual(
    getWorkoutsForDay(logs, "2026-05-15").map((w) => w.id),
    ["w-next"]
  );
});

test("computeDailyCalorieBalance computes exact balance equation and pie segments sum to 100%", () => {
  const result = computeDailyCalorieBalance({
    targetsResult: {
      restingKcal: 1600,
      maintenanceKcal: 2400,
      kcal: 2040
    },
    profile: { weightKg: 70, goal: "lose" },
    dayMeals: [
      { items: [{ kcal: 800, protein: 30 }, { kcal: 700, protein: 25 }] },
      { items: [{ kcal: 900, protein: 35 }] }
    ],
    dayWorkouts: [
      { id: "w1", estimatedKcalBurned: 200 },
      { id: "w2", durationSeconds: 1800, exercises: [{ id: "pushup", met: 4.5 }] } // 4.5 * 70 * 0.5 = 158
    ]
  });

  assert.equal(result.weightKg, 70);
  assert.equal(result.restingKcal, 1600);
  assert.equal(result.existingBurnKcal, 2400);
  assert.equal(result.workoutBurnKcal, 358);
  assert.equal(result.totalBurnKcal, 2758);
  assert.equal(result.incomingMealsKcal, 2400);
  assert.equal(result.baseTargetKcal, 2040);
  assert.equal(result.effectiveIntakeBudgetKcal, 2398);
  assert.equal(result.netKcal, 2400 - 2758);
  assert.equal(result.targetNetKcal, 2040 - 2400);
  assert.equal(result.workoutBurnNeededKcal, Math.max(0, result.netKcal - result.targetNetKcal));
  assert.equal(result.workoutBurnNeededKcal, 2);
  assert.equal(result.suggestedDailyBurnKcal, 250);

  assert.equal(result.pieSegments.length, 4);
  assert.deepEqual(
    result.pieSegments.map((s) => s.key),
    ["existing", "workout", "incoming", "needed"]
  );
  const pctSum = result.pieSegments.reduce((sum, s) => sum + s.pct, 0);
  assert.equal(pctSum, 100);
});

test("computeDailyCalorieBalance handles empty state cleanly with 0% pie segments", () => {
  const result = computeDailyCalorieBalance({
    targetsResult: null,
    dayMeals: [],
    dayWorkouts: [],
    profile: { goal: "maintain" }
  });

  assert.equal(result.weightKg, 65);
  assert.equal(result.existingBurnKcal, 0);
  assert.equal(result.workoutBurnKcal, 0);
  assert.equal(result.incomingMealsKcal, 0);
  assert.equal(result.workoutBurnNeededKcal, 0);
  assert.equal(result.suggestedDailyBurnKcal, 180);
  assert.equal(result.pieSegments.every((s) => s.pct === 0), true);
});
