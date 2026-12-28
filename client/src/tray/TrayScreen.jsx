import React from "react";
import { BackIcon, Disclaimer, ScreenFrame, Sentence, TopBar } from "../ui/index.js";
import { TrayView } from "./TrayView.jsx";
import "./tray.css";

/**
 * Full-screen interactive tray viewer matching docs/storyboard/screens/Tray.png & Tray.html.
 * Supports full 2D drag rotation (touch-action: none) with spring-back.
 */
export function TrayScreen({
  mealLabel = "Dinner",
  items = [],
  suggestedDish = "",
  onBack,
  onSelectSet
}) {
  return (
    <ScreenFrame screenKey="tray" gap="18px">
      <TopBar
        left={
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="pc-topbar-back"
            >
              <BackIcon />
            </button>
            <span className="pc-topbar-title">{mealLabel}</span>
          </div>
        }
      />

      <div className="pc-tray-screen-stage">
        <TrayView
          items={items}
          suggestedDish={suggestedDish}
          animationTrigger="load"
          width="100%"
          height="100%"
          interactive
          allowVerticalDrag
        />
      </div>

      <h1 className="pc-tray-screen-heading">Drag it. Swap the food.</h1>
      <Sentence size="lg">
        It springs back when you let go. Food drops in when you log or change a meal.
      </Sentence>

      <div className="pc-spacer" />

      {typeof onSelectSet === "function" ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: "10px"
          }}
        />
      ) : null}

      <Disclaimer />
    </ScreenFrame>
  );
}
