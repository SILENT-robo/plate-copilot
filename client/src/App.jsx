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
import { PlateHomeView } from "./components/PlateHomeView.jsx";
import { QuickLogSheet } from "./components/QuickLogSheet.jsx";
import { SetupScreen } from "./components/SetupScreen.jsx";
import { ThisWeekView } from "./components/ThisWeekView.jsx";
import { UndoBanner } from "./components/UndoBanner.jsx";
import { WaterModal } from "./components/WaterModal.jsx";
import { NoteModal, WeightModal } from "./components/WeightNoteModals.jsx";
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

  // Plate Home overlay state (Screens 2..6)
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
    };
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeTab, plateOverlay?.mode]);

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
    const nowDt = new Date();
    const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
    const hasMealInList = mealsNow.some((m) => m.id === meal.id);
    const dayMealsForCalc = hasMealInList ? mealsNow : [meal, ...mealsNow];
    const totalsNow = calculateMealTotals(dayMealsForCalc.flatMap((m) => m.items || []));
    const proteinGap = Math.max(0, activeTargets.protein - totalsNow.protein);
    if (proteinGap < 5) return null;
    const menuDayNow = findMenuDayForDate(latest.menu, todayKey);
    if (!menuDayNow) return null;
    const nb = computeNextBestBite({
      meal,
      dayMeals: dayMealsForCalc,
      menuDay: menuDayNow,
      canteen: latest.canteen,
      diet: latest.profile?.diet || "nonveg",
      allergies: latest.preferences?.allergies || [],
      dislikes: latest.preferences?.dislikes || [],
      targets: activeTargets,
      now: nowDt,
      dismissedIds: dismissedNextBestBiteIds
    });
    if (!nb || !nb.dishName) return null;
    const mealProteinNow = Math.round(calculateMealTotals(meal.items || []).protein);
    const addProtein = Math.round(nb.proteinGain || nb.itemPayload?.protein || 0);
    return {
      ...nb,
      dish: nb.dishName,
      count: nb.itemPayload?.count || 2,
      qtyLabel: nb.itemPayload?.count ? `take ${nb.itemPayload.count}` : "add 1",
      reasonText:
        nb.message ||
        `${meal.items?.[0]?.item || "This meal"} gives ${mealProteinNow} g protein. ${nb.dishName} makes it ${mealProteinNow + addProtein} g.`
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
    const dev = detectMealDeviation(todayMeals, activePlatePlan, targetsResult, new Date());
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
    if (!dev?.needsAdjustment) return null;
    return {
      message: dev.message || `Projected day is off by ${Math.round(Math.abs(dev.deltaKcal || 0))} kcal.`,
      onAdjust: () => {
        const snapshot = activePlatePlan;
        const adjusted = adjustRemainingPlan(
          activePlatePlan,
          todayMeals,
          targetsResult,
          new Date()
        );
        if (adjusted?.updatedPlan) {
          setPlanUndoSnapshot(snapshot);
          handleSavePlanForDate(todayKey, adjusted.updatedPlan);
        }
      },
      onDismiss: () => setPlanUndoSnapshot(null)
    };
  }, [selectedDayKey, todayKey, activePlatePlan, targetsResult, todayMeals, planUndoSnapshot, handleSavePlanForDate]);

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

  const hideLegacyChrome =
    activeTab === "today" || activeTab === "week" || activeTab === "report-card";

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

            {activeTab === "today" && !editingMeal && (
              <PlateHomeView
                selectedDayKey={selectedDayKey}
                todayKey={todayKey}
                tomorrowKey={tomorrowKey}
                activeMealType={activeMealType}
                onChangeMealType={(slot) => {
                  setActiveMealType(slot);
                  if (plateOverlay) dismissPlateOverlay();
                }}
                onOpenDrawer={() => setDrawerOpen(true)}
                dayMeals={activeDayMeals}
                activePlan={activePlatePlan}
                menuDay={activePlateMenuDay}
                hasMenu={Boolean(appState.menu)}
                hasTargets={Boolean(targetsResult?.valid)}
                targets={targetsResult?.valid ? targetsResult : null}
                dayTotals={activeDayTotals}
                allergies={safePreferences.allergies}
                isGeneratingPlan={isGeneratingToday}
                planError={todayPlanError}
                onGeneratePlan={() => handleGenerateTodayPlan()}
                deviationBanner={deviationBanner}
                overlayMode={plateOverlay?.mode || null}
                overlayData={plateOverlay?.data || null}
                onAtePlannedMeal={handleAtePlannedFromPlate}
                onOpenMealEditor={(mealId) => {
                  dismissPlateOverlay();
                  setEditingMealId(mealId);
                }}
                onUndoOverlay={handleUndoPlateOverlay}
                onDismissOverlay={dismissPlateOverlay}
                onAcceptNextBite={handleAcceptNextBiteOverlay}
                onRejectNextBite={handleRejectNextBiteOverlay}
                onConfirmSwap={handleConfirmSwapOverlay}
                onConfirmDelete={handleConfirmDeleteOverlay}
                onOpenMenuUpload={() => setActiveTab("menu")}
                onOpenSetup={handleOpenMore}
                onOpenQuickLog={() => handleOpenQuickLog(activeMealType)}
                onPickPhotoFile={handlePickPlatePhoto}
                onSubmitCommandText={handleSubmitCommandText}
                onSubmitCommandAudio={handleSubmitCommandAudio}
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
