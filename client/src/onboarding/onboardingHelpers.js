import { ALLERGEN_OPTIONS, getAllergenLabel, normalizeAllergies } from "../lib/allergens.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import {
  AGE_MAX,
  AGE_MIN,
  computeBmiStatus,
  computeTargets,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG
} from "../lib/targets.js";

export const SAMPLE_MENU_URL = "/sample-menu.png";

export const ONBOARDING_WEIGHT_MIN_KG = 20;
export const ONBOARDING_WEIGHT_MAX_KG = 300;
export const ONBOARDING_HEIGHT_MIN_CM = 120;
export const ONBOARDING_HEIGHT_MAX_CM = 230;

export const REQUIRED_PROFILE_FIELDS = Object.freeze([
  "age",
  "sex",
  "weightKg",
  "heightCm",
  "activity",
  "goal",
  "diet"
]);

export const EMPTY_ONBOARDING_PROFILE = Object.freeze({
  age: null,
  sex: null,
  weightKg: null,
  heightCm: null,
  activity: null,
  goal: null,
  diet: null
});

export const DEFAULT_ONBOARDING_PROFILE = EMPTY_ONBOARDING_PROFILE;

export const WELCOME_TRAY_ITEMS = Object.freeze([
  Object.freeze({ dish: "Chapati", count: 3, unit: "pieces" }),
  Object.freeze({ dish: "Paneer curry", count: 1, unit: "katori" }),
  Object.freeze({ dish: "Yellow dal", count: 1, unit: "katori" }),
  Object.freeze({ dish: "Curd", count: 1, unit: "katori" })
]);

export const SEX_CHOICES = Object.freeze([
  Object.freeze({ value: "male", label: "male" }),
  Object.freeze({ value: "female", label: "female" }),
  Object.freeze({ value: "prefer_not_to_say", label: "prefer not to say" })
]);

export const ACTIVITY_CHOICES = Object.freeze([
  Object.freeze({ value: "sitting", label: "mostly sit", description: "Desk or study most of the day" }),
  Object.freeze({ value: "walking", label: "walk a lot", description: "Walk across campus most days" }),
  Object.freeze({ value: "sport", label: "play sport or lift", description: "Regular sport, running or gym" })
]);

export const GOAL_CHOICES = Object.freeze([
  Object.freeze({ value: "lose", label: "lose weight" }),
  Object.freeze({ value: "maintain", label: "stay the same" }),
  Object.freeze({ value: "gain", label: "gain muscle" })
]);

export const DIET_CHOICES = Object.freeze([
  Object.freeze({ value: "veg", label: "veg" }),
  Object.freeze({ value: "egg", label: "veg and egg" }),
  Object.freeze({ value: "nonveg", label: "non-veg" })
]);

export const WEEK_DAY_ORDER = Object.freeze([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday"
]);

const DAY_LABELS = Object.freeze({
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
  any: "Any day"
});

const MEAL_KEYS = ["breakfast", "lunch", "snacks", "dinner"];

export const BMI_LOSE_WARNING =
  "Your BMI is under 18.5, so we can’t set a weight-loss plan. Pick stay the same or gain muscle.";

function findChoiceLabel(choices, value, fallback) {
  const match = choices.find((opt) => opt.value === value);
  return match ? match.label : fallback;
}

export function formatAgeLabel(age) {
  if (age === null || age === undefined || age === "") return "age";
  const n = Number(age);
  if (!Number.isFinite(n) || n <= 0) return "age";
  return String(Math.round(n));
}

export function formatSexLabel(sex) {
  return findChoiceLabel(SEX_CHOICES, sex, "sex");
}

export function formatActivityLabel(activity) {
  return findChoiceLabel(ACTIVITY_CHOICES, activity, "activity");
}

export function formatGoalLabel(goal) {
  return findChoiceLabel(GOAL_CHOICES, goal, "goal");
}

export function formatDietLabel(diet) {
  return findChoiceLabel(DIET_CHOICES, diet, "diet");
}

export function formatWeightLabel(weightKg) {
  if (weightKg === null || weightKg === undefined || weightKg === "") return "weight";
  const n = Number(weightKg);
  if (!Number.isFinite(n) || n <= 0) return "weight";
  const rounded = Math.round(n * 10) / 10;
  return formatNumberUnit(rounded, "kg");
}

export function formatHeightLabel(heightCm) {
  if (heightCm === null || heightCm === undefined || heightCm === "") return "height";
  const n = Number(heightCm);
  if (!Number.isFinite(n) || n <= 0) return "height";
  const rounded = Math.round(n);
  return formatNumberUnit(rounded, "cm");
}

export function isProfileComplete(profile) {
  if (!profile || typeof profile !== "object") return false;
  return REQUIRED_PROFILE_FIELDS.every(
    (field) => profile[field] !== null && profile[field] !== undefined && profile[field] !== ""
  );
}

export function formatAllergiesLabel(allergies) {
  const normalized = normalizeAllergies(allergies);
  if (normalized.length === 0) return "no allergies";
  const names = normalized.map((id) => getAllergenLabel(id).toLowerCase());
  if (names.length === 1) return `${names[0]} allergy`;
  if (names.length === 2) return `${names[0]} and ${names[1]} allergies`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} allergies`;
}

export function getAllergenChoices() {
  return ALLERGEN_OPTIONS.map((opt) => ({
    id: opt.id,
    label: opt.buttonLabel || opt.label
  }));
}

export function normalizeOnboardingProfile(input) {
  const src = input && typeof input === "object" ? input : {};
  const validSex = SEX_CHOICES.some((o) => o.value === src.sex);
  const validActivity = ACTIVITY_CHOICES.some((o) => o.value === src.activity);
  const validGoal = GOAL_CHOICES.some((o) => o.value === src.goal);
  const validDiet = DIET_CHOICES.some((o) => o.value === src.diet);

  const hasAge = src.age !== null && src.age !== undefined && src.age !== "";
  const hasWeight = src.weightKg !== null && src.weightKg !== undefined && src.weightKg !== "";
  const hasHeight = src.heightCm !== null && src.heightCm !== undefined && src.heightCm !== "";

  const age = hasAge ? Number(src.age) : NaN;
  const weightKg = hasWeight ? Number(src.weightKg) : NaN;
  const heightCm = hasHeight ? Number(src.heightCm) : NaN;

  return {
    age: Number.isFinite(age) && age > 0 ? Math.round(age) : null,
    sex: validSex ? src.sex : null,
    weightKg:
      Number.isFinite(weightKg) && weightKg > 0
        ? Math.round(weightKg * 10) / 10
        : null,
    heightCm:
      Number.isFinite(heightCm) && heightCm > 0
        ? Math.round(heightCm)
        : null,
    activity: validActivity ? src.activity : null,
    goal: validGoal ? src.goal : null,
    diet: validDiet ? src.diet : null
  };
}

export function validateProfileField(field, rawValue) {
  if (field === "age") {
    const n = Number(rawValue);
    if (rawValue === "" || rawValue === null || rawValue === undefined || !Number.isFinite(n)) {
      return { valid: false, value: null, error: "Enter your age in whole years." };
    }
    if (!Number.isInteger(n)) {
      return { valid: false, value: null, error: "Use a whole number for age." };
    }
    if (n < AGE_MIN) {
      return { valid: false, value: null, error: "Plate Copilot is only for adults aged 18 or older." };
    }
    if (n > AGE_MAX) {
      return { valid: false, value: null, error: `Enter an age between ${AGE_MIN} and ${AGE_MAX}.` };
    }
    return { valid: true, value: n, error: null };
  }

  if (field === "weightKg") {
    const n = Number(rawValue);
    if (rawValue === "" || rawValue === null || rawValue === undefined || !Number.isFinite(n)) {
      return { valid: false, value: null, error: "Enter your weight in kg." };
    }
    if (n < ONBOARDING_WEIGHT_MIN_KG || n > ONBOARDING_WEIGHT_MAX_KG) {
      return {
        valid: false,
        value: null,
        error: `Enter a weight between ${ONBOARDING_WEIGHT_MIN_KG} and ${formatNumberUnit(ONBOARDING_WEIGHT_MAX_KG, "kg")}.`
      };
    }
    return { valid: true, value: Math.round(n * 10) / 10, error: null };
  }

  if (field === "heightCm") {
    const n = Number(rawValue);
    if (rawValue === "" || rawValue === null || rawValue === undefined || !Number.isFinite(n)) {
      return { valid: false, value: null, error: "Enter your height in cm." };
    }
    if (n < ONBOARDING_HEIGHT_MIN_CM || n > ONBOARDING_HEIGHT_MAX_CM) {
      return {
        valid: false,
        value: null,
        error: `Enter a height between ${ONBOARDING_HEIGHT_MIN_CM} and ${formatNumberUnit(ONBOARDING_HEIGHT_MAX_CM, "cm")}.`
      };
    }
    return { valid: true, value: Math.round(n), error: null };
  }

  if (field === "sex") {
    if (!SEX_CHOICES.some((o) => o.value === rawValue)) {
      return { valid: false, value: null, error: "Pick male, female or prefer not to say." };
    }
    return { valid: true, value: rawValue, error: null };
  }

  if (field === "activity") {
    if (!ACTIVITY_CHOICES.some((o) => o.value === rawValue)) {
      return { valid: false, value: null, error: "Pick how active you are." };
    }
    return { valid: true, value: rawValue, error: null };
  }

  if (field === "goal") {
    if (!GOAL_CHOICES.some((o) => o.value === rawValue)) {
      return { valid: false, value: null, error: "Pick a goal." };
    }
    return { valid: true, value: rawValue, error: null };
  }

  if (field === "diet") {
    if (!DIET_CHOICES.some((o) => o.value === rawValue)) {
      return { valid: false, value: null, error: "Pick what you eat." };
    }
    return { valid: true, value: rawValue, error: null };
  }

  return { valid: true, value: rawValue, error: null };
}

export function evaluateProfile(profile) {
  const safe = profile && typeof profile === "object" ? profile : EMPTY_ONBOARDING_PROFILE;

  const missingFields = REQUIRED_PROFILE_FIELDS.filter(
    (field) => safe[field] === null || safe[field] === undefined || safe[field] === ""
  );

  const hasWeightNum =
    safe.weightKg !== null &&
    safe.weightKg !== undefined &&
    safe.weightKg !== "" &&
    Number.isFinite(Number(safe.weightKg)) &&
    Number(safe.weightKg) > 0;
  const hasHeightNum =
    safe.heightCm !== null &&
    safe.heightCm !== undefined &&
    safe.heightCm !== "" &&
    Number.isFinite(Number(safe.heightCm)) &&
    Number(safe.heightCm) > 0;
  const bmiStatus =
    hasWeightNum && hasHeightNum
      ? computeBmiStatus(Number(safe.weightKg), Number(safe.heightCm))
      : { bmi: null, isUnderweight: false };
  const bmi = bmiStatus.bmi;
  const isUnderweight = Boolean(bmiStatus.isUnderweight);
  const loseBlocked = isUnderweight;

  for (const field of REQUIRED_PROFILE_FIELDS) {
    const val = safe[field];
    if (val === null || val === undefined || val === "") continue;
    const check = validateProfileField(field, val);
    if (!check.valid) {
      return {
        valid: false,
        complete: false,
        incomplete: missingFields.length > 0,
        missingFields,
        error: check.error,
        bmi,
        isUnderweight,
        loseBlocked,
        targets: null,
        targetSummary: ""
      };
    }
  }

  if (isUnderweight && safe.goal === "lose") {
    return {
      valid: false,
      complete: missingFields.length === 0,
      incomplete: missingFields.length > 0,
      missingFields,
      error: BMI_LOSE_WARNING,
      bmi,
      isUnderweight: true,
      loseBlocked: true,
      targets: null,
      targetSummary: ""
    };
  }

  if (missingFields.length > 0) {
    return {
      valid: false,
      complete: false,
      incomplete: true,
      missingFields,
      error: "Fill in every blank to continue.",
      bmi,
      isUnderweight,
      loseBlocked,
      targets: null,
      targetSummary: ""
    };
  }

  const ageCheck = validateProfileField("age", safe.age);
  const weightCheck = validateProfileField("weightKg", safe.weightKg);
  const heightCheck = validateProfileField("heightCm", safe.heightCm);

  // Clamp check for targets.js narrower bounds (25-250 kg, 100-250 cm)
  if (weightCheck.value < WEIGHT_MIN_KG || weightCheck.value > WEIGHT_MAX_KG) {
    return {
      valid: false,
      complete: true,
      incomplete: false,
      missingFields: [],
      error: `Enter a weight between ${WEIGHT_MIN_KG} and ${formatNumberUnit(WEIGHT_MAX_KG, "kg")} to work out targets.`,
      bmi,
      isUnderweight,
      loseBlocked,
      targets: null,
      targetSummary: ""
    };
  }
  if (heightCheck.value < HEIGHT_MIN_CM || heightCheck.value > HEIGHT_MAX_CM) {
    return {
      valid: false,
      complete: true,
      incomplete: false,
      missingFields: [],
      error: `Enter a height between ${HEIGHT_MIN_CM} and ${formatNumberUnit(HEIGHT_MAX_CM, "cm")} to work out targets.`,
      bmi,
      isUnderweight,
      loseBlocked,
      targets: null,
      targetSummary: ""
    };
  }

  const normalized = {
    age: ageCheck.value,
    sex: safe.sex,
    weightKg: weightCheck.value,
    heightCm: heightCheck.value,
    activity: safe.activity,
    goal: safe.goal,
    diet: safe.diet
  };

  const targets = computeTargets(normalized);
  if (!targets.valid) {
    return {
      valid: false,
      complete: true,
      incomplete: false,
      missingFields: [],
      error: targets.isUnderweight && safe.goal === "lose" ? BMI_LOSE_WARNING : targets.error,
      bmi: targets.bmi,
      isUnderweight: targets.isUnderweight,
      loseBlocked: targets.isUnderweight,
      targets,
      targetSummary: ""
    };
  }

  const kcalText = formatNumberUnit(targets.kcal.toLocaleString("en-IN"), "kcal");
  const proteinText = formatNumberUnit(targets.protein, "g");
  return {
    valid: true,
    complete: true,
    incomplete: false,
    missingFields: [],
    error: null,
    bmi: targets.bmi,
    isUnderweight: targets.isUnderweight,
    loseBlocked: targets.isUnderweight,
    targets,
    targetSummary: `About ${kcalText} and ${proteinText} protein a day.`
  };
}

export function formatDayName(dayKey) {
  if (typeof dayKey !== "string") return "";
  const lower = dayKey.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(DAY_LABELS, lower)) {
    return DAY_LABELS[lower];
  }
  return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : "";
}

export function countDayDishes(dayEntry) {
  const meals = dayEntry?.meals;
  if (!meals || typeof meals !== "object") return 0;
  let total = 0;
  for (const key of MEAL_KEYS) {
    if (Array.isArray(meals[key])) {
      total += meals[key].length;
    }
  }
  return total;
}

export function formatDishCountLabel(count) {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.round(count) : 0;
  if (safeCount === 0) return "No dishes";
  return formatNumberUnit(safeCount, safeCount === 1 ? "dish" : "dishes");
}

export function summarizeMenuDays(menu) {
  const rawDays = Array.isArray(menu?.days) ? menu.days : [];
  const orderMap = new Map(WEEK_DAY_ORDER.map((day, idx) => [day, idx]));
  const items = rawDays
    .filter((entry) => entry && typeof entry.day === "string" && entry.day.trim())
    .map((entry) => {
      const dayKey = entry.day.trim().toLowerCase();
      const dishCount = countDayDishes(entry);
      return {
        day: dayKey,
        label: formatDayName(dayKey),
        dishCount,
        countLabel: formatDishCountLabel(dishCount)
      };
    });

  items.sort((a, b) => {
    const ai = orderMap.has(a.day) ? orderMap.get(a.day) : 99;
    const bi = orderMap.has(b.day) ? orderMap.get(b.day) : 99;
    if (ai !== bi) return ai - bi;
    return a.label.localeCompare(b.label);
  });

  return items;
}

export function getReadingStageLabel(elapsedSeconds) {
  const s = Number.isFinite(elapsedSeconds) && elapsedSeconds >= 0 ? Math.floor(elapsedSeconds) : 0;
  if (s < 3) return "Uploading menu";
  if (s < 18) return "Reading days and dishes";
  return "Still reading — dense menus take a little longer";
}

export function formatElapsedReading(elapsedSeconds) {
  const s = Number.isFinite(elapsedSeconds) && elapsedSeconds >= 0 ? Math.floor(elapsedSeconds) : 0;
  if (s === 0) return "Starting";
  return formatNumberUnit(s, "s");
}

/**
 * Check whether `/sample-menu.png` exists and is actually an image (never a 200 HTML SPA fallback).
 * @param {Function} [fetchImpl]
 * @param {string} [url]
 * @returns {Promise<boolean>}
 */
export async function checkSampleMenuAvailable(fetchImpl = globalThis.fetch, url = SAMPLE_MENU_URL) {
  if (typeof fetchImpl !== "function") return false;
  try {
    const response = await fetchImpl(url, { method: "HEAD" });
    if (!response || response.status !== 200) return false;
    const contentType = response.headers?.get?.("content-type") || "";
    return contentType.toLowerCase().trim().startsWith("image/");
  } catch {
    return false;
  }
}

/**
 * Fetch `/sample-menu.png` as a real File (or named Blob) to pass through `/api/menu`.
 * @param {Function} [fetchImpl]
 * @param {string} [url]
 * @returns {Promise<File | Blob>}
 */
export async function fetchSampleMenuFile(fetchImpl = globalThis.fetch, url = SAMPLE_MENU_URL) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Could not load the sample menu.");
  }
  const response = await fetchImpl(url, { method: "GET" });
  if (!response || response.status !== 200) {
    throw new Error("Sample menu is not available right now.");
  }
  const contentType = (response.headers?.get?.("content-type") || "").toLowerCase().trim();
  if (!contentType.startsWith("image/")) {
    throw new Error("Sample menu file is not a valid image.");
  }
  const blob = await response.blob();
  const mime = blob.type || contentType.split(";")[0].trim() || "image/png";
  if (typeof File === "function") {
    return new File([blob], "sample-menu.png", { type: mime });
  }
  return blob;
}

/**
 * Item 22: Synchronize multi-step onboarding/upload flow steps with browser History API
 * so browser Back matches in-app Back step-for-step with zero dead presses or duplicate pushes.
 * @param {{
 *   flowId: string,
 *   initialStep: string,
 *   windowObj?: Window | object | null,
 *   onStepChange?: (step: string, state: object) => void
 * }} options
 */
export function createStepHistoryController({
  flowId,
  initialStep,
  windowObj = typeof window !== "undefined" ? window : null,
  onStepChange
}) {
  let currentStep = initialStep;
  let currentDepth = 0;

  const historyApi = windowObj?.history;
  const hasHistory =
    Boolean(historyApi) &&
    typeof historyApi.pushState === "function" &&
    typeof historyApi.replaceState === "function";

  const makeEntry = (step, depth) => ({
    ...(historyApi?.state && typeof historyApi.state === "object" ? historyApi.state : {}),
    pcFlow: flowId,
    step,
    depth
  });

  if (hasHistory) {
    const existing = historyApi.state;
    if (
      existing &&
      typeof existing === "object" &&
      existing.pcFlow === flowId &&
      typeof existing.step === "string"
    ) {
      currentStep = existing.step;
      currentDepth = Number.isInteger(existing.depth) && existing.depth >= 0 ? existing.depth : 0;
    } else {
      historyApi.replaceState(makeEntry(initialStep, 0), "");
    }
  }

  const handlePopState = (event) => {
    const next = event?.state;
    if (!next || typeof next !== "object" || next.pcFlow !== flowId || typeof next.step !== "string") {
      return;
    }
    currentStep = next.step;
    currentDepth = Number.isInteger(next.depth) && next.depth >= 0 ? next.depth : 0;
    onStepChange?.(currentStep, next);
  };

  if (windowObj && typeof windowObj.addEventListener === "function") {
    windowObj.addEventListener("popstate", handlePopState);
  }

  return {
    getStep() {
      return currentStep;
    },
    getDepth() {
      return currentDepth;
    },
    push(nextStep) {
      if (!nextStep || nextStep === currentStep) return;
      currentStep = nextStep;
      currentDepth += 1;
      if (hasHistory) {
        historyApi.pushState(makeEntry(nextStep, currentDepth), "");
      }
      onStepChange?.(currentStep, { pcFlow: flowId, step: currentStep, depth: currentDepth });
    },
    replace(nextStep) {
      if (!nextStep) return;
      currentStep = nextStep;
      if (hasHistory) {
        historyApi.replaceState(makeEntry(nextStep, currentDepth), "");
      }
      onStepChange?.(currentStep, { pcFlow: flowId, step: currentStep, depth: currentDepth });
    },
    back() {
      if (currentDepth <= 0) return false;
      if (hasHistory && typeof historyApi.back === "function") {
        historyApi.back();
        return true;
      }
      currentDepth -= 1;
      return true;
    },
    dispose() {
      if (windowObj && typeof windowObj.removeEventListener === "function") {
        windowObj.removeEventListener("popstate", handlePopState);
      }
    }
  };
}
