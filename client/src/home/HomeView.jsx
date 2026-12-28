import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ALLERGY_BANNER_TEXT,
  cleanDishName,
  getDishAllergenInfo,
  normalizeAllergies
} from "../lib/allergens.js";
import {
  formatCompactDayKey,
  formatDayKey,
  getMealLabel,
  getWeekdayName,
  MEAL_TYPES
} from "../lib/dayBoundary.js";
import { formatMenuDate, isMenuStale } from "../lib/dietFilter.js";
import { formatDishName, formatItemDisplayName } from "../lib/dishFormat.js";
import { isDailyLimitError } from "../lib/errorMessages.js";
import { calculateMealTotals } from "../lib/nutrition.js";
import { TrayView } from "../tray/TrayView.jsx";
import { WaterLine } from "../water/WaterLine.jsx";
import {
  Button,
  ButtonRow,
  CheckIcon,
  CommandBar,
  DishRow,
  MenuIcon,
  Sentence
} from "../ui/index.js";
import {
  buildDoneSummary,
  buildMealMacroLines,
  classifyAllergyMenuDishes,
  enforcePlanLimits,
  filterDishesByPreferences,
  formatDiffPortion,
  formatSkipBadgeText,
  formatWaterToast,
  getAteOutsideChoices,
  getShortDishButtonLabel,
  resolveCanteenExtrasForMeal,
  shouldLeadWithAddSuggestion,
  sortDishesProteinFirst
} from "./homeLogic.js";
import "./home.css";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

function getEntryName(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return entry.trim();
  return String(entry.dish || entry.item || entry.name || "").trim();
}

function getNormalizedMenuList(menuDay, mealType) {
  const raw = Array.isArray(menuDay?.meals?.[mealType]) ? menuDay.meals[mealType] : [];
  const seen = new Set();
  const list = [];
  for (const entry of raw) {
    const name = getEntryName(entry);
    if (!name) continue;
    const key = cleanDishName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    list.push(formatDishName(name));
  }
  return list;
}

function isTouchInsideTray(target) {
  if (!target || typeof target.closest !== "function") return false;
  return Boolean(target.closest(".pc-home-tray-wrap, .pc-tray-box, canvas"));
}

export function HomeView({
  selectedDayKey,
  todayKey,
  tomorrowKey,
  activeMealType = "dinner",
  onChangeMealType,
  onSelectDayKey,
  onOpenWeek,
  onOpenProgress,
  onOpenMore,
  onOpenTray,
  onOpenAsk,
  onStartListening,
  onOpenCamera,
  onOpenFixDish,
  onEditLoggedMeal,
  onAtePlannedMeal,
  onUndoMeal,
  onAcceptNextBite,
  onDismissNextBite,
  onAcceptAdjust,
  onUndoAdjust,
  onUpdatePlanMeal,
  onOpenMenuUpload,
  onOpenYou,
  onGeneratePlan,
  onChangeTomorrowPlan,
  onBackToToday,
  menuPlanNeedsRefresh = false,
  canteenExtras = null,
  onAddCanteenExtra,
  skippedMeals = null,
  onSkipMeal,
  onUndoSkipMeal,
  sameAsLastCandidate = null,
  onRepeatLastMeal,
  mealDraft = null,
  onFinishDraft,
  onDiscardDraft,
  mealLoggedToast = null,
  onUndoMealLoggedToast,
  onDismissMealLoggedToast,
  waterMl = 0,
  waterGoalMl = 2500,
  onAddWaterGlass,
  onRemoveWaterGlass,
  dayMeals = [],
  activePlan = null,
  menuDay = null,
  menuUploadedAt = null,
  hasMenu = false,
  hasTargets = false,
  targets = null,
  dayTotals = { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  isOffline = false,
  isGeneratingPlan = false,
  planError = "",
  activeAddBite = null,
  activeAdjust = null,
  waterToast = null,
  onUndoWater,
  onDismissWaterToast,
  isCommandBusy = false,
  commandBusyLabel = "",
  commandError = "",
  onDismissCommandError,
  photoNameCorrection = null,
  onAcceptPhotoNameCorrection,
  onDismissPhotoNameCorrection,
  recentOutsideFoods = [],
  onStartOutsideLog,
  autoPlannedDaysRef: propAutoPlannedDaysRef,
  onOpenFoodSearch
}) {
  const [swapState, setSwapState] = useState(null);
  const [oldMenuDismissed, setOldMenuDismissed] = useState(false);
  const [outsidePickerOpen, setOutsidePickerOpen] = useState(false);
  const [trayAnim, setTrayAnim] = useState("load");
  const [manualSlotView, setManualSlotView] = useState(false);
  const swipeRef = useRef(null);
  const localAutoPlannedDaysRef = useRef(new Set());
  const autoPlannedDaysRef = propAutoPlannedDaysRef || localAutoPlannedDaysRef;

  const isTomorrow = Boolean(tomorrowKey && selectedDayKey === tomorrowKey);
  const isFutureDay = Boolean(todayKey && selectedDayKey && selectedDayKey > todayKey);
  const isPastDay = Boolean(todayKey && selectedDayKey && selectedDayKey < todayKey);
  const futureWeekday = isFutureDay && selectedDayKey ? getWeekdayName(selectedDayKey) : "";
  const futureDayLabel = isTomorrow
    ? "Tomorrow"
    : futureWeekday
      ? futureWeekday.charAt(0).toUpperCase() + futureWeekday.slice(1)
      : "That day";
  const futureDayPossessive = isTomorrow ? "tomorrow\u2019s" : `${futureDayLabel}\u2019s`;
  const normalizedAllergies = useMemo(() => normalizeAllergies(allergies), [allergies]);
  const hasAllergies = normalizedAllergies.length > 0;
  const dailyTargetKcal = Number(targets?.kcal) || 0;
  const filterPrefs = useMemo(
    () => ({ diet, allergies: normalizedAllergies, dislikes, menuDay }),
    [diet, normalizedAllergies, dislikes, menuDay]
  );

  const effectivePlan = useMemo(() => {
    if (!activePlan) return null;
    return enforcePlanLimits(activePlan, dailyTargetKcal).plan;
  }, [activePlan, dailyTargetKcal]);

  const dayKeyForPlan = selectedDayKey || todayKey || "";
  const hasPlanError = Boolean(planError);
  // Item 15: NEVER trigger auto-planning for today when viewing a past day
  const shouldAutoPlan = Boolean(
    !isPastDay &&
    hasMenu &&
    hasTargets &&
    !effectivePlan &&
    !isOffline &&
    !isGeneratingPlan &&
    !hasPlanError &&
    dayKeyForPlan &&
    typeof onGeneratePlan === "function" &&
    !autoPlannedDaysRef.current.has(dayKeyForPlan)
  );

  useEffect(() => {
    if (!shouldAutoPlan) return;
    autoPlannedDaysRef.current.add(dayKeyForPlan);
    onGeneratePlan();
  }, [shouldAutoPlan, dayKeyForPlan, onGeneratePlan]);

  const loggedSlotSet = useMemo(() => {
    const set = new Set();
    for (const meal of dayMeals || []) {
      if (meal?.mealType) set.add(meal.mealType);
    }
    return set;
  }, [dayMeals]);

  const allFourLogged = !isFutureDay && MEAL_TYPES.every((t) => loggedSlotSet.has(t));

  const activeMealLogs = useMemo(
    () => (dayMeals || []).filter((meal) => meal?.mealType === activeMealType),
    [dayMeals, activeMealType]
  );

  const latestActiveMeal = activeMealLogs.length > 0 ? activeMealLogs[activeMealLogs.length - 1] : null;
  const isMealLogged = !isFutureDay && activeMealLogs.length > 0;
  const skipEntry = !isFutureDay && skippedMeals ? skippedMeals[activeMealType] : null;
  const isMealSkipped = Boolean(skipEntry && !isMealLogged);

  const activeLoggedItems = useMemo(() => {
    const out = [];
    for (const meal of activeMealLogs) {
      for (const item of meal?.items || []) {
        out.push({ ...item, _mealRecord: meal });
      }
    }
    return out;
  }, [activeMealLogs]);

  const rawPlannedItems = useMemo(
    () => (Array.isArray(effectivePlan?.meals?.[activeMealType]) ? effectivePlan.meals[activeMealType] : []),
    [effectivePlan, activeMealType]
  );

  // Item 13: filter planned items, empty-plan list, and "also on the menu" using allergies, dislikes, and diet
  const safePlannedItems = useMemo(
    () => filterDishesByPreferences(sortDishesProteinFirst(rawPlannedItems), filterPrefs),
    [rawPlannedItems, filterPrefs]
  );

  const menuDishes = useMemo(
    () => getNormalizedMenuList(menuDay, activeMealType),
    [menuDay, activeMealType]
  );

  const safeMenuDishes = useMemo(
    () => filterDishesByPreferences(menuDishes, filterPrefs),
    [menuDishes, filterPrefs]
  );

  const alsoOnMenuDishes = useMemo(() => {
    if (safeMenuDishes.length === 0) return [];
    const currentSet = new Set(safePlannedItems.map((it) => cleanDishName(getEntryName(it))));
    return safeMenuDishes.filter((name) => !currentSet.has(cleanDishName(name)));
  }, [safeMenuDishes, safePlannedItems]);

  // Item 12: canteen extras shown separately with ₹ price and "add", NEVER included in "I ate this"
  const activeCanteenExtras = useMemo(
    () => resolveCanteenExtrasForMeal(effectivePlan, activeMealType, canteenExtras, filterPrefs),
    [effectivePlan, activeMealType, canteenExtras, filterPrefs]
  );

  const allergyGroups = useMemo(
    () => classifyAllergyMenuDishes(menuDishes, safePlannedItems, normalizedAllergies),
    [menuDishes, safePlannedItems, normalizedAllergies]
  );

  const showAdd = Boolean(activeAddBite && !isFutureDay);
  const addLoggedItems = useMemo(
    () => (Array.isArray(activeAddBite?.loggedItems) ? activeAddBite.loggedItems : activeLoggedItems),
    [activeAddBite, activeLoggedItems]
  );
  const leadWithSuggestion = showAdd && shouldLeadWithAddSuggestion(addLoggedItems);
  const showAdjust = Boolean(activeAdjust && !showAdd && !isFutureDay);
  const showSwap = Boolean(swapState && swapState.mealType === activeMealType && !showAdd && !showAdjust);
  const showDone = Boolean(allFourLogged && !showAdd && !showAdjust && !showSwap && !manualSlotView);
  const showOldMenu = Boolean(
    hasMenu &&
    !isFutureDay &&
    !isMealLogged &&
    !showAdd &&
    !showAdjust &&
    !showSwap &&
    !showDone &&
    !oldMenuDismissed &&
    menuUploadedAt &&
    isMenuStale({ uploadedAt: menuUploadedAt })
  );

  const adjustDiffMap = useMemo(() => {
    const map = new Map();
    if (!showAdjust) return map;
    const list = activeAdjust?.itemDiffs?.[activeMealType] || [];
    for (const diff of list) {
      map.set(cleanDishName(diff.dish), diff);
    }
    return map;
  }, [showAdjust, activeAdjust, activeMealType]);

  const isAutoPlanning = Boolean(
    !isPastDay &&
    hasMenu &&
    hasTargets &&
    !effectivePlan &&
    !isOffline &&
    !hasPlanError &&
    (isGeneratingPlan || !autoPlannedDaysRef.current.has(dayKeyForPlan))
  );
  const showWorkingOutPlan = Boolean(
    !isPastDay &&
    hasMenu &&
    hasTargets &&
    !effectivePlan &&
    !isMealLogged &&
    !isMealSkipped &&
    !showAdd &&
    !showAdjust &&
    !showSwap &&
    !showDone &&
    (isGeneratingPlan || isAutoPlanning)
  );
  const showRetryPlanButton = Boolean(
    !isPastDay &&
    hasMenu &&
    hasTargets &&
    !effectivePlan &&
    !isMealLogged &&
    !isMealSkipped &&
    !showAdd &&
    !showAdjust &&
    !showSwap &&
    !showDone &&
    !isGeneratingPlan &&
    !isAutoPlanning &&
    (hasPlanError || isOffline)
  );
  // Item 38: when a draft waits, its Finish/Discard row replaces "I ate this"
  const hasWaitingDraft = Boolean(
    mealDraft && !isFutureDay && !isPastDay && !showAdd && !waterToast && !mealLoggedToast
  );

  const tomorrowTotals = useMemo(() => {
    if (!isFutureDay || !effectivePlan) return null;
    if (
      effectivePlan.totals &&
      (effectivePlan.totals.kcal > 0 ||
        effectivePlan.totals.protein > 0 ||
        effectivePlan.totals.carbs > 0 ||
        effectivePlan.totals.fat > 0)
    ) {
      return effectivePlan.totals;
    }
    return calculateMealTotals(
      MEAL_TYPES.flatMap((type) =>
        Array.isArray(effectivePlan?.meals?.[type]) ? effectivePlan.meals[type] : []
      )
    );
  }, [isFutureDay, effectivePlan]);

  // Determine active tray items & animation trigger
  const trayItems = useMemo(() => {
    if (showDone || showWorkingOutPlan) return [];
    if (showAdd) {
      const biteItem = {
        dish: activeAddBite.dish,
        quantity: activeAddBite.quantity || 1,
        unit: activeAddBite.unit,
        suggested: true
      };
      return [...addLoggedItems, biteItem];
    }
    if (showSwap) return swapState.items;
    if (showAdjust) {
      const adjustedMeal = activeAdjust?.nextPlan?.meals?.[activeMealType];
      return Array.isArray(adjustedMeal) ? sortDishesProteinFirst(adjustedMeal) : safePlannedItems;
    }
    if (isMealLogged) return activeLoggedItems;
    return safePlannedItems;
  }, [
    showDone,
    showWorkingOutPlan,
    showAdd,
    showSwap,
    showAdjust,
    activeAddBite,
    addLoggedItems,
    activeLoggedItems,
    swapState,
    activeAdjust,
    activeMealType,
    isMealLogged,
    safePlannedItems
  ]);

  const handleSelectTab = (mealType) => {
    setSwapState(null);
    setManualSlotView(true);
    setTrayAnim("load");
    if (typeof onChangeMealType === "function") {
      onChangeMealType(mealType);
    }
  };

  const handleSwipeStart = (e) => {
    if (showAdd || e.touches.length !== 1) return;
    if (isTouchInsideTray(e.target)) {
      swipeRef.current = null;
      return;
    }
    const touch = e.touches[0];
    swipeRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleSwipeEnd = (e) => {
    if (!swipeRef.current || e.changedTouches.length !== 1) return;
    const start = swipeRef.current;
    swipeRef.current = null;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.4) return;

    const currentIdx = Math.max(0, MEAL_TYPES.indexOf(activeMealType));
    if (dx < 0) {
      // Swipe left -> next meal; past Dinner -> Tomorrow
      if (currentIdx < MEAL_TYPES.length - 1) {
        handleSelectTab(MEAL_TYPES[currentIdx + 1]);
      } else if (!isFutureDay && tomorrowKey && typeof onSelectDayKey === "function") {
        setSwapState(null);
        setManualSlotView(false);
        setTrayAnim("load");
        onSelectDayKey(tomorrowKey);
        if (typeof onChangeMealType === "function") onChangeMealType("breakfast");
      }
    } else {
      // Swipe right -> previous meal; before Breakfast on Tomorrow -> Today Dinner
      if (currentIdx > 0) {
        handleSelectTab(MEAL_TYPES[currentIdx - 1]);
      } else if (isFutureDay && todayKey && typeof onSelectDayKey === "function") {
        setSwapState(null);
        setManualSlotView(true);
        setTrayAnim("load");
        onSelectDayKey(todayKey);
        if (typeof onChangeMealType === "function") onChangeMealType("dinner");
      }
    }
  };

  const handleTapAlsoDish = (dishName) => {
    const baseItems = safePlannedItems;
    const baseMealType = activeMealType;
    const targetKcal = Number(targets?.kcal) || 0;
    import("./homeSwap.js").then(({ rebalanceMealWithAddedDish }) => {
      const result = rebalanceMealWithAddedDish({
        currentItems: baseItems,
        addedDish: dishName,
        mealType: baseMealType,
        dailyTargetKcal: targetKcal,
        diet,
        allergies: normalizedAllergies,
        dislikes
      });
      setTrayAnim("swap");
      setSwapState({
        mealType: baseMealType,
        addedDish: dishName,
        ...result
      });
    });
  };

  const handlePutItBack = () => {
    setTrayAnim("swap");
    setSwapState(null);
  };

  const handleAteThis = () => {
    const rawItems = showSwap ? swapState.items : safePlannedItems;
    const itemsToLog = rawItems.map(({ _isAdded, _mealRecord, ...rest }) => rest);
    if (showSwap && typeof onUpdatePlanMeal === "function") {
      onUpdatePlanMeal(selectedDayKey, activeMealType, itemsToLog);
    }
    setTrayAnim(null);
    setSwapState(null);
    setManualSlotView(false);
    if (typeof onAtePlannedMeal === "function") {
      onAtePlannedMeal(activeMealType, itemsToLog);
    }
  };

  const handleKeepAdjust = () => {
    setTrayAnim("load");
    if (typeof onAcceptAdjust === "function") {
      onAcceptAdjust(activeAdjust);
    }
  };

  const handleUndoAdjust = () => {
    setTrayAnim("load");
    if (typeof onUndoAdjust === "function") {
      onUndoAdjust();
    }
  };

  const handleSeeTomorrow = () => {
    setSwapState(null);
    setManualSlotView(false);
    setTrayAnim("load");
    if (tomorrowKey && typeof onSelectDayKey === "function") {
      onSelectDayKey(tomorrowKey);
    }
    if (typeof onChangeMealType === "function") {
      onChangeMealType("breakfast");
    }
  };

  const handleBackToToday = () => {
    setSwapState(null);
    setManualSlotView(false);
    setTrayAnim("load");
    if (typeof onBackToToday === "function") {
      onBackToToday();
      return;
    }
    if (todayKey && typeof onSelectDayKey === "function") {
      onSelectDayKey(todayKey);
    }
  };

  const modeModifier = showAdd
    ? leadWithSuggestion
      ? "pc-home--add pc-home--add-long"
      : "pc-home--add"
    : showAdjust
      ? "pc-home--adjust"
      : showSwap
        ? "pc-home--swap"
        : showDone
          ? "pc-home--done"
          : showOldMenu
            ? "pc-home--oldmenu"
            : hasAllergies && !isTomorrow && !isMealLogged
              ? "pc-home--allergy"
              : isOffline
                ? "pc-home--offline"
                : waterToast
                  ? "pc-home--water"
                  : isFutureDay
                    ? "pc-home--tomorrow"
                    : "";

  const compactDateLabel = formatCompactDayKey(selectedDayKey || todayKey);
  const fullDateLabel = formatDayKey(selectedDayKey || todayKey);
  const isNotToday = isTomorrow || isFutureDay || isPastDay;
  const waterBannerText = waterToast ? formatWaterToast(waterToast) : "";
  const outsideChoices = useMemo(
    () => getAteOutsideChoices(recentOutsideFoods),
    [recentOutsideFoods]
  );

  const handleSelectOutside = (choice) => {
    setOutsidePickerOpen(false);
    if (typeof onStartOutsideLog === "function") {
      onStartOutsideLog(choice, activeMealType);
    }
  };

  const macroLines = useMemo(
    () =>
      buildMealMacroLines({
        mealType: activeMealType,
        isLogged: isMealLogged,
        mealItems: isMealLogged ? activeLoggedItems : safePlannedItems,
        dayMeals,
        dayTotals,
        targets,
        activeAdjust: showAdjust ? activeAdjust : null,
        isTomorrow,
        isFutureDay,
        futureDayLabel,
        hasMenu,
        tomorrowTotals
      }),
    [
      activeMealType,
      isMealLogged,
      activeLoggedItems,
      safePlannedItems,
      dayMeals,
      dayTotals,
      targets,
      showAdjust,
      activeAdjust,
      isTomorrow,
      isFutureDay,
      futureDayLabel,
      hasMenu,
      tomorrowTotals
    ]
  );

  const macroSubRef = useRef(null);
  const [useShortLeftPrefix, setUseShortLeftPrefix] = useState(false);

  useLayoutEffect(() => {
    const el = macroSubRef.current;
    if (!el || macroLines.isOverTarget || !macroLines.line2Short || !macroLines.line2) {
      setUseShortLeftPrefix(false);
      return undefined;
    }
    const checkOverflow = () => {
      const node = macroSubRef.current;
      if (!node || macroLines.isOverTarget || !macroLines.line2Short) return;
      const fullSpan = node.querySelector(".pc-macro-full");
      const prevText = fullSpan ? fullSpan.textContent : "";
      if (fullSpan && prevText !== macroLines.line2) {
        fullSpan.textContent = macroLines.line2;
      }
      const overflows = node.scrollWidth > node.clientWidth + 1;
      if (fullSpan && prevText !== macroLines.line2) {
        fullSpan.textContent = prevText;
      }
      setUseShortLeftPrefix(overflows);
    };
    checkOverflow();
    if (typeof ResizeObserver === "undefined") {
      if (typeof window !== "undefined") {
        window.addEventListener("resize", checkOverflow);
        return () => window.removeEventListener("resize", checkOverflow);
      }
      return undefined;
    }
    const ro = new ResizeObserver(checkOverflow);
    ro.observe(el);
    return () => ro.disconnect();
  }, [macroLines.line2, macroLines.line2Short, macroLines.isOverTarget]);

  const renderMacroSummary = (extraClass = "") => {
    if (showSwap) {
      return <p className={`pc-home-sentence ${extraClass}`.trim()}>{swapState.sentence}</p>;
    }
    if (isOffline) {
      return (
        <p className={`pc-home-sentence ${extraClass}`.trim()}>
          You’re offline. Tapping still works. Photos and typing need internet.
        </p>
      );
    }
    if (macroLines.isAdjustOrMessage) {
      return <p className={`pc-home-sentence ${extraClass}`.trim()}>{macroLines.line1}</p>;
    }
    const line2Text =
      !macroLines.isOverTarget && useShortLeftPrefix && macroLines.line2Short
        ? macroLines.line2Short
        : macroLines.line2;
    return (
      <div className="pc-home-macro-group">
        <p
          className={`pc-home-sentence pc-home-macro-line ${extraClass}`.trim()}
          aria-label={macroLines.line1}
        >
          <span className="pc-macro-full">{macroLines.line1}</span>
          <span className="pc-macro-compact" aria-hidden="true">
            {macroLines.line1Compact}
          </span>
        </p>
        {macroLines.line2 ? (
          <p
            ref={macroSubRef}
            className={`pc-home-macro-sub${macroLines.isOverTarget ? " pc-home-macro-sub--over" : ""}`}
            aria-label={macroLines.line2}
          >
            <span className="pc-macro-full">{line2Text}</span>
            <span className="pc-macro-compact" aria-hidden="true">
              {macroLines.line2Compact}
            </span>
          </p>
        ) : null}
        {macroLines.missingMacrosNotice ? (
          <p className="pc-home-macro-missing">{macroLines.missingMacrosNotice}</p>
        ) : null}
      </div>
    );
  };

  const adjustItems = showAdjust
    ? (Array.isArray(activeAdjust?.nextPlan?.meals?.[activeMealType])
        ? sortDishesProteinFirst(activeAdjust.nextPlan.meals[activeMealType])
        : safePlannedItems)
    : [];

  const visibleDishCount = showSwap
    ? swapState.items.length
    : showAdjust
      ? adjustItems.length
      : isMealLogged
        ? activeLoggedItems.length
        : showAdd
          ? addLoggedItems.length + 1
          : safePlannedItems.length;
  const isDenseList =
    !showDone && !showWorkingOutPlan && !isMealSkipped && hasMenu && visibleDishCount >= 4;
  const isManyDishes = isDenseList && visibleDishCount >= 5;

  const showFixedMacroSlot =
    showSwap ||
    showAdjust ||
    isMealLogged ||
    (!showDone &&
      !showAdd &&
      !isMealSkipped &&
      hasMenu &&
      !showWorkingOutPlan &&
      safePlannedItems.length > 0 &&
      !showOldMenu &&
      !(hasAllergies && !isFutureDay));

  const homeClassName = [
    "pc-home",
    modeModifier,
    isDenseList ? "pc-home--dense" : "",
    isManyDishes ? "pc-home--many" : "",
    isMealLogged ? "pc-home--logged" : ""
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={homeClassName}
      onTouchStart={handleSwipeStart}
      onTouchEnd={handleSwipeEnd}
    >
      {/* Header */}
      {showAdd ? (
        <header className="pc-home-header">
          <div className="pc-home-topbar">
            <span className="pc-home-topbar-title">
              {getMealLabel(activeAddBite.mealType || activeMealType)} logged
            </span>
            <button
              type="button"
              className="pc-home-undo-link"
              onClick={() => {
                setTrayAnim(null);
                onUndoMeal?.(activeAddBite.mealId || latestActiveMeal?.id);
              }}
            >
              Undo
            </button>
          </div>
        </header>
      ) : (
        <header className="pc-home-header">
          <div className="pc-home-topbar">
            <div className="pc-home-topbar-left">
              <button
                type="button"
                className="pc-home-date-btn"
                aria-label={fullDateLabel}
                onClick={onOpenWeek}
              >
                {compactDateLabel}
              </button>
              {tomorrowKey && typeof onSelectDayKey === "function" ? (
                <button
                  type="button"
                  className="pc-home-day-toggle-btn"
                  onClick={isNotToday ? handleBackToToday : handleSeeTomorrow}
                >
                  {isNotToday ? "Today" : "Tomorrow"}
                </button>
              ) : null}
            </div>
            <div className="pc-home-topbar-right">
              <button
                type="button"
                className="pc-home-progress-btn"
                onClick={onOpenProgress || onOpenWeek}
              >
                <span className="pc-home-progress-full">Track your progress</span>
                <span className="pc-home-progress-short">Progress</span>
              </button>
              <button
                type="button"
                className="pc-home-menu-btn"
                aria-label="Everything else"
                onClick={onOpenMore}
              >
                <MenuIcon />
              </button>
            </div>
          </div>
          <nav className="pc-home-tabs" aria-label="Meals">
            {MEAL_TYPES.map((type) => {
              const isActive = type === activeMealType && !showDone;
              const isTabActive = type === activeMealType;
              const isChecked = !isFutureDay && loggedSlotSet.has(type);
              const isSkippedTab = !isFutureDay && !isChecked && Boolean(skippedMeals?.[type]);
              return (
                <button
                  key={type}
                  type="button"
                  className={`pc-home-tab ${isTabActive ? "pc-home-tab--active" : ""}`.trim()}
                  aria-current={isActive ? "true" : undefined}
                  aria-label={isSkippedTab ? `${getMealLabel(type)}, skipped` : undefined}
                  onClick={() => handleSelectTab(type)}
                >
                  <span>{getMealLabel(type)}</span>
                  {isChecked ? <CheckIcon size={15} /> : null}
                </button>
              );
            })}
          </nav>
        </header>
      )}

      {/* Main body */}
      <main className="pc-home-main">
        <div className="pc-home-tray-wrap">
          <TrayView
            items={trayItems}
            suggestedDish={showAdd ? activeAddBite.dish : ""}
            animationTrigger={trayAnim}
            forceStill={showWorkingOutPlan}
            width="var(--pc-home-tray-w)"
            height="var(--pc-home-tray-h)"
            onTapTray={onOpenTray}
          />
        </div>

        <div className="pc-home-scroll">

          {showDone ? (
            <>
              <h1 className="pc-home-done-title">That’s today done.</h1>
              <p className="pc-home-sentence pc-home-sentence--lg">
                {buildDoneSummary({ dayTotals, dayMeals, targets })}
              </p>
            </>
          ) : showAdd ? (
            (() => {
              const suggestedRow = (
                <DishRow
                  name={formatDishName(activeAddBite.dish)}
                  portion={formatDiffPortion(activeAddBite, { asTake: true })}
                  marked
                  onClick={
                    onOpenFixDish
                      ? () =>
                          onOpenFixDish(
                            activeAddBite.dish,
                            latestActiveMeal || { mealType: activeMealType },
                            -1,
                            activeMealType
                          )
                      : undefined
                  }
                />
              );
              const suggestedSentence = (
                <Sentence size="lg">
                  {activeAddBite.sentence || activeAddBite.text}
                </Sentence>
              );
              const loggedRows = addLoggedItems.map((item, idx) => (
                <DishRow
                  key={`add-logged-${idx}-${getEntryName(item)}`}
                  name={formatItemDisplayName(item)}
                  portion={formatDiffPortion(item)}
                  marked={false}
                  muted={false}
                  onClick={
                    onOpenFixDish
                      ? () =>
                          onOpenFixDish(
                            getEntryName(item),
                            item._mealRecord || latestActiveMeal || { mealType: activeMealType },
                            idx,
                            activeMealType
                          )
                      : undefined
                  }
                />
              ));

              if (leadWithSuggestion) {
                return (
                  <>
                    <div className="pc-home-add-lead">
                      {suggestedRow}
                      {suggestedSentence}
                    </div>
                    <div className="pc-home-dishes pc-home-dishes--after-suggestion">
                      {loggedRows}
                    </div>
                  </>
                );
              }

              return (
                <>
                  <div className="pc-home-dishes">
                    {loggedRows}
                    {suggestedRow}
                  </div>
                  {suggestedSentence}
                </>
              );
            })()
          ) : showAdjust ? (
            <div className="pc-home-dishes">
              {adjustItems.map((item, idx) => {
                const name = getEntryName(item);
                const diff = adjustDiffMap.get(cleanDishName(name));
                return (
                  <DishRow
                    key={`adj-${idx}-${name}`}
                    name={formatItemDisplayName(item)}
                    portion={formatDiffPortion(item, { oldQty: diff?.oldQuantity })}
                    marked
                    onClick={
                      onOpenFixDish
                        ? () =>
                            onOpenFixDish(
                              name,
                              activeAdjust?.nextPlan || effectivePlan,
                              idx,
                              activeMealType
                            )
                        : undefined
                    }
                  />
                );
              })}
            </div>
          ) : showSwap ? (
            <div className="pc-home-dishes">
              {swapState.items.map((item, idx) => {
                const name = getEntryName(item);
                const clean = cleanDishName(name);
                const isAdded = Boolean(item._isAdded) || clean === cleanDishName(swapState.addedDish);
                const oldQty = swapState.oldQuantities?.[clean];
                return (
                  <DishRow
                    key={`swap-${idx}-${name}`}
                    name={formatItemDisplayName(item)}
                    portion={formatDiffPortion(item, { oldQty, isAdded })}
                    marked
                    onClick={
                      onOpenFixDish
                        ? () =>
                            onOpenFixDish(
                              name,
                              { mealType: activeMealType, items: swapState.items },
                              idx,
                              activeMealType
                            )
                        : undefined
                    }
                  />
                );
              })}
            </div>
          ) : isMealLogged ? (
            <div className="pc-home-dishes">
              {activeLoggedItems.map((item, idx) => (
                <DishRow
                  key={`logged-${idx}-${getEntryName(item)}`}
                  name={formatItemDisplayName(item)}
                  portion={formatDiffPortion(item)}
                  marked={false}
                  onClick={
                    onOpenFixDish
                      ? () =>
                          onOpenFixDish(
                            getEntryName(item),
                            item._mealRecord || latestActiveMeal || { mealType: activeMealType },
                            idx,
                            activeMealType
                          )
                      : undefined
                  }
                />
              ))}
            </div>
          ) : isMealSkipped ? (
            <div className="pc-home-empty">
              <p className="pc-home-sentence pc-home-sentence--lg" role="status">
                {formatSkipBadgeText(skipEntry)}
              </p>
              {onUndoSkipMeal ? (
                <button
                  type="button"
                  className="pc-home-quiet-link"
                  onClick={() => onUndoSkipMeal(activeMealType)}
                >
                  Undo
                </button>
              ) : null}
            </div>
          ) : !hasMenu ? (
            <div className="pc-home-empty">
              <h1 className="pc-home-empty-title">Add your mess menu.</h1>
              <p className="pc-home-sentence pc-home-sentence--muted">
                One photo of the weekly chart and we will show what to take for each meal.
              </p>
              {planError ? (
                <p className="pc-home-sentence pc-home-sentence--sm pc-home-sentence--danger">
                  {planError}
                </p>
              ) : null}
              {isDailyLimitError(planError) && typeof onOpenFoodSearch === "function" ? (
                <Button variant="primary" onClick={() => onOpenFoodSearch(activeMealType)}>
                  Search food
                </Button>
              ) : null}
              {!isPastDay && !isFutureDay ? (
                <button
                  type="button"
                  className="pc-home-quiet-link"
                  aria-expanded={outsidePickerOpen}
                  onClick={() => setOutsidePickerOpen((prev) => !prev)}
                >
                  Ate outside
                </button>
              ) : null}
              {outsidePickerOpen && !isPastDay && !isFutureDay ? (
                <div className="pc-home-outside-picker" role="group" aria-label="Ate outside choices">
                  <div className="pc-home-outside-grid">
                    {outsideChoices.map((choice) => (
                      <button
                        key={`home-out-nomenu-${choice}`}
                        type="button"
                        className="pc-home-outside-btn"
                        onClick={() => handleSelectOutside(choice)}
                      >
                        {choice}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : showWorkingOutPlan ? (
            <div className="pc-home-empty">
              <p className="pc-home-sentence pc-home-sentence--lg" role="status">
                {isFutureDay ? `Working out ${futureDayPossessive} plan` : "Working out today’s plan"}
              </p>
            </div>
          ) : safePlannedItems.length === 0 ? (
            <div className="pc-home-empty">
              <p className="pc-home-sentence">
                {planError ||
                  (isPastDay
                    ? `No ${getMealLabel(activeMealType).toLowerCase()} logged on this day.`
                    : isOffline && !effectivePlan
                      ? "You’re offline. Connect to work out a plan, or tap a dish below."
                      : hasTargets
                        ? `No ${getMealLabel(activeMealType).toLowerCase()} plan yet.`
                        : "Set your daily target to get portion picks.")}
              </p>
              {isDailyLimitError(planError) && typeof onOpenFoodSearch === "function" ? (
                <Button variant="primary" onClick={() => onOpenFoodSearch(activeMealType)}>
                  Search food
                </Button>
              ) : hasMenu && !hasTargets && !isPastDay && onOpenYou ? (
                <Button variant="primary" onClick={onOpenYou}>
                  Set your daily target
                </Button>
              ) : null}
              {!isPastDay && safeMenuDishes.length > 0 ? (
                <div className="pc-home-dishes">
                  {safeMenuDishes.map((dishName) => (
                    <button
                      key={`menu-${dishName}`}
                      type="button"
                      className="pc-home-dish-row"
                      onClick={() => handleTapAlsoDish(dishName)}
                    >
                      <span className="pc-home-dish-name pc-home-dish-name--unmarked">
                        {formatDishName(dishName)}
                      </span>
                      <span className="pc-home-dish-portion pc-home-dish-portion--muted">Add</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {!isPastDay && !isFutureDay ? (
                <button
                  type="button"
                  className="pc-home-quiet-link"
                  aria-expanded={outsidePickerOpen}
                  onClick={() => setOutsidePickerOpen((prev) => !prev)}
                >
                  Ate outside
                </button>
              ) : null}
              {outsidePickerOpen && !isPastDay && !isFutureDay ? (
                <div className="pc-home-outside-picker" role="group" aria-label="Ate outside choices">
                  <div className="pc-home-outside-grid">
                    {outsideChoices.map((choice) => (
                      <button
                        key={`home-out-noplan-${choice}`}
                        type="button"
                        className="pc-home-outside-btn"
                        onClick={() => handleSelectOutside(choice)}
                      >
                        {choice}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div className="pc-home-dishes">
                {safePlannedItems.map((item, idx) => {
                  const name = getEntryName(item);
                  return (
                    <DishRow
                      key={`plan-${idx}-${name}`}
                      name={formatItemDisplayName(item)}
                      portion={formatDiffPortion(item)}
                      marked
                      onClick={
                        onOpenFixDish
                          ? () => onOpenFixDish(name, effectivePlan, idx, activeMealType)
                          : undefined
                      }
                    />
                  );
                })}

                {activeCanteenExtras.map((extra) => (
                  <div key={`extra-${extra.id}`} className="pc-home-extra-row">
                    <span className="pc-home-extra-name">
                      {formatDishName(extra.name)}
                      {typeof extra.priceRupees === "number" ? ` · ₹${extra.priceRupees}` : ""}
                    </span>
                    {!isFutureDay && !isPastDay && onAddCanteenExtra ? (
                      <button
                        type="button"
                        className="pc-home-extra-add-btn"
                        onClick={() => onAddCanteenExtra(extra, activeMealType)}
                      >
                        add
                      </button>
                    ) : null}
                  </div>
                ))}

                {alsoOnMenuDishes.length > 0 && !showOldMenu && !waterToast ? (
                  <div className="pc-home-also">
                    <span>Also on the menu:</span>
                    {alsoOnMenuDishes.map((dishName, idx) => {
                      const display = DEVANAGARI_RE.test(dishName) ? dishName : dishName.toLowerCase();
                      return (
                        <button
                          key={`also-${dishName}`}
                          type="button"
                          className="pc-home-also-btn"
                          onClick={() => handleTapAlsoDish(dishName)}
                        >
                          {display}
                          {idx < alsoOnMenuDishes.length - 1 ? "," : ""}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {hasAllergies && !isFutureDay ? (
                  <>
                    {allergyGroups.containsRows.map((row) => (
                      <div
                        key={`alg-${row.label}`}
                        className="pc-home-dish-row"
                        aria-label={row.dishesLabel ? `${row.dishesLabel}: ${row.label}` : undefined}
                      >
                        <span className="pc-home-dish-name pc-home-dish-name--muted">{row.label}</span>
                        <span className="pc-home-dish-portion pc-home-dish-portion--danger">{row.reason}</span>
                      </div>
                    ))}
                    {allergyGroups.unknownRows.map((row) => (
                      <div key={`unk-${row.label}`} className="pc-home-dish-row">
                        <span className="pc-home-dish-name pc-home-dish-name--muted">{row.label}</span>
                        <span className="pc-home-dish-portion pc-home-dish-portion--danger">{row.reason}</span>
                      </div>
                    ))}
                  </>
                ) : null}
              </div>

              {showOldMenu ? (
                <div className="pc-home-oldmenu">
                  <p className="pc-home-sentence pc-home-sentence--md">
                    This menu is from {formatMenuDate(menuUploadedAt)}. Has it changed?
                  </p>
                  <ButtonRow>
                    <Button variant="secondary" onClick={onOpenMenuUpload}>
                      Photograph new
                    </Button>
                    <Button variant="secondary" onClick={() => setOldMenuDismissed(true)}>
                      Still the same
                    </Button>
                  </ButtonRow>
                </div>
              ) : hasAllergies && !isFutureDay ? (
                <p className="pc-home-sentence pc-home-sentence--sm pc-home-sentence--muted">
                  {ALLERGY_BANNER_TEXT}
                </p>
              ) : null}

              {menuPlanNeedsRefresh && !isFutureDay && !isPastDay && typeof onGeneratePlan === "function" ? (
                <button
                  type="button"
                  className="pc-home-quiet-link"
                  onClick={onGeneratePlan}
                >
                  Plan again
                </button>
              ) : null}
            </>
          )}
        </div>

        {/* Fixed macro summary — always visible right above Water */}
        {showFixedMacroSlot ? (
          <div className="pc-home-macro-slot">
            {renderMacroSummary(showSwap || isFutureDay ? "pc-home-sentence--sm" : "")}
          </div>
        ) : null}

        {/* Fixed single-line Water tracker — long dish lists scroll above it */}
        {!isFutureDay && !isPastDay && !showAdd && !showOldMenu && !showWorkingOutPlan ? (
          <div className="pc-home-water-slot">
            <WaterLine
              ml={waterMl}
              goalMl={waterGoalMl}
              onAddGlass={onAddWaterGlass}
              onRemoveGlass={onRemoveWaterGlass}
            />
          </div>
        ) : null}

        {/* Unlogged meal draft notice — replaces "I ate this" row (item 38) */}
        {hasWaitingDraft ? (
          <div className="pc-home-draft-bar" role="status">
            <span className="pc-home-draft-text">
              {getMealLabel(mealDraft.mealType || activeMealType)} isn’t logged yet
            </span>
            <div className="pc-home-draft-actions">
              <button
                type="button"
                className="pc-home-draft-btn pc-home-draft-btn--primary"
                onClick={() => onFinishDraft?.(mealDraft)}
              >
                Finish
              </button>
              <button
                type="button"
                className="pc-home-draft-btn"
                onClick={() => onDiscardDraft?.(mealDraft)}
              >
                Discard
              </button>
            </div>
          </div>
        ) : null}

        {/* One-time post-log name correction prompt when CAREFUL finishes after Log */}
        {photoNameCorrection && photoNameCorrection.promptText && !waterToast && !mealLoggedToast ? (
          <div className="pc-home-water-banner" role="status">
            <span className="pc-home-water-text">{photoNameCorrection.promptText}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
              <button
                type="button"
                className="pc-home-water-undo"
                onClick={() => onAcceptPhotoNameCorrection?.(photoNameCorrection)}
              >
                Change it
              </button>
              {onDismissPhotoNameCorrection ? (
                <button
                  type="button"
                  className="pc-home-cmd-error-dismiss"
                  onClick={() => onDismissPhotoNameCorrection(photoNameCorrection)}
                >
                  Keep
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Inline dark meal-logged toast banner with Undo */}
        {mealLoggedToast && mealLoggedToast.text && !waterToast ? (
          <div className="pc-home-water-banner" role="status">
            <span className="pc-home-water-text">{mealLoggedToast.text}</span>
            <button
              type="button"
              className="pc-home-water-undo"
              onClick={() => {
                setTrayAnim(null);
                if (typeof onUndoMealLoggedToast === "function") onUndoMealLoggedToast(mealLoggedToast);
                if (typeof onDismissMealLoggedToast === "function") onDismissMealLoggedToast();
              }}
            >
              Undo
            </button>
          </div>
        ) : null}

        {/* Inline Water toast banner above buttons/command bar */}
        {waterToast && waterBannerText ? (
          <div className="pc-home-water-banner" role="status">
            <span className="pc-home-water-text">{waterBannerText}</span>
            <button
              type="button"
              className="pc-home-water-undo"
              onClick={() => {
                if (typeof onUndoWater === "function") onUndoWater();
                if (typeof onDismissWaterToast === "function") onDismissWaterToast();
              }}
            >
              Undo
            </button>
          </div>
        ) : null}

        {/* Command error notice */}
        {commandError ? (
          <div className="pc-home-cmd-error" role="alert">
            <span>{commandError}</span>
            {isDailyLimitError(commandError) && typeof onOpenFoodSearch === "function" ? (
              <button
                type="button"
                className="pc-home-cmd-error-dismiss"
                onClick={() => onOpenFoodSearch(activeMealType)}
              >
                Search food
              </button>
            ) : null}
            {onDismissCommandError ? (
              <button
                type="button"
                className="pc-home-cmd-error-dismiss"
                onClick={onDismissCommandError}
              >
                Dismiss
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Primary / Secondary Action Buttons */}
        {showDone ? (
          <ButtonRow className="pc-home-actions">
            <Button variant="secondary" onClick={handleSeeTomorrow}>
              See tomorrow’s breakfast
            </Button>
          </ButtonRow>
        ) : showAdd ? (
          <ButtonRow className="pc-home-actions">
            <Button variant="primary" onClick={() => onAcceptNextBite?.(activeAddBite)}>
              {getShortDishButtonLabel(activeAddBite.dish)}
            </Button>
            <Button variant="secondary" onClick={() => onDismissNextBite?.()}>
              Not today
            </Button>
          </ButtonRow>
        ) : showAdjust ? (
          <ButtonRow className="pc-home-actions">
            <Button variant="primary" onClick={handleKeepAdjust}>
              Keep it
            </Button>
            <Button variant="secondary" onClick={handleUndoAdjust}>
              Undo
            </Button>
          </ButtonRow>
        ) : showSwap ? (
          <ButtonRow className="pc-home-actions">
            <Button variant="primary" onClick={handleAteThis}>
              I ate this
            </Button>
            <Button variant="secondary" onClick={handlePutItBack}>
              Put it back
            </Button>
          </ButtonRow>
        ) : isPastDay ? (
          <ButtonRow className="pc-home-actions">
            <Button variant="secondary" onClick={handleBackToToday}>
              Back to today
            </Button>
          </ButtonRow>
        ) : isFutureDay ? (
          showWorkingOutPlan ? null : showRetryPlanButton ? (
            <ButtonRow className="pc-home-actions">
              <Button
                variant="primary"
                disabled={isGeneratingPlan}
                onClick={onChangeTomorrowPlan || onGeneratePlan}
              >
                Change plan
              </Button>
              <Button variant="secondary" onClick={handleBackToToday}>
                Back to today
              </Button>
            </ButtonRow>
          ) : (
            <ButtonRow className="pc-home-actions">
              <Button
                variant="secondary"
                disabled={isGeneratingPlan}
                onClick={onChangeTomorrowPlan || onGeneratePlan}
              >
                {isGeneratingPlan ? "Planning…" : "Change plan"}
              </Button>
              <Button variant="secondary" onClick={handleBackToToday}>
                Back to today
              </Button>
            </ButtonRow>
          )
        ) : !hasMenu ? (
          <ButtonRow className="pc-home-actions">
            <Button variant="primary" onClick={onOpenMenuUpload}>
              Add menu photo
            </Button>
          </ButtonRow>
        ) : hasWaitingDraft ? null : isMealLogged && !waterToast && !mealLoggedToast ? (
          <ButtonRow className="pc-home-actions">
            <Button
              variant="secondary"
              onClick={() => onEditLoggedMeal?.(latestActiveMeal)}
            >
              Edit
            </Button>
          </ButtonRow>
        ) : isMealSkipped ? null : !isMealLogged && safePlannedItems.length > 0 && !waterToast && !mealLoggedToast ? (
          <div className="pc-home-primary-block">
            <Button variant="primary" className="pc-home-ate-btn" onClick={handleAteThis}>
              I ate this
            </Button>
            {(sameAsLastCandidate?.meal && onRepeatLastMeal) || onSkipMeal ? (
              <div className="pc-home-secondary-links">
                {sameAsLastCandidate?.meal && onRepeatLastMeal ? (
                  <button
                    type="button"
                    className="pc-home-quiet-link pc-home-sub-link"
                    onClick={() => {
                      setTrayAnim("load");
                      onRepeatLastMeal(activeMealType, sameAsLastCandidate.meal);
                    }}
                  >
                    {sameAsLastCandidate.label || "Same as yesterday"}
                  </button>
                ) : null}
                {onSkipMeal ? (
                  <button
                    type="button"
                    className="pc-home-quiet-link pc-home-sub-link"
                    onClick={() => onSkipMeal(activeMealType)}
                  >
                    Didn’t eat
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : showRetryPlanButton && !waterToast && !mealLoggedToast ? (
          <ButtonRow className="pc-home-actions">
            <Button
              variant="primary"
              disabled={isGeneratingPlan}
              onClick={onGeneratePlan}
            >
              Plan today
            </Button>
          </ButtonRow>
        ) : null}
      </main>

      {/* Bottom Command Bar + Camera + Disclaimer */}
      <footer className="pc-home-bottom">
        <CommandBar
          mode="idle"
          placeholder={isOffline ? "Offline" : "Say or type anything"}
          busy={isCommandBusy}
          busyLabel={commandBusyLabel || "Working…"}
          onOpenAsk={onOpenAsk ? () => onOpenAsk(activeMealType) : undefined}
          onMic={onStartListening ? () => onStartListening(activeMealType) : undefined}
          onCamera={onOpenCamera ? () => onOpenCamera(activeMealType) : undefined}
        />
      </footer>
    </div>
  );
}
