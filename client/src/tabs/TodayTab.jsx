import React, { useEffect, useRef, useState } from "react";
import { AnalyzeCard } from "../components/AnalyzeCard.jsx";
import { ThaliIcon } from "../components/Icons.jsx";
import { MealEditorView } from "../components/MealEditorView.jsx";
import { TodayMealList } from "../components/TodayMealList.jsx";
import { analyzePlatePhoto } from "../lib/analyzeClient.js";
import { getDefaultMealType, getLogicalDayKey } from "../lib/dayBoundary.js";
import { preparePhotoForUpload } from "../lib/imageResize.js";
import { normalizeAnalyzedItem } from "../lib/nutrition.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { generateUuidV4 } from "../lib/uuid.js";

export function TodayTab({
  deviceId,
  meals,
  onSaveNewMeal,
  onUpdateMeal,
  onDeleteMeal
}) {
  const [activeMealId, setActiveMealId] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [stageMessage, setStageMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [lastPhotoFile, setLastPhotoFile] = useState(null);
  const [, setClockTick] = useState(0);

  const abortRef = useRef(null);

  // Re-evaluate logical day dynamically on focus, visibility change, or minute tick
  // so 5 AM boundary transitions never depend on a value cached at page load.
  useEffect(() => {
    const refresh = () => setClockTick((n) => n + 1);
    const intervalId = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const currentDayKey = getLogicalDayKey(new Date());
  const todayMeals = getMealsForLogicalDay(meals, currentDayKey);
  const activeMeal = activeMealId ? meals.find((m) => m.id === activeMealId) || null : null;

  const runAnalysis = async (file) => {
    if (!file) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLastPhotoFile(file);
    setErrorMessage("");
    setStageMessage("Preparing photo...");
    setIsAnalyzing(true);

    try {
      const prepared = await preparePhotoForUpload(file);
      if (controller.signal.aborted) return;

      setStageMessage("Finding the food");
      const result = await analyzePlatePhoto({
        blob: prepared.blob,
        filename: prepared.filename,
        deviceId,
        signal: controller.signal,
        onStage: (evt) => {
          if (evt?.message) setStageMessage(evt.message);
        }
      });

      if (controller.signal.aborted) return;

      const now = new Date();
      const newMeal = {
        id: generateUuidV4(),
        mealType: getDefaultMealType(now),
        timestamp: now.getTime(),
        dayKey: getLogicalDayKey(now),
        items: (result.items || []).map((item) =>
          normalizeAnalyzedItem(item, generateUuidV4())
        )
      };

      onSaveNewMeal(newMeal);
      setLastPhotoFile(null);
      setActiveMealId(newMeal.id);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        return;
      }
      setErrorMessage(err?.message || "Could not analyze this photo. Please try again.");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsAnalyzing(false);
        setStageMessage("");
      }
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsAnalyzing(false);
    setStageMessage("");
  };

  if (activeMeal) {
    return (
      <MealEditorView
        meal={activeMeal}
        onBack={() => setActiveMealId(null)}
        onUpdateMeal={onUpdateMeal}
      />
    );
  }

  return (
    <>
      <header className="app-header">
        <div className="brand">
          <ThaliIcon size={28} />
          <div>
            <h1 className="brand-title">Plate Copilot</h1>
            <p className="brand-subtitle">Hostel mess meal logger</p>
          </div>
        </div>
      </header>

      <AnalyzeCard
        isAnalyzing={isAnalyzing}
        stageMessage={stageMessage}
        errorMessage={errorMessage}
        canRetry={Boolean(lastPhotoFile)}
        onSelectPhoto={runAnalysis}
        onCancel={handleCancel}
        onRetry={() => lastPhotoFile && runAnalysis(lastPhotoFile)}
        onDismissError={() => setErrorMessage("")}
      />

      <TodayMealList
        meals={todayMeals}
        dayKey={currentDayKey}
        onOpenMeal={(mealId) => setActiveMealId(mealId)}
        onDeleteMeal={onDeleteMeal}
      />
    </>
  );
}
