import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountModal } from "./components/AccountModal.jsx";
import { AgeGate } from "./components/AgeGate.jsx";
import { AllergyStep } from "./components/AllergyStep.jsx";
import { AppDrawer } from "./components/AppDrawer.jsx";
import { BottomNav } from "./components/BottomNav.jsx";
import { DescribeSheet } from "./components/DescribeSheet.jsx";
import { DiaryView } from "./components/DiaryView.jsx";
import { DisclaimerBanner } from "./components/DisclaimerBanner.jsx";
import { FoodSearchModal } from "./components/FoodSearchModal.jsx";
import { AlertIcon, CloseIcon } from "./components/Icons.jsx";
import { MealEditorView } from "./components/MealEditorView.jsx";
import { MenuPickerSheet } from "./components/MenuPickerSheet.jsx";
import { MessReportCardView } from "./components/MessReportCardView.jsx";
import { QuickLogSheet } from "./components/QuickLogSheet.jsx";
import { SetupScreen } from "./components/SetupScreen.jsx";
import { ThisWeekView } from "./components/ThisWeekView.jsx";
import { UndoBanner } from "./components/UndoBanner.jsx";
import { WaterModal } from "./components/WaterModal.jsx";
import { NoteModal, WeightModal } from "./components/WeightNoteModals.jsx";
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
import { HomeView, pickInitialMealType } from "./home/index.js";
import { PhotoFlow } from "./photo/index.js";
import { TrayScreen } from "./tray/index.js";
import { createAudioRecorder } from "./lib/audioRecorder.js";
import { normalizeAllergies, normalizeDislikes } from "./lib/allergens.js";
import {
  fetchAccountState,
  fetchMe,
  logoutAccount,
  saveAccountState
} from "./lib/accountClient.js";
import { analyzePlatePhoto } from "./lib/analyzeClient.js";
import {
  computeDailyCalorieBalance,
  getWorkoutsForDay
} from "./lib/calorieBalance.js";
import { resolveDishByName, sendVoiceOrTextCommand } from "./lib/commandClient.js";
import {
  findMealToDelete,
  parseLocalCommand,
  resolvePlanSwap
} from "./lib/commandRouter.js";
import {
  getDefaultMealType,
  getLogicalDayKey,
  MEAL_TYPES,
  shiftDayKey
} from "./lib/dayBoundary.js";
import {
  filterMenuForDiet,
  filterPlanForPreferences,
  reconcilePlansForPreferences
} from "./lib/dietFilter.js";
import { mergeImportedWorkouts } from "./lib/hevyImport.js";
import { preparePhotoForUpload } from "./lib/imageResize.js";
import { computeMessReportCard } from "./lib/messReportCard.js";
import { computeNextBestBite } from "./lib/nextBestBite.js";
import { calculateMealTotals, formatNumber, normalizeAnalyzedItem } from "./lib/nutrition.js";
import { computeDishNutrition, lookupDishPortion } from "./lib/portions.js";
import { adjustRemainingPlan, detectMealDeviation } from "./lib/planAdjust.js";
import {
  findMenuDayForDate,
  generateDayPlan,
  getMenuDishNames
} from "./lib/planClient.js";
import {
  buildAteAsPlannedMeal,
  buildMealFromFavourite,
  canUseAteAsPlanned,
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
import { MenuTab } from "./tabs/MenuTab.jsx";
import { PhotoTab } from "./tabs/PhotoTab.jsx";
import { ProgressTab } from "./tabs/ProgressTab.jsx";
import { TodayTab } from "./tabs/TodayTab.jsx";
import { WorkoutTab } from "./tabs/WorkoutTab.jsx";
import { YouTab } from "./tabs/YouTab.jsx";

function getLatestWeightKg(weightLog) {
  if (!Array.isArray(weightLog) || weightLog.length === 0) return null;
  const sorted = [...weightLog]
    .filter((entry) => entry && typeof entry.weightKg === "number" && Number.isFinite(entry.weightKg))
    .sort((a, b) => {
      if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? 1 : -1;
      return (b.timestamp || 0) - (a.timestamp || 0);
    });
  return sorted[0]?.weightKg ?? null;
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
    if (reconciled.changed) {
      const nextInitial = {
        ...loaded.state,
        plansByDate: reconciled.plansByDate
      };
      storage.saveState(nextInitial);
      return { ...loaded, state: nextInitial };
    }
    return loaded;
  }, [storage]);

  const [appState, setAppState] = useState(initialLoad.state);
  const stateRef = useRef(initialLoad.state);
  const [storageNotice, setStorageNotice] = useState(initialLoad.error?.message || "");
  const [showAllergyOnboarding, setShowAllergyOnboarding] = useState(false);

  const [activeTab, setActiveTab] = useState("today");
  const previousTabRef = useRef("today");
  const [selectedDayKey, setSelectedDayKey] = useState(() => getLogicalDayKey(new Date()));
  const [activeMealType, setActiveMealType] = useState(() => getDefaultMealType(new Date()));
  const [editingMealId, setEditingMealId] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Round 1 Storyboard full-screen state
  const [trayViewOpen, setTrayViewOpen] = useState(false);
  const [photoFlow, setPhotoFlow] = useState(null);
  const [agentFlow, setAgentFlow] = useState(null);
  const [activeAddBite, setActiveAddBite] = useState(null);
  const [activeAdjust, setActiveAdjust] = useState(null);
  const [waterToast, setWaterToast] = useState(null);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine === false : false
  );
  const agentLockRef = useRef(null);
  if (!agentLockRef.current) {
    agentLockRef.current = createActionLock();
  }
  const audioRecorderRef = useRef(null);
  const hasPickedInitialMealRef = useRef(false);
  const photoFlowUrlRef = useRef("");
  const lastActionUndoRef = useRef(null);

  // Plate Home overlay state (kept for backward compatibility)
  const [plateOverlay, setPlateOverlay] = useState(null);
  const [isCommandBusy, setIsCommandBusy] = useState(false);
  const [commandBusyLabel, setCommandBusyLabel] = useState("");
  const [commandError, setCommandError] = useState("");
  const [planUndoSnapshot, setPlanUndoSnapshot] = useState(null);
  const [overlayPhotoUrl, setOverlayPhotoUrl] = useState("");
  const commandAbortRef = useRef(null);

  // Quick-log sheets & modals
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [quickLogMealType, setQuickLogMealType] = useState(() => getDefaultMealType(new Date()));
  const [describeOpen, setDescribeOpen] = useState(false);
  const [menuPickerOpen, setMenuPickerOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [waterModalOpen, setWaterModalOpen] = useState(false);
  const [weightModalOpen, setWeightModalOpen] = useState(false);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);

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
      if (syncTimerRef.current) {
        window.clearTimeout(syncTimerRef.current);
      }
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
    window.scrollTo(0, 0);
  }, [activeTab, plateOverlay?.mode, trayViewOpen, photoFlow?.mode, agentFlow?.mode]);

  useEffect(() => {
    return () => {
      if (overlayPhotoUrl) {
        URL.revokeObjectURL(overlayPhotoUrl);
      }
    };
  }, [overlayPhotoUrl]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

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
  const safeGymEquipment = useMemo(
    () => (Array.isArray(appState.gymEquipment) ? appState.gymEquipment : []),
    [appState.gymEquipment]
  );
  const safeWorkoutRoutines = useMemo(
    () => (Array.isArray(appState.workoutRoutines) ? appState.workoutRoutines : []),
    [appState.workoutRoutines]
  );
  const safeWorkoutLogs = useMemo(
    () => (Array.isArray(appState.workoutLogs) ? appState.workoutLogs : []),
    [appState.workoutLogs]
  );

  // Sync helpers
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

  // Check active session cookie on initial load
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

  // Debounced cloud sync whenever signed in and state changes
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
      // Proceed clearing local session view even if request fails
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

  // Workout handlers
  const handleUpdateEquipment = (equipment) => {
    persistState((prev) => ({
      ...prev,
      gymEquipment: Array.isArray(equipment) ? equipment : []
    }));
  };

  const handleSaveRoutines = (newRoutines) => {
    if (!Array.isArray(newRoutines) || newRoutines.length === 0) return;
    persistState((prev) => ({
      ...prev,
      workoutRoutines: [
        ...newRoutines,
        ...(Array.isArray(prev.workoutRoutines) ? prev.workoutRoutines : [])
      ].slice(0, 30)
    }));
  };

  const handleDeleteRoutine = (routineId) => {
    persistState((prev) => ({
      ...prev,
      workoutRoutines: (Array.isArray(prev.workoutRoutines) ? prev.workoutRoutines : []).filter(
        (r) => r && r.id !== routineId
      )
    }));
  };

  const handleSaveWorkoutLog = (workoutLog) => {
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
      message: `${workoutLog.name || "Workout"} logged · ${workoutLog.estimatedKcalBurned || 0} kcal`
    });
  };

  const handleMergeWorkoutLogs = (incomingLogs) => {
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
  };

  const handleDeleteWorkoutLog = (workoutId) => {
    if (!workoutId) return;
    persistState((prev) => ({
      ...prev,
      workoutLogs: (Array.isArray(prev.workoutLogs) ? prev.workoutLogs : []).filter(
        (w) => w && w.id !== workoutId
      )
    }));
  };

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
          const finalPlan = {
            ...(filtered.plan || rawPlan),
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

  const handleConfirmAge = () => {
    persistState((prev) => ({ ...prev, ageConfirmed: true }));
  };

  const handleSaveOnboardingSetup = (profile) => {
    applyProfileAndPrefsUpdate({
      nextProfile: profile,
      extraState: { setupDismissed: true }
    });
    setShowAllergyOnboarding(true);
  };

  const handleSkipOnboardingSetup = () => {
    persistState((prev) => ({
      ...prev,
      setupDismissed: true
    }));
    setShowAllergyOnboarding(false);
  };

  const handleSaveOnboardingAllergies = (prefs) => {
    const cleanPrefs = {
      allergies: normalizeAllergies(prefs?.allergies),
      dislikes: normalizeDislikes(prefs?.dislikes)
    };
    applyProfileAndPrefsUpdate({ nextPrefs: cleanPrefs });
    setShowAllergyOnboarding(false);
  };

  const handleSaveProfileFromYou = (profile) => {
    applyProfileAndPrefsUpdate({
      nextProfile: profile,
      extraState: { setupDismissed: true }
    });
  };

  const handleUpdatePreferences = (nextPrefs) => {
    const cleanPrefs = {
      allergies: normalizeAllergies(nextPrefs?.allergies),
      dislikes: Array.isArray(nextPrefs?.dislikes) ? nextPrefs.dislikes : []
    };
    applyProfileAndPrefsUpdate({ nextPrefs: cleanPrefs });
  };

  const handleUpdateMenu = (menu) => {
    persistState((prev) => ({ ...prev, menu }));
  };

  const handleUpdateCanteen = (canteen) => {
    persistState((prev) => ({ ...prev, canteen }));
  };

  const appendMealWithNotice = useCallback(
    (newMeal, { openEditor = false, offerUndo = false } = {}) => {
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
      if (openEditor) {
        setEditingMealId(mealRecord.id);
        setActiveTab("today");
      }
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

  const handleUpdateMeal = (updatedMeal) => {
    persistState((prev) => ({
      ...prev,
      meals: prev.meals.map((meal) => (meal.id === updatedMeal.id ? updatedMeal : meal))
    }));
  };

  const handleDeleteMeal = (mealId) => {
    const { nextMeals, undoEntry: createdUndo } = deleteMealWithUndo(
      stateRef.current.meals,
      mealId,
      Date.now(),
      UNDO_WINDOW_MS
    );
    if (!createdUndo) return;

    persistState((prev) => ({ ...prev, meals: nextMeals }));
    showUndoToast({ ...createdUndo, kind: "deleted" });
  };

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

    if (entry.kind === "copy-yesterday" && Array.isArray(entry.addedIds)) {
      const idSet = new Set(entry.addedIds);
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.filter((m) => !idSet.has(m.id))
      }));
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
  const handleAddWater = (dayKey, amountMl) => {
    const key = dayKey || todayKey;
    persistState((prev) => ({
      ...prev,
      waterByDate: addWaterToDate(prev.waterByDate, key, amountMl)
    }));
    setLastWaterDelta({ dayKey: key, ml: amountMl });
  };

  const handleUndoWater = (dayKey) => {
    const key = dayKey || todayKey;
    if (!lastWaterDelta || lastWaterDelta.dayKey !== key) return;
    const delta = lastWaterDelta.ml;
    persistState((prev) => ({
      ...prev,
      waterByDate: undoWaterFromDate(prev.waterByDate, key, delta)
    }));
    setLastWaterDelta(null);
  };

  const handleUpdateWaterEntry = (dayKey, entry) => {
    const key = dayKey || todayKey;
    persistState((prev) => ({
      ...prev,
      waterByDate: {
        ...(prev.waterByDate || {}),
        [key]: {
          ml: Math.max(0, Math.round(Number(entry?.ml) || 0)),
          goalMl: Math.max(500, Math.round(Number(entry?.goalMl) || 2500))
        }
      }
    }));
  };

  // Weight & Notes handlers (local-only)
  const handleSaveWeight = (dayKey, weightKg) => {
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
  };

  const handleSaveNote = (dayKey, noteText) => {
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
  };

  // Favourites handlers (max 20)
  const handleSaveFavourite = (favourite) => {
    if (!favourite) return;
    persistState((prev) => {
      const current = Array.isArray(prev.favourites) ? prev.favourites : [];
      if (current.length >= MAX_FAVOURITES) return prev;
      return {
        ...prev,
        favourites: [favourite, ...current]
      };
    });
  };

  const handleRemoveFavourite = (favId) => {
    persistState((prev) => ({
      ...prev,
      favourites: (Array.isArray(prev.favourites) ? prev.favourites : []).filter(
        (f) => f && f.id !== favId
      )
    }));
  };

  const handleLogFavourite = (fav, mealTypeOverride) => {
    tapLockRef.current.run(() => {
      const cloned = buildMealFromFavourite(fav, mealTypeOverride, new Date());
      if (cloned) {
        appendMealWithNotice(cloned, { openEditor: false, offerUndo: true });
      }
    });
  };

  // Quick-log actions
  const handleAteAsPlanned = (mealType) => {
    tapLockRef.current.run(() => {
      const latest = stateRef.current;
      const dayMeals = getMealsForLogicalDay(latest.meals, todayKey);
      const todayPlan = latest.plansByDate?.[todayKey] || null;
      const filterOpts = {
        allergies: latest.preferences?.allergies || [],
        dislikes: latest.preferences?.dislikes || [],
        diet: latest.profile?.diet || "nonveg",
        menu: latest.menu,
        canteen: latest.canteen
      };
      const newMeal = buildAteAsPlannedMeal(todayPlan, dayMeals, mealType, new Date(), filterOpts);
      if (newMeal) {
        appendMealWithNotice(newMeal, { openEditor: false, offerUndo: true });
      }
    });
  };

  const handleSameAsLastTime = (mealType, sourceMealOverride) => {
    tapLockRef.current.run(() => {
      const candidate =
        sourceMealOverride ||
        findSameAsLastTimeCandidate(stateRef.current.meals, mealType, todayKey)?.meal ||
        null;
      const cloned = cloneMealForDay(candidate, mealType, new Date());
      if (cloned) {
        appendMealWithNotice(cloned, { openEditor: false, offerUndo: true });
      }
    });
  };

  const handleLogItemFromSearch = (mealType, item) => {
    if (!item) return;
    const now = Date.now();
    const newMeal = {
      id: generateUuidV4(),
      mealType,
      timestamp: now,
      dayKey: getLogicalDayKey(now),
      items: [item]
    };
    appendMealWithNotice(newMeal, { openEditor: false, offerUndo: true });
  };

  const handleCopyFromYesterday = (targetDayKey) => {
    const dayKey = targetDayKey || selectedDayKey || todayKey;
    const yesterdayKey = shiftDayKey(dayKey, -1);
    const yesterdayMeals = getMealsForLogicalDay(stateRef.current.meals, yesterdayKey);
    if (yesterdayMeals.length === 0) return;

    const nowTs = Date.now();
    const clones = yesterdayMeals.map((source) => {
      const cloned = cloneMealForDay(source, source.mealType, nowTs);
      return { ...cloned, dayKey };
    });

    persistState((prev) => ({
      ...prev,
      meals: [...clones, ...prev.meals]
    }));
    showUndoToast({
      kind: "copy-yesterday",
      addedIds: clones.map((m) => m.id),
      message: `Copied ${clones.length} ${clones.length === 1 ? "meal" : "meals"} from yesterday`
    });
  };

  const handleAddNextBestBite = (suggestion) => {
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
            mealType: suggestion.mealType || getDefaultMealType(now),
            timestamp: now,
            dayKey: getLogicalDayKey(now),
            items: [suggestion.itemPayload]
          },
          { openEditor: false, offerUndo: true }
        );
      }
      if (suggestion.mealId) {
        setDismissedNextBestBiteIds((prev) =>
          prev.includes(suggestion.mealId) ? prev : [...prev, suggestion.mealId]
        );
      }
    });
  };

  const handleDismissNextBestBite = (mealId) => {
    if (!mealId) return;
    setDismissedNextBestBiteIds((prev) => (prev.includes(mealId) ? prev : [...prev, mealId]));
  };

  const handleDeleteAllData = () => {
    analyzeAbortRef.current?.abort();
    todayAbortRef.current?.abort();
    tomorrowAbortRef.current?.abort();
    setTodayPlanError("");
    setTomorrowError("");
    setIsGeneratingToday(false);
    setIsGeneratingTomorrow(false);
    setPreviewUrl("");
    setLastPhotoFile(null);
    setAnalyzeError("");
    setIsAnalyzing(false);
    setEditingMealId(null);
    setUndoEntry(null);
    setLastWaterDelta(null);
    setDismissedNextBestBiteIds([]);
    setShowAllergyOnboarding(false);
    const fresh = storage.clearState();
    stateRef.current = fresh;
    setAppState(fresh);
    setActiveTab("today");
  };

  // Photo analysis flow (kept in memory only)
  const runPhotoAnalysis = async (file, mealTypeOverride) => {
    if (!file) return;
    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    const chosenMealType = mealTypeOverride || photoMealType || getDefaultMealType(new Date());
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
      const rawItems = Array.isArray(result.items) ? result.items : [];
      const newMeal = {
        id: generateUuidV4(),
        mealType: chosenMealType,
        timestamp: now.getTime(),
        dayKey: logDayKey,
        items: rawItems.map((item) => normalizeAnalyzedItem(item, generateUuidV4()))
      };
      const annotatedItems = newMeal.items.map((norm, idx) =>
        rawItems[idx]?.labelPos ? { ...norm, labelPos: rawItems[idx].labelPos } : norm
      );

      appendMealWithNotice(newMeal, { openEditor: false, offerUndo: false });
      setActiveMealType(chosenMealType);
      setActiveTab("today");

      const mealTotals = calculateMealTotals(newMeal.items);
      const existingProtein = calculateMealTotals(
        getMealsForLogicalDay(stateRef.current.meals, logDayKey).flatMap((m) => m.items || [])
      ).protein;
      const targetProtein = targetsResult?.valid ? targetsResult.protein : 0;
      const remainingProtein = targetProtein > 0 ? Math.max(0, Math.round(targetProtein - existingProtein)) : 0;
      const reactionText =
        targetProtein > 0 && remainingProtein === 0
          ? `${Math.round(mealTotals.protein)} g protein, ${formatNumber(mealTotals.kcal)} kcal. That's your protein done for today.`
          : `${Math.round(mealTotals.protein)} g protein, ${formatNumber(mealTotals.kcal)} kcal logged.`;

      setOverlayPhotoUrl(objectUrl);
      setPlateOverlay({
        mode: "photo-logged",
        data: {
          photoUrl: objectUrl,
          meal: { ...newMeal, items: annotatedItems },
          reactionText
        }
      });
      setLastPhotoFile(null);
      setPreviewUrl("");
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

  const handleGlobalFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    runPhotoAnalysis(file, photoMealType);
  };

  // Navigation helpers
  const handleSelectTab = (tab) => {
    if (tab !== activeTab) {
      if (tab === "you" || tab === "diary") {
        previousTabRef.current = activeTab;
      }
      setActiveTab(tab);
    }
    if (tab !== "today") {
      setEditingMealId(null);
    }
  };

  const handleOpenMore = () => {
    if (activeTab !== "you") {
      previousTabRef.current = activeTab;
    }
    setEditingMealId(null);
    setActiveTab("you");
  };

  const handleOpenDiary = () => {
    if (activeTab !== "diary") {
      previousTabRef.current = activeTab;
    }
    setEditingMealId(null);
    setActiveTab("diary");
  };

  const handleBackFromOverlayTab = () => {
    const target =
      previousTabRef.current && previousTabRef.current !== activeTab
        ? previousTabRef.current
        : "today";
    setActiveTab(target);
  };

  const handleOpenQuickLog = (mealTypeOverride) => {
    if (isAnalyzing) {
      setActiveTab("photo");
      return;
    }
    setQuickLogMealType(mealTypeOverride || getDefaultMealType(new Date()));
    setQuickLogOpen(true);
  };

  const handlePickPhotoFromSheet = (mealType) => {
    setQuickLogOpen(false);
    setPhotoMealType(mealType);
    setActiveTab("photo");
    globalPhotoInputRef.current?.click();
  };

  const showOnboarding = appState.ageConfirmed && !appState.setupDismissed && !appState.profile;
  const activeMenuHints = getMenuDishNames(appState.menu, todayKey, photoMealType);
  const todayMenuDay = findMenuDayForDate(appState.menu, todayKey);
  const todayPlan = appState.plansByDate?.[todayKey] || null;
  const tomorrowPlan = appState.plansByDate?.[tomorrowKey] || null;
  const activeDayMeals = getMealsForLogicalDay(appState.meals, selectedDayKey);
  const activeDayTotals = calculateMealTotals(activeDayMeals.flatMap((m) => m.items || []));
  const todayMeals = getMealsForLogicalDay(appState.meals, todayKey);
  const quickLogFilterOptions = {
    allergies: safePreferences.allergies,
    dislikes: safePreferences.dislikes,
    diet: appState.profile?.diet || "nonveg",
    menu: appState.menu,
    canteen: appState.canteen
  };
  const hasPlanForQuickLog = canUseAteAsPlanned(
    todayPlan,
    todayMeals,
    quickLogMealType,
    new Date(),
    quickLogFilterOptions
  );
  const lastLogCandidate = findSameAsLastTimeCandidate(
    appState.meals,
    quickLogMealType,
    todayKey
  );
  const hasLastLogForQuickLog = Boolean(lastLogCandidate);
  const lastLogLabelForQuickLog = lastLogCandidate?.label || "";
  const quickLogFilteredMenuDishes = todayMenuDay
    ? filterMenuForDiet(
        todayMenuDay,
        [],
        appState.profile?.diet || "nonveg",
        safePreferences.dislikes,
        safePreferences.allergies
      ).meals[quickLogMealType] || []
    : [];
    const latestWeightKg = getLatestWeightKg(safeWeightLog);

  // Helpers for Screens 1..8
  const dismissPlateOverlay = useCallback(() => {
    setPlateOverlay(null);
    setOverlayPhotoUrl("");
    setCommandError("");
  }, []);

  const handleUndoPlateOverlay = useCallback(() => {
    const mode = plateOverlay?.mode;
    const meal = plateOverlay?.data?.meal;
    if ((mode === "photo-logged" || mode === "next-bite" || mode === "voice-logged") && meal?.id) {
      persistState((prev) => ({
        ...prev,
        meals: prev.meals.filter((m) => m.id !== meal.id)
      }));
    }
    dismissPlateOverlay();
  }, [plateOverlay, persistState, dismissPlateOverlay]);

  const buildNextBiteForMeal = useCallback((meal) => {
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
        `${meal.items?.[0]?.item || "This meal"} gives ${mealProteinNow} g protein. ${nb.dish} makes it ${mealProteinNow + addProtein} g.`
    };
  }, [todayKey, dismissedNextBestBiteIds]);

  const handleAtePlannedFromPlate = useCallback((mealType, plannedItems) => {
    tapLockRef.current.run(() => {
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
        mealType,
        new Date(),
        filterOpts
      );
      if (!newMeal && Array.isArray(plannedItems) && plannedItems.length > 0) {
        const nowTs = Date.now();
        newMeal = {
          id: generateUuidV4(),
          mealType,
          timestamp: nowTs,
          dayKey: selectedDayKey,
          items: plannedItems.map((it) =>
            normalizeAnalyzedItem(
              {
                ...it,
                item: it.dish || it.item || it.name,
                count: it.quantity || 1
              },
              generateUuidV4()
            )
          )
        };
      }
      if (!newMeal) return;
      appendMealWithNotice(newMeal, { openEditor: false, offerUndo: false });
      const suggestion = buildNextBiteForMeal(newMeal);
      if (suggestion) {
        setPlateOverlay({
          mode: "next-bite",
          data: { meal: newMeal, suggestion }
        });
      } else {
        const mealTotals = calculateMealTotals(newMeal.items);
        setPlateOverlay({
          mode: "photo-logged",
          data: {
            photoUrl: "",
            meal: newMeal,
            reactionText: `${Math.round(mealTotals.protein)} g protein, ${formatNumber(mealTotals.kcal)} kcal logged.`
          }
        });
      }
    });
  }, [selectedDayKey, appendMealWithNotice, buildNextBiteForMeal]);

  const handleAcceptNextBiteOverlay = useCallback((suggestion) => {
    handleAddNextBestBite(suggestion);
    dismissPlateOverlay();
  }, [handleAddNextBestBite, dismissPlateOverlay]);

  const handleRejectNextBiteOverlay = useCallback(() => {
    const mealId = plateOverlay?.data?.meal?.id;
    if (mealId) handleDismissNextBestBite(mealId);
    dismissPlateOverlay();
  }, [plateOverlay, handleDismissNextBestBite, dismissPlateOverlay]);

  const handleConfirmSwapOverlay = useCallback((swap) => {
    if (!swap?.ok || !swap.targetDayKey || !swap.updatedPlan) {
      dismissPlateOverlay();
      return;
    }
    handleSavePlanForDate(swap.targetDayKey, swap.updatedPlan);
    setSelectedDayKey(swap.targetDayKey);
    if (swap.mealType) setActiveMealType(swap.mealType);
    dismissPlateOverlay();
    showUndoToast({
      kind: "plan-swap",
      message: `Swapped to ${swap.newItem?.dish || "new dish"}`
    });
  }, [handleSavePlanForDate, dismissPlateOverlay, showUndoToast]);

  const handleConfirmDeleteOverlay = useCallback((meal) => {
    if (!meal?.id) {
      dismissPlateOverlay();
      return;
    }
    handleDeleteMeal(meal.id);
    if (meal.mealType) setActiveMealType(meal.mealType);
    dismissPlateOverlay();
    // Refresh remaining plan if meal was on today/tomorrow and menu exists
    const latest = stateRef.current;
    if (latest.menu && targetsResult?.valid && meal.dayKey === todayKey) {
      handleGenerateTodayPlan();
    }
  }, [dismissPlateOverlay, targetsResult, todayKey, handleGenerateTodayPlan]);

  const runSwapProposal = useCallback(async ({ transcript, day, mealType, fromDish, toDish }) => {
    const latest = stateRef.current;
    let resolvedFood = null;
    if (toDish) {
      try {
        const res = await resolveDishByName({ names: [toDish] });
        resolvedFood = res?.items?.[0] || null;
      } catch {
        // Fallback to local catalog lookup in resolvePlanSwap
      }
    }
    const swap = resolvePlanSwap({
      plansByDate: latest.plansByDate,
      todayKey,
      tomorrowKey,
      menu: latest.menu,
      canteen: latest.canteen,
      diet: latest.profile?.diet || "nonveg",
      allergies: latest.preferences?.allergies || [],
      dislikes: latest.preferences?.dislikes || [],
      fromDish,
      toDish,
      day: day || "tomorrow",
      mealType,
      resolvedFood
    });
    if (!swap.ok) {
      setCommandError(swap.reason || "Could not find that dish in your plan.");
      return;
    }
    setPlateOverlay({
      mode: "swap-confirm",
      data: { transcript, swap }
    });
  }, [todayKey, tomorrowKey]);

  const handleCommandResult = useCallback(async (cmd, fallbackTranscript = "") => {
    const transcript = cmd?.transcript || fallbackTranscript || "";
    if (cmd?.intent === "delete_meal") {
      const target = findMealToDelete({
        meals: stateRef.current.meals,
        todayKey,
        day: cmd.day || "today",
        mealType: cmd.mealType || activeMealType
      });
      if (!target) {
        setCommandError("Could not find a logged meal matching that request.");
        return;
      }
      setPlateOverlay({
        mode: "delete-confirm",
        data: { transcript, meal: target }
      });
      return;
    }
    if (cmd?.intent === "swap_plan") {
      await runSwapProposal({
        transcript,
        day: cmd.day || "tomorrow",
        mealType: cmd.mealType,
        fromDish: cmd.fromDish,
        toDish: cmd.toDish
      });
      return;
    }
    const rawItems = Array.isArray(cmd?.items) ? cmd.items : [];
    if (rawItems.length === 0) {
      setCommandError("Could not find any food items in that message.");
      return;
    }
    const chosenSlot = cmd?.mealType || activeMealType || getDefaultMealType(new Date());
    const nowTs = Date.now();
    const editingVoiceMealId =
      plateOverlay?.mode === "voice-logged" ? plateOverlay?.data?.meal?.id : null;
    const normalizedItems = rawItems.map((it) => normalizeAnalyzedItem(it, generateUuidV4()));
    if (editingVoiceMealId) {
      const updatedMeal = {
        id: editingVoiceMealId,
        mealType: chosenSlot,
        timestamp: plateOverlay.data.meal.timestamp || nowTs,
        dayKey: plateOverlay.data.meal.dayKey || todayKey,
        items: normalizedItems
      };
      handleUpdateMeal(updatedMeal);
      setPlateOverlay({ mode: "voice-logged", data: { transcript, meal: updatedMeal } });
      return;
    }
    const newMeal = {
      id: generateUuidV4(),
      mealType: chosenSlot,
      timestamp: nowTs,
      dayKey: todayKey,
      items: normalizedItems
    };
    appendMealWithNotice(newMeal, { openEditor: false, offerUndo: false });
    setActiveMealType(chosenSlot);
    setPlateOverlay({ mode: "voice-logged", data: { transcript, meal: newMeal } });
  }, [todayKey, activeMealType, plateOverlay, runSwapProposal, appendMealWithNotice]);

  const handleSubmitCommandText = useCallback(async (text) => {
    const clean = String(text || "").trim();
    if (!clean) return;
    setCommandError("");
    const local = parseLocalCommand(clean);
    if (local.intent === "delete_meal") {
      await handleCommandResult(local, clean);
      return;
    }
    if (local.intent === "swap_plan" && local.fromDish && local.toDish) {
      setIsCommandBusy(true);
      setCommandBusyLabel("Checking swap...");
      try {
        await handleCommandResult(local, clean);
      } finally {
        setIsCommandBusy(false);
        setCommandBusyLabel("");
      }
      return;
    }
    commandAbortRef.current?.abort();
    const controller = new AbortController();
    commandAbortRef.current = controller;
    setIsCommandBusy(true);
    setCommandBusyLabel("Understanding...");
    try {
      const hints = getMenuDishNames(stateRef.current.menu, todayKey, activeMealType);
      const res = await sendVoiceOrTextCommand({
        text: clean,
        hints,
        deviceId: stateRef.current.deviceId,
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        await handleCommandResult(res, clean);
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        setCommandError(err?.message || "Could not process that request.");
      }
    } finally {
      if (commandAbortRef.current === controller) {
        commandAbortRef.current = null;
        setIsCommandBusy(false);
        setCommandBusyLabel("");
      }
    }
  }, [todayKey, activeMealType, handleCommandResult]);

  const handleSubmitCommandAudio = useCallback(async (audioBlob) => {
    if (!audioBlob) return;
    setCommandError("");
    commandAbortRef.current?.abort();
    const controller = new AbortController();
    commandAbortRef.current = controller;
    setIsCommandBusy(true);
    setCommandBusyLabel("Listening...");
    try {
      const hints = getMenuDishNames(stateRef.current.menu, todayKey, activeMealType);
      const res = await sendVoiceOrTextCommand({
        audioBlob,
        hints,
        deviceId: stateRef.current.deviceId,
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        await handleCommandResult(res, res?.transcript || "");
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        setCommandError(err?.message || "Could not understand that recording.");
      }
    } finally {
      if (commandAbortRef.current === controller) {
        commandAbortRef.current = null;
        setIsCommandBusy(false);
        setCommandBusyLabel("");
      }
    }
  }, [todayKey, activeMealType, handleCommandResult]);

  const handlePickPlatePhoto = useCallback((file) => {
    if (!file) return;
    setPhotoMealType(activeMealType);
    runPhotoAnalysis(file, activeMealType);
  }, [activeMealType]);

  const activePlatePlan = useMemo(() => {
    const raw = appState.plansByDate?.[selectedDayKey] || null;
    if (!raw) return null;
    return filterPlanForPreferences(raw, {
      allergies: safePreferences.allergies,
      dislikes: safePreferences.dislikes,
      diet: appState.profile?.diet || "nonveg",
      menu: appState.menu,
      canteen: appState.canteen
    }).plan || raw;
  }, [appState.plansByDate, selectedDayKey, safePreferences, appState.profile?.diet, appState.menu, appState.canteen]);

  const activePlateMenuDay = useMemo(
    () => findMenuDayForDate(appState.menu, selectedDayKey),
    [appState.menu, selectedDayKey]
  );

  const deviationBanner = useMemo(() => {
    if (selectedDayKey !== todayKey || !activePlatePlan || !targetsResult?.valid) {
      return null;
    }
    const filterOpts = {
      allergies: safePreferences.allergies,
      dislikes: safePreferences.dislikes,
      diet: appState.profile?.diet || "nonveg",
      menu: appState.menu,
      canteen: appState.canteen
    };
    const dev = detectMealDeviation(activePlatePlan, todayMeals, new Date(), filterOpts);
    if (planUndoSnapshot) {
      return {
        message: "Remaining meals adjusted for today.",
        canUndo: true,
        onUndo: () => {
          handleSavePlanForDate(todayKey, planUndoSnapshot);
          setPlanUndoSnapshot(null);
        },
        onDismiss: () => setPlanUndoSnapshot(null)
      };
    }
    if (!dev?.shouldOffer) return null;
    return {
      message: `Projected day is off by ${Math.round(Math.abs(dev.deviationKcal || 0))} kcal.`,
      onAdjust: () => {
        const snapshot = activePlatePlan;
        const adjusted = adjustRemainingPlan(
          activePlatePlan,
          todayMeals,
          new Date(),
          filterOpts
        );
        if (adjusted?.nextPlan) {
          setPlanUndoSnapshot(snapshot);
          handleSavePlanForDate(todayKey, adjusted.nextPlan);
        }
      },
      onDismiss: () => setPlanUndoSnapshot(null)
    };
  }, [selectedDayKey, todayKey, activePlatePlan, targetsResult, todayMeals, planUndoSnapshot, handleSavePlanForDate, safePreferences, appState.profile?.diet, appState.menu, appState.canteen]);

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

  const editingMeal = useMemo(
    () => (editingMealId ? appState.meals.find((m) => m.id === editingMealId) || null : null),
    [editingMealId, appState.meals]
  );

  // --- Round 1 Storyboard Handlers ---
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

  const handleOpenCameraFlow = useCallback(() => {
    setAgentFlow(null);
    setTrayViewOpen(false);
    setAnalyzeError("");
    setPhotoFlow({
      mode: "camera",
      mealType: activeMealType || getDefaultMealType(new Date()),
      photoUrl: "",
      foundItems: [],
      loggedMeal: null,
      initialSelectedIndex: 0
    });
  }, [activeMealType]);

  const computePostLogNudges = useCallback((loggedMeal) => {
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
    const allMeals = mealsNow.some((m) => m.id === loggedMeal.id) ? mealsNow : [loggedMeal, ...mealsNow];
    const totalsNow = calculateMealTotals(allMeals.flatMap((m) => m.items || []));
    const proteinGap = Math.max(0, activeTargets.protein - totalsNow.protein);

    // Check next best bite first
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

    // Otherwise check meal deviation for rest-of-day adjust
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
  }, [todayKey, buildNextBiteForMeal]);

  const handleSelectPhotoFlowFile = useCallback(async (file) => {
    if (!file) return;
    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    const chosenMealType = photoFlow?.mealType || activeMealType || getDefaultMealType(new Date());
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

      appendMealWithNotice(newMeal, { openEditor: false, offerUndo: false });
      setActiveMealType(chosenMealType);
      setActiveTab("today");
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
      setPhotoFlow((prev) =>
        prev ? { ...prev, mode: "reading" } : null
      );
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
        setIsAnalyzing(false);
        setStageMessage("");
      }
    }
  }, [photoFlow?.mealType, activeMealType, todayKey, revokePhotoFlowUrl, appendMealWithNotice, computePostLogNudges]);

  const handleUpdatePlanMealItems = useCallback((dayKey, mealType, items) => {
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
  }, [selectedDayKey, todayKey, persistState]);

  const handleOpenFixDish = useCallback((dish, mealRecordOrPlan, itemIndex = 0) => {
    const isLoggedMeal = Boolean(
      mealRecordOrPlan?.id &&
      stateRef.current.meals.some((m) => m.id === mealRecordOrPlan.id)
    );
    if (isLoggedMeal) {
      const idx = Math.max(
        0,
        (mealRecordOrPlan.items || []).findIndex((it) =>
          (it.item || it.dish || it.name) === (dish?.item || dish?.dish || dish?.name || dish)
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
    const wrapMeal = {
      id: `__plan__${selectedDayKey}__${activeMealType}`,
      mealType: activeMealType,
      dayKey: selectedDayKey,
      items: normalizedPlanItems
    };
    setPhotoFlow({
      mode: "fix",
      mealType: activeMealType,
      photoUrl: "",
      foundItems: [],
      loggedMeal: wrapMeal,
      initialSelectedIndex: Math.max(0, Number(itemIndex) || 0),
      isPlanEdit: true,
      planDayKey: selectedDayKey
    });
  }, [activeMealType, selectedDayKey, activePlatePlan]);

  const handleAtePlannedHome = useCallback((mealType, plannedItems) => {
    tapLockRef.current.run(() => {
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
        mealType,
        new Date(),
        filterOpts
      );
      if (!newMeal && Array.isArray(plannedItems) && plannedItems.length > 0) {
        newMeal = {
          id: generateUuidV4(),
          mealType,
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
      appendMealWithNotice(newMeal, { openEditor: false, offerUndo: false });
      computePostLogNudges(newMeal);
    });
  }, [selectedDayKey, appendMealWithNotice, computePostLogNudges]);

  const handleAcceptHomeNextBite = useCallback((bite) => {
    if (bite?.suggestion) {
      handleAddNextBestBite(bite.suggestion);
    } else if (bite?.itemPayload && bite?.meal) {
      handleUpdateMeal({
        ...bite.meal,
        items: [...(bite.meal.items || []), bite.itemPayload]
      });
    }
    setActiveAddBite(null);
  }, [handleAddNextBestBite]);

  const handleDismissHomeNextBite = useCallback(() => {
    if (activeAddBite?.meal?.id) {
      handleDismissNextBestBite(activeAddBite.meal.id);
    }
    setActiveAddBite(null);
  }, [activeAddBite]);

  const handleAcceptHomeAdjust = useCallback((adjustResult) => {
    const planToSave = adjustResult?.nextPlan || adjustResult?.updatedPlan;
    if (planToSave) {
      handleSavePlanForDate(todayKey, planToSave);
    }
    setActiveAdjust(null);
  }, [todayKey, handleSavePlanForDate]);

  const handleUndoHomeAdjust = useCallback(() => {
    if (activeAdjust?.snapshotPlan) {
      handleSavePlanForDate(todayKey, activeAdjust.snapshotPlan);
    }
    setActiveAdjust(null);
  }, [activeAdjust, todayKey, handleSavePlanForDate]);

  const navigateAgentPage = useCallback((rawPage) => {
    const page = String(rawPage || "").toLowerCase().trim();
    setAgentFlow(null);
    setPhotoFlow(null);
    setTrayViewOpen(false);
    setEditingMealId(null);
    if (page === "camera") {
      handleOpenCameraFlow();
      return;
    }
    if (page === "tray") {
      setTrayViewOpen(true);
      return;
    }
    if (page === "ask") {
      setAgentFlow({
        mode: "ask",
        initialText: "",
        transcript: "",
        batchKey: `ask-${Date.now()}`,
        resultData: null
      });
      return;
    }
    if (page === "account") {
      setActiveTab("you");
      setAccountModalOpen(true);
      return;
    }
    if (page === "water") {
      setWaterModalOpen(true);
      return;
    }
    if (page === "notes") {
      setNoteModalOpen(true);
      return;
    }
    if (page === "hevy_key" || page === "gym" || page === "workout" || page === "workouts") {
      setActiveTab("workout");
      return;
    }
    if (page === "menu" || page === "mess_menu" || page === "clear_menu" || page === "canteen") {
      setActiveTab("menu");
      return;
    }
    if (page === "week") {
      setActiveTab("week");
      return;
    }
    if (page === "report" || page === "report-card" || page === "report_card") {
      setActiveTab("report-card");
      return;
    }
    if (page === "progress" || page === "numbers") {
      setActiveTab("progress");
      return;
    }
    if (page === "tomorrow") {
      setSelectedDayKey(tomorrowKey);
      setActiveTab("today");
      return;
    }
    if (
      page === "you" ||
      page === "profile" ||
      page === "delete_all_data" ||
      page === "allergies" ||
      page === "favourites" ||
      page === "settings"
    ) {
      setActiveTab("you");
      return;
    }
    setSelectedDayKey(todayKey);
    setActiveTab("today");
  }, [handleOpenCameraFlow, todayKey, tomorrowKey]);

  const buildAgentHandlers = useCallback((transcript = "") => {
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
        appendMealWithNotice(newMeal, { openEditor: false, offerUndo: false });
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
        const fav = (latest.favourites || []).find(
          (f) => String(f?.name || "").toLowerCase().includes(favName)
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
        const next = (latest.preferences?.dislikes || []).filter((d) => String(d).toLowerCase() !== dish);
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
        const target = findMealToDelete({
          meals: latest.meals,
          todayKey,
          day: action.args?.day || "today",
          mealType: action.args?.mealType || activeMealType
        });
        if (target?.id) handleDeleteMeal(target.id);
        return { deleted: target || null };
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
    handleUpdateMenu
  ]);

  const processAgentResponse = useCallback(async (res, transcript) => {
    const cleanTranscript = String(res?.transcript || transcript || "").trim();
    const batchKey = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // Privacy re-check on voice transcript before executing anything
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

    const actions = Array.isArray(res?.actions) && res.actions.length > 0
      ? res.actions
      : res?.intent === "log_meal" && Array.isArray(res?.items)
        ? [{ id: "legacy-1", type: "log_meal", tier: "do", args: { day: res.day, mealType: res.mealType, items: res.items }, nutrition: { items: res.items, totals: res.totals } }]
        : res?.intent === "swap_plan"
          ? [{ id: "legacy-1", type: "swap_dish", tier: "confirm", args: { day: res.day, mealType: res.mealType, fromDish: res.fromDish, toDish: res.toDish } }]
          : res?.intent === "delete_meal"
            ? [{ id: "legacy-1", type: "delete_meal", tier: "delete", args: { day: res.day, mealType: res.mealType } }]
            : [];

    if (actions.length === 0) {
      setAgentFlow({
        mode: "cantdo",
        initialText: cleanTranscript,
        transcript: cleanTranscript,
        batchKey,
        resultData: {
          transcript: cleanTranscript,
          cantDo: { heading: "I didn’t catch that.", message: "Try saying what you ate, or ask what to take for dinner." }
        }
      });
      return;
    }

    const handlers = buildAgentHandlers(cleanTranscript);
    const outcome = await executeAgentActions(actions, handlers, {
      lock: agentLockRef.current,
      batchKey
    });

    if (outcome.sensitiveAction) {
      return;
    }

    // Answer actions compute ALL numbers strictly in plain app code
    if (outcome.answerActions?.length > 0 && outcome.doneActions.length === 0) {
      const latest = stateRef.current;
      const t = latest.profile ? computeTargets(latest.profile) : null;
      const answerData = buildCodeAnswer(outcome.answerActions[0], {
        dayMeals: getMealsForLogicalDay(latest.meals, todayKey),
        meals: latest.meals,
        targets: t?.valid ? t : null,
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
        resultData: { transcript: cleanTranscript, answerData, pendingAction: outcome.pendingAction }
      });
      return;
    }

    // Single water log -> return straight to Home with Water inline toast!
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
  }, [buildAgentHandlers, todayKey]);

  const handleOpenAsk = useCallback((initialText = "") => {
    audioRecorderRef.current?.cancel?.();
    setPhotoFlow(null);
    setTrayViewOpen(false);
    setCommandError("");
    setAgentFlow({
      mode: "ask",
      initialText: String(initialText || ""),
      transcript: "",
      resultData: null
    });
  }, []);

  const handleSubmitAgentText = useCallback(async (text) => {
    const clean = String(text || "").trim();
    if (!clean) return;

    // 1. Local privacy guard runs BEFORE anything leaves the phone!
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
      const t = latest.profile ? computeTargets(latest.profile) : null;
      const menuDayNow = findMenuDayForDate(latest.menu, todayKey);
      const menuDishes = menuDayNow
        ? MEAL_TYPES.flatMap((slot) =>
            (menuDayNow.meals?.[slot] || []).map((entry) =>
              typeof entry === "string" ? entry : entry?.dish || ""
            )
          ).filter(Boolean)
        : [];
      const context = buildCommandContext(
        {
          menuDishes,
          favourites: latest.favourites || [],
          todayMeals: getMealsForLogicalDay(latest.meals, todayKey),
          targets: t?.valid ? t : null
        },
        t?.valid ? t : null,
        new Date()
      );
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
  }, [isOffline, todayKey, activeMealType, processAgentResponse]);

  const handleSubmitAgentAudio = useCallback(async (audioBlob) => {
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
      const t = latest.profile ? computeTargets(latest.profile) : null;
      const menuDayNow = findMenuDayForDate(latest.menu, todayKey);
      const menuDishes = menuDayNow
        ? MEAL_TYPES.flatMap((slot) =>
            (menuDayNow.meals?.[slot] || []).map((entry) =>
              typeof entry === "string" ? entry : entry?.dish || ""
            )
          ).filter(Boolean)
        : [];
      const context = buildCommandContext(
        {
          menuDishes,
          favourites: latest.favourites || [],
          todayMeals: getMealsForLogicalDay(latest.meals, todayKey),
          targets: t?.valid ? t : null
        },
        t?.valid ? t : null,
        new Date()
      );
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
          resultData: { error: err?.message || "Could not understand that recording. Tapping still works." }
        });
      }
    } finally {
      if (commandAbortRef.current === controller) {
        commandAbortRef.current = null;
        setIsCommandBusy(false);
      }
    }
  }, [isOffline, todayKey, activeMealType, processAgentResponse]);

  const handleStartListening = useCallback(async () => {
    setPhotoFlow(null);
    setTrayViewOpen(false);
    setCommandError("");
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

  const handleConfirmAgentAction = useCallback(async (action) => {
    if (!action) {
      setAgentFlow(null);
      return;
    }
    const handlers = buildAgentHandlers(agentFlow?.transcript || "");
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
  }, [agentFlow?.transcript, agentFlow?.batchKey, buildAgentHandlers]);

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

  const currentTrayItems = useMemo(() => {
    const mealLogs = (activeDayMeals || []).filter((m) => m.mealType === activeMealType);
    if (mealLogs.length > 0) {
      return mealLogs.flatMap((m) => m.items || []);
    }
    return Array.isArray(activePlatePlan?.meals?.[activeMealType])
      ? activePlatePlan.meals[activeMealType]
      : [];
  }, [activeDayMeals, activeMealType, activePlatePlan]);

  const hideLegacyChrome =
    Boolean(photoFlow) ||
    Boolean(agentFlow) ||
    trayViewOpen ||
    activeTab === "today" ||
    activeTab === "week" ||
    activeTab === "report-card";

  return (
    <div className="app-shell">
      {!hideLegacyChrome && <DisclaimerBanner />}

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
      ) : showAllergyOnboarding ? (
        <main className="app-main">
          <AllergyStep
            initialPreferences={safePreferences}
            onSave={handleSaveOnboardingAllergies}
            onSkip={() => setShowAllergyOnboarding(false)}
          />
        </main>
      ) : (
        <>
          <main
            className="app-main"
            style={
              photoFlow ||
              agentFlow ||
              trayViewOpen ||
              activeTab === "today" ||
              activeTab === "week" ||
              activeTab === "report-card"
                ? { padding: 0, maxWidth: "none" }
                : undefined
            }
          >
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

            {activeTab === "today" && editingMeal && (
              <MealEditorView
                meal={editingMeal}
                onBack={() => setEditingMealId(null)}
                onUpdateMeal={handleUpdateMeal}
                onDeleteMeal={(id) => {
                  handleDeleteMeal(id);
                  setEditingMealId(null);
                }}
                preferences={safePreferences}
                onSaveFavourite={handleSaveFavourite}
                canSaveFavourite={safeFavourites.length < MAX_FAVOURITES}
              />
            )}

            {photoFlow && (
              <PhotoFlow
                mode={photoFlow.mode}
                mealType={photoFlow.mealType || activeMealType}
                photoUrl={photoFlow.photoUrl}
                foundItems={photoFlow.foundItems || []}
                loggedMeal={photoFlow.loggedMeal}
                dayTotals={activeDayTotals}
                targets={targetsResult?.valid ? targetsResult : null}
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
            )}

            {!photoFlow && agentFlow && (
              <AgentFlow
                mode={agentFlow.mode}
                initialText={agentFlow.initialText}
                transcript={agentFlow.transcript}
                suggestions={agentSuggestions}
                resultData={agentFlow.resultData}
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
                  setTrayViewOpen(true);
                }}
                onOpenCamera={handleOpenCameraFlow}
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
            )}

            {!photoFlow && !agentFlow && trayViewOpen && (
              <TrayScreen
                mealLabel={
                  activeMealType
                    ? activeMealType.charAt(0).toUpperCase() + activeMealType.slice(1)
                    : "Dinner"
                }
                items={currentTrayItems}
                suggestedDish={activeAddBite?.dish || ""}
                onBack={() => setTrayViewOpen(false)}
              />
            )}

            {!photoFlow && !agentFlow && !trayViewOpen && activeTab === "today" && !editingMeal && (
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
                onOpenWeek={() => setActiveTab("week")}
                onOpenMore={() => setDrawerOpen(true)}
                onOpenTray={() => setTrayViewOpen(true)}
                onOpenAsk={() => handleOpenAsk("")}
                onStartListening={handleStartListening}
                onOpenCamera={handleOpenCameraFlow}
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
                onOpenMenuUpload={() => setActiveTab("menu")}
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
                targets={targetsResult?.valid ? targetsResult : null}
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
                commandBusyLabel={isAnalyzing ? stageMessage || "Analyzing photo..." : commandBusyLabel}
                commandError={commandError || analyzeError}
                onDismissCommandError={() => {
                  setCommandError("");
                  setAnalyzeError("");
                }}
              />
            )}

            {activeTab === "week" && (
              <ThisWeekView
                reportCard={messReportCard}
                onBack={() => setActiveTab("today")}
                onSelectDay={(dayKey) => {
                  setSelectedDayKey(dayKey);
                  setActiveTab("today");
                }}
                onOpenReportCard={() => setActiveTab("report-card")}
                onOpenMoreNumbers={() => setActiveTab("progress")}
              />
            )}

            {activeTab === "report-card" && (
              <MessReportCardView
                reportCard={messReportCard}
                onClose={() => setActiveTab("week")}
              />
            )}

            {activeTab === "workout" && (
              <WorkoutTab
                deviceId={appState.deviceId}
                profile={appState.profile}
                targetsResult={targetsResult?.valid ? targetsResult : null}
                dayMeals={todayMealsForBalance}
                workoutLogs={safeWorkoutLogs}
                todayKey={todayKey}
                balance={todayCalorieBalance}
                onSaveWorkoutLog={handleSaveWorkoutLog}
                onMergeWorkoutLogs={handleMergeWorkoutLogs}
                onDeleteWorkoutLog={handleDeleteWorkoutLog}
                onOpenMore={handleOpenMore}
              />
            )}

            {activeTab === "menu" && (
              <MenuTab
                deviceId={appState.deviceId}
                menu={appState.menu}
                canteen={appState.canteen}
                allergies={safePreferences.allergies}
                dislikes={safePreferences.dislikes}
                diet={appState.profile?.diet || "nonveg"}
                onUpdateMenu={handleUpdateMenu}
                onUpdateCanteen={handleUpdateCanteen}
                tomorrowKey={tomorrowKey}
                tomorrowPlan={tomorrowPlan}
                isGeneratingTomorrow={isGeneratingTomorrow}
                tomorrowError={tomorrowError}
                hasTargets={Boolean(targetsResult?.valid)}
                onGenerateTomorrow={handleGenerateTomorrowPlan}
                onOpenMore={handleOpenMore}
              />
            )}

            {activeTab === "progress" && (
              <ProgressTab
                meals={appState.meals}
                targets={targetsResult?.valid ? targetsResult : null}
                waterByDate={safeWaterByDate}
                weightLog={safeWeightLog}
                todayKey={todayKey}
                onOpenMore={handleOpenMore}
                onOpenWeight={() => setWeightModalOpen(true)}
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

            {activeTab === "diary" && (
              <DiaryView
                selectedDayKey={selectedDayKey}
                todayKey={todayKey}
                meals={appState.meals}
                targets={targetsResult?.valid ? targetsResult : null}
                dayTotals={activeDayTotals}
                preferences={safePreferences}
                onBack={handleBackFromOverlayTab}
                onSelectDayKey={setSelectedDayKey}
                onCopyFromYesterday={handleCopyFromYesterday}
                onOpenMeal={(mealId) => {
                  setEditingMealId(mealId);
                  setActiveTab("today");
                }}
                onDeleteMeal={handleDeleteMeal}
                onOpenLogForMeal={handleOpenQuickLog}
              />
            )}

            {activeTab === "you" && (
              <YouTab
                profile={appState.profile}
                targetsResult={targetsResult}
                preferences={safePreferences}
                favourites={safeFavourites}
                onBack={handleBackFromOverlayTab}
                onSaveProfile={handleSaveProfileFromYou}
                onUpdatePreferences={handleUpdatePreferences}
                onLogFavourite={(fav) => {
                  handleLogFavourite(fav);
                  setActiveTab("today");
                }}
                onRemoveFavourite={handleRemoveFavourite}
                onDeleteAllData={handleDeleteAllData}
                user={accountUser}
                syncStatus={syncStatus}
                lastSyncedAt={lastSyncedAt}
                onOpenAccount={() => setAccountModalOpen(true)}
                onSyncNow={handleSyncNow}
                onLogout={handleLogout}
              />
            )}
          </main>

          {!hideLegacyChrome && (
            <BottomNav
              activeTab={activeTab}
              isAnalyzing={isAnalyzing}
              onSelectTab={handleSelectTab}
              onTapPlus={() => handleOpenQuickLog()}
            />
          )}

          <AppDrawer
            isOpen={drawerOpen}
            user={accountUser}
            onClose={() => setDrawerOpen(false)}
            onNavigate={(tab) => {
              setEditingMealId(null);
              dismissPlateOverlay();
              setActiveTab(tab);
            }}
            onOpenWater={() => setWaterModalOpen(true)}
            onOpenWeight={() => setWeightModalOpen(true)}
            onOpenAccount={() => setAccountModalOpen(true)}
            onOpenSearch={() => setSearchModalOpen(true)}
            onOpenMenuPicker={() => setMenuPickerOpen(true)}
          />

          <QuickLogSheet
            isOpen={quickLogOpen}
            mealType={quickLogMealType}
            onChangeMealType={setQuickLogMealType}
            hasPlanForMeal={hasPlanForQuickLog}
            hasLastLogForMeal={hasLastLogForQuickLog}
            lastLogLabel={lastLogLabelForQuickLog}
            lastLogItems={lastLogCandidate?.meal?.items || []}
            hasMenuForMeal={quickLogFilteredMenuDishes.length > 0}
            todayMenuDishes={quickLogFilteredMenuDishes}
            favourites={safeFavourites}
            allergies={safePreferences.allergies}
            onClose={() => setQuickLogOpen(false)}
            onPickPhoto={handlePickPhotoFromSheet}
            onPickHinglish={(mealType) => {
              setQuickLogOpen(false);
              setQuickLogMealType(mealType);
              setDescribeOpen(true);
            }}
            onPickMenu={(mealType) => {
              setQuickLogOpen(false);
              setQuickLogMealType(mealType);
              setMenuPickerOpen(true);
            }}
            onPickSearch={(mealType) => {
              setQuickLogOpen(false);
              setQuickLogMealType(mealType);
              setSearchModalOpen(true);
            }}
            onAteAsPlanned={(mealType) => {
              setQuickLogOpen(false);
              handleAteAsPlanned(mealType);
            }}
            onSameAsLastTime={(mealType) => {
              setQuickLogOpen(false);
              handleSameAsLastTime(mealType);
            }}
            onLogFavourite={(mealType, fav) => {
              setQuickLogOpen(false);
              handleLogFavourite(fav, mealType);
            }}
            onPickWater={() => {
              setQuickLogOpen(false);
              setWaterModalOpen(true);
            }}
            onPickWeight={() => {
              setQuickLogOpen(false);
              setWeightModalOpen(true);
            }}
            onPickWorkout={() => {
              setQuickLogOpen(false);
              setActiveTab("workout");
            }}
          />

          <AccountModal
            isOpen={accountModalOpen}
            user={accountUser}
            syncStatus={syncStatus}
            lastSyncedAt={lastSyncedAt}
            onClose={() => setAccountModalOpen(false)}
            onAuthSuccess={handleAuthSuccess}
            onLogout={handleLogout}
            onSyncNow={handleSyncNow}
          />

          <DescribeSheet
            isOpen={describeOpen}
            onClose={() => setDescribeOpen(false)}
            mealType={quickLogMealType}
            dayKey={todayKey}
            menu={appState.menu}
            deviceId={appState.deviceId}
            onMealLogged={(meal) => {
              setDescribeOpen(false);
              appendMealWithNotice(meal, { openEditor: true, offerUndo: false });
            }}
          />

          <MenuPickerSheet
            isOpen={menuPickerOpen}
            onClose={() => setMenuPickerOpen(false)}
            mealType={quickLogMealType}
            dayKey={todayKey}
            menu={appState.menu}
            diet={appState.profile?.diet || "nonveg"}
            preferences={safePreferences}
            onMealLogged={(meal) => {
              setMenuPickerOpen(false);
              appendMealWithNotice(meal, { openEditor: true, offerUndo: false });
            }}
          />

          <FoodSearchModal
            isOpen={searchModalOpen}
            mealType={quickLogMealType}
            onChangeMealType={setQuickLogMealType}
            todayMenuDishes={quickLogFilteredMenuDishes}
            favourites={safeFavourites}
            preferences={safePreferences}
            onClose={() => setSearchModalOpen(false)}
            onLogItem={(mealType, item) => {
              setSearchModalOpen(false);
              handleLogItemFromSearch(mealType, item);
            }}
            onLogFavourite={(mealType, fav) => {
              setSearchModalOpen(false);
              handleLogFavourite(fav, mealType);
            }}
          />

          <WaterModal
            isOpen={waterModalOpen}
            dayKey={selectedDayKey === tomorrowKey ? todayKey : selectedDayKey}
            waterEntry={
              safeWaterByDate[selectedDayKey === tomorrowKey ? todayKey : selectedDayKey]
            }
            onClose={() => setWaterModalOpen(false)}
            onUpdateWater={handleUpdateWaterEntry}
          />

          <WeightModal
            isOpen={weightModalOpen}
            dayKey={selectedDayKey === tomorrowKey ? todayKey : selectedDayKey}
            latestWeightKg={latestWeightKg}
            onClose={() => setWeightModalOpen(false)}
            onSaveWeight={handleSaveWeight}
          />

          <NoteModal
            isOpen={noteModalOpen}
            dayKey={selectedDayKey === tomorrowKey ? todayKey : selectedDayKey}
            initialNote={
              safeNotesByDate[selectedDayKey === tomorrowKey ? todayKey : selectedDayKey] || ""
            }
            onClose={() => setNoteModalOpen(false)}
            onSaveNote={handleSaveNote}
          />
        </>
      )}

      <UndoBanner
        undoEntry={undoEntry}
        onUndo={handleUndoToastAction}
        onDismiss={handleDismissUndo}
      />
    </div>
  );
}
