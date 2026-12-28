import React from "react";
import { formatWaterTotal, WATER_BOTTLE_ML, WATER_GLASS_ML } from "../lib/water.js";
import { WaterDropIcon } from "./Icons.jsx";

export function WaterRow({
  waterMl = 0,
  canUndo,
  onAddWater,
  onUndoWater
}) {
  const showUndo = typeof canUndo === "boolean" ? canUndo : waterMl > 0;

  return (
    <section
      className="habit-card"
      style={{ padding: "8px 12px", marginBottom: "8px" }}
      aria-label="Water intake"
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          flexWrap: "wrap"
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <span
            className="habit-icon"
            style={{ width: "28px", height: "28px", borderRadius: "8px" }}
            aria-hidden="true"
          >
            <WaterDropIcon size={16} />
          </span>
          <span style={{ fontWeight: 700, fontSize: "0.875rem" }}>Water</span>
          <span className="num" style={{ fontWeight: 800, fontSize: "0.9375rem" }}>
            {formatWaterTotal(waterMl)}
          </span>
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="water-chip"
            style={{ minHeight: "36px", padding: "4px 10px" }}
            onClick={() => onAddWater?.(WATER_GLASS_ML)}
          >
            + glass (250 ml)
          </button>
          <button
            type="button"
            className="water-chip"
            style={{ minHeight: "36px", padding: "4px 10px" }}
            onClick={() => onAddWater?.(WATER_BOTTLE_ML)}
          >
            + bottle (1 litre)
          </button>
          {showUndo && (
            <button
              type="button"
              className="mfp-chip-btn"
              style={{ minHeight: "36px", padding: "4px 10px" }}
              onClick={() => onUndoWater?.()}
            >
              Undo
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
