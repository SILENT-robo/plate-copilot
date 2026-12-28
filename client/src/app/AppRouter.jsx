import React from "react";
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
import { CloseIcon, CommandBar } from "../ui/index.js";
import { DayScreen, ReportScreen, WeekScreen } from "../week/index.js";

function PageWithCommandBar({ children, commandBar }) {
  if (!commandBar) return children;
  return (
    <div
      className="pc-page-with-bar"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100dvh",
        maxHeight: "100dvh",
        width: "100%",
        maxWidth: "var(--pc-max-w, 430px)",
        margin: "0 auto",
        overflow: "hidden",
        background: "var(--page)"
      }}
    >
      <style>{`
        .pc-page-with-bar-main > .pc-screen {
          height: 100%;
          max-height: 100%;
          min-height: 0;
          padding-bottom: 10px;
        }
        .pc-page-with-bar-main > .pc-screen > .pc-disclaimer {
          display: none;
        }
      `}</style>
      <div
        className="pc-page-with-bar-main"
        style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        {children}
      </div>
      <div
        style={{
          flex: "0 0 auto",
          background: "var(--page)",
          padding: "8px var(--pc-pad-x, 24px) max(12px, env(safe-area-inset-bottom))",
          borderTop: "1px solid var(--line)"
        }}
      >
        {commandBar}
      </div>
    </div>
  );
}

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
  activeDayMeals,
  activeDayTotals,
  activePlatePlan,
  activePlateMenuDay,
  messReportCard,
  currentTrayItems,
  accountUser,
  syncStatus,
  lastSyncedAt,
  syncConflict,
  onResolveSyncConflict,
  externalTargetChange,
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
  handleDeleteAllData
}) {
  const currentPage = currentRoute?.page || "home";
  const isSignedIn = Boolean(accountUser);
  const globalCommandBar = (
    <CommandBar
      onOpenAsk={() => handleOpenAsk("")}
      onMic={handleStartListening}
      onCamera={() => handleOpenCameraFlow(activeMealType)}
      busy={isCommandBusy || isAnalyzing}
      busyLabel={isAnalyzing ? stageMessage || "Analyzing photo..." : commandBusyLabel}
    />
  );

  switch (currentPage) {
    case "tray":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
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
        </PageWithCommandBar>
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
          skippedMealsByDate={appState.skippedMealsByDate || {}}
          todayKey={todayKey}
          initialSection={currentRoute.params?.section || "today"}
          onBack={popOne}
          onSelectDay={(dayKey) => pushPage("day", { dayKey })}
          onEditMeal={(meal) => handleEditLoggedMeal?.(meal)}
          onSetWaterMl={(nextMl) => handleSetWaterMl?.(todayKey, nextMl)}
          onUndoSkipMeal={(mealType, dk) => onUndoSkipMeal?.(mealType, dk || todayKey)}
          onLogFirstMeal={() => handleOpenCameraFlow(activeMealType)}
          onOpenReport={() => pushPage("report")}
          commandBar={globalCommandBar}
        />
      );

    case "day": {
      const dayKey = currentRoute.params?.dayKey || selectedDayKey || todayKey;
      return (
        <DayScreen
          dayKey={dayKey}
          meals={appState.meals}
          skippedMeals={appState.skippedMealsByDate?.[dayKey] || {}}
          onBack={popOne}
          onBackToToday={onBackToToday}
          onUndoSkip={(mealType) => onUndoSkipMeal?.(mealType, dayKey)}
          onOpenMeal={(meal) => {
            if (!meal) return;
            handleOpenFixDish(meal.items?.[0], meal, 0);
          }}
          onAddMeal={(targetKey) => {
            const resolvedDay = targetKey || dayKey;
            setSelectedDayKey(resolvedDay);
            handleOpenCameraFlow(activeMealType, resolvedDay, { returnToDayKey: resolvedDay });
          }}
          commandBar={globalCommandBar}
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
          commandBar={globalCommandBar}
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
          user={accountUser}
          syncStatus={syncStatus}
        />
      );

    case "menu":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
          <MessMenuScreen
            menu={appState.menu}
            allergies={safePreferences.allergies}
            menuPlanNeedsRefresh={menuPlanNeedsRefresh}
            onPlanAgain={handleGenerateTodayPlan}
            onBack={popOne}
            onUpdateMenu={handleUpdateMenu}
            onReplaceMenu={() => pushPage("menu-upload")}
            onOpenCanteen={() => pushPage("canteen")}
          />
        </PageWithCommandBar>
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
        <PageWithCommandBar commandBar={globalCommandBar}>
          <YouTargetsScreen
            profile={appState.profile}
            preferences={safePreferences}
            isSignedIn={isSignedIn}
            externalTargetChange={externalTargetChange}
            onBack={popOne}
            onSaveProfile={(nextProfile, _prefs, meta) => {
              handleSaveProfileFromYou(nextProfile, meta);
            }}
            onUpdatePreferences={handleUpdatePreferences}
          />
        </PageWithCommandBar>
      );

    case "allergies":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
          <AllergiesDislikesScreen
            allergies={safePreferences.allergies}
            dislikes={safePreferences.dislikes}
            isSignedIn={isSignedIn}
            onBack={popOne}
            onChangePreferences={handleUpdatePreferences}
          />
        </PageWithCommandBar>
      );

    case "favourites":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
          <FavouritesScreen
            favourites={safeFavourites}
            allergies={safePreferences.allergies}
            dislikes={safePreferences.dislikes}
            diet={appState.profile?.diet || "nonveg"}
            defaultMealType={activeMealType}
            onBack={popOne}
            onLogFavourite={(fav, chosenMealType) => {
              handleLogFavourite(fav, chosenMealType || activeMealType);
              resetToHome();
            }}
            onRenameFavourite={handleRenameFavourite}
            onRemoveFavourite={handleRemoveFavourite}
          />
        </PageWithCommandBar>
      );

    case "canteen":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
          <CanteenScreen
            deviceId={appState.deviceId}
            canteen={appState.canteen}
            allergies={safePreferences.allergies}
            dislikes={safePreferences.dislikes}
            diet={appState.profile?.diet || "nonveg"}
            onBack={popOne}
            onUpdateCanteen={handleUpdateCanteen}
          />
        </PageWithCommandBar>
      );

    case "sources":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
          <SourcesScreen isSignedIn={isSignedIn} onBack={popOne} />
        </PageWithCommandBar>
      );

    case "account":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
          <AccountScreen
            user={accountUser}
            isSignedIn={isSignedIn}
            syncStatus={syncStatus}
            lastSyncedAt={lastSyncedAt}
            syncConflict={syncConflict}
            onResolveSyncConflict={onResolveSyncConflict}
            onBack={popOne}
            onAuthSuccess={handleAuthSuccess}
            onSyncNow={handleSyncNow}
            onLogout={handleLogout}
          />
        </PageWithCommandBar>
      );

    case "wipe":
      return (
        <PageWithCommandBar commandBar={globalCommandBar}>
          <WipeScreen
            isSignedIn={isSignedIn}
            onBack={popOne}
            onKeepData={popOne}
            onDeleteAllData={handleDeleteAllData}
            meals={appState.meals}
            menu={appState.menu}
            plansByDate={appState.plansByDate}
            favourites={safeFavourites}
            canteen={appState.canteen}
          />
        </PageWithCommandBar>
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
