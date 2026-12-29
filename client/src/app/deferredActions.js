import { enforcePlanLimits } from "../home/homeLogic.js";
import { importWithReload } from "../lib/chunkReload.js";
import { inferMealTypeFromClockAndText } from "../lib/dayBoundary.js";
import { filterPlanForPreferences } from "../lib/dietFilter.js";
import { formatUserErrorMessage } from "../lib/errorMessages.js";
import { findMenuDayForDate, getMenuDishNames } from "../lib/menuDay.js";
import { calculateMealTotals, computeRemainingTarget, normalizeAnalyzedItem } from "../lib/nutrition.js";
import { computeDishNutrition } from "../lib/portions.js";
import { getMealsForLogicalDay } from "../lib/storage.js";
import { computeTargets } from "../lib/targets.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { claimPhotoLogOnce, getMealMenuDishesForSlot, isWrongFileError } from "../photo/photoMeta.js";

export async function hydrateMissingShapeRecipesTask({
  items,
  mealId,
  deviceId,
  requestedKeys,
  persistState
}) {
  if (!mealId || !Array.isArray(items) || items.length === 0) return;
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
  let shouldRequestFoodShapeRecipe;
  let requestFoodShapeRecipe;
  try {
    const [dishMapperMod, shapeClientMod] = await Promise.all([
      importWithReload(() => import("../tray/dishMapper.js")),
      importWithReload(() => import("../lib/shapeClient.js"))
    ]);
    shouldRequestFoodShapeRecipe = dishMapperMod.shouldRequestFoodShapeRecipe;
    requestFoodShapeRecipe = shapeClientMod.requestFoodShapeRecipe;
  } catch {
    return;
  }
  for (const it of candidates) {
    if (!shouldRequestFoodShapeRecipe(it)) continue;
    const name = String(it.item || it.displayName || it.name || "").trim();
    const key = `${mealId}:${it.id || name.toLowerCase()}`;
    if (requestedKeys.has(key)) continue;
    requestedKeys.add(key);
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
}

export async function buildOutsideLogItems(clean, remembered = []) {
  const lower = clean.toLowerCase();
  const parts = lower === "chai and biscuits" ? ["Chai", "Biscuits"] : [clean];
  let applyProductToItem = null;
  let buildTypicalProductForFood = null;
  let findHandmadeShapeRecipe = null;
  try {
    const [brandMod, recipesMod] = await Promise.all([
      importWithReload(() => import("../lib/brandFollowUp.js")),
      importWithReload(() => import("../../../data/foodShapeRecipes.js"))
    ]);
    applyProductToItem = brandMod.applyProductToItem;
    buildTypicalProductForFood = brandMod.buildTypicalProductForFood;
    findHandmadeShapeRecipe = recipesMod.findHandmadeShapeRecipe;
  } catch {
    // Fallback to plain mess/dish table calculation if dynamic chunk fails offline
  }
  return parts.map((part) => {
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
}

export async function submitCheckCommandTask({
  clean,
  pf,
  draftSlot,
  draftItemsNow,
  isOffline,
  getAgentRuntime,
  stateRef,
  todayKey,
  activeMealType,
  conversationMemoryRef,
  handleRecordDishMemory,
  handleDiscardMealDraft,
  setCheckCommandNotice,
  setIsCommandBusy,
  setPhotoFlow,
  persistState,
  loggedPhotoRequestIdsRef,
  closePhotoFlow,
  resetToHome,
  photoMergeRef,
  draftEditsRef,
  pendingPostLogCheckRef,
  appendMealWithNotice,
  setActiveMealType,
  showMealLoggedToast
}) {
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
      if (draftDayKey === todayKey) {
        handleDiscardMealDraft();
      } else {
        closePhotoFlow();
      }
      return;
    }
    const nextSlot = res.nextMealType || pf.mealType || activeMealType;
    const nextItems = Array.isArray(res.nextItems) ? res.nextItems : pf.items || [];
    const isDraftMode = pf.mode === "check" && pf.checkMode !== "edit" && !pf.isPlanEdit;
    setPhotoFlow((prev) => (prev ? { ...prev, mealType: nextSlot, items: nextItems } : null));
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
      const newMeal = {
        id: generateUuidV4(),
        mealType: nextSlot,
        timestamp: Date.now(),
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
}

export async function hydrateFromCloudTask({
  loadAccountClient,
  stateRef,
  hydratingCloudRef,
  persistState,
  setOnboardingActive,
  setSyncConflict,
  setLastSyncedAt,
  setSyncStatus,
  runCloudSync
}) {
  try {
    const { fetchAccountState } = await loadAccountClient();
    const cloud = await fetchAccountState();
    if (cloud?.state && typeof cloud.state === "object") {
      const {
        detectSyncConflict,
        hasMeaningfulState,
        summarizeSyncState
      } = await importWithReload(() => import("../lib/syncConflict.js"));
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
}

export async function computePostLogNudgesTask({
  loggedMeal,
  stateRef,
  todayKey,
  dismissedNextBestBiteIds,
  setActiveAddBite,
  setActiveAdjust
}) {
  if (!loggedMeal) return;
  const initialLatest = stateRef.current;
  const initialTargets = initialLatest.profile ? computeTargets(initialLatest.profile) : null;
  if (!initialTargets?.valid || (loggedMeal.dayKey || todayKey) !== todayKey) {
    setActiveAddBite(null);
    return;
  }
  try {
    const [{ computeNextBestBite }, { adjustRemainingPlan, detectMealDeviation }] = await Promise.all([
      importWithReload(() => import("../lib/nextBestBite.js")),
      importWithReload(() => import("../lib/planAdjust.js"))
    ]);
    const latest = stateRef.current;
    const activeTargets = latest.profile ? computeTargets(latest.profile) : null;
    if (!activeTargets?.valid || (loggedMeal.dayKey || todayKey) !== todayKey) {
      setActiveAddBite(null);
      return;
    }
    const mealsNow = getMealsForLogicalDay(latest.meals, todayKey);
    const allMeals = mealsNow.some((m) => m.id === loggedMeal.id) ? mealsNow : [loggedMeal, ...mealsNow];
    const proteinGap = computeRemainingTarget(
      activeTargets.protein,
      calculateMealTotals(allMeals.flatMap((m) => m.items || [])).protein
    );
    const nb = activeTargets?.valid && latest.menu && proteinGap >= 5
      ? computeNextBestBite({
          meal: loggedMeal,
          dayMeals: allMeals,
          menu: latest.menu,
          todayPlan: latest.plansByDate?.[todayKey] || null,
          targets: activeTargets,
          diet: latest.profile?.diet || "nonveg",
          preferences: latest.preferences || { allergies: [], dislikes: [] },
          dismissedIds: dismissedNextBestBiteIds
        })
      : null;
    if (nb?.dish && proteinGap >= 5) {
      const mealProteinNow = Math.round(calculateMealTotals(loggedMeal.items || []).protein);
      const addProtein = Math.round(nb.protein || nb.itemPayload?.protein || 0);
      const bite = {
        ...nb,
        dishName: nb.dish,
        proteinGain: addProtein,
        count: nb.quantity || nb.itemPayload?.count || 1,
        qtyLabel: nb.quantity ? `take ${nb.quantity}` : "add 1",
        reasonText:
          nb.text ||
          `${loggedMeal.items?.[0]?.item || "This meal"} gives ${mealProteinNow}\u00A0g protein. ${nb.dish} makes it ${mealProteinNow + addProtein}\u00A0g.`
      };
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
}

export async function selectPhotoFlowFileTask({
  file,
  opts,
  activeMealType,
  todayKey,
  isOffline,
  stateRef,
  photoFlowRef,
  photoFlowUrlRef,
  analyzeAbortRef,
  checkedClearTimerRef,
  lastPhotoRequestIdRef,
  draftEditsRef,
  pendingPostLogCheckRef,
  photoMergeRef,
  shownNameDiffRequestIdsRef,
  revokePhotoFlowUrl,
  persistState,
  setPhotoNameCorrection,
  setLastPhotoFile,
  setAnalyzeError,
  setIsAnalyzing,
  setStageMessage,
  setPhotoFlow
}) {
  if (!file) return;
  if (checkedClearTimerRef.current) {
    window.clearTimeout(checkedClearTimerRef.current);
    checkedClearTimerRef.current = null;
  }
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
  if (!existingUrl) {
    revokePhotoFlowUrl();
    photoFlowUrlRef.current = objectUrl;
  }
  setLastPhotoFile(file);
  setAnalyzeError("");
  setIsAnalyzing(true);
  setStageMessage("Finding the food");
  setPhotoFlow({
    mode: "reading",
    requestId,
    checkingStatus: "",
    mealType: chosenMealType,
    dayKey: targetDayKey,
    targetDayKey,
    returnToDayKey,
    noFoodFound: false,
    isWrongFile: false,
    photoUrl: objectUrl,
    foundItems: [],
    loggedMeal: null,
    initialSelectedIndex: 0
  });
  const draftId = generateUuidV4();
  try {
    const [{ preparePhotoForUpload }, { analyzePlatePhoto }, mergeMod] = await Promise.all([
      importWithReload(() => import("../lib/imageResize.js")),
      importWithReload(() => import("../lib/analyzeClient.js")),
      importWithReload(() => import("../photo/photoCheckMerge.js"))
    ]);
    photoMergeRef.current = mergeMod;
    draftEditsRef.current = mergeMod.createDraftEditTracker(requestId);
    if (controller.signal.aborted) return;
    const res = await mergeMod.runParallelPhotoFlow({
      file,
      requestId,
      draftId,
      chosenMealType,
      targetDayKey,
      returnToDayKey,
      hints,
      objectUrl,
      deviceId: stateRef.current.deviceId,
      signal: controller.signal,
      preparePhotoForUpload,
      analyzePlatePhoto,
      normalizeAnalyzedItem,
      genId: generateUuidV4,
      setStageMessage,
      setPhotoFlow,
      getPhotoFlow: () => photoFlowRef.current,
      persistMealDraft: (val) => {
        if (targetDayKey !== todayKey) return;
        persistState((prev) => ({ ...prev, mealDraft: typeof val === "function" ? val(prev.mealDraft) : val }));
      },
      getPendingLog: () => pendingPostLogCheckRef.current,
      clearPendingLog: () => {
        pendingPostLogCheckRef.current = null;
      },
      getEdits: () => (draftEditsRef.current?.requestId === requestId ? draftEditsRef.current : null),
      getAllergies: () => stateRef.current.preferences?.allergies || [],
      shownNameDiffRequestIds: shownNameDiffRequestIdsRef.current,
      setPhotoNameCorrection,
      scheduleClearChecked: (rid) => {
        if (checkedClearTimerRef.current) window.clearTimeout(checkedClearTimerRef.current);
        checkedClearTimerRef.current = window.setTimeout(() => {
          checkedClearTimerRef.current = null;
          setPhotoFlow((prev) =>
            prev && prev.requestId === rid && prev.checkingStatus === "checked" ? { ...prev, checkingStatus: "" } : prev
          );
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
    if (analyzeAbortRef.current === controller) {
      analyzeAbortRef.current = null;
      setIsAnalyzing(false);
      setStageMessage("");
    }
  }
}

export async function resolveSyncConflictTask({
  choice,
  syncConflict,
  syncConflictBusy,
  setSyncConflictBusy,
  hydratingCloudRef,
  stateRef,
  persistState,
  setOnboardingActive,
  setSyncConflict,
  runCloudSync
}) {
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
      const { mergeLocalAndCloudState } = await importWithReload(() => import("../lib/syncConflict.js"));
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
}

export async function generateAndSavePlanTask({
  stateRef,
  dateKey,
  abortRef,
  setGenerating,
  setError,
  missingMenuMessage,
  fallbackErrorMessage,
  profileOverride,
  preferencesOverride,
  targetsOverride,
  force = false,
  isOffline,
  handleSavePlanForDate
}) {
  const latestState = stateRef.current;
  const activeProfile = profileOverride ?? latestState.profile;
  const activeTargets = targetsOverride ?? (activeProfile ? computeTargets(activeProfile) : null);
  if (!activeTargets?.valid) return null;
  if (!force) {
    const existing = latestState.plansByDate?.[dateKey];
    if (
      existing &&
      !existing.outOfDate &&
      !existing.targetsOutOfDate &&
      existing.meals &&
      existing.targets &&
      existing.targets.kcal === activeTargets.kcal &&
      existing.targets.protein === activeTargets.protein &&
      existing.targets.carbs === activeTargets.carbs &&
      existing.targets.fat === activeTargets.fat
    ) {
      return existing;
    }
  }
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
    const { generateDayPlan } = await importWithReload(() => import("../lib/planClient.js"));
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
}
