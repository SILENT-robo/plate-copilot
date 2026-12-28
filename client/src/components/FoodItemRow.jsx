import React from "react";
import { formatGrams, formatPortionAmount, getPortionStepGrams } from "../lib/portions.js";
import { ChevronIcon, MinusIcon, PlusIcon, TrashIcon } from "./Icons.jsx";

function formatNumberOrUnknown(value, unit) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Unknown";
  return `${value} ${unit}`;
}

export function FoodItemRow({ item, isExpanded, onToggle, onStep, onRemove }) {
  const amountLabel = formatPortionAmount(item);
  const canStep = typeof item.grams === "number" && getPortionStepGrams(item) > 0;
  const isLowConfidence = item.confidence === "low";
  const hasKcal = typeof item.kcal === "number" && Number.isFinite(item.kcal);
  const sourceLabel = item.nutritionSource === "user-entry" ? "Added by you" : "Gemini estimate";

  return (
    <li className="food-item">
      <button
        type="button"
        className="food-row-btn"
        aria-expanded={isExpanded}
        onClick={onToggle}
      >
        <div className="food-row-main">
          <div className="food-name-line">
            <span className="food-name">{item.item}</span>
            {isLowConfidence && <span className="badge-unsure">Not sure</span>}
          </div>
        </div>
        <div className="food-row-meta">
          <span className="food-amount num">{amountLabel}</span>
          <span className="food-kcal num">{hasKcal ? `${item.kcal} kcal` : "—"}</span>
          <ChevronIcon expanded={isExpanded} size={16} />
        </div>
      </button>

      {isExpanded && (
        <div className="food-details">
          {canStep && (
            <div className="portion-stepper">
              <div className="stepper-controls">
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label={`Decrease ${item.item}`}
                  disabled={item.grams <= 0}
                  onClick={() => onStep(-1)}
                >
                  <MinusIcon size={18} />
                </button>
                <div className="stepper-readout">
                  <span className="stepper-unit num">{amountLabel}</span>
                  <span className="stepper-grams num">{formatGrams(item.grams)}</span>
                </div>
                <button
                  type="button"
                  className="stepper-btn"
                  aria-label={`Increase ${item.item}`}
                  onClick={() => onStep(1)}
                >
                  <PlusIcon size={18} />
                </button>
              </div>
              {typeof item.low === "number" && typeof item.high === "number" && (
                <span className="stepper-grams num">
                  Likely {item.low}–{item.high} g
                </span>
              )}
            </div>
          )}

          <div className="food-facts num">
            <span>Protein: {formatNumberOrUnknown(item.protein, "g")}</span>
            <span>Carbs: {formatNumberOrUnknown(item.carbs, "g")}</span>
            <span>Fat: {formatNumberOrUnknown(item.fat, "g")}</span>
          </div>

          <div className="food-details-footer">
            <span className="source-tag">Source: {sourceLabel}</span>
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={onRemove}
            >
              <TrashIcon size={16} />
              <span>Remove</span>
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
