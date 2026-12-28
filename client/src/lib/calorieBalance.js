import { getLogicalDayKey } from "./dayBoundary.js";
import { findExerciseById, findExerciseByName } from "./exerciseLibrary.js";
import { calculateMealTotals } from "./nutrition.js";

const DEFAULT_WEIGHT_KG = 65;
const DEFAULT_MET = 4.5;
const MINUTES_PER_SET = 1.5;

function countExerciseSets(exercise) {
  if (!exercise || typeof exercise !== "object") return 0;
  if (Array.isArray(exercise.sets)) {
    const hasCompletedFlag = exercise.sets.some(
      (set) => set && typeof set === "object" && typeof set.completed === "boolean"
    );
    if (hasCompletedFlag) {
      return exercise.sets.filter((set) => set && set.completed === true).length;
    }
    return exercise.sets.length;
  }
  if (typeof exercise.completedSets === "number" && Number.isFinite(exercise.completedSets)) {
    return Math.max(0, Math.round(exercise.completedSets));
  }
  if (typeof exercise.sets === "number" && Number.isFinite(exercise.sets)) {
    return Math.max(0, Math.round(exercise.sets));
  }
  return 0;
}

function resolveExerciseMet(exercise) {
  if (!exercise || typeof exercise !== "object") return DEFAULT_MET;
  if (typeof exercise.met === "number" && Number.isFinite(exercise.met) && exercise.met > 0) {
    return exercise.met;
  }
  const byId =
    findExerciseById(exercise.exerciseId) ||
    findExerciseById(exercise.cameraExerciseKey) ||
    findExerciseById(exercise.id);
  if (byId && typeof byId.met === "number" && byId.met > 0) {
    return byId.met;
  }
  const byName = findExerciseByName(exercise.name);
  if (byName && typeof byName.met === "number" && byName.met > 0) {
    return byName.met;
  }
  return DEFAULT_MET;
}

/**
 * Deterministically estimate calories burned for a workout log using MET formula:
 * Math.round(avgMet * safeWeightKg * (effectiveMinutes / 60)).
 * @param {object} workoutLog
 * @param {number} [weightKg=65]
 * @returns {number}
 */
export function estimateWorkoutBurnKcal(workoutLog, weightKg = DEFAULT_WEIGHT_KG) {
  if (!workoutLog || typeof workoutLog !== "object") return 0;
  const safeWeightKg =
    typeof weightKg === "number" && Number.isFinite(weightKg) && weightKg > 0
      ? weightKg
      : DEFAULT_WEIGHT_KG;

  const exercises = Array.isArray(workoutLog.exercises) ? workoutLog.exercises : [];
  let weightedMetSum = 0;
  let totalWeight = 0;
  let totalCompletedSets = 0;

  for (const exercise of exercises) {
    if (!exercise || typeof exercise !== "object") continue;
    const met = resolveExerciseMet(exercise);
    const setsCount = countExerciseSets(exercise);
    const weight = setsCount > 0 ? setsCount : 1;
    weightedMetSum += met * weight;
    totalWeight += weight;
    totalCompletedSets += setsCount;
  }

  const avgMet = totalWeight > 0 ? weightedMetSum / totalWeight : DEFAULT_MET;
  const durationMinutes =
    typeof workoutLog.durationSeconds === "number" &&
    Number.isFinite(workoutLog.durationSeconds) &&
    workoutLog.durationSeconds > 0
      ? workoutLog.durationSeconds / 60
      : 0;
  const setsMinutes = totalCompletedSets * MINUTES_PER_SET;
  const effectiveMinutes = Math.max(durationMinutes, setsMinutes);

  if (effectiveMinutes <= 0) return 0;
  return Math.max(0, Math.round(avgMet * safeWeightKg * (effectiveMinutes / 60)));
}

/**
 * Filter workout logs matching a given logical dayKey, falling back to getLogicalDayKey(log.timestamp),
 * sorted newest first.
 * @param {Array<object>} workoutLogs
 * @param {string} dayKey
 * @returns {Array<object>}
 */
export function getWorkoutsForDay(workoutLogs, dayKey) {
  if (!Array.isArray(workoutLogs) || !dayKey) return [];
  return workoutLogs
    .filter((log) => {
      if (!log || typeof log !== "object") return false;
      const logDayKey =
        typeof log.dateKey === "string" && log.dateKey.trim()
          ? log.dateKey.trim()
          : getLogicalDayKey(log.timestamp);
      return logDayKey === dayKey;
    })
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

function computePercentages(values) {
  const total = values.reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
  if (total <= 0) {
    return values.map(() => 0);
  }
  const exact = values.map((v) => ((v > 0 ? v : 0) / total) * 100);
  const floored = exact.map((p) => Math.floor(p));
  let remainder = 100 - floored.reduce((sum, p) => sum + p, 0);

  const ranked = exact
    .map((p, index) => ({ index, frac: p - floored[index], value: values[index] }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < ranked.length && remainder > 0; i += 1) {
    floored[ranked[i].index] += 1;
    remainder -= 1;
  }

  return floored;
}

/**
 * Deterministically compute the daily calorie balance and 4-segment breakdown pie chart data.
 * @param {{ targetsResult?: object | null, dayMeals?: Array<object>, dayWorkouts?: Array<object>, profile?: object | null }} params
 */
export function computeDailyCalorieBalance({
  targetsResult,
  dayMeals = [],
  dayWorkouts = [],
  profile = null
} = {}) {
  const weightKg =
    typeof profile?.weightKg === "number" && Number.isFinite(profile.weightKg) && profile.weightKg > 0
      ? profile.weightKg
      : DEFAULT_WEIGHT_KG;

  const restingKcal = Math.round(targetsResult?.restingKcal || 0);
  const existingBurnKcal = Math.round(targetsResult?.maintenanceKcal || 0);

  const safeWorkouts = Array.isArray(dayWorkouts) ? dayWorkouts : [];
  let workoutBurnKcal = 0;
  for (const log of safeWorkouts) {
    if (!log || typeof log !== "object") continue;
    if (
      typeof log.estimatedKcalBurned === "number" &&
      Number.isFinite(log.estimatedKcalBurned) &&
      log.estimatedKcalBurned > 0
    ) {
      workoutBurnKcal += Math.round(log.estimatedKcalBurned);
    } else {
      workoutBurnKcal += estimateWorkoutBurnKcal(log, weightKg);
    }
  }

  const totalBurnKcal = existingBurnKcal + workoutBurnKcal;

  const safeMeals = Array.isArray(dayMeals) ? dayMeals : [];
  const allItems = safeMeals.flatMap((meal) => (Array.isArray(meal?.items) ? meal.items : []));
  const incomingMealsKcal = Math.round(calculateMealTotals(allItems).kcal);

  const baseTargetKcal = Math.round(targetsResult?.kcal || 0);
  const effectiveIntakeBudgetKcal = baseTargetKcal > 0 ? baseTargetKcal + workoutBurnKcal : 0;
  const netKcal = incomingMealsKcal - totalBurnKcal;
  const targetNetKcal = baseTargetKcal > 0 ? baseTargetKcal - existingBurnKcal : 0;
  const workoutBurnNeededKcal =
    baseTargetKcal > 0 ? Math.max(0, Math.round(netKcal - targetNetKcal)) : 0;
  const suggestedDailyBurnKcal = profile?.goal === "lose" ? 250 : 180;

  const rawValues = [
    existingBurnKcal,
    workoutBurnKcal,
    incomingMealsKcal,
    workoutBurnNeededKcal
  ];
  const pcts = computePercentages(rawValues);

  const pieSegments = [
    {
      key: "existing",
      label: "Existing burn",
      value: existingBurnKcal,
      color: "#64748b",
      pct: pcts[0]
    },
    {
      key: "workout",
      label: "Workout burn",
      value: workoutBurnKcal,
      color: "#16803c",
      pct: pcts[1]
    },
    {
      key: "incoming",
      label: "Incoming meals",
      value: incomingMealsKcal,
      color: "#0066ee",
      pct: pcts[2]
    },
    {
      key: "needed",
      label: "Burn needed",
      value: workoutBurnNeededKcal,
      color: "#e59a00",
      pct: pcts[3]
    }
  ];

  return {
    weightKg,
    restingKcal,
    existingBurnKcal,
    workoutBurnKcal,
    totalBurnKcal,
    incomingMealsKcal,
    baseTargetKcal,
    effectiveIntakeBudgetKcal,
    netKcal,
    targetNetKcal,
    workoutBurnNeededKcal,
    suggestedDailyBurnKcal,
    pieSegments
  };
}
