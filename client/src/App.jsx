import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppRouter, StorageNoticeBar, UndoToastBar } from "./app/AppRouter.jsx";
import {
  clampFuturePlans,
  getInitialOnboardingFlag,
  getInitialOnboardingStep,
  pushHistoryState,
  resolveAgentNavigation
} from "./app/navigation.js";
import { enforcePlanLimits } from "./home/homeLogic.js";
import { normalizeAllergies, normalizeDislikes } from "./lib/allergens.js";
import { importWithReload, isChunkLoadError, lazyWithReload } from "./lib/chunkReload.js";
import { formatUserErrorMessage } from "./lib/errorMessages.js";
import {
  getDefaultMealType,
  getLogicalDayKey,
  getMealLabel,
  inferMealTypeFromClockAndText,
  pickMealTypeOnReopen,
  shiftDayKey
} from "./lib/dayBoundary.js";
import {
  filterPlanForPreferences,
  reconcilePlansForPreferences,
  reconcileTodayPlanWithMenuChange
} from "./lib/dietFilter.js";
import { prefetchWhenIdle } from "./lib/idlePrefetch.js";
import {
  calculateMealTotals,
  computeRemainingTarget,
  normalizeAnalyzedItem
} from "./lib/nutrition.js";
import { computeDishNutrition } from "./lib/portions.js";
import { splitPlanMealAndExtras } from "./lib/planSplit.js";
import {
  findMenuDayForDate,
  getMenuDishNames
} from "./lib/menuDay.js";
import {
  buildAteAsPlannedMeal,
  buildMealFromFavourite,
  cloneMealForDay,
  countMealsOfTypeForDay,
  createTapLock,
  findSameAsLastTimeCandidate,
  findSameAsYesterdayCandidate,
  formatMealLoggedStatus,
  MAX_FAVOURITES
} from "./lib/quickLog.js";
import { createStorage, getActiveMealDraft, getMealsForLogicalDay } from "./lib/storage.js";
import { computeTargetDiff, computeTargets } from "./lib/targets.js";
import { generateUuidV4 } from "./lib/uuid.js";
import {
  WATER_GLASS_ML,
  addWaterToDate,
  getWaterForDay,
  getWaterGoalForDay,
  removeWaterGlassFromDate,
  setWaterForDay,
  undoWaterFromDate
} from "./lib/water.js";
import { claimPhotoLogOnce, getMealMenuDishesForSlot, isFavouriteDuplicate, isWrongFileError } from "./photo/photoMeta.js";

const FirstTimeFlow = lazyWithReload(() =>
  import("./onboarding/FirstTimeFlow.jsx").then((m) => ({ default: m.FirstTimeFlow }))
);

const PhotoFlow = lazyWithReload(() =>
  import("./photo/PhotoFlow.jsx").then((m) => ({ default: m.PhotoFlow }))
);
const AgentFlow = lazyWithReload(() =>
  import("./agent/AgentFlow.jsx").then((m) => ({ default: m.AgentFlow }))
);
const SyncConflictPrompt = lazyWithReload(() =>
  import("./pages/AccountScreen.jsx").then((m) => ({ default: m.SyncConflictPrompt }))
);

let agentRuntimePromise = null;
function loadAgentRuntime() {
  if (!agentRuntimePromise) {
    agentRuntimePromise = importWithReload(() => import("./app/agentRuntime.js")).catch((err) => {
      agentRuntimePromise = null;
      throw err;
    });
  }
  return agentRuntimePromise;
}

const UNDO_WINDOW_MS = 8000;
let undoPromise = null;
function loadUndo() {
  if (!undoPromise) {
    undoPromise = importWithReload(() => import("./lib/undo.js")).catch((err) => {
      undoPromise = null;
      throw err;
    });
  }
  return undoPromise;
}

let accountClientPromise = null;
function loadAccountClient() {
  if (!accountClientPromise) {
    accountClientPromise = importWithReload(() => import("./lib/accountClient.js")).catch((err) => {
      accountClientPromise = null;
      throw err;
    });
  }
  return accountClientPromise;
}

function computeEffectiveTodayTargets(latestState) {
  const baseTargets = latestState?.profile ? computeTargets(latestState.profile) : null;
  return baseTargets?.valid ? baseTargets : null;
}

function OverlayLoadingFallback() {
  return <div className="pc-screen" aria-busy="true" />;
}

class LazyBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      const msg = formatUserErrorMessage(
        this.state.error,
        isChunkLoadError(this.state.error) && typeof navigator !== "undefined" && navigator.onLine === false
          ? "You're offline. Try again when you're connected."
          : "Couldn't load this screen. Please try again."
      );
      return (
        <div className="pc-screen" role="alert" style={{ justifyContent: "center", gap: 16 }}>
          <p style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>{msg}</p>
          <div style={{ display: "flex", gap: 12 }}>
            <button
              type="button"
              className="pc-btn pc-btn--primary"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                this.props.onRetry?.();
              }}
            >
              Try again
            </button>
            {this.props.onBack ? (
              <button
                type="button"
                className="pc-btn pc-btn--secondary"
                onClick={() => {
                  this.setState({ hasError: false, error: null });
                  this.props.onBack();
                }}
              >
                Back
              </button>
            ) : null}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const storage = useMemo(() => createStorage(), []);
  const initialLoad = useMemo(() => {
    const loaded = storage.loadState();
    const todayKeyInit = getLogicalDayKey(new Date());
    const tomorrowKeyInit = shiftDayKey(todayKeyInit, 1);
    const reconciled = reconcilePlansForPreferences(loaded.state?.plansByDate, {
      todayKey: todayKeyInit,
      tomorrowKey: tomorrowKeyInit,
      allergies: loaded.state?.preferences?.allergies || [],
      dislikes: loaded.state?.preferences?.dislikes || [],
      diet: loaded.state?.profile?.diet || "nonveg",
      menu: loaded.state?.menu || null,
      canteen: loaded.state?.canteen || null
    });
    const baseTargets = loaded.state?.profile ? computeTargets(loaded.state.profile) : null;
    const clamped = clampFuturePlans(
      reconciled.plansByDate,
      todayKeyInit,
      baseTargets?.valid ? baseTargets.kcal : 0
    );
    if (reconciled.changed || clamped.changed) {
      const nextInitial = { ...loaded.state, plansByDate: clamped.plansByDate };
      storage.saveState(nextInitial);
      return { ...loaded, state: nextInitial };
    }
    return loaded;
  }, [storage]);

  const [appState, setAppState] = useState(initialLoad.state);
  const stateRef = useRef(initialLoad.state);
  const [storageNotice, setStorageNotice] = useState(initialLoad.error?.message || "");

  // Onboarding state (stays mounted across confirmAdult transition)
  const [onboardingActive, setOnboardingActive] = useState(() =>
    getInitialOnboardingFlag(initialLoad.state)
  );
  const [onboardingInitialStep, setOnboardingInitialStep] = useState(() =>
    getInitialOnboardingStep(initialLoad.state)
  );

  // Single navigation stack for Back / history
  const [screenStack, setScreenStack] = useState([{ page: "home" }]);
  const screenStackRef = useRef(screenStack);
  screenStackRef.current = screenStack;

  const [selectedDayKey, setSelectedDayKey] = useState(() => getLogicalDayKey(new Date()));
  const [activeMealType, setActiveMealType] = useState(() => {
    const initNow = new Date();
    const initMeals = getMealsForLogicalDay(initialLoad.state?.meals, getLogicalDayKey(initNow));
    return getDefaultMealType(initNow, initMeals);
  });

  // Full-screen overlay flows (closed first on Back)
  const [photoFlow, setPhotoFlow] = useState(null);
  const [agentFlow, setAgentFlow] = useState(null);
  const photoFlowRef = useRef(null);
  const agentFlowRef = useRef(null);
  photoFlowRef.current = photoFlow;
  agentFlowRef.current = agentFlow;

  const [activeAddBite, setActiveAddBite] = useState(null);
  const [activeAdjust, setActiveAdjust] = useState(null);
  const [waterToast, setWaterToast] = useState(null);
  const [mealLoggedToast, setMealLoggedToast] = useState(null);
  const mealLoggedTimerRef = useRef(null);
  const waterToastTimerRef = useRef(null);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine === false : false
  );

  // Agent & command state
  const [isCommandBusy, setIsCommandBusy] = useState(false);
  const [commandBusyLabel] = useState("");
  const [workingSteps, setWorkingSteps] = useState([]);
  const [commandError, setCommandError] = useState("");
  const [checkCommandNotice, setCheckCommandNotice] = useState("");
  const commandAbortRef = useRef(null);
  const activeCommandRunRef = useRef(null);
  const agentLockRef = useRef(null);
  const conversationMemoryRef = useRef(null);
  const audioRecorderRef = useRef(null);
  const hasPickedInitialMealRef = useRef(false);
  const photoFlowUrlRef = useRef("");
  const lastActionUndoRef = useRef(null);

  // Account & GCS cloud sync state
  const [accountUser, setAccountUser] = useState(null);
  const [syncStatus, setSyncStatus] = useState("idle");
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [syncConflict, setSyncConflict] = useState(null);
  const [syncConflictBusy, setSyncConflictBusy] = useState(false);
  const [externalTargetChange, setExternalTargetChange] = useState(null);
  const [targetNotice, setTargetNotice] = useState("");
  const targetNoticeTimerRef = useRef(null);
  const [menuPlanNeedsRefresh, setMenuPlanNeedsRefresh] = useState(false);
  const syncTimerRef = useRef(null);
  const hydratingCloudRef = useRef(false);

  // Plan generation state
  const [isGeneratingToday, setIsGeneratingToday] = useState(false);
  const [todayPlanError, setTodayPlanError] = useState("");
  const todayAbortRef = useRef(null);
  const [isGeneratingTomorrow, setIsGeneratingTomorrow] = useState(false);
  const [tomorrowError, setTomorrowError] = useState("");
  const tomorrowAbortRef = useRef(null);

  // Water quick-undo, next-best-bite dismissals, undo toast, double-tap lock
  const [lastWaterDelta, setLastWaterDelta] = useState(null);
  const [dismissedNextBestBiteIds, setDismissedNextBestBiteIds] = useState([]);
  const [undoEntry, setUndoEntry] = useState(null);
  const undoTimerRef = useRef(null);
  const tapLockRef = useRef(null);
  if (!tapLockRef.current) tapLockRef.current = createTapLock({ cooldownMs: 600 });

  // Photo analysis state (memory only; never persisted)
  const analyzeAbortRef = useRef(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [stageMessage, setStageMessage] = useState("");
  const [analyzeError, setAnalyzeError] = useState("");
  const [lastPhotoFile, setLastPhotoFile] = useState(null);
  const lastPhotoRequestIdRef = useRef("");
  const loggedPhotoRequestIdsRef = useRef(new Set());
  const checkedClearTimerRef = useRef(null);
  const photoMergeRef = useRef(null);
  const draftEditsRef = useRef(null);
  const pendingPostLogCheckRef = useRef(null);
  const shownNameDiffRequestIdsRef = useRef(new Set());
  const [photoNameCorrection, setPhotoNameCorrection] = useState(null);

  const currentRoute = screenStack[screenStack.length - 1] || { page: "home" };
  const currentPage = currentRoute.page;

  const pushPage = useCallback((page, params = {}) => {
    setScreenStack((prev) => {
      const top = prev[prev.length - 1];
      if (
        top &&
        top.page === page &&
        JSON.stringify(top.params || {}) === JSON.stringify(params || {})
      ) {
        return prev;
      }
      pushHistoryState(page);
      return [...prev, { page, params }];
    });
  }, []);

  const resetToHome = useCallback(() => {
    setPhotoFlow(null);
    setAgentFlow(null);
    setScreenStack([{ page: "home" }]);
  }, []);

  const revokePhotoFlowUrl = useCallback(() => {
    if (photoFlowUrlRef.current) {
      URL.revokeObjectURL(photoFlowUrlRef.current);
      photoFlowUrlRef.current = "";
    }
  }, []);

  const closePhotoFlow = useCallback((opts = {}) => {
    const keepDraftPhoto = Boolean(opts?.keepDraftPhoto);
    const keepAnalysisRunning = Boolean(opts?.keepAnalysisRunning);
    if (checkedClearTimerRef.current) {
      window.clearTimeout(checkedClearTimerRef.current);
      checkedClearTimerRef.current = null;
    }
    if (!keepAnalysisRunning) {
      analyzeAbortRef.current?.abort();
      analyzeAbortRef.current = null;
      setIsAnalyzing(false);
      setStageMessage("");
    }
    setAnalyzeError("");
    if (!keepDraftPhoto) {
      revokePhotoFlowUrl();
    }
    setPhotoFlow(null);
  }, [revokePhotoFlowUrl]);

  const popOne = useCallback(() => {
    if (photoFlowRef.current) {
      const pf = photoFlowRef.current;
      closePhotoFlow({ keepDraftPhoto: pf.mode === "check" && pf.checkMode === "draft" && pf.source === "photo" });
      return;
    }
    if (agentFlowRef.current) {
      audioRecorderRef.current?.cancel?.();
      commandAbortRef.current?.abort();
      setAgentFlow(null);
      return;
    }
    setScreenStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : [{ page: "home" }]));
  }, [closePhotoFlow]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPopState = () => {
      if (photoFlowRef.current || agentFlowRef.current || screenStackRef.current.length > 1) {
        popOne();
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [popOne]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      if (mealLoggedTimerRef.current) window.clearTimeout(mealLoggedTimerRef.current);
      if (waterToastTimerRef.current) window.clearTimeout(waterToastTimerRef.current);
      if (targetNoticeTimerRef.current) window.clearTimeout(targetNoticeTimerRef.current);
      if (checkedClearTimerRef.current) window.clearTimeout(checkedClearTimerRef.current);
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      analyzeAbortRef.current?.abort();
      todayAbortRef.current?.abort();
      tomorrowAbortRef.current?.abort();
      commandAbortRef.current?.abort();
      audioRecorderRef.current?.cancel?.();
      revokePhotoFlowUrl();
    };
  }, [revokePhotoFlowUrl]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Prefetch secondary photo flow and 3D tray chunk when the phone is idle
  useEffect(() => {
    return prefetchWhenIdle({
      loaders: [
        { load: () => import("./photo/PhotoFlow.jsx") },
        { load: () => import("./tray/trayController.js") }
      ]
    });
  }, []);

  useEffect(() => {
    if (hasPickedInitialMealRef.current) return;
    hasPickedInitialMealRef.current = true;
    const initMeals = getMealsForLogicalDay(stateRef.current.meals, getLogicalDayKey(new Date()));
    setActiveMealType(pickMealTypeOnReopen(initMeals, new Date()));
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") window.scrollTo(0, 0);
  }, [currentPage, photoFlow?.mode, agentFlow?.mode, onboardingActive]);

  const persistState = useCallback(
    (updater) => {
      const next = typeof updater === "function" ? updater(stateRef.current) : updater;
      stateRef.current = next;
      setAppState(next);
      const result = storage.saveState(next);
      if (!result.ok && result.error?.message) setStorageNotice(result.error.message);
    },
    [storage]
  );

  const showUndoToast = useCallback((entry) => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoEntry(entry);
    undoTimerRef.current = window.setTimeout(() => {
      setUndoEntry(null);
      undoTimerRef.current = null;
    }, UNDO_WINDOW_MS);
  }, []);

  const targetsResult = useMemo(
    () => (appState.profile ? computeTargets(appState.profile) : null),
    [appState.profile]
  );

  const todayKey = getLogicalDayKey(new Date());
  const tomorrowKey = shiftDayKey(todayKey, 1);
  const screenDayKey =
    currentPage === "day" && currentRoute?.params?.dayKey
      ? currentRoute.params.dayKey
      : selectedDayKey || todayKey;

  const safePreferences = useMemo(
    () => appState.preferences || { allergies: [], dislikes: [] },
    [appState.preferences]
  );
  const safeFavourites = useMemo(
    () => (Array.isArray(appState.favourites) ? appState.favourites : []),
    [appState.favourites]
  );
  const safeWaterByDate = useMemo(() => appState.waterByDate || {}, [appState.waterByDate]);

  // Account & cloud sync
  const runCloudSync = useCallback(async (stateToSync) => {
    setSyncStatus("syncing");
    try {
      const { saveAccountState } = await loadAccountClient();
      const result = await saveAccountState(stateToSync);
      setLastSyncedAt(result?.updatedAt || Date.now());
      setSyncStatus("synced");
    } catch {
      setSyncStatus("error");
    }
  }, []);

  const hydrateFromCloud = useCallback(async () => {
    try {
      const { fetchAccountState } = await loadAccountClient();
      const cloud = await fetchAccountState();
      if (cloud?.state && typeof cloud.state === "object") {
        const {
          detectSyncConflict,
          hasMeaningfulState,
          summarizeSyncState
        } = await importWithReload(() => import("./lib/syncConflict.js"));
        const hasLocal = hasMeaningfulState(stateRef.current);
        const hasCloud = hasMeaningfulState(cloud.state);

        if (hasCloud && !hasLocal) {
          hydratingCloudRef.current = true;
          persistState(() => ({ ...stateRef.current, ...cloud.state, ageConfirmed: true }));
          setOnboardingActive(false);
          setSyncConflict(null);
          setLastSyncedAt(cloud.updatedAt || Date.now());
          setSyncStatus("synced");
          window.setTimeout(() => { hydratingCloudRef.current = false; }, 50);
          return;
        }

        if (hasCloud && hasLocal && detectSyncConflict(stateRef.current, cloud.state)) {
          setSyncConflict({
            cloudState: cloud.state,
            cloudUpdatedAt: cloud.updatedAt || null,
            localSummary: summarizeSyncState(stateRef.current),
            cloudSummary: summarizeSyncState(cloud.state)
          });
          setLastSyncedAt(cloud.updatedAt || null);
          setSyncStatus("conflict");
          return;
        }

        setLastSyncedAt(cloud.updatedAt || Date.now());
      }
      await runCloudSync(stateRef.current);
    } catch {
      setSyncStatus("error");
    }
  }, [persistState, runCloudSync]);

  const handleResolveSyncConflict = useCallback(
    async (choice) => {
      if (!syncConflict?.cloudState || syncConflictBusy) return;
      setSyncConflictBusy(true);
      hydratingCloudRef.current = true;
      try {
        let nextState = stateRef.current;
        if (choice === "cloud") {
          nextState = { ...stateRef.current, ...syncConflict.cloudState, ageConfirmed: true };
          persistState(() => nextState);
          setOnboardingActive(false);
        } else if (choice === "merge") {
          const { mergeLocalAndCloudState } = await importWithReload(
            () => import("./lib/syncConflict.js")
          );
          nextState = mergeLocalAndCloudState(stateRef.current, syncConflict.cloudState, {
            cloudUpdatedAt: syncConflict.cloudUpdatedAt
          });
          persistState(() => nextState);
          setOnboardingActive(false);
        }
        setSyncConflict(null);
        await runCloudSync(nextState);
      } finally {
        setSyncConflictBusy(false);
        window.setTimeout(() => { hydratingCloudRef.current = false; }, 50);
      }
    },
    [syncConflict, syncConflictBusy, persistState, runCloudSync]
  );

  useEffect(() => {
    let active = true;
    loadAccountClient()
      .then(({ fetchMe }) => fetchMe())
      .then((res) => {
        if (!active || !res?.user) return;
        setAccountUser(res.user);
        hydrateFromCloud();
      })
      .catch(() => {});
    return () => { active = false; };
  }, [hydrateFromCloud]);

  useEffect(() => {
    if (!accountUser || hydratingCloudRef.current || syncConflict) return undefined;
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => runCloudSync(stateRef.current), 1200);
    return () => { if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current); };
  }, [accountUser, appState, syncConflict, runCloudSync]);

  const handleAuthSuccess = async (user) => {
    if (!user) return;
    setAccountUser(user);
    await hydrateFromCloud();
  };

  const handleLogout = async () => {
    try {
      const { logoutAccount } = await loadAccountClient();
      await logoutAccount();
    } catch {}
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    setAccountUser(null);
    setSyncStatus("idle");
    setLastSyncedAt(null);
  };

  const handleSyncNow = () => {
    if (accountUser) runCloudSync(stateRef.current);
  };

  const effectiveTodayTargets = useMemo(
    () => (targetsResult?.valid ? targetsResult : null),
    [targetsResult]
  );

  // Plans
  const handleSavePlanForDate = useCallback(
    (dateKey, plan) => {
      persistState((prev) => ({
        ...prev,
        plansByDate: { ...(prev.plansByDate || {}), [dateKey]: plan }
      }));
    },
    [persistState]
  );

  const generateAndSavePlanForDate = useCallback(
    async ({
      dateKey, abortRef, setGenerating, setError,
      missingMenuMessage, fallbackErrorMessage,
      profileOverride, preferencesOverride, targetsOverride
    }) => {
      const latestState = stateRef.current;
      const activeProfile = profileOverride ?? latestState.profile;
      const activeTargets = targetsOverride ?? (activeProfile ? computeTargets(activeProfile) : null);
      if (!activeTargets?.valid) return null;
      if (!findMenuDayForDate(latestState.menu, dateKey)) {
        setError(missingMenuMessage);
        return null;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setError("No internet connection.");
        return null;
      }
      const activePrefs = preferencesOverride ?? latestState.preferences ?? { allergies: [], dislikes: [] };
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setGenerating(true);
      setError("");
      let savedPlan = null;
      try {
        const { generateDayPlan } = await importWithReload(() => import("./lib/planClient.js"));
        const rawPlan = await generateDayPlan({
          dateKey,
          targets: {
            kcal: activeTargets.kcal,
            protein: activeTargets.protein,
            carbs: activeTargets.carbs,
            fat: activeTargets.fat
          },
          menu: latestState.menu,
          canteen: latestState.canteen,
          diet: activeProfile?.diet || "nonveg",
          dislikes: activePrefs.dislikes || [],
          allergies: activePrefs.allergies || [],
          deviceId: latestState.deviceId,
          signal: controller.signal
        });
        if (!controller.signal.aborted) {
          const cur = stateRef.current;
          const effectivePrefs = preferencesOverride ?? cur.preferences ?? activePrefs;
          const filtered = filterPlanForPreferences(rawPlan, {
            allergies: effectivePrefs.allergies || [],
            dislikes: effectivePrefs.dislikes || [],
            diet: cur.profile?.diet || activeProfile?.diet || "nonveg",
            menu: cur.menu,
            canteen: cur.canteen
          });
          const clamped = enforcePlanLimits(filtered.plan || rawPlan, activeTargets.kcal);
          savedPlan = {
            ...(clamped.plan || filtered.plan || rawPlan),
            outOfDate: false,
            targetsOutOfDate: false,
            removedBecauseOfAllergies: Boolean(filtered.removedForAllergy)
          };
          handleSavePlanForDate(dateKey, savedPlan);
        }
      } catch (err) {
        if (err?.name !== "AbortError" && !controller.signal.aborted) {
          setError(formatUserErrorMessage(err, fallbackErrorMessage, { isOffline }));
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setGenerating(false);
        }
      }
      return savedPlan;
    },
    [handleSavePlanForDate]
  );

  const handleGenerateTodayPlan = useCallback(
    (overrides = {}) =>
      generateAndSavePlanForDate({
        dateKey: getLogicalDayKey(new Date()),
        abortRef: todayAbortRef,
        setGenerating: setIsGeneratingToday,
        setError: setTodayPlanError,
        missingMenuMessage: "No mess menu found for today.",
        fallbackErrorMessage: "Could not build today's plan.",
        ...overrides
      }),
    [generateAndSavePlanForDate]
  );

  const handleGenerateTomorrowPlan = useCallback(
    (overrides = {}) =>
      generateAndSavePlanForDate({
        dateKey: shiftDayKey(getLogicalDayKey(new Date()), 1),
        abortRef: tomorrowAbortRef,
        setGenerating: setIsGeneratingTomorrow,
        setError: setTomorrowError,
        missingMenuMessage: "No mess menu found for tomorrow.",
        fallbackErrorMessage: "Could not build tomorrow's plan.",
        ...overrides
      }),
    [generateAndSavePlanForDate]
  );

  const handleGeneratePlanForDate = useCallback(
    (dateKey, overrides = {}) =>
      generateAndSavePlanForDate({
        dateKey,
        abortRef: todayAbortRef,
        setGenerating: setIsGeneratingToday,
        setError: setTodayPlanError,
        missingMenuMessage: "No mess menu found for that day.",
        fallbackErrorMessage: "Could not build that plan.",
        ...overrides
      }),
    [generateAndSavePlanForDate]
  );

  const applyProfileAndPrefsUpdate = useCallback(
    ({ nextProfile, nextPrefs, extraState = {} }) => {
      const prev = stateRef.current;
      const resolvedProfile = nextProfile !== undefined ? nextProfile : prev.profile;
      const resolvedPrefs = nextPrefs !== undefined ? nextPrefs : prev.preferences || { allergies: [], dislikes: [] };
      const prevTargets = prev.profile ? computeTargets(prev.profile) : null;
      const nextTargets = resolvedProfile ? computeTargets(resolvedProfile) : null;
      const targetsChanged = Boolean(
        nextTargets?.valid &&
          (!prevTargets?.valid ||
            prevTargets.kcal !== nextTargets.kcal ||
            prevTargets.protein !== nextTargets.protein ||
            prevTargets.carbs !== nextTargets.carbs ||
            prevTargets.fat !== nextTargets.fat)
      );
      const tKey = getLogicalDayKey(new Date());
      const reconciled = reconcilePlansForPreferences(prev.plansByDate, {
        todayKey: tKey,
        tomorrowKey: shiftDayKey(tKey, 1),
        allergies: resolvedPrefs.allergies || [],
        dislikes: resolvedPrefs.dislikes || [],
        diet: resolvedProfile?.diet || "nonveg",
        menu: prev.menu,
        canteen: prev.canteen,
        targetsChanged
      });
      persistState((cur) => ({
        ...cur,
        ...extraState,
        profile: resolvedProfile,
        preferences: resolvedPrefs,
        plansByDate: reconciled.plansByDate
      }));
      if (reconciled.shouldRemakeToday && nextTargets?.valid) {
        handleGenerateTodayPlan({ profileOverride: resolvedProfile, preferencesOverride: resolvedPrefs, targetsOverride: nextTargets });
      }
      if (reconciled.shouldRemakeTomorrow && nextTargets?.valid) {
        handleGenerateTomorrowPlan({ profileOverride: resolvedProfile, preferencesOverride: resolvedPrefs, targetsOverride: nextTargets });
      }
    },
    [persistState, handleGenerateTodayPlan, handleGenerateTomorrowPlan]
  );

  const showTargetDiffNotice = useCallback((message) => {
    if (!message) return;
    if (targetNoticeTimerRef.current) window.clearTimeout(targetNoticeTimerRef.current);
    setTargetNotice(message);
    targetNoticeTimerRef.current = window.setTimeout(() => {
      setTargetNotice("");
      targetNoticeTimerRef.current = null;
    }, 6000);
  }, []);

  const handleSaveProfileFromYou = useCallback(
    (profile, meta) => {
      const prevProfile = stateRef.current.profile;
      const prevTargets = prevProfile ? computeTargets(prevProfile) : null;
      const nextTargets = profile ? computeTargets(profile) : null;
      const diff = meta?.targetDiff || computeTargetDiff(prevTargets, nextTargets);
      if (diff?.message) {
        setExternalTargetChange({ diff, message: diff.message, timestamp: Date.now() });
        showTargetDiffNotice(diff.message);
      }
      applyProfileAndPrefsUpdate({ nextProfile: profile, extraState: { setupDismissed: true } });
    },
    [applyProfileAndPrefsUpdate, showTargetDiffNotice]
  );
  const handleUpdatePreferences = useCallback(
    (nextPrefs) =>
      applyProfileAndPrefsUpdate({
        nextPrefs: { allergies: normalizeAllergies(nextPrefs?.allergies), dislikes: normalizeDislikes(nextPrefs?.dislikes) }
      }),
    [applyProfileAndPrefsUpdate]
  );
  const handleUpdateMenu = useCallback(
    (nextMenu, meta = {}) => {
      const prevMenu = meta?.prevMenu ?? stateRef.current.menu;
      const tKey = getLogicalDayKey(new Date());
      const cur = stateRef.current;
      const todayPlan = cur.plansByDate?.[tKey] || null;
      const activeTargets = cur.profile ? computeTargets(cur.profile) : null;
      if (todayPlan && prevMenu && nextMenu) {
        const reconciled = reconcileTodayPlanWithMenuChange({
          todayPlan,
          prevMenu,
          nextMenu,
          todayKey: tKey,
          prefs: {
            allergies: cur.preferences?.allergies || [],
            dislikes: cur.preferences?.dislikes || [],
            diet: cur.profile?.diet || "nonveg"
          },
          targets: activeTargets?.valid ? activeTargets : null
        });
        if (reconciled.changed && reconciled.plan) {
          persistState((prev) => ({
            ...prev,
            menu: nextMenu,
            plansByDate: { ...(prev.plansByDate || {}), [tKey]: reconciled.plan }
          }));
          setMenuPlanNeedsRefresh(false);
          return;
        }
        persistState((prev) => ({ ...prev, menu: nextMenu }));
        if (reconciled.shouldOfferPlanAgain) setMenuPlanNeedsRefresh(true);
        return;
      }
      persistState((prev) => ({ ...prev, menu: nextMenu }));
      if (todayPlan) setMenuPlanNeedsRefresh(true);
    },
    [persistState]
  );
  const handleUpdateCanteen = useCallback((canteen) => persistState((prev) => ({ ...prev, canteen })), [persistState]);

  const requestedShapeKeysRef = useRef(new Set());

  const handleRememberProduct = useCallback(
    (product) => {
      if (!product || typeof product !== "object") return;
      const p100 = product.per100g;
      if (!p100 || !Number.isFinite(Number(p100.kcal)) || Number(p100.kcal) < 0) return;
      const displayName = String(product.displayName || product.name || product.item || "").trim();
      const name = String(product.name || displayName).trim();
      if (!name && !displayName) return;
      const id = String(product.id || product.productId || `mem:${displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`);
      const entry = {
        id,
        name: name || displayName,
        displayName: displayName || name,
        brand: String(product.brand || "").trim(),
        india: Boolean(product.india),
        per100g: {
          kcal: Number(p100.kcal),
          protein: Number(p100.protein) || 0,
          carbs: Number(p100.carbs) || 0,
          fat: Number(p100.fat) || 0
        },
        unit: product.unit || "pieces",
        gramsPerUnit: Number(product.gramsPerUnit) > 0 ? Number(product.gramsPerUnit) : 10,
        packGrams: Number(product.packGrams) > 0 ? Number(product.packGrams) : null,
        packSizesG: Array.isArray(product.packSizesG) ? product.packSizesG.filter((g) => Number.isFinite(g) && g > 0) : [],
        allergens: Array.isArray(product.allergens) ? product.allergens : [],
        allergensKnown: Boolean(product.allergensKnown),
        nutritionSource: product.nutritionSource || "open-food-facts",
        category: String(product.category || ""),
        barcode: product.barcode || null,
        shapeRecipe: product.shapeRecipe || null,
        lastUsedAt: Date.now()
      };
      persistState((prev) => {
        const cur = Array.isArray(prev.rememberedProducts) ? prev.rememberedProducts : [];
        const rest = cur.filter((p) => p && p.id !== id && String(p.displayName || p.name || "").toLowerCase() !== entry.displayName.toLowerCase());
        return { ...prev, rememberedProducts: [entry, ...rest].slice(0, 80) };
      });
    },
    [persistState]
  );

  const handleRecordOutsideFood = useCallback(
    (label) => {
      const clean = String(label || "").trim().slice(0, 60);
      if (!clean) return;
      persistState((prev) => {
        const cur = Array.isArray(prev.recentOutsideFoods) ? prev.recentOutsideFoods : [];
        const rest = cur.filter((x) => String(x || "").toLowerCase() !== clean.toLowerCase());
        return { ...prev, recentOutsideFoods: [clean, ...rest].slice(0, 20) };
      });
    },
    [persistState]
  );

  const hydrateMissingShapeRecipes = useCallback(
    async (items, { mealId = null } = {}) => {
      if (!mealId || !Array.isArray(items) || items.length === 0) return;
      const deviceId = stateRef.current.deviceId || "";
      const candidates = items.filter((it) => {
        if (!it || it.shapeRecipe) return false;
        const name = String(it.item || it.displayName || it.name || "").trim();
        if (!name) return false;
        return (
          Boolean(it.isPackaged) ||
          Boolean(it.brand) ||
          Boolean(it.productId) ||
          it.nutritionSource === "open-food-facts" ||
          it.nutritionSource === "from-packet" ||
          it.nutritionSource === "gemini-estimate"
        );
      });
      if (candidates.length === 0) return;
      let findHandmadeShapeRecipe;
      let requestFoodShapeRecipe;
      try {
        const [recipesMod, shapeClientMod] = await Promise.all([
          importWithReload(() => import("../../data/foodShapeRecipes.js")),
          importWithReload(() => import("./lib/shapeClient.js"))
        ]);
        findHandmadeShapeRecipe = recipesMod.findHandmadeShapeRecipe;
        requestFoodShapeRecipe = shapeClientMod.requestFoodShapeRecipe;
      } catch {
        return;
      }
      for (const it of candidates) {
        const name = String(it.item || it.displayName || it.name || "").trim();
        if (findHandmadeShapeRecipe(name)) continue;
        const key = `${mealId}:${it.id || name.toLowerCase()}`;
        if (requestedShapeKeysRef.current.has(key)) continue;
        requestedShapeKeysRef.current.add(key);
        requestFoodShapeRecipe({ name, category: it.category || "", deviceId })
          .then((recipe) => {
            if (!recipe) return;
            persistState((prev) => ({
              ...prev,
              meals: prev.meals.map((m) => {
                if (!m || m.id !== mealId) return m;
                return {
                  ...m,
                  items: (m.items || []).map((entry) =>
                    entry && ((it.id && entry.id === it.id) || entry.item === it.item)
                      ? { ...entry, shapeRecipe: entry.shapeRecipe || recipe }
                      : entry
                  )
                };
              })
            }));
          })
          .catch(() => {});
      }
    },
    [persistState]
  );

  // Meals, water, favourites
  const appendMealWithNotice = useCallback(
    (newMeal, { offerUndo = false } = {}) => {
      if (!newMeal) return;
      const targetDayKey = newMeal.dayKey || getLogicalDayKey(newMeal.timestamp || Date.now());
      const countAfter = countMealsOfTypeForDay(stateRef.current.meals, newMeal.mealType, targetDayKey) + 1;
      const loggedNotice = formatMealLoggedStatus(newMeal.mealType, countAfter);
      const mealRecord = { ...newMeal, dayKey: targetDayKey, loggedNotice };
      persistState((prev) => ({ ...prev, meals: [mealRecord, ...prev.meals] }));
      setSelectedDayKey(targetDayKey);
      if (offerUndo) showUndoToast({ kind: "added", meal: mealRecord, message: loggedNotice });
      if (Array.isArray(mealRecord.items)) {
        for (const it of mealRecord.items) {
          if (
            it &&
            it.per100g &&
            (it.productId || it.brand || it.nutritionSource === "open-food-facts" || it.nutritionSource === "from-packet")
          ) {
            handleRememberProduct({
              ...it,
              id: it.productId || it.id,
              name: it.item || it.name,
              displayName: it.displayName || it.item || it.name
            });
          }
        }
        hydrateMissingShapeRecipes(mealRecord.items, { mealId: mealRecord.id });
      }
    },
    [persistState, showUndoToast, handleRememberProduct, hydrateMissingShapeRecipes]
  );

  const handleUpdateMeal = useCallback(
    (updatedMeal) =>
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.map((meal) => (meal.id === updatedMeal.id ? updatedMeal : meal))
      })),
    [persistState]
  );

  const handleDeleteMeal = useCallback(
    async (mealId) => {
      const { deleteMealWithUndo } = await loadUndo();
      const { nextMeals, undoEntry: createdUndo } = deleteMealWithUndo(stateRef.current.meals, mealId, Date.now(), UNDO_WINDOW_MS);
      if (!createdUndo) return;
      persistState((prev) => ({ ...prev, meals: nextMeals }));
      showUndoToast({ ...createdUndo, kind: "deleted" });
    },
    [persistState, showUndoToast]
  );

  const handleDeleteMeals = useCallback(
    (mealIds) => {
      const ids = Array.isArray(mealIds) ? mealIds.filter(Boolean) : [];
      if (ids.length === 0) return;
      if (ids.length === 1) { handleDeleteMeal(ids[0]); return; }
      const idSet = new Set(ids);
      const deletedMeals = stateRef.current.meals.filter((m) => m && idSet.has(m.id));
      if (deletedMeals.length === 0) return;
      persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => !idSet.has(m.id)) }));
      showUndoToast({ kind: "deleted-multi", meals: deletedMeals, message: `${deletedMeals.length} meals deleted` });
    },
    [handleDeleteMeal, persistState, showUndoToast]
  );

  const handleUndoToastAction = async () => {
    if (!undoEntry) return;
    if (undoTimerRef.current) { window.clearTimeout(undoTimerRef.current); undoTimerRef.current = null; }
    const entry = undoEntry;
    setUndoEntry(null);
    if (typeof entry.undo === "function") {
      entry.undo();
      return;
    }
    if (entry.kind === "added" && entry.meal?.id) {
      persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => m.id !== entry.meal.id) }));
      return;
    }
    if (entry.kind === "deleted-multi" && Array.isArray(entry.meals)) {
      persistState((prev) => {
        const existingIds = new Set(prev.meals.map((m) => m.id));
        return { ...prev, meals: [...entry.meals.filter((m) => m && !existingIds.has(m.id)), ...prev.meals] };
      });
      return;
    }
    const { applyUndoEntry, restoreMealFromUndo } = await loadUndo();
    if (entry.kind === "batch" || entry.kind === "remove-favourite" || entry.kind === "skip-meal" || entry.kind === "water") {
      persistState((prev) => applyUndoEntry(prev, entry));
      return;
    }
    persistState((prev) => ({ ...prev, meals: restoreMealFromUndo(prev.meals, entry, Date.now()).nextMeals }));
  };

  const handleDismissUndo = () => {
    if (undoTimerRef.current) { window.clearTimeout(undoTimerRef.current); undoTimerRef.current = null; }
    setUndoEntry(null);
  };

  const handleAddWater = useCallback(
    (dayKey, amountMl) => {
      const key = dayKey || todayKey;
      persistState((prev) => ({ ...prev, waterByDate: addWaterToDate(prev.waterByDate, key, amountMl) }));
      setLastWaterDelta({ dayKey: key, ml: amountMl });
    },
    [persistState, todayKey]
  );
  const handleAddWaterGlass = useCallback(() => {
    const key = todayKey;
    const prevMl = getWaterForDay(stateRef.current.waterByDate, key);
    const nextMap = addWaterToDate(stateRef.current.waterByDate, key, WATER_GLASS_ML);
    const nextMl = getWaterForDay(nextMap, key);
    persistState((prev) => ({ ...prev, waterByDate: addWaterToDate(prev.waterByDate, key, WATER_GLASS_ML) }));
    setLastWaterDelta({ dayKey: key, ml: Math.max(0, nextMl - prevMl) || WATER_GLASS_ML });
    if (waterToastTimerRef.current) window.clearTimeout(waterToastTimerRef.current);
    setWaterToast({ addedMl: WATER_GLASS_ML, totalMl: nextMl, text: "250\u00A0ml added." });
    waterToastTimerRef.current = window.setTimeout(() => {
      setWaterToast(null);
      waterToastTimerRef.current = null;
    }, UNDO_WINDOW_MS);
  }, [persistState, todayKey]);
  const handleRemoveWaterGlass = useCallback(() => {
    persistState((prev) => ({ ...prev, waterByDate: removeWaterGlassFromDate(prev.waterByDate, todayKey) }));
    setWaterToast(null);
  }, [persistState, todayKey]);
  const handleSetWaterMl = useCallback(
    (dayKey, nextMl) => {
      const key = dayKey || todayKey;
      persistState((prev) => ({ ...prev, waterByDate: setWaterForDay(prev.waterByDate, key, nextMl) }));
    },
    [persistState, todayKey]
  );
  const handleUndoWater = useCallback(
    (dayKey) => {
      const key = dayKey || todayKey;
      if (!lastWaterDelta || lastWaterDelta.dayKey !== key) return;
      persistState((prev) => ({ ...prev, waterByDate: undoWaterFromDate(prev.waterByDate, key, lastWaterDelta.ml) }));
      setLastWaterDelta(null);
    },
    [lastWaterDelta, persistState, todayKey]
  );
  const handleSaveFavourite = useCallback(
    (favourite) => {
      if (!favourite) return;
      persistState((prev) => {
        const cur = Array.isArray(prev.favourites) ? prev.favourites : [];
        if (cur.length >= MAX_FAVOURITES) return prev;
        if (isFavouriteDuplicate(cur, favourite)) return prev;
        return { ...prev, favourites: [favourite, ...cur] };
      });
    },
    [persistState]
  );
  const handleRenameFavourite = useCallback(
    (favId, newName) => {
      const clean = String(newName || "").trim().slice(0, 80);
      if (!favId || !clean) return;
      persistState((prev) => ({
        ...prev,
        favourites: (prev.favourites || []).map((f) => (f && f.id === favId ? { ...f, name: clean } : f))
      }));
    },
    [persistState]
  );
  const handleRemoveFavourite = useCallback(
    (favId, favObj) => {
      const removed = favObj || (stateRef.current.favourites || []).find((f) => f && f.id === favId) || null;
      persistState((prev) => ({ ...prev, favourites: (prev.favourites || []).filter((f) => f && f.id !== favId) }));
      if (removed) {
        loadUndo()
          .then(({ createUndoEntry }) =>
            showUndoToast(
              createUndoEntry({
                kind: "remove-favourite",
                favourite: removed,
                message: `Removed \u201C${removed.name || "favourite"}\u201D.`
              })
            )
          )
          .catch(() => {});
      }
    },
    [persistState, showUndoToast]
  );
  const handleSkipMeal = useCallback(
    (mealType, dayKeyOverride, reason = "skipped") => {
      const slot = mealType || activeMealType;
      const key = dayKeyOverride || selectedDayKey || todayKey;
      const prevEntry = stateRef.current.skippedMealsByDate?.[key]?.[slot] || null;
      persistState((prev) => ({
        ...prev,
        skippedMealsByDate: {
          ...(prev.skippedMealsByDate || {}),
          [key]: {
            ...(prev.skippedMealsByDate?.[key] || {}),
            [slot]: { reason, timestamp: Date.now() }
          }
        }
      }));
      loadUndo()
        .then(({ createUndoEntry }) =>
          showUndoToast(
            createUndoEntry({
              kind: "skip-meal",
              dayKey: key,
              mealType: slot,
              previousSkip: prevEntry,
              message: `${getMealLabel(slot)} marked ${reason === "mess_closed" ? "mess closed" : "skipped"}.`
            })
          )
        )
        .catch(() => {});
      if (key === todayKey && stateRef.current.plansByDate?.[todayKey]) {
        importWithReload(() => import("./lib/planAdjust.js"))
          .then(({ adjustRemainingPlan }) => {
            const latest = stateRef.current;
            const planNow = latest.plansByDate?.[todayKey];
            if (!planNow) return;
            const remainingMeals = getMealsForLogicalDay(latest.meals, todayKey);
            const adjusted = adjustRemainingPlan(planNow, remainingMeals, new Date(), {
              allergies: latest.preferences?.allergies || [],
              dislikes: latest.preferences?.dislikes || [],
              diet: latest.profile?.diet || "nonveg",
              menu: latest.menu,
              canteen: latest.canteen
            });
            if (adjusted?.nextPlan) {
              handleSavePlanForDate(todayKey, adjusted.nextPlan);
            }
          })
          .catch(() => {});
      }
    },
    [activeMealType, selectedDayKey, todayKey, persistState, showUndoToast, handleSavePlanForDate]
  );
  const handleUndoSkipMeal = useCallback(
    (mealType, dayKeyOverride) => {
      const slot = mealType || activeMealType;
      const key = dayKeyOverride || selectedDayKey || todayKey;
      persistState((prev) => {
        const dayMap = { ...(prev.skippedMealsByDate?.[key] || {}) };
        delete dayMap[slot];
        return {
          ...prev,
          skippedMealsByDate: { ...(prev.skippedMealsByDate || {}), [key]: dayMap }
        };
      });
    },
    [activeMealType, selectedDayKey, todayKey, persistState]
  );
  const handleSkipDay = useCallback(
    (dayKeyOverride, reason = "mess_closed") => {
      const key = dayKeyOverride || selectedDayKey || todayKey;
      const ts = Date.now();
      persistState((prev) => ({
        ...prev,
        skippedMealsByDate: {
          ...(prev.skippedMealsByDate || {}),
          [key]: {
            breakfast: { reason, timestamp: ts },
            lunch: { reason, timestamp: ts },
            snacks: { reason, timestamp: ts },
            dinner: { reason, timestamp: ts }
          }
        }
      }));
    },
    [selectedDayKey, todayKey, persistState]
  );
  const handleLogFavourite = useCallback(
    (fav, mealTypeOverride, dayKeyOverride) => {
      tapLockRef.current.run(() => {
        const cloned = buildMealFromFavourite(fav, mealTypeOverride, new Date());
        if (cloned) {
          appendMealWithNotice(
            dayKeyOverride ? { ...cloned, dayKey: dayKeyOverride } : cloned,
            { offerUndo: true }
          );
        }
      });
    },
    [appendMealWithNotice]
  );
  const handleSameAsLastTime = useCallback(
    (mealType, sourceMealOverride, targetDayKeyOverride) => {
      tapLockRef.current.run(() => {
        const tKey = targetDayKeyOverride || selectedDayKey || todayKey;
        const candidate = sourceMealOverride || findSameAsLastTimeCandidate(stateRef.current.meals, mealType, tKey)?.meal || null;
        const cloned = cloneMealForDay(candidate, mealType, new Date());
        if (cloned) appendMealWithNotice({ ...cloned, dayKey: tKey }, { offerUndo: true });
      });
    },
    [appendMealWithNotice, selectedDayKey, todayKey]
  );
  const handleAddCanteenExtra = useCallback(
    (extra, mealTypeOverride) => {
      if (!extra) return;
      const slot = mealTypeOverride || activeMealType;
      const key = selectedDayKey || todayKey;
      if (key > todayKey) return;
      const itemName = String(extra.name || extra.dish || "").trim();
      if (!itemName) return;
      const normalized = normalizeAnalyzedItem(
        {
          item: itemName,
          quantity: extra.quantity || 1,
          unit: extra.unit || "pieces",
          count: extra.unit === "pieces" || extra.unit === "slice" ? Math.max(1, Math.round(extra.quantity || 1)) : 1,
          grams: extra.grams || 50,
          kcal: extra.kcal || 0,
          protein: extra.protein || 0,
          carbs: extra.carbs || 0,
          fat: extra.fat || 0
        },
        generateUuidV4()
      );
      const existingMeal = getMealsForLogicalDay(stateRef.current.meals, key).find((m) => m.mealType === slot);
      if (existingMeal) {
        const prevMeal = existingMeal;
        handleUpdateMeal({ ...existingMeal, items: [...(existingMeal.items || []), normalized] });
        showUndoToast({
          message: `Added ${itemName} to ${getMealLabel(slot).toLowerCase()}.`,
          undo: () => handleUpdateMeal(prevMeal)
        });
      } else {
        appendMealWithNotice(
          { id: generateUuidV4(), mealType: slot, timestamp: Date.now(), dayKey: key, items: [normalized] },
          { offerUndo: true }
        );
      }
    },
    [activeMealType, selectedDayKey, todayKey, handleUpdateMeal, showUndoToast, appendMealWithNotice]
  );
  const handleAddNextBestBite = useCallback(
    (suggestion) => {
      if (!suggestion?.itemPayload) return;
      tapLockRef.current.run(() => {
        const targetMeal = suggestion.mealId ? stateRef.current.meals.find((m) => m.id === suggestion.mealId) : null;
        if (targetMeal) {
          handleUpdateMeal({ ...targetMeal, items: [...(targetMeal.items || []), suggestion.itemPayload] });
        } else {
          const now = Date.now();
          appendMealWithNotice(
            { id: generateUuidV4(), mealType: suggestion.mealType || activeMealType || getDefaultMealType(now), timestamp: now, dayKey: getLogicalDayKey(now), items: [suggestion.itemPayload] },
            { offerUndo: true }
          );
        }
        if (suggestion.mealId) {
          setDismissedNextBestBiteIds((prev) => (prev.includes(suggestion.mealId) ? prev : [...prev, suggestion.mealId]));
        }
      });
    },
    [activeMealType, appendMealWithNotice, handleUpdateMeal]
  );
  const handleDismissNextBestBite = useCallback((mealId) => {
    if (mealId) setDismissedNextBestBiteIds((prev) => (prev.includes(mealId) ? prev : [...prev, mealId]));
  }, []);

  const handleDeleteAllData = useCallback(async (options = {}) => {
    analyzeAbortRef.current?.abort();
    todayAbortRef.current?.abort();
    tomorrowAbortRef.current?.abort();
    commandAbortRef.current?.abort();
    audioRecorderRef.current?.cancel?.();
    revokePhotoFlowUrl();
    if (options?.deleteBackup && accountUser) {
      try {
        const { deleteAccountState } = await loadAccountClient();
        await deleteAccountState();
      } catch (err) {
        setStorageNotice(
          `Could not delete your private backup (${formatUserErrorMessage(err, "try again when online", { isOffline })}). Your data was kept.`
        );
        return false;
      }
    }
    setTodayPlanError(""); setTomorrowError("");
    setIsGeneratingToday(false); setIsGeneratingTomorrow(false);
    setLastPhotoFile(null); setAnalyzeError(""); setIsAnalyzing(false);
    setUndoEntry(null); setLastWaterDelta(null); setDismissedNextBestBiteIds([]);
    setActiveAddBite(null); setActiveAdjust(null); setWaterToast(null); setMealLoggedToast(null);
    setSyncConflict(null); setExternalTargetChange(null); setMenuPlanNeedsRefresh(false);
    setPhotoFlow(null); setAgentFlow(null);
    const fresh = storage.clearState();
    stateRef.current = fresh;
    setAppState(fresh);
    setScreenStack([{ page: "home" }]);
    setOnboardingInitialStep("welcome");
    setOnboardingActive(true);
    return true;
  }, [storage, revokePhotoFlowUrl, accountUser]);

  // Photo flow & post-log nudges
  const handleOpenCameraFlow = useCallback(
    (mealTypeOverride, dayKeyOverride, extra = {}) => {
      setAgentFlow(null);
      setAnalyzeError("");
      pushHistoryState("camera");
      const targetDayKey = dayKeyOverride || selectedDayKey || todayKey;
      setPhotoFlow({
        mode: "camera",
        mealType: mealTypeOverride || activeMealType || inferMealTypeFromClockAndText("", new Date()),
        dayKey: targetDayKey,
        targetDayKey,
        returnToDayKey: extra?.returnToDayKey || null,
        noFoodFound: false,
        isWrongFile: false,
        photoUrl: "", foundItems: [], loggedMeal: null, initialSelectedIndex: 0
      });
    },
    [activeMealType, selectedDayKey, todayKey]
  );

  const buildNextBiteForMeal = useCallback(
    (meal, computeNextBestBiteFn) => {
      if (!meal || typeof computeNextBestBiteFn !== "function") return null;
      const latest = stateRef.current;
      const activeTargets = latest.profile ? computeTargets(latest.profile) : null;
      if (!activeTargets?.valid || !latest.menu) return null;
      const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
      const dayMealsForCalc = mealsNow.some((m) => m.id === meal.id) ? mealsNow : [meal, ...mealsNow];
      const proteinGap = computeRemainingTarget(activeTargets.protein, calculateMealTotals(dayMealsForCalc.flatMap((m) => m.items || [])).protein);
      if (proteinGap < 5) return null;
      const nb = computeNextBestBiteFn({
        meal, dayMeals: dayMealsForCalc, menu: latest.menu,
        todayPlan: latest.plansByDate?.[todayKey] || null, targets: activeTargets,
        diet: latest.profile?.diet || "nonveg",
        preferences: latest.preferences || { allergies: [], dislikes: [] },
        dismissedIds: dismissedNextBestBiteIds
      });
      if (!nb?.dish) return null;
      const mealProteinNow = Math.round(calculateMealTotals(meal.items || []).protein);
      const addProtein = Math.round(nb.protein || nb.itemPayload?.protein || 0);
      return {
        ...nb,
        dishName: nb.dish,
        proteinGain: addProtein,
        count: nb.quantity || nb.itemPayload?.count || 1,
        qtyLabel: nb.quantity ? `take ${nb.quantity}` : "add 1",
        reasonText: nb.text || `${meal.items?.[0]?.item || "This meal"} gives ${mealProteinNow}\u00A0g protein. ${nb.dish} makes it ${mealProteinNow + addProtein}\u00A0g.`
      };
    },
    [todayKey, dismissedNextBestBiteIds]
  );

  const computePostLogNudges = useCallback(
    async (loggedMeal) => {
      if (!loggedMeal) return;
      const initialLatest = stateRef.current;
      const initialTargets = initialLatest.profile ? computeTargets(initialLatest.profile) : null;
      if (!initialTargets?.valid || (loggedMeal.dayKey || todayKey) !== todayKey) {
        setActiveAddBite(null); return;
      }
      try {
        const [{ computeNextBestBite }, { adjustRemainingPlan, detectMealDeviation }] = await Promise.all([
          importWithReload(() => import("./lib/nextBestBite.js")),
          importWithReload(() => import("./lib/planAdjust.js"))
        ]);
        const latest = stateRef.current;
        const activeTargets = latest.profile ? computeTargets(latest.profile) : null;
        if (!activeTargets?.valid || (loggedMeal.dayKey || todayKey) !== todayKey) {
          setActiveAddBite(null); return;
        }
        const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
        const allMeals = mealsNow.some((m) => m.id === loggedMeal.id) ? mealsNow : [loggedMeal, ...mealsNow];
        const proteinGap = computeRemainingTarget(activeTargets.protein, calculateMealTotals(allMeals.flatMap((m) => m.items || [])).protein);
        const bite = buildNextBiteForMeal(loggedMeal, computeNextBestBite);
        if (bite && proteinGap >= 5) {
          setActiveAddBite({
            meal: loggedMeal, loggedItems: loggedMeal.items || [], dish: bite.dish,
            quantity: bite.quantity || bite.itemPayload?.count || 1,
            unit: bite.unit || bite.itemPayload?.unit || "pieces",
            sentence: bite.reasonText || bite.text || "",
            acceptLabel: `I took the ${String(bite.dish || "").toLowerCase()}`,
            itemPayload: bite.itemPayload, suggestion: bite
          });
          setActiveAdjust(null);
          return;
        }
        const planNow = latest.plansByDate?.[todayKey] || null;
        if (planNow) {
          const filterOpts = {
            allergies: latest.preferences?.allergies || [],
            dislikes: latest.preferences?.dislikes || [],
            diet: latest.profile?.diet || "nonveg",
            menu: latest.menu, canteen: latest.canteen
          };
          const dev = detectMealDeviation(planNow, allMeals, new Date(), filterOpts);
          if (dev?.shouldOffer) {
            const adjusted = adjustRemainingPlan(planNow, allMeals, new Date(), filterOpts);
            if (adjusted?.nextPlan) {
              setActiveAdjust({ ...adjusted, nextPlan: adjusted.nextPlan, snapshotPlan: planNow });
              setActiveAddBite(null);
              return;
            }
          }
        }
        setActiveAddBite(null);
      } catch {
        setActiveAddBite(null);
      }
    },
    [todayKey, buildNextBiteForMeal]
  );

  const handleAcceptPhotoNameCorrection = useCallback(async (correction) => {
    if (!correction?.mealId) {
      setPhotoNameCorrection(null);
      return;
    }
    try {
      const mod = photoMergeRef.current || (await importWithReload(() => import("./photo/photoCheckMerge.js")));
      photoMergeRef.current = mod;
      const targetMeal = stateRef.current.meals.find((m) => m && m.id === correction.mealId);
      if (targetMeal) handleUpdateMeal(mod.applyPostLogNameCorrection(targetMeal, correction));
    } finally {
      setPhotoNameCorrection(null);
    }
  }, [handleUpdateMeal]);

  const handleSelectPhotoFlowFile = useCallback(
    async (file, opts = {}) => {
      if (!file) return;
      if (checkedClearTimerRef.current) { window.clearTimeout(checkedClearTimerRef.current); checkedClearTimerRef.current = null; }
      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const requestId = opts?.isRetry && lastPhotoRequestIdRef.current ? lastPhotoRequestIdRef.current : generateUuidV4();
      lastPhotoRequestIdRef.current = requestId;
      draftEditsRef.current = null;
      pendingPostLogCheckRef.current = null;
      setPhotoNameCorrection(null);
      const chosenMealType = photoFlowRef.current?.mealType || activeMealType || inferMealTypeFromClockAndText("", new Date());
      const targetDayKey = photoFlowRef.current?.targetDayKey || photoFlowRef.current?.dayKey || todayKey;
      const returnToDayKey = photoFlowRef.current?.returnToDayKey || null;
      const hints = getMenuDishNames(stateRef.current.menu, targetDayKey, chosenMealType);
      const existingUrl = opts?.isRetry && photoFlowUrlRef.current ? photoFlowUrlRef.current : "";
      const objectUrl = existingUrl || URL.createObjectURL(file);
      if (!existingUrl) { revokePhotoFlowUrl(); photoFlowUrlRef.current = objectUrl; }
      setLastPhotoFile(file); setAnalyzeError(""); setIsAnalyzing(true); setStageMessage("Finding the food");
      setPhotoFlow({ mode: "reading", requestId, checkingStatus: "", mealType: chosenMealType, dayKey: targetDayKey, targetDayKey, returnToDayKey, noFoodFound: false, isWrongFile: false, photoUrl: objectUrl, foundItems: [], loggedMeal: null, initialSelectedIndex: 0 });
      let draftId = generateUuidV4();
      try {
        const [{ preparePhotoForUpload }, { analyzePlatePhoto }, mergeMod] = await Promise.all([
          importWithReload(() => import("./lib/imageResize.js")),
          importWithReload(() => import("./lib/analyzeClient.js")),
          importWithReload(() => import("./photo/photoCheckMerge.js"))
        ]);
        photoMergeRef.current = mergeMod;
        draftEditsRef.current = mergeMod.createDraftEditTracker(requestId);
        if (controller.signal.aborted) return;
        const res = await mergeMod.runParallelPhotoFlow({
          file, requestId, draftId, chosenMealType, targetDayKey, returnToDayKey, hints, objectUrl,
          deviceId: stateRef.current.deviceId, signal: controller.signal,
          preparePhotoForUpload, analyzePlatePhoto, normalizeAnalyzedItem, genId: generateUuidV4,
          setStageMessage, setPhotoFlow, getPhotoFlow: () => photoFlowRef.current,
          persistMealDraft: (val) => {
            if (targetDayKey !== todayKey) return;
            persistState((prev) => ({ ...prev, mealDraft: typeof val === "function" ? val(prev.mealDraft) : val }));
          },
          getPendingLog: () => pendingPostLogCheckRef.current,
          clearPendingLog: () => { pendingPostLogCheckRef.current = null; },
          getEdits: () => (draftEditsRef.current?.requestId === requestId ? draftEditsRef.current : null),
          shownNameDiffRequestIds: shownNameDiffRequestIdsRef.current,
          setPhotoNameCorrection,
          scheduleClearChecked: (rid) => {
            if (checkedClearTimerRef.current) window.clearTimeout(checkedClearTimerRef.current);
            checkedClearTimerRef.current = window.setTimeout(() => {
              checkedClearTimerRef.current = null;
              setPhotoFlow((prev) => (prev && prev.requestId === rid && prev.checkingStatus === "checked" ? { ...prev, checkingStatus: "" } : prev));
            }, 2000);
          }
        });
        if (res?.clearFile) setLastPhotoFile(null);
        else if (res && !res.handled) throw res.error;
      } catch (err) {
        if (err?.name === "AbortError" || controller.signal.aborted) return;
        const wrongFile = isWrongFileError(err);
        setAnalyzeError(formatUserErrorMessage(err, "Could not analyze this photo. Please try again.", { isOffline }));
        setPhotoFlow((prev) => (prev ? { ...prev, mode: wrongFile ? "camera" : "reading", isWrongFile: wrongFile } : null));
      } finally {
        if (analyzeAbortRef.current === controller) { analyzeAbortRef.current = null; setIsAnalyzing(false); setStageMessage(""); }
      }
    },
    [activeMealType, todayKey, isOffline, revokePhotoFlowUrl, persistState]
  );

  const activeMealDraft = useMemo(() => getActiveMealDraft(appState, todayKey), [appState, todayKey]);
  const todayWaterMl = useMemo(() => getWaterForDay(safeWaterByDate, todayKey), [safeWaterByDate, todayKey]);
  const todayWaterGoalMl = useMemo(() => getWaterGoalForDay(safeWaterByDate, todayKey), [safeWaterByDate, todayKey]);
  const todayMenuDishes = useMemo(() => getMenuDishNames(appState.menu, todayKey), [appState.menu, todayKey]);

  useEffect(() => {
    if (appState.mealDraft && getLogicalDayKey(appState.mealDraft.createdAt || 0) !== todayKey) {
      revokePhotoFlowUrl();
      persistState((prev) => ({ ...prev, mealDraft: null }));
    }
  }, [appState.mealDraft, todayKey, persistState, revokePhotoFlowUrl]);

  const showMealLoggedToast = useCallback((mealId, mealType) => {
    if (mealLoggedTimerRef.current) window.clearTimeout(mealLoggedTimerRef.current);
    setMealLoggedToast({ mealId, text: `${getMealLabel(mealType)} logged.` });
    mealLoggedTimerRef.current = window.setTimeout(() => {
      setMealLoggedToast(null);
      mealLoggedTimerRef.current = null;
    }, UNDO_WINDOW_MS);
  }, []);

  const handleUndoMealLoggedToast = useCallback(
    (toast) => {
      const mealId = toast?.mealId || mealLoggedToast?.mealId;
      if (mealLoggedTimerRef.current) { window.clearTimeout(mealLoggedTimerRef.current); mealLoggedTimerRef.current = null; }
      setMealLoggedToast(null);
      if (mealId) {
        persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => m.id !== mealId) }));
        setActiveAddBite(null);
      }
    },
    [mealLoggedToast, persistState]
  );

  const handleOpenMealDraft = useCallback(
    ({ draftId, mealType, dayKey, returnToDayKey, source = "text", items = [] }) => {
      const activeFlow = agentFlowRef.current;
      const resolvedMealType = mealType || activeFlow?.targetMealType || activeMealType || getDefaultMealType(new Date());
      const resolvedDayKey = dayKey || activeFlow?.targetDayKey || screenDayKey || todayKey;
      const resolvedReturnDay = returnToDayKey || activeFlow?.returnToDayKey || (resolvedDayKey !== todayKey ? resolvedDayKey : null);
      const isTodayDraft = resolvedDayKey === todayKey;
      const draft = {
        id: draftId || generateUuidV4(),
        mealType: resolvedMealType,
        dayKey: resolvedDayKey,
        source,
        items: Array.isArray(items) ? items : [],
        createdAt: Date.now()
      };
      setAgentFlow(null);
      if (isTodayDraft) {
        revokePhotoFlowUrl();
        persistState((prev) => ({ ...prev, mealDraft: draft }));
      }
      pushHistoryState("check");
      setPhotoFlow({
        mode: "check",
        checkMode: "draft",
        source,
        mealType: resolvedMealType,
        dayKey: resolvedDayKey,
        targetDayKey: resolvedDayKey,
        returnToDayKey: resolvedReturnDay,
        draftId: draft.id,
        photoUrl: "",
        foundItems: [],
        items: draft.items,
        loggedMeal: null,
        initialSelectedIndex: 0
      });
    },
    [activeMealType, screenDayKey, todayKey, persistState, revokePhotoFlowUrl]
  );

  const handleStartOutsideLog = useCallback(
    async (choiceLabel, mealTypeOverride) => {
      const clean = String(choiceLabel || "").trim();
      if (!clean) return;
      handleRecordOutsideFood(clean);
      const resolvedMealType = mealTypeOverride || activeMealType || getDefaultMealType(new Date());
      const targetDayKey = selectedDayKey || todayKey;
      const lower = clean.toLowerCase();
      const parts = lower === "chai and biscuits" ? ["Chai", "Biscuits"] : [clean];
      const remembered = stateRef.current.rememberedProducts || [];
      let applyProductToItem = null;
      let buildTypicalProductForFood = null;
      let findHandmadeShapeRecipe = null;
      try {
        const [brandMod, recipesMod] = await Promise.all([
          importWithReload(() => import("./lib/brandFollowUp.js")),
          importWithReload(() => import("../../data/foodShapeRecipes.js"))
        ]);
        applyProductToItem = brandMod.applyProductToItem;
        buildTypicalProductForFood = brandMod.buildTypicalProductForFood;
        findHandmadeShapeRecipe = recipesMod.findHandmadeShapeRecipe;
      } catch {
        // Fallback to plain mess/dish table calculation if dynamic chunk fails offline
      }
      const normalizedItems = parts.map((part) => {
        const memHit = remembered.find(
          (p) => p && String(p.displayName || p.name || "").toLowerCase() === part.toLowerCase()
        );
        const prod = memHit || (buildTypicalProductForFood ? buildTypicalProductForFood(part) : null);
        const recipe = (findHandmadeShapeRecipe ? findHandmadeShapeRecipe(part) : null) || prod?.shapeRecipe || null;
        if (prod && prod.per100g && applyProductToItem) {
          const applied = applyProductToItem(
            {
              id: generateUuidV4(),
              item: part,
              count: part.toLowerCase() === "biscuits" ? 3 : 1,
              quantity: part.toLowerCase() === "biscuits" ? 3 : 1,
              isPackaged: true,
              shapeRecipe: recipe
            },
            { ...prod, shapeRecipe: recipe }
          );
          return normalizeAnalyzedItem(
            { ...applied, isPackaged: true, needsBrandChoice: !memHit && part.toLowerCase() === "biscuits" },
            applied.id
          );
        }
        const computed = computeDishNutrition(part, 1);
        return normalizeAnalyzedItem(
          {
            item: part,
            quantity: computed.quantity || 1,
            unit: computed.unit || "pieces",
            count: Math.max(1, Math.round(computed.quantity || 1)),
            grams: computed.grams || 100,
            kcal: computed.kcal,
            protein: computed.protein,
            carbs: computed.carbs,
            fat: computed.fat,
            per100g: computed.per100g,
            nutritionSource: computed.nutritionSource || "typical-value",
            shapeRecipe: recipe
          },
          generateUuidV4()
        );
      });
      handleOpenMealDraft({
        mealType: resolvedMealType,
        dayKey: targetDayKey,
        source: "text",
        items: normalizedItems
      });
    },
    [activeMealType, selectedDayKey, todayKey, handleRecordOutsideFood, handleOpenMealDraft]
  );

  const handleUpdateMealDraftItem = useCallback((itemId, resolvedItem) => {
    setPhotoFlow((prev) => {
      if (!prev || prev.mode !== "check" || !Array.isArray(prev.items)) return prev;
      if (!prev.items.some((it) => it?.id === itemId)) return prev;
      return {
        ...prev,
        items: prev.items.map((it) => (it?.id === itemId ? resolvedItem : it))
      };
    });
  }, []);

  const handleFinishMealDraft = useCallback(
    (draftOverride) => {
      const draft = draftOverride || getActiveMealDraft(stateRef.current, todayKey);
      if (!draft) return;
      const keptPhotoUrl = draft.source === "photo" ? photoFlowUrlRef.current || "" : "";
      pushHistoryState("check");
      setPhotoFlow({
        mode: "check",
        checkMode: "draft",
        source: draft.source || "photo",
        mealType: draft.mealType || activeMealType,
        dayKey: draft.dayKey || todayKey,
        draftId: draft.id,
        photoUrl: keptPhotoUrl,
        foundItems: [],
        items: draft.items || [],
        loggedMeal: null,
        initialSelectedIndex: 0
      });
    },
    [activeMealType, todayKey]
  );

  const handleDiscardMealDraft = useCallback(() => {
    persistState((prev) => ({ ...prev, mealDraft: null }));
    closePhotoFlow();
  }, [persistState, closePhotoFlow]);

  const handleEditLoggedMeal = useCallback(
    (meal) => {
      if (!meal) return;
      pushHistoryState("check");
      setPhotoFlow({
        mode: "check",
        checkMode: "edit",
        source: "edit",
        mealType: meal.mealType || activeMealType,
        dayKey: meal.dayKey || todayKey,
        photoUrl: "",
        foundItems: [],
        items: Array.isArray(meal.items) ? meal.items : [],
        loggedMeal: meal,
        initialSelectedIndex: 0
      });
    },
    [activeMealType, todayKey]
  );

  const handleUpdatePlanMealItems = useCallback(
    (dayKey, mealType, items) => {
      const key = dayKey || selectedDayKey || todayKey;
      const cleanItems = (Array.isArray(items) ? items : []).map(({ _isAdded, _mealRecord, ...rest }) => rest || {});
      persistState((prev) => {
        const existingPlan = prev.plansByDate?.[key] || { dateKey: key, meals: { breakfast: [], lunch: [], snacks: [], dinner: [] }, canteenAddOns: [] };
        return {
          ...prev,
          plansByDate: { ...(prev.plansByDate || {}), [key]: { ...existingPlan, meals: { ...(existingPlan.meals || {}), [mealType]: cleanItems } } }
        };
      });
    },
    [selectedDayKey, todayKey, persistState]
  );

  const activePlatePlan = useMemo(() => {
    const raw = appState.plansByDate?.[selectedDayKey] || null;
    if (!raw) return null;
    const filtered = filterPlanForPreferences(raw, {
      allergies: safePreferences.allergies, dislikes: safePreferences.dislikes,
      diet: appState.profile?.diet || "nonveg", menu: appState.menu, canteen: appState.canteen
    }).plan || raw;
    return enforcePlanLimits(filtered, targetsResult?.valid ? targetsResult.kcal : 0).plan || filtered;
  }, [appState.plansByDate, selectedDayKey, safePreferences, appState.profile?.diet, appState.menu, appState.canteen, targetsResult]);

  const activePlateMenuDay = useMemo(() => findMenuDayForDate(appState.menu, selectedDayKey), [appState.menu, selectedDayKey]);
  const activeDayMeals = useMemo(() => getMealsForLogicalDay(appState.meals, selectedDayKey), [appState.meals, selectedDayKey]);
  const activeDayTotals = useMemo(() => calculateMealTotals(activeDayMeals.flatMap((m) => m.items || [])), [activeDayMeals]);
  const homeTargets = useMemo(() => (selectedDayKey === todayKey ? effectiveTodayTargets : targetsResult?.valid ? targetsResult : null), [selectedDayKey, todayKey, effectiveTodayTargets, targetsResult]);

  const handleOpenFixDish = useCallback(
    (dish, mealRecordOrPlan, itemIndex = 0) => {
      const isLoggedMeal = Boolean(mealRecordOrPlan?.id && stateRef.current.meals.some((m) => m.id === mealRecordOrPlan.id));
      pushHistoryState("fix");
      if (isLoggedMeal) {
        const idx = Math.max(0, (mealRecordOrPlan.items || []).findIndex((it) => (it.item || it.dish || it.name) === (dish?.item || dish?.dish || dish?.name || dish)));
        setPhotoFlow({
          mode: "check",
          checkMode: "edit",
          source: "edit",
          mealType: mealRecordOrPlan.mealType || activeMealType,
          dayKey: mealRecordOrPlan.dayKey || selectedDayKey,
          photoUrl: "",
          foundItems: [],
          items: Array.isArray(mealRecordOrPlan.items) ? mealRecordOrPlan.items : [],
          loggedMeal: mealRecordOrPlan,
          initialSelectedIndex: typeof itemIndex === "number" ? itemIndex : idx,
          isPlanEdit: false
        });
        return;
      }
      const planItems = Array.isArray(activePlatePlan?.meals?.[activeMealType]) ? activePlatePlan.meals[activeMealType] : Array.isArray(mealRecordOrPlan?.items) ? mealRecordOrPlan.items : [];
      const normalizedPlanItems = planItems.map((it) => normalizeAnalyzedItem({ ...it, item: it.dish || it.item || it.name, count: it.quantity || it.count || 1 }, it.id || generateUuidV4()));
      setPhotoFlow({
        mode: "check",
        checkMode: "edit",
        source: "edit",
        mealType: activeMealType,
        dayKey: selectedDayKey,
        photoUrl: "",
        foundItems: [],
        items: normalizedPlanItems,
        loggedMeal: {
          id: `__plan__${selectedDayKey}__${activeMealType}`, mealType: activeMealType, dayKey: selectedDayKey,
          items: normalizedPlanItems
        },
        initialSelectedIndex: Math.max(0, Number(itemIndex) || 0),
        isPlanEdit: true,
        planDayKey: selectedDayKey
      });
    },
    [activeMealType, selectedDayKey, activePlatePlan]
  );

  const handleAtePlannedHome = useCallback(
    (mealType, plannedItems) => {
      if (selectedDayKey > todayKey) return;
      tapLockRef.current.run(() => {
        const slot = mealType || activeMealType;
        const latest = stateRef.current;
        const { messItems } = splitPlanMealAndExtras(
          latest.plansByDate?.[selectedDayKey] || null,
          slot,
          latest.canteen
        );
        const dayMealsNow = getMealsForLogicalDay(latest.meals, selectedDayKey);
        const planMessOnly = latest.plansByDate?.[selectedDayKey]
          ? {
              ...latest.plansByDate[selectedDayKey],
              meals: {
                ...(latest.plansByDate[selectedDayKey].meals || {}),
                [slot]: messItems
              },
              canteenAddOns: []
            }
          : null;
        let newMeal = buildAteAsPlannedMeal(planMessOnly, dayMealsNow, slot, new Date(), {
          allergies: latest.preferences?.allergies || [], dislikes: latest.preferences?.dislikes || [],
          diet: latest.profile?.diet || "nonveg", menu: latest.menu, canteen: latest.canteen
        });
        if (!newMeal && messItems.length > 0) {
          newMeal = {
            id: generateUuidV4(), mealType: slot, timestamp: Date.now(), dayKey: selectedDayKey,
            items: messItems.map((it) => normalizeAnalyzedItem({ ...it, item: it.dish || it.item || it.name, count: it.quantity || it.count || 1 }, generateUuidV4()))
          };
        } else if (!newMeal && Array.isArray(plannedItems) && plannedItems.length > 0) {
          newMeal = {
            id: generateUuidV4(), mealType: slot, timestamp: Date.now(), dayKey: selectedDayKey,
            items: plannedItems.map((it) => normalizeAnalyzedItem({ ...it, item: it.dish || it.item || it.name, count: it.quantity || it.count || 1 }, generateUuidV4()))
          };
        }
        if (!newMeal) return;
        appendMealWithNotice(newMeal, { offerUndo: false });
        computePostLogNudges(newMeal);
      });
    },
    [activeMealType, selectedDayKey, todayKey, appendMealWithNotice, computePostLogNudges]
  );

  const handleAcceptHomeNextBite = useCallback(
    (bite) => {
      if (bite?.suggestion) handleAddNextBestBite(bite.suggestion);
      else if (bite?.itemPayload && bite?.meal) handleUpdateMeal({ ...bite.meal, items: [...(bite.meal.items || []), bite.itemPayload] });
      setActiveAddBite(null);
    },
    [handleAddNextBestBite, handleUpdateMeal]
  );
  const handleDismissHomeNextBite = useCallback(() => {
    if (activeAddBite?.meal?.id) handleDismissNextBestBite(activeAddBite.meal.id);
    setActiveAddBite(null);
  }, [activeAddBite, handleDismissNextBestBite]);
  const handleAcceptHomeAdjust = useCallback(
    (adjustResult) => {
      const planToSave = adjustResult?.nextPlan || adjustResult?.updatedPlan;
      if (planToSave) handleSavePlanForDate(todayKey, planToSave);
      setActiveAdjust(null);
    },
    [todayKey, handleSavePlanForDate]
  );
  const handleUndoHomeAdjust = useCallback(() => {
    if (activeAdjust?.snapshotPlan) handleSavePlanForDate(todayKey, activeAdjust.snapshotPlan);
    setActiveAdjust(null);
  }, [activeAdjust, todayKey, handleSavePlanForDate]);

  // Agent navigation & handlers
  const navigateAgentPage = useCallback(
    (rawPage, extra = {}) => {
      setAgentFlow(null);
      setPhotoFlow(null);
      const nav = resolveAgentNavigation(rawPage, {
        selectedDayKey,
        todayKey,
        tomorrowKey,
        section: extra?.section,
        dayKey: extra?.dayKey,
        mealType: extra?.mealType
      });
      if (nav.mealType) {
        setActiveMealType(nav.mealType);
      }
      if (nav.kind === "overlay" && nav.page === "camera") { handleOpenCameraFlow(nav.mealType); return; }
      if (nav.kind === "overlay" && nav.page === "ask") {
        pushHistoryState("ask");
        setAgentFlow({ mode: "ask", initialText: "", transcript: "", batchKey: `ask-${Date.now()}`, resultData: null });
        return;
      }
      if (nav.kind === "reset") {
        if (nav.dayKey) setSelectedDayKey(nav.dayKey);
        resetToHome();
        return;
      }
      pushPage(nav.page, nav.params || {});
    },
    [handleOpenCameraFlow, pushPage, resetToHome, selectedDayKey, todayKey, tomorrowKey]
  );

  const handleUndoToastActionRef = useRef(null);
  handleUndoToastActionRef.current = handleUndoToastAction;

  const getAgentRuntime = useCallback(async () => {
    const rt = await loadAgentRuntime();
    if (!agentLockRef.current) agentLockRef.current = rt.createActionLock();
    if (!conversationMemoryRef.current) {
      conversationMemoryRef.current = rt.createConversationMemory({ maxTurns: 4 });
    }
    return rt;
  }, []);

  const buildAgentHandlers = useCallback(
    (runtime, overrides = {}) =>
      runtime.createAgentHandlers({
        stateRef, todayKey, tomorrowKey,
        screenDayKey: overrides.screenDayKey || screenDayKey,
        activeMealType: overrides.activeMealType || activeMealType,
        lastActionUndoRef,
        appendMealWithNotice, persistState, setActiveMealType, setSelectedDayKey,
        setActiveAddBite, setWaterToast, handleAtePlannedHome, handleLogFavourite,
        handleSameAsLastTime, handleUpdateMeal, handleAddWater, handleUndoWater,
        handleSaveFavourite, navigateAgentPage, handleSavePlanForDate,
        handleGenerateTomorrowPlan, handleGenerateTodayPlan,
        handleGeneratePlanForDate,
        handleSaveProfileFromYou,
        handleUpdatePreferences, handleRemoveFavourite,
        handleUpdatePlanMealItems, handleUpdateMenu, handleDeleteMeals,
        handleSetWaterMl, handleSkipMeal, handleSkipDay,
        handleUndoLastAction: () => {
          if (undoEntry) {
            handleUndoToastActionRef.current?.();
            return true;
          }
          if (typeof lastActionUndoRef.current === "function") {
            lastActionUndoRef.current();
            lastActionUndoRef.current = null;
            return true;
          }
          return false;
        },
        handleUpdateCanteen,
        onTargetChanged: (payload) => {
          setExternalTargetChange({ ...payload, timestamp: Date.now() });
          if (payload?.message) showTargetDiffNotice(payload.message);
        },
        onOpenMealDraft: handleOpenMealDraft,
        onUpdateMealDraftItem: handleUpdateMealDraftItem,
        onCancelDraftOpen: closePhotoFlow,
        onFinishMealDraft: handleFinishMealDraft,
        onDiscardMealDraft: handleDiscardMealDraft,
        isOffline
      }),
    [
      todayKey, tomorrowKey, screenDayKey, activeMealType, appendMealWithNotice, persistState,
      handleAtePlannedHome, handleLogFavourite, handleSameAsLastTime, handleUpdateMeal,
      handleAddWater, handleUndoWater, handleSaveFavourite, navigateAgentPage,
      handleSavePlanForDate, handleGenerateTomorrowPlan, handleGenerateTodayPlan,
      handleGeneratePlanForDate,
      handleSaveProfileFromYou, handleUpdatePreferences, handleRemoveFavourite,
      handleUpdatePlanMealItems, handleUpdateMenu, handleDeleteMeals,
      handleSetWaterMl, handleSkipMeal, handleSkipDay, handleUpdateCanteen,
      handleOpenMealDraft, handleUpdateMealDraftItem, closePhotoFlow, handleFinishMealDraft, handleDiscardMealDraft, isOffline, undoEntry, showTargetDiffNotice
    ]
  );

  const storeBatchUndo = useCallback(
    (token) => {
      if (!token) return;
      lastActionUndoRef.current = () => {
        if (token.kind === "batch" && Array.isArray(token.entries)) {
          for (const entry of token.entries) {
            if (typeof entry?.undo === "function") entry.undo();
            else if (typeof entry === "function") entry();
            else {
              loadUndo()
                .then(({ applyUndoEntry }) => persistState((prev) => applyUndoEntry(prev, entry)))
                .catch(() => {});
            }
          }
          return;
        }
        if (typeof token?.undo === "function") token.undo();
        else if (typeof token === "function") token();
      };
    },
    [persistState]
  );

  const buildAnswerContextForState = useCallback(
    (latest, cleanText) => ({
      dayMeals: getMealsForLogicalDay(latest.meals, todayKey),
      meals: latest.meals,
      targets: computeEffectiveTodayTargets(latest, todayKey),
      menu: latest.menu,
      menuDay: findMenuDayForDate(latest.menu, todayKey),
      activePlan: latest.plansByDate?.[todayKey] || null,
      canteenItems: Array.isArray(latest.canteen?.items) ? latest.canteen.items : [],
      diet: latest.profile?.diet || "nonveg",
      allergies: latest.preferences?.allergies || [],
      dislikes: latest.preferences?.dislikes || [],
      waterByDate: latest.waterByDate || {},
      todayKey,
      screenDayKey,
      now: new Date(),
      transcript: cleanText
    }),
    [todayKey, screenDayKey]
  );

  const processAgentResponse = useCallback(
    async (res, transcript, runtimeOverride = null, commandRun = null) => {
      const rt = runtimeOverride || (await getAgentRuntime());
      return rt.processAgentCommandResponse({
        response: res,
        transcript,
        stateRef,
        todayKey,
        tomorrowKey,
        screenDayKey,
        activeMealType,
        handlers: buildAgentHandlers(rt),
        lock: agentLockRef.current,
        signal: commandRun?.controller?.signal,
        isCancelled: commandRun?.isCancelled,
        onActionDone: commandRun?.recordDone,
        buildAnswerContext: buildAnswerContextForState,
        onGenerateTomorrowPlan: handleGenerateTomorrowPlan,
        onGenerateTodayPlan: handleGenerateTodayPlan,
        onStoreBatchUndo: storeBatchUndo,
        onSetBusy: setIsCommandBusy,
        onSetAgentFlow: setAgentFlow
      });
    },
    [getAgentRuntime, buildAgentHandlers, buildAnswerContextForState, todayKey, tomorrowKey, screenDayKey, activeMealType, handleGenerateTodayPlan, handleGenerateTomorrowPlan, storeBatchUndo]
  );

  const handleRecordDishMemory = useCallback(
    (nextMemory) => {
      if (!nextMemory || typeof nextMemory !== "object") return;
      persistState((prev) => ({
        ...prev,
        dishMemory: nextMemory
      }));
    },
    [persistState]
  );

  const handleOpenAsk = useCallback((initialText = "", extra = {}) => {
    audioRecorderRef.current?.cancel?.();
    setPhotoFlow(null);
    setCommandError("");
    setWorkingSteps([]);
    pushHistoryState("ask");
    loadAgentRuntime().catch(() => {});
    setAgentFlow({
      mode: "ask",
      initialText: String(initialText || ""),
      transcript: "",
      resultData: null,
      targetMealType: extra?.mealType || null,
      targetDayKey: extra?.dayKey || null,
      returnToDayKey: extra?.returnToDayKey || null
    });
  }, []);

  const handleCancelAgent = useCallback(() => {
    audioRecorderRef.current?.cancel?.();
    const run = activeCommandRunRef.current;
    if (run && typeof run.cancel === "function") {
      run.cancel();
    } else {
      commandAbortRef.current?.abort();
    }
    commandAbortRef.current = null;
    setIsCommandBusy(false);
    setWorkingSteps([]);
    setAgentFlow((prev) => ({
      ...(prev || {}),
      mode: "ask",
      initialText: prev?.initialText || "",
      transcript: prev?.transcript || prev?.initialText || "",
      resultData: {
        transcript: prev?.transcript || prev?.initialText || "",
        cancelledMessage: "Cancelled. Nothing was changed."
      }
    }));
  }, []);

  const handleSubmitAgentText = useCallback(
    async (text) => {
      const clean = String(text || "").trim();
      if (!clean) return;
      const rt = await getAgentRuntime();
      activeCommandRunRef.current?.controller?.abort();
      const controller = new AbortController();
      const run = rt.createCommandRunCancellation(controller);
      activeCommandRunRef.current = run;
      commandAbortRef.current = controller;
      setIsCommandBusy(true); setCommandError(""); setWorkingSteps([]);
      try {
        const latest = stateRef.current;
        const activeFlow = agentFlowRef.current;
        const effectiveMealSlot = activeFlow?.targetMealType || activeMealType;
        const effectiveDayKey = activeFlow?.targetDayKey || screenDayKey;
        const todayDraft = getActiveMealDraft(latest, todayKey);
        const draftMatchesDay = Boolean(todayDraft && effectiveDayKey === todayKey);
        const context = rt.buildCommandContextForState({
          latestState: latest,
          todayKey,
          activeMealType: effectiveMealSlot,
          currentPage,
          selectedDayKey: effectiveDayKey,
          hasDraft: draftMatchesDay,
          draftMealType: draftMatchesDay ? (todayDraft?.mealType || "") : ""
        });
        const hints = getMenuDishNames(latest.menu, effectiveDayKey || todayKey, effectiveMealSlot);
        const submitRes = await rt.submitAgentCommand({
          text: clean,
          hints,
          context,
          appState: {
            ...latest,
            todayKey,
            screenDayKey: effectiveDayKey,
            targets: computeEffectiveTodayTargets(latest, todayKey)
          },
          targets: computeEffectiveTodayTargets(latest, todayKey),
          memory: conversationMemoryRef.current,
          deviceId: latest.deviceId,
          signal: controller.signal,
          isCancelled: run.isCancelled,
          onActionDone: run.recordDone,
          isOffline,
          onStep: (label) => setWorkingSteps((prev) => (prev[prev.length - 1] === label ? prev : [...prev, label])),
          stateRef,
          todayKey,
          tomorrowKey,
          screenDayKey: effectiveDayKey,
          activeMealType: effectiveMealSlot,
          handlers: buildAgentHandlers(rt, { screenDayKey: effectiveDayKey, activeMealType: effectiveMealSlot }),
          lock: agentLockRef.current,
          buildAnswerContext: buildAnswerContextForState,
          onGenerateTomorrowPlan: handleGenerateTomorrowPlan,
          onGenerateTodayPlan: handleGenerateTodayPlan,
          onStoreBatchUndo: storeBatchUndo,
          onSetBusy: setIsCommandBusy,
          onSetAgentFlow: setAgentFlow
        });
        if (!run.isCancelled() && submitRes?.answeredQuestion?.memoryUpdate) {
          handleRecordDishMemory(submitRes.answeredQuestion.memoryUpdate);
        }
      } catch (err) {
        if (err?.name !== "AbortError" && !run.isCancelled()) {
          setAgentFlow({ mode: "ask", initialText: clean, transcript: clean, resultData: { error: formatUserErrorMessage(err, "Something went slow. Tapping still works.", { isOffline }) } });
        }
      } finally {
        if (commandAbortRef.current === controller) { commandAbortRef.current = null; setIsCommandBusy(false); setWorkingSteps([]); }
      }
    },
    [getAgentRuntime, isOffline, todayKey, tomorrowKey, screenDayKey, activeMealType, currentPage, buildAgentHandlers, buildAnswerContextForState, handleGenerateTodayPlan, handleGenerateTomorrowPlan, storeBatchUndo, handleRecordDishMemory]
  );

  const handleSubmitAgentAudio = useCallback(
    async (audioBlob) => {
      if (!audioBlob) return;
      if (isOffline) {
        setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: "You’re offline right now. Tapping still works." } });
        return;
      }
      activeCommandRunRef.current?.controller?.abort();
      const controller = new AbortController();
      commandAbortRef.current = controller;
      setIsCommandBusy(true); setCommandError(""); setWorkingSteps([]);
      let run = null;
      try {
        const rt = await getAgentRuntime();
        run = rt.createCommandRunCancellation(controller);
        activeCommandRunRef.current = run;
        const latest = stateRef.current;
        const todayDraft = getActiveMealDraft(latest, todayKey);
        const draftMatchesDay = Boolean(todayDraft && screenDayKey === todayKey);
        const context = rt.buildCommandContextForState({
          latestState: latest,
          todayKey,
          activeMealType,
          currentPage,
          selectedDayKey: screenDayKey,
          hasDraft: draftMatchesDay,
          draftMealType: draftMatchesDay ? (todayDraft?.mealType || "") : ""
        });
        const hints = getMenuDishNames(latest.menu, screenDayKey || todayKey, activeMealType);
        const loopRes = await rt.runAgentLoop({
          audioBlob,
          hints,
          context,
          appState: {
            ...latest,
            todayKey,
            screenDayKey,
            targets: computeEffectiveTodayTargets(latest, todayKey)
          },
          targets: computeEffectiveTodayTargets(latest, todayKey),
          memory: conversationMemoryRef.current,
          deviceId: latest.deviceId,
          signal: controller.signal,
          onStep: (label) => setWorkingSteps((prev) => (prev[prev.length - 1] === label ? prev : [...prev, label]))
        });
        if (!run.isCancelled() && !controller.signal.aborted) {
          if (loopRes?.status === "private") {
            setAgentFlow({ mode: "private", initialText: loopRes.transcript || "", transcript: loopRes.transcript || "", resultData: { transcript: loopRes.transcript || "", privateChange: loopRes.privateChange } });
          } else {
            await processAgentResponse(loopRes, loopRes?.transcript || "", rt, run);
          }
        }
      } catch (err) {
        if (err?.name !== "AbortError" && !run?.isCancelled()) {
          setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: formatUserErrorMessage(err, "Could not understand that recording. Tapping still works.", { isOffline }) } });
        }
      } finally {
        if (commandAbortRef.current === controller) { commandAbortRef.current = null; setIsCommandBusy(false); setWorkingSteps([]); }
      }
    },
    [getAgentRuntime, isOffline, todayKey, screenDayKey, activeMealType, currentPage, processAgentResponse]
  );

  const handleStartListening = useCallback(async () => {
    setPhotoFlow(null); setCommandError("");
    pushHistoryState("listening");
    setAgentFlow({ mode: "listening", initialText: "", transcript: "", resultData: null });
    try {
      const rt = await getAgentRuntime();
      const recorder = rt.createAudioRecorder({
        onAutoStop: (recorded) => { if (recorded?.blob) handleSubmitAgentAudio(recorded.blob); },
        onError: (err) => setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: formatUserErrorMessage(err, "Could not access microphone. You can type instead.", { isOffline }) } })
      });
      audioRecorderRef.current = recorder;
      await recorder.start();
    } catch (err) {
      setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: formatUserErrorMessage(err, "Could not access microphone. You can type instead.", { isOffline }) } });
    }
  }, [getAgentRuntime, handleSubmitAgentAudio]);

  const handleStopListening = useCallback(async () => {
    const recorder = audioRecorderRef.current;
    audioRecorderRef.current = null;
    if (!recorder) { setAgentFlow((prev) => (prev ? { ...prev, mode: "ask" } : null)); return; }
    try {
      const result = await recorder.stop();
      if (result?.blob) await handleSubmitAgentAudio(result.blob); else setAgentFlow(null);
    } catch (err) {
      setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: formatUserErrorMessage(err, "No audio captured. Try typing instead.", { isOffline }) } });
    }
  }, [handleSubmitAgentAudio]);

  const handleConfirmAgentAction = useCallback(
    async (action) => {
      if (!action) { setAgentFlow(null); return; }
      const rt = await getAgentRuntime();
      await rt.confirmAgentCommandAction({
        action,
        agentFlow,
        handlers: buildAgentHandlers(rt),
        lock: agentLockRef.current,
        onSetAgentFlow: setAgentFlow,
        onContinueText: (remainingText) => handleSubmitAgentText(remainingText)
      });
    },
    [getAgentRuntime, agentFlow, buildAgentHandlers, handleSubmitAgentText]
  );

  const handleSubmitCheckCommand = useCallback(
    async ({ text, mealType: draftSlot, items: draftItemsNow }) => {
      const clean = String(text || "").trim();
      const pf = photoFlowRef.current;
      if (!clean || !pf) return;
      if (isOffline) {
        setCheckCommandNotice("You’re offline right now. Tapping still works.");
        return;
      }
      setIsCommandBusy(true);
      setCheckCommandNotice("");
      try {
        const rt = await getAgentRuntime();
        const latest = stateRef.current;
        const draftDayKey = pf.targetDayKey || pf.dayKey || todayKey;
        const context = rt.buildCommandContextForState({
          latestState: latest,
          todayKey,
          activeMealType: draftSlot || pf.mealType || activeMealType,
          currentPage: "check",
          selectedDayKey: draftDayKey,
          hasDraft: true,
          draftMealType: draftSlot || pf.mealType || activeMealType
        });
        const res = await rt.applyDraftCommand({
          text: clean,
          draftMealType: draftSlot || pf.mealType || activeMealType,
          draftItems: Array.isArray(draftItemsNow) ? draftItemsNow : pf.items || [],
          draftDayKey,
          draftSource: pf.source || "photo",
          menuDishes: getMealMenuDishesForSlot(findMenuDayForDate(latest.menu, draftDayKey), draftSlot || pf.mealType || activeMealType),
          appState: latest,
          context,
          memory: conversationMemoryRef.current,
          deviceId: latest.deviceId,
          isOffline
        });
        if (res.answeredQuestion?.memoryUpdate) {
          handleRecordDishMemory(res.answeredQuestion.memoryUpdate);
        }
        if (res.discarded) {
          setCheckCommandNotice("");
          handleDiscardMealDraft();
          return;
        }
        const nextSlot = res.nextMealType || pf.mealType || activeMealType;
        const nextItems = Array.isArray(res.nextItems) ? res.nextItems : pf.items || [];
        const isDraftMode = pf.mode === "check" && pf.checkMode !== "edit" && !pf.isPlanEdit;
        setPhotoFlow((prev) =>
          prev
            ? { ...prev, mealType: nextSlot, items: nextItems }
            : null
        );
        if (isDraftMode && draftDayKey === todayKey) {
          persistState((prev) => ({
            ...prev,
            mealDraft:
              nextItems.length > 0
                ? {
                    id: pf.draftId || prev.mealDraft?.id || generateUuidV4(),
                    mealType: nextSlot,
                    dayKey: draftDayKey,
                    source: pf.source || "photo",
                    items: nextItems,
                    createdAt: prev.mealDraft?.createdAt || Date.now()
                  }
                : null
          }));
        }
        if (res.statusMessage) {
          setCheckCommandNotice(res.statusMessage);
        }
        if (res.finished && nextItems.length > 0) {
          const dedupeKey = pf.requestId || pf.draftId;
          if (dedupeKey && !claimPhotoLogOnce(loggedPhotoRequestIdsRef.current, dedupeKey)) {
            closePhotoFlow();
            resetToHome();
            return;
          }
          const now = Date.now();
          const newMeal = {
            id: generateUuidV4(),
            mealType: nextSlot,
            timestamp: now,
            dayKey: draftDayKey,
            items: nextItems
          };
          const pending = photoMergeRef.current?.makePendingPostLogCheck(pf, newMeal, draftEditsRef.current) || null;
          if (pending) pendingPostLogCheckRef.current = pending;
          appendMealWithNotice(newMeal, { offerUndo: false });
          if (draftDayKey === todayKey) {
            persistState((prev) => ({ ...prev, mealDraft: null }));
          }
          setActiveMealType(nextSlot);
          showMealLoggedToast(newMeal.id, nextSlot);
          closePhotoFlow({ keepAnalysisRunning: Boolean(pending) });
          resetToHome();
        }
      } catch (err) {
        setCheckCommandNotice(formatUserErrorMessage(err, "Couldn't do that. Try saying it another way.", { isOffline }));
      } finally {
        setIsCommandBusy(false);
      }
    },
    [getAgentRuntime, isOffline, todayKey, activeMealType, persistState, handleDiscardMealDraft, appendMealWithNotice, showMealLoggedToast, closePhotoFlow, resetToHome]
  );

  const handleUndoAgentAction = useCallback(() => {
    if (typeof lastActionUndoRef.current === "function") {
      lastActionUndoRef.current();
      lastActionUndoRef.current = null;
    }
    setAgentFlow(null);
  }, []);

  const agentAppContext = useMemo(
    () => ({
      meals: appState.meals, plansByDate: appState.plansByDate, menu: appState.menu,
      canteen: appState.canteen, canteenItems: Array.isArray(appState.canteen?.items) ? appState.canteen.items : [],
      todayKey, tomorrowKey, screenDayKey, profile: appState.profile, targets: effectiveTodayTargets,
      preferences: safePreferences, activeMealType
    }),
    [appState.meals, appState.plansByDate, appState.menu, appState.canteen, todayKey, tomorrowKey, screenDayKey, appState.profile, effectiveTodayTargets, safePreferences, activeMealType]
  );
  const currentTrayItems = useMemo(() => {
    const mealLogs = (activeDayMeals || []).filter((m) => m.mealType === activeMealType);
    if (mealLogs.length > 0) return mealLogs.flatMap((m) => m.items || []);
    return Array.isArray(activePlatePlan?.meals?.[activeMealType]) ? activePlatePlan.meals[activeMealType] : [];
  }, [activeDayMeals, activeMealType, activePlatePlan]);

  const currentCanteenExtras = useMemo(
    () => splitPlanMealAndExtras(activePlatePlan, activeMealType, appState.canteen).canteenExtras,
    [activePlatePlan, activeMealType, appState.canteen]
  );
  const sameAsLastCandidate = useMemo(
    () => findSameAsYesterdayCandidate(appState.meals, activeMealType, selectedDayKey),
    [appState.meals, activeMealType, selectedDayKey]
  );

  if (onboardingActive) {
    return (
      <div className="pc-app-root">
        <Suspense fallback={<OverlayLoadingFallback />}>
          <FirstTimeFlow
            initialStep={onboardingInitialStep}
            initialProfile={appState.profile}
            initialPreferences={safePreferences}
            initialMenu={appState.menu}
            deviceId={appState.deviceId}
            onConfirmAdult={() => persistState((prev) => ({ ...prev, ageConfirmed: true }))}
            onMenuSaved={handleUpdateMenu}
            onComplete={({ profile, preferences, menu }) => {
              if (menu) handleUpdateMenu(menu);
              applyProfileAndPrefsUpdate({ nextProfile: profile || null, nextPrefs: preferences || safePreferences, extraState: { ageConfirmed: true, setupDismissed: true } });
              setOnboardingActive(false);
              setScreenStack([{ page: "home" }]);
            }}
            onSkipMenu={() => {}}
            onSkipAll={({ preferences, menu }) => {
              if (menu) handleUpdateMenu(menu);
              persistState((prev) => ({ ...prev, ageConfirmed: true, setupDismissed: true, preferences: preferences || prev.preferences || { allergies: [], dislikes: [] } }));
              setOnboardingActive(false);
              setScreenStack([{ page: "home" }]);
            }}
          />
        </Suspense>
      </div>
    );
  }

  let activeContent = null;
  if (photoFlow) {
    const isDraftCheck = photoFlow.mode === "check" && photoFlow.checkMode !== "edit" && !photoFlow.isPlanEdit;
    const flowDayKey = photoFlow.targetDayKey || photoFlow.dayKey || todayKey;
    const flowMenuDay = findMenuDayForDate(appState.menu, flowDayKey);
    const flowMealMenuDishes = getMealMenuDishesForSlot(flowMenuDay, photoFlow.mealType || activeMealType);
    activeContent = (
      <LazyBoundary onRetry={() => lastPhotoFile && handleSelectPhotoFlowFile(lastPhotoFile, { isRetry: true })} onBack={closePhotoFlow}>
      <Suspense fallback={<OverlayLoadingFallback />}>
      <PhotoFlow
        mode={photoFlow.mode}
        checkMode={photoFlow.checkMode}
        source={photoFlow.source || "photo"}
        mealType={photoFlow.mealType || activeMealType}
        targetDayKey={flowDayKey}
        todayKey={todayKey}
        menuDay={flowMenuDay}
        currentMealMenuDishes={flowMealMenuDishes}
        allergies={safePreferences.allergies}
        dislikes={safePreferences.dislikes}
        diet={appState.profile?.diet || "nonveg"}
        favourites={safeFavourites}
        rememberedProducts={appState.rememberedProducts || []}
        recentOutsideFoods={appState.recentOutsideFoods || []}
        dishMemory={appState.dishMemory || { prep: {}, photoNames: {} }}
        onRememberProduct={handleRememberProduct}
        onRecordOutsideFood={handleRecordOutsideFood}
        onRecordDishMemory={handleRecordDishMemory}
        onTypeInstead={({ mealType: camMeal, dayKey: camDay }) => {
          const returnDay = photoFlow.returnToDayKey || null;
          closePhotoFlow();
          handleOpenAsk("", {
            mealType: camMeal || photoFlow.mealType || activeMealType,
            dayKey: camDay || flowDayKey,
            returnToDayKey: returnDay
          });
        }}
        onResolveProduct={async (params) => {
          const { resolveProduct } = await importWithReload(() => import("./lib/productsClient.js"));
          return resolveProduct({ ...params, deviceId: appState.deviceId });
        }}
        onPacketPhoto={async (params) => {
          const { uploadPacketPhoto } = await importWithReload(() => import("./lib/productsClient.js"));
          return uploadPacketPhoto({ ...params, deviceId: appState.deviceId });
        }}
        noFoodFound={Boolean(photoFlow.noFoodFound)}
        isWrongFile={Boolean(photoFlow.isWrongFile)}
        photoUrl={photoFlow.photoUrl}
        foundItems={photoFlow.foundItems || []}
        items={photoFlow.items}
        checkingStatus={photoFlow.checkingStatus || ""}
        menuDishes={todayMenuDishes}
        loggedMeal={photoFlow.loggedMeal}
        dayTotals={activeDayTotals}
        targets={homeTargets}
        deviceId={appState.deviceId}
        isOffline={isOffline}
        initialSelectedIndex={photoFlow.initialSelectedIndex}
        onSelectFile={handleSelectPhotoFlowFile}
        onChooseAnother={() => {
          setAnalyzeError("");
          setPhotoFlow((prev) => (prev ? { ...prev, mode: "camera", noFoodFound: false, isWrongFile: false } : null));
        }}
        onChangeMealType={(nextMealType) =>
          setPhotoFlow((prev) => (prev ? { ...prev, mealType: nextMealType } : null))
        }
        onDeleteMeal={(mealId) => {
          if (mealId) handleDeleteMeal(mealId);
          closePhotoFlow();
        }}
        onRemoveLastDish={async (mealId) => {
          if (!mealId) return;
          const { applyMealItemsUpdate } = await loadUndo();
          const applied = applyMealItemsUpdate(stateRef.current.meals, mealId, []);
          persistState((prev) => ({ ...prev, meals: applied.nextMeals }));
          if (applied.undoEntry) showUndoToast(applied.undoEntry);
          closePhotoFlow();
        }}
        onCancel={closePhotoFlow}
        onBack={() => {
          if (isDraftCheck) {
            const hasItems = Array.isArray(photoFlow.items) && photoFlow.items.length > 0;
            if (!hasItems) {
              if (flowDayKey === todayKey) {
                handleDiscardMealDraft();
              } else {
                closePhotoFlow();
              }
            } else {
              closePhotoFlow({ keepDraftPhoto: photoFlow.source === "photo" && flowDayKey === todayKey });
            }
            return;
          }
          closePhotoFlow();
        }}
        onChangeDraft={({ mealType: nextMealType, items: nextItems, edit }) => {
          photoMergeRef.current?.recordDraftEdit(draftEditsRef.current, photoFlow.requestId, edit);
          setPhotoFlow((prev) => (prev ? { ...prev, mealType: nextMealType, items: nextItems } : null));
          if (isDraftCheck && flowDayKey === todayKey) {
            persistState((prev) => ({
              ...prev,
              mealDraft:
                Array.isArray(nextItems) && nextItems.length > 0
                  ? {
                      id: photoFlow.draftId || prev.mealDraft?.id || generateUuidV4(),
                      requestId: photoFlow.requestId || prev.mealDraft?.requestId || "",
                      mealType: nextMealType || photoFlow.mealType || activeMealType,
                      dayKey: photoFlow.dayKey || todayKey,
                      source: photoFlow.source || "photo",
                      items: nextItems,
                      createdAt: prev.mealDraft?.createdAt || Date.now()
                    }
                  : null
            }));
          }
        }}
        onSubmit={({ mealType: finalMealType, items: finalItems }) => {
          const chosenMeal = finalMealType || photoFlow.mealType || activeMealType;
          const cleanItems = Array.isArray(finalItems) ? finalItems : [];
          if (photoFlow.isPlanEdit) {
            handleUpdatePlanMealItems(photoFlow.planDayKey, chosenMeal, cleanItems);
            closePhotoFlow();
            return;
          }
          if ((photoFlow.checkMode === "edit" || photoFlow.mode === "fix") && photoFlow.loggedMeal?.id) {
            if (cleanItems.length === 0) {
              handleDeleteMeal(photoFlow.loggedMeal.id);
            } else {
              handleUpdateMeal({ ...photoFlow.loggedMeal, mealType: chosenMeal, items: cleanItems });
            }
            closePhotoFlow();
            return;
          }
          if (cleanItems.length === 0) return;
          const dedupeKey = photoFlow.requestId || photoFlow.draftId;
          if (dedupeKey && !claimPhotoLogOnce(loggedPhotoRequestIdsRef.current, dedupeKey)) {
            closePhotoFlow();
            resetToHome();
            return;
          }
          const now = Date.now();
          const newMeal = {
            id: generateUuidV4(),
            mealType: chosenMeal,
            timestamp: now,
            dayKey: photoFlow.targetDayKey || photoFlow.dayKey || todayKey,
            items: cleanItems
          };
          const pending = photoMergeRef.current?.makePendingPostLogCheck(photoFlow, newMeal, draftEditsRef.current) || null;
          if (pending) pendingPostLogCheckRef.current = pending;
          const returnDay = photoFlow.returnToDayKey || null;
          const isTodayFlow = (photoFlow.targetDayKey || photoFlow.dayKey || todayKey) === todayKey;
          appendMealWithNotice(newMeal, { offerUndo: false });
          if (isTodayFlow) {
            persistState((prev) => ({ ...prev, mealDraft: null }));
          }
          setActiveMealType(chosenMeal);
          lastActionUndoRef.current = () => {
            persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => m.id !== newMeal.id) }));
            setActiveAddBite(null);
          };
          setActiveAddBite(null);
          showMealLoggedToast(newMeal.id, chosenMeal);
          closePhotoFlow({ keepAnalysisRunning: Boolean(pending) });
          if (returnDay && returnDay !== todayKey) {
            setSelectedDayKey(returnDay);
            setScreenStack([{ page: "home" }, { page: "day", params: { dayKey: returnDay } }]);
          } else {
            resetToHome();
          }
        }}
        onSecondary={() => {
          if (isDraftCheck && photoFlow.source === "photo") {
            const retakeMealType = photoFlow.mealType || activeMealType;
            const retakeDayKey = photoFlow.targetDayKey || photoFlow.dayKey || todayKey;
            const retakeReturnDayKey = photoFlow.returnToDayKey || null;
            if (retakeDayKey === todayKey) {
              persistState((prev) => ({ ...prev, mealDraft: null }));
              revokePhotoFlowUrl();
            }
            setPhotoFlow({
              mode: "camera",
              mealType: retakeMealType,
              dayKey: retakeDayKey,
              targetDayKey: retakeDayKey,
              returnToDayKey: retakeReturnDayKey,
              noFoodFound: false,
              isWrongFile: false,
              photoUrl: "",
              foundItems: [],
              loggedMeal: null,
              initialSelectedIndex: 0
            });
            return;
          }
          if (isDraftCheck) {
            if (flowDayKey === todayKey) {
              handleDiscardMealDraft();
            } else {
              closePhotoFlow();
            }
            return;
          }
          closePhotoFlow();
        }}
        onUndo={() => { if (!photoFlow.isPlanEdit && photoFlow.loggedMeal?.id) handleDeleteMeal(photoFlow.loggedMeal.id); closePhotoFlow(); }}
        onUpdateMeal={(mealId, updatedItems) => {
          if (photoFlow.isPlanEdit) {
            handleUpdatePlanMealItems(photoFlow.planDayKey, photoFlow.mealType, updatedItems);
            setPhotoFlow((prev) => (prev ? { ...prev, loggedMeal: { ...prev.loggedMeal, items: updatedItems } } : null));
            return;
          }
          const target = stateRef.current.meals.find((m) => m.id === mealId) || photoFlow.loggedMeal;
          if (!target) return;
          const nextMeal = { ...target, items: updatedItems };
          handleUpdateMeal(nextMeal);
          setPhotoFlow((prev) => (prev ? { ...prev, loggedMeal: nextMeal } : null));
        }}
        onRemoveItem={(mealId, itemIndex) => {
          const nextItems = (photoFlow.loggedMeal?.items || []).filter((_, idx) => idx !== itemIndex);
          if (photoFlow.isPlanEdit) {
            handleUpdatePlanMealItems(photoFlow.planDayKey, photoFlow.mealType, nextItems);
            setPhotoFlow((prev) => (prev ? { ...prev, loggedMeal: { ...prev.loggedMeal, items: nextItems } } : null));
            return;
          }
          const target = stateRef.current.meals.find((m) => m.id === mealId) || photoFlow.loggedMeal;
          if (!target) return;
          const nextMeal = { ...target, items: nextItems };
          handleUpdateMeal(nextMeal);
          setPhotoFlow((prev) => (prev ? { ...prev, loggedMeal: nextMeal } : null));
        }}
        onSaveFavourite={(meal) => meal && handleSaveFavourite({ id: generateUuidV4(), name: `${meal.mealType || activeMealType} meal`, mealType: meal.mealType || activeMealType, items: meal.items || [] })}
        canSaveFavourite={safeFavourites.length < MAX_FAVOURITES}
        onDone={closePhotoFlow}
        onOpenAskForFix={(prefill) => { closePhotoFlow(); handleOpenAsk(prefill || ""); }}
        onSubmitCommand={handleSubmitCheckCommand}
        isCommandBusy={isCommandBusy}
        commandNotice={checkCommandNotice}
        errorMessage={analyzeError}
        onRetry={() => lastPhotoFile && handleSelectPhotoFlowFile(lastPhotoFile, { isRetry: true })}
      />
      </Suspense>
      </LazyBoundary>
    );
  } else if (agentFlow) {
    activeContent = (
      <LazyBoundary onBack={() => setAgentFlow(null)}>
      <Suspense fallback={<OverlayLoadingFallback />}>
      <AgentFlow
        mode={agentFlow.mode} initialText={agentFlow.initialText} transcript={agentFlow.transcript}
        menuDay={activePlateMenuDay} resultData={agentFlow.resultData} appContext={agentAppContext}
        isBusy={isCommandBusy} isOffline={isOffline} isSignedIn={Boolean(accountUser)}
        workingSteps={workingSteps}
        onCancel={handleCancelAgent}
        onClose={() => {
          audioRecorderRef.current?.cancel?.();
          if (isCommandBusy) {
            activeCommandRunRef.current?.cancel?.();
          } else {
            commandAbortRef.current?.abort();
          }
          activeCommandRunRef.current = null;
          setAgentFlow(null);
        }}
        onSubmitText={handleSubmitAgentText} onSubmitAudio={handleSubmitAgentAudio}
        onConfirmAction={handleConfirmAgentAction} onDeclineAction={() => setAgentFlow(null)}
        onUndoAction={handleUndoAgentAction}
        onPickClarifyOption={async (option) => {
          if (option && typeof option === "object" && option.action) {
            const rt = await getAgentRuntime();
            const pickBatchKey = `pick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const cleanText = String(option.label || option.value || agentFlow?.transcript || "").trim();
            const outcome = await rt.executeAgentActions([option.action], buildAgentHandlers(rt), {
              lock: agentLockRef.current,
              batchKey: pickBatchKey,
              stateContext: { todayKey, screenDayKey, activeMealType, transcript: cleanText }
            });
            const next = rt.resolveAgentOutcomeScreen(outcome);
            if (next.action === "dismiss") {
              setAgentFlow(null);
            } else if (next.action === "answer") {
              const latest = stateRef.current;
              const answerData = rt.buildCodeAnswer(next.answerAction, {
                dayMeals: getMealsForLogicalDay(latest.meals, todayKey),
                meals: latest.meals,
                targets: computeEffectiveTodayTargets(latest, todayKey),
                menu: latest.menu,
                menuDay: findMenuDayForDate(latest.menu, todayKey),
                activePlan: latest.plansByDate?.[todayKey] || null,
                canteenItems: Array.isArray(latest.canteen?.items) ? latest.canteen.items : [],
                diet: latest.profile?.diet || "nonveg",
                allergies: latest.preferences?.allergies || [],
                dislikes: latest.preferences?.dislikes || [],
                waterByDate: latest.waterByDate || {},
                todayKey,
                now: new Date(),
                transcript: cleanText
              });
              setAgentFlow({ mode: "advice", initialText: cleanText, transcript: cleanText, batchKey: pickBatchKey, resultData: { transcript: cleanText, answerData, pendingAction: next.pendingAction || null } });
            } else if (next.action === "show") {
              setAgentFlow({
                mode: next.mode,
                initialText: cleanText,
                transcript: cleanText,
                batchKey: pickBatchKey,
                resultData: {
                  transcript: cleanText,
                  doneActions: next.doneActions || [],
                  pendingAction: next.pendingAction || null,
                  rejectedActions: next.rejectedActions || [],
                  clarify: next.clarify || null,
                  answerData: next.answerData || null
                }
              });
            }
            return;
          }
          const text = typeof option === "string" ? option : option?.label || option?.value || "";
          if (text) handleSubmitAgentText(text);
        }}
        onOpenPage={navigateAgentPage}
        onOpenTray={() => { setAgentFlow(null); pushPage("tray"); }}
        onOpenCamera={() => handleOpenCameraFlow(activeMealType)}
        onOpenAsk={() => handleOpenAsk("")}
        onStartListening={handleStartListening} onStopListening={handleStopListening}
        onFixDish={(dish, meal, index) => { setAgentFlow(null); handleOpenFixDish(dish, meal, index); }}
        onRetry={() => { if (agentFlow.initialText) handleSubmitAgentText(agentFlow.initialText); }}
      />
      </Suspense>
      </LazyBoundary>
    );
  } else {
    activeContent = (
      <LazyBoundary onBack={resetToHome}>
      <AppRouter
        currentRoute={currentRoute} appState={appState} selectedDayKey={selectedDayKey}
        todayKey={todayKey} tomorrowKey={tomorrowKey} activeMealType={activeMealType}
        targetsResult={targetsResult} homeTargets={homeTargets} safePreferences={safePreferences}
        safeFavourites={safeFavourites} safeWaterByDate={safeWaterByDate}
        activeDayMeals={activeDayMeals}
        activeDayTotals={activeDayTotals} activePlatePlan={activePlatePlan} activePlateMenuDay={activePlateMenuDay}
        messReportCard={null} currentTrayItems={currentTrayItems}
        accountUser={accountUser} syncStatus={syncStatus} lastSyncedAt={lastSyncedAt} isOffline={isOffline}
        syncConflict={syncConflict} onResolveSyncConflict={handleResolveSyncConflict}
        externalTargetChange={externalTargetChange}
        menuPlanNeedsRefresh={menuPlanNeedsRefresh}
        canteenExtras={currentCanteenExtras} onAddCanteenExtra={handleAddCanteenExtra}
        skippedMealsForSelectedDay={appState.skippedMealsByDate?.[selectedDayKey] || {}}
        onSkipMeal={handleSkipMeal} onUndoSkipMeal={handleUndoSkipMeal}
        sameAsLastCandidate={sameAsLastCandidate} onRepeatLastMeal={handleSameAsLastTime}
        onBackToToday={() => { setSelectedDayKey(todayKey); resetToHome(); }}
        onChangeTomorrowPlan={() => { setSelectedDayKey(tomorrowKey); handleOpenAsk("Change tomorrow's plan"); }}
        isGeneratingToday={isGeneratingToday} isGeneratingTomorrow={isGeneratingTomorrow}
        todayPlanError={todayPlanError} tomorrowError={tomorrowError} isCommandBusy={isCommandBusy}
        isAnalyzing={isAnalyzing} stageMessage={stageMessage} commandBusyLabel={commandBusyLabel}
        commandError={commandError} analyzeError={analyzeError} activeAddBite={activeAddBite}
        activeAdjust={activeAdjust} waterToast={waterToast}
        activeMealDraft={activeMealDraft} mealLoggedToast={mealLoggedToast}
        todayWaterMl={todayWaterMl} todayWaterGoalMl={todayWaterGoalMl}
        pushPage={pushPage} popOne={popOne}
        resetToHome={resetToHome} navigateAgentPage={navigateAgentPage} setActiveMealType={setActiveMealType}
        setSelectedDayKey={setSelectedDayKey} setActiveAddBite={setActiveAddBite} setWaterToast={setWaterToast}
        setMealLoggedToast={setMealLoggedToast}
        setCommandError={setCommandError} setAnalyzeError={setAnalyzeError} handleOpenAsk={handleOpenAsk}
        handleStartListening={handleStartListening} handleOpenCameraFlow={handleOpenCameraFlow}
        handleOpenFixDish={handleOpenFixDish} handleEditLoggedMeal={handleEditLoggedMeal}
        handleFinishMealDraft={handleFinishMealDraft} handleDiscardMealDraft={handleDiscardMealDraft}
        handleUndoMealLoggedToast={handleUndoMealLoggedToast}
        handleAtePlannedHome={handleAtePlannedHome}
        handleDeleteMeal={handleDeleteMeal} handleAcceptHomeNextBite={handleAcceptHomeNextBite}
        handleDismissHomeNextBite={handleDismissHomeNextBite} handleAcceptHomeAdjust={handleAcceptHomeAdjust}
        handleUndoHomeAdjust={handleUndoHomeAdjust} handleUpdatePlanMealItems={handleUpdatePlanMealItems}
        handleGenerateTodayPlan={handleGenerateTodayPlan} handleGenerateTomorrowPlan={handleGenerateTomorrowPlan}
        handleGeneratePlanForDate={handleGeneratePlanForDate}
        handleAddWaterGlass={handleAddWaterGlass} handleRemoveWaterGlass={handleRemoveWaterGlass}
        handleSetWaterMl={handleSetWaterMl}
        handleUndoWater={handleUndoWater}
        handleUpdateMenu={handleUpdateMenu} handleSaveProfileFromYou={handleSaveProfileFromYou}
        handleUpdatePreferences={handleUpdatePreferences} handleLogFavourite={handleLogFavourite}
        handleRenameFavourite={handleRenameFavourite} handleRemoveFavourite={handleRemoveFavourite}
        handleUpdateCanteen={handleUpdateCanteen} handleAuthSuccess={handleAuthSuccess}
        handleSyncNow={handleSyncNow} handleLogout={handleLogout} handleDeleteAllData={handleDeleteAllData}
        photoNameCorrection={photoNameCorrection}
        onAcceptPhotoNameCorrection={handleAcceptPhotoNameCorrection}
        onDismissPhotoNameCorrection={() => setPhotoNameCorrection(null)}
        recentOutsideFoods={appState.recentOutsideFoods || []}
        onStartOutsideLog={handleStartOutsideLog}
      />
      </LazyBoundary>
    );
  }

  return (
    <div className="pc-app-root">
      <StorageNoticeBar
        message={storageNotice || targetNotice}
        onDismiss={() => {
          if (storageNotice) setStorageNotice("");
          else setTargetNotice("");
        }}
      />
      {syncConflict && currentPage !== "account" ? (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 120,
            background: "rgba(255, 255, 255, 0.96)",
            overflowY: "auto",
            padding: "20px 16px"
          }}
        >
          <Suspense fallback={<OverlayLoadingFallback />}>
            <SyncConflictPrompt
              localSummary={syncConflict.localSummary}
              cloudSummary={syncConflict.cloudSummary}
              busy={syncConflictBusy}
              onResolve={handleResolveSyncConflict}
            />
          </Suspense>
        </div>
      ) : null}
      {activeContent}
      <UndoToastBar undoEntry={undoEntry} onUndo={handleUndoToastAction} onDismiss={handleDismissUndo} />
    </div>
  );
}
