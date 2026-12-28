import React, { useEffect, useId, useRef, useState } from "react";
import {
  DEFAULT_WATER_GOAL_ML,
  formatWaterOfGoal,
  MAX_WATER_ML
} from "../lib/water.js";
import {
  buildWaterLineAriaLabel,
  computeFillRatio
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
  const steelGradId = useId();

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
              <linearGradient id={steelGradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#B8C0C3" />
                <stop offset="32%" stopColor="#E1E5E6" />
                <stop offset="68%" stopColor="#C9CED1" />
                <stop offset="100%" stopColor="#8E9893" />
              </linearGradient>
              <clipPath id={clipId}>
                <path d="M5.2 4.5 L18.8 4.5 L17.0 24.0 L7.0 24.0 Z" />
              </clipPath>
            </defs>

            {/* Steel tumbler body */}
            <path
              d="M4.2 3.8 L19.8 3.8 L17.8 24.6 Q17.7 25.5 16.6 25.5 L7.4 25.5 Q6.3 25.5 6.2 24.6 Z"
              fill={`url(#${steelGradId})`}
              stroke="#5A655F"
              strokeWidth="1.25"
              strokeLinejoin="round"
            />

            {/* Interior steel recess */}
            <path
              d="M5.4 4.8 L18.6 4.8 L16.9 23.9 L7.1 23.9 Z"
              fill="#FFFFFF"
              fillOpacity="0.62"
            />

            {/* Live water level inside the clipped tumbler interior */}
            {fillRatio > 0 && (
              <g clipPath={`url(#${clipId})`}>
                <g
                  className="pc-water-line-fill"
                  style={{ transform: `translateY(${waterTopY.toFixed(2)}px)` }}
                >
                  <g
                    key={waveTick}
                    className={`pc-water-line-wave ${waveActive ? "pc-water-line-wave--active" : ""}`.trim()}
                  >
                    <path
                      d="M1 1.2 Q6 -0.8 12 1.2 T23 1.2 L23 24 L1 24 Z"
                      fill="#8E9893"
                      fillOpacity="0.62"
                    />
                    <path
                      d="M1 1.2 Q6 -0.8 12 1.2 T23 1.2"
                      fill="none"
                      stroke="#17201C"
                      strokeOpacity="0.55"
                      strokeWidth="1.15"
                    />
                  </g>
                </g>
              </g>
            )}

            {/* Rolled steel lip highlight */}
            <line
              x1="3.6"
              y1="3.8"
              x2="20.4"
              y2="3.8"
              stroke="#17201C"
              strokeWidth="1.4"
              strokeLinecap="round"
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
