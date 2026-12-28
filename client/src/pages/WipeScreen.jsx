import React, { useId, useState } from "react";
import { Button, ButtonRow, Disclaimer, ScreenFrame, Sentence, TopBar } from "../ui/index.js";
import { computeWipeSummary } from "./pagesHelpers.js";
import "./pages.css";

/**
 * WipeScreen — matches docs/storyboard/html/Wipe.html & Wipe.png.
 * Shows real local data counts before wiping everything on this phone.
 * When signed in, asks separately whether to also delete the cloud backup (unchecked by default).
 */
export function WipeScreen({
  onBack,
  onKeepData,
  onDeleteAllData,
  isSignedIn = false,
  deleteBackupPending = false,
  meals = [],
  menu = null,
  plansByDate = null,
  plans = null,
  favourites = [],
  canteen = null
}) {
  const [deleteBackup, setDeleteBackup] = useState(false);
  const checkboxId = useId();

  const summary = computeWipeSummary({
    meals,
    menu,
    plansByDate,
    plans,
    favourites,
    canteen
  });

  const handleKeep = () => {
    if (typeof onKeepData === "function") {
      onKeepData();
      return;
    }
    onBack?.();
  };

  const handleDelete = () => {
    onDeleteAllData?.({ deleteBackup: Boolean(isSignedIn && deleteBackup) });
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

        <p className="pc-pages-meta">
          {isSignedIn
            ? "Your private details never go to Gemini. A copy is in your private backup."
            : "Your saved details stay on this phone and never go to Gemini."}
        </p>

        {isSignedIn && (
          <div className="pc-pages-section">
            <label
              htmlFor={checkboxId}
              className="pc-list-row"
              style={{
                borderTop: 0,
                padding: "4px 0",
                minHeight: "54px",
                cursor: "pointer",
                justifyContent: "flex-start",
                gap: "12px"
              }}
            >
              <input
                id={checkboxId}
                type="checkbox"
                checked={deleteBackup}
                disabled={deleteBackupPending}
                onChange={(e) => setDeleteBackup(e.target.checked)}
                style={{
                  width: "22px",
                  height: "22px",
                  flex: "none",
                  accentColor: "var(--danger)",
                  cursor: "pointer"
                }}
              />
              <span className="pc-list-row-title" style={{ fontSize: "17px" }}>
                Also delete my private backup
              </span>
            </label>
            <p className="pc-pages-meta">
              {deleteBackup
                ? "Both this phone and your private backup will be deleted. This cannot be undone."
                : "Your private backup will be kept. You can sign in again to restore it."}
            </p>
          </div>
        )}

        <div className="pc-spacer" />

        <ButtonRow>
          <Button
            variant="danger"
            disabled={deleteBackupPending}
            onClick={handleDelete}
          >
            {deleteBackupPending ? "Deleting…" : "Delete everything"}
          </Button>
          <Button
            variant="secondary"
            disabled={deleteBackupPending}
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
