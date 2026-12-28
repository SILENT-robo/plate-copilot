import React, { useEffect, useRef, useState } from "react";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { formatNumber, formatNutritionSource } from "../lib/nutrition.js";
import { getPortionStepGrams } from "../lib/portions.js";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar
} from "../ui/index.js";
import {
  formatMealTypeLabel,
  formatPhotoLikelyRangeText,
  formatPhotoPortion,
  normalizePhotoItemForDisplay,
  stepPhotoItemPortion
} from "./labelBoxes.js";
import "./photo.css";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function formatKcalProteinReadout(item) {
  const parts = [];
  if (typeof item?.kcal === "number" && Number.isFinite(item.kcal)) {
    parts.push(formatNumberUnit(formatNumber(item.kcal), "kcal"));
  }
  if (typeof item?.protein === "number" && Number.isFinite(item.protein)) {
    parts.push(formatNumberUnit(Math.round(item.protein), "g"));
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
  const headingRef = useRef(null);
  const [selectedIndex, setSelectedIndex] = useState(() =>
    pickInitialIndex(items, initialSelectedIndex)
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, [loggedMeal?.id]);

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
    const updatedItem = stepPhotoItemPortion(current, direction);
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
  const hintDishFormatted = formatDishName(hintDishRaw) || "Mixed veg";
  const hintDishText = DEVANAGARI_RE.test(hintDishFormatted)
    ? hintDishFormatted
    : hintDishFormatted.toLowerCase();
  const hintText = `Wrong food? Say it: “that’s not ${hintDishText}, it’s baingan”.`;

  return (
    <ScreenFrame>
      <TopBar
        onBack={onBack}
        title={
          <h1 ref={headingRef} tabIndex={-1} className="pc-photo-fix-title">
            {mealLabel}
          </h1>
        }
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
            const normalizedItem = normalizePhotoItemForDisplay(item);
            const displayName =
              formatDishName(normalizedItem.item || normalizedItem.dish || normalizedItem.name || "Item") ||
              "Item";
            const portionLabel = formatPhotoPortion(normalizedItem);
            const isExpanded = idx === selectedIndex;

            if (isExpanded) {
              const canStep =
                typeof normalizedItem.grams === "number" &&
                getPortionStepGrams(normalizedItem) > 0;
              const readout = formatKcalProteinReadout(normalizedItem);
              const rangeNote = formatPhotoLikelyRangeText(
                normalizedItem,
                formatNutritionSource(normalizedItem?.nutritionSource)
              );

              return (
                <div
                  key={normalizedItem.id || `${displayName}-${idx}`}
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
                      disabled={!canStep || normalizedItem.grams <= 0}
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
                key={normalizedItem.id || `${displayName}-${idx}`}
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
            onOpenAskForFix?.(`that's not ${hintDishText}, it's `)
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
