export const SEX_OPTIONS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "prefer_not_to_say", label: "Prefer not to say" }
];

export const ACTIVITY_OPTIONS = [
  { value: "sitting", label: "Mostly sitting", multiplier: 1.4 },
  { value: "walking", label: "Walk a lot", multiplier: 1.6 },
  { value: "sport", label: "Regular sport", multiplier: 1.75 }
];

export const GOAL_OPTIONS = [
  { value: "lose", label: "Lose" },
  { value: "maintain", label: "Maintain" },
  { value: "gain", label: "Gain" }
];

export const DIET_OPTIONS = [
  { value: "veg", label: "Vegetarian" },
  { value: "egg", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" }
];

import {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG
} from "../../../data/limits.js";

export {
  AGE_MAX,
  AGE_MIN,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG
};
import { formatNumber } from "./nutrition.js";

/**
 * Format a single clear target diff sentence for YouTargetsScreen.
 * Example: "Target updated: 2,450 → 2,520 kcal, 82 → 84 g protein."
 */
export function formatTargetDiffMessage(oldKcal, newKcal, oldProtein, newProtein) {
  const prevK = Math.round(Number(oldKcal));
  const nextK = Math.round(Number(newKcal));
  const prevP = Math.round(Number(oldProtein));
  const nextP = Math.round(Number(newProtein));

  const kcalChanged = Number.isFinite(prevK) && Number.isFinite(nextK) && prevK !== nextK;
  const proteinChanged = Number.isFinite(prevP) && Number.isFinite(nextP) && prevP !== nextP;

  if (!kcalChanged && !proteinChanged) return "";

  const parts = [];
  if (kcalChanged) {
    parts.push(`${formatNumber(prevK)} → ${formatNumber(nextK)} kcal`);
  }
  if (proteinChanged) {
    parts.push(`${formatNumber(prevP)} → ${formatNumber(nextP)} g protein`);
  }
  return `Target updated: ${parts.join(", ")}.`;
}

/**
 * Compute calorie/protein target difference between previous and updated targets.
 * Returns null if either side is invalid or neither value changed.
 */
export function computeTargetDiff(prevTargets, nextTargets) {
  if (!prevTargets || !nextTargets) return null;
  if (prevTargets.valid === false || nextTargets.valid === false) return null;

  const oldKcal = Math.round(Number(prevTargets.kcal));
  const newKcal = Math.round(Number(nextTargets.kcal));
  const oldProtein = Math.round(Number(prevTargets.protein));
  const newProtein = Math.round(Number(nextTargets.protein));

  if (
    !Number.isFinite(oldKcal) ||
    !Number.isFinite(newKcal) ||
    !Number.isFinite(oldProtein) ||
    !Number.isFinite(newProtein)
  ) {
    return null;
  }

  const message = formatTargetDiffMessage(oldKcal, newKcal, oldProtein, newProtein);
  if (!message) return null;

  return {
    oldKcal,
    newKcal,
    oldProtein,
    newProtein,
    message
  };
}

export const MIN_DAILY_KCAL = 1500;
export const BMI_MIN_REF = 18.5;
export const BMI_MAX_REF = 25;

const ACTIVITY_MULTIPLIERS = {
  sitting: 1.4,
  walking: 1.6,
  sport: 1.75
};

const VALID_SEX = new Set(["female", "male", "prefer_not_to_say"]);
const VALID_GOAL = new Set(["lose", "maintain", "gain"]);
const VALID_DIET = new Set(["veg", "egg", "nonveg"]);

function round1(value) {
  return Math.round(value * 10) / 10;
}

function roundTo10(value) {
  return Math.round(value / 10) * 10;
}

/**
 * Compute BMI and underweight status from weight (kg) and height (cm).
 * Returns null values when inputs are outside sensible numeric bounds.
 * @param {number} weightKg
 * @param {number} heightCm
 * @returns {{ bmi: number | null, isUnderweight: boolean }}
 */
export function computeBmiStatus(weightKg, heightCm) {
  if (
    typeof weightKg !== "number" ||
    !Number.isFinite(weightKg) ||
    weightKg < WEIGHT_MIN_KG ||
    weightKg > WEIGHT_MAX_KG ||
    typeof heightCm !== "number" ||
    !Number.isFinite(heightCm) ||
    heightCm < HEIGHT_MIN_CM ||
    heightCm > HEIGHT_MAX_CM
  ) {
    return { bmi: null, isUnderweight: false };
  }

  const heightM = heightCm / 100;
  const rawBmi = weightKg / (heightM * heightM);
  const bmi = round1(rawBmi);
  const isUnderweight = rawBmi < BMI_MIN_REF - 1e-6;
  return { bmi, isUnderweight };
}

function invalidResult(error, extras = {}) {
  return {
    valid: false,
    error,
    bmi: extras.bmi ?? null,
    isUnderweight: Boolean(extras.isUnderweight),
    referenceWeightKg: null,
    restingKcal: null,
    maintenanceKcal: null,
    effectiveGoal: null,
    goalAdjustedNote: null,
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
    explanation: ""
  };
}

function buildExplanation(goal, effectiveGoal) {
  if (goal === "lose" && effectiveGoal === "maintain") {
    return "These rough daily targets are set at the 1,500 kcal daily minimum for maintenance because lowering further would drop below safe daily energy needs.";
  }
  if (effectiveGoal === "lose") {
    return "These rough daily targets start from your estimated resting energy at a healthy reference weight, scaled for your activity level with a gentle 15% reduction.";
  }
  if (effectiveGoal === "gain") {
    return "These rough daily targets start from your estimated resting energy at a healthy reference weight, scaled for your activity level with a 10% surplus and extra protein.";
  }
  return "These rough daily targets start from your estimated resting energy at a healthy reference weight, scaled for your activity level to maintain your current weight.";
}

/**
 * Compute rough daily calorie and macro targets from a user profile.
 * All personal measurements stay in the browser.
 * @param {{
 *   weightKg: number,
 *   heightCm: number,
 *   age: number,
 *   sex: "female" | "male" | "prefer_not_to_say",
 *   activity: "sitting" | "walking" | "sport",
 *   goal: "lose" | "maintain" | "gain",
 *   diet?: "veg" | "egg" | "nonveg"
 * }} profile
 */
export function computeTargets(profile) {
  if (!profile || typeof profile !== "object") {
    return invalidResult("Please fill in your setup details.");
  }

  const weightKg = Number(profile.weightKg);
  const heightCm = Number(profile.heightCm);
  const age = Number(profile.age);

  if (!Number.isFinite(weightKg) || weightKg < WEIGHT_MIN_KG || weightKg > WEIGHT_MAX_KG) {
    return invalidResult(`Please enter a weight between ${WEIGHT_MIN_KG} kg and ${WEIGHT_MAX_KG} kg.`);
  }

  if (!Number.isFinite(heightCm) || heightCm < HEIGHT_MIN_CM || heightCm > HEIGHT_MAX_CM) {
    return invalidResult(`Please enter a height between ${HEIGHT_MIN_CM} cm and ${HEIGHT_MAX_CM} cm.`);
  }

  const { bmi, isUnderweight } = computeBmiStatus(weightKg, heightCm);

  if (!Number.isFinite(age) || age <= 0) {
    return invalidResult("Please enter your age in years.", { bmi, isUnderweight });
  }

  if (age < AGE_MIN) {
    return invalidResult("Plate Copilot is only for users aged 18 and older.", { bmi, isUnderweight });
  }

  if (age > AGE_MAX) {
    return invalidResult(`Please enter an age between ${AGE_MIN} and ${AGE_MAX}.`, { bmi, isUnderweight });
  }

  if (!VALID_SEX.has(profile.sex)) {
    return invalidResult("Please choose female, male, or prefer not to say.", { bmi, isUnderweight });
  }

  const activityMultiplier = ACTIVITY_MULTIPLIERS[profile.activity];
  if (!activityMultiplier) {
    return invalidResult("Please choose your usual activity level.", { bmi, isUnderweight });
  }

  if (!VALID_GOAL.has(profile.goal)) {
    return invalidResult("Please choose whether to lose, maintain, or gain weight.", { bmi, isUnderweight });
  }

  if (profile.diet !== undefined && !VALID_DIET.has(profile.diet)) {
    return invalidResult("Please choose your diet preference.", { bmi, isUnderweight });
  }

  if (isUnderweight && profile.goal === "lose") {
    return invalidResult(
      "Your BMI is under 18.5, so weight loss cannot be chosen. Please pick Maintain or Gain instead to make sure you eat enough.",
      { bmi, isUnderweight: true }
    );
  }

  const heightM = heightCm / 100;
  const minHealthyWeight = BMI_MIN_REF * heightM * heightM;
  const maxHealthyWeight = BMI_MAX_REF * heightM * heightM;
  const refWeightRaw = Math.min(maxHealthyWeight, Math.max(minHealthyWeight, weightKg));
  const referenceWeightKg = round1(refWeightRaw);

  const baseResting = 10 * refWeightRaw + 6.25 * heightCm - 5 * age;
  let sexOffset = -78;
  if (profile.sex === "male") sexOffset = 5;
  else if (profile.sex === "female") sexOffset = -161;

  const restingRaw = baseResting + sexOffset;
  const maintenanceRaw = restingRaw * activityMultiplier;
  const restingKcal = Math.round(restingRaw);
  const maintenanceKcal = Math.round(maintenanceRaw);

  const energyFloor = Math.max(MIN_DAILY_KCAL, restingRaw);
  let effectiveGoal = profile.goal;
  let goalAdjustedNote = null;
  let targetRaw = maintenanceRaw;

  if (profile.goal === "lose") {
    const rawLose = maintenanceRaw * 0.85;
    const clampedLose = Math.max(rawLose, energyFloor);
    if (roundTo10(clampedLose) >= roundTo10(maintenanceRaw) || clampedLose >= maintenanceRaw) {
      effectiveGoal = "maintain";
      targetRaw = Math.max(maintenanceRaw, energyFloor);
      goalAdjustedNote =
        "Because daily targets never go below 1,500 kcal or resting energy, weight loss would not be below maintenance here, so your target is set to maintain.";
    } else {
      targetRaw = clampedLose;
      if (rawLose < energyFloor) {
        goalAdjustedNote =
          energyFloor === MIN_DAILY_KCAL
            ? "Your weight-loss target was raised to the 1,500 kcal daily minimum."
            : "Your weight-loss target was raised to match your resting energy.";
      }
    }
  } else if (profile.goal === "gain") {
    const rawGain = maintenanceRaw * 1.1;
    targetRaw = Math.max(rawGain, energyFloor);
    if (rawGain < energyFloor) {
      goalAdjustedNote = "Your target was raised to the 1,500 kcal daily minimum.";
    }
  } else {
    targetRaw = Math.max(maintenanceRaw, energyFloor);
    if (maintenanceRaw < energyFloor) {
      goalAdjustedNote = "Your target was raised to the 1,500 kcal daily minimum.";
    }
  }

  let kcal = roundTo10(targetRaw);
  const minAllowedKcal = Math.max(MIN_DAILY_KCAL, Math.ceil(restingRaw / 10) * 10);
  if (kcal < minAllowedKcal) {
    kcal = minAllowedKcal;
  }

  const proteinFactor = effectiveGoal === "gain" ? 1.6 : 1.2;
  const protein = Math.round(proteinFactor * refWeightRaw);
  const fat = Math.round((0.27 * kcal) / 9);
  const remainingCarbsKcal = Math.max(0, kcal - protein * 4 - fat * 9);
  const carbs = Math.round(remainingCarbsKcal / 4);

  return {
    valid: true,
    error: null,
    bmi,
    isUnderweight,
    referenceWeightKg,
    restingKcal,
    maintenanceKcal,
    effectiveGoal,
    goalAdjustedNote,
    kcal,
    protein,
    carbs,
    fat,
    explanation: buildExplanation(profile.goal, effectiveGoal)
  };
}
