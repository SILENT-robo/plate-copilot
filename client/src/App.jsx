import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AgentFlow,
  buildCodeAnswer,
  buildTimeAwareSuggestions,
  confirmPendingAction,
  createActionLock,
  executeAgentActions,
  interceptPrivateCommand,
  needsPlanBeforeSwap,
  resolveAgentOutcomeScreen
} from "./agent/index.js";
import {
  buildCommandContextForState,
  computeEffectiveTodayTargets,
  createAgentHandlers
} from "./app/agentHandlers.js";
import { AppRouter, StorageNoticeBar, UndoToastBar } from "./app/AppRouter.jsx";
import {
  clampFuturePlans,
  getInitialOnboardingFlag,
  getInitialOnboardingStep,
  pushHistoryState,
  resolveAgentNavigation
} from "./app/navigation.js";
import { enforcePlanLimits, pickInitialMealType } from "./home/index.js";
import {
  fetchAccountState,
  fetchMe,
  logoutAccount,
  saveAccountState
} from "./lib/accountClient.js";
import { normalizeAllergies, normalizeDislikes } from "./lib/allergens.js";
import { analyzePlatePhoto } from "./lib/analyzeClient.js";
import { createAudioRecorder } from "./lib/audioRecorder.js";
import {
  computeDailyCalorieBalance,
  getWorkoutsForDay
} from "./lib/calorieBalance.js";
import { sendVoiceOrTextCommand } from "./lib/commandClient.js";
import {
  getDefaultMealType,
  getLogicalDayKey,
  getMealLabel,
  shiftDayKey
} from "./lib/dayBoundary.js";
import {
  filterPlanForPreferences,
  reconcilePlansForPreferences
} from "./lib/dietFilter.js";
import { mergeImportedWorkouts } from "./lib/hevyImport.js";
import { preparePhotoForUpload } from "./lib/imageResize.js";
import { computeMessReportCard } from "./lib/messReportCard.js";
import { computeNextBestBite } from "./lib/nextBestBite.js";
import {
  calculateMealTotals,
  normalizeAnalyzedItem
} from "./lib/nutrition.js";
import { adjustRemainingPlan, detectMealDeviation } from "./lib/planAdjust.js";
import {
  findMenuDayForDate,
  generateDayPlan,
  getMenuDishNames
} from "./lib/planClient.js";
import {
  buildAteAsPlannedMeal,
  buildMealFromFavourite,
  cloneMealForDay,
  countMealsOfTypeForDay,
  createTapLock,
  findSameAsLastTimeCandidate,
  formatMealLoggedStatus,
  MAX_FAVOURITES
} from "./lib/quickLog.js";
import { createStorage, getActiveMealDraft, getMealsForLogicalDay } from "./lib/storage.js";
import { computeTargets } from "./lib/targets.js";
import { deleteMealWithUndo, restoreMealFromUndo, UNDO_WINDOW_MS } from "./lib/undo.js";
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
import { FirstTimeFlow } from "./onboarding/index.js";
import { PhotoFlow } from "./photo/index.js";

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
  const [activeMealType, setActiveMealType] = useState(() => getDefaultMealType(new Date()));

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
  const [commandError, setCommandError] = useState("");
  const commandAbortRef = useRef(null);
  const agentLockRef = useRef(null);
  if (!agentLockRef.current) agentLockRef.current = createActionLock();
  const audioRecorderRef = useRef(null);
  const hasPickedInitialMealRef = useRef(false);
  const photoFlowUrlRef = useRef("");
  const lastActionUndoRef = useRef(null);

  // Account & GCS cloud sync state
  const [accountUser, setAccountUser] = useState(null);
  const [syncStatus, setSyncStatus] = useState("idle");
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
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
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    setIsAnalyzing(false);
    setStageMessage("");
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

  useEffect(() => {
    if (hasPickedInitialMealRef.current) return;
    hasPickedInitialMealRef.current = true;
    const initMeals = getMealsForLogicalDay(stateRef.current.meals, getLogicalDayKey(new Date()));
    setActiveMealType(pickInitialMealType(initMeals, new Date()));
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

  const safePreferences = useMemo(
    () => appState.preferences || { allergies: [], dislikes: [] },
    [appState.preferences]
  );
  const safeFavourites = useMemo(
    () => (Array.isArray(appState.favourites) ? appState.favourites : []),
    [appState.favourites]
  );
  const safeWaterByDate = useMemo(() => appState.waterByDate || {}, [appState.waterByDate]);
  const safeWeightLog = useMemo(
    () => (Array.isArray(appState.weightLog) ? appState.weightLog : []),
    [appState.weightLog]
  );
  const safeNotesByDate = useMemo(() => appState.notesByDate || {}, [appState.notesByDate]);
  const safeWorkoutLogs = useMemo(
    () => (Array.isArray(appState.workoutLogs) ? appState.workoutLogs : []),
    [appState.workoutLogs]
  );

  // Account & cloud sync
  const runCloudSync = useCallback(async (stateToSync) => {
    setSyncStatus("syncing");
    try {
      const result = await saveAccountState(stateToSync);
      setLastSyncedAt(result?.updatedAt || Date.now());
      setSyncStatus("synced");
    } catch {
      setSyncStatus("error");
    }
  }, []);

  const hydrateFromCloud = useCallback(async () => {
    try {
      const cloud = await fetchAccountState();
      if (cloud?.state && typeof cloud.state === "object") {
        const localMeals = Array.isArray(stateRef.current.meals) ? stateRef.current.meals.length : 0;
        const localWorkouts = Array.isArray(stateRef.current.workoutLogs) ? stateRef.current.workoutLogs.length : 0;
        const hasLocal = Boolean(stateRef.current.profile) || localMeals > 0 || localWorkouts > 0;
        const cloudMeals = Array.isArray(cloud.state.meals) ? cloud.state.meals.length : 0;
        const cloudWorkouts = Array.isArray(cloud.state.workoutLogs) ? cloud.state.workoutLogs.length : 0;
        const hasCloud = Boolean(cloud.state.profile) || cloudMeals > 0 || cloudWorkouts > 0;

        if (hasCloud && !hasLocal) {
          hydratingCloudRef.current = true;
          persistState(() => ({ ...stateRef.current, ...cloud.state, ageConfirmed: true }));
          setOnboardingActive(false);
          setLastSyncedAt(cloud.updatedAt || Date.now());
          setSyncStatus("synced");
          window.setTimeout(() => { hydratingCloudRef.current = false; }, 50);
          return;
        }
        setLastSyncedAt(cloud.updatedAt || Date.now());
      }
      await runCloudSync(stateRef.current);
    } catch {
      setSyncStatus("error");
    }
  }, [persistState, runCloudSync]);

  useEffect(() => {
    let active = true;
    fetchMe()
      .then((res) => {
        if (!active || !res?.user) return;
        setAccountUser(res.user);
        hydrateFromCloud();
      })
      .catch(() => {});
    return () => { active = false; };
  }, [hydrateFromCloud]);

  useEffect(() => {
    if (!accountUser || hydratingCloudRef.current) return undefined;
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => runCloudSync(stateRef.current), 1200);
    return () => { if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current); };
  }, [accountUser, appState, runCloudSync]);

  const handleAuthSuccess = async (user) => {
    if (!user) return;
    setAccountUser(user);
    await hydrateFromCloud();
  };

  const handleLogout = async () => {
    try { await logoutAccount(); } catch {}
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    setAccountUser(null);
    setSyncStatus("idle");
    setLastSyncedAt(null);
  };

  const handleSyncNow = () => {
    if (accountUser) runCloudSync(stateRef.current);
  };

  // Workouts (raise today's food budget via calorieBalance)
  const handleSaveWorkoutLog = useCallback(
    (workoutLog) => {
      if (!workoutLog) return;
      persistState((prev) => ({
        ...prev,
        workoutLogs: [workoutLog, ...(Array.isArray(prev.workoutLogs) ? prev.workoutLogs : [])].slice(0, 365)
      }));
      showUndoToast({
        kind: "added-workout",
        workoutId: workoutLog.id,
        message: `${workoutLog.name || "Workout"} logged · ${workoutLog.estimatedKcalBurned || 0}\u00A0kcal`
      });
    },
    [persistState, showUndoToast]
  );

  const handleMergeWorkoutLogs = useCallback(
    (incomingLogs) => {
      const prevLogs = Array.isArray(stateRef.current.workoutLogs) ? stateRef.current.workoutLogs : [];
      const { merged, addedCount, skippedCount } = mergeImportedWorkouts(prevLogs, incomingLogs);
      if (addedCount > 0) persistState((prev) => ({ ...prev, workoutLogs: merged }));
      return { addedCount, skippedCount };
    },
    [persistState]
  );

  const handleDeleteWorkoutLog = useCallback(
    (workoutId) => {
      if (!workoutId) return;
      persistState((prev) => ({
        ...prev,
        workoutLogs: (Array.isArray(prev.workoutLogs) ? prev.workoutLogs : []).filter((w) => w && w.id !== workoutId)
      }));
    },
    [persistState]
  );

  const todayMealsForBalance = useMemo(
    () => getMealsForLogicalDay(appState.meals, todayKey),
    [appState.meals, todayKey]
  );
  const todayWorkoutsForBalance = useMemo(
    () => getWorkoutsForDay(safeWorkoutLogs, todayKey),
    [safeWorkoutLogs, todayKey]
  );
  const todayCalorieBalance = useMemo(
    () =>
      computeDailyCalorieBalance({
        targetsResult: targetsResult?.valid ? targetsResult : null,
        dayMeals: todayMealsForBalance,
        dayWorkouts: todayWorkoutsForBalance,
        profile: appState.profile
      }),
    [targetsResult, todayMealsForBalance, todayWorkoutsForBalance, appState.profile]
  );

  const effectiveTodayTargets = useMemo(() => {
    if (!targetsResult?.valid) return null;
    if (todayCalorieBalance.workoutBurnKcal > 0 && todayCalorieBalance.effectiveIntakeBudgetKcal > 0) {
      return {
        ...targetsResult,
        kcal: todayCalorieBalance.effectiveIntakeBudgetKcal,
        baseKcal: targetsResult.kcal,
        workoutBurnKcal: todayCalorieBalance.workoutBurnKcal
      };
    }
    return targetsResult;
  }, [targetsResult, todayCalorieBalance]);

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
          const filtered = filterPlanForPreferences(rawPlan, {
            allergies: (cur.preferences || activePrefs).allergies || [],
            dislikes: (cur.preferences || activePrefs).dislikes || [],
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
          setError(err?.message || fallbackErrorMessage);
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

  const handleSaveProfileFromYou = useCallback(
    (profile) => applyProfileAndPrefsUpdate({ nextProfile: profile, extraState: { setupDismissed: true } }),
    [applyProfileAndPrefsUpdate]
  );
  const handleUpdatePreferences = useCallback(
    (nextPrefs) =>
      applyProfileAndPrefsUpdate({
        nextPrefs: { allergies: normalizeAllergies(nextPrefs?.allergies), dislikes: normalizeDislikes(nextPrefs?.dislikes) }
      }),
    [applyProfileAndPrefsUpdate]
  );
  const handleUpdateMenu = useCallback((menu) => persistState((prev) => ({ ...prev, menu })), [persistState]);
  const handleUpdateCanteen = useCallback((canteen) => persistState((prev) => ({ ...prev, canteen })), [persistState]);

  // Meals, water, weight, notes, favourites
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
    },
    [persistState, showUndoToast]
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
    (mealId) => {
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

  const handleUndoToastAction = () => {
    if (!undoEntry) return;
    if (undoTimerRef.current) { window.clearTimeout(undoTimerRef.current); undoTimerRef.current = null; }
    const entry = undoEntry;
    setUndoEntry(null);
    if (entry.kind === "added" && entry.meal?.id) {
      persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => m.id !== entry.meal.id) }));
      return;
    }
    if (entry.kind === "added-workout" && entry.workoutId) {
      persistState((prev) => ({ ...prev, workoutLogs: (prev.workoutLogs || []).filter((w) => w && w.id !== entry.workoutId) }));
      return;
    }
    if (entry.kind === "deleted-multi" && Array.isArray(entry.meals)) {
      persistState((prev) => {
        const existingIds = new Set(prev.meals.map((m) => m.id));
        return { ...prev, meals: [...entry.meals.filter((m) => m && !existingIds.has(m.id)), ...prev.meals] };
      });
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
  const handleSaveWeight = useCallback(
    (dayKey, weightKg) => {
      const entry = { id: generateUuidV4(), dateKey: dayKey || todayKey, weightKg, timestamp: Date.now() };
      persistState((prev) => ({ ...prev, weightLog: [entry, ...(Array.isArray(prev.weightLog) ? prev.weightLog : [])] }));
    },
    [persistState, todayKey]
  );
  const handleSaveNote = useCallback(
    (dayKey, noteText) => {
      const key = dayKey || todayKey;
      persistState((prev) => {
        const nextNotes = { ...(prev.notesByDate || {}) };
        const trimmed = String(noteText || "").trim();
        if (trimmed) nextNotes[key] = trimmed; else delete nextNotes[key];
        return { ...prev, notesByDate: nextNotes };
      });
    },
    [persistState, todayKey]
  );
  const handleSaveFavourite = useCallback(
    (favourite) => {
      if (!favourite) return;
      persistState((prev) => {
        const cur = Array.isArray(prev.favourites) ? prev.favourites : [];
        return cur.length >= MAX_FAVOURITES ? prev : { ...prev, favourites: [favourite, ...cur] };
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
    (favId) => persistState((prev) => ({ ...prev, favourites: (prev.favourites || []).filter((f) => f && f.id !== favId) })),
    [persistState]
  );
  const handleLogFavourite = useCallback(
    (fav, mealTypeOverride) => {
      tapLockRef.current.run(() => {
        const cloned = buildMealFromFavourite(fav, mealTypeOverride, new Date());
        if (cloned) appendMealWithNotice(cloned, { offerUndo: true });
      });
    },
    [appendMealWithNotice]
  );
  const handleSameAsLastTime = useCallback(
    (mealType, sourceMealOverride) => {
      tapLockRef.current.run(() => {
        const candidate = sourceMealOverride || findSameAsLastTimeCandidate(stateRef.current.meals, mealType, todayKey)?.meal || null;
        const cloned = cloneMealForDay(candidate, mealType, new Date());
        if (cloned) appendMealWithNotice(cloned, { offerUndo: true });
      });
    },
    [appendMealWithNotice, todayKey]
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

  const handleDeleteAllData = useCallback(() => {
    analyzeAbortRef.current?.abort();
    todayAbortRef.current?.abort();
    tomorrowAbortRef.current?.abort();
    commandAbortRef.current?.abort();
    audioRecorderRef.current?.cancel?.();
    revokePhotoFlowUrl();
    setTodayPlanError(""); setTomorrowError("");
    setIsGeneratingToday(false); setIsGeneratingTomorrow(false);
    setLastPhotoFile(null); setAnalyzeError(""); setIsAnalyzing(false);
    setUndoEntry(null); setLastWaterDelta(null); setDismissedNextBestBiteIds([]);
    setActiveAddBite(null); setActiveAdjust(null); setWaterToast(null); setMealLoggedToast(null);
    setPhotoFlow(null); setAgentFlow(null);
    const fresh = storage.clearState();
    stateRef.current = fresh;
    setAppState(fresh);
    setScreenStack([{ page: "home" }]);
    setOnboardingInitialStep("welcome");
    setOnboardingActive(true);
  }, [storage, revokePhotoFlowUrl]);

  // Photo flow & post-log nudges
  const handleOpenCameraFlow = useCallback(
    (mealTypeOverride) => {
      setAgentFlow(null);
      setAnalyzeError("");
      pushHistoryState("camera");
      setPhotoFlow({
        mode: "camera",
        mealType: mealTypeOverride || activeMealType || getDefaultMealType(new Date()),
        photoUrl: "", foundItems: [], loggedMeal: null, initialSelectedIndex: 0
      });
    },
    [activeMealType]
  );

  const buildNextBiteForMeal = useCallback(
    (meal) => {
      if (!meal) return null;
      const latest = stateRef.current;
      const activeTargets = latest.profile ? computeTargets(latest.profile) : null;
      if (!activeTargets?.valid || !latest.menu) return null;
      const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
      const dayMealsForCalc = mealsNow.some((m) => m.id === meal.id) ? mealsNow : [meal, ...mealsNow];
      const proteinGap = Math.max(0, activeTargets.protein - calculateMealTotals(dayMealsForCalc.flatMap((m) => m.items || [])).protein);
      if (proteinGap < 5) return null;
      const nb = computeNextBestBite({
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
    (loggedMeal) => {
      if (!loggedMeal) return;
      const latest = stateRef.current;
      const activeTargets = latest.profile ? computeTargets(latest.profile) : null;
      if (!activeTargets?.valid || (loggedMeal.dayKey || todayKey) !== todayKey) {
        setActiveAddBite(null); return;
      }
      const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
      const allMeals = mealsNow.some((m) => m.id === loggedMeal.id) ? mealsNow : [loggedMeal, ...mealsNow];
      const proteinGap = Math.max(0, activeTargets.protein - calculateMealTotals(allMeals.flatMap((m) => m.items || [])).protein);
      const bite = buildNextBiteForMeal(loggedMeal);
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
    },
    [todayKey, buildNextBiteForMeal]
  );

  const handleSelectPhotoFlowFile = useCallback(
    async (file) => {
      if (!file) return;
      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const chosenMealType = photoFlowRef.current?.mealType || activeMealType || getDefaultMealType(new Date());
      const hints = getMenuDishNames(stateRef.current.menu, todayKey, chosenMealType);
      revokePhotoFlowUrl();
      const objectUrl = URL.createObjectURL(file);
      photoFlowUrlRef.current = objectUrl;
      setLastPhotoFile(file); setAnalyzeError(""); setIsAnalyzing(true); setStageMessage("Finding the food");
      setPhotoFlow({ mode: "reading", mealType: chosenMealType, photoUrl: objectUrl, foundItems: [], loggedMeal: null, initialSelectedIndex: 0 });
      try {
        const prepared = await preparePhotoForUpload(file);
        if (controller.signal.aborted) return;
        const result = await analyzePlatePhoto({
          blob: prepared.blob, filename: prepared.filename,
          deviceId: stateRef.current.deviceId, hints, signal: controller.signal,
          onStage: (evt) => {
            if (evt?.message) setStageMessage(evt.message);
            if (Array.isArray(evt?.foundItems)) {
              setPhotoFlow((prev) => (prev && prev.mode === "reading" ? { ...prev, foundItems: evt.foundItems } : prev));
            }
          }
        });
        if (controller.signal.aborted) return;
        const now = new Date();
        const rawItems = Array.isArray(result.items) ? result.items : [];
        const draftItems = rawItems.map((item, idx) => {
          const norm = normalizeAnalyzedItem(item, generateUuidV4());
          const extra = {};
          if (rawItems[idx]?.labelPos) extra.labelPos = rawItems[idx].labelPos;
          if (Array.isArray(rawItems[idx]?.labelPositions)) extra.labelPositions = rawItems[idx].labelPositions;
          if (Array.isArray(rawItems[idx]?.box_2d)) extra.box_2d = rawItems[idx].box_2d;
          if (Array.isArray(rawItems[idx]?.boxes_2d)) extra.boxes_2d = rawItems[idx].boxes_2d;
          return Object.keys(extra).length > 0 ? { ...norm, ...extra } : norm;
        });
        const draft = {
          id: generateUuidV4(),
          mealType: chosenMealType,
          dayKey: todayKey,
          source: "photo",
          items: draftItems,
          createdAt: now.getTime()
        };
        persistState((prev) => ({ ...prev, mealDraft: draft }));
        setPhotoFlow({
          mode: "check",
          checkMode: "draft",
          source: "photo",
          mealType: chosenMealType,
          dayKey: todayKey,
          draftId: draft.id,
          photoUrl: objectUrl,
          foundItems: rawItems,
          items: draftItems,
          loggedMeal: null,
          initialSelectedIndex: 0
        });
        setLastPhotoFile(null);
      } catch (err) {
        if (err?.name === "AbortError" || controller.signal.aborted) return;
        setAnalyzeError(err?.message || "Could not analyze this photo. Please try again.");
        setPhotoFlow((prev) => (prev ? { ...prev, mode: "reading" } : null));
      } finally {
        if (analyzeAbortRef.current === controller) { analyzeAbortRef.current = null; setIsAnalyzing(false); setStageMessage(""); }
      }
    },
    [activeMealType, todayKey, revokePhotoFlowUrl, persistState]
  );

  const activeMealDraft = useMemo(() => getActiveMealDraft(appState, todayKey), [appState, todayKey]);
  const todayWaterMl = useMemo(() => getWaterForDay(safeWaterByDate, todayKey), [safeWaterByDate, todayKey]);
  const todayWaterGoalMl = useMemo(() => getWaterGoalForDay(safeWaterByDate, todayKey), [safeWaterByDate, todayKey]);
  const todayMenuDishes = useMemo(() => getMenuDishNames(appState.menu, todayKey), [appState.menu, todayKey]);

  useEffect(() => {
    if (appState.mealDraft && appState.mealDraft.dayKey && appState.mealDraft.dayKey !== todayKey) {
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
    ({ mealType, dayKey, source = "text", items = [] }) => {
      const resolvedMealType = mealType || activeMealType || getDefaultMealType(new Date());
      const resolvedDayKey = dayKey || todayKey;
      const draft = {
        id: generateUuidV4(),
        mealType: resolvedMealType,
        dayKey: resolvedDayKey,
        source,
        items: Array.isArray(items) ? items : [],
        createdAt: Date.now()
      };
      setAgentFlow(null);
      revokePhotoFlowUrl();
      persistState((prev) => ({ ...prev, mealDraft: draft }));
      pushHistoryState("check");
      setPhotoFlow({
        mode: "check",
        checkMode: "draft",
        source,
        mealType: resolvedMealType,
        dayKey: resolvedDayKey,
        draftId: draft.id,
        photoUrl: "",
        foundItems: [],
        items: draft.items,
        loggedMeal: null,
        initialSelectedIndex: 0
      });
    },
    [activeMealType, todayKey, persistState, revokePhotoFlowUrl]
  );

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
      tapLockRef.current.run(() => {
        const slot = mealType || activeMealType;
        const latest = stateRef.current;
        const dayMealsNow = getMealsForLogicalDay(latest.meals, selectedDayKey);
        let newMeal = buildAteAsPlannedMeal(latest.plansByDate?.[selectedDayKey] || null, dayMealsNow, slot, new Date(), {
          allergies: latest.preferences?.allergies || [], dislikes: latest.preferences?.dislikes || [],
          diet: latest.profile?.diet || "nonveg", menu: latest.menu, canteen: latest.canteen
        });
        if (!newMeal && Array.isArray(plannedItems) && plannedItems.length > 0) {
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
    [activeMealType, selectedDayKey, appendMealWithNotice, computePostLogNudges]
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
    (rawPage) => {
      setAgentFlow(null);
      setPhotoFlow(null);
      const nav = resolveAgentNavigation(rawPage, { selectedDayKey, todayKey, tomorrowKey });
      if (nav.kind === "overlay" && nav.page === "camera") { handleOpenCameraFlow(); return; }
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

  const buildAgentHandlers = useCallback(
    () =>
      createAgentHandlers({
        stateRef, todayKey, tomorrowKey, activeMealType, lastActionUndoRef,
        appendMealWithNotice, persistState, setActiveMealType, setSelectedDayKey,
        setActiveAddBite, setWaterToast, handleAtePlannedHome, handleLogFavourite,
        handleSameAsLastTime, handleUpdateMeal, handleAddWater, handleUndoWater,
        handleSaveWorkoutLog, handleDeleteWorkoutLog, handleSaveFavourite,
        handleSaveNote, navigateAgentPage, handleSavePlanForDate,
        handleGenerateTomorrowPlan, handleGenerateTodayPlan, handleSaveProfileFromYou,
        handleUpdatePreferences, handleSaveWeight, handleRemoveFavourite,
        handleUpdatePlanMealItems, handleUpdateMenu, handleDeleteMeals,
        onOpenMealDraft: handleOpenMealDraft
      }),
    [
      todayKey, tomorrowKey, activeMealType, appendMealWithNotice, persistState,
      handleAtePlannedHome, handleLogFavourite, handleSameAsLastTime, handleUpdateMeal,
      handleAddWater, handleUndoWater, handleSaveWorkoutLog, handleDeleteWorkoutLog,
      handleSaveFavourite, handleSaveNote, navigateAgentPage, handleSavePlanForDate,
      handleGenerateTomorrowPlan, handleGenerateTodayPlan, handleSaveProfileFromYou,
      handleUpdatePreferences, handleSaveWeight, handleRemoveFavourite,
      handleUpdatePlanMealItems, handleUpdateMenu, handleDeleteMeals, handleOpenMealDraft
    ]
  );

  const processAgentResponse = useCallback(
    async (res, transcript) => {
      const cleanTranscript = String(res?.transcript || transcript || "").trim();
      const batchKey = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const transcriptPrivacy = interceptPrivateCommand(cleanTranscript);
      if (transcriptPrivacy?.matched) {
        setAgentFlow({ mode: "private", initialText: cleanTranscript, transcript: cleanTranscript, batchKey, resultData: { transcript: cleanTranscript, privateChange: transcriptPrivacy } });
        return;
      }
      if (res?.clarify) {
        setAgentFlow({ mode: "which", initialText: cleanTranscript, transcript: cleanTranscript, batchKey, resultData: { transcript: cleanTranscript, clarify: res.clarify } });
        return;
      }
      if (res?.cantDo) {
        setAgentFlow({ mode: "cantdo", initialText: cleanTranscript, transcript: cleanTranscript, batchKey, resultData: { transcript: cleanTranscript, cantDo: res.cantDo } });
        return;
      }
      const actions =
        Array.isArray(res?.actions) && res.actions.length > 0 ? res.actions
          : res?.intent === "log_meal" && Array.isArray(res?.items) ? [{ id: "legacy-1", type: "log_meal", tier: "do", args: { day: res.day, mealType: res.mealType, items: res.items }, nutrition: { items: res.items, totals: res.totals } }]
          : res?.intent === "swap_plan" ? [{ id: "legacy-1", type: "swap_dish", tier: "confirm", args: { day: res.day, mealType: res.mealType, fromDish: res.fromDish, toDish: res.toDish } }]
          : res?.intent === "delete_meal" ? [{ id: "legacy-1", type: "delete_meal", tier: "delete", args: { day: res.day, mealType: res.mealType } }]
          : [];
      if (actions.length === 0) {
        setAgentFlow({ mode: "cantdo", initialText: cleanTranscript, transcript: cleanTranscript, batchKey, resultData: { transcript: cleanTranscript, cantDo: { category: "unknown" } } });
        return;
      }
      const applyResolvedOutcome = async (outcome, cleanText, bKey) => {
        const next = resolveAgentOutcomeScreen(outcome);
        if (next.action === "dismiss") {
          setAgentFlow(null);
          return;
        }
        if (next.action === "answer") {
          const latest = stateRef.current;
          const answerData = buildCodeAnswer(next.answerAction, {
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
          setAgentFlow({
            mode: "advice",
            initialText: cleanText,
            transcript: cleanText,
            batchKey: bKey,
            resultData: {
              transcript: cleanText,
              answerData,
              pendingAction: next.pendingAction || null
            }
          });
          return;
        }
        if (next.mode === "change" && next.pendingAction?.type === "swap_dish") {
          const latest = stateRef.current;
          const planNeed = needsPlanBeforeSwap(next.pendingAction, latest.plansByDate, {
            todayKey,
            tomorrowKey
          });
          if (planNeed?.needed && findMenuDayForDate(latest.menu, planNeed.dayKey)) {
            setIsCommandBusy(true);
            try {
              const generated =
                planNeed.day === "tomorrow"
                  ? await handleGenerateTomorrowPlan()
                  : await handleGenerateTodayPlan();
              if (!generated) {
                setAgentFlow({
                  mode: "advice",
                  initialText: cleanText,
                  transcript: cleanText,
                  batchKey: bKey,
                  resultData: {
                    transcript: cleanText,
                    answerData: {
                      type: "swap_dish",
                      heading: `No ${planNeed.day} plan yet.`,
                      sections: [],
                      copy: `Could not make ${planNeed.day === "tomorrow" ? "tomorrow’s" : "today’s"} plan right now. Open ${planNeed.day === "tomorrow" ? "Tomorrow" : "Today"} and try again.`,
                      primaryButton: null,
                      secondaryButton: { label: "Back" }
                    }
                  }
                });
                return;
              }
            } finally {
              setIsCommandBusy(false);
            }
          }
        }
        if (next.mode === "logged") {
          setAgentFlow({
            mode: "logged",
            initialText: cleanText,
            transcript: cleanText,
            batchKey: bKey,
            resultData: {
              transcript: cleanText,
              doneActions: next.doneActions || [],
              pendingAction: next.pendingAction || null,
              rejectedActions: next.rejectedActions || []
            }
          });
          return;
        }
        if (next.mode === "delete") {
          setAgentFlow({
            mode: "delete",
            initialText: cleanText,
            transcript: cleanText,
            batchKey: bKey,
            resultData: {
              transcript: cleanText,
              pendingAction: next.pendingAction,
              doneActions: next.doneActions || [],
              rejectedActions: next.rejectedActions || []
            }
          });
          return;
        }
        if (next.mode === "change") {
          setAgentFlow({
            mode: "change",
            initialText: cleanText,
            transcript: cleanText,
            batchKey: bKey,
            resultData: {
              transcript: cleanText,
              pendingAction: next.pendingAction,
              doneActions: next.doneActions || [],
              rejectedActions: next.rejectedActions || []
            }
          });
          return;
        }
        if (next.mode === "which") {
          setAgentFlow({
            mode: "which",
            initialText: cleanText,
            transcript: cleanText,
            batchKey: bKey,
            resultData: {
              transcript: cleanText,
              clarify: next.clarify,
              rejectedActions: next.rejectedActions || []
            }
          });
          return;
        }
        if (next.mode === "advice") {
          setAgentFlow({
            mode: "advice",
            initialText: cleanText,
            transcript: cleanText,
            batchKey: bKey,
            resultData: {
              transcript: cleanText,
              answerData: next.answerData,
              doneActions: next.doneActions || [],
              pendingAction: next.pendingAction || null,
              rejectedActions: next.rejectedActions || []
            }
          });
        }
      };

      const outcome = await executeAgentActions(actions, buildAgentHandlers(), {
        lock: agentLockRef.current,
        batchKey,
        stateContext: { todayKey, activeMealType, transcript: cleanTranscript }
      });
      if (Array.isArray(outcome?.doneActions) && outcome.doneActions.some((d) => d?.result?.openedDraft)) {
        setAgentFlow(null);
        return;
      }
      await applyResolvedOutcome(outcome, cleanTranscript, batchKey);
    },
    [buildAgentHandlers, todayKey, tomorrowKey, activeMealType, handleGenerateTodayPlan, handleGenerateTomorrowPlan]
  );

  const handleOpenAsk = useCallback((initialText = "") => {
    audioRecorderRef.current?.cancel?.();
    setPhotoFlow(null);
    setCommandError("");
    pushHistoryState("ask");
    setAgentFlow({ mode: "ask", initialText: String(initialText || ""), transcript: "", resultData: null });
  }, []);

  const handleSubmitAgentText = useCallback(
    async (text) => {
      const clean = String(text || "").trim();
      if (!clean) return;
      const privacy = interceptPrivateCommand(clean);
      if (privacy?.matched) {
        setAgentFlow({ mode: "private", initialText: clean, transcript: clean, resultData: { transcript: clean, privateChange: privacy } });
        return;
      }
      if (isOffline) {
        setAgentFlow({ mode: "ask", initialText: clean, transcript: clean, resultData: { error: "You’re offline right now. Tapping still works." } });
        return;
      }
      commandAbortRef.current?.abort();
      const controller = new AbortController();
      commandAbortRef.current = controller;
      setIsCommandBusy(true); setCommandError("");
      try {
        const latest = stateRef.current;
        const context = buildCommandContextForState({ latestState: latest, todayKey, activeMealType });
        const hints = getMenuDishNames(latest.menu, todayKey, activeMealType);
        const res = await sendVoiceOrTextCommand({ text: clean, hints, context, deviceId: latest.deviceId, signal: controller.signal });
        if (!controller.signal.aborted) await processAgentResponse(res, clean);
      } catch (err) {
        if (err?.name !== "AbortError") {
          setAgentFlow({ mode: "ask", initialText: clean, transcript: clean, resultData: { error: err?.message || "Something went slow. Tapping still works." } });
        }
      } finally {
        if (commandAbortRef.current === controller) { commandAbortRef.current = null; setIsCommandBusy(false); }
      }
    },
    [isOffline, todayKey, activeMealType, processAgentResponse]
  );

  const handleSubmitAgentAudio = useCallback(
    async (audioBlob) => {
      if (!audioBlob) return;
      if (isOffline) {
        setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: "You’re offline right now. Tapping still works." } });
        return;
      }
      commandAbortRef.current?.abort();
      const controller = new AbortController();
      commandAbortRef.current = controller;
      setIsCommandBusy(true); setCommandError("");
      try {
        const latest = stateRef.current;
        const context = buildCommandContextForState({ latestState: latest, todayKey, activeMealType });
        const hints = getMenuDishNames(latest.menu, todayKey, activeMealType);
        const res = await sendVoiceOrTextCommand({ audioBlob, hints, context, deviceId: latest.deviceId, signal: controller.signal });
        if (!controller.signal.aborted) await processAgentResponse(res, res?.transcript || "");
      } catch (err) {
        if (err?.name !== "AbortError") {
          setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: err?.message || "Could not understand that recording. Tapping still works." } });
        }
      } finally {
        if (commandAbortRef.current === controller) { commandAbortRef.current = null; setIsCommandBusy(false); }
      }
    },
    [isOffline, todayKey, activeMealType, processAgentResponse]
  );

  const handleStartListening = useCallback(async () => {
    setPhotoFlow(null); setCommandError("");
    pushHistoryState("listening");
    setAgentFlow({ mode: "listening", initialText: "", transcript: "", resultData: null });
    try {
      const recorder = createAudioRecorder({
        onAutoStop: (recorded) => { if (recorded?.blob) handleSubmitAgentAudio(recorded.blob); },
        onError: (err) => setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: err?.message || "Could not access microphone. You can type instead." } })
      });
      audioRecorderRef.current = recorder;
      await recorder.start();
    } catch (err) {
      setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: err?.message || "Could not access microphone. You can type instead." } });
    }
  }, [handleSubmitAgentAudio]);

  const handleStopListening = useCallback(async () => {
    const recorder = audioRecorderRef.current;
    audioRecorderRef.current = null;
    if (!recorder) { setAgentFlow((prev) => (prev ? { ...prev, mode: "ask" } : null)); return; }
    try {
      const result = await recorder.stop();
      if (result?.blob) await handleSubmitAgentAudio(result.blob); else setAgentFlow(null);
    } catch (err) {
      setAgentFlow({ mode: "ask", initialText: "", transcript: "", resultData: { error: err?.message || "No audio captured. Try typing instead." } });
    }
  }, [handleSubmitAgentAudio]);

  const handleConfirmAgentAction = useCallback(
    async (action) => {
      if (!action) { setAgentFlow(null); return; }
      const confirmResult = await confirmPendingAction(action, buildAgentHandlers(), {
        lock: agentLockRef.current, batchKey: agentFlow?.batchKey || `confirm-${Date.now()}`
      });
      if (!confirmResult.ok && !confirmResult.skipped) {
        setAgentFlow((prev) => (prev ? { ...prev, resultData: { ...(prev.resultData || {}), error: confirmResult.reason || "Could not apply that change." } } : null));
        return;
      }
      setAgentFlow(null);
    },
    [agentFlow?.batchKey, buildAgentHandlers]
  );

  const handleUndoAgentAction = useCallback(() => {
    if (typeof lastActionUndoRef.current === "function") {
      lastActionUndoRef.current();
      lastActionUndoRef.current = null;
    }
    setAgentFlow(null);
  }, []);

  const agentSuggestions = useMemo(() => buildTimeAwareSuggestions(activePlateMenuDay, new Date()), [activePlateMenuDay]);
  const agentAppContext = useMemo(
    () => ({
      meals: appState.meals, plansByDate: appState.plansByDate, menu: appState.menu,
      canteen: appState.canteen, canteenItems: Array.isArray(appState.canteen?.items) ? appState.canteen.items : [],
      todayKey, tomorrowKey, profile: appState.profile, targets: effectiveTodayTargets,
      preferences: safePreferences, activeMealType
    }),
    [appState.meals, appState.plansByDate, appState.menu, appState.canteen, todayKey, tomorrowKey, appState.profile, effectiveTodayTargets, safePreferences, activeMealType]
  );
  const messReportCard = useMemo(
    () => computeMessReportCard({ meals: appState.meals, menu: appState.menu, targets: targetsResult?.valid ? targetsResult : null, profile: appState.profile, preferences: safePreferences, todayKey }),
    [appState.meals, appState.menu, targetsResult, appState.profile, safePreferences, todayKey]
  );
  const currentTrayItems = useMemo(() => {
    const mealLogs = (activeDayMeals || []).filter((m) => m.mealType === activeMealType);
    if (mealLogs.length > 0) return mealLogs.flatMap((m) => m.items || []);
    return Array.isArray(activePlatePlan?.meals?.[activeMealType]) ? activePlatePlan.meals[activeMealType] : [];
  }, [activeDayMeals, activeMealType, activePlatePlan]);
  const latestWeightKg = useMemo(() => {
    if (safeWeightLog.length === 0) return appState.profile?.weightKg || 65;
    return [...safeWeightLog].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0]?.weightKg || appState.profile?.weightKg || 65;
  }, [safeWeightLog, appState.profile?.weightKg]);

  if (onboardingActive) {
    return (
      <div className="pc-app-root">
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
      </div>
    );
  }

  let activeContent = null;
  if (photoFlow) {
    const isDraftCheck = photoFlow.mode === "check" && photoFlow.checkMode !== "edit" && !photoFlow.isPlanEdit;
    activeContent = (
      <PhotoFlow
        mode={photoFlow.mode}
        checkMode={photoFlow.checkMode}
        source={photoFlow.source || "photo"}
        mealType={photoFlow.mealType || activeMealType}
        photoUrl={photoFlow.photoUrl}
        foundItems={photoFlow.foundItems || []}
        items={photoFlow.items}
        menuDishes={todayMenuDishes}
        loggedMeal={photoFlow.loggedMeal}
        dayTotals={activeDayTotals}
        targets={homeTargets}
        deviceId={appState.deviceId}
        isOffline={isOffline}
        initialSelectedIndex={photoFlow.initialSelectedIndex}
        onSelectFile={handleSelectPhotoFlowFile}
        onCancel={closePhotoFlow}
        onBack={() => {
          if (isDraftCheck) {
            const hasItems = Array.isArray(photoFlow.items) && photoFlow.items.length > 0;
            if (!hasItems) {
              handleDiscardMealDraft();
            } else {
              closePhotoFlow({ keepDraftPhoto: photoFlow.source === "photo" });
            }
            return;
          }
          closePhotoFlow();
        }}
        onChangeDraft={({ mealType: nextMealType, items: nextItems }) => {
          setPhotoFlow((prev) => (prev ? { ...prev, mealType: nextMealType, items: nextItems } : null));
          if (isDraftCheck) {
            persistState((prev) => ({
              ...prev,
              mealDraft:
                Array.isArray(nextItems) && nextItems.length > 0
                  ? {
                      id: photoFlow.draftId || prev.mealDraft?.id || generateUuidV4(),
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
          const now = Date.now();
          const newMeal = {
            id: generateUuidV4(),
            mealType: chosenMeal,
            timestamp: now,
            dayKey: photoFlow.dayKey || todayKey,
            items: cleanItems
          };
          appendMealWithNotice(newMeal, { offerUndo: false });
          persistState((prev) => ({ ...prev, mealDraft: null }));
          setActiveMealType(chosenMeal);
          lastActionUndoRef.current = () => {
            persistState((prev) => ({ ...prev, meals: prev.meals.filter((m) => m.id !== newMeal.id) }));
            setActiveAddBite(null);
          };
          setActiveAddBite(null);
          showMealLoggedToast(newMeal.id, chosenMeal);
          closePhotoFlow();
          resetToHome();
        }}
        onSecondary={() => {
          if (isDraftCheck && photoFlow.source === "photo") {
            const retakeMealType = photoFlow.mealType || activeMealType;
            persistState((prev) => ({ ...prev, mealDraft: null }));
            revokePhotoFlowUrl();
            setPhotoFlow({
              mode: "camera",
              mealType: retakeMealType,
              photoUrl: "",
              foundItems: [],
              loggedMeal: null,
              initialSelectedIndex: 0
            });
            return;
          }
          if (isDraftCheck) {
            handleDiscardMealDraft();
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
        errorMessage={analyzeError}
        onRetry={() => lastPhotoFile && handleSelectPhotoFlowFile(lastPhotoFile)}
      />
    );
  } else if (agentFlow) {
    activeContent = (
      <AgentFlow
        mode={agentFlow.mode} initialText={agentFlow.initialText} transcript={agentFlow.transcript}
        suggestions={agentSuggestions} resultData={agentFlow.resultData} appContext={agentAppContext}
        isBusy={isCommandBusy} isOffline={isOffline}
        onClose={() => { audioRecorderRef.current?.cancel?.(); commandAbortRef.current?.abort(); setAgentFlow(null); }}
        onSubmitText={handleSubmitAgentText} onSubmitAudio={handleSubmitAgentAudio}
        onConfirmAction={handleConfirmAgentAction} onDeclineAction={() => setAgentFlow(null)}
        onUndoAction={handleUndoAgentAction}
        onPickClarifyOption={async (option) => {
          if (option && typeof option === "object" && option.action) {
            const pickBatchKey = `pick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const cleanText = String(option.label || option.value || agentFlow?.transcript || "").trim();
            const outcome = await executeAgentActions([option.action], buildAgentHandlers(), {
              lock: agentLockRef.current,
              batchKey: pickBatchKey,
              stateContext: { todayKey, activeMealType, transcript: cleanText }
            });
            const next = resolveAgentOutcomeScreen(outcome);
            if (next.action === "dismiss") {
              setAgentFlow(null);
            } else if (next.action === "answer") {
              const latest = stateRef.current;
              const answerData = buildCodeAnswer(next.answerAction, {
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
    );
  } else {
    activeContent = (
      <AppRouter
        currentRoute={currentRoute} appState={appState} selectedDayKey={selectedDayKey}
        todayKey={todayKey} tomorrowKey={tomorrowKey} activeMealType={activeMealType}
        targetsResult={targetsResult} homeTargets={homeTargets} safePreferences={safePreferences}
        safeFavourites={safeFavourites} safeWaterByDate={safeWaterByDate} safeWeightLog={safeWeightLog}
        safeNotesByDate={safeNotesByDate} safeWorkoutLogs={safeWorkoutLogs} activeDayMeals={activeDayMeals}
        activeDayTotals={activeDayTotals} activePlatePlan={activePlatePlan} activePlateMenuDay={activePlateMenuDay}
        todayMealsForBalance={todayMealsForBalance} todayCalorieBalance={todayCalorieBalance}
        messReportCard={messReportCard} currentTrayItems={currentTrayItems} latestWeightKg={latestWeightKg}
        accountUser={accountUser} syncStatus={syncStatus} lastSyncedAt={lastSyncedAt} isOffline={isOffline}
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
        handleAddWaterGlass={handleAddWaterGlass} handleRemoveWaterGlass={handleRemoveWaterGlass}
        handleSetWaterMl={handleSetWaterMl}
        handleUndoWater={handleUndoWater} handleSaveNote={handleSaveNote} handleSaveWeight={handleSaveWeight}
        handleUpdateMenu={handleUpdateMenu} handleSaveProfileFromYou={handleSaveProfileFromYou}
        handleUpdatePreferences={handleUpdatePreferences} handleLogFavourite={handleLogFavourite}
        handleRenameFavourite={handleRenameFavourite} handleRemoveFavourite={handleRemoveFavourite}
        handleUpdateCanteen={handleUpdateCanteen} handleAuthSuccess={handleAuthSuccess}
        handleSyncNow={handleSyncNow} handleLogout={handleLogout} handleDeleteAllData={handleDeleteAllData}
        handleSaveWorkoutLog={handleSaveWorkoutLog} handleDeleteWorkoutLog={handleDeleteWorkoutLog}
        handleMergeWorkoutLogs={handleMergeWorkoutLogs}
      />
    );
  }

  return (
    <div className="pc-app-root">
      <StorageNoticeBar message={storageNotice} onDismiss={() => setStorageNotice("")} />
      {activeContent}
      <UndoToastBar undoEntry={undoEntry} onUndo={handleUndoToastAction} onDismiss={handleDismissUndo} />
    </div>
  );
}
