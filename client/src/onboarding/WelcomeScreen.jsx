import React from "react";
import { TrayView } from "../tray/TrayView.jsx";
import { Button, ButtonRow, Disclaimer, ScreenFrame } from "../ui/index.js";
import { WELCOME_TRAY_ITEMS } from "./onboardingHelpers.js";
import "./onboarding.css";

export function WelcomeScreen({
  onConfirmAdult,
  onDeclineAdult,
  screenKey = "welcome"
}) {
  return (
    <ScreenFrame screenKey={screenKey}>
      <div className="pc-onb-body">
        <div className="pc-spacer" />
        <TrayView
          items={WELCOME_TRAY_ITEMS}
          width="var(--pc-onb-welcome-w, 342px)"
          height="var(--pc-onb-welcome-h, 256px)"
          animationTrigger="load"
        />
        <h1 className="pc-onb-h1-welcome">
          Know what to take before you reach the counter.
        </h1>
        <div className="pc-spacer" />
        <h2 className="pc-onb-h2">Are you 18 or older?</h2>
        <ButtonRow>
          <Button variant="primary" onClick={onConfirmAdult}>
            Yes, I am
          </Button>
          <Button variant="secondary" onClick={onDeclineAdult}>
            No
          </Button>
        </ButtonRow>
      </div>
      <Disclaimer />
    </ScreenFrame>
  );
}
