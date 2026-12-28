import React from "react";
import { Button, ButtonRow, ScreenFrame } from "../ui/index.js";
import "./onboarding.css";

export function Under18Screen({
  onBack,
  screenKey = "under18"
}) {
  return (
    <ScreenFrame screenKey={screenKey}>
      <div className="pc-onb-body">
        <div className="pc-spacer" />
        <h1 className="pc-onb-h1-under18">Come back when you’re 18.</h1>
        <p className="pc-sentence pc-sentence--lg">
          Plate Copilot is only for adults. Nothing was saved.
        </p>
        <div className="pc-spacer" />
      </div>
      <ButtonRow>
        <Button variant="secondary" onClick={onBack}>
          Go back
        </Button>
      </ButtonRow>
    </ScreenFrame>
  );
}
