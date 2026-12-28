import React from "react";
import { Button, ButtonRow, Disclaimer, ScreenFrame, Sentence, TopBar } from "../ui/index.js";
import { computeWipeSummary } from "./pagesHelpers.js";
import "./pages.css";

/**
 * WipeScreen — matches docs/storyboard/html/Wipe.html & Wipe.png exactly.
 * Shows real local data counts before wiping everything on this phone.
 */
export function WipeScreen({
  onBack,
  onKeepData,
  onDeleteAllData,
  meals = [],
  menu = null,
  plansByDate = null,
  plans = null,
  weightLogs = [],
  workouts = [],
  favourites = [],
  canteen = null,
  notes = null
}) {
  const summary = computeWipeSummary({
    meals,
    menu,
    plansByDate,
    plans,
    weightLogs,
    workouts,
    favourites,
    canteen,
    notes
  });

  const handleKeep = () => {
    if (typeof onKeepData === "function") {
      onKeepData();
      return;
    }
    onBack?.();
  };

  return (
    <ScreenFrame screenKey="wipe">
      <TopBar onBack={onBack} backLabel="Back" title="Delete my data" />

      <div className="pc-body" style={{ gap: "20px" }}>
        <h1 className="pc-pages-heading-sm">Delete everything on this phone?</h1>

        <Sentence size="lg">{summary.sentence}</Sentence>

        <p className="pc-pages-meta">
          The bar can’t do this. It only opens this page.
        </p>

        <div className="pc-spacer" />

        <ButtonRow>
          <Button
            variant="danger"
            onClick={() => onDeleteAllData?.()}
          >
            Delete everything
          </Button>
          <Button
            variant="secondary"
            onClick={handleKeep}
          >
            Keep my data
          </Button>
        </ButtonRow>
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
