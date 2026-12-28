import React, { useEffect, useState } from "react";
import {
  formatNumber,
  formatNutritionSource,
  stepItemPortion
} from "../lib/nutrition.js";
import {
  CUP_GRAMS,
  GLASS_GRAMS,
  KATORI_GRAMS,
  TBSP_GRAMS,
  classifyPortionType,
  formatFractionNumber,
  formatStoryPortion,
  getPortionStepGrams
} from "../lib/portions.js";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import { formatMealTypeLabel } from "./labelBoxes.js";
import "./photo.css";

function formatLikelyRangeText(item) {
  const sourceLabel = formatNutritionSource(item?.nutritionSource);
  const low = item?.low;
  const high = item?.high;

  if (
    typeof low !== "number" ||
    typeof high !== "number" ||
    !Number.isFinite(low) ||
    !Number.isFinite(high) ||
    high <= 0
  ) {
    return `${sourceLabel}.`;
  }

  const type = classifyPortionType(item);
  if (type === "grams" || type === "custom") {
    const lowR = Math.round(Math.max(0, low));
    const highR = Math.round(Math.max(lowR, high));
    if (lowR === highR) return `About ${lowR} g. ${sourceLabel}.`;
    return `Likely ${lowR} to ${highR} g. ${sourceLabel}.`;
  }

  const unitGrams =
    type === "katori"
      ? KATORI_GRAMS
      : type === "cup"
        ? CUP_GRAMS
        : type === "glass"
          ? GLASS_GRAMS
          : type === "tbsp"
            ? TBSP_GRAMS
            : getPortionStepGrams(item) || 40;

  const lowUnits = Math.max(0, low / unitGrams);
  const highUnits = Math.max(lowUnits, high / unitGrams);
  const lowText = formatFractionNumber(lowUnits);
  const highText = formatFractionNumber(highUnits);

  let unitWord = "katori";
  if (type === "countable") {
    unitWord = highUnits <= 1 ? "piece" : "pieces";
  } else if (type === "cup") {
    unitWord = highUnits <= 1 ? "cup" : "cups";
  } else if (type === "glass") {
    unitWord = highUnits <= 1 ? "glass" : "glasses";
  } else if (type === "tbsp") {
    unitWord = "tbsp";
  }

  if (lowText === highText) {
    return `About ${lowText} ${unitWord}. ${sourceLabel}.`;
  }
  return `Likely ${lowText} to ${highText} ${unitWord}. ${sourceLabel}.`;
}

function formatKcalProteinReadout(item) {
  const parts = [];
  if (typeof item?.kcal === "number" && Number.isFinite(item.kcal)) {
    parts.push(`${formatNumber(item.kcal)} kcal`);
  }
  if (typeof item?.protein === "number" && Number.isFinite(item.protein)) {
    parts.push(`${Math.round(item.protein)} g`);
  }
  return parts.join(", ");
}

function pickInitialIndex(items, initialSelectedIndex) {
  if (
    typeof initialSelectedIndex === "number" &&
    initialSelectedIndex >= 0 &&
    initialSelectedIndex < items.length
  ) {
    return initialSelectedIndex;
  }
  if (items.length > 1) return 1;
  return items.length > 0 ? 0 : -1;
}

export function FixScreen({
  mealType,
  loggedMeal,
  initialSelectedIndex,
  canSaveFavourite = true,
  onBack,
  onUndo,
  onUpdateMeal,
  onRemoveItem,
  onSaveFavourite,
  onDone,
  onOpenAskForFix
}) {
  const items = Array.isArray(loggedMeal?.items) ? loggedMeal.items : [];
  const [selectedIndex, setSelectedIndex] = useState(() =>
    pickInitialIndex(items, initialSelectedIndex)
  );

  useEffect(() => {
    setSelectedIndex((prev) => {
      if (items.length === 0) return -1;
      if (
        typeof initialSelectedIndex === "number" &&
        initialSelectedIndex >= 0 &&
        initialSelectedIndex < items.length &&
        prev === -1
      ) {
        return initialSelectedIndex;
      }
      if (prev >= items.length) return items.length - 1;
      return prev;
    });
  }, [items.length, initialSelectedIndex]);

  useEffect(() => {
    if (
      typeof initialSelectedIndex === "number" &&
      initialSelectedIndex >= 0 &&
      initialSelectedIndex < items.length
    ) {
      setSelectedIndex(initialSelectedIndex);
    }
  }, [initialSelectedIndex, loggedMeal?.id]);

  const mealLabel = formatMealTypeLabel(mealType || loggedMeal?.mealType);

  const handleStep = (index, direction) => {
    const current = items[index];
    if (!current) return;
    const updatedItem = stepItemPortion(current, direction);
    const nextItems = items.map((entry, i) => (i === index ? updatedItem : entry));
    onUpdateMeal?.(loggedMeal?.id, nextItems);
  };

  const handleRemove = (index) => {
    onRemoveItem?.(loggedMeal?.id, index);
    setSelectedIndex((prev) => {
      const remaining = items.length - 1;
      if (remaining <= 0) return -1;
      if (prev >= remaining) return remaining - 1;
      return prev;
    });
  };

  const lowConfidenceItem = items.find((entry) => entry?.confidence === "low");
  const hintDishRaw =
    lowConfidenceItem?.item ||
    items[selectedIndex]?.item ||
    items[0]?.item ||
    "mixed veg";
  const hintDishLower = String(hintDishRaw).trim().toLowerCase() || "mixed veg";
  const hintText = `Wrong food? Say it: “that’s not ${hintDishLower}, it’s baingan”.`;

  return (
    <ScreenFrame>
      <TopBar
        onBack={onBack}
        title={mealLabel}
        right={
          onUndo ? (
            <Button variant="text" onClick={onUndo}>
              Undo
            </Button>
          ) : null
        }
      />

      <div className="pc-photo-fix-body">
        <div className="pc-photo-fix-list">
          {items.map((item, idx) => {
            const displayName = item.item || item.dish || item.name || "Item";
            const portionLabel = formatStoryPortion(item);
            const isExpanded = idx === selectedIndex;

            if (isExpanded) {
              const canStep =
                typeof item.grams === "number" && getPortionStepGrams(item) > 0;
              const readout = formatKcalProteinReadout(item);
              const rangeNote = formatLikelyRangeText(item);

              return (
                <div
                  key={item.id || `${displayName}-${idx}`}
                  className="pc-photo-fix-card"
                >
                  <div className="pc-photo-fix-card-head">
                    <span className="pc-photo-fix-card-name">{displayName}</span>
                    {readout && (
                      <span className="pc-photo-fix-card-meta">{readout}</span>
                    )}
                  </div>

                  <div className="pc-photo-fix-stepper">
                    <button
                      type="button"
                      className="pc-photo-fix-step-btn"
                      aria-label="Less"
                      disabled={!canStep || item.grams <= 0}
                      onClick={() => handleStep(idx, -1)}
                    >
                      −
                    </button>
                    <span className="pc-photo-fix-step-value">{portionLabel}</span>
                    <button
                      type="button"
                      className="pc-photo-fix-step-btn"
                      aria-label="More"
                      disabled={!canStep}
                      onClick={() => handleStep(idx, 1)}
                    >
                      +
                    </button>
                  </div>

                  <div className="pc-photo-fix-card-foot">
                    <span>{rangeNote}</span>
                    <button
                      type="button"
                      className="pc-photo-fix-remove"
                      onClick={() => handleRemove(idx)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <button
                key={item.id || `${displayName}-${idx}`}
                type="button"
                className="pc-photo-fix-row"
                onClick={() => setSelectedIndex(idx)}
              >
                <span className="pc-photo-fix-row-name">{displayName}</span>
                <span className="pc-photo-fix-row-portion">{portionLabel}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="pc-photo-fix-hint"
          onClick={() =>
            onOpenAskForFix?.(`that's not ${hintDishLower}, it's `)
          }
        >
          {hintText}
        </button>

        <div className="pc-spacer" />

        <ButtonRow>
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
          {canSaveFavourite && (
            <Button
              variant="secondary"
              onClick={() => onSaveFavourite?.(loggedMeal)}
            >
              Favourite
            </Button>
          )}
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
