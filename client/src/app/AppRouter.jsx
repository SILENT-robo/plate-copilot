import React, { Suspense } from "react";
import { HomeView } from "../home/HomeView.jsx";
import { lazyWithReload } from "../lib/chunkReload.js";
import { CloseIcon, CommandBar } from "../ui/index.js";

const SecondaryRoutes = lazyWithReload(() =>
  import("./SecondaryRoutes.jsx").then((m) => ({ default: m.SecondaryRoutes }))
);

function RouteLoadingFallback() {
  return <div className="pc-screen" aria-busy="true" />;
}

/**
 * Pure route-switch view for all Round 2 storyboard screens.
 * Non-home routes live in lazy SecondaryRoutes to keep Home first-screen JS lean.
 */
export function AppRouter(props) {
  const {
    currentRoute,
    appState,
    selectedDayKey,
    todayKey,
    tomorrowKey,
    activeMealType,
    targetsResult,
    homeTargets,
    safePreferences,
    activeDayMeals,
    activeDayTotals,
    activePlatePlan,
    activePlateMenuDay,
    menuPlanNeedsRefresh,
    canteenExtras,
    onAddCanteenExtra,
    skippedMealsForSelectedDay,
    onSkipMeal,
    onUndoSkipMeal,
    sameAsLastCandidate,
    onRepeatLastMeal,
    onBackToToday,
    onChangeTomorrowPlan,
    isOffline,
    isGeneratingToday,
    isGeneratingTomorrow,
    todayPlanError,
    tomorrowError,
    isCommandBusy,
    isAnalyzing,
    stageMessage,
    commandBusyLabel,
    commandError,
    analyzeError,
    activeAddBite,
    activeAdjust,
    waterToast,
    activeMealDraft,
    mealLoggedToast,
    todayWaterMl,
    todayWaterGoalMl,
    pushPage,
    resetToHome,
    setActiveMealType,
    setSelectedDayKey,
    setActiveAddBite,
    setWaterToast,
    setMealLoggedToast,
    setCommandError,
    setAnalyzeError,
    handleOpenAsk,
    handleStartListening,
    handleOpenCameraFlow,
    handleOpenFixDish,
    handleEditLoggedMeal,
    handleFinishMealDraft,
    handleDiscardMealDraft,
    handleUndoMealLoggedToast,
    handleAtePlannedHome,
    handleDeleteMeal,
    handleAcceptHomeNextBite,
    handleDismissHomeNextBite,
    handleAcceptHomeAdjust,
    handleUndoHomeAdjust,
    handleUpdatePlanMealItems,
    handleGenerateTodayPlan,
    handleGenerateTomorrowPlan,
    handleGeneratePlanForDate,
    handleAddWaterGlass,
    handleRemoveWaterGlass,
    handleUndoWater,
    photoNameCorrection = null,
    onAcceptPhotoNameCorrection,
    onDismissPhotoNameCorrection,
    recentOutsideFoods = [],
    onStartOutsideLog,
    autoPlannedDaysRef,
    onOpenFoodSearch
  } = props;

  const currentPage = currentRoute?.page || "home";
  if (currentPage !== "home") {
    const globalCommandBar = (
      <CommandBar
        onOpenAsk={() => handleOpenAsk("")}
        onMic={handleStartListening}
        onCamera={() => handleOpenCameraFlow(activeMealType)}
        busy={isCommandBusy || isAnalyzing}
        busyLabel={isAnalyzing ? stageMessage || "Analyzing photo..." : commandBusyLabel}
      />
    );
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <SecondaryRoutes {...props} globalCommandBar={globalCommandBar} />
      </Suspense>
    );
  }

  return (
    <HomeView
          selectedDayKey={selectedDayKey}
          todayKey={todayKey}
          tomorrowKey={tomorrowKey}
          activeMealType={activeMealType}
          onChangeMealType={(slot) => {
            setActiveMealType(slot);
            props.setMealPickedByUser?.(true);
            setActiveAddBite(null);
          }}
          onSelectDayKey={(key) => {
            setSelectedDayKey(key);
            setActiveAddBite(null);
          }}
          onOpenWeek={() => pushPage("week", { section: "week" })}
          onOpenProgress={() => pushPage("week", { section: "today" })}
          onOpenYou={() => pushPage("you")}
          onOpenMore={() => pushPage("more")}
          onOpenTray={() => pushPage("tray")}
          onOpenAsk={() => handleOpenAsk("")}
          onStartListening={handleStartListening}
          onOpenCamera={(slot) => handleOpenCameraFlow(slot || activeMealType)}
          onOpenFixDish={handleOpenFixDish}
          onEditLoggedMeal={handleEditLoggedMeal}
          onAtePlannedMeal={handleAtePlannedHome}
          onChangeTomorrowPlan={onChangeTomorrowPlan}
          onBackToToday={onBackToToday}
          menuPlanNeedsRefresh={menuPlanNeedsRefresh}
          canteenExtras={canteenExtras}
          onAddCanteenExtra={onAddCanteenExtra}
          skippedMeals={skippedMealsForSelectedDay}
          onSkipMeal={(mealType) => onSkipMeal?.(mealType, selectedDayKey, "skipped")}
          onUndoSkipMeal={(mealType) => onUndoSkipMeal?.(mealType, selectedDayKey)}
          sameAsLastCandidate={sameAsLastCandidate}
          onRepeatLastMeal={(mealType, sourceMeal) => onRepeatLastMeal?.(mealType, sourceMeal)}
          mealDraft={activeMealDraft}
          onFinishDraft={handleFinishMealDraft}
          onDiscardDraft={handleDiscardMealDraft}
          mealLoggedToast={mealLoggedToast}
          onUndoMealLoggedToast={handleUndoMealLoggedToast}
          onDismissMealLoggedToast={() => setMealLoggedToast?.(null)}
          waterMl={todayWaterMl}
          waterGoalMl={todayWaterGoalMl}
          onAddWaterGlass={handleAddWaterGlass}
          onRemoveWaterGlass={handleRemoveWaterGlass}
          onUndoMeal={(mealId) => {
            if (mealId) handleDeleteMeal(mealId);
            setActiveAddBite(null);
          }}
          onAcceptNextBite={handleAcceptHomeNextBite}
          onDismissNextBite={handleDismissHomeNextBite}
          onAcceptAdjust={handleAcceptHomeAdjust}
          onUndoAdjust={handleUndoHomeAdjust}
          onUpdatePlanMeal={handleUpdatePlanMealItems}
          onOpenMenuUpload={() => pushPage("menu-upload")}
          onGeneratePlan={() =>
            selectedDayKey === tomorrowKey
              ? handleGenerateTomorrowPlan()
              : selectedDayKey === todayKey
                ? handleGenerateTodayPlan()
                : handleGeneratePlanForDate?.(selectedDayKey)
          }
          dayMeals={activeDayMeals}
          activePlan={activePlatePlan}
          menuDay={activePlateMenuDay}
          menuUploadedAt={appState.menu?.uploadedAt || null}
          hasMenu={Boolean(appState.menu)}
          hasTargets={Boolean(targetsResult?.valid)}
          targets={homeTargets}
          dayTotals={activeDayTotals}
          allergies={safePreferences.allergies}
          dislikes={safePreferences.dislikes}
          diet={appState.profile?.diet || "nonveg"}
          isOffline={isOffline}
          isGeneratingPlan={isGeneratingToday || isGeneratingTomorrow}
          planError={todayPlanError || tomorrowError}
          activeAddBite={activeAddBite}
          activeAdjust={activeAdjust}
          waterToast={waterToast}
          onUndoWater={() => {
            handleUndoWater(todayKey);
            setWaterToast(null);
          }}
          onDismissWaterToast={() => setWaterToast(null)}
          isCommandBusy={isCommandBusy || isAnalyzing}
          commandBusyLabel={
            isAnalyzing ? stageMessage || "Analyzing photo..." : commandBusyLabel
          }
          commandError={commandError || analyzeError}
          onDismissCommandError={() => {
            setCommandError("");
            setAnalyzeError("");
          }}
          photoNameCorrection={photoNameCorrection}
          onAcceptPhotoNameCorrection={onAcceptPhotoNameCorrection}
          onDismissPhotoNameCorrection={onDismissPhotoNameCorrection}
          recentOutsideFoods={recentOutsideFoods}
          onStartOutsideLog={onStartOutsideLog}
          autoPlannedDaysRef={autoPlannedDaysRef}
          onOpenFoodSearch={onOpenFoodSearch}
        />
  );
}

export function StorageNoticeBar({ message, onDismiss }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      style={{
        position: "fixed",
        top: 8,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 90,
        width: "calc(100% - 32px)",
        maxWidth: 400,
        background: "var(--soft)",
        color: "var(--ink)",
        border: "1px solid var(--line)",
        borderRadius: 12,
        padding: "8px 8px 8px 14px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        fontSize: 13,
        fontWeight: 600
      }}
    >
      <span>{message}</span>
      <button
        type="button"
        aria-label="Dismiss storage notice"
        onClick={onDismiss}
        style={{
          width: 44,
          height: 44,
          flex: "none",
          border: 0,
          background: "transparent",
          color: "var(--ink)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer"
        }}
      >
        <CloseIcon size={16} />
      </button>
    </div>
  );
}

export function UndoToastBar({ undoEntry, onUndo, onDismiss }) {
  if (!undoEntry) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        bottom: 18,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 100,
        width: "calc(100% - 32px)",
        maxWidth: 398,
        background: "var(--ink)",
        color: "#FFFFFF",
        borderRadius: 14,
        padding: "6px 6px 6px 16px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        fontSize: 15,
        fontWeight: 600
      }}
    >
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {undoEntry.message || "Done"}
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 4, flex: "none" }}>
        <button
          type="button"
          onClick={onUndo}
          style={{
            minHeight: 44,
            padding: "0 12px",
            border: 0,
            borderRadius: 10,
            background: "transparent",
            color: "#FFFFFF",
            textDecoration: "underline",
            textUnderlineOffset: "4px",
            fontFamily: "var(--font-sans)",
            fontSize: 15,
            fontWeight: 700,
            cursor: "pointer"
          }}
        >
          Undo
        </button>
        <button
          type="button"
          aria-label="Dismiss notice"
          onClick={onDismiss}
          style={{
            width: 44,
            height: 44,
            border: 0,
            background: "transparent",
            color: "#FFFFFF",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer"
          }}
        >
          <CloseIcon size={18} />
        </button>
      </div>
    </div>
  );
}
