import React, { Suspense, useEffect, useRef, useState } from "react";
import { lazyWithReload } from "../lib/chunkReload.js";
import { CommandBar } from "../ui/index.js";
import {
  attachFormKeyboardFocusHandlers,
  FORM_PAGES_HIDE_BAR_ON_FOCUS,
  shouldHideCommandBarForPage
} from "../ui/formKeyboardFocus.js";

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

function PageWithCommandBar({ children, commandBar, page = "", hideBarOnFormFocus = false }) {
  const mainRef = useRef(null);
  const [formFieldFocused, setFormFieldFocused] = useState(false);

  useEffect(() => {
    if (!hideBarOnFormFocus || !mainRef.current) {
      setFormFieldFocused(false);
      return undefined;
    }
    return attachFormKeyboardFocusHandlers(mainRef.current, {
      onFocusChange: setFormFieldFocused
    });
  }, [hideBarOnFormFocus, page]);

  if (!commandBar) return children;
  const hideBar = hideBarOnFormFocus
    ? shouldHideCommandBarForPage(page, formFieldFocused) || formFieldFocused
    : false;
  return (
    <div
      className={`pc-page-with-bar${hideBar ? " pc-page-with-bar--keyboard" : ""}`}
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
        .pc-page-with-bar--keyboard .pc-page-with-bar-main > .pc-screen {
          padding-bottom: 24px;
        }
        .pc-page-with-bar-main > .pc-screen > .pc-disclaimer {
          display: none;
        }
      `}</style>
      <div
        ref={mainRef}
        className="pc-page-with-bar-main"
        style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        {children}
      </div>
      {!hideBar ? (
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
      ) : null}
    </div>
  );
}

/**
 * Lazy-loaded router branch for all non-home routes so Home first-screen JS stays lean.
 */
export function SecondaryRoutes(props) {
  const {
    currentRoute,
    appState,
    selectedDayKey,
    todayKey,
    activeMealType,
    targetsResult,
    safePreferences,
    safeFavourites,
    safeWaterByDate,
    messReportCard,
    currentTrayItems,
    accountUser,
    backupConfigured = false,
    freeGeminiConfigured,
    syncStatus,
    lastSyncedAt,
    syncConflict,
    onResolveSyncConflict,
    externalTargetChange,
    menuPlanNeedsRefresh,
    onUndoSkipMeal,
    onBackToToday,
    isCommandBusy,
    isAnalyzing,
    stageMessage,
    commandBusyLabel,
    activeAddBite,
    pushPage,
    popOne,
    resetToHome,
    navigateAgentPage,
    setSelectedDayKey,
    handleOpenAsk,
    handleStartListening,
    handleOpenCameraFlow,
    handleOpenFixDish,
    handleEditLoggedMeal,
    handleGenerateTodayPlan,
    handleSetWaterMl,
    handleUpdateMenu,
    handleUndoMenuRefresh,
    isOffline,
    handleSaveProfileFromYou,
    handleUpdatePreferences,
    handleLogFavourite,
    handleRenameFavourite,
    handleRemoveFavourite,
    handleUpdateCanteen,
    weekMacro = "protein",
    onChangeWeekMacro,
    handleAuthSuccess,
    handleSyncNow,
    handleLogout,
    handleDeleteAllData,
    globalCommandBar
  } = props;

  const currentPage = currentRoute?.page || "home";
  const isSignedIn = Boolean(accountUser);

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
            weekMacro={weekMacro}
            onChangeWeekMacro={onChangeWeekMacro}
            onBack={popOne}
            onSelectDay={(dayKey) => pushPage("day", { dayKey, fromProgress: true })}
            onEditMeal={(meal) => handleEditLoggedMeal?.(meal)}
            onAddMeal={(targetKey) => {
              const resolvedDay = targetKey || todayKey;
              setSelectedDayKey(resolvedDay);
              handleOpenCameraFlow(activeMealType, resolvedDay, { returnToDayKey: resolvedDay });
            }}
            onSetWaterMl={(nextMl) => handleSetWaterMl?.(todayKey, nextMl)}
            onUndoSkipMeal={(mealType, dk) => onUndoSkipMeal?.(mealType, dk || todayKey)}
            onLogFirstMeal={() => handleOpenCameraFlow(activeMealType)}
            onOpenReport={() => pushPage("report")}
            onOpenYou={() => pushPage("you")}
            commandBar={globalCommandBar}
          />
        </Suspense>
      );

    case "day": {
      const dayKey = currentRoute.params?.dayKey || selectedDayKey || todayKey;
      const fromProgress = Boolean(currentRoute.params?.fromProgress);
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <DayScreen
            dayKey={dayKey}
            meals={appState.meals}
            skippedMeals={appState.skippedMealsByDate?.[dayKey] || {}}
            onBack={popOne}
            onBackToToday={onBackToToday}
            onOpenWeek={fromProgress ? popOne : () => pushPage("week", { section: "week" })}
            onOpenProgress={fromProgress ? popOne : () => pushPage("week", { section: "today" })}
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
          <PageWithCommandBar
            commandBar={globalCommandBar}
            page="menu"
            hideBarOnFormFocus={FORM_PAGES_HIDE_BAR_ON_FOCUS.has("menu")}
          >
            <MessMenuScreen
              menu={appState.menu}
              allergies={safePreferences.allergies}
              deviceId={appState.deviceId}
              isOffline={isOffline}
              menuPlanNeedsRefresh={menuPlanNeedsRefresh}
              onPlanAgain={handleGenerateTodayPlan}
              onBack={popOne}
              onUpdateMenu={handleUpdateMenu}
              onUndoMenuRefresh={handleUndoMenuRefresh}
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
            initialUrl={currentRoute.params?.initialUrl || ""}
            autoStartLink={Boolean(currentRoute.params?.autoStartLink)}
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
          <PageWithCommandBar
            commandBar={globalCommandBar}
            page="you"
            hideBarOnFormFocus={FORM_PAGES_HIDE_BAR_ON_FOCUS.has("you")}
          >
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
          <PageWithCommandBar
            commandBar={globalCommandBar}
            page="allergies"
            hideBarOnFormFocus={FORM_PAGES_HIDE_BAR_ON_FOCUS.has("allergies")}
          >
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
          <PageWithCommandBar
            commandBar={globalCommandBar}
            page="favourites"
            hideBarOnFormFocus={FORM_PAGES_HIDE_BAR_ON_FOCUS.has("favourites")}
          >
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
          <PageWithCommandBar
            commandBar={globalCommandBar}
            page="canteen"
            hideBarOnFormFocus={FORM_PAGES_HIDE_BAR_ON_FOCUS.has("canteen")}
          >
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
            <SourcesScreen
              isSignedIn={isSignedIn}
              backupConfigured={backupConfigured}
              freeGeminiConfigured={freeGeminiConfigured}
              onBack={popOne}
            />
          </PageWithCommandBar>
        </Suspense>
      );

    case "account":
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <PageWithCommandBar
            commandBar={globalCommandBar}
            page="account"
            hideBarOnFormFocus={FORM_PAGES_HIDE_BAR_ON_FOCUS.has("account")}
          >
            <AccountScreen
              user={accountUser}
              isSignedIn={isSignedIn}
              backupConfigured={backupConfigured}
              freeGeminiConfigured={freeGeminiConfigured}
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

    default:
      return null;
  }
}
