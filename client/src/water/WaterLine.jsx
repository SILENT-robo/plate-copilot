import React, { useEffect, useId, useRef, useState } from "react";
import {
  DEFAULT_WATER_GOAL_ML,
  formatWaterOfGoal,
  MAX_WATER_ML
} from "../lib/water.js";
import {
  buildWaterLineAriaLabel,
  computeFillRatio,
  WATER_GLASS_COLORS
} from "./waterGlassLogic.js";
import "./water.css";

function prefersReducedMotion() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function triggerLightVibration(ms = 10) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore unsupported vibration environments
  }
}

function clampMl(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(MAX_WATER_ML, Math.round(value));
}

export function WaterLine({
  ml = 0,
  goalMl = DEFAULT_WATER_GOAL_ML,
  onAddGlass,
  onRemoveGlass
}) {
  const safeMl = clampMl(ml);
  const safeGoal =
    typeof goalMl === "number" && Number.isFinite(goalMl) && goalMl > 0
      ? Math.min(MAX_WATER_ML, Math.round(goalMl))
      : DEFAULT_WATER_GOAL_ML;

  const [displayMl, setDisplayMl] = useState(safeMl);
  const [waveTick, setWaveTick] = useState(0);
  const [waveActive, setWaveActive] = useState(false);

  const prevMlRef = useRef(safeMl);
  const displayMlRef = useRef(safeMl);
  const countRafRef = useRef(0);
  const waveTimerRef = useRef(0);
  const clipId = useId();
  const glassGradId = useId();
  const waterGradId = useId();

  // Smooth count-up / count-down number transition when ml changes
  useEffect(() => {
    const prev = prevMlRef.current;
    prevMlRef.current = safeMl;

    if (countRafRef.current) {
      cancelAnimationFrame(countRafRef.current);
      countRafRef.current = 0;
    }

    if (prev === safeMl || prefersReducedMotion()) {
      displayMlRef.current = safeMl;
      setDisplayMl(safeMl);
      return undefined;
    }

    const from = displayMlRef.current;
    const to = safeMl;
    const durationMs = 240;
    const start = performance.now();

    const step = (now) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - p) ** 3;
      const next = Math.round(from + (to - from) * eased);
      displayMlRef.current = next;
      setDisplayMl(next);
      if (p < 1) {
        countRafRef.current = requestAnimationFrame(step);
      } else {
        countRafRef.current = 0;
      }
    };

    countRafRef.current = requestAnimationFrame(step);
    return () => {
      if (countRafRef.current) {
        cancelAnimationFrame(countRafRef.current);
        countRafRef.current = 0;
      }
    };
  }, [safeMl]);

  useEffect(() => {
    return () => {
      if (waveTimerRef.current) {
        clearTimeout(waveTimerRef.current);
        waveTimerRef.current = 0;
      }
    };
  }, []);

  const triggerWave = () => {
    if (prefersReducedMotion()) return;
    if (waveTimerRef.current) {
      clearTimeout(waveTimerRef.current);
    }
    setWaveTick((t) => t + 1);
    setWaveActive(true);
    waveTimerRef.current = setTimeout(() => {
      setWaveActive(false);
      waveTimerRef.current = 0;
    }, 500);
  };

  const handleAdd = () => {
    triggerWave();
    triggerLightVibration(10);
    onAddGlass?.();
  };

  const handleRemove = () => {
    if (safeMl <= 0) return;
    triggerLightVibration(8);
    onRemoveGlass?.();
  };

  const fillRatio = computeFillRatio(safeMl, safeGoal);
  // Interior coordinates of the small steel tumbler SVG: top y=4, bottom y=24 (height=20)
  const waterTopY = 24 - fillRatio * 18.5;
  const formattedAmount = formatWaterOfGoal(displayMl, safeGoal);
  const ariaLabel = buildWaterLineAriaLabel(safeMl, safeGoal);

  return (
    <div className="pc-water-line">
      <button
        type="button"
        className="pc-water-line-btn"
        onClick={handleAdd}
        aria-label={ariaLabel}
      >
        <span className="pc-water-line-left">
          <svg
            className="pc-water-line-icon"
            viewBox="0 0 24 28"
            width="22"
            height="26"
            aria-hidden="true"
            focusable="false"
          >
            <defs>
              <linearGradient id={glassGradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#D7ECF8" stopOpacity="0.65" />
                <stop offset="22%" stopColor="#FFFFFF" stopOpacity="0.9" />
                <stop offset="72%" stopColor="#F0F8FD" stopOpacity="0.72" />
                <stop offset="100%" stopColor="#CBE5F5" stopOpacity="0.68" />
              </linearGradient>
              <linearGradient id={waterGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={WATER_GLASS_COLORS.waterBrightCss} />
                <stop offset="55%" stopColor={WATER_GLASS_COLORS.waterMidCss} />
                <stop offset="100%" stopColor={WATER_GLASS_COLORS.waterBottomCss} />
              </linearGradient>
              <clipPath id={clipId}>
                <path d="M5.2 4.5 L18.8 4.5 L17.0 23.0 L7.0 23.0 Z" />
              </clipPath>
            </defs>

            {/* Clear drinking glass body */}
            <path
              d="M4.2 3.8 L19.8 3.8 L17.8 24.4 Q17.7 25.5 16.5 25.5 L7.5 25.5 Q6.3 25.5 6.2 24.4 Z"
              fill={`url(#${glassGradId})`}
              stroke={WATER_GLASS_COLORS.glassEdgeCss}
              strokeWidth="1.25"
              strokeLinejoin="round"
            />

            {/* Subtle thick clear base slab */}
            <path
              d="M6.8 23.0 L17.2 23.0 L17.0 24.2 Q16.9 24.9 16.2 24.9 L7.8 24.9 Q7.1 24.9 7.0 24.2 Z"
              fill="#BFE0F4"
              fillOpacity="0.52"
            />

            {/* Live bright blue-tinted water level inside the clear glass */}
            {fillRatio > 0 && (
              <g clipPath={`url(#${clipId})`}>
                <g
                  className="pc-water-line-fill"
                  style={{ transform: `translateY(${waterTopY.toFixed(2)}px)` }}
                >
                  <g
                    key={waveTick}
                    className={`pc-water-line-wave ${waveActive ? "pc-water-line-wave--active" : "pc-water-line-wave--idle"}`.trim()}
                  >
                    <path
                      d="M-3 1.2 Q3 -0.6 9 1.2 T21 1.2 T33 1.2 L33 25 L-3 25 Z"
                      fill={`url(#${waterGradId})`}
                      fillOpacity="0.9"
                    />
                    <path
                      d="M-3 1.2 Q3 -0.6 9 1.2 T21 1.2 T33 1.2"
                      fill="none"
                      stroke={WATER_GLASS_COLORS.meniscusCss}
                      strokeWidth="1.35"
                    />
                    <path
                      d="M-3 2.0 Q3 0.2 9 2.0 T21 2.0 T33 2.0"
                      fill="none"
                      stroke={WATER_GLASS_COLORS.waterTopCss}
                      strokeOpacity="0.72"
                      strokeWidth="0.9"
                    />
                  </g>
                </g>
              </g>
            )}

            {/* Subtle glass sheen reflection strip */}
            <path
              d="M6.7 6.0 L8.2 22.0"
              stroke="#FFFFFF"
              strokeOpacity="0.82"
              strokeWidth="1.5"
              strokeLinecap="round"
            />

            {/* Subtle quarter/half level tick marks */}
            <line x1="15.4" y1="9.1" x2="17.6" y2="9.1" stroke={WATER_GLASS_COLORS.markCss} strokeOpacity="0.45" strokeWidth="0.9" strokeLinecap="round" />
            <line x1="14.7" y1="13.8" x2="17.2" y2="13.8" stroke={WATER_GLASS_COLORS.markCss} strokeOpacity="0.58" strokeWidth="1" strokeLinecap="round" />
            <line x1="15.0" y1="18.4" x2="16.8" y2="18.4" stroke={WATER_GLASS_COLORS.markCss} strokeOpacity="0.45" strokeWidth="0.9" strokeLinecap="round" />

            {/* Crisp clear glass rim */}
            <ellipse
              cx="12"
              cy="3.8"
              rx="7.8"
              ry="1.25"
              fill="#FFFFFF"
              fillOpacity="0.45"
              stroke={WATER_GLASS_COLORS.glassEdgeCss}
              strokeWidth="1.15"
            />
          </svg>
          <span className="pc-water-line-label">Water</span>
        </span>

        <span
          className={`pc-water-line-amount ${safeMl > 0 ? "pc-water-line-amount--filled" : ""}`.trim()}
        >
          {formattedAmount}
        </span>
      </button>

      {safeMl > 0 && (
        <button
          type="button"
          className="pc-water-line-minus"
          aria-label="Remove 250 ml of water"
          onClick={handleRemove}
        >
          <span aria-hidden="true">−</span>
        </button>
      )}
    </div>
  );
}

export default WaterLine;
