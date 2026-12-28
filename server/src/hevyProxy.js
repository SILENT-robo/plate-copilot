/**
 * Hevy Pro API proxy helper and deterministic workout-to-log mapper.
 * Never logs or leaks the user's Hevy API key.
 */

import { AppError, isAbortError, isTimeoutError } from './errors.js';

const HEVY_API_BASE = 'https://api.hevyapp.com/v1/workouts';

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function safeWeight(weightKg) {
  return isFiniteNumber(weightKg) ? clamp(weightKg, 30, 250) : 65;
}

/**
 * Estimates MET value deterministically from a workout or exercise title.
 * @param {string} title
 * @returns {number}
 */
export function estimateMetForTitle(title) {
  const lower = String(title || '').trim().toLowerCase();
  if (!lower) {
    return 4.5;
  }

  if (/run|treadmill|sprint/.test(lower)) {
    return 9.0;
  }
  if (/hiit|burpee|jump|rope/.test(lower)) {
    return 8.5;
  }
  if (/cycl|spin|bike/.test(lower)) {
    return 7.0;
  }
  if (/swim/.test(lower)) {
    return 7.0;
  }
  if (/(?:barbell|dumbbell|cable|seated|bent|t-bar|chest[- ]supported).*row/.test(lower)) {
    return 4.8;
  }
  if (/erg|rowing/.test(lower)) {
    return 7.5;
  }
  if (/walk/.test(lower)) {
    return 3.8;
  }
  if (/stretch|yoga|mobility/.test(lower)) {
    return 2.8;
  }
  if (/leg|squat|deadlift|lunge|press|rdl/.test(lower)) {
    return 5.5;
  }
  if (/back|pull|chest|bench|shoulder|push|upper|lower|full/.test(lower)) {
    return 4.8;
  }
  if (/\brow\b/.test(lower)) {
    return 7.5;
  }

  return 4.5;
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function mapHevySet(rawSet) {
  if (!rawSet || typeof rawSet !== 'object') {
    return null;
  }
  const rawWeight = isFiniteNumber(rawSet.weight_kg)
    ? rawSet.weight_kg
    : isFiniteNumber(rawSet.weightKg)
      ? rawSet.weightKg
      : 0;
  const rawReps = isFiniteNumber(rawSet.reps) ? rawSet.reps : 0;

  return {
    weightKg: Math.max(0, Math.round(rawWeight * 100) / 100),
    reps: Math.max(0, Math.round(rawReps)),
    completed: true,
    formScore: null,
  };
}

/**
 * Maps a raw Hevy workout payload (supporting both `exercises` and `exercise_entries`)
 * into a local Plate Copilot workout log entry with deterministic MET burn math.
 * @param {object} rawWorkout
 * @param {number} [weightKg=65]
 */
export function mapHevyWorkoutToLog(rawWorkout, weightKg = 65) {
  const workout = rawWorkout && typeof rawWorkout === 'object' ? rawWorkout : {};
  const rawExercises = Array.isArray(workout.exercises)
    ? workout.exercises
    : Array.isArray(workout.exercise_entries)
      ? workout.exercise_entries
      : [];

  const name =
    typeof workout.title === 'string' && workout.title.trim()
      ? workout.title.trim().slice(0, 100)
      : typeof workout.name === 'string' && workout.name.trim()
        ? workout.name.trim().slice(0, 100)
        : 'Hevy Workout';

  let totalSets = 0;
  let weightedMetSum = 0;

  const exercises = rawExercises.map((rawEx) => {
    const ex = rawEx && typeof rawEx === 'object' ? rawEx : {};
    const exName =
      typeof ex.title === 'string' && ex.title.trim()
        ? ex.title.trim().slice(0, 80)
        : typeof ex.name === 'string' && ex.name.trim()
          ? ex.name.trim().slice(0, 80)
          : typeof ex.exercise_template?.title === 'string' && ex.exercise_template.title.trim()
            ? ex.exercise_template.title.trim().slice(0, 80)
            : 'Exercise';

    const met = estimateMetForTitle(exName);
    const sets = Array.isArray(ex.sets) ? ex.sets.map(mapHevySet).filter(Boolean) : [];
    totalSets += sets.length;
    weightedMetSum += met * sets.length;

    return {
      exerciseId: null,
      name: exName,
      muscleGroup: '',
      equipment: '',
      met,
      sets,
    };
  });

  const startMs = parseTimestampMs(workout.start_time);
  const endMs = parseTimestampMs(workout.end_time);

  let durationSeconds;
  if (startMs !== null && endMs !== null && endMs > startMs) {
    durationSeconds = clamp(Math.round((endMs - startMs) / 1000), 60, 14400);
  } else if (totalSets > 0) {
    durationSeconds = clamp(totalSets * 90, 60, 14400);
  } else {
    durationSeconds = 1800;
  }

  const timestamp = startMs ?? endMs ?? Date.now();
  const dateKey = new Date(timestamp).toISOString().slice(0, 10);

  const avgMet = totalSets > 0 ? weightedMetSum / totalSets : estimateMetForTitle(name);
  const estimatedKcalBurned = Math.max(
    0,
    Math.round(avgMet * safeWeight(weightKg) * (durationSeconds / 3600))
  );

  return {
    externalId: `hevy:${String(workout.id ?? '')}`,
    source: 'hevy-api',
    name,
    dateKey,
    timestamp,
    durationSeconds,
    estimatedKcalBurned,
    exercises,
  };
}

/**
 * Fetches recent workouts from the Hevy Pro API and maps them to local log format.
 * Never logs or includes the API key in any error message.
 * @param {object} options
 * @param {string} options.apiKey
 * @param {number} [options.pageSize=10]
 * @param {number} [options.weightKg=65]
 * @param {typeof fetch} [options.fetchImpl=fetch]
 * @param {number} [options.timeoutMs=12000]
 */
export async function fetchHevyWorkouts({
  apiKey,
  pageSize = 10,
  weightKg = 65,
  fetchImpl = fetch,
  timeoutMs = 12000,
}) {
  if (typeof apiKey !== 'string') {
    throw new AppError('INVALID_REQUEST', 400, 'Enter a valid Hevy Pro API key.');
  }
  const cleanKey = apiKey.trim();
  if (!cleanKey || cleanKey.length > 200 || /[\x00-\x1f\x7f]/.test(cleanKey)) {
    throw new AppError('INVALID_REQUEST', 400, 'Enter a valid Hevy Pro API key.');
  }

  const safePageSize = isFiniteNumber(pageSize) ? Math.round(clamp(pageSize, 1, 10)) : 10;
  const url = `${HEVY_API_BASE}?page=1&pageSize=${safePageSize}`;

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, timeoutMs);

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'api-key': cleanKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut || isTimeoutError(err) || isAbortError(err)) {
      throw new AppError('TIMEOUT', 504, 'Hevy took too long to respond. Try again.');
    }
    throw new AppError('UPSTREAM_ERROR', 502, 'Could not fetch workouts from Hevy right now.');
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 401 || response.status === 403) {
    throw new AppError(
      'HEVY_AUTH_FAILED',
      401,
      'Hevy rejected that API key. Hevy API access requires Hevy Pro — Free users can export CSV instead.'
    );
  }

  if (response.status === 429) {
    throw new AppError(
      'RATE_LIMIT_MINUTE',
      429,
      'Hevy rate limit reached. Try again in a moment.'
    );
  }

  if (!response.ok) {
    throw new AppError('UPSTREAM_ERROR', 502, 'Could not fetch workouts from Hevy right now.');
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new AppError('UPSTREAM_ERROR', 502, 'Could not fetch workouts from Hevy right now.');
  }

  if (!data || !Array.isArray(data.workouts)) {
    throw new AppError('UPSTREAM_ERROR', 502, 'Could not fetch workouts from Hevy right now.');
  }

  return {
    workouts: data.workouts.map((rawWorkout) => mapHevyWorkoutToLog(rawWorkout, weightKg)),
  };
}
