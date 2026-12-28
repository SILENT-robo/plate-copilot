import {
  DEFAULT_WATER_GOAL_ML,
  MAX_WATER_ML,
  WATER_GLASS_ML
} from "../lib/water.js";

export const WATER_STEP_ML = WATER_GLASS_ML;

// Clear drinking glass interior geometry (flared everyday glass)
export const TUMBLER_INNER_BOTTOM_Y = 0.09;
export const TUMBLER_INNER_TOP_Y = 1.24;
export const TUMBLER_INNER_BOTTOM_R = 0.39;
export const TUMBLER_INNER_TOP_R = 0.52;
export const TUMBLER_LIQUID_MIN_Y = 0.11;
export const TUMBLER_LIQUID_MAX_Y = 1.13;

export const WATER_GLASS_COLORS = Object.freeze({
  waterBottomHex: 0x228cd6,
  waterMidHex: 0x38a3e8,
  waterTopHex: 0x7ad2ff,
  meniscusHex: 0xe8f7ff,
  glassTintHex: 0xeaf6fd,
  glassRimHex: 0xb9d8eb,
  waterBottomCss: "#228CD6",
  waterMidCss: "#38A3E8",
  waterBrightCss: "#5EC2F7",
  waterTopCss: "#7AD2FF",
  meniscusCss: "#E8F7FF",
  glassEdgeCss: "#587A90",
  markCss: "#2F4E63"
});

function toSafeGoalMl(goalMl) {
  if (typeof goalMl !== "number" || !Number.isFinite(goalMl) || goalMl <= 0) {
    return DEFAULT_WATER_GOAL_ML;
  }
  return Math.min(MAX_WATER_ML, Math.max(WATER_STEP_ML, Math.round(goalMl)));
}

function toSafeStepMl(stepMl) {
  if (typeof stepMl !== "number" || !Number.isFinite(stepMl) || stepMl <= 0) {
    return WATER_STEP_ML;
  }
  return Math.round(stepMl);
}

function formatLitersPlain(ml) {
  if (typeof ml !== "number" || !Number.isFinite(ml) || ml <= 0) return "0";
  return String(Number((Math.round(ml) / 1000).toFixed(2)));
}

/**
 * Compute the upper scale (ml) for the interactive 3D glass & slider.
 * Normally matches `goalMl` (2500 ml) so a full glass equals the daily goal,
 * and expands in 250 ml steps if logged water already exceeds `goalMl`.
 * @param {number} [ml=0]
 * @param {number} [goalMl=DEFAULT_WATER_GOAL_ML]
 * @returns {number}
 */
export function computeGlassMaxMl(ml = 0, goalMl = DEFAULT_WATER_GOAL_ML) {
  const safeGoal = toSafeGoalMl(goalMl);
  const safeMl =
    typeof ml === "number" && Number.isFinite(ml) && ml > 0
      ? Math.min(MAX_WATER_ML, Math.round(ml))
      : 0;
  const ceiledMl = Math.ceil(safeMl / WATER_STEP_ML) * WATER_STEP_ML;
  return Math.min(MAX_WATER_ML, Math.max(safeGoal, ceiledMl));
}

/**
 * Snap an arbitrary ml amount to the nearest `stepMl` (default 250 ml)
 * and clamp strictly inside `[0, maxMl]`.
 * @param {number} ml
 * @param {number} [maxMl=DEFAULT_WATER_GOAL_ML]
 * @param {number} [stepMl=WATER_STEP_ML]
 * @returns {number}
 */
export function snapWaterMl(ml, maxMl = DEFAULT_WATER_GOAL_ML, stepMl = WATER_STEP_ML) {
  const safeStep = toSafeStepMl(stepMl);
  const safeMax =
    typeof maxMl === "number" && Number.isFinite(maxMl) && maxMl >= 0
      ? Math.min(MAX_WATER_ML, Math.round(maxMl))
      : DEFAULT_WATER_GOAL_ML;
  if (typeof ml !== "number" || !Number.isFinite(ml) || ml <= 0 || safeMax <= 0) {
    return 0;
  }
  const snapped = Math.round(ml / safeStep) * safeStep;
  return Math.max(0, Math.min(safeMax, snapped));
}

/**
 * Step water up or down by `deltaSteps` (e.g. +1 or -1 glass of 250 ml),
 * staying cleanly aligned to the 250 ml grid and clamped inside `[0, maxMl]`.
 * @param {number} currentMl
 * @param {number} deltaSteps
 * @param {number} [maxMl=MAX_WATER_ML]
 * @param {number} [stepMl=WATER_STEP_ML]
 * @returns {number}
 */
export function stepWaterMl(currentMl, deltaSteps, maxMl = MAX_WATER_ML, stepMl = WATER_STEP_ML) {
  const safeStep = toSafeStepMl(stepMl);
  const safeMax =
    typeof maxMl === "number" && Number.isFinite(maxMl) && maxMl >= 0
      ? Math.min(MAX_WATER_ML, Math.round(maxMl))
      : MAX_WATER_ML;
  const safeCurrent =
    typeof currentMl === "number" && Number.isFinite(currentMl) && currentMl > 0
      ? Math.min(safeMax, Math.round(currentMl))
      : 0;
  const steps =
    typeof deltaSteps === "number" && Number.isFinite(deltaSteps)
      ? Math.trunc(deltaSteps)
      : 0;

  if (steps === 0) return safeCurrent;

  const baseStep =
    steps > 0
      ? Math.floor(safeCurrent / safeStep)
      : Math.ceil(safeCurrent / safeStep);
  const next = (baseStep + steps) * safeStep;
  return Math.max(0, Math.min(safeMax, next));
}

/**
 * Continuous visual fill ratio in [0, 1] for rendering the water level inside the glass.
 * @param {number} ml
 * @param {number} [maxMl=DEFAULT_WATER_GOAL_ML]
 * @returns {number}
 */
export function computeFillRatio(ml, maxMl = DEFAULT_WATER_GOAL_ML) {
  const safeMax = toSafeGoalMl(maxMl);
  if (typeof ml !== "number" || !Number.isFinite(ml) || ml <= 0) return 0;
  return Math.max(0, Math.min(1, ml / safeMax));
}

/**
 * Map a vertical pointer coordinate (`clientY`) inside a bounding box `{ top, height }`
 * to a continuous glass fill ratio in `[0, 1]`.
 * Dragging up (smaller clientY) increases fill; dragging down decreases fill.
 * @param {number} clientY
 * @param {{ top: number, height: number } | null | undefined} rect
 * @param {{ topPadRatio?: number, bottomPadRatio?: number }} [opts]
 * @returns {number}
 */
export function clientYToGlassFill(
  clientY,
  rect,
  { topPadRatio = 0.16, bottomPadRatio = 0.14 } = {}
) {
  if (
    typeof clientY !== "number" ||
    !Number.isFinite(clientY) ||
    !rect ||
    typeof rect.top !== "number" ||
    !Number.isFinite(rect.top) ||
    typeof rect.height !== "number" ||
    !Number.isFinite(rect.height) ||
    rect.height <= 0
  ) {
    return 0;
  }

  const topY = rect.top + rect.height * topPadRatio;
  const bottomY = rect.top + rect.height * (1 - bottomPadRatio);
  const span = bottomY - topY;
  if (span <= 0) return 0;

  const ratio = (bottomY - clientY) / span;
  return Math.max(0, Math.min(1, ratio));
}

/**
 * Convert a pointer drag `clientY` over the glass stage into both a smooth visual
 * `fillRatio` and a snapped 250 ml `snappedMl` value.
 * @param {number} clientY
 * @param {{ top: number, height: number } | null | undefined} rect
 * @param {number} [maxMl=DEFAULT_WATER_GOAL_ML]
 * @param {{ topPadRatio?: number, bottomPadRatio?: number, stepMl?: number }} [opts]
 * @returns {{ fillRatio: number, rawMl: number, snappedMl: number }}
 */
export function clientYToWaterMl(
  clientY,
  rect,
  maxMl = DEFAULT_WATER_GOAL_ML,
  opts = {}
) {
  const safeMax = toSafeGoalMl(maxMl);
  const fillRatio = clientYToGlassFill(clientY, rect, opts);
  const rawMl = fillRatio * safeMax;
  const snappedMl = snapWaterMl(rawMl, safeMax, opts.stepMl ?? WATER_STEP_ML);
  return { fillRatio, rawMl, snappedMl };
}

/**
 * Compute inner radius of the flared stainless steel tumbler at height `y`.
 * @param {number} y
 * @returns {number}
 */
export function getTumblerInnerRadiusAtY(y) {
  const t = Math.max(
    0,
    Math.min(
      1,
      (y - TUMBLER_INNER_BOTTOM_Y) / (TUMBLER_INNER_TOP_Y - TUMBLER_INNER_BOTTOM_Y)
    )
  );
  return TUMBLER_INNER_BOTTOM_R + t * (TUMBLER_INNER_TOP_R - TUMBLER_INNER_BOTTOM_R);
}

/**
 * Pure 3D liquid column dimensions inside the steel tumbler for a given `fillRatio` in `[0, 1]`.
 * Leaves a 0.008 inset from the brushed steel wall to prevent z-fighting.
 * @param {number} fillRatio
 * @returns {{ visible: boolean, bottomY: number, surfaceY: number, bottomRadius: number, topRadius: number }}
 */
export function computeTumblerLiquidDimensions(fillRatio) {
  const clamped =
    typeof fillRatio === "number" && Number.isFinite(fillRatio)
      ? Math.max(0, Math.min(1, fillRatio))
      : 0;
  const bottomY = TUMBLER_LIQUID_MIN_Y;
  const surfaceY = bottomY + clamped * (TUMBLER_LIQUID_MAX_Y - bottomY);
  const clearance = 0.008;
  return {
    visible: clamped > 0.004,
    bottomY,
    surfaceY,
    bottomRadius: Math.max(0.05, getTumblerInnerRadiusAtY(bottomY) - clearance),
    topRadius: Math.max(0.05, getTumblerInnerRadiusAtY(surfaceY) - clearance)
  };
}

/**
 * Plain factual spoken value for `aria-valuetext` on the water slider.
 * Never makes any health claim.
 * @param {number} ml
 * @param {number} [goalMl=DEFAULT_WATER_GOAL_ML]
 * @returns {string}
 */
export function formatSpokenWaterValue(ml, goalMl = DEFAULT_WATER_GOAL_ML) {
  const safeMl =
    typeof ml === "number" && Number.isFinite(ml) && ml > 0
      ? Math.min(MAX_WATER_ML, Math.round(ml))
      : 0;
  const safeGoal = toSafeGoalMl(goalMl);
  const glasses = Number((safeMl / WATER_STEP_ML).toFixed(1));
  const glassWord = glasses === 1 ? "glass" : "glasses";
  return `${formatLitersPlain(safeMl)} of ${formatLitersPlain(safeGoal)} litres, ${glasses} ${glassWord}`;
}

/**
 * Build quarter-litre (0.25 L) graduation tick marks along the drinking glass
 * from `stepMl` up to `maxMl`.
 * @param {number} [maxMl=DEFAULT_WATER_GOAL_ML]
 * @param {number} [stepMl=WATER_STEP_ML]
 * @returns {Array<{ ml: number, fillRatio: number, isLitre: boolean, isHalfLitre: boolean, label: string | null }>}
 */
export function buildQuarterLitreMarks(
  maxMl = DEFAULT_WATER_GOAL_ML,
  stepMl = WATER_STEP_ML
) {
  const safeMax = toSafeGoalMl(maxMl);
  const safeStep = toSafeStepMl(stepMl);
  const marks = [];
  for (let ml = safeStep; ml <= safeMax; ml += safeStep) {
    const isLitre = ml % 1000 === 0;
    const isHalfLitre = !isLitre && ml % 500 === 0;
    const label = isLitre
      ? `${formatLitersPlain(ml)} L`
      : isHalfLitre
        ? ml === safeMax
          ? `${formatLitersPlain(ml)} L`
          : formatLitersPlain(ml)
        : null;
    marks.push({
      ml,
      fillRatio: Math.max(0, Math.min(1, ml / safeMax)),
      isLitre,
      isHalfLitre,
      label
    });
  }
  return marks;
}

/**
 * Accessible label for the Home single-line water button.
 * Never makes any health claim.
 * @param {number} ml
 * @param {number} [goalMl=DEFAULT_WATER_GOAL_ML]
 * @returns {string}
 */
export function buildWaterLineAriaLabel(ml, goalMl = DEFAULT_WATER_GOAL_ML) {
  const safeMl =
    typeof ml === "number" && Number.isFinite(ml) && ml > 0
      ? Math.min(MAX_WATER_ML, Math.round(ml))
      : 0;
  const safeGoal = toSafeGoalMl(goalMl);
  return `Water, ${formatLitersPlain(safeMl)} of ${formatLitersPlain(safeGoal)} litres. Tap to add ${WATER_STEP_ML} ml.`;
}
