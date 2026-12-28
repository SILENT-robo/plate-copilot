import React from "react";
import { CommandBar, ScreenFrame, TopBar } from "../ui/index.js";
import {
  formatAccountRowValue,
  formatAllergiesRowValue,
  formatCanteenRowValue,
  formatFavouritesRowValue,
  formatMenuRowValue,
  formatTargetsRowValue
} from "./pagesHelpers.js";
import "./pages.css";

/**
 * MoreScreen — lists all 7 secondary destinations with real right-side values + idle CommandBar.
 */
export function MoreScreen({
  onBack,
  onNavigate,
  onOpenMenu,
  onOpenCanteen,
  onOpenYou,
  onOpenAllergies,
  onOpenFavourites,
  onOpenAccount,
  onOpenSources,
  onOpenWipe,
  onOpenAsk,
  onMic,
  onCamera,
  isCommandBusy = false,
  commandBusyLabel,
  menu = null,
  canteen = null,
  targetsResult = null,
  targets = null,
  allergies = [],
  dislikes = [],
  favourites = [],
  user = null,
  syncStatus = "idle"
}) {
  const go = (pageId, directFn) => {
    if (typeof directFn === "function") {
      directFn();
      return;
    }
    onNavigate?.(pageId);
  };

  const rows = [
    {
      id: "menu",
      label: "Mess menu",
      value: formatMenuRowValue(menu),
      onClick: () => go("menu", onOpenMenu)
    },
    {
      id: "canteen",
      label: "Canteen prices",
      value: formatCanteenRowValue(canteen),
      onClick: () => go("canteen", onOpenCanteen)
    },
    {
      id: "you",
      label: "You and your targets",
      value: formatTargetsRowValue(targetsResult || targets),
      onClick: () => go("you", onOpenYou)
    },
    {
      id: "allergies",
      label: "Allergies and dislikes",
      value: formatAllergiesRowValue(allergies, dislikes),
      onClick: () => go("allergies", onOpenAllergies)
    },
    {
      id: "favourites",
      label: "Favourites",
      value: formatFavouritesRowValue(favourites),
      onClick: () => go("favourites", onOpenFavourites)
    },
    {
      id: "account",
      label: "Account and backup",
      value: formatAccountRowValue(user, syncStatus),
      onClick: () => go("account", onOpenAccount)
    },
    {
      id: "sources",
      label: "Where the numbers come from",
      value: "",
      onClick: () => go("sources", onOpenSources)
    },
    {
      id: "wipe",
      label: "Delete my data",
      value: "",
      onClick: () => go("wipe", onOpenWipe)
    }
  ];

  return (
    <ScreenFrame screenKey="more">
      <TopBar onBack={onBack} backLabel="Back" title="Everything else" />

      <div className="pc-body" style={{ gap: "20px" }}>
        <h1 className="sr-only" data-screen-heading>Everything else</h1>
        <nav className="pc-list" aria-label="Everything else">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              className="pc-list-row"
              onClick={row.onClick}
            >
              <span className="pc-list-row-title">{row.label}</span>
              <span className="pc-list-row-value">{row.value}</span>
            </button>
          ))}
        </nav>
        <div className="pc-spacer" />
      </div>

      <CommandBar
        mode="idle"
        busy={isCommandBusy}
        busyLabel={commandBusyLabel}
        onOpenAsk={onOpenAsk}
        onMic={onMic}
        onCamera={onCamera}
      />
    </ScreenFrame>
  );
}
