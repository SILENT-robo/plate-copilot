/**
 * Strict validation and sanitization for Gemini FIND and PORTION outputs.
 */

import { AppError } from './errors.js';

export const MAX_ITEMS = 30;
export const MAX_NAME_LENGTH = 80;
export const MIN_GRAMS = 1;
export const MAX_GRAMS = 2000;
export const MAX_KCAL_PER_100G = 900;
export const MAX_MACRO_PER_100G = 100;

const VALID_CONFIDENCES = new Set(['high', 'medium', 'low']);

function unreadableError() {
  return new AppError(
    'UNREADABLE_REPLY',
    502,
    'Could not read the food estimate clearly. Please try again.'
  );
}

/**
 * Parses model JSON text safely.
 * @param {string | undefined | null} rawText
 * @returns {unknown}
 */
export function parseModelJson(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw unreadableError();
  }
  try {
    return JSON.parse(rawText);
  } catch {
    throw unreadableError();
  }
}

function sanitizeName(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().slice(0, MAX_NAME_LENGTH).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizeConfidence(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return VALID_CONFIDENCES.has(normalized) ? normalized : null;
}

function isFiniteInteger(value) {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validates stage 1 (FIND) model output.
 * Empty `items: []` returns `[]` so stage 2 can be skipped.
 * Non-empty `items` where all entries fail validation throws `UNREADABLE_REPLY`.
 * @param {unknown} parsed
 */
export function validateFindOutput(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.items)) {
    throw unreadableError();
  }

  if (parsed.items.length === 0) {
    return [];
  }

  const valid = [];
  for (const raw of parsed.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      continue;
    }
    const item = sanitizeName(raw.item);
    const confidence = sanitizeConfidence(raw.confidence);
    if (!item || !confidence) {
      continue;
    }
    if (!isFiniteInteger(raw.count) || raw.count < 1) {
      continue;
    }
    valid.push({
      item,
      count: raw.count,
      confidence,
    });
    if (valid.length >= MAX_ITEMS) {
      break;
    }
  }

  if (valid.length === 0) {
    throw unreadableError();
  }

  return valid;
}

/**
 * Validates stage 2 (PORTION) model output.
 * Empty `items: []` returns `[]`.
 * Non-empty `items` where all entries fail validation throws `UNREADABLE_REPLY`.
 * @param {unknown} parsed
 */
export function validatePortionOutput(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.items)) {
    throw unreadableError();
  }

  if (parsed.items.length === 0) {
    return [];
  }

  const valid = [];
  for (const raw of parsed.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      continue;
    }
    const item = sanitizeName(raw.item);
    const confidence = sanitizeConfidence(raw.confidence);
    if (!item || !confidence) {
      continue;
    }
    if (!isFiniteInteger(raw.count) || raw.count < 1) {
      continue;
    }
    if (
      !isFiniteInteger(raw.grams) ||
      !isFiniteInteger(raw.low) ||
      !isFiniteInteger(raw.high)
    ) {
      continue;
    }
    if (raw.grams < MIN_GRAMS || raw.grams > MAX_GRAMS) {
      continue;
    }
    if (raw.low < 0 || raw.low > raw.grams || raw.grams > raw.high) {
      continue;
    }
    if (
      !isFiniteInteger(raw.kcalPer100g) ||
      raw.kcalPer100g < 0 ||
      raw.kcalPer100g > MAX_KCAL_PER_100G
    ) {
      continue;
    }
    if (
      !isFiniteNumber(raw.proteinPer100g) ||
      raw.proteinPer100g < 0 ||
      raw.proteinPer100g > MAX_MACRO_PER_100G
    ) {
      continue;
    }
    if (
      !isFiniteNumber(raw.carbsPer100g) ||
      raw.carbsPer100g < 0 ||
      raw.carbsPer100g > MAX_MACRO_PER_100G
    ) {
      continue;
    }
    if (
      !isFiniteNumber(raw.fatPer100g) ||
      raw.fatPer100g < 0 ||
      raw.fatPer100g > MAX_MACRO_PER_100G
    ) {
      continue;
    }

    valid.push({
      item,
      count: raw.count,
      grams: raw.grams,
      low: raw.low,
      high: raw.high,
      kcalPer100g: raw.kcalPer100g,
      proteinPer100g: raw.proteinPer100g,
      carbsPer100g: raw.carbsPer100g,
      fatPer100g: raw.fatPer100g,
      confidence,
    });

    if (valid.length >= MAX_ITEMS) {
      break;
    }
  }

  if (valid.length === 0) {
    throw unreadableError();
  }

  return valid;
}
