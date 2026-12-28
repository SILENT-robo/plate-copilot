import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AgentFlow,
  buildCodeAnswer,
  buildCommandContext,
  buildTimeAwareSuggestions,
  confirmPendingAction,
  createActionLock,
  executeAgentActions,
  interceptPrivateCommand
} from "./agent/index.js";
import {
  GymScreen,
  HevyImportScreen,
  MachineScreen,
  PastWorkoutsScreen
} from "./gym/index.js";
import { HomeView, enforcePlanLimits, pickInitialMealType } from "./home/index.js";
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
import { findMealsToDelete, resolvePlanSwap } from "./lib/commandRouter.js";
import {
  getDefaultMealType,
  getLogicalDayKey,
  MEAL_TYPES,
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
import { computeDishNutrition, lookupDishPortion } from "./lib/portions.js";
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
import { createStorage, getMealsForLogicalDay } from "./lib/storage.js";
import { computeTargets } from "./lib/targets.js";
import { deleteMealWithUndo, restoreMealFromUndo, UNDO_WINDOW_MS } from "./lib/undo.js";
import { generateUuidV4 } from "./lib/uuid.js";
import { addWaterToDate, undoWaterFromDate } from "./lib/water.js";
import { FirstTimeFlow, MenuUploadFlow } from "./onboarding/index.js";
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
} from "./pages/index.js";
import { PhotoFlow } from "./photo/index.js";
import { TrayScreen } from "./tray/index.js";
import { CloseIcon } from "./ui/index.js";
import { DayScreen, NumbersScreen, ReportScreen, WeekScreen } from "./week/index.js";

function getInitialOnboardingFlag(state) {
  if (!state?.ageConfirmed) return true;
  const hasProfile = Boolean(state.profile);
  const hasMeals = Array.isArray(state.meals) && state.meals.length > 0;
  return !state.setupDismissed && !hasProfile && !hasMeals;
}

function getInitialOnboardingStep(state) {
  if (!state?.ageConfirmed) return "welcome";
  if (!state?.menu) return "menu-ask";
  return "you";
}

function clampFuturePlans(plansByDate, todayKey, dailyTargetKcal) {
  const safePlans = plansByDate && typeof plansByDate === "object" ? plansByDate : {};
  const nextPlans = { ...safePlans };
  let changed = false;
  for (const [dateKey, plan] of Object.entries(safePlans)) {
    if (!dateKey || !plan || typeof plan !== "object") continue;
    if (dateKey < todayKey) continue;
    const clamped = enforcePlanLimits(plan, dailyTargetKcal);
    if (clamped?.changed && clamped.plan) {
      nextPlans[dateKey] = clamped.plan;
      changed = true;
    }
  }
  return { plansByDate: nextPlans, changed };
}

function pushHistoryState(page) {
  try {
    if (typeof window !== "undefined" && window.history?.pushState) {
      window.history.pushState({ pcPage: page }, "");
    }
  } catch {
    // Ignore history restrictions in sandboxed frames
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
      const nextInitial = {
        ...loaded.state,
        plansByDate: clamped.plansByDate
      };
      storage.saveState(nextInitial);
      return { ...loaded, state: nextInitial };
    }
    return loaded;
  }, [storage]);

  const [appState, setAppState] = useState(initialLoad.state);
  const stateRef = useRef(initialLoad.state);
  const [storageNotice, setStorageNotice] = useState(initialLoad.error?.message || "");

  // Onboarding state (keeps FirstTimeFlow mounted across confirmAdult transition)
  const [onboardingActive, setOnboardingActive] = useState(() =>
    getInitialOnboardingFlag(initialLoad.state)
  );
  const [onboardingInitialStep, setOnboardingInitialStep] = useState(() =>
    getInitialOnboardingStep(initialLoad.state)
  );

  // Navigation stack: single source of truth for Back / history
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
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine === false : false
  );

  // Agent & command state
  const [isCommandBusy, setIsCommandBusy] = useState(false);
  const [commandBusyLabel, setCommandBusyLabel] = useState("");
  const [commandError, setCommandError] = useState("");
  const commandAbortRef = useRef(null);
  const agentLockRef = useRef(null);
  if (!agentLockRef.current) {
    agentLockRef.current = createActionLock();
  }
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

  // Today & Tomorrow plan generation state
  const [isGeneratingToday, setIsGeneratingToday] = useState(false);
  const [todayPlanError, setTodayPlanError] = useState("");
  const todayAbortRef = useRef(null);
  const [isGeneratingTomorrow, setIsGeneratingTomorrow] = useState(false);
  const [tomorrowError, setTomorrowError] = useState("");
  const tomorrowAbortRef = useRef(null);

  // Water quick-undo state
  const [lastWaterDelta, setLastWaterDelta] = useState(null);

  // Next best bite dismissals (per meal ID)
  const [dismissedNextBestBiteIds, setDismissedNextBestBiteIds] = useState([]);

  // Delete or quick-log undo toast
  const [undoEntry, setUndoEntry] = useState(null);
  const undoTimerRef = useRef(null);

  // Double-tap guard for one-tap logging actions
  const tapLockRef = useRef(null);
  if (!tapLockRef.current) {
    tapLockRef.current = createTapLock({ cooldownMs: 600 });
  }

  // Photo analysis state (memory only; never saved to storage)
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

  const popOne = useCallback(() => {
    if (photoFlowRef.current) {
      analyzeAbortRef.current?.abort();
      analyzeAbortRef.current = null;
      setIsAnalyzing(false);
      setStageMessage("");
      setAnalyzeError("");
      if (photoFlowUrlRef.current) {
        URL.revokeObjectURL(photoFlowUrlRef.current);
        photoFlowUrlRef.current = "";
      }
      setPhotoFlow(null);
      return;
    }
    if (agentFlowRef.current) {
      audioRecorderRef.current?.cancel?.();
      commandAbortRef.current?.abort();
      setAgentFlow(null);
      return;
    }
    setScreenStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : [{ page: "home" }]));
  }, []);

  // Browser Back button pops one overlay/screen at a time and never leaves the app by surprise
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
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      analyzeAbortRef.current?.abort();
      todayAbortRef.current?.abort();
      tomorrowAbortRef.current?.abort();
      commandAbortRef.current?.abort();
      audioRecorderRef.current?.cancel?.();
      if (photoFlowUrlRef.current) {
        URL.revokeObjectURL(photoFlowUrlRef.current);
        photoFlowUrlRef.current = "";
      }
    };
  }, []);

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
    const initToday = getLogicalDayKey(new Date());
    const initMeals = getMealsForLogicalDay(stateRef.current.meals, initToday);
    setActiveMealType(pickInitialMealType(initMeals, new Date()));
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.scrollTo(0, 0);
    }
  }, [currentPage, photoFlow?.mode, agentFlow?.mode, onboardingActive]);

  const persistState = useCallback(
    (updater) => {
      const prev = stateRef.current;
      const next = typeof updater === "function" ? updater(prev) : updater;
      stateRef.current = next;
      setAppState(next);
      const result = storage.saveState(next);
      if (!result.ok && result.error?.message) {
        setStorageNotice(result.error.message);
      }
    },
    [storage]
  );

  const showUndoToast = useCallback((entry) => {
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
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
  const safeWaterByDate = useMemo(
    () => appState.waterByDate || {},
    [appState.waterByDate]
  );
  const safeWeightLog = useMemo(
    () => (Array.isArray(appState.weightLog) ? appState.weightLog : []),
    [appState.weightLog]
  );
  const safeNotesByDate = useMemo(
    () => appState.notesByDate || {},
    [appState.notesByDate]
  );
  const safeWorkoutLogs = useMemo(
    () => (Array.isArray(appState.workoutLogs) ? appState.workoutLogs : []),
    [appState.workoutLogs]
  );

  // Account & cloud sync helpers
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
        const localWorkouts = Array.isArray(stateRef.current.workoutLogs)
          ? stateRef.current.workoutLogs.length
          : 0;
        const hasLocalData = Boolean(stateRef.current.profile) || localMeals > 0 || localWorkouts > 0;
        const cloudMeals = Array.isArray(cloud.state.meals) ? cloud.state.meals.length : 0;
        const cloudWorkouts = Array.isArray(cloud.state.workoutLogs)
          ? cloud.state.workoutLogs.length
          : 0;
        const hasCloudData = Boolean(cloud.state.profile) || cloudMeals > 0 || cloudWorkouts > 0;

        if (hasCloudData && !hasLocalData) {
          hydratingCloudRef.current = true;
          persistState(() => ({
            ...stateRef.current,
            ...cloud.state,
            ageConfirmed: true
          }));
          setOnboardingActive(false);
          setLastSyncedAt(cloud.updatedAt || Date.now());
          setSyncStatus("synced");
          window.setTimeout(() => {
            hydratingCloudRef.current = false;
          }, 50);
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
      .catch(() => {
        // Guest mode fallback when offline or unauthenticated
      });
    return () => {
      active = false;
    };
  }, [hydrateFromCloud]);

  useEffect(() => {
    if (!accountUser || hydratingCloudRef.current) return undefined;
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      runCloudSync(stateRef.current);
    }, 1200);
    return () => {
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
      }
    };
  }, [accountUser, appState, runCloudSync]);

  const handleAuthSuccess = async (user) => {
    if (!user) return;
    setAccountUser(user);
    await hydrateFromCloud();
  };

  const handleLogout = async () => {
    try {
      await logoutAccount();
    } catch {
      // Clear local session state even if logout request fails
    }
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
    }
    setAccountUser(null);
    setSyncStatus("idle");
    setLastSyncedAt(null);
  };

  const handleSyncNow = () => {
    if (!accountUser) return;
    runCloudSync(stateRef.current);
  };

  // Workouts (still raise today's food budget via calorieBalance!)
  const handleSaveWorkoutLog = useCallback(
    (workoutLog) => {
      if (!workoutLog) return;
      persistState((prev) => ({
        ...prev,
        workoutLogs: [
          workoutLog,
          ...(Array.isArray(prev.workoutLogs) ? prev.workoutLogs : [])
        ].slice(0, 365)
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
      const prevLogs = Array.isArray(stateRef.current.workoutLogs)
        ? stateRef.current.workoutLogs
        : [];
      const { merged, addedCount, skippedCount } = mergeImportedWorkouts(prevLogs, incomingLogs);
      if (addedCount > 0) {
        persistState((prev) => ({
          ...prev,
          workoutLogs: merged
        }));
      }
      return { addedCount, skippedCount };
    },
    [persistState]
  );

  const handleDeleteWorkoutLog = useCallback(
    (workoutId) => {
      if (!workoutId) return;
      persistState((prev) => ({
        ...prev,
        workoutLogs: (Array.isArray(prev.workoutLogs) ? prev.workoutLogs : []).filter(
          (w) => w && w.id !== workoutId
        )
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

  const handleSavePlanForDate = useCallback(
    (dateKey, plan) => {
      persistState((prev) => ({
        ...prev,
        plansByDate: {
          ...(prev.plansByDate || {}),
          [dateKey]: plan
        }
      }));
    },
    [persistState]
  );

  const generateAndSavePlanForDate = useCallback(
    async ({
      dateKey,
      abortRef,
      setGenerating,
      setError,
      missingMenuMessage,
      fallbackErrorMessage,
      profileOverride,
      preferencesOverride,
      targetsOverride
    }) => {
      const latestState = stateRef.current;
      const activeProfile = profileOverride ?? latestState.profile;
      const activeTargets =
        targetsOverride ?? (activeProfile ? computeTargets(activeProfile) : null);
      if (!activeTargets?.valid) return;

      const activeMenuDay = findMenuDayForDate(latestState.menu, dateKey);
      if (!activeMenuDay) {
        setError(missingMenuMessage);
        return;
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setError("No internet connection.");
        return;
      }

      const activePrefs = preferencesOverride ?? latestState.preferences ?? {
        allergies: [],
        dislikes: []
      };

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setGenerating(true);
      setError("");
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
          const currentLatest = stateRef.current;
          const currentPrefs = currentLatest.preferences || activePrefs;
          const currentDiet = currentLatest.profile?.diet || activeProfile?.diet || "nonveg";
          const filtered = filterPlanForPreferences(rawPlan, {
            allergies: currentPrefs.allergies || [],
            dislikes: currentPrefs.dislikes || [],
            diet: currentDiet,
            menu: currentLatest.menu,
            canteen: currentLatest.canteen
          });
          const clamped = enforcePlanLimits(filtered.plan || rawPlan, activeTargets.kcal);
          const finalPlan = {
            ...(clamped.plan || filtered.plan || rawPlan),
            outOfDate: false,
            targetsOutOfDate: false,
            removedBecauseOfAllergies: Boolean(filtered.removedForAllergy)
          };
          handleSavePlanForDate(dateKey, finalPlan);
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
    (overrides = {}) => {
      const currentTomorrow = shiftDayKey(getLogicalDayKey(new Date()), 1);
      return generateAndSavePlanForDate({
        dateKey: currentTomorrow,
        abortRef: tomorrowAbortRef,
        setGenerating: setIsGeneratingTomorrow,
        setError: setTomorrowError,
        missingMenuMessage: "No mess menu found for tomorrow.",
        fallbackErrorMessage: "Could not build tomorrow's plan.",
        ...overrides
      });
    },
    [generateAndSavePlanForDate]
  );

  const applyProfileAndPrefsUpdate = useCallback(
    ({ nextProfile, nextPrefs, extraState = {} }) => {
      const prev = stateRef.current;
      const resolvedProfile = nextProfile !== undefined ? nextProfile : prev.profile;
      const resolvedPrefs = nextPrefs !== undefined ? nextPrefs : prev.preferences || {
        allergies: [],
        dislikes: []
      };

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

      const currentTodayKey = getLogicalDayKey(new Date());
      const currentTomorrowKey = shiftDayKey(currentTodayKey, 1);

      const reconciled = reconcilePlansForPreferences(prev.plansByDate, {
        todayKey: currentTodayKey,
        tomorrowKey: currentTomorrowKey,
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
        handleGenerateTodayPlan({
          profileOverride: resolvedProfile,
          preferencesOverride: resolvedPrefs,
          targetsOverride: nextTargets
        });
      }
      if (reconciled.shouldRemakeTomorrow && nextTargets?.valid) {
        handleGenerateTomorrowPlan({
          profileOverride: resolvedProfile,
          preferencesOverride: resolvedPrefs,
          targetsOverride: nextTargets
        });
      }
    },
    [persistState, handleGenerateTodayPlan, handleGenerateTomorrowPlan]
  );

  const handleSaveProfileFromYou = useCallback(
    (profile) => {
      applyProfileAndPrefsUpdate({
        nextProfile: profile,
        extraState: { setupDismissed: true }
      });
    },
    [applyProfileAndPrefsUpdate]
  );

  const handleUpdatePreferences = useCallback(
    (nextPrefs) => {
      const cleanPrefs = {
        allergies: normalizeAllergies(nextPrefs?.allergies),
        dislikes: normalizeDislikes(nextPrefs?.dislikes)
      };
      applyProfileAndPrefsUpdate({ nextPrefs: cleanPrefs });
    },
    [applyProfileAndPrefsUpdate]
  );

  const handleUpdateMenu = useCallback(
    (menu) => {
      persistState((prev) => ({ ...prev, menu }));
    },
    [persistState]
  );

  const handleUpdateCanteen = useCallback(
    (canteen) => {
      persistState((prev) => ({ ...prev, canteen }));
    },
    [persistState]
  );

  const appendMealWithNotice = useCallback(
    (newMeal, { offerUndo = false } = {}) => {
      if (!newMeal) return;
      const targetDayKey = newMeal.dayKey || getLogicalDayKey(newMeal.timestamp || Date.now());
      const prevCount = countMealsOfTypeForDay(
        stateRef.current.meals,
        newMeal.mealType,
        targetDayKey
      );
      const countAfter = prevCount + 1;
      const loggedNotice = formatMealLoggedStatus(newMeal.mealType, countAfter);
      const mealRecord = { ...newMeal, dayKey: targetDayKey, loggedNotice };

      persistState((prev) => ({
        ...prev,
        meals: [mealRecord, ...prev.meals]
      }));

      setSelectedDayKey(targetDayKey);
      if (offerUndo) {
        showUndoToast({
          kind: "added",
          meal: mealRecord,
          message: loggedNotice
        });
      }
    },
    [persistState, showUndoToast]
  );

  const handleUpdateMeal = useCallback(
    (updatedMeal) => {
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.map((meal) => (meal.id === updatedMeal.id ? updatedMeal : meal))
      }));
    },
    [persistState]
  );

  const handleDeleteMeal = useCallback(
    (mealId) => {
      const { nextMeals, undoEntry: createdUndo } = deleteMealWithUndo(
        stateRef.current.meals,
        mealId,
        Date.now(),
        UNDO_WINDOW_MS
      );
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
      if (ids.length === 1) {
        handleDeleteMeal(ids[0]);
        return;
      }
      const idSet = new Set(ids);
      const deletedMeals = stateRef.current.meals.filter((m) => m && idSet.has(m.id));
      if (deletedMeals.length === 0) return;
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.filter((m) => !idSet.has(m.id))
      }));
      showUndoToast({
        kind: "deleted-multi",
        meals: deletedMeals,
        message: `${deletedMeals.length} meals deleted`
      });
    },
    [handleDeleteMeal, persistState, showUndoToast]
  );

  const handleUndoToastAction = () => {
    if (!undoEntry) return;
    if (undoTimerRef.current) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }

    const entry = undoEntry;
    setUndoEntry(null);

    if (entry.kind === "added" && entry.meal?.id) {
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.filter((m) => m.id !== entry.meal.id)
      }));
      return;
    }

    if (entry.kind === "added-workout" && entry.workoutId) {
      persistState((prev) => ({
        ...prev,
        workoutLogs: (Array.isArray(prev.workoutLogs) ? prev.workoutLogs : []).filter(
          (w) => w && w.id !== entry.workoutId
        )
      }));
      return;
    }

    if (entry.kind === "deleted-multi" && Array.isArray(entry.meals)) {
      persistState((prev) => {
        const existingIds = new Set(prev.meals.map((m) => m.id));
        const restored = entry.meals.filter((m) => m && !existingIds.has(m.id));
        return { ...prev, meals: [...restored, ...prev.meals] };
      });
      return;
    }

    persistState((prev) => {
      const { nextMeals } = restoreMealFromUndo(prev.meals, entry, Date.now());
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

  // Water handlers
  const handleAddWater = useCallback(
    (dayKey, amountMl) => {
      const key = dayKey || todayKey;
      persistState((prev) => ({
        ...prev,
        waterByDate: addWaterToDate(prev.waterByDate, key, amountMl)
      }));
      setLastWaterDelta({ dayKey: key, ml: amountMl });
    },
    [persistState, todayKey]
  );

  const handleUndoWater = useCallback(
    (dayKey) => {
      const key = dayKey || todayKey;
      if (!lastWaterDelta || lastWaterDelta.dayKey !== key) return;
      const delta = lastWaterDelta.ml;
      persistState((prev) => ({
        ...prev,
        waterByDate: undoWaterFromDate(prev.waterByDate, key, delta)
      }));
      setLastWaterDelta(null);
    },
    [lastWaterDelta, persistState, todayKey]
  );

  // Weight & Notes handlers (strictly local-only)
  const handleSaveWeight = useCallback(
    (dayKey, weightKg) => {
      const entry = {
        id: generateUuidV4(),
        dateKey: dayKey || todayKey,
        weightKg,
        timestamp: Date.now()
      };
      persistState((prev) => ({
        ...prev,
        weightLog: [entry, ...(Array.isArray(prev.weightLog) ? prev.weightLog : [])]
      }));
    },
    [persistState, todayKey]
  );

  const handleSaveNote = useCallback(
    (dayKey, noteText) => {
      const key = dayKey || todayKey;
      persistState((prev) => {
        const nextNotes = { ...(prev.notesByDate || {}) };
        const trimmed = String(noteText || "").trim();
        if (trimmed) {
          nextNotes[key] = trimmed;
        } else {
          delete nextNotes[key];
        }
        return { ...prev, notesByDate: nextNotes };
      });
    },
    [persistState, todayKey]
  );

  // Favourites handlers
  const handleSaveFavourite = useCallback(
    (favourite) => {
      if (!favourite) return;
      persistState((prev) => {
        const current = Array.isArray(prev.favourites) ? prev.favourites : [];
        if (current.length >= MAX_FAVOURITES) return prev;
        return {
          ...prev,
          favourites: [favourite, ...current]
        };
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
        favourites: (Array.isArray(prev.favourites) ? prev.favourites : []).map((f) =>
          f && f.id === favId ? { ...f, name: clean } : f
        )
      }));
    },
    [persistState]
  );

  const handleRemoveFavourite = useCallback(
    (favId) => {
      persistState((prev) => ({
        ...prev,
        favourites: (Array.isArray(prev.favourites) ? prev.favourites : []).filter(
          (f) => f && f.id !== favId
        )
      }));
    },
    [persistState]
  );

  const handleLogFavourite = useCallback(
    (fav, mealTypeOverride) => {
      tapLockRef.current.run(() => {
        const cloned = buildMealFromFavourite(fav, mealTypeOverride, new Date());
        if (cloned) {
          appendMealWithNotice(cloned, { offerUndo: true });
        }
      });
    },
    [appendMealWithNotice]
  );

  const handleSameAsLastTime = useCallback(
    (mealType, sourceMealOverride) => {
      tapLockRef.current.run(() => {
        const candidate =
          sourceMealOverride ||
          findSameAsLastTimeCandidate(stateRef.current.meals, mealType, todayKey)?.meal ||
          null;
        const cloned = cloneMealForDay(candidate, mealType, new Date());
        if (cloned) {
          appendMealWithNotice(cloned, { offerUndo: true });
        }
      });
    },
    [appendMealWithNotice, todayKey]
  );

  const handleAddNextBestBite = useCallback(
    (suggestion) => {
      if (!suggestion?.itemPayload) return;
      tapLockRef.current.run(() => {
        const targetMeal = suggestion.mealId
          ? stateRef.current.meals.find((m) => m.id === suggestion.mealId)
          : null;
        if (targetMeal) {
          handleUpdateMeal({
            ...targetMeal,
            items: [...(targetMeal.items || []), suggestion.itemPayload]
          });
        } else {
          const now = Date.now();
          appendMealWithNotice(
            {
              id: generateUuidV4(),
              mealType: suggestion.mealType || activeMealType || getDefaultMealType(now),
              timestamp: now,
              dayKey: getLogicalDayKey(now),
              items: [suggestion.itemPayload]
            },
            { offerUndo: true }
          );
        }
        if (suggestion.mealId) {
          setDismissedNextBestBiteIds((prev) =>
            prev.includes(suggestion.mealId) ? prev : [...prev, suggestion.mealId]
          );
        }
      });
    },
    [activeMealType, appendMealWithNotice, handleUpdateMeal]
  );

  const handleDismissNextBestBite = useCallback((mealId) => {
    if (!mealId) return;
    setDismissedNextBestBiteIds((prev) => (prev.includes(mealId) ? prev : [...prev, mealId]));
  }, []);

  const handleDeleteAllData = useCallback(() => {
    analyzeAbortRef.current?.abort();
    todayAbortRef.current?.abort();
    tomorrowAbortRef.current?.abort();
    commandAbortRef.current?.abort();
    audioRecorderRef.current?.cancel?.();
    if (photoFlowUrlRef.current) {
      URL.revokeObjectURL(photoFlowUrlRef.current);
      photoFlowUrlRef.current = "";
    }
    setTodayPlanError("");
    setTomorrowError("");
    setIsGeneratingToday(false);
    setIsGeneratingTomorrow(false);
    setLastPhotoFile(null);
    setAnalyzeError("");
    setIsAnalyzing(false);
    setUndoEntry(null);
    setLastWaterDelta(null);
    setDismissedNextBestBiteIds([]);
    setActiveAddBite(null);
    setActiveAdjust(null);
    setWaterToast(null);
    setPhotoFlow(null);
    setAgentFlow(null);
    const fresh = storage.clearState();
    stateRef.current = fresh;
    setAppState(fresh);
    setScreenStack([{ page: "home" }]);
    setOnboardingInitialStep("welcome");
    setOnboardingActive(true);
  }, [storage]);

  // Photo flow helpers (in memory only)
  const revokePhotoFlowUrl = useCallback(() => {
    if (photoFlowUrlRef.current) {
      URL.revokeObjectURL(photoFlowUrlRef.current);
      photoFlowUrlRef.current = "";
    }
  }, []);

  const closePhotoFlow = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeAbortRef.current = null;
    setIsAnalyzing(false);
    setStageMessage("");
    setAnalyzeError("");
    revokePhotoFlowUrl();
    setPhotoFlow(null);
  }, [revokePhotoFlowUrl]);

  const handleOpenCameraFlow = useCallback(
    (mealTypeOverride) => {
      setAgentFlow(null);
      setAnalyzeError("");
      pushHistoryState("camera");
      setPhotoFlow({
        mode: "camera",
        mealType: mealTypeOverride || activeMealType || getDefaultMealType(new Date()),
        photoUrl: "",
        foundItems: [],
        loggedMeal: null,
        initialSelectedIndex: 0
      });
    },
    [activeMealType]
  );

  const buildNextBiteForMeal = useCallback(
    (meal) => {
      if (!meal) return null;
      const latest = stateRef.current;
      const activeTargets = latest.profile ? computeTargets(latest.profile) : null;
      if (!activeTargets?.valid) return null;
      const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
      const hasMealInList = mealsNow.some((m) => m.id === meal.id);
      const dayMealsForCalc = hasMealInList ? mealsNow : [meal, ...mealsNow];
      const totalsNow = calculateMealTotals(dayMealsForCalc.flatMap((m) => m.items || []));
      const proteinGap = Math.max(0, activeTargets.protein - totalsNow.protein);
      if (proteinGap < 5) return null;
      if (!latest.menu) return null;
      const nb = computeNextBestBite({
        meal,
        dayMeals: dayMealsForCalc,
        menu: latest.menu,
        todayPlan: latest.plansByDate?.[todayKey] || null,
        targets: activeTargets,
        diet: latest.profile?.diet || "nonveg",
        preferences: latest.preferences || { allergies: [], dislikes: [] },
        dismissedIds: dismissedNextBestBiteIds
      });
      if (!nb || !nb.dish) return null;
      const mealProteinNow = Math.round(calculateMealTotals(meal.items || []).protein);
      const addProtein = Math.round(nb.protein || nb.itemPayload?.protein || 0);
      return {
        ...nb,
        dishName: nb.dish,
        proteinGain: addProtein,
        count: nb.quantity || nb.itemPayload?.count || 1,
        qtyLabel: nb.quantity ? `take ${nb.quantity}` : "add 1",
        reasonText:
          nb.text ||
          `${meal.items?.[0]?.item || "This meal"} gives ${mealProteinNow}\u00A0g protein. ${nb.dish} makes it ${mealProteinNow + addProtein}\u00A0g.`
      };
    },
    [todayKey, dismissedNextBestBiteIds]
  );

  const computePostLogNudges = useCallback(
    (loggedMeal) => {
      if (!loggedMeal) return;
      const latest = stateRef.current;
      const activeTargets = latest.profile ? computeTargets(latest.profile) : null;
      if (!activeTargets?.valid) {
        setActiveAddBite(null);
        return;
      }
      const dayKeyForLog = loggedMeal.dayKey || todayKey;
      if (dayKeyForLog !== todayKey) {
        setActiveAddBite(null);
        return;
      }
      const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
      const allMeals = mealsNow.some((m) => m.id === loggedMeal.id)
        ? mealsNow
        : [loggedMeal, ...mealsNow];
      const totalsNow = calculateMealTotals(allMeals.flatMap((m) => m.items || []));
      const proteinGap = Math.max(0, activeTargets.protein - totalsNow.protein);

      const bite = buildNextBiteForMeal(loggedMeal);
      if (bite && proteinGap >= 5) {
        setActiveAddBite({
          meal: loggedMeal,
          loggedItems: loggedMeal.items || [],
          dish: bite.dish,
          quantity: bite.quantity || bite.itemPayload?.count || 1,
          unit: bite.unit || bite.itemPayload?.unit || "pieces",
          sentence: bite.reasonText || bite.text || "",
          acceptLabel: `I took the ${String(bite.dish || "").toLowerCase()}`,
          itemPayload: bite.itemPayload,
          suggestion: bite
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
          menu: latest.menu,
          canteen: latest.canteen
        };
        const dev = detectMealDeviation(planNow, allMeals, new Date(), filterOpts);
        if (dev?.shouldOffer) {
          const adjusted = adjustRemainingPlan(planNow, allMeals, new Date(), filterOpts);
          if (adjusted?.nextPlan) {
            setActiveAdjust({
              ...adjusted,
              nextPlan: adjusted.nextPlan,
              snapshotPlan: planNow
            });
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
      setLastPhotoFile(file);
      setAnalyzeError("");
      setIsAnalyzing(true);
      setStageMessage("Finding the food");

      setPhotoFlow({
        mode: "reading",
        mealType: chosenMealType,
        photoUrl: objectUrl,
        foundItems: [],
        loggedMeal: null,
        initialSelectedIndex: 0
      });

      try {
        const prepared = await preparePhotoForUpload(file);
        if (controller.signal.aborted) return;

        const result = await analyzePlatePhoto({
          blob: prepared.blob,
          filename: prepared.filename,
          deviceId: stateRef.current.deviceId,
          hints,
          signal: controller.signal,
          onStage: (evt) => {
            if (evt?.message) setStageMessage(evt.message);
            if (Array.isArray(evt?.foundItems)) {
              setPhotoFlow((prev) =>
                prev && prev.mode === "reading"
                  ? { ...prev, foundItems: evt.foundItems }
                  : prev
              );
            }
          }
        });
        if (controller.signal.aborted) return;

        const now = new Date();
        const logDayKey = getLogicalDayKey(now);
        const rawItems = Array.isArray(result.items) ? result.items : [];
        const newMeal = {
          id: generateUuidV4(),
          mealType: chosenMealType,
          timestamp: now.getTime(),
          dayKey: logDayKey,
          items: rawItems.map((item, idx) => {
            const norm = normalizeAnalyzedItem(item, generateUuidV4());
            return rawItems[idx]?.labelPos ? { ...norm, labelPos: rawItems[idx].labelPos } : norm;
          })
        };

        appendMealWithNotice(newMeal, { offerUndo: false });
        setActiveMealType(chosenMealType);
        computePostLogNudges(newMeal);

        setPhotoFlow({
          mode: "result",
          mealType: chosenMealType,
          photoUrl: objectUrl,
          foundItems: rawItems,
          loggedMeal: newMeal,
          initialSelectedIndex: 0
        });
        setLastPhotoFile(null);
      } catch (err) {
        if (err?.name === "AbortError" || controller.signal.aborted) return;
        setAnalyzeError(err?.message || "Could not analyze this photo. Please try again.");
        setPhotoFlow((prev) => (prev ? { ...prev, mode: "reading" } : null));
      } finally {
        if (analyzeAbortRef.current === controller) {
          analyzeAbortRef.current = null;
          setIsAnalyzing(false);
          setStageMessage("");
        }
      }
    },
    [activeMealType, todayKey, revokePhotoFlowUrl, appendMealWithNotice, computePostLogNudges]
  );

  const handleUpdatePlanMealItems = useCallback(
    (dayKey, mealType, items) => {
      const key = dayKey || selectedDayKey || todayKey;
      const cleanItems = (Array.isArray(items) ? items : []).map((it) => {
        const { _isAdded, _mealRecord, ...rest } = it || {};
        return rest;
      });
      persistState((prev) => {
        const existingPlan = prev.plansByDate?.[key] || {
          dateKey: key,
          meals: { breakfast: [], lunch: [], snacks: [], dinner: [] },
          canteenAddOns: []
        };
        return {
          ...prev,
          plansByDate: {
            ...(prev.plansByDate || {}),
            [key]: {
              ...existingPlan,
              meals: {
                ...(existingPlan.meals || {}),
                [mealType]: cleanItems
              }
            }
          }
        };
      });
    },
    [selectedDayKey, todayKey, persistState]
  );

  const activePlatePlan = useMemo(() => {
    const raw = appState.plansByDate?.[selectedDayKey] || null;
    if (!raw) return null;
    const filtered = filterPlanForPreferences(raw, {
      allergies: safePreferences.allergies,
      dislikes: safePreferences.dislikes,
      diet: appState.profile?.diet || "nonveg",
      menu: appState.menu,
      canteen: appState.canteen
    }).plan || raw;
    const clamped = enforcePlanLimits(filtered, targetsResult?.valid ? targetsResult.kcal : 0);
    return clamped.plan || filtered;
  }, [
    appState.plansByDate,
    selectedDayKey,
    safePreferences,
    appState.profile?.diet,
    appState.menu,
    appState.canteen,
    targetsResult
  ]);

  const activePlateMenuDay = useMemo(
    () => findMenuDayForDate(appState.menu, selectedDayKey),
    [appState.menu, selectedDayKey]
  );
  const activeDayMeals = useMemo(
    () => getMealsForLogicalDay(appState.meals, selectedDayKey),
    [appState.meals, selectedDayKey]
  );
  const activeDayTotals = useMemo(
    () => calculateMealTotals(activeDayMeals.flatMap((m) => m.items || [])),
    [activeDayMeals]
  );

  const homeTargets = useMemo(() => {
    if (selectedDayKey === todayKey) return effectiveTodayTargets;
    return targetsResult?.valid ? targetsResult : null;
  }, [selectedDayKey, todayKey, effectiveTodayTargets, targetsResult]);

  const handleOpenFixDish = useCallback(
    (dish, mealRecordOrPlan, itemIndex = 0) => {
      const isLoggedMeal = Boolean(
        mealRecordOrPlan?.id &&
          stateRef.current.meals.some((m) => m.id === mealRecordOrPlan.id)
      );
      pushHistoryState("fix");
      if (isLoggedMeal) {
        const idx = Math.max(
          0,
          (mealRecordOrPlan.items || []).findIndex(
            (it) => (it.item || it.dish || it.name) === (dish?.item || dish?.dish || dish?.name || dish)
          )
        );
        setPhotoFlow({
          mode: "fix",
          mealType: mealRecordOrPlan.mealType || activeMealType,
          photoUrl: "",
          foundItems: [],
          loggedMeal: mealRecordOrPlan,
          initialSelectedIndex: typeof itemIndex === "number" ? itemIndex : idx,
          isPlanEdit: false
        });
        return;
      }

      const planItems = Array.isArray(activePlatePlan?.meals?.[activeMealType])
        ? activePlatePlan.meals[activeMealType]
        : Array.isArray(mealRecordOrPlan?.items)
          ? mealRecordOrPlan.items
          : [];
      const normalizedPlanItems = planItems.map((it) =>
        normalizeAnalyzedItem(
          {
            ...it,
            item: it.dish || it.item || it.name,
            count: it.quantity || it.count || 1
          },
          it.id || generateUuidV4()
        )
      );
      setPhotoFlow({
        mode: "fix",
        mealType: activeMealType,
        photoUrl: "",
        foundItems: [],
        loggedMeal: {
          id: `__plan__${selectedDayKey}__${activeMealType}`,
          mealType: activeMealType,
          dayKey: selectedDayKey,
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
        const activePlanNow = latest.plansByDate?.[selectedDayKey] || null;
        const filterOpts = {
          allergies: latest.preferences?.allergies || [],
          dislikes: latest.preferences?.dislikes || [],
          diet: latest.profile?.diet || "nonveg",
          menu: latest.menu,
          canteen: latest.canteen
        };
        let newMeal = buildAteAsPlannedMeal(
          activePlanNow,
          dayMealsNow,
          slot,
          new Date(),
          filterOpts
        );
        if (!newMeal && Array.isArray(plannedItems) && plannedItems.length > 0) {
          newMeal = {
            id: generateUuidV4(),
            mealType: slot,
            timestamp: Date.now(),
            dayKey: selectedDayKey,
            items: plannedItems.map((it) =>
              normalizeAnalyzedItem(
                {
                  ...it,
                  item: it.dish || it.item || it.name,
                  count: it.quantity || it.count || 1
                },
                generateUuidV4()
              )
            )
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
      if (bite?.suggestion) {
        handleAddNextBestBite(bite.suggestion);
      } else if (bite?.itemPayload && bite?.meal) {
        handleUpdateMeal({
          ...bite.meal,
          items: [...(bite.meal.items || []), bite.itemPayload]
        });
      }
      setActiveAddBite(null);
    },
    [handleAddNextBestBite, handleUpdateMeal]
  );

  const handleDismissHomeNextBite = useCallback(() => {
    if (activeAddBite?.meal?.id) {
      handleDismissNextBestBite(activeAddBite.meal.id);
    }
    setActiveAddBite(null);
  }, [activeAddBite, handleDismissNextBestBite]);

  const handleAcceptHomeAdjust = useCallback(
    (adjustResult) => {
      const planToSave = adjustResult?.nextPlan || adjustResult?.updatedPlan;
      if (planToSave) {
        handleSavePlanForDate(todayKey, planToSave);
      }
      setActiveAdjust(null);
    },
    [todayKey, handleSavePlanForDate]
  );

  const handleUndoHomeAdjust = useCallback(() => {
    if (activeAdjust?.snapshotPlan) {
      handleSavePlanForDate(todayKey, activeAdjust.snapshotPlan);
    }
    setActiveAdjust(null);
  }, [activeAdjust, todayKey, handleSavePlanForDate]);

  // Canonical navigation dispatcher for Agent open_page & internal navigation
  const navigateAgentPage = useCallback(
    (rawPage) => {
      const page = String(rawPage || "").toLowerCase().trim();
      setAgentFlow(null);
      setPhotoFlow(null);

      if (page === "camera") {
        handleOpenCameraFlow();
        return;
      }
      if (page === "ask") {
        pushHistoryState("ask");
        setAgentFlow({
          mode: "ask",
          initialText: "",
          transcript: "",
          batchKey: `ask-${Date.now()}`,
          resultData: null
        });
        return;
      }
      if (page === "home") {
        setSelectedDayKey(todayKey);
        resetToHome();
        return;
      }
      if (page === "tomorrow") {
        setSelectedDayKey(tomorrowKey);
        resetToHome();
        return;
      }
      if (page === "tray") {
        pushPage("tray");
        return;
      }
      if (page === "week") {
        pushPage("week");
        return;
      }
      if (page === "day") {
        pushPage("day", { dayKey: selectedDayKey || todayKey });
        return;
      }
      if (page === "report" || page === "report-card" || page === "report_card") {
        pushPage("report");
        return;
      }
      if (page === "numbers" || page === "progress") {
        pushPage("numbers");
        return;
      }
      if (page === "weight") {
        pushPage("numbers", { initialFocus: "weight" });
        return;
      }
      if (page === "more" || page === "settings") {
        pushPage("more");
        return;
      }
      if (page === "menu" || page === "mess_menu" || page === "clear_menu") {
        pushPage("menu");
        return;
      }
      if (page === "menu-upload" || page === "menu_upload") {
        pushPage("menu-upload");
        return;
      }
      if (page === "you" || page === "profile") {
        pushPage("you");
        return;
      }
      if (page === "allergies" || page === "dislikes") {
        pushPage("allergies");
        return;
      }
      if (page === "favourites" || page === "favorites") {
        pushPage("favourites");
        return;
      }
      if (page === "canteen") {
        pushPage("canteen");
        return;
      }
      if (page === "sources") {
        pushPage("sources");
        return;
      }
      if (page === "account") {
        pushPage("account");
        return;
      }
      if (page === "wipe" || page === "delete_all_data") {
        pushPage("wipe");
        return;
      }
      if (page === "gym" || page === "workout") {
        pushPage("gym");
        return;
      }
      if (page === "machine") {
        pushPage("machine");
        return;
      }
      if (page === "hevy" || page === "hevy_key") {
        pushPage("hevy");
        return;
      }
      if (page === "workouts") {
        pushPage("workouts");
        return;
      }
      resetToHome();
    },
    [handleOpenCameraFlow, pushPage, resetToHome, selectedDayKey, todayKey, tomorrowKey]
  );

  // Agent handlers
  const buildAgentHandlers = useCallback(() => {
    const latest = stateRef.current;
    return {
      async log_meal(action) {
        const items = action.nutrition?.items || action.args?.items || [];
        const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
        const mealType = action.args?.mealType || activeMealType || getDefaultMealType(new Date());
        const newMeal = {
          id: generateUuidV4(),
          mealType,
          timestamp: Date.now(),
          dayKey,
          items: items.map((it) => normalizeAnalyzedItem(it, generateUuidV4()))
        };
        appendMealWithNotice(newMeal, { offerUndo: false });
        setActiveMealType(mealType);
        lastActionUndoRef.current = () => {
          persistState((prev) => ({
            ...prev,
            meals: prev.meals.filter((m) => m.id !== newMeal.id)
          }));
        };
        return { meal: newMeal, undoToken: { kind: "delete_meal", id: newMeal.id } };
      },
      async log_planned_meal(action) {
        const mealType = action.args?.mealType || activeMealType;
        const plan = latest.plansByDate?.[todayKey] || null;
        const planned = plan?.meals?.[mealType] || [];
        const beforeIds = new Set(latest.meals.map((m) => m.id));
        if (planned.length > 0) {
          handleAtePlannedHome(mealType, planned);
          const added = stateRef.current.meals.find((m) => !beforeIds.has(m.id));
          if (added?.id) {
            lastActionUndoRef.current = () => {
              persistState((prev) => ({
                ...prev,
                meals: prev.meals.filter((m) => m.id !== added.id)
              }));
              setActiveAddBite(null);
            };
          }
        }
        return { mealType, items: planned };
      },
      async log_favourite(action) {
        const favName = String(action.args?.name || action.args?.favouriteName || "").toLowerCase();
        const fav = (latest.favourites || []).find((f) =>
          String(f?.name || "").toLowerCase().includes(favName)
        );
        if (fav) {
          const beforeIds = new Set(latest.meals.map((m) => m.id));
          handleLogFavourite(fav, action.args?.mealType || activeMealType);
          const added = stateRef.current.meals.find((m) => !beforeIds.has(m.id));
          if (added?.id) {
            lastActionUndoRef.current = () => {
              persistState((prev) => ({
                ...prev,
                meals: prev.meals.filter((m) => m.id !== added.id)
              }));
            };
          }
        }
        return { favourite: fav || null };
      },
      async repeat_meal(action) {
        const mealType = action.args?.mealType || activeMealType;
        const candidate = findSameAsLastTimeCandidate(latest.meals, mealType, todayKey)?.meal || null;
        if (candidate) {
          const beforeIds = new Set(latest.meals.map((m) => m.id));
          handleSameAsLastTime(mealType, candidate);
          const added = stateRef.current.meals.find((m) => !beforeIds.has(m.id));
          if (added?.id) {
            lastActionUndoRef.current = () => {
              persistState((prev) => ({
                ...prev,
                meals: prev.meals.filter((m) => m.id !== added.id)
              }));
            };
          }
        }
        return { meal: candidate };
      },
      async edit_logged_item(action) {
        const mealType = action.args?.mealType || activeMealType;
        const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
        const meal = getMealsForLogicalDay(latest.meals, dayKey).find((m) => m.mealType === mealType);
        if (!meal) return { updated: false };
        const dishNeedle = String(action.args?.dish || action.args?.item || "").toLowerCase();
        const qtyRaw = action.args?.quantity ?? action.args?.count;
        const qty = Number(qtyRaw);
        const gramsArg = Number(action.args?.grams);
        const unitArg = typeof action.args?.unit === "string" ? action.args.unit : undefined;
        const updatedItems = (meal.items || []).map((it) => {
          const name = String(it.item || it.dish || "").toLowerCase();
          if (!dishNeedle || !name.includes(dishNeedle)) return it;
          if (Number.isFinite(gramsArg) && gramsArg > 0) {
            const per100g = it.per100g || lookupDishPortion(it.item || it.dish)?.per100g;
            const factor = per100g ? gramsArg / 100 : gramsArg / (Number(it.grams) || gramsArg);
            return {
              ...it,
              grams: Math.round(gramsArg),
              kcal: per100g ? Math.round(factor * per100g.kcal) : Math.round((Number(it.kcal) || 0) * factor),
              protein: per100g ? Math.round(factor * (per100g.protein || 0) * 10) / 10 : Math.round((Number(it.protein) || 0) * factor * 10) / 10,
              carbs: per100g ? Math.round(factor * (per100g.carbs || 0) * 10) / 10 : Math.round((Number(it.carbs) || 0) * factor * 10) / 10,
              fat: per100g ? Math.round(factor * (per100g.fat || 0) * 10) / 10 : Math.round((Number(it.fat) || 0) * factor * 10) / 10
            };
          }
          if (Number.isFinite(qty) && qty > 0) {
            const computed = computeDishNutrition(
              it.item || it.dish,
              qty,
              unitArg || it.unit,
              it.per100g
            );
            return {
              ...it,
              count: computed.unit === "pieces" || computed.unit === "slice" ? Math.round(qty) : it.count || 1,
              quantity: qty,
              unit: computed.unit,
              grams: computed.grams,
              kcal: computed.kcal,
              protein: computed.protein,
              carbs: computed.carbs,
              fat: computed.fat
            };
          }
          return it;
        });
        const prevMeal = meal;
        const nextMeal = { ...meal, items: updatedItems };
        handleUpdateMeal(nextMeal);
        lastActionUndoRef.current = () => handleUpdateMeal(prevMeal);
        return { meal: nextMeal };
      },
      async move_meal(action) {
        const toMealType = action.args?.toMealType || action.args?.mealType || activeMealType;
        const target = latest.meals[0];
        if (!target) return { moved: false };
        const prevMeal = target;
        handleUpdateMeal({ ...target, mealType: toMealType });
        lastActionUndoRef.current = () => handleUpdateMeal(prevMeal);
        return { meal: { ...target, mealType: toMealType } };
      },
      async add_water(action) {
        const ml = Math.max(50, Math.min(3000, Number(action.args?.amountMl ?? action.args?.ml) || 250));
        handleAddWater(todayKey, ml);
        const prevTotal = Number(latest.waterByDate?.[todayKey]?.ml) || 0;
        const totalMl = prevTotal + ml;
        setWaterToast({ addedMl: ml, totalMl });
        lastActionUndoRef.current = () => {
          handleUndoWater(todayKey);
          setWaterToast(null);
        };
        return { addedMl: ml, totalMl, inlineToast: true };
      },
      async log_workout(action) {
        const mins = Number(action.args?.durationMin ?? action.args?.durationMinutes ?? action.args?.minutes) || 45;
        const entry = {
          id: generateUuidV4(),
          dateKey: todayKey,
          name: String(action.args?.name || "Workout").slice(0, 80),
          durationSeconds: Math.max(60, Math.round(mins * 60)),
          estimatedKcalBurned: Math.max(50, Number(action.args?.kcalBurned) || 220),
          exercises: [],
          timestamp: Date.now()
        };
        handleSaveWorkoutLog(entry);
        lastActionUndoRef.current = () => handleDeleteWorkoutLog(entry.id);
        return { workout: entry };
      },
      async save_favourite(action) {
        const meal = latest.meals[0];
        if (meal) {
          const favId = generateUuidV4();
          handleSaveFavourite({
            id: favId,
            name: String(action.args?.name || `${meal.mealType} meal`).slice(0, 80),
            mealType: meal.mealType,
            items: meal.items || []
          });
          lastActionUndoRef.current = () => handleRemoveFavourite(favId);
        }
        return { saved: Boolean(meal) };
      },
      async add_note(action) {
        const text = String(action.args?.note || action.args?.text || "").trim();
        const prevNote = latest.notesByDate?.[todayKey] || "";
        if (text) {
          handleSaveNote(todayKey, text);
          lastActionUndoRef.current = () => handleSaveNote(todayKey, prevNote);
        }
        return { note: text };
      },
      async open_page(action) {
        navigateAgentPage(action.args?.page);
        return { page: action.args?.page };
      },
      async open_sensitive_page(action) {
        navigateAgentPage(action.args?.page);
        return { page: action.args?.page };
      },
      async swap_dish(action) {
        const swap = resolvePlanSwap({
          plansByDate: latest.plansByDate,
          todayKey,
          tomorrowKey,
          menu: latest.menu,
          canteen: latest.canteen,
          diet: latest.profile?.diet || "nonveg",
          allergies: latest.preferences?.allergies || [],
          dislikes: latest.preferences?.dislikes || [],
          fromDish: action.args?.fromDish,
          toDish: action.args?.toDish,
          day: action.args?.day || "today",
          mealType: action.args?.mealType || activeMealType
        });
        if (swap?.ok && swap.updatedPlan) {
          handleSavePlanForDate(swap.targetDayKey, swap.updatedPlan);
          setSelectedDayKey(swap.targetDayKey);
          if (swap.mealType) setActiveMealType(swap.mealType);
        }
        return { swap };
      },
      async add_dish_to_plan(action) {
        const dishName = String(action.args?.dish || action.args?.name || "").trim();
        if (!dishName) return { ok: false, reason: "Missing dish name." };
        const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
        const mealType = action.args?.mealType || activeMealType;
        const qty = Number(action.args?.quantity) || 1;
        const computed = computeDishNutrition(dishName, qty, action.args?.unit);
        const existing = Array.isArray(latest.plansByDate?.[dayKey]?.meals?.[mealType])
          ? latest.plansByDate[dayKey].meals[mealType]
          : [];
        const newItem = {
          dish: dishName,
          quantity: computed.quantity,
          unit: computed.unit,
          grams: computed.grams,
          kcal: computed.kcal,
          protein: computed.protein,
          carbs: computed.carbs,
          fat: computed.fat,
          per100g: computed.per100g
        };
        handleUpdatePlanMealItems(dayKey, mealType, [...existing, newItem]);
        setSelectedDayKey(dayKey);
        setActiveMealType(mealType);
        return { ok: true, item: newItem };
      },
      async remove_dish_from_plan(action) {
        const needle = String(action.args?.dish || action.args?.name || "").toLowerCase().trim();
        const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
        const mealType = action.args?.mealType || activeMealType;
        const existing = Array.isArray(latest.plansByDate?.[dayKey]?.meals?.[mealType])
          ? latest.plansByDate[dayKey].meals[mealType]
          : [];
        const nextItems = existing.filter(
          (it) => !String(it?.dish || it?.item || it?.name || "").toLowerCase().includes(needle)
        );
        handleUpdatePlanMealItems(dayKey, mealType, nextItems);
        setSelectedDayKey(dayKey);
        setActiveMealType(mealType);
        return { ok: true, removedCount: existing.length - nextItems.length };
      },
      async edit_menu_dish(action) {
        const oldName = String(action.args?.fromDish || action.args?.oldDish || action.args?.dish || "").toLowerCase().trim();
        const newName = String(action.args?.toDish || action.args?.newDish || "").trim();
        if (!oldName || !newName || !latest.menu) return { ok: false, reason: "Menu dish not found." };
        const updatedDays = (latest.menu.days || []).map((d) => {
          const nextMeals = {};
          for (const slot of MEAL_TYPES) {
            nextMeals[slot] = (d.meals?.[slot] || []).map((entry) =>
              String(entry?.dish || "").toLowerCase().trim() === oldName
                ? { ...entry, dish: newName }
                : entry
            );
          }
          return { ...d, meals: nextMeals };
        });
        handleUpdateMenu({ ...latest.menu, days: updatedDays });
        return { ok: true, fromDish: oldName, toDish: newName };
      },
      async rename_favourite(action) {
        const oldNeedle = String(action.args?.oldName || action.args?.fromName || action.args?.name || "").toLowerCase().trim();
        const newName = String(action.args?.newName || action.args?.toName || "").trim().slice(0, 80);
        if (!oldNeedle || !newName) return { ok: false, reason: "Missing favourite name." };
        let changed = false;
        persistState((prev) => ({
          ...prev,
          favourites: (prev.favourites || []).map((f) => {
            if (String(f?.name || "").toLowerCase().includes(oldNeedle)) {
              changed = true;
              return { ...f, name: newName };
            }
            return f;
          })
        }));
        return { ok: changed, newName };
      },
      async plan_day(action) {
        const day = action.args?.day === "tomorrow" ? "tomorrow" : "today";
        if (day === "tomorrow") {
          handleGenerateTomorrowPlan();
          setSelectedDayKey(tomorrowKey);
        } else {
          handleGenerateTodayPlan();
          setSelectedDayKey(todayKey);
        }
        return { day };
      },
      async set_goal(action) {
        const goal = action.args?.goal;
        if (latest.profile && (goal === "lose" || goal === "maintain" || goal === "gain")) {
          handleSaveProfileFromYou({ ...latest.profile, goal });
        }
        return { goal };
      },
      async set_diet(action) {
        const diet = action.args?.diet;
        if (latest.profile && (diet === "veg" || diet === "egg" || diet === "nonveg")) {
          handleSaveProfileFromYou({ ...latest.profile, diet });
        }
        return { diet };
      },
      async set_activity(action) {
        const activity = action.args?.activity;
        if (latest.profile && (activity === "sitting" || activity === "walking" || activity === "sport")) {
          handleSaveProfileFromYou({ ...latest.profile, activity });
        }
        return { activity };
      },
      async add_dislike(action) {
        const dish = String(action.args?.dish || action.args?.value || "").trim();
        if (dish) {
          const next = normalizeDislikes([...(latest.preferences?.dislikes || []), dish]);
          handleUpdatePreferences({ ...(latest.preferences || {}), dislikes: next });
        }
        return { dish };
      },
      async remove_dislike(action) {
        const dish = String(action.args?.dish || action.args?.value || "").toLowerCase();
        const next = (latest.preferences?.dislikes || []).filter(
          (d) => String(d).toLowerCase() !== dish
        );
        handleUpdatePreferences({ ...(latest.preferences || {}), dislikes: next });
        return { dish };
      },
      async add_allergy(action) {
        const val = action.value || action.args?.value;
        if (val) {
          const next = normalizeAllergies([...(latest.preferences?.allergies || []), val]);
          handleUpdatePreferences({ ...(latest.preferences || {}), allergies: next });
        }
        return { value: val };
      },
      async remove_allergy(action) {
        const val = action.value || action.args?.value;
        const next = (latest.preferences?.allergies || []).filter((a) => a !== val);
        handleUpdatePreferences({ ...(latest.preferences || {}), allergies: next });
        return { value: val };
      },
      async set_weight(action) {
        const kg = Number(action.value ?? action.args?.value);
        if (Number.isFinite(kg) && kg >= 20 && kg <= 300) {
          handleSaveWeight(todayKey, kg);
          if (latest.profile) {
            handleSaveProfileFromYou({ ...latest.profile, weightKg: kg });
          }
        }
        return { kg };
      },
      async set_height(action) {
        const cm = Number(action.value ?? action.args?.value);
        if (latest.profile && Number.isFinite(cm) && cm >= 100 && cm <= 240) {
          handleSaveProfileFromYou({ ...latest.profile, heightCm: cm });
        }
        return { cm };
      },
      async set_age(action) {
        const age = Math.round(Number(action.value ?? action.args?.value));
        if (latest.profile && Number.isFinite(age) && age >= 18 && age <= 100) {
          handleSaveProfileFromYou({ ...latest.profile, age });
        }
        return { age };
      },
      async delete_meal(action) {
        const explicitIds = Array.isArray(action.mealIds)
          ? action.mealIds
          : Array.isArray(action.args?.mealIds)
            ? action.args.mealIds
            : action.args?.mealId
              ? [action.args.mealId]
              : [];
        if (explicitIds.length > 0) {
          handleDeleteMeals(explicitIds);
          return { deletedIds: explicitIds };
        }
        const targets = findMealsToDelete({
          meals: latest.meals,
          todayKey,
          day: action.args?.day || "today",
          mealType: action.args?.mealType || activeMealType
        });
        if (targets.length > 0) {
          handleDeleteMeals([targets[0].id]);
          return { deletedIds: [targets[0].id] };
        }
        return { deletedIds: [] };
      },
      async clear_day(action) {
        const dayKey = action.args?.day === "tomorrow" ? tomorrowKey : todayKey;
        persistState((prev) => ({
          ...prev,
          meals: prev.meals.filter((m) => m.dayKey !== dayKey)
        }));
        return { dayKey };
      },
      async delete_workout() {
        const last = (latest.workoutLogs || [])[0];
        if (last?.id) handleDeleteWorkoutLog(last.id);
        return { workout: last || null };
      },
      async delete_favourite(action) {
        const needle = String(action.args?.name || "").toLowerCase();
        const hit = (latest.favourites || []).find((f) =>
          String(f?.name || "").toLowerCase().includes(needle)
        );
        if (hit?.id) handleRemoveFavourite(hit.id);
        return { favourite: hit || null };
      },
      async delete_note() {
        handleSaveNote(todayKey, "");
        return { cleared: true };
      }
    };
  }, [
    todayKey,
    tomorrowKey,
    activeMealType,
    appendMealWithNotice,
    persistState,
    handleAtePlannedHome,
    handleLogFavourite,
    handleSameAsLastTime,
    handleUpdateMeal,
    handleAddWater,
    handleUndoWater,
    handleSaveWorkoutLog,
    handleDeleteWorkoutLog,
    handleSaveFavourite,
    handleSaveNote,
    navigateAgentPage,
    handleSavePlanForDate,
    handleGenerateTomorrowPlan,
    handleGenerateTodayPlan,
    handleSaveProfileFromYou,
    handleUpdatePreferences,
    handleSaveWeight,
    handleRemoveFavourite,
    handleUpdatePlanMealItems,
    handleUpdateMenu,
    handleDeleteMeals
  ]);

  const processAgentResponse = useCallback(
    async (res, transcript) => {
      const cleanTranscript = String(res?.transcript || transcript || "").trim();
      const batchKey = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      // Re-run local privacy check on returned voice transcripts
      const transcriptPrivacy = interceptPrivateCommand(cleanTranscript);
      if (transcriptPrivacy?.matched) {
        setAgentFlow({
          mode: "private",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: { transcript: cleanTranscript, privateChange: transcriptPrivacy }
        });
        return;
      }

      if (res?.clarify) {
        setAgentFlow({
          mode: "which",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: { transcript: cleanTranscript, clarify: res.clarify }
        });
        return;
      }

      if (res?.cantDo) {
        setAgentFlow({
          mode: "cantdo",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: { transcript: cleanTranscript, cantDo: res.cantDo }
        });
        return;
      }

      const actions =
        Array.isArray(res?.actions) && res.actions.length > 0
          ? res.actions
          : res?.intent === "log_meal" && Array.isArray(res?.items)
            ? [
                {
                  id: "legacy-1",
                  type: "log_meal",
                  tier: "do",
                  args: { day: res.day, mealType: res.mealType, items: res.items },
                  nutrition: { items: res.items, totals: res.totals }
                }
              ]
            : res?.intent === "swap_plan"
              ? [
                  {
                    id: "legacy-1",
                    type: "swap_dish",
                    tier: "confirm",
                    args: {
                      day: res.day,
                      mealType: res.mealType,
                      fromDish: res.fromDish,
                      toDish: res.toDish
                    }
                  }
                ]
              : res?.intent === "delete_meal"
                ? [
                    {
                      id: "legacy-1",
                      type: "delete_meal",
                      tier: "delete",
                      args: { day: res.day, mealType: res.mealType }
                    }
                  ]
                : [];

      if (actions.length === 0) {
        setAgentFlow({
          mode: "cantdo",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: {
            transcript: cleanTranscript,
            cantDo: { category: "unknown" }
          }
        });
        return;
      }

      const handlers = buildAgentHandlers();
      const outcome = await executeAgentActions(actions, handlers, {
        lock: agentLockRef.current,
        batchKey
      });

      if (outcome.sensitiveAction) {
        return;
      }

      if (outcome.answerActions?.length > 0 && outcome.doneActions.length === 0) {
        const latest = stateRef.current;
        const baseTargets = latest.profile ? computeTargets(latest.profile) : null;
        const dayMealsNow = getMealsForLogicalDay(latest.meals, todayKey);
        const dayWorkoutsNow = getWorkoutsForDay(latest.workoutLogs, todayKey);
        const bal = computeDailyCalorieBalance({
          targetsResult: baseTargets?.valid ? baseTargets : null,
          dayMeals: dayMealsNow,
          dayWorkouts: dayWorkoutsNow,
          profile: latest.profile
        });
        const effTargets =
          baseTargets?.valid && bal.workoutBurnKcal > 0 && bal.effectiveIntakeBudgetKcal > 0
            ? { ...baseTargets, kcal: bal.effectiveIntakeBudgetKcal }
            : baseTargets?.valid
              ? baseTargets
              : null;
        const answerData = buildCodeAnswer(outcome.answerActions[0], {
          dayMeals: dayMealsNow,
          meals: latest.meals,
          targets: effTargets,
          menu: latest.menu,
          menuDay: findMenuDayForDate(latest.menu, todayKey),
          activePlan: latest.plansByDate?.[todayKey] || null,
          canteenItems: Array.isArray(latest.canteen?.items) ? latest.canteen.items : [],
          diet: latest.profile?.diet || "nonveg",
          allergies: latest.preferences?.allergies || [],
          dislikes: latest.preferences?.dislikes || [],
          waterByDate: latest.waterByDate || {},
          todayKey
        });
        setAgentFlow({
          mode: "advice",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: {
            transcript: cleanTranscript,
            answerData,
            pendingAction: outcome.pendingAction
          }
        });
        return;
      }

      if (
        outcome.doneActions.length === 1 &&
        outcome.doneActions[0]?.action?.type === "add_water" &&
        !outcome.pendingAction
      ) {
        setAgentFlow(null);
        return;
      }

      if (outcome.doneActions.length > 0) {
        setAgentFlow({
          mode: "logged",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: {
            transcript: cleanTranscript,
            doneActions: outcome.doneActions,
            pendingAction: outcome.pendingAction
          }
        });
        return;
      }

      if (outcome.pendingAction?.tier === "delete") {
        setAgentFlow({
          mode: "delete",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: {
            transcript: cleanTranscript,
            pendingAction: outcome.pendingAction
          }
        });
        return;
      }

      if (outcome.pendingAction?.tier === "confirm") {
        setAgentFlow({
          mode: "change",
          initialText: cleanTranscript,
          transcript: cleanTranscript,
          batchKey,
          resultData: {
            transcript: cleanTranscript,
            pendingAction: outcome.pendingAction
          }
        });
      }
    },
    [buildAgentHandlers, todayKey]
  );

  const buildCurrentCommandContext = useCallback(() => {
    const latest = stateRef.current;
    const baseTargets = latest.profile ? computeTargets(latest.profile) : null;
    const dayMealsNow = getMealsForLogicalDay(latest.meals, todayKey);
    const bal = computeDailyCalorieBalance({
      targetsResult: baseTargets?.valid ? baseTargets : null,
      dayMeals: dayMealsNow,
      dayWorkouts: getWorkoutsForDay(latest.workoutLogs, todayKey),
      profile: latest.profile
    });
    const effTargets =
      baseTargets?.valid && bal.workoutBurnKcal > 0 && bal.effectiveIntakeBudgetKcal > 0
        ? { ...baseTargets, kcal: bal.effectiveIntakeBudgetKcal }
        : baseTargets?.valid
          ? baseTargets
          : null;
    const menuDayNow = findMenuDayForDate(latest.menu, todayKey);
    const menuDishes = menuDayNow
      ? MEAL_TYPES.flatMap((slot) =>
          (menuDayNow.meals?.[slot] || []).map((entry) =>
            typeof entry === "string" ? entry : entry?.dish || ""
          )
        ).filter(Boolean)
      : [];
    return buildCommandContext(
      {
        menuDishes,
        favourites: latest.favourites || [],
        todayMeals: dayMealsNow,
        targets: effTargets,
        activeMealType
      },
      effTargets,
      new Date()
    );
  }, [todayKey, activeMealType]);

  const handleOpenAsk = useCallback((initialText = "") => {
    audioRecorderRef.current?.cancel?.();
    setPhotoFlow(null);
    setCommandError("");
    pushHistoryState("ask");
    setAgentFlow({
      mode: "ask",
      initialText: String(initialText || ""),
      transcript: "",
      resultData: null
    });
  }, []);

  const handleSubmitAgentText = useCallback(
    async (text) => {
      const clean = String(text || "").trim();
      if (!clean) return;

      const privacy = interceptPrivateCommand(clean);
      if (privacy?.matched) {
        setAgentFlow({
          mode: "private",
          initialText: clean,
          transcript: clean,
          resultData: { transcript: clean, privateChange: privacy }
        });
        return;
      }

      if (isOffline) {
        setAgentFlow({
          mode: "ask",
          initialText: clean,
          transcript: clean,
          resultData: { error: "You’re offline right now. Tapping still works." }
        });
        return;
      }

      commandAbortRef.current?.abort();
      const controller = new AbortController();
      commandAbortRef.current = controller;
      setIsCommandBusy(true);
      setCommandError("");

      try {
        const latest = stateRef.current;
        const context = buildCurrentCommandContext();
        const hints = getMenuDishNames(latest.menu, todayKey, activeMealType);
        const res = await sendVoiceOrTextCommand({
          text: clean,
          hints,
          context,
          deviceId: latest.deviceId,
          signal: controller.signal
        });
        if (!controller.signal.aborted) {
          await processAgentResponse(res, clean);
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          setAgentFlow({
            mode: "ask",
            initialText: clean,
            transcript: clean,
            resultData: { error: err?.message || "Something went slow. Tapping still works." }
          });
        }
      } finally {
        if (commandAbortRef.current === controller) {
          commandAbortRef.current = null;
          setIsCommandBusy(false);
        }
      }
    },
    [isOffline, todayKey, activeMealType, buildCurrentCommandContext, processAgentResponse]
  );

  const handleSubmitAgentAudio = useCallback(
    async (audioBlob) => {
      if (!audioBlob) return;
      if (isOffline) {
        setAgentFlow({
          mode: "ask",
          initialText: "",
          transcript: "",
          resultData: { error: "You’re offline right now. Tapping still works." }
        });
        return;
      }

      commandAbortRef.current?.abort();
      const controller = new AbortController();
      commandAbortRef.current = controller;
      setIsCommandBusy(true);
      setCommandError("");

      try {
        const latest = stateRef.current;
        const context = buildCurrentCommandContext();
        const hints = getMenuDishNames(latest.menu, todayKey, activeMealType);
        const res = await sendVoiceOrTextCommand({
          audioBlob,
          hints,
          context,
          deviceId: latest.deviceId,
          signal: controller.signal
        });
        if (!controller.signal.aborted) {
          await processAgentResponse(res, res?.transcript || "");
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          setAgentFlow({
            mode: "ask",
            initialText: "",
            transcript: "",
            resultData: {
              error: err?.message || "Could not understand that recording. Tapping still works."
            }
          });
        }
      } finally {
        if (commandAbortRef.current === controller) {
          commandAbortRef.current = null;
          setIsCommandBusy(false);
        }
      }
    },
    [isOffline, todayKey, activeMealType, buildCurrentCommandContext, processAgentResponse]
  );

  const handleStartListening = useCallback(async () => {
    setPhotoFlow(null);
    setCommandError("");
    pushHistoryState("listening");
    setAgentFlow({
      mode: "listening",
      initialText: "",
      transcript: "",
      resultData: null
    });
    try {
      const recorder = createAudioRecorder({
        onAutoStop: (recorded) => {
          if (recorded?.blob) handleSubmitAgentAudio(recorded.blob);
        },
        onError: (err) => {
          setAgentFlow({
            mode: "ask",
            initialText: "",
            transcript: "",
            resultData: { error: err?.message || "Could not access microphone. You can type instead." }
          });
        }
      });
      audioRecorderRef.current = recorder;
      await recorder.start();
    } catch (err) {
      setAgentFlow({
        mode: "ask",
        initialText: "",
        transcript: "",
        resultData: { error: err?.message || "Could not access microphone. You can type instead." }
      });
    }
  }, [handleSubmitAgentAudio]);

  const handleStopListening = useCallback(async () => {
    const recorder = audioRecorderRef.current;
    audioRecorderRef.current = null;
    if (!recorder) {
      setAgentFlow((prev) => (prev ? { ...prev, mode: "ask" } : null));
      return;
    }
    try {
      const result = await recorder.stop();
      if (result?.blob) {
        await handleSubmitAgentAudio(result.blob);
      } else {
        setAgentFlow(null);
      }
    } catch (err) {
      setAgentFlow({
        mode: "ask",
        initialText: "",
        transcript: "",
        resultData: { error: err?.message || "No audio captured. Try typing instead." }
      });
    }
  }, [handleSubmitAgentAudio]);

  const handleConfirmAgentAction = useCallback(
    async (action) => {
      if (!action) {
        setAgentFlow(null);
        return;
      }
      const handlers = buildAgentHandlers();
      const batchKey = agentFlow?.batchKey || `confirm-${Date.now()}`;
      const confirmResult = await confirmPendingAction(action, handlers, {
        lock: agentLockRef.current,
        batchKey
      });
      if (!confirmResult.ok && !confirmResult.skipped) {
        setAgentFlow((prev) =>
          prev
            ? {
                ...prev,
                resultData: {
                  ...(prev.resultData || {}),
                  error: confirmResult.reason || "Could not apply that change."
                }
              }
            : null
        );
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

  const agentSuggestions = useMemo(
    () => buildTimeAwareSuggestions(activePlateMenuDay, new Date()),
    [activePlateMenuDay]
  );

  const agentAppContext = useMemo(
    () => ({
      meals: appState.meals,
      plansByDate: appState.plansByDate,
      menu: appState.menu,
      canteen: appState.canteen,
      canteenItems: Array.isArray(appState.canteen?.items) ? appState.canteen.items : [],
      todayKey,
      tomorrowKey,
      profile: appState.profile,
      targets: effectiveTodayTargets,
      preferences: safePreferences,
      activeMealType
    }),
    [
      appState.meals,
      appState.plansByDate,
      appState.menu,
      appState.canteen,
      todayKey,
      tomorrowKey,
      appState.profile,
      effectiveTodayTargets,
      safePreferences,
      activeMealType
    ]
  );

  const messReportCard = useMemo(
    () =>
      computeMessReportCard({
        meals: appState.meals,
        menu: appState.menu,
        targets: targetsResult?.valid ? targetsResult : null,
        profile: appState.profile,
        preferences: safePreferences,
        todayKey
      }),
    [appState.meals, appState.menu, targetsResult, appState.profile, safePreferences, todayKey]
  );

  const currentTrayItems = useMemo(() => {
    const mealLogs = (activeDayMeals || []).filter((m) => m.mealType === activeMealType);
    if (mealLogs.length > 0) {
      return mealLogs.flatMap((m) => m.items || []);
    }
    return Array.isArray(activePlatePlan?.meals?.[activeMealType])
      ? activePlatePlan.meals[activeMealType]
      : [];
  }, [activeDayMeals, activeMealType, activePlatePlan]);

  const latestWeightKg = useMemo(() => {
    if (safeWeightLog.length === 0) return appState.profile?.weightKg || 65;
    const sorted = [...safeWeightLog].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    return sorted[0]?.weightKg || appState.profile?.weightKg || 65;
  }, [safeWeightLog, appState.profile?.weightKg]);

  // First-time onboarding flow (Welcome -> Under18 / MenuAsk -> MenuRead -> You)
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
          onMenuSaved={(menu) => handleUpdateMenu(menu)}
          onComplete={({ profile, preferences, menu }) => {
            if (menu) handleUpdateMenu(menu);
            applyProfileAndPrefsUpdate({
              nextProfile: profile || null,
              nextPrefs: preferences || safePreferences,
              extraState: { ageConfirmed: true, setupDismissed: true }
            });
            setOnboardingActive(false);
            setScreenStack([{ page: "home" }]);
          }}
          onSkipMenu={() => {
            // Stay on You step inside FirstTimeFlow
          }}
          onSkipAll={({ preferences, menu }) => {
            if (menu) handleUpdateMenu(menu);
            persistState((prev) => ({
              ...prev,
              ageConfirmed: true,
              setupDismissed: true,
              preferences: preferences || prev.preferences || { allergies: [], dislikes: [] }
            }));
            setOnboardingActive(false);
            setScreenStack([{ page: "home" }]);
          }}
        />
      </div>
    );
  }

  let activeContent = null;

  if (photoFlow) {
    activeContent = (
      <PhotoFlow
        mode={photoFlow.mode}
        mealType={photoFlow.mealType || activeMealType}
        photoUrl={photoFlow.photoUrl}
        foundItems={photoFlow.foundItems || []}
        loggedMeal={photoFlow.loggedMeal}
        dayTotals={activeDayTotals}
        targets={homeTargets}
        initialSelectedIndex={photoFlow.initialSelectedIndex}
        onSelectFile={handleSelectPhotoFlowFile}
        onCancel={closePhotoFlow}
        onBack={closePhotoFlow}
        onUndo={() => {
          if (!photoFlow.isPlanEdit && photoFlow.loggedMeal?.id) {
            handleDeleteMeal(photoFlow.loggedMeal.id);
          }
          closePhotoFlow();
        }}
        onUpdateMeal={(mealId, updatedItems) => {
          if (photoFlow.isPlanEdit) {
            handleUpdatePlanMealItems(photoFlow.planDayKey, photoFlow.mealType, updatedItems);
            setPhotoFlow((prev) =>
              prev ? { ...prev, loggedMeal: { ...prev.loggedMeal, items: updatedItems } } : null
            );
            return;
          }
          const target = stateRef.current.meals.find((m) => m.id === mealId) || photoFlow.loggedMeal;
          if (!target) return;
          const nextMeal = { ...target, items: updatedItems };
          handleUpdateMeal(nextMeal);
          setPhotoFlow((prev) => (prev ? { ...prev, loggedMeal: nextMeal } : null));
        }}
        onRemoveItem={(mealId, itemIndex) => {
          const baseItems = photoFlow.loggedMeal?.items || [];
          const nextItems = baseItems.filter((_, idx) => idx !== itemIndex);
          if (photoFlow.isPlanEdit) {
            handleUpdatePlanMealItems(photoFlow.planDayKey, photoFlow.mealType, nextItems);
            setPhotoFlow((prev) =>
              prev ? { ...prev, loggedMeal: { ...prev.loggedMeal, items: nextItems } } : null
            );
            return;
          }
          const target = stateRef.current.meals.find((m) => m.id === mealId) || photoFlow.loggedMeal;
          if (!target) return;
          const nextMeal = { ...target, items: nextItems };
          handleUpdateMeal(nextMeal);
          setPhotoFlow((prev) => (prev ? { ...prev, loggedMeal: nextMeal } : null));
        }}
        onSaveFavourite={(meal) => {
          if (!meal) return;
          handleSaveFavourite({
            id: generateUuidV4(),
            name: `${meal.mealType || activeMealType} meal`,
            mealType: meal.mealType || activeMealType,
            items: meal.items || []
          });
        }}
        canSaveFavourite={safeFavourites.length < MAX_FAVOURITES}
        onDone={closePhotoFlow}
        onOpenAskForFix={(prefill) => {
          closePhotoFlow();
          handleOpenAsk(prefill || "");
        }}
        errorMessage={analyzeError}
        onRetry={() => lastPhotoFile && handleSelectPhotoFlowFile(lastPhotoFile)}
      />
    );
  } else if (agentFlow) {
    activeContent = (
      <AgentFlow
        mode={agentFlow.mode}
        initialText={agentFlow.initialText}
        transcript={agentFlow.transcript}
        suggestions={agentSuggestions}
        resultData={agentFlow.resultData}
        appContext={agentAppContext}
        isBusy={isCommandBusy}
        isOffline={isOffline}
        onClose={() => {
          audioRecorderRef.current?.cancel?.();
          commandAbortRef.current?.abort();
          setAgentFlow(null);
        }}
        onSubmitText={handleSubmitAgentText}
        onSubmitAudio={handleSubmitAgentAudio}
        onConfirmAction={handleConfirmAgentAction}
        onDeclineAction={() => setAgentFlow(null)}
        onUndoAction={handleUndoAgentAction}
        onPickClarifyOption={(option) => {
          const text = typeof option === "string" ? option : option?.label || option?.value || "";
          if (text) handleSubmitAgentText(text);
        }}
        onOpenPage={navigateAgentPage}
        onOpenTray={() => {
          setAgentFlow(null);
          pushPage("tray");
        }}
        onOpenCamera={() => handleOpenCameraFlow(activeMealType)}
        onOpenAsk={() => handleOpenAsk("")}
        onStartListening={handleStartListening}
        onStopListening={handleStopListening}
        onFixDish={(dish, meal, index) => {
          setAgentFlow(null);
          handleOpenFixDish(dish, meal, index);
        }}
        onRetry={() => {
          if (agentFlow.initialText) handleSubmitAgentText(agentFlow.initialText);
        }}
      />
    );
  } else {
    switch (currentPage) {
      case "tray":
        activeContent = (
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
        break;

      case "week":
        activeContent = (
          <WeekScreen
            reportCard={messReportCard}
            meals={appState.meals}
            menu={appState.menu}
            targets={targetsResult?.valid ? targetsResult : null}
            profile={appState.profile}
            preferences={safePreferences}
            todayKey={todayKey}
            onBack={popOne}
            onSelectDay={(dayKey) => pushPage("day", { dayKey })}
            onOpenReport={() => pushPage("report")}
            onOpenNumbers={() => pushPage("numbers")}
          />
        );
        break;

      case "day": {
        const dayKey = currentRoute.params?.dayKey || selectedDayKey || todayKey;
        activeContent = (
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
        break;
      }

      case "report":
        activeContent = (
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
        break;

      case "numbers":
        activeContent = (
          <NumbersScreen
            meals={appState.meals}
            targets={targetsResult?.valid ? targetsResult : null}
            waterByDate={safeWaterByDate}
            weightLog={safeWeightLog}
            todayKey={todayKey}
            initialFocus={currentRoute.params?.initialFocus}
            onBack={popOne}
            onSaveWeight={handleSaveWeight}
          />
        );
        break;

      case "more":
        activeContent = (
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
        break;

      case "menu":
        activeContent = (
          <MessMenuScreen
            menu={appState.menu}
            allergies={safePreferences.allergies}
            onBack={popOne}
            onUpdateMenu={handleUpdateMenu}
            onReplaceMenu={() => pushPage("menu-upload")}
            onOpenCanteen={() => pushPage("canteen")}
          />
        );
        break;

      case "menu-upload":
        activeContent = (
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
        break;

      case "you":
        activeContent = (
          <YouTargetsScreen
            profile={appState.profile}
            preferences={safePreferences}
            onBack={popOne}
            onSaveProfile={(nextProfile) => {
              handleSaveProfileFromYou(nextProfile);
              popOne();
            }}
            onUpdatePreferences={handleUpdatePreferences}
          />
        );
        break;

      case "allergies":
        activeContent = (
          <AllergiesDislikesScreen
            allergies={safePreferences.allergies}
            dislikes={safePreferences.dislikes}
            onBack={popOne}
            onChangePreferences={handleUpdatePreferences}
          />
        );
        break;

      case "favourites":
        activeContent = (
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
        break;

      case "canteen":
        activeContent = (
          <CanteenScreen
            deviceId={appState.deviceId}
            canteen={appState.canteen}
            allergies={safePreferences.allergies}
            onBack={popOne}
            onUpdateCanteen={handleUpdateCanteen}
          />
        );
        break;

      case "sources":
        activeContent = <SourcesScreen onBack={popOne} />;
        break;

      case "account":
        activeContent = (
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
        break;

      case "wipe":
        activeContent = (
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
        break;

      case "gym":
        activeContent = (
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
        break;

      case "machine":
        activeContent = <MachineScreen deviceId={appState.deviceId} onBack={popOne} />;
        break;

      case "hevy":
        activeContent = (
          <HevyImportScreen
            deviceId={appState.deviceId}
            weightKg={latestWeightKg}
            workoutLogs={safeWorkoutLogs}
            onMergeWorkoutLogs={handleMergeWorkoutLogs}
            onBack={popOne}
          />
        );
        break;

      case "workouts":
        activeContent = (
          <PastWorkoutsScreen
            workoutLogs={safeWorkoutLogs}
            weightKg={latestWeightKg}
            todayKey={todayKey}
            onSaveWorkoutLog={handleSaveWorkoutLog}
            onDeleteWorkoutLog={handleDeleteWorkoutLog}
            onBack={popOne}
          />
        );
        break;

      case "home":
      default:
        activeContent = (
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
            onOpenWeek={() => pushPage("week")}
            onOpenMore={() => pushPage("more")}
            onOpenTray={() => pushPage("tray")}
            onOpenAsk={() => handleOpenAsk("")}
            onStartListening={handleStartListening}
            onOpenCamera={(slot) => handleOpenCameraFlow(slot || activeMealType)}
            onOpenFixDish={handleOpenFixDish}
            onAtePlannedMeal={handleAtePlannedHome}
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
        break;
    }
  }

  return (
    <div className="pc-app-root">
      {storageNotice ? (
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
          <span>{storageNotice}</span>
          <button
            type="button"
            aria-label="Dismiss storage notice"
            onClick={() => setStorageNotice("")}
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
      ) : null}

      {activeContent}

      {undoEntry ? (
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
              onClick={handleUndoToastAction}
              style={{
                minHeight: 44,
                padding: "0 12px",
                border: 0,
                borderRadius: 10,
                background: "transparent",
                color: "var(--marker)",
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
              onClick={handleDismissUndo}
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
      ) : null}
    </div>
  );
}
