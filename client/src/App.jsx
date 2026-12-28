import React, { useEffect, useMemo, useRef, useState } from "react";
import { AgeGate } from "./components/AgeGate.jsx";
import { BottomNav } from "./components/BottomNav.jsx";
import { DisclaimerBanner } from "./components/DisclaimerBanner.jsx";
import { AlertIcon, CloseIcon } from "./components/Icons.jsx";
import { SetupScreen } from "./components/SetupScreen.jsx";
import { UndoBanner } from "./components/UndoBanner.jsx";
import { analyzePlatePhoto } from "./lib/analyzeClient.js";
import { getDefaultMealType, getLogicalDayKey } from "./lib/dayBoundary.js";
import { preparePhotoForUpload } from "./lib/imageResize.js";
import { normalizeAnalyzedItem } from "./lib/nutrition.js";
import { getMenuDishNames } from "./lib/planClient.js";
import { createStorage } from "./lib/storage.js";
import { computeTargets } from "./lib/targets.js";
import { deleteMealWithUndo, restoreMealFromUndo, UNDO_WINDOW_MS } from "./lib/undo.js";
import { generateUuidV4 } from "./lib/uuid.js";
import { MenuTab } from "./tabs/MenuTab.jsx";
import { PhotoTab } from "./tabs/PhotoTab.jsx";
import { TodayTab } from "./tabs/TodayTab.jsx";
import { YouTab } from "./tabs/YouTab.jsx";

export function App() {
  const storage = useMemo(() => createStorage(), []);
  const initialLoad = useMemo(() => storage.loadState(), [storage]);

  const [appState, setAppState] = useState(initialLoad.state);
  const stateRef = useRef(initialLoad.state);
  const [storageNotice, setStorageNotice] = useState(initialLoad.error?.message || "");
  const [activeTab, setActiveTab] = useState("today");
  const [selectedDayKey, setSelectedDayKey] = useState(() => getLogicalDayKey(new Date()));
  const [editingMealId, setEditingMealId] = useState(null);

  // Delete meal undo toast
  const [undoEntry, setUndoEntry] = useState(null);
  const undoTimerRef = useRef(null);

  // Photo capture & analysis state (kept in memory only; never saved to storage)
  const globalPhotoInputRef = useRef(null);
  const analyzeAbortRef = useRef(null);
  const [photoMealType, setPhotoMealType] = useState(() => getDefaultMealType(new Date()));
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [stageMessage, setStageMessage] = useState("");
  const [analyzeError, setAnalyzeError] = useState("");
  const [lastPhotoFile, setLastPhotoFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) {
        window.clearTimeout(undoTimerRef.current);
      }
      analyzeAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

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

  const targetsResult = useMemo(
    () => (appState.profile ? computeTargets(appState.profile) : null),
    [appState.profile]
  );

  const handleConfirmAge = () => {
    persistState((prev) => ({ ...prev, ageConfirmed: true }));
  };

  const handleSaveOnboardingSetup = (profile) => {
    persistState((prev) => ({
      ...prev,
      profile,
      setupDismissed: true
    }));
  };

  const handleSkipOnboardingSetup = () => {
    persistState((prev) => ({
      ...prev,
      setupDismissed: true
    }));
  };

  const handleSaveProfileFromYou = (profile) => {
    persistState((prev) => ({
      ...prev,
      profile,
      setupDismissed: true
    }));
  };

  const handleUpdateMenu = (menu) => {
    persistState((prev) => ({ ...prev, menu }));
  };

  const handleUpdateCanteen = (canteen) => {
    persistState((prev) => ({ ...prev, canteen }));
  };

  const handleSavePlanForDate = (dateKey, plan) => {
    persistState((prev) => ({
      ...prev,
      plansByDate: {
        ...(prev.plansByDate || {}),
        [dateKey]: plan
      }
    }));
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

  const handleDeleteAllData = () => {
    analyzeAbortRef.current?.abort();
    setPreviewUrl("");
    setLastPhotoFile(null);
    setAnalyzeError("");
    setIsAnalyzing(false);
    setEditingMealId(null);
    setUndoEntry(null);
    const fresh = storage.clearState();
    stateRef.current = fresh;
    setAppState(fresh);
    setActiveTab("today");
  };

  const runPhotoAnalysis = async (file, mealTypeOverride) => {
    if (!file) return;
    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    const chosenMealType = mealTypeOverride || photoMealType || getDefaultMealType(new Date());
    const todayKey = getLogicalDayKey(new Date());
    const hints = getMenuDishNames(stateRef.current.menu, todayKey, chosenMealType);

    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    setLastPhotoFile(file);
    setAnalyzeError("");
    setStageMessage("Preparing photo...");
    setIsAnalyzing(true);

    try {
      const prepared = await preparePhotoForUpload(file);
      if (controller.signal.aborted) return;

      setStageMessage("Finding the food");
      const result = await analyzePlatePhoto({
        blob: prepared.blob,
        filename: prepared.filename,
        deviceId: stateRef.current.deviceId,
        hints,
        signal: controller.signal,
        onStage: (evt) => {
          if (evt?.message) setStageMessage(evt.message);
        }
      });

      if (controller.signal.aborted) return;

      const now = new Date();
      const logDayKey = getLogicalDayKey(now);
      const newMeal = {
        id: generateUuidV4(),
        mealType: chosenMealType,
        timestamp: now.getTime(),
        dayKey: logDayKey,
        items: (result.items || []).map((item) =>
          normalizeAnalyzedItem(item, generateUuidV4())
        )
      };

      handleSaveNewMeal(newMeal);
      setLastPhotoFile(null);
      setPreviewUrl("");
      setSelectedDayKey(logDayKey);
      setEditingMealId(newMeal.id);
      setActiveTab("today");
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        return;
      }
      setPreviewUrl("");
      setAnalyzeError(err?.message || "Could not analyze this photo. Please try again.");
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
        setIsAnalyzing(false);
        setStageMessage("");
      }
    }
  };

  const handleCancelPhoto = () => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    setIsAnalyzing(false);
    setStageMessage("");
    setPreviewUrl("");
  };

  const handleTapPhotoNav = () => {
    if (isAnalyzing) {
      setActiveTab("photo");
      return;
    }
    const defaultType = getDefaultMealType(new Date());
    setPhotoMealType(defaultType);
    setActiveTab("photo");
    globalPhotoInputRef.current?.click();
  };

  const handleGlobalFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    runPhotoAnalysis(file, photoMealType);
  };

  const handleSelectTab = (tab) => {
    setActiveTab(tab);
    if (tab !== "today") {
      setEditingMealId(null);
    }
  };

  const showOnboarding = appState.ageConfirmed && !appState.setupDismissed && !appState.profile;
  const todayKey = getLogicalDayKey(new Date());
  const activeMenuHints = getMenuDishNames(appState.menu, todayKey, photoMealType);

  return (
    <div className="app-shell">
      <DisclaimerBanner />

      <input
        ref={globalPhotoInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label="Choose or take a meal photo"
        onChange={handleGlobalFileChange}
      />

      {!appState.ageConfirmed ? (
        <AgeGate onConfirm={handleConfirmAge} />
      ) : showOnboarding ? (
        <main className="app-main">
          <SetupScreen
            initialProfile={null}
            mode="onboarding"
            onSave={handleSaveOnboardingSetup}
            onSkip={handleSkipOnboardingSetup}
          />
        </main>
      ) : (
        <>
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

            {activeTab === "today" && (
              <TodayTab
                deviceId={appState.deviceId}
                meals={appState.meals}
                menu={appState.menu}
                canteen={appState.canteen}
                profile={appState.profile}
                targetsResult={targetsResult}
                plansByDate={appState.plansByDate}
                selectedDayKey={selectedDayKey}
                onSelectDayKey={setSelectedDayKey}
                editingMealId={editingMealId}
                onOpenMeal={(mealId) => setEditingMealId(mealId)}
                onCloseMeal={() => setEditingMealId(null)}
                onUpdateMeal={handleUpdateMeal}
                onDeleteMeal={handleDeleteMeal}
                onSavePlanForDate={handleSavePlanForDate}
                onOpenSetup={() => setActiveTab("you")}
                onOpenMenu={() => setActiveTab("menu")}
              />
            )}

            {activeTab === "photo" && (
              <PhotoTab
                mealType={photoMealType}
                onChangeMealType={setPhotoMealType}
                menuHintsCount={activeMenuHints.length}
                isAnalyzing={isAnalyzing}
                stageMessage={stageMessage}
                previewUrl={previewUrl}
                errorMessage={analyzeError}
                canRetry={Boolean(lastPhotoFile)}
                onSelectPhoto={(file) => runPhotoAnalysis(file, photoMealType)}
                onCancel={handleCancelPhoto}
                onRetry={() => lastPhotoFile && runPhotoAnalysis(lastPhotoFile, photoMealType)}
                onDismissError={() => setAnalyzeError("")}
                onBackToToday={() => setActiveTab("today")}
              />
            )}

            {activeTab === "menu" && (
              <MenuTab
                deviceId={appState.deviceId}
                menu={appState.menu}
                canteen={appState.canteen}
                onUpdateMenu={handleUpdateMenu}
                onUpdateCanteen={handleUpdateCanteen}
              />
            )}

            {activeTab === "you" && (
              <YouTab
                profile={appState.profile}
                targetsResult={targetsResult}
                onSaveProfile={handleSaveProfileFromYou}
                onDeleteAllData={handleDeleteAllData}
              />
            )}
          </main>

          <BottomNav
            activeTab={activeTab}
            isAnalyzing={isAnalyzing}
            onSelectTab={handleSelectTab}
            onTapPhoto={handleTapPhotoNav}
          />
        </>
      )}

      <UndoBanner
        undoEntry={undoEntry}
        onUndo={handleUndoDelete}
        onDismiss={handleDismissUndo}
      />
    </div>
  );
}
