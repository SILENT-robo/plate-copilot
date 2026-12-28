/**
 * Strict validation and sanitization for Workout AI requests and Gemini outputs.
 */

import { AppError } from './errors.js';

export const EQUIPMENT_CATEGORIES = [
  'free_weights',
  'machines',
  'cables',
  'cardio',
  'bodyweight',
  'benches_racks',
  'accessories',
  'other',
];

export const WORKOUT_GOALS = ['lose', 'maintain', 'gain'];
export const WORKOUT_EXPERIENCE_LEVELS = ['beginner', 'intermediate', 'advanced'];
export const BODY_SEX_OPTIONS = ['male', 'female', 'other'];

export const MAX_EQUIPMENT_ITEMS = 50;
export const MAX_EQUIPMENT_NAME_LENGTH = 80;
export const MAX_EQUIPMENT_NOTES_LENGTH = 120;
export const MAX_PLAN_DAYS = 6;
export const MAX_EXERCISES_PER_DAY = 10;
export const MAX_JOINT_ANGLES = 10;
export const MAX_SUMMARY_FAULTS = 20;
export const MAX_REVIEW_BULLETS = 4;

const EQUIPMENT_CATEGORY_SET = new Set(EQUIPMENT_CATEGORIES);
const GOAL_SET = new Set(WORKOUT_GOALS);
const EXPERIENCE_SET = new Set(WORKOUT_EXPERIENCE_LEVELS);
const SEX_SET = new Set(BODY_SEX_OPTIONS);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFiniteInteger(value) {
  return isFiniteNumber(value) && Number.isInteger(value);
}

function invalidRequestError(message) {
  return new AppError('INVALID_REQUEST', 400, message);
}

function unreadableError(message = 'Could not read the workout response clearly. Please try again.') {
  return new AppError('UNREADABLE_REPLY', 502, message);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function truncateText(value, maxLen) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLen).trim();
}

function slugifyId(text, fallback) {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || fallback;
}

function assertAllowedKeys(obj, allowedKeys, label) {
  const allowedSet = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw invalidRequestError(`Unknown field "${key}" in ${label}.`);
    }
  }
}

function ensureUniqueId(baseId, usedIds) {
  let candidate = baseId;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${baseId.slice(0, 34)}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * Validates Gemini gym equipment scan output.
 * @param {unknown} parsed
 * @returns {{ isGym: boolean, summary: string, equipment: Array<{ id: string, name: string, category: string, quantity: number | null, notes: string }> }}
 */
export function validateGymScanOutput(parsed) {
  if (!isPlainObject(parsed)) {
    throw unreadableError('Could not read the gym scan result clearly. Please try again.');
  }

  if (typeof parsed.isGym !== 'boolean') {
    throw unreadableError('Could not read the gym scan result clearly. Please try again.');
  }

  const summary = truncateText(parsed.summary, 300);

  if (parsed.isGym === false) {
    return {
      isGym: false,
      summary: summary || 'This video did not look like a gym or workout space.',
      equipment: [],
    };
  }

  if (!Array.isArray(parsed.equipment)) {
    throw unreadableError('Could not read the gym equipment list clearly. Please try again.');
  }

  const equipment = [];
  const usedIds = new Set();
  const seenNames = new Set();

  for (const raw of parsed.equipment) {
    if (!isPlainObject(raw)) {
      continue;
    }

    const name = truncateText(raw.name, MAX_EQUIPMENT_NAME_LENGTH);
    if (!name) {
      continue;
    }

    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      continue;
    }
    seenNames.add(nameKey);

    const rawCategory = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
    const category = EQUIPMENT_CATEGORY_SET.has(rawCategory) ? rawCategory : 'other';

    const quantity = isFiniteInteger(raw.quantity) && raw.quantity >= 1 ? raw.quantity : null;
    const notes = truncateText(raw.notes, MAX_EQUIPMENT_NOTES_LENGTH);
    const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
    const id = ensureUniqueId(slugifyId(rawId || name, `eq-${equipment.length + 1}`), usedIds);

    equipment.push({
      id,
      name,
      category,
      quantity,
      notes,
    });

    if (equipment.length >= MAX_EQUIPMENT_ITEMS) {
      break;
    }
  }

  return {
    isGym: true,
    summary,
    equipment,
  };
}

/**
 * Strictly validates POST /api/workout/plan JSON request body.
 * Note: `bodyContext` is only included when the user explicitly opts in to sending it.
 * @param {unknown} body
 */
export function validateWorkoutPlanRequest(body) {
  if (!isPlainObject(body)) {
    throw invalidRequestError('Request body must be a JSON object.');
  }

  assertAllowedKeys(
    body,
    ['equipment', 'goal', 'experience', 'daysPerWeek', 'minutesPerSession', 'focus', 'bodyContext'],
    'request'
  );

  if (!Array.isArray(body.equipment)) {
    throw invalidRequestError('equipment must be an array of strings.');
  }
  if (body.equipment.length > MAX_EQUIPMENT_ITEMS) {
    throw invalidRequestError(`equipment must contain at most ${MAX_EQUIPMENT_ITEMS} items.`);
  }

  const equipment = [];
  for (const item of body.equipment) {
    if (typeof item !== 'string') {
      throw invalidRequestError('Each equipment entry must be a string.');
    }
    const trimmed = item.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_EQUIPMENT_NAME_LENGTH) {
      throw invalidRequestError(
        `Each equipment name must be between 1 and ${MAX_EQUIPMENT_NAME_LENGTH} characters.`
      );
    }
    equipment.push(trimmed);
  }

  let goal = 'maintain';
  if (body.goal !== undefined) {
    if (typeof body.goal !== 'string' || !GOAL_SET.has(body.goal.trim().toLowerCase())) {
      throw invalidRequestError('goal must be one of: lose, maintain, gain.');
    }
    goal = body.goal.trim().toLowerCase();
  }

  let experience = 'beginner';
  if (body.experience !== undefined) {
    if (
      typeof body.experience !== 'string' ||
      !EXPERIENCE_SET.has(body.experience.trim().toLowerCase())
    ) {
      throw invalidRequestError('experience must be one of: beginner, intermediate, advanced.');
    }
    experience = body.experience.trim().toLowerCase();
  }

  let daysPerWeek = 4;
  if (body.daysPerWeek !== undefined) {
    if (!isFiniteInteger(body.daysPerWeek) || body.daysPerWeek < 2 || body.daysPerWeek > 6) {
      throw invalidRequestError('daysPerWeek must be an integer between 2 and 6.');
    }
    daysPerWeek = body.daysPerWeek;
  }

  let minutesPerSession = 45;
  if (body.minutesPerSession !== undefined) {
    if (
      !isFiniteInteger(body.minutesPerSession) ||
      body.minutesPerSession < 20 ||
      body.minutesPerSession > 90
    ) {
      throw invalidRequestError('minutesPerSession must be an integer between 20 and 90.');
    }
    minutesPerSession = body.minutesPerSession;
  }

  let focus = '';
  if (body.focus !== undefined && body.focus !== null) {
    if (typeof body.focus !== 'string') {
      throw invalidRequestError('focus must be a string.');
    }
    const trimmedFocus = body.focus.trim();
    if (trimmedFocus.length > 100) {
      throw invalidRequestError('focus must be at most 100 characters.');
    }
    focus = trimmedFocus;
  }

  let bodyContext = null;
  if (body.bodyContext !== undefined && body.bodyContext !== null) {
    if (!isPlainObject(body.bodyContext)) {
      throw invalidRequestError('bodyContext must be an object.');
    }
    assertAllowedKeys(body.bodyContext, ['weightKg', 'heightCm', 'age', 'sex'], 'bodyContext');

    const cleaned = {};
    if (body.bodyContext.weightKg !== undefined && body.bodyContext.weightKg !== null) {
      if (
        !isFiniteNumber(body.bodyContext.weightKg) ||
        body.bodyContext.weightKg < 20 ||
        body.bodyContext.weightKg > 350
      ) {
        throw invalidRequestError('bodyContext.weightKg must be a number between 20 and 350.');
      }
      cleaned.weightKg = Math.round(body.bodyContext.weightKg * 10) / 10;
    }

    if (body.bodyContext.heightCm !== undefined && body.bodyContext.heightCm !== null) {
      if (
        !isFiniteNumber(body.bodyContext.heightCm) ||
        body.bodyContext.heightCm < 80 ||
        body.bodyContext.heightCm > 260
      ) {
        throw invalidRequestError('bodyContext.heightCm must be a number between 80 and 260.');
      }
      cleaned.heightCm = Math.round(body.bodyContext.heightCm * 10) / 10;
    }

    if (body.bodyContext.age !== undefined && body.bodyContext.age !== null) {
      if (
        !isFiniteInteger(body.bodyContext.age) ||
        body.bodyContext.age < 10 ||
        body.bodyContext.age > 120
      ) {
        throw invalidRequestError('bodyContext.age must be an integer between 10 and 120.');
      }
      cleaned.age = body.bodyContext.age;
    }

    if (body.bodyContext.sex !== undefined && body.bodyContext.sex !== null) {
      if (
        typeof body.bodyContext.sex !== 'string' ||
        !SEX_SET.has(body.bodyContext.sex.trim().toLowerCase())
      ) {
        throw invalidRequestError('bodyContext.sex must be one of: male, female, other.');
      }
      cleaned.sex = body.bodyContext.sex.trim().toLowerCase();
    }

    bodyContext = Object.keys(cleaned).length > 0 ? cleaned : null;
  }

  return {
    equipment,
    goal,
    experience,
    daysPerWeek,
    minutesPerSession,
    focus,
    bodyContext,
  };
}

/**
 * Validates Gemini workout plan output.
 * Throws UNREADABLE_REPLY (502) if no valid days are returned.
 * @param {unknown} parsed
 */
export function validateWorkoutPlanOutput(parsed) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.days)) {
    throw unreadableError('Could not build a valid workout plan. Please try again.');
  }

  const splitName = truncateText(parsed.splitName, 80) || 'Custom Workout Plan';
  const notes = truncateText(parsed.notes, 400);

  const days = [];
  const usedDayIds = new Set();

  for (const rawDay of parsed.days) {
    if (!isPlainObject(rawDay) || !Array.isArray(rawDay.exercises)) {
      continue;
    }

    const name = truncateText(rawDay.name, 80);
    if (!name) {
      continue;
    }

    const exercises = [];
    for (const rawEx of rawDay.exercises) {
      if (!isPlainObject(rawEx)) {
        continue;
      }

      const exName = truncateText(rawEx.name, 80);
      if (!exName) {
        continue;
      }

      if (!isFiniteNumber(rawEx.sets)) {
        continue;
      }
      const sets = clamp(Math.round(rawEx.sets), 1, 8);

      const restSeconds = isFiniteNumber(rawEx.restSeconds)
        ? clamp(Math.round(rawEx.restSeconds), 15, 300)
        : 60;

      const met = isFiniteNumber(rawEx.met)
        ? Math.round(clamp(rawEx.met, 2, 12) * 10) / 10
        : 5;

      const muscleGroup = truncateText(rawEx.muscleGroup, 60) || 'Full body';
      const equipment = truncateText(rawEx.equipment, 80) || 'Bodyweight';
      const targetReps = truncateText(rawEx.targetReps, 40) || '8-12';
      const coachingCue = truncateText(rawEx.coachingCue, 200);

      exercises.push({
        name: exName,
        muscleGroup,
        equipment,
        sets,
        targetReps,
        restSeconds,
        met,
        coachingCue,
      });

      if (exercises.length >= MAX_EXERCISES_PER_DAY) {
        break;
      }
    }

    if (exercises.length === 0) {
      continue;
    }

    const rawId = typeof rawDay.id === 'string' ? rawDay.id.trim() : '';
    const id = ensureUniqueId(slugifyId(rawId || name, `day-${days.length + 1}`), usedDayIds);
    const focus = truncateText(rawDay.focus, 100);
    const estimatedMinutes = isFiniteNumber(rawDay.estimatedMinutes)
      ? clamp(Math.round(rawDay.estimatedMinutes), 10, 180)
      : 45;

    days.push({
      id,
      name,
      focus,
      estimatedMinutes,
      exercises,
    });

    if (days.length >= MAX_PLAN_DAYS) {
      break;
    }
  }

  if (days.length === 0) {
    throw unreadableError('Could not build a valid workout plan. Please try again.');
  }

  return {
    splitName,
    notes,
    days,
  };
}

/**
 * Strictly validates real-time voice coach cue request body.
 * @param {unknown} body
 */
export function validateCoachCueRequest(body) {
  if (!isPlainObject(body)) {
    throw invalidRequestError('Request body must be a JSON object.');
  }

  assertAllowedKeys(body, ['exercise', 'repCount', 'fault', 'jointAngles', 'includeAudio'], 'request');

  if (typeof body.exercise !== 'string') {
    throw invalidRequestError('exercise must be a non-empty string.');
  }
  const exercise = body.exercise.trim();
  if (exercise.length < 1 || exercise.length > 80) {
    throw invalidRequestError('exercise must be between 1 and 80 characters.');
  }

  if (!isFiniteInteger(body.repCount) || body.repCount < 0 || body.repCount > 500) {
    throw invalidRequestError('repCount must be an integer between 0 and 500.');
  }

  if (typeof body.fault !== 'string') {
    throw invalidRequestError('fault must be a non-empty string.');
  }
  const fault = body.fault.trim();
  if (fault.length < 1 || fault.length > 160) {
    throw invalidRequestError('fault must be between 1 and 160 characters.');
  }

  const jointAngles = {};
  if (body.jointAngles !== undefined && body.jointAngles !== null) {
    if (!isPlainObject(body.jointAngles)) {
      throw invalidRequestError('jointAngles must be a plain object of finite numbers.');
    }
    const entries = Object.entries(body.jointAngles);
    if (entries.length > MAX_JOINT_ANGLES) {
      throw invalidRequestError(`jointAngles may contain at most ${MAX_JOINT_ANGLES} keys.`);
    }
    for (const [key, value] of entries) {
      const cleanKey = key.trim();
      if (!cleanKey || cleanKey.length > 40) {
        throw invalidRequestError('jointAngles keys must be between 1 and 40 characters.');
      }
      if (!isFiniteNumber(value)) {
        throw invalidRequestError(`jointAngles.${cleanKey} must be a finite number.`);
      }
      jointAngles[cleanKey] = Math.round(value * 10) / 10;
    }
  }

  let includeAudio = true;
  if (body.includeAudio !== undefined) {
    if (typeof body.includeAudio !== 'boolean') {
      throw invalidRequestError('includeAudio must be a boolean.');
    }
    includeAudio = body.includeAudio;
  }

  return {
    exercise,
    repCount: body.repCount,
    fault,
    jointAngles,
    includeAudio,
  };
}

/**
 * Validates and normalizes the form review summary payload (JSON string or object).
 * @param {unknown} rawSummary
 */
export function validateFormReviewSummary(rawSummary) {
  let summary = rawSummary;
  if (typeof rawSummary === 'string') {
    try {
      summary = JSON.parse(rawSummary);
    } catch {
      throw invalidRequestError('summary must be valid JSON.');
    }
  }

  if (!isPlainObject(summary)) {
    throw invalidRequestError('summary must be a JSON object.');
  }

  assertAllowedKeys(
    summary,
    ['exercise', 'reps', 'avgDepthAngle', 'minAngle', 'maxAngle', 'faults', 'durationSeconds', 'includeAudio'],
    'summary'
  );

  if (typeof summary.exercise !== 'string') {
    throw invalidRequestError('summary.exercise must be a non-empty string.');
  }
  const exercise = summary.exercise.trim();
  if (exercise.length < 1 || exercise.length > 80) {
    throw invalidRequestError('summary.exercise must be between 1 and 80 characters.');
  }

  let reps = 0;
  if (summary.reps !== undefined) {
    if (!isFiniteInteger(summary.reps) || summary.reps < 0 || summary.reps > 500) {
      throw invalidRequestError('summary.reps must be an integer between 0 and 500.');
    }
    reps = summary.reps;
  }

  function parseOptionalAngle(field) {
    const val = summary[field];
    if (val === undefined || val === null) {
      return null;
    }
    if (!isFiniteNumber(val) || val < 0 || val > 360) {
      throw invalidRequestError(`summary.${field} must be a number between 0 and 360.`);
    }
    return Math.round(val * 10) / 10;
  }

  const avgDepthAngle = parseOptionalAngle('avgDepthAngle');
  const minAngle = parseOptionalAngle('minAngle');
  const maxAngle = parseOptionalAngle('maxAngle');

  let durationSeconds = null;
  if (summary.durationSeconds !== undefined && summary.durationSeconds !== null) {
    if (!isFiniteNumber(summary.durationSeconds) || summary.durationSeconds < 0 || summary.durationSeconds > 7200) {
      throw invalidRequestError('summary.durationSeconds must be a number between 0 and 7200.');
    }
    durationSeconds = Math.round(summary.durationSeconds * 10) / 10;
  }

  const faults = [];
  if (summary.faults !== undefined && summary.faults !== null) {
    if (!Array.isArray(summary.faults)) {
      throw invalidRequestError('summary.faults must be an array.');
    }
    if (summary.faults.length > MAX_SUMMARY_FAULTS) {
      throw invalidRequestError(`summary.faults may contain at most ${MAX_SUMMARY_FAULTS} items.`);
    }
    for (const entry of summary.faults) {
      if (typeof entry === 'string') {
        const cleaned = entry.trim();
        if (!cleaned || cleaned.length > 160) {
          throw invalidRequestError('Each fault entry must be between 1 and 160 characters.');
        }
        faults.push(cleaned);
      } else if (isPlainObject(entry)) {
        const label =
          typeof entry.fault === 'string'
            ? entry.fault.trim()
            : typeof entry.name === 'string'
              ? entry.name.trim()
              : typeof entry.label === 'string'
                ? entry.label.trim()
                : '';
        if (!label || label.length > 160) {
          throw invalidRequestError('Each fault object must include a non-empty label (<= 160 chars).');
        }
        const count =
          entry.count === undefined
            ? 1
            : isFiniteInteger(entry.count) && entry.count >= 0 && entry.count <= 500
              ? entry.count
              : null;
        if (count === null) {
          throw invalidRequestError('Fault count must be an integer between 0 and 500.');
        }
        faults.push({ label, count });
      } else {
        throw invalidRequestError('summary.faults entries must be strings or objects.');
      }
    }
  }

  let includeAudio = true;
  if (summary.includeAudio !== undefined) {
    if (typeof summary.includeAudio !== 'boolean') {
      throw invalidRequestError('summary.includeAudio must be a boolean.');
    }
    includeAudio = summary.includeAudio;
  }

  return {
    exercise,
    reps,
    avgDepthAngle,
    minAngle,
    maxAngle,
    faults,
    durationSeconds,
    includeAudio,
  };
}

/**
 * Validates Gemini post-set form review output.
 * @param {unknown} parsed
 */
export function validateFormReviewOutput(parsed) {
  if (!isPlainObject(parsed)) {
    throw unreadableError('Could not read the form review clearly. Please try again.');
  }

  if (!isFiniteNumber(parsed.score)) {
    throw unreadableError('Could not read the form review score clearly. Please try again.');
  }
  const score = clamp(Math.round(parsed.score), 1, 10);

  const verdict = truncateText(parsed.verdict, 200);
  if (!verdict) {
    throw unreadableError('Could not read the form review verdict clearly. Please try again.');
  }

  function sanitizeBullets(rawList) {
    if (!Array.isArray(rawList)) {
      return [];
    }
    const items = [];
    for (const entry of rawList) {
      const cleaned = truncateText(entry, 160);
      if (!cleaned) {
        continue;
      }
      items.push(cleaned);
      if (items.length >= MAX_REVIEW_BULLETS) {
        break;
      }
    }
    return items;
  }

  const strengths = sanitizeBullets(parsed.strengths);
  const corrections = sanitizeBullets(parsed.corrections);
  const spokenSummary = truncateText(parsed.spokenSummary, 400) || verdict;

  return {
    score,
    verdict,
    strengths,
    corrections,
    spokenSummary,
  };
}
