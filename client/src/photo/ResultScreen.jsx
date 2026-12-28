import React, { useEffect, useRef } from "react";
import { formatDishName, formatNumberUnit } from "../lib/dishFormat.js";
import { calculateMealTotals, formatNumber, formatUncountedNotice } from "../lib/nutrition.js";
import { Button, Disclaimer, ScreenFrame, Sentence } from "../ui/index.js";
import {
  filterValidLabelBoxes,
  formatMealTypeLabel,
  formatPhotoLabelText,
  formatPhotoPortion,
  resolvePhotoPortionType
} from "./labelBoxes.js";
import "./photo.css";

function buildResultSummary({ mealTotals, dayTotals, targets }) {
  const parts = [];
  const protein = Math.round(Number(mealTotals?.protein) || 0);
  const kcal = Number(mealTotals?.kcal) || 0;
  parts.push(
    `${formatNumberUnit(protein, "g")} protein, ${formatNumberUnit(formatNumber(kcal), "kcal")}.`
  );

  const targetProtein = Number(targets?.protein) || 0;
  const totalProtein = Number(dayTotals?.protein) || 0;
  if (targetProtein > 0 && totalProtein >= targetProtein) {
    parts.push("That’s your protein done for today.");
  }

  const uncounted = formatUncountedNotice(mealTotals?.uncountedCount || 0);
  if (uncounted) {
    parts.push(`${uncounted}.`);
  }

  return parts.join(" ");
}

export function ResultScreen({
  mealType,
  photoUrl,
  loggedMeal,
  dayTotals,
  targets,
  onUndo,
  onSelectItem
}) {
  const headingRef = useRef(null);
  const items = Array.isArray(loggedMeal?.items) ? loggedMeal.items : [];
  const mealTotals = loggedMeal?.totals || calculateMealTotals(items);
  const labelItems = filterValidLabelBoxes(
    items.map((item, idx) => ({ ...item, __idx: idx }))
  );
  const mealLabel = formatMealTypeLabel(mealType || loggedMeal?.mealType);
  const summaryText = buildResultSummary({ mealTotals, dayTotals, targets });

  useEffect(() => {
    headingRef.current?.focus();
  }, [loggedMeal?.id]);

  return (
    <ScreenFrame>
      {photoUrl && (
        <div className="pc-photo-hero pc-photo-hero--result">
          <img
            src={photoUrl}
            alt="Your logged meal tray"
            className="pc-photo-hero-img"
          />
          {labelItems.map((item, i) => {
            const isUncertain = item.confidence === "low";
            const isCountable = resolvePhotoPortionType(item) === "countable";
            const labelText = formatPhotoLabelText(item, {
              showCount: true,
              isCountable
            });

            return (
              <button
                key={item.id || `${item.item || item.name || "dish"}-${i}`}
                type="button"
                className={`pc-photo-label${isUncertain ? " pc-photo-label--low" : ""}`}
                style={{
                  left: `${item.labelPos.x}%`,
                  top: `${item.labelPos.y}%`
                }}
                onClick={() => onSelectItem?.(item.__idx)}
                aria-label={isUncertain ? `Check ${labelText}` : `Edit ${labelText}`}
              >
                <span className="pc-photo-label-text">{labelText}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="pc-photo-result-body">
        <div className="pc-photo-result-head">
          <h1 ref={headingRef} tabIndex={-1} className="pc-photo-result-title">
            {mealLabel} logged
          </h1>
          {onUndo && (
            <Button
              variant="text"
              className="pc-photo-result-undo"
              onClick={onUndo}
            >
              Undo
            </Button>
          )}
        </div>

        <Sentence size="lg">{summaryText}</Sentence>

        <div className="pc-photo-result-list">
          {items.map((item, idx) => {
            const displayName = formatDishName(item.item || item.dish || item.name || "Item") || "Item";
            const portionText = formatPhotoPortion(item);
            const isLow = item.confidence === "low";

            return (
              <button
                key={item.id || `${displayName}-${idx}`}
                type="button"
                className="pc-photo-result-row"
                onClick={() => onSelectItem?.(idx)}
              >
                <span>
                  {displayName}
                  {isLow && (
                    <>
                      {" "}
                      <span className="pc-photo-result-unsure">not sure</span>
                    </>
                  )}
                </span>
                <span className="pc-photo-result-portion">{portionText}</span>
              </button>
            );
          })}
        </div>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
