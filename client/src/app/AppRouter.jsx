import React, { Suspense } from "react";
import { HomeView } from "../home/HomeView.jsx";
import { lazyWithReload } from "../lib/chunkReload.js";
import { CloseIcon, CommandBar } from "../ui/index.js";

const MenuUploadFlow = lazyWithReload(() =>
  import("../onboarding/MenuUploadFlow.jsx").then((m) => ({ default: m.MenuUploadFlow }))
);
const TrayScreen = lazyWithReload(() =>
  import("../tray/TrayScreen.jsx").then((m) => ({ default: m.TrayScreen }))
);
const WeekScreen = lazyWithReload(() =>
  import("../week/WeekScreen.jsx").then((m) => ({ default: m.WeekScreen }))
);
const DayScreen = lazyWithReload(() =>
  import("../week/DayScreen.jsx").then((m) => ({ default: m.DayScreen }))
);
const ReportScreen = lazyWithReload(() =>
  import("../week/ReportScreen.jsx").then((m) => ({ default: m.ReportScreen }))
);
const MoreScreen = lazyWithReload(() =>
  import("../pages/MoreScreen.jsx").then((m) => ({ default: m.MoreScreen }))
);
const MessMenuScreen = lazyWithReload(() =>
  import("../pages/MessMenuScreen.jsx").then((m) => ({ default: m.MessMenuScreen }))
);
const YouTargetsScreen = lazyWithReload(() =>
  import("../pages/YouTargetsScreen.jsx").then((m) => ({ default: m.YouTargetsScreen }))
);
const AllergiesDislikesScreen = lazyWithReload(() =>
  import("../pages/AllergiesDislikesScreen.jsx").then((m) => ({ default: m.AllergiesDislikesScreen }))
);
const FavouritesScreen = lazyWithReload(() =>
  import("../pages/FavouritesScreen.jsx").then((m) => ({ default: m.FavouritesScreen }))
);
const CanteenScreen = lazyWithReload(() =>
  import("../pages/CanteenScreen.jsx").then((m) => ({ default: m.CanteenScreen }))
);
const SourcesScreen = lazyWithReload(() =>
  import("../pages/SourcesScreen.jsx").then((m) => ({ default: m.SourcesScreen }))
);
const AccountScreen = lazyWithReload(() =>
  import("../pages/AccountScreen.jsx").then((m) => ({ default: m.AccountScreen }))
);
const WipeScreen = lazyWithReload(() =>
  import("../pages/WipeScreen.jsx").then((m) => ({ default: m.WipeScreen }))
);

function RouteLoadingFallback() {
  return <div className="pc-screen" aria-busy="true" />;
}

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
  handleGeneratePlanForDate,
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
  handleDeleteAllData,
  photoNameCorrection = null,
  onAcceptPhotoNameCorrection,
  onDismissPhotoNameCorrection,
  recentOutsideFoods = [],
  onStartOutsideLog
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
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "week":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "day": {
      const dayKey = currentRoute.params?.dayKey || selectedDayKey || todayKey;
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <DayScreen
            dayKey={dayKey}
            meals={appState.meals}
            skippedMeals={appState.skippedMealsByDate?.[dayKey] || {}}
            onBack={popOne}
            onBackToToday={onBackToToday}
            onOpenWeek={() => pushPage("week", { section: "week" })}
            onOpenProgress={() => pushPage("week", { section: "today" })}
            onOpenMore={() => pushPage("more")}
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
            commandBar={
              <CommandBar
                onOpenAsk={() => handleOpenAsk("", { dayKey, returnToDayKey: dayKey })}
                onMic={handleStartListening}
                onCamera={() => handleOpenCameraFlow(activeMealType, dayKey, { returnToDayKey: dayKey })}
                busy={isCommandBusy || isAnalyzing}
                busyLabel={isAnalyzing ? stageMessage || "Analyzing photo..." : commandBusyLabel}
              />
            }
          />
        </Suspense>
      );
    }

    case "report":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "more":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <MoreScreen
            onBack={popOne}
            onNavigate={(page) => navigateAgentPage(page)}
            onOpenMenu={() => pushPage("menu")}
            onOpenCanteen={() => pushPage("canteen")}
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
            canteen={appState.canteen}
            targetsResult={targetsResult?.valid ? targetsResult : null}
            allergies={safePreferences.allergies}
            dislikes={safePreferences.dislikes}
            favourites={safeFavourites}
            user={accountUser}
            syncStatus={syncStatus}
          />
        </Suspense>
      );

    case "menu":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "menu-upload":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <MenuUploadFlow
            deviceId={appState.deviceId}
            allowSkip={false}
            onMenuSaved={(menu) => {
              handleUpdateMenu(menu);
              popOne();
            }}
            onCancel={popOne}
          />
        </Suspense>
      );

    case "you":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "allergies":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <PageWithCommandBar commandBar={globalCommandBar}>
            <AllergiesDislikesScreen
              allergies={safePreferences.allergies}
              dislikes={safePreferences.dislikes}
              isSignedIn={isSignedIn}
              onBack={popOne}
              onChangePreferences={handleUpdatePreferences}
            />
          </PageWithCommandBar>
        </Suspense>
      );

    case "favourites":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "canteen":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "sources":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <PageWithCommandBar commandBar={globalCommandBar}>
            <SourcesScreen isSignedIn={isSignedIn} onBack={popOne} />
          </PageWithCommandBar>
        </Suspense>
      );

    case "account":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
      );

    case "wipe":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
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
        </Suspense>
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
