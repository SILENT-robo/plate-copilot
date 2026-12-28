import React from "react";
import {
  GymScreen,
  HevyImportScreen,
  MachineScreen,
  PastWorkoutsScreen
} from "../gym/index.js";
import { HomeView } from "../home/index.js";
import { MenuUploadFlow } from "../onboarding/index.js";
import {
  AccountScreen,
  AllergiesDislikesScreen,
  CanteenScreen,
  FavouritesScreen,
  MessMenuScreen,
  MoreScreen,
  SourcesScreen,
  WipeScreen,
  YouTargetsScreen
} from "../pages/index.js";
import { TrayScreen } from "../tray/index.js";
import { CloseIcon } from "../ui/index.js";
import { DayScreen, NumbersScreen, ReportScreen, WeekScreen } from "../week/index.js";

/**
 * Pure route-switch view for all Round 2 storyboard screens.
 */
export function AppRouter({
  currentRoute,
  appState,
  selectedDayKey,
  todayKey,
  tomorrowKey,
  activeMealType,
  targetsResult,
  homeTargets,
  safePreferences,
  safeFavourites,
  safeWaterByDate,
  safeWeightLog,
  safeNotesByDate,
  safeWorkoutLogs,
  activeDayMeals,
  activeDayTotals,
  activePlatePlan,
  activePlateMenuDay,
  todayMealsForBalance,
  todayCalorieBalance,
  messReportCard,
  currentTrayItems,
  latestWeightKg,
  accountUser,
  syncStatus,
  lastSyncedAt,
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
  popOne,
  resetToHome,
  navigateAgentPage,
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
  handleAddWaterGlass,
  handleRemoveWaterGlass,
  handleSetWaterMl,
  handleUndoWater,
  handleSaveNote,
  handleSaveWeight,
  handleUpdateMenu,
  handleSaveProfileFromYou,
  handleUpdatePreferences,
  handleLogFavourite,
  handleRenameFavourite,
  handleRemoveFavourite,
  handleUpdateCanteen,
  handleAuthSuccess,
  handleSyncNow,
  handleLogout,
  handleDeleteAllData,
  handleSaveWorkoutLog,
  handleDeleteWorkoutLog,
  handleMergeWorkoutLogs
}) {
  const currentPage = currentRoute?.page || "home";

  switch (currentPage) {
    case "tray":
      return (
        <TrayScreen
          mealLabel={
            activeMealType
              ? activeMealType.charAt(0).toUpperCase() + activeMealType.slice(1)
              : "Dinner"
          }
          items={currentTrayItems}
          suggestedDish={activeAddBite?.dish || ""}
          onBack={popOne}
        />
      );

    case "week":
      return (
        <WeekScreen
          reportCard={messReportCard}
          meals={appState.meals}
          menu={appState.menu}
          targets={targetsResult?.valid ? targetsResult : null}
          profile={appState.profile}
          preferences={safePreferences}
          waterByDate={safeWaterByDate}
          workoutLogs={safeWorkoutLogs}
          todayKey={todayKey}
          initialSection={currentRoute.params?.section || "today"}
          onBack={popOne}
          onSelectDay={(dayKey) => pushPage("day", { dayKey })}
          onEditMeal={(meal) => handleEditLoggedMeal?.(meal)}
          onSetWaterMl={(nextMl) => handleSetWaterMl?.(todayKey, nextMl)}
          onLogFirstMeal={() => handleOpenCameraFlow(activeMealType)}
          onOpenReport={() => pushPage("report")}
          onOpenNumbers={() => pushPage("numbers")}
        />
      );

    case "day": {
      const dayKey = currentRoute.params?.dayKey || selectedDayKey || todayKey;
      return (
        <DayScreen
          dayKey={dayKey}
          meals={appState.meals}
          note={safeNotesByDate[dayKey] || ""}
          onBack={popOne}
          onOpenMeal={(meal) => {
            if (!meal) return;
            handleOpenFixDish(meal.items?.[0], meal, 0);
          }}
          onAddMeal={() => {
            setSelectedDayKey(dayKey);
            handleOpenAsk("");
          }}
          onSaveNote={handleSaveNote}
        />
      );
    }

    case "report":
      return (
        <ReportScreen
          reportCard={messReportCard}
          meals={appState.meals}
          menu={appState.menu}
          targets={targetsResult?.valid ? targetsResult : null}
          profile={appState.profile}
          preferences={safePreferences}
          todayKey={todayKey}
          onClose={popOne}
        />
      );

    case "numbers":
      return (
        <NumbersScreen
          meals={appState.meals}
          targets={targetsResult?.valid ? targetsResult : null}
          waterByDate={safeWaterByDate}
          weightLog={safeWeightLog}
          todayKey={todayKey}
          initialFocus={currentRoute.params?.initialFocus}
          onBack={popOne}
          onAddWeight={(weightKg, dayKey) => handleSaveWeight(dayKey || todayKey, weightKg)}
        />
      );

    case "more":
      return (
        <MoreScreen
          onBack={popOne}
          onNavigate={(page) => navigateAgentPage(page)}
          onOpenMenu={() => pushPage("menu")}
          onOpenYou={() => pushPage("you")}
          onOpenAllergies={() => pushPage("allergies")}
          onOpenFavourites={() => pushPage("favourites")}
          onOpenGym={() => pushPage("gym")}
          onOpenWeight={() => pushPage("numbers", { initialFocus: "weight" })}
          onOpenAccount={() => pushPage("account")}
          onOpenSources={() => pushPage("sources")}
          onOpenWipe={() => pushPage("wipe")}
          onOpenAsk={() => handleOpenAsk("")}
          onMic={handleStartListening}
          onCamera={() => handleOpenCameraFlow(activeMealType)}
          isCommandBusy={isCommandBusy}
          commandBusyLabel={commandBusyLabel}
          menu={appState.menu}
          targetsResult={targetsResult?.valid ? targetsResult : null}
          allergies={safePreferences.allergies}
          dislikes={safePreferences.dislikes}
          favourites={safeFavourites}
          workouts={safeWorkoutLogs}
          weightLogs={safeWeightLog}
          profile={appState.profile}
          user={accountUser}
          syncStatus={syncStatus}
        />
      );

    case "menu":
      return (
        <MessMenuScreen
          menu={appState.menu}
          allergies={safePreferences.allergies}
          onBack={popOne}
          onUpdateMenu={handleUpdateMenu}
          onReplaceMenu={() => pushPage("menu-upload")}
          onOpenCanteen={() => pushPage("canteen")}
        />
      );

    case "menu-upload":
      return (
        <MenuUploadFlow
          deviceId={appState.deviceId}
          allowSkip={false}
          onMenuSaved={(menu) => {
            handleUpdateMenu(menu);
            popOne();
          }}
          onCancel={popOne}
        />
      );

    case "you":
      return (
        <YouTargetsScreen
          profile={appState.profile}
          preferences={safePreferences}
          onBack={popOne}
          onSaveProfile={(nextProfile) => {
            handleSaveProfileFromYou(nextProfile);
          }}
          onUpdatePreferences={handleUpdatePreferences}
        />
      );

    case "allergies":
      return (
        <AllergiesDislikesScreen
          allergies={safePreferences.allergies}
          dislikes={safePreferences.dislikes}
          onBack={popOne}
          onChangePreferences={handleUpdatePreferences}
        />
      );

    case "favourites":
      return (
        <FavouritesScreen
          favourites={safeFavourites}
          allergies={safePreferences.allergies}
          onBack={popOne}
          onLogFavourite={(fav) => {
            handleLogFavourite(fav, activeMealType);
            resetToHome();
          }}
          onRenameFavourite={handleRenameFavourite}
          onRemoveFavourite={handleRemoveFavourite}
        />
      );

    case "canteen":
      return (
        <CanteenScreen
          deviceId={appState.deviceId}
          canteen={appState.canteen}
          allergies={safePreferences.allergies}
          onBack={popOne}
          onUpdateCanteen={handleUpdateCanteen}
        />
      );

    case "sources":
      return <SourcesScreen onBack={popOne} />;

    case "account":
      return (
        <AccountScreen
          user={accountUser}
          syncStatus={syncStatus}
          lastSyncedAt={lastSyncedAt}
          onBack={popOne}
          onAuthSuccess={handleAuthSuccess}
          onSyncNow={handleSyncNow}
          onLogout={handleLogout}
        />
      );

    case "wipe":
      return (
        <WipeScreen
          onBack={popOne}
          onKeepData={popOne}
          onDeleteAllData={handleDeleteAllData}
          meals={appState.meals}
          menu={appState.menu}
          plansByDate={appState.plansByDate}
          weightLogs={safeWeightLog}
          workouts={safeWorkoutLogs}
          favourites={safeFavourites}
          canteen={appState.canteen}
          notes={safeNotesByDate}
        />
      );

    case "gym":
      return (
        <GymScreen
          profile={appState.profile}
          targetsResult={targetsResult?.valid ? targetsResult : null}
          dayMeals={todayMealsForBalance}
          dayTotals={activeDayTotals}
          workoutLogs={safeWorkoutLogs}
          todayKey={todayKey}
          balance={todayCalorieBalance}
          onBack={popOne}
          onSaveWorkoutLog={handleSaveWorkoutLog}
          onDeleteWorkoutLog={handleDeleteWorkoutLog}
          onOpenMachine={() => pushPage("machine")}
          onOpenHevy={() => pushPage("hevy")}
          onOpenPastWorkouts={() => pushPage("workouts")}
          onOpenAsk={() => handleOpenAsk("")}
          onStartListening={handleStartListening}
          onOpenCamera={() => handleOpenCameraFlow(activeMealType)}
          isCommandBusy={isCommandBusy}
          commandBusyLabel={commandBusyLabel}
        />
      );

    case "machine":
      return <MachineScreen deviceId={appState.deviceId} onBack={popOne} />;

    case "hevy":
      return (
        <HevyImportScreen
          deviceId={appState.deviceId}
          weightKg={latestWeightKg}
          existingLogs={safeWorkoutLogs}
          onMergeWorkoutLogs={handleMergeWorkoutLogs}
          onBack={popOne}
        />
      );

    case "workouts":
      return (
        <PastWorkoutsScreen
          workoutLogs={safeWorkoutLogs}
          weightKg={latestWeightKg}
          todayKey={todayKey}
          onSaveWorkoutLog={handleSaveWorkoutLog}
          onDeleteWorkoutLog={handleDeleteWorkoutLog}
          onBack={popOne}
        />
      );

    case "home":
    default:
      return (
        <HomeView
          selectedDayKey={selectedDayKey}
          todayKey={todayKey}
          tomorrowKey={tomorrowKey}
          activeMealType={activeMealType}
          onChangeMealType={(slot) => {
            setActiveMealType(slot);
            setActiveAddBite(null);
          }}
          onSelectDayKey={(key) => {
            setSelectedDayKey(key);
            setActiveAddBite(null);
          }}
          onOpenWeek={() => pushPage("week", { section: "week" })}
          onOpenProgress={() => pushPage("week", { section: "today" })}
          onOpenMore={() => pushPage("more")}
          onOpenTray={() => pushPage("tray")}
          onOpenAsk={() => handleOpenAsk("")}
          onStartListening={handleStartListening}
          onOpenCamera={(slot) => handleOpenCameraFlow(slot || activeMealType)}
          onOpenFixDish={handleOpenFixDish}
          onEditLoggedMeal={handleEditLoggedMeal}
          onAtePlannedMeal={handleAtePlannedHome}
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
              : handleGenerateTodayPlan()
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
        />
      );
  }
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
