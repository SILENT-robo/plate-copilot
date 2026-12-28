import React, { useEffect, useRef } from "react";
import { Button, ButtonRow, Disclaimer, ScreenFrame, Sentence } from "../ui/index.js";
import { filterValidLabelBoxes, formatPhotoLabelText } from "./labelBoxes.js";
import "./photo.css";

export function ReadingScreen({
  photoUrl,
  foundItems = [],
  errorMessage,
  onCancel,
  onRetry
}) {
  const headingRef = useRef(null);
  const safeFoundItems = Array.isArray(foundItems) ? foundItems : [];
  const validLabelItems = filterValidLabelBoxes(safeFoundItems);
  const foundCount = safeFoundItems.length;

  useEffect(() => {
    headingRef.current?.focus();
  }, [Boolean(errorMessage)]);

  return (
    <ScreenFrame>
      <div className="pc-photo-hero pc-photo-hero--reading">
        {photoUrl && (
          <img
            src={photoUrl}
            alt="Your meal tray being read"
            className="pc-photo-hero-img"
          />
        )}
        {validLabelItems.map((item, idx) => (
          <span
            key={item.id || `${item.item || item.name || "dish"}-${idx}`}
            className="pc-photo-label"
            style={{
              left: `${item.labelPos.x}%`,
              top: `${item.labelPos.y}%`
            }}
          >
            {formatPhotoLabelText(item, { showCount: false })}
          </span>
        ))}
      </div>

      <div className="pc-photo-reading-body">
        <h1 ref={headingRef} tabIndex={-1} className="pc-heading">
          {errorMessage ? "Couldn’t read that photo" : "Finding the food"}
        </h1>

        <Sentence size="lg">
          {errorMessage
            ? errorMessage
            : `${foundCount} found so far. This takes 4 to 8 seconds.`}
        </Sentence>

        <div className="pc-spacer" />

        <ButtonRow>
          {errorMessage && onRetry && (
            <Button variant="primary" onClick={onRetry}>
              Try again
            </Button>
          )}
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
