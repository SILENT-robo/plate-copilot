import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, ButtonRow, Disclaimer, ScreenFrame, Sentence } from "../ui/index.js";
import { formatUserErrorMessage, isDailyLimitError } from "../lib/errorMessages.js";
import { NO_FOOD_MESSAGE } from "./checkLogLogic.js";
import {
  PHOTO_OBJECT_POSITION,
  formatPhotoLabelText,
  layoutPhotoLabels
} from "./labelBoxes.js";
import "./photo.css";

const DEFAULT_READING_SIZE = { width: 390, height: 420 };

export function ReadingScreen({
  photoUrl,
  foundItems = [],
  errorMessage,
  onCancel,
  onRetry,
  onOpenFoodSearch
}) {
  const headingRef = useRef(null);
  const heroRef = useRef(null);
  const imgRef = useRef(null);
  const labelRefs = useRef(new Map());
  const [containerSize, setContainerSize] = useState(DEFAULT_READING_SIZE);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [measuredSizes, setMeasuredSizes] = useState({});

  const safeFoundItems = Array.isArray(foundItems) ? foundItems : [];
  const foundCount = safeFoundItems.length;

  useEffect(() => {
    headingRef.current?.focus();
  }, [Boolean(errorMessage)]);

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
  }, []);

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
      layoutPhotoLabels(safeFoundItems, {
        containerWidth: containerSize.width,
        containerHeight: containerSize.height,
        naturalWidth: naturalSize.width,
        naturalHeight: naturalSize.height,
        objectPosition: PHOTO_OBJECT_POSITION,
        getLabelText: (item) => formatPhotoLabelText(item, { showCount: false }),
        measureLabel: (item, text, idx) => {
          const key = item.id || `${item.item || item.name || "dish"}-${idx}`;
          return measuredSizes[key] || null;
        }
      }),
    [safeFoundItems, containerSize, naturalSize, measuredSizes]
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

  const safeErrorMessage =
    errorMessage === NO_FOOD_MESSAGE
      ? NO_FOOD_MESSAGE
      : errorMessage
        ? formatUserErrorMessage(errorMessage, "Could not read that photo. Please try again.")
        : "";

  return (
    <ScreenFrame>
      <div ref={heroRef} className="pc-photo-hero pc-photo-hero--reading">
        {photoUrl && (
          <img
            ref={imgRef}
            src={photoUrl}
            alt="Your meal tray being read"
            className="pc-photo-hero-img"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
          />
        )}
        {placedLabels.map((entry) => {
          const item = entry.item;
          const key = item.id || `${item.item || item.name || "dish"}-${entry.idx}`;
          return (
            <span
              key={key}
              ref={(node) => {
                if (node) labelRefs.current.set(key, node);
                else labelRefs.current.delete(key);
              }}
              className="pc-photo-label"
              style={{
                left: `${entry.leftPx}px`,
                top: `${entry.topPx}px`
              }}
            >
              {entry.labelText}
            </span>
          );
        })}
      </div>

      <div className="pc-photo-reading-body">
        <h1 ref={headingRef} tabIndex={-1} className="pc-heading">
          {safeErrorMessage === NO_FOOD_MESSAGE
            ? NO_FOOD_MESSAGE
            : safeErrorMessage
              ? "Couldn’t read that photo"
              : "Finding the food"}
        </h1>

        <Sentence size="lg">
          {safeErrorMessage === NO_FOOD_MESSAGE
            ? "Move closer with good lighting and try again. Nothing was logged."
            : safeErrorMessage
              ? safeErrorMessage
              : `${foundCount} found so far. This takes about 10 seconds.`}
        </Sentence>

        <div className="pc-spacer" />

        <ButtonRow>
          {isDailyLimitError(safeErrorMessage) && typeof onOpenFoodSearch === "function" ? (
            <Button variant="primary" onClick={onOpenFoodSearch}>
              Search food
            </Button>
          ) : safeErrorMessage && onRetry ? (
            <Button variant="primary" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
