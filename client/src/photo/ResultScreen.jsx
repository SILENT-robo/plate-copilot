import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatDishName } from "../lib/dishFormat.js";
import {
  calculateMealTotals,
  formatPacketMissingMacroNote
} from "../lib/nutrition.js";
import { Button, Disclaimer, ScreenFrame, Sentence } from "../ui/index.js";
import {
  buildCheckLogSummaryParts,
  formatMealHeaderLabel,
  isFavouriteDuplicate
} from "./checkLogLogic.js";
import {
  PHOTO_OBJECT_POSITION,
  formatPhotoLabelText,
  formatPhotoPortion,
  layoutPhotoLabels,
  resolvePhotoPortionType
} from "./labelBoxes.js";
import "./photo.css";

const DEFAULT_RESULT_SIZE = { width: 390, height: 292 };

export function ResultScreen({
  mealType,
  targetDayKey = "",
  todayKey = "",
  photoUrl,
  loggedMeal,
  dayTotals,
  targets,
  favourites = [],
  isFavouriteSaved = false,
  canSaveFavourite = true,
  onSaveFavourite,
  onUndo,
  onSelectItem
}) {
  const headingRef = useRef(null);
  const heroRef = useRef(null);
  const imgRef = useRef(null);
  const labelRefs = useRef(new Map());
  const [containerSize, setContainerSize] = useState(DEFAULT_RESULT_SIZE);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [measuredSizes, setMeasuredSizes] = useState({});
  const [justSavedFav, setJustSavedFav] = useState(false);

  const items = Array.isArray(loggedMeal?.items) ? loggedMeal.items : [];
  const mealTotals = calculateMealTotals(items);
  const resolvedMealType = mealType || loggedMeal?.mealType;
  const mealLabel = formatMealHeaderLabel(resolvedMealType, targetDayKey, todayKey);
  const summaryParts = buildCheckLogSummaryParts({ items, mealTotals });
  const alreadySavedFav =
    Boolean(isFavouriteSaved) ||
    justSavedFav ||
    isFavouriteDuplicate(favourites, { mealType: resolvedMealType, items });

  useEffect(() => {
    headingRef.current?.focus();
    setJustSavedFav(false);
  }, [loggedMeal?.id]);

  useEffect(() => {
    const el = heroRef.current;
    if (!el) return undefined;
    const readSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize((prev) =>
          Math.abs(prev.width - rect.width) >= 1 || Math.abs(prev.height - rect.height) >= 1
            ? { width: rect.width, height: rect.height }
            : prev
        );
      }
    };
    readSize();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(readSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [photoUrl]);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    } else {
      setNaturalSize({ width: 0, height: 0 });
    }
  }, [photoUrl]);

  const placedLabels = useMemo(
    () =>
      layoutPhotoLabels(items, {
        containerWidth: containerSize.width,
        containerHeight: containerSize.height,
        naturalWidth: naturalSize.width,
        naturalHeight: naturalSize.height,
        objectPosition: PHOTO_OBJECT_POSITION,
        getLabelText: (item) => {
          const isCountable = resolvePhotoPortionType(item) === "countable";
          return formatPhotoLabelText(item, { showCount: true, isCountable });
        },
        measureLabel: (item, text, idx) => {
          const key = item.id || `${item.item || item.name || "dish"}-${idx}`;
          return measuredSizes[key] || null;
        }
      }),
    [items, containerSize, naturalSize, measuredSizes]
  );

  useLayoutEffect(() => {
    if (placedLabels.length === 0) return;
    let changed = false;
    const next = {};
    for (const entry of placedLabels) {
      const key = entry.item.id || `${entry.item.item || entry.item.name || "dish"}-${entry.idx}`;
      const el = labelRefs.current.get(key);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      next[key] = { width: Math.ceil(rect.width), height: Math.ceil(rect.height) };
      const prev = measuredSizes[key];
      if (!prev || Math.abs(prev.width - next[key].width) >= 1 || Math.abs(prev.height - next[key].height) >= 1) {
        changed = true;
      }
    }
    if (changed) {
      setMeasuredSizes(next);
    }
  }, [placedLabels, measuredSizes]);

  return (
    <ScreenFrame>
      {photoUrl && (
        <div ref={heroRef} className="pc-photo-hero pc-photo-hero--result">
          <img
            ref={imgRef}
            src={photoUrl}
            alt="Your logged meal tray"
            className="pc-photo-hero-img"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
          />
          {placedLabels.map((entry) => {
            const item = entry.item;
            const key = item.id || `${item.item || item.name || "dish"}-${entry.idx}`;
            const isUncertain = item.confidence === "low";
            const labelText = entry.labelText;

            return (
              <button
                key={key}
                ref={(node) => {
                  if (node) labelRefs.current.set(key, node);
                  else labelRefs.current.delete(key);
                }}
                type="button"
                className={`pc-photo-label${isUncertain ? " pc-photo-label--low" : ""}`}
                style={{
                  left: `${entry.leftPx}px`,
                  top: `${entry.topPx}px`
                }}
                onClick={() => onSelectItem?.(entry.idx)}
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

        <div className="pc-check-summary-group">
          <Sentence size="lg">{summaryParts.kcalLine}</Sentence>
          <p className="pc-check-summary-macros">{summaryParts.macroLine}</p>
          {summaryParts.missingMacrosNotice ? (
            <p className="pc-check-status-note">{summaryParts.missingMacrosNotice}</p>
          ) : null}
          {summaryParts.uncountedNotice ? (
            <p className="pc-check-status-note">{summaryParts.uncountedNotice}</p>
          ) : null}
        </div>

        <div className="pc-photo-result-list">
          {items.map((item, idx) => {
            const displayName = formatDishName(item.item || item.dish || item.name || "Item") || "Item";
            const portionText = formatPhotoPortion(item);
            const isLow = item.confidence === "low";
            const packetMissingNote = formatPacketMissingMacroNote(item);

            return (
              <button
                key={item.id || `${displayName}-${idx}`}
                type="button"
                className="pc-photo-result-row"
                onClick={() => onSelectItem?.(idx)}
              >
                <span className="pc-photo-result-row-name">
                  {displayName}
                  {isLow && (
                    <>
                      {" "}
                      <span className="pc-photo-result-unsure">not sure</span>
                    </>
                  )}
                  {packetMissingNote ? (
                    <span className="pc-check-row-meta pc-check-row-missing">
                      {packetMissingNote}
                    </span>
                  ) : null}
                </span>
                <span className="pc-photo-result-portion">{portionText}</span>
              </button>
            );
          })}
        </div>

        {canSaveFavourite && onSaveFavourite && items.length > 0 ? (
          <Button
            variant="secondary"
            disabled={alreadySavedFav}
            onClick={() => {
              if (alreadySavedFav) return;
              setJustSavedFav(true);
              onSaveFavourite(loggedMeal);
            }}
          >
            {alreadySavedFav ? "Saved" : "Save favourite"}
          </Button>
        ) : null}
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
