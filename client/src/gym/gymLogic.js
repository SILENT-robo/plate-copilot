import { getLogicalDayKey, shiftDayKey } from "../lib/dayBoundary.js";
import { estimateWorkoutBurnKcal } from "../lib/calorieBalance.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber } from "../lib/nutrition.js";
import { generateUuidV4 } from "../lib/uuid.js";

export const DEFAULT_WEIGHT_KG = 65;

export const ACTIVITY_PRESETS = [
  { key: "strength", label: "Strength training", met: 4.8 },
  { key: "brisk-walk", label: "Brisk walk", met: 3.8 },
  { key: "badminton", label: "Badminton", met: 5.5 },
  { key: "running", label: "Running", met: 9.0 },
  { key: "cycling", label: "Cycling", met: 7.0 },
  { key: "hiit", label: "Circuits", met: 8.5 },
  { key: "yoga", label: "Yoga or stretch", met: 2.8 },
  { key: "stairs", label: "Stairs or campus walk", met: 5.0 },
];

const WORKOUT_TEMPLATES = {
  strength: {
    id: "strength",
    shortLabel: "strength",
    title: "Strength workout",
    defaultDuration: 30,
    met: 5.2,
    exercises: [
      {
        name: "Goblet squat",
        sets: 3,
        reps: 12,
        muscleGroup: "Legs",
        equipment: "dumbbells",
        met: 5.2,
      },
      {
        name: "Dumbbell row",
        sets: 3,
        reps: 10,
        muscleGroup: "Back",
        equipment: "dumbbells",
        met: 4.5,
      },
      {
        name: "Push-ups",
        sets: 3,
        reps: 12,
        muscleGroup: "Chest",
        equipment: "bodyweight",
        met: 4.5,
      },
    ],
  },
  upper: {
    id: "upper",
    shortLabel: "strength",
    title: "Upper body strength",
    defaultDuration: 35,
    met: 4.8,
    exercises: [
      {
        name: "Dumbbell bench press",
        sets: 3,
        reps: 10,
        muscleGroup: "Chest",
        equipment: "dumbbells",
        met: 4.8,
      },
      {
        name: "Lat pulldown",
        sets: 3,
        reps: 10,
        muscleGroup: "Back",
        equipment: "cables",
        met: 4.2,
      },
      {
        name: "Shoulder press",
        sets: 3,
        reps: 10,
        muscleGroup: "Shoulders",
        equipment: "dumbbells",
        met: 4.0,
      },
    ],
  },
  lightWalk: {
    id: "light-walk",
    shortLabel: "brisk walking",
    title: "Brisk walk",
    defaultDuration: 30,
    met: 3.8,
    exercises: [
      {
        name: "Brisk walk",
        sets: 1,
        reps: "20 min",
        muscleGroup: "Cardio",
        equipment: "cardio",
        met: 3.8,
      },
      {
        name: "Standing calf raise",
        sets: 2,
        reps: 15,
        muscleGroup: "Legs",
        equipment: "bodyweight",
        met: 3.2,
      },
      {
        name: "Forearm plank",
        sets: 2,
        reps: "30 s",
        muscleGroup: "Core",
        equipment: "bodyweight",
        met: 3.8,
      },
    ],
  },
  cardioMix: {
    id: "cardio-mix",
    shortLabel: "cardio and strength",
    title: "Cardio and strength",
    defaultDuration: 35,
    met: 5.5,
    exercises: [
      {
        name: "Goblet squat",
        sets: 3,
        reps: 12,
        muscleGroup: "Legs",
        equipment: "dumbbells",
        met: 5.2,
      },
      {
        name: "Mountain climbers",
        sets: 3,
        reps: 20,
        muscleGroup: "Core",
        equipment: "bodyweight",
        met: 7.0,
      },
      {
        name: "Brisk walk",
        sets: 1,
        reps: "15 min",
        muscleGroup: "Cardio",
        equipment: "cardio",
        met: 4.3,
      },
    ],
  },
};

/**
 * Clamp body weight to a safe positive number in [30, 250], defaulting to 65 kg.
 * @param {unknown} weightKg
 * @returns {number}
 */
export function safeWeightKg(weightKg) {
  const num = Number(weightKg);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_WEIGHT_KG;
  return Math.min(250, Math.max(30, num));
}

/**
 * Clamp duration in minutes to [5, 240].
 * @param {unknown} minutes
 * @param {number} [fallback=30]
 * @returns {number}
 */
export function clampDurationMinutes(minutes, fallback = 30) {
  const num = Number(minutes);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(240, Math.max(5, Math.round(num)));
}

/**
 * Compute MET-based estimated calorie burn for a single workout session.
 * Plain code only: Math.round(met * safeWeightKg * (minutes / 60)).
 * @param {{ met?: number, weightKg?: number, durationMinutes?: number }} params
 * @returns {number}
 */
export function computeWorkoutBurnKcal({
  met = 4.8,
  weightKg = DEFAULT_WEIGHT_KG,
  durationMinutes = 30,
} = {}) {
  const safeMet =
    typeof met === "number" && Number.isFinite(met) && met > 0 ? met : 4.8;
  const safeMins =
    typeof durationMinutes === "number" &&
    Number.isFinite(durationMinutes) &&
    durationMinutes > 0
      ? durationMinutes
      : 0;
  if (safeMins <= 0) return 0;
  return Math.max(0, Math.round(safeMet * safeWeightKg(weightKg) * (safeMins / 60)));
}

/**
 * Format sets and reps as "3 × 12" (with non-breaking spaces around the × sign).
 * If reps is already a duration string like "20 min", returns that with non-breaking space.
 * @param {number | string} sets
 * @param {number | string} reps
 * @returns {string}
 */
export function formatExerciseSetsReps(sets, reps) {
  if (typeof reps === "string" && /[a-z]/i.test(reps)) {
    const match = /^(\d+(?:\.\d+)?)\s+(.+)$/.exec(reps.trim());
    const formattedReps = match ? formatNumberUnit(match[1], match[2]) : reps.trim();
    const setsNum = Number(sets);
    if (Number.isFinite(setsNum) && setsNum > 1) {
      return `${Math.round(setsNum)}\u00A0×\u00A0${formattedReps}`;
    }
    return formattedReps;
  }
  const s = Number.isFinite(Number(sets)) && Number(sets) > 0 ? Math.round(Number(sets)) : 1;
  const r = Number.isFinite(Number(reps)) && Number(reps) > 0 ? Math.round(Number(reps)) : 10;
  return `${s}\u00A0×\u00A0${r}`;
}

/**
 * Format workout duration from seconds using non-breaking spaces between numbers and units.
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatWorkoutDuration(totalSeconds) {
  const safe = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (safe < 60) {
    return formatNumberUnit(safe, "s");
  }
  const totalMins = Math.round(safe / 60);
  if (totalMins < 60) {
    return formatNumberUnit(totalMins, "min");
  }
  const hrs = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (remMins === 0) {
    return formatNumberUnit(hrs, "h");
  }
  return `${formatNumberUnit(hrs, "h")} ${formatNumberUnit(remMins, "min")}`;
}

/**
 * Format burn kcal with thousands separator and non-breaking space before unit.
 * @param {number} kcal
 * @returns {string}
 */
export function formatBurnKcal(kcal) {
  const safe = Math.max(0, Math.round(Number(kcal) || 0));
  return formatNumberUnit(formatNumber(safe), "kcal");
}

/**
 * Count sets in a workout log safely.
 * @param {object} workout
 * @returns {number}
 */
export function countWorkoutSets(workout) {
  if (typeof workout?.totalSets === "number" && Number.isFinite(workout.totalSets)) {
    return workout.totalSets;
  }
  const exercises = Array.isArray(workout?.exercises) ? workout.exercises : [];
  return exercises.reduce(
    (sum, ex) => sum + (Array.isArray(ex?.sets) ? ex.sets.length : 0),
    0
  );
}

/**
 * Return workout logs sorted newest first without mutating the input array.
 * @param {Array<object>} workoutLogs
 * @returns {Array<object>}
 */
export function sortWorkoutsNewestFirst(workoutLogs) {
  if (!Array.isArray(workoutLogs)) return [];
  return workoutLogs
    .filter((log) => log && typeof log === "object")
    .slice()
    .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
}

/**
 * Count how many workouts were logged in the 7-day window ending on referenceDayKey (inclusive).
 * @param {Array<object>} workoutLogs
 * @param {string} [referenceDayKey]
 * @returns {number}
 */
export function countWorkoutsThisWeek(workoutLogs, referenceDayKey) {
  if (!Array.isArray(workoutLogs) || workoutLogs.length === 0) return 0;
  const endKey = referenceDayKey || getLogicalDayKey();
  const startKey = shiftDayKey(endKey, -6);

  let count = 0;
  for (const log of workoutLogs) {
    if (!log || typeof log !== "object") continue;
    const key =
      typeof log.dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(log.dateKey.trim())
        ? log.dateKey.trim()
        : getLogicalDayKey(log.timestamp);
    if (key >= startKey && key <= endKey) {
      count += 1;
    }
  }
  return count;
}

/**
 * Format the weekly workout count right-side row text (e.g. "2 this week").
 * @param {number} count
 * @returns {string}
 */
export function formatWeekCountLabel(count) {
  const safe = Math.max(0, Math.round(Number(count) || 0));
  return `${safe} this week`;
}

/**
 * Pick a deterministic, plain-code workout suggestion from profile goal, activity,
 * and today's meal/calorie balance. NEVER calls Gemini.
 * @param {{ profile?: object | null, dayTotals?: object | null, targets?: object | null, balance?: object | null }} [params]
 */
export function pickSuggestedWorkout({
  profile = null,
  dayTotals = null,
  targets = null,
  balance = null,
} = {}) {
  const rawGoal = String(profile?.goal || "maintain").trim().toLowerCase();
  const goal = rawGoal === "lose" || rawGoal === "gain" ? rawGoal : "maintain";

  const rawActivity = String(profile?.activity || "walking").trim().toLowerCase();
  const activity =
    rawActivity === "sitting" || rawActivity === "sport" ? rawActivity : "walking";

  const weight = safeWeightKg(profile?.weightKg);
  const eatenKcal = Math.max(0, Number(dayTotals?.kcal) || 0);
  const targetKcal = Math.max(0, Number(targets?.kcal) || 0);
  const burnNeeded = Math.max(0, Number(balance?.workoutBurnNeededKcal) || 0);

  let template = WORKOUT_TEMPLATES.strength;
  let durationMinutes = 30;
  let reason = "Picked from your goal and today’s meals.";

  if (goal === "lose") {
    if (burnNeeded >= 250 || (targetKcal > 0 && eatenKcal > targetKcal * 0.9)) {
      template = WORKOUT_TEMPLATES.cardioMix;
      durationMinutes = 35;
    } else if (activity === "sitting") {
      template = WORKOUT_TEMPLATES.lightWalk;
      durationMinutes = 30;
    } else {
      template = WORKOUT_TEMPLATES.strength;
      durationMinutes = 30;
    }
  } else if (goal === "gain") {
    template = activity === "sport" ? WORKOUT_TEMPLATES.upper : WORKOUT_TEMPLATES.strength;
    durationMinutes = 30;
    if (targetKcal > 0 && eatenKcal > 0 && eatenKcal < targetKcal * 0.35) {
      reason = "Picked for your goal. Eat something light before you start.";
    }
  } else {
    // maintain
    if (activity === "sitting" && burnNeeded === 0) {
      template = WORKOUT_TEMPLATES.strength;
      durationMinutes = 30;
    } else if (burnNeeded >= 300) {
      template = WORKOUT_TEMPLATES.cardioMix;
      durationMinutes = 35;
    } else {
      template = WORKOUT_TEMPLATES.strength;
      durationMinutes = 30;
    }
  }

  const exercises = template.exercises.map((ex) => ({
    ...ex,
    repsLabel: formatExerciseSetsReps(ex.sets, ex.reps),
  }));

  const avgMet =
    exercises.reduce((sum, ex) => sum + ex.met * ex.sets, 0) /
    Math.max(1, exercises.reduce((sum, ex) => sum + ex.sets, 0));

  const estimatedBurnKcal = computeWorkoutBurnKcal({
    met: avgMet,
    weightKg: weight,
    durationMinutes,
  });

  const roundedDisplayBurn = Math.max(
    10,
    Math.round(estimatedBurnKcal / 10) * 10
  );

  const heading = `${formatNumberUnit(durationMinutes, "minutes")} of ${template.shortLabel} today.`;
  const note = `${reason} About ${formatBurnKcal(roundedDisplayBurn)}.`;

  return {
    id: template.id,
    title: template.title,
    heading,
    durationMinutes,
    met: Number(avgMet.toFixed(1)),
    exercises,
    estimatedBurnKcal: roundedDisplayBurn,
    note,
  };
}

/**
 * Convert a suggested workout into a normalized workoutLog object that feeds calorieBalance.
 * @param {object} suggestion
 * @param {{ dayKey?: string, weightKg?: number, id?: string, timestamp?: number }} [options]
 */
export function buildWorkoutLogFromSuggestion(
  suggestion,
  { dayKey, weightKg = DEFAULT_WEIGHT_KG, id, timestamp } = {}
) {
  const safeMins = clampDurationMinutes(suggestion?.durationMinutes, 30);
  const exercises = (Array.isArray(suggestion?.exercises) ? suggestion.exercises : []).map(
    (ex) => ({
      exerciseId: null,
      name: String(ex?.name || "Exercise"),
      muscleGroup: String(ex?.muscleGroup || ""),
      equipment: String(ex?.equipment || ""),
      met: typeof ex?.met === "number" && Number.isFinite(ex.met) ? ex.met : 4.8,
      sets: Array.from(
        { length: Math.max(1, Math.min(8, Math.round(Number(ex?.sets) || 3))) },
        () => ({
          weightKg: null,
          reps: typeof ex?.reps === "number" ? ex.reps : null,
          completed: true,
          formScore: null,
        })
      ),
    })
  );

  const log = {
    id: id || generateUuidV4(),
    dateKey: dayKey || getLogicalDayKey(),
    timestamp: typeof timestamp === "number" ? timestamp : Date.now(),
    name: String(suggestion?.title || "Strength workout"),
    source: "recommended",
    durationSeconds: safeMins * 60,
    exercises,
  };

  const fallbackBurn = estimateWorkoutBurnKcal(log, safeWeightKg(weightKg));
  const explicitBurn = Number(suggestion?.estimatedBurnKcal);
  log.estimatedKcalBurned =
    Number.isFinite(explicitBurn) && explicitBurn > 0
      ? Math.round(explicitBurn)
      : fallbackBurn;
  return log;
}

/**
 * Build a quick-log workout entry from preset key, optional custom name, and minutes.
 */
export function buildQuickWorkoutLog({
  presetKey = "strength",
  customName = "",
  durationMinutes = 30,
  dayKey,
  weightKg = DEFAULT_WEIGHT_KG,
  id,
  timestamp,
} = {}) {
  const preset =
    ACTIVITY_PRESETS.find((item) => item.key === presetKey) || ACTIVITY_PRESETS[0];
  const mins = clampDurationMinutes(durationMinutes, 30);
  const name = String(customName || "").trim().slice(0, 80) || preset.label;
  const burnKcal = computeWorkoutBurnKcal({
    met: preset.met,
    weightKg,
    durationMinutes: mins,
  });

  return {
    id: id || generateUuidV4(),
    dateKey: dayKey || getLogicalDayKey(),
    timestamp: typeof timestamp === "number" ? timestamp : Date.now(),
    name,
    source: "quick-log",
    durationSeconds: mins * 60,
    estimatedKcalBurned: burnKcal,
    exercises: [
      {
        exerciseId: null,
        name,
        muscleGroup: "",
        equipment: "",
        met: preset.met,
        sets: [{ weightKg: null, reps: null, completed: true, formScore: null }],
      },
    ],
  };
}

/**
 * Combine machine setupSteps and howToSteps into a clean ordered list for MachineScreen.
 * @param {object | null} result
 * @returns {string[]}
 */
export function buildMachineSteps(result) {
  if (!result || typeof result !== "object") return [];
  const setup = Array.isArray(result.setupSteps)
    ? result.setupSteps.map((s) => String(s || "").trim()).filter(Boolean)
    : [];
  const howTo = Array.isArray(result.howToSteps)
    ? result.howToSteps.map((s) => String(s || "").trim()).filter(Boolean)
    : [];

  const combined = [...setup, ...howTo];
  const seen = new Set();
  const deduped = [];
  for (const step of combined) {
    const key = step.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(step);
    if (deduped.length >= 6) break;
  }
  return deduped;
}

/**
 * Build the quiet safety and target-muscle line under the ordered steps.
 * @param {object | null} result
 * @returns {string}
 */
export function buildMachineNote(result) {
  if (!result || typeof result !== "object") {
    return "Start light, and ask the trainer if anything hurts.";
  }
  const muscles = Array.isArray(result.targetMuscles)
    ? result.targetMuscles.map((m) => String(m || "").trim().toLowerCase()).filter(Boolean)
    : [];

  let muscleSentence = "";
  if (muscles.length === 1) {
    muscleSentence = `Works your ${muscles[0]}.`;
  } else if (muscles.length === 2) {
    muscleSentence = `Works your ${muscles[0]} and ${muscles[1]}.`;
  } else if (muscles.length >= 3) {
    muscleSentence = `Works your ${muscles[0]}, ${muscles[1]} and ${muscles[2]}.`;
  }

  const safety = "Start light, and ask the trainer if anything hurts.";
  return muscleSentence ? `${muscleSentence} ${safety}` : safety;
}

/**
 * Build spoken text for audio guide fallback when server TTS is unavailable.
 * @param {object | null} result
 * @returns {string}
 */
export function buildMachineSpokenText(result) {
  if (!result || typeof result !== "object") return "";
  if (typeof result.spokenSummary === "string" && result.spokenSummary.trim()) {
    return result.spokenSummary.trim();
  }
  const steps = buildMachineSteps(result);
  return [result.name, ...steps, buildMachineNote(result)].filter(Boolean).join(". ");
}

/**
 * Map Veo video generation errors to clear, honest user copy.
 * @param {unknown} err
 * @returns {string}
 */
export function formatVideoError(err) {
  const code = err?.code || "";
  if (code === "VIDEO_FILTERED") {
    return "The safety filter skipped this clip. Try a clearer photo focused only on the machine, or follow the steps above.";
  }
  if (code === "VIDEO_NOT_CONFIGURED") {
    return "Demo videos aren’t switched on for this server yet. Your steps and audio guide are ready above.";
  }
  if (code === "TIMEOUT") {
    return "Making the video took too long. Try again, or follow the steps above.";
  }
  return (
    err?.message ||
    "Could not make the demo video right now. Your steps and audio guide are still ready above."
  );
}
