import React, { useEffect, useMemo, useRef, useState } from "react";
import { AgeGate } from "./components/AgeGate.jsx";
import { DisclaimerBanner } from "./components/DisclaimerBanner.jsx";
import { AlertIcon, CloseIcon } from "./components/Icons.jsx";
import { UndoBanner } from "./components/UndoBanner.jsx";
import { createStorage } from "./lib/storage.js";
import { deleteMealWithUndo, restoreMealFromUndo, UNDO_WINDOW_MS } from "./lib/undo.js";
import { TodayTab } from "./tabs/TodayTab.jsx";

export function App() {
  const storage = useMemo(() => createStorage(), []);
  const initialLoad = useMemo(() => storage.loadState(), [storage]);

  const [appState, setAppState] = useState(initialLoad.state);
  const stateRef = useRef(initialLoad.state);
  const [storageNotice, setStorageNotice] = useState(initialLoad.error?.message || "");
  const [undoEntry, setUndoEntry] = useState(null);
  const undoTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const persistState = (updater) => {
    const prev = stateRef.current;
    const next = typeof updater === "function" ? updater(prev) : updater;
    stateRef.current = next;
    setAppState(next);
    const result = storage.saveState(next);
    if (!result.ok && result.error?.message) {
      setStorageNotice(result.error.message);
    }
  };

  const handleConfirmAge = () => {
    persistState((prev) => ({ ...prev, ageConfirmed: true }));
  };

  const handleSaveNewMeal = (newMeal) => {
    persistState((prev) => ({
      ...prev,
      meals: [newMeal, ...prev.meals]
    }));
  };

  const handleUpdateMeal = (updatedMeal) => {
    persistState((prev) => ({
      ...prev,
      meals: prev.meals.map((meal) => (meal.id === updatedMeal.id ? updatedMeal : meal))
    }));
  };

  const handleDeleteMeal = (mealId) => {
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }

    const { nextMeals, undoEntry: createdUndo } = deleteMealWithUndo(
      stateRef.current.meals,
      mealId,
      Date.now(),
      UNDO_WINDOW_MS
    );
    if (!createdUndo) return;

    persistState((prev) => ({ ...prev, meals: nextMeals }));
    setUndoEntry(createdUndo);
    undoTimerRef.current = window.setTimeout(() => {
      setUndoEntry(null);
      undoTimerRef.current = null;
    }, UNDO_WINDOW_MS);
  };

  const handleUndoDelete = () => {
    if (!undoEntry) return;
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }

    const entryToRestore = undoEntry;
    setUndoEntry(null);

    persistState((prev) => {
      const { nextMeals } = restoreMealFromUndo(prev.meals, entryToRestore, Date.now());
      return { ...prev, meals: nextMeals };
    });
  };

  const handleDismissUndo = () => {
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoEntry(null);
  };

  return (
    <div className="app-shell">
      <DisclaimerBanner />

      {!appState.ageConfirmed ? (
        <AgeGate onConfirm={handleConfirmAge} />
      ) : (
        <main className="app-main">
          {storageNotice && (
            <div className="notice notice-warning" role="alert">
              <div className="notice-body">
                <AlertIcon size={18} />
                <span>{storageNotice}</span>
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{
                  minHeight: "44px",
                  minWidth: "44px",
                  borderRadius: "8px",
                  border: "1px solid var(--color-border-steel)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center"
                }}
                aria-label="Dismiss storage notice"
                onClick={() => setStorageNotice("")}
              >
                <CloseIcon size={16} />
              </button>
            </div>
          )}

          <TodayTab
            deviceId={appState.deviceId}
            meals={appState.meals}
            onSaveNewMeal={handleSaveNewMeal}
            onUpdateMeal={handleUpdateMeal}
            onDeleteMeal={handleDeleteMeal}
          />
        </main>
      )}

      <UndoBanner
        undoEntry={undoEntry}
        onUndo={handleUndoDelete}
        onDismiss={handleDismissUndo}
      />
    </div>
  );
}
