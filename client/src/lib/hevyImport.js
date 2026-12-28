import { getLogicalDayKey } from "./dayBoundary.js";
import { estimateWorkoutBurnKcal } from "./calorieBalance.js";

const DEFAULT_WEIGHT_KG = 65;
const DEFAULT_MET = 4.5;
const LBS_TO_KG = 0.453592;
const MILES_TO_KM = 1.60934;
const SECONDS_PER_SET_FALLBACK = 90;
const DEFAULT_DURATION_SECONDS = 1800;
const MIN_DURATION_SECONDS = 60;
const MAX_DURATION_SECONDS = 14400;
const MAX_WORKOUT_LOGS = 365;

const MONTH_INDEX = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11
};

const EXPECTED_COLUMNS_MESSAGE =
  "Could not read this CSV. Expected Hevy CSV columns including 'title' and 'exercise_title' (plus optional 'start_time', 'end_time', 'weight_kg' or 'weight_lbs', 'reps', 'duration_seconds').";

/**
 * RFC-4180 CSV parser supporting quoted fields, escaped quotes (""),
 * embedded commas/newlines, CRLF/LF endings, and UTF-8 BOM stripping.
 * @param {string} csvText
 * @returns {Array<Array<string>>}
 */
export function parseCsvRows(csvText) {
  if (typeof csvText !== "string") return [];
  const text = csvText.replace(/^\uFEFF/, "");
  if (!text) return [];

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
      }
      row = [];
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) {
    rows.push(row);
  }

  return rows;
}

function buildValidatedLocalTimestamp(year, monthIndex, day, hours = 0, minutes = 0, seconds = 0) {
  const date = new Date(year, monthIndex, day, hours, minutes, seconds, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== monthIndex ||
    date.getDate() !== day ||
    date.getHours() !== hours ||
    date.getMinutes() !== minutes ||
    date.getSeconds() !== seconds
  ) {
    return null;
  }
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Parse ISO timestamps and Hevy Free CSV formats like "5 Oct 2026, 17:30" or "Oct 5, 2026, 17:30".
 * Returns epoch milliseconds or null.
 * @param {string | number | Date} raw
 * @returns {number | null}
 */
export function parseHevyDate(raw) {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== "string") return null;

  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format: "5 Oct 2026, 17:30" or "14 Dec 2026 08:15:30"
  const dmyMatch =
    /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(trimmed);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const monthIndex = MONTH_INDEX[dmyMatch[2].toLowerCase()];
    const year = Number(dmyMatch[3]);
    const hours = dmyMatch[4] !== undefined ? Number(dmyMatch[4]) : 0;
    const minutes = dmyMatch[5] !== undefined ? Number(dmyMatch[5]) : 0;
    const seconds = dmyMatch[6] !== undefined ? Number(dmyMatch[6]) : 0;
    if (monthIndex !== undefined) {
      return buildValidatedLocalTimestamp(year, monthIndex, day, hours, minutes, seconds);
    }
  }

  // Format: "Oct 5, 2026, 17:30" or "October 5 2026 08:15:30"
  const mdyMatch =
    /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(trimmed);
  if (mdyMatch) {
    const monthIndex = MONTH_INDEX[mdyMatch[1].toLowerCase()];
    const day = Number(mdyMatch[2]);
    const year = Number(mdyMatch[3]);
    const hours = mdyMatch[4] !== undefined ? Number(mdyMatch[4]) : 0;
    const minutes = mdyMatch[5] !== undefined ? Number(mdyMatch[5]) : 0;
    const seconds = mdyMatch[6] !== undefined ? Number(mdyMatch[6]) : 0;
    if (monthIndex !== undefined) {
      return buildValidatedLocalTimestamp(year, monthIndex, day, hours, minutes, seconds);
    }
  }

  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Deterministic MET keyword mapping matching the server.
 * @param {string} title
 * @returns {number}
 */
export function estimateMetForWorkoutTitle(title) {
  const lower = String(title || "").toLowerCase();
  if (!lower) return DEFAULT_MET;

  if (/\brunning\b|\brun\b|treadmill/.test(lower)) return 9.0;
  if (/\bhiit\b|burpee|rope/.test(lower)) return 8.5;
  if (/\brow(?:ing|er|s)?\b/.test(lower)) return 7.5;
  if (/cycle|cycling|bike|biking|\bspin(?:ning)?\b/.test(lower)) return 7.0;
  if (/walk/.test(lower)) return 3.8;
  if (/yoga|stretch/.test(lower)) return 2.8;
  if (/leg|squat|deadlift/.test(lower)) return 5.5;
  if (/back|chest|bench|pull|push|shoulder|upper|lower|full/.test(lower)) return 4.8;
  return DEFAULT_MET;
}

function parseOptionalNumber(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function clampDuration(seconds) {
  return Math.min(MAX_DURATION_SECONDS, Math.max(MIN_DURATION_SECONDS, Math.round(seconds)));
}

/**
 * Parse a Hevy CSV export into normalized workout log objects.
 * @param {string} csvText
 * @param {{ weightKg?: number }} [options]
 * @returns {{ workouts: Array<object>, skippedRows: number, error: string | null }}
 */
export function parseHevyCsv(csvText, { weightKg = DEFAULT_WEIGHT_KG } = {}) {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    return { workouts: [], skippedRows: 0, error: EXPECTED_COLUMNS_MESSAGE };
  }

  const headers = rows[0].map((header) => String(header || "").trim().toLowerCase());
  const colIndex = new Map();
  headers.forEach((name, idx) => {
    if (name && !colIndex.has(name)) {
      colIndex.set(name, idx);
    }
  });

  if (!colIndex.has("title") || !colIndex.has("exercise_title")) {
    return { workouts: [], skippedRows: 0, error: EXPECTED_COLUMNS_MESSAGE };
  }

  const safeWeightKg =
    typeof weightKg === "number" && Number.isFinite(weightKg) && weightKg > 0
      ? weightKg
      : DEFAULT_WEIGHT_KG;

  const getCell = (row, name) => {
    const idx = colIndex.get(name);
    if (idx === undefined || idx >= row.length) return "";
    return String(row[idx] ?? "").trim();
  };

  const sessions = new Map();
  let skippedRows = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const title = getCell(row, "title");
    const exerciseTitle = getCell(row, "exercise_title");

    if (!title || !exerciseTitle) {
      skippedRows += 1;
      continue;
    }

    const startTimeRaw = getCell(row, "start_time");
    const endTimeRaw = getCell(row, "end_time");
    const sessionKey = `${title}|${startTimeRaw}`;

    if (!sessions.has(sessionKey)) {
      const startTimeMs = parseHevyDate(startTimeRaw);
      const endTimeMs = parseHevyDate(endTimeRaw);
      const description = getCell(row, "description");
      sessions.set(sessionKey, {
        title,
        startTimeRaw,
        startTimeMs,
        endTimeMs,
        description,
        rowDurationSum: 0,
        totalSets: 0,
        exercisesMap: new Map()
      });
    }

    const session = sessions.get(sessionKey);
    if (!session.description) {
      const description = getCell(row, "description");
      if (description) session.description = description;
    }
    if (session.startTimeMs === null && startTimeRaw) {
      session.startTimeMs = parseHevyDate(startTimeRaw);
    }
    if (session.endTimeMs === null && endTimeRaw) {
      session.endTimeMs = parseHevyDate(endTimeRaw);
    }

    const exerciseKey = exerciseTitle.toLowerCase();
    if (!session.exercisesMap.has(exerciseKey)) {
      const supersetRaw = getCell(row, "superset_id");
      const notes = getCell(row, "exercise_notes");
      session.exercisesMap.set(exerciseKey, {
        name: exerciseTitle,
        supersetId: supersetRaw || null,
        notes,
        met: estimateMetForWorkoutTitle(title),
        sets: []
      });
    }

    const exercise = session.exercisesMap.get(exerciseKey);
    if (!exercise.notes) {
      const notes = getCell(row, "exercise_notes");
      if (notes) exercise.notes = notes;
    }

    const rawWeightKg = parseOptionalNumber(getCell(row, "weight_kg"));
    const rawWeightLbs = parseOptionalNumber(getCell(row, "weight_lbs"));
    const weight =
      rawWeightKg !== null
        ? Math.round(rawWeightKg * 10) / 10
        : rawWeightLbs !== null
          ? Math.round(rawWeightLbs * LBS_TO_KG * 10) / 10
          : null;

    const rawReps = parseOptionalNumber(getCell(row, "reps"));
    const reps = rawReps !== null ? Math.round(rawReps) : null;

    const rawDistKm = parseOptionalNumber(getCell(row, "distance_km"));
    const rawDistMiles = parseOptionalNumber(getCell(row, "distance_miles"));
    const distanceKm =
      rawDistKm !== null
        ? rawDistKm
        : rawDistMiles !== null
          ? Math.round(rawDistMiles * MILES_TO_KM * 100) / 100
          : null;

    const rawDuration = parseOptionalNumber(getCell(row, "duration_seconds"));
    const durationSeconds = rawDuration !== null && rawDuration >= 0 ? Math.round(rawDuration) : null;
    if (durationSeconds !== null) {
      session.rowDurationSum += durationSeconds;
    }

    const rawSetIndex = parseOptionalNumber(getCell(row, "set_index"));
    const setIndex = rawSetIndex !== null ? Math.round(rawSetIndex) : exercise.sets.length;
    const setType = getCell(row, "set_type") || "normal";
    const rpe = parseOptionalNumber(getCell(row, "rpe"));

    exercise.sets.push({
      index: setIndex,
      type: setType,
      weightKg: weight,
      reps,
      distanceKm,
      durationSeconds,
      rpe,
      completed: true
    });
    session.totalSets += 1;
  }

  const workouts = [];
  for (const session of sessions.values()) {
    const timestamp = session.startTimeMs !== null ? session.startTimeMs : Date.now();
    const dateKey = getLogicalDayKey(timestamp);
    const normalizedTitle = session.title.toLowerCase().trim();
    const externalId =
      session.startTimeMs !== null
        ? `hevy-csv:${normalizedTitle}|${session.startTimeMs}`
        : `hevy-csv:${normalizedTitle}|${session.startTimeRaw.toLowerCase().trim() || "unknown"}`;

    let rawDurationSeconds = DEFAULT_DURATION_SECONDS;
    if (
      session.startTimeMs !== null &&
      session.endTimeMs !== null &&
      session.endTimeMs > session.startTimeMs
    ) {
      rawDurationSeconds = (session.endTimeMs - session.startTimeMs) / 1000;
    } else if (session.rowDurationSum > 0) {
      rawDurationSeconds = session.rowDurationSum;
    } else if (session.totalSets > 0) {
      rawDurationSeconds = session.totalSets * SECONDS_PER_SET_FALLBACK;
    }

    const durationSeconds = clampDuration(rawDurationSeconds);
    const exercises = Array.from(session.exercisesMap.values());

    const workout = {
      id: externalId,
      externalId,
      source: "hevy-csv",
      name: session.title,
      description: session.description || "",
      dateKey,
      timestamp,
      durationSeconds,
      totalSets: session.totalSets,
      exercises
    };

    workout.estimatedKcalBurned = estimateWorkoutBurnKcal(workout, safeWeightKg);
    workouts.push(workout);
  }

  workouts.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  return { workouts, skippedRows, error: null };
}

function buildNameMinuteKey(log) {
  const normalizedName = String(log?.name || "").toLowerCase().trim();
  const minuteBucket = Math.floor((Number(log?.timestamp) || 0) / 60000);
  return `${normalizedName}|${minuteBucket}`;
}

/**
 * Merge imported workouts into existing logs, deduplicating by externalId
 * or normalized name + minute bucket. Sorted newest-first and capped at 365 logs.
 * @param {Array<object>} existingLogs
 * @param {Array<object>} incomingLogs
 * @returns {{ merged: Array<object>, addedCount: number, skippedCount: number }}
 */
export function mergeImportedWorkouts(existingLogs, incomingLogs) {
  const safeExisting = Array.isArray(existingLogs)
    ? existingLogs.filter((log) => log && typeof log === "object")
    : [];
  const safeIncoming = Array.isArray(incomingLogs)
    ? incomingLogs.filter((log) => log && typeof log === "object")
    : [];

  const externalIds = new Set();
  const nameMinuteKeys = new Set();

  for (const log of safeExisting) {
    const extId = typeof log.externalId === "string" ? log.externalId.trim() : "";
    if (extId) externalIds.add(extId);
    nameMinuteKeys.add(buildNameMinuteKey(log));
  }

  const added = [];
  let skippedCount = 0;

  for (const log of safeIncoming) {
    const extId = typeof log.externalId === "string" ? log.externalId.trim() : "";
    const nameMinuteKey = buildNameMinuteKey(log);

    if ((extId && externalIds.has(extId)) || nameMinuteKeys.has(nameMinuteKey)) {
      skippedCount += 1;
      continue;
    }

    if (extId) externalIds.add(extId);
    nameMinuteKeys.add(nameMinuteKey);
    added.push(log);
  }

  const merged = [...safeExisting, ...added]
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, MAX_WORKOUT_LOGS);

  return {
    merged,
    addedCount: added.length,
    skippedCount
  };
}
