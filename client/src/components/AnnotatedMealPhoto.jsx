import React from "react";
import { classifyPortionType } from "../lib/portions.js";

const DEFAULT_ANCHORS = [
  { x: 26, y: 28 },
  { x: 74, y: 26 },
  { x: 28, y: 70 },
  { x: 72, y: 68 },
  { x: 50, y: 24 },
  { x: 50, y: 74 }
];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getAnchor(item, idx) {
  const pos = item?.labelPos;
  if (
    pos &&
    typeof pos.x === "number" &&
    typeof pos.y === "number" &&
    Number.isFinite(pos.x) &&
    Number.isFinite(pos.y)
  ) {
    return {
      x: clamp(pos.x, 14, 86),
      y: clamp(pos.y, 18, 82)
    };
  }
  const fallback = DEFAULT_ANCHORS[idx % DEFAULT_ANCHORS.length];
  return {
    x: clamp(fallback.x, 14, 86),
    y: clamp(fallback.y, 18, 82)
  };
}

function formatPillLabel(item) {
  const rawName = String(item?.item || item?.name || "Item").trim();
  const baseName = rawName || "Item";
  const isUncertain = item?.confidence === "low";
  const isCountable = classifyPortionType(item) === "countable";
  const count = Number(item?.count);

  let label = baseName;
  if (isCountable && Number.isFinite(count) && count > 1) {
    const roundedCount = Math.round(count);
    label = `${roundedCount} ${baseName.charAt(0).toLowerCase()}${baseName.slice(1)}`;
  }

  if (isUncertain && !label.endsWith("?")) {
    label = `${label}?`;
  }

  return label;
}

export function AnnotatedMealPhoto({ photoUrl, items = [], onSelectItem }) {
  if (!photoUrl) return null;

  const visibleItems = Array.isArray(items)
    ? items.filter((entry) => entry && typeof entry === "object").slice(0, 6)
    : [];

  return (
    <div
      className="pc-annotated-photo"
      style={{
        position: "relative",
        width: "100%",
        height: "clamp(200px, 60vw, 270px)",
        maxHeight: "270px",
        background: "#1A1A1A",
        overflow: "hidden"
      }}
    >
      <img
        src={photoUrl}
        alt="Analyzed meal photo"
        style={{
          width: "100%",
          height: "100%",
          maxHeight: "270px",
          objectFit: "cover",
          display: "block"
        }}
      />

      {visibleItems.map((item, idx) => {
        const anchor = getAnchor(item, idx);
        const isUncertain = item.confidence === "low";
        const label = formatPillLabel(item);
        const key = item.id || `${item.item || "item"}-${idx}`;

        return (
          <button
            key={key}
            type="button"
            className={`pc-photo-pill ${isUncertain ? "pc-photo-pill-uncertain" : "pc-photo-pill-confident"}`}
            onClick={() => onSelectItem?.(item)}
            aria-label={isUncertain ? `Confirm or edit ${label}` : `Edit ${label}`}
            style={{
              position: "absolute",
              left: `${anchor.x}%`,
              top: `${anchor.y}%`,
              transform: "translate(-50%, -50%)",
              background: isUncertain ? "#FFFFFF" : "#F6DC43",
              color: "#1A1A1A",
              fontWeight: 700,
              fontSize: "13px",
              lineHeight: 1.2,
              padding: "5px 12px",
              borderRadius: "999px",
              border: isUncertain ? "1px solid #EBEBEB" : "1px solid rgba(26, 26, 26, 0.08)",
              whiteSpace: "nowrap",
              maxWidth: "160px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              cursor: "pointer",
              touchAction: "manipulation",
              fontFamily: "inherit"
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export default AnnotatedMealPhoto;
