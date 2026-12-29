import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { findDishSpec } from "../../../data/dishesTable.js";
import { getDishAllergenInfo } from "../lib/allergens.js";
import { formatDishName, formatItemDisplayName } from "../lib/dishFormat.js";
import { calculateMealTotals, formatPacketMissingMacroNote } from "../lib/nutrition.js";
import { isAtMaxItemGrams } from "../lib/portions.js";
import { generateUuidV4 } from "../lib/uuid.js";
import {
  BackIcon,
  Button,
  ButtonRow,
  CloseIcon,
  CommandBar,
  Disclaimer,
  FirstTapButton,
  ScreenFrame,
  Sentence,
  blurActiveKeyboard
} from "../ui/index.js";
import {
  detectBarcodeInImageFile,
  lookupBarcode,
  resolveProduct,
  searchProductsTypeahead,
  uploadPacketPhoto
} from "../lib/productsClient.js";
import {
  LOOKUP_FAILED_TEXT,
  LOOKUP_LOADING_TEXT,
  resolveActionItemViaProducts,
  resolveRenamedItem
} from "../agent/actionFoodLookup.js";
import {
  BRAND_ACTION_LABELS,
  MEAL_TYPE_OPTIONS,
  applyAmountChoiceToItem,
  applyCustomGramsToItem,
  applyOneBiscuitToItem,
  applyPackSizeToItem,
  applyProductToItem,
  buildCheckLogSummaryParts,
  buildPacketProductFromResponse,
  buildTypicalProductForFood,
  createItemFromCatalogEntry,
  createItemFromProduct,
  filterCatalogForPreferences,
  findCloseDishMatches,
  findExistingLineToReplaceForPacket,
  formatCheckLogPortion,
  formatCheckLogPortionParts,
  formatLogButtonLabel,
  formatMealHeaderLabel,
  formatRemovedNotice,
  formatSecondaryButtonLabel,
  formatTrustSourceLabel,
  getAllergenAddWarning,
  getAteOutsideChoices,
  getBrandAskKey,
  getBrandChoicesForFood,
  getItemSizePickerConfig,
  getMealMenuDishesForSlot,
  getPackSizeChoices,
  getProductAllergenInfo,
  hasUnresolvedLookupItems,
  isFavouriteDuplicate,
  renameItemToCatalogEntry,
  resolveUnknownDishAddition,
  restoreRemovedItem,
  sanitizeCheckLogItems,
  searchDishes,
  shouldAskWhichBrand,
  stepCheckLogItem,
  validateTypedGramsInput
} from "./checkLogLogic.js";
import {
  applyAutoRememberedPrepToItems,
  applyHowMadeChoice,
  applyWhichDishChoice,
  recordPhotoNameCorrection,
  recordPrepAnswer,
  selectOpenQuestionsForMeal
} from "../lib/dishFollowUp.js";
import { ItemQuestionLine } from "./ItemQuestionLine.jsx";
import {
  PHOTO_OBJECT_POSITION,
  formatMealTypeLabel,
  formatPhotoLabelText,
  layoutPhotoLabels,
  normalizePhotoItemForDisplay,
  resolvePhotoPortionType
} from "./labelBoxes.js";
import "./photo.css";

const DEFAULT_HERO_SIZE = { width: 390, height: 220 };

export function CheckLogScreen({
  mode = "draft",
  source = "photo",
  mealType = "dinner",
  targetDayKey = "",
  todayKey = "",
  photoUrl = "",
  items = [],
  checkingStatus = "",
  loggedMeal = null,
  menuDishes = [],
  currentMealMenuDishes = [],
  menuDay = null,
  allergies = [],
  dislikes = [],
  diet = "nonveg",
  favourites = [],
  isFavouriteSaved = false,
  canSaveFavourite = true,
  dayTotals = { kcal: 0, protein: 0 },
  targets = null,
  deviceId = "",
  isOffline = false,
  onChangeDraft,
  onChangeMealType,
  onSaveFavourite,
  onUndoEdit,
  onDeleteMeal,
  onRemoveLastDish,
  onSubmit,
  onSecondary,
  onBack,
  onSubmitCommand,
  isCommandBusy = false,
  commandNotice = "",
  rememberedProducts = [],
  recentOutsideFoods = [],
  productCandidatesByItem = null,
  dishMemory = null,
  onRememberProduct,
  onRecordOutsideFood,
  onRecordDishMemory,
  onResolveProduct,
  onPacketPhoto,
  initialAddOpen = false
}) {
  const headingRef = useRef(null);
  const heroRef = useRef(null);
  const imgRef = useRef(null);
  const labelRefs = useRef(new Map());
  const addAbortRef = useRef(null);
  const productSearchAbortRef = useRef(null);
  const packetFileInputRef = useRef(null);
  const packetTargetIndexRef = useRef(null);

  const [draftMealType, setDraftMealType] = useState(mealType || "dinner");
  const [draftItems, setDraftItems] = useState(() => {
    const initial = Array.isArray(items) ? items.map(normalizePhotoItemForDisplay) : [];
    if (mode === "draft") {
      return applyAutoRememberedPrepToItems(initial, dishMemory, allergies).items;
    }
    return initial;
  });
  const [mealPickerOpen, setMealPickerOpen] = useState(false);
  const [renamingIndex, setRenamingIndex] = useState(null);
  const [renameQuery, setRenameQuery] = useState("");
  const [addOpen, setAddOpen] = useState(Boolean(initialAddOpen));
  const [addQuery, setAddQuery] = useState("");
  const [isResolvingAdd, setIsResolvingAdd] = useState(false);
  const [removedUndo, setRemovedUndo] = useState(null);
  const [editHistory, setEditHistory] = useState([]);
  const [confirmDeleteMeal, setConfirmDeleteMeal] = useState(false);
  const [pendingAllergenAdd, setPendingAllergenAdd] = useState(null);
  const [pendingBrandAllergen, setPendingBrandAllergen] = useState(null);
  const [pendingPacketConfirm, setPendingPacketConfirm] = useState(null);
  const [askedBrandKeys, setAskedBrandKeys] = useState(() => new Set());
  const [typingBrandIndex, setTypingBrandIndex] = useState(null);
  const [typedBrandText, setTypedBrandText] = useState("");
  const [isResolvingBrand, setIsResolvingBrand] = useState(false);
  const [packetStatus, setPacketStatus] = useState("");
  const [brandNotice, setBrandNotice] = useState("");
  const [addRejection, setAddRejection] = useState(null);
  const [localProductResults, setLocalProductResults] = useState([]);
  const [isSearchingProducts, setIsSearchingProducts] = useState(false);
  const [justSavedFav, setJustSavedFav] = useState(false);
  const [barDraft, setBarDraft] = useState("");
  const [openSizeIndex, setOpenSizeIndex] = useState(null);
  const [dismissedAutoPackKeys, setDismissedAutoPackKeys] = useState(() => new Set());
  const [weightDraft, setWeightDraft] = useState({ rowKey: null, text: "" });
  const [gramsError, setGramsError] = useState("");
  const draftItemsRef = useRef(draftItems);
  draftItemsRef.current = draftItems;
  const weightInputRef = useRef(null);
  const weightJustFocusedRef = useRef(false);
  const baselineWeightRef = useRef(null);
  const typedGramsTextRef = useRef("");
  const activeSizeRowKeyRef = useRef(null);

  const [containerSize, setContainerSize] = useState(DEFAULT_HERO_SIZE);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [measuredSizes, setMeasuredSizes] = useState({});

  const lastEmittedItemsRef = useRef(null);
  const resetScopeKey = `${mode}:${loggedMeal?.id || ""}`;
  const prevResetScopeRef = useRef(resetScopeKey);

  useEffect(() => {
    setDraftMealType(mealType || "dinner");
  }, [mealType]);

  useEffect(() => {
    if (initialAddOpen) {
      setAddOpen(true);
    }
  }, [initialAddOpen]);

  useEffect(() => {
    const incoming = Array.isArray(items) ? items : [];
    const scopeChanged = prevResetScopeRef.current !== resetScopeKey;
    if (scopeChanged) {
      prevResetScopeRef.current = resetScopeKey;
      setEditHistory([]);
      setConfirmDeleteMeal(false);
      setPendingAllergenAdd(null);
      setJustSavedFav(false);
    }
    if (incoming !== lastEmittedItemsRef.current) {
      const normalized = incoming.map(normalizePhotoItemForDisplay);
      const nextInitial =
        mode === "draft"
          ? applyAutoRememberedPrepToItems(normalized, dishMemory, allergies).items
          : normalized;
      draftItemsRef.current = nextInitial;
      setDraftItems(nextInitial);
    }
    lastEmittedItemsRef.current = null;
  }, [items, resetScopeKey]);

  useEffect(() => {
    return () => {
      addAbortRef.current?.abort();
      productSearchAbortRef.current?.abort();
    };
  }, []);

  // Debounced LOCAL product typeahead (strictly remote=0 — NEVER remote=1 during live typing!)
  useEffect(() => {
    const q = addQuery.trim();
    if (!addOpen || q.length < 2 || isOffline) {
      productSearchAbortRef.current?.abort();
      setLocalProductResults([]);
      setIsSearchingProducts(false);
      return undefined;
    }

    const controller = new AbortController();
    productSearchAbortRef.current?.abort();
    productSearchAbortRef.current = controller;

    const timer = setTimeout(async () => {
      setIsSearchingProducts(true);
      try {
        const res = await searchProductsTypeahead({
          query: q,
          limit: 6,
          deviceId,
          signal: controller.signal
        });
        if (!controller.signal.aborted) {
          setLocalProductResults(Array.isArray(res?.items) ? res.items : []);
        }
      } catch (err) {
        if (err?.name !== "AbortError" && !controller.signal.aborted) {
          setLocalProductResults([]);
        }
      } finally {
        if (productSearchAbortRef.current === controller) {
          productSearchAbortRef.current = null;
          setIsSearchingProducts(false);
        }
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [addOpen, addQuery, isOffline, deviceId]);

  useEffect(() => {
    const el = heroRef.current;
    if (!el || !photoUrl) return undefined;
    const readSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize((prev) =>
          Math.abs(prev.width - rect.width) >= 1 || Math.abs(prev.height - rect.height) >= 1
            ? { width: rect.width, height: rect.height }
            : prev
        );
      }
    };
    readSize();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(readSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [photoUrl]);

  useEffect(() => {
    const img = imgRef.current;
    if (photoUrl && img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    } else {
      setNaturalSize({ width: 0, height: 0 });
    }
  }, [photoUrl]);

  const placedLabels = useMemo(() => {
    if (!photoUrl) return [];
    return layoutPhotoLabels(draftItems, {
      containerWidth: containerSize.width,
      containerHeight: containerSize.height,
      naturalWidth: naturalSize.width,
      naturalHeight: naturalSize.height,
      objectPosition: PHOTO_OBJECT_POSITION,
      getLabelText: (item) => {
        const isCountable = resolvePhotoPortionType(item) === "countable";
        return formatPhotoLabelText(item, { showCount: true, isCountable });
      },
      measureLabel: (item, text, idx) => {
        const baseKey = item.id || `${item.item || item.name || "dish"}-${idx}`;
        return measuredSizes[baseKey] || null;
      }
    });
  }, [photoUrl, draftItems, containerSize, naturalSize, measuredSizes]);

  useLayoutEffect(() => {
    if (placedLabels.length === 0) return;
    let changed = false;
    const next = {};
    for (let i = 0; i < placedLabels.length; i += 1) {
      const entry = placedLabels[i];
      const baseKey =
        entry.item.id || `${entry.item.item || entry.item.name || "dish"}-${entry.idx}`;
      const renderKey = `${baseKey}-${i}`;
      const el = labelRefs.current.get(renderKey);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      next[baseKey] = { width: Math.ceil(rect.width), height: Math.ceil(rect.height) };
      const prev = measuredSizes[baseKey];
      if (
        !prev ||
        Math.abs(prev.width - next[baseKey].width) >= 1 ||
        Math.abs(prev.height - next[baseKey].height) >= 1
      ) {
        changed = true;
      }
    }
    if (changed) {
      setMeasuredSizes(next);
    }
  }, [placedLabels, measuredSizes]);

  const emitDraftChange = (nextMealType, nextItems, edit = null) => {
    lastEmittedItemsRef.current = nextItems;
    onChangeDraft?.({
      mealType: nextMealType,
      items: nextItems,
      ...(edit ? { edit } : {})
    });
  };

  const pushEditHistory = () => {
    setEditHistory((prev) => [...prev.slice(-19), draftItems.map((it) => ({ ...it }))]);
  };

  const handleSelectMealType = (nextType) => {
    closeSizeRow();
    setDraftMealType(nextType);
    setMealPickerOpen(false);
    onChangeMealType?.(nextType);
    emitDraftChange(nextType, draftItems);
  };

  const getRowKey = (item, idx) => item?.id || `${formatItemDisplayName(item) || "Item"}-${idx}`;

  const activeSizeInfo = useMemo(() => {
    if (renamingIndex !== null || addOpen || mealPickerOpen) {
      return { index: null, isAutoPackOpen: false, rowKey: null, config: null };
    }
    if (openSizeIndex !== null && draftItems[openSizeIndex]) {
      const it = draftItems[openSizeIndex];
      const config = getItemSizePickerConfig(it);
      return {
        index: openSizeIndex,
        isAutoPackOpen: false,
        rowKey: getRowKey(it, openSizeIndex),
        config
      };
    }
    for (let i = 0; i < draftItems.length; i += 1) {
      const it = draftItems[i];
      const rk = getRowKey(it, i);
      if (dismissedAutoPackKeys.has(rk)) continue;
      const cfg = getItemSizePickerConfig(it);
      if (cfg.autoOpen && cfg.options.length > 1) {
        return {
          index: i,
          isAutoPackOpen: true,
          rowKey: rk,
          config: cfg
        };
      }
    }
    return { index: null, isAutoPackOpen: false, rowKey: null, config: null };
  }, [draftItems, openSizeIndex, dismissedAutoPackKeys, renamingIndex, addOpen, mealPickerOpen]);

  const activeInitialWeight = activeSizeInfo.config?.currentWeight ?? null;
  const activeInitialWeightText =
    typeof activeInitialWeight === "number" && Number.isFinite(activeInitialWeight)
      ? String(activeInitialWeight)
      : "";
  const displayedGramsText =
    activeSizeInfo.rowKey && weightDraft.rowKey === activeSizeInfo.rowKey
      ? weightDraft.text
      : activeInitialWeightText;

  if (activeSizeRowKeyRef.current !== activeSizeInfo.rowKey) {
    activeSizeRowKeyRef.current = activeSizeInfo.rowKey;
    baselineWeightRef.current = activeInitialWeight;
    typedGramsTextRef.current = activeInitialWeightText;
  }

  const closeSizeRow = () => {
    if (activeSizeInfo.isAutoPackOpen && activeSizeInfo.rowKey) {
      const rk = activeSizeInfo.rowKey;
      setDismissedAutoPackKeys((prev) => {
        if (prev.has(rk)) return prev;
        const next = new Set(prev);
        next.add(rk);
        return next;
      });
    }
    setOpenSizeIndex(null);
    setWeightDraft({ rowKey: null, text: "" });
    setGramsError("");
    activeSizeRowKeyRef.current = null;
    baselineWeightRef.current = null;
    typedGramsTextRef.current = "";
  };

  const handleToggleSizeRow = (idx, rowKey, isCurrentlyOpen) => {
    setRenamingIndex(null);
    setRenameQuery("");
    setAddOpen(false);
    setAddQuery("");
    setMealPickerOpen(false);
    setWeightDraft({ rowKey: null, text: "" });
    setGramsError("");
    if (isCurrentlyOpen) {
      if (activeSizeInfo.isAutoPackOpen && activeSizeInfo.rowKey === rowKey) {
        setDismissedAutoPackKeys((prev) => {
          const next = new Set(prev);
          next.add(rowKey);
          return next;
        });
      }
      setOpenSizeIndex(null);
      activeSizeRowKeyRef.current = null;
      baselineWeightRef.current = null;
      typedGramsTextRef.current = "";
      return;
    }
    const targetItem = draftItemsRef.current[idx];
    const targetCfg = targetItem ? getItemSizePickerConfig(targetItem) : null;
    const initWeight = targetCfg?.currentWeight ?? null;
    const initText =
      typeof initWeight === "number" && Number.isFinite(initWeight) ? String(initWeight) : "";
    activeSizeRowKeyRef.current = rowKey;
    baselineWeightRef.current = initWeight;
    typedGramsTextRef.current = initText;
    setWeightDraft({ rowKey, text: initText });
    setOpenSizeIndex(idx);
  };

  // Close the open size/amount row when tapping anywhere else on the screen
  useEffect(() => {
    if (activeSizeInfo.index === null) return undefined;
    const handleOutsideClick = (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== "function") return;
      if (target.closest(".pc-check-pack-row, .pc-check-step-amount-btn, .pc-footer")) return;
      if (weightInputRef.current && document.activeElement === weightInputRef.current) return;
      if (gramsError) return;
      closeSizeRow();
    };
    document.addEventListener("pointerdown", handleOutsideClick);
    return () => document.removeEventListener("pointerdown", handleOutsideClick);
  }, [activeSizeInfo.index, activeSizeInfo.isAutoPackOpen, activeSizeInfo.rowKey, gramsError]);

  const handleStep = (index, direction) => {
    closeSizeRow();
    const currentItems = draftItemsRef.current;
    const targetItem = currentItems[index];
    pushEditHistory();
    const result = stepCheckLogItem(currentItems, index, direction);
    draftItemsRef.current = result.items;
    setDraftItems(result.items);
    if (result.removed) {
      setRemovedUndo(result.removed);
      if (renamingIndex === index) {
        setRenamingIndex(null);
        setRenameQuery("");
      } else if (renamingIndex !== null && renamingIndex > index) {
        setRenamingIndex(renamingIndex - 1);
      }
      emitDraftChange(draftMealType, result.items, {
        type: "remove",
        itemId: result.removed.item?.id || targetItem?.id || null,
        item: result.removed.item || targetItem || null
      });
      return;
    }
    emitDraftChange(draftMealType, result.items, {
      type: "change",
      itemId: targetItem?.id || null
    });
  };

  const handleUndoRemove = () => {
    if (!removedUndo) return;
    const restoredItemId = removedUndo.item?.id || null;
    const restored = restoreRemovedItem(draftItems, removedUndo);
    setDraftItems(restored);
    setRemovedUndo(null);
    emitDraftChange(draftMealType, restored, {
      type: "undo_remove",
      itemId: restoredItemId
    });
  };

  const handleUndoEdit = () => {
    if (removedUndo) {
      handleUndoRemove();
      return;
    }
    if (editHistory.length > 0) {
      const previous = editHistory[editHistory.length - 1];
      setEditHistory((prev) => prev.slice(0, -1));
      draftItemsRef.current = previous;
      setDraftItems(previous);
      setGramsError("");
      setWeightDraft({ rowKey: null, text: "" });
      activeSizeRowKeyRef.current = null;
      emitDraftChange(draftMealType, previous);
      return;
    }
    onUndoEdit?.();
  };

  const handleToggleRename = (index) => {
    closeSizeRow();
    setAddOpen(false);
    setAddQuery("");
    setPendingAllergenAdd(null);
    if (renamingIndex === index) {
      setRenamingIndex(null);
      setRenameQuery("");
      return;
    }
    setRenamingIndex(index);
    setRenameQuery("");
  };

  const handlePickRenameMatch = (index, catalogEntry) => {
    const current = draftItems[index];
    if (!current) return;
    pushEditHistory();
    const updatedBase = renameItemToCatalogEntry(current, catalogEntry);
    const updated = {
      ...updatedBase,
      notSure: false,
      dishQuestionResolved: true,
      twoCallsDisagree: false,
      menuDisagrees: false,
      alternatives: []
    };
    const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
    setDraftItems(nextItems);
    setRenamingIndex(null);
    setRenameQuery("");
    if (source === "photo" || current.fromPhoto) {
      onRecordDishMemory?.(
        recordPhotoNameCorrection(dishMemory, current.item || current.dish || "", updated.item)
      );
    }
    emitDraftChange(draftMealType, nextItems, {
      type: "change",
      itemId: current.id || null,
      renamed: true
    });
  };

  const handlePickCustomRename = async (index, customText) => {
    const trimmed = String(customText || "").trim();
    const current = draftItems[index];
    if (!current || !trimmed) return;
    pushEditHistory();
    setRenamingIndex(null);
    setRenameQuery("");
    const spec = findDishSpec(trimmed);
    let updated;
    if (spec) {
      const updatedBase = renameItemToCatalogEntry(current, { dish: trimmed, spec });
      updated = {
        ...updatedBase,
        notSure: false,
        dishQuestionResolved: true,
        twoCallsDisagree: false,
        menuDisagrees: false,
        brandResolved: true,
        needsBrandChoice: false,
        brandMismatch: false,
        brandCandidates: [],
        alternatives: []
      };
    } else {
      updated = normalizePhotoItemForDisplay(
        await resolveRenamedItem(current, trimmed, {
          resolveProductFn: onResolveProduct,
          deviceId,
          isOffline
        })
      );
    }
    const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
    setDraftItems(nextItems);
    if (source === "photo" || current.fromPhoto) {
      onRecordDishMemory?.(
        recordPhotoNameCorrection(dishMemory, current.item || current.dish || "", updated.item)
      );
    }
    emitDraftChange(draftMealType, nextItems, {
      type: "change",
      itemId: current.id || null,
      renamed: true
    });
  };

  const handleChooseDishChoice = (index, choice) => {
    const current = draftItems[index];
    if (!current || !choice) return;
    pushEditHistory();
    const updated = normalizePhotoItemForDisplay(applyWhichDishChoice(current, choice));
    const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
    setDraftItems(nextItems);
    setRenamingIndex(null);
    setRenameQuery("");
    onRecordDishMemory?.(
      recordPhotoNameCorrection(dishMemory, current.item || current.dish || "", updated.item)
    );
    emitDraftChange(draftMealType, nextItems, {
      type: "change",
      itemId: current.id || null,
      renamed: true
    });
  };

  const handleChoosePrepChoice = (index, choice, groupId) => {
    const current = draftItems[index];
    if (!current || !choice) return;
    pushEditHistory();
    const updated = normalizePhotoItemForDisplay(applyHowMadeChoice(current, choice, groupId));
    const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
    setDraftItems(nextItems);
    onRecordDishMemory?.(recordPrepAnswer(dishMemory, groupId, choice.id, choice.label));
    emitDraftChange(draftMealType, nextItems, {
      type: "change",
      itemId: current.id || null
    });
  };

  const handleOpenAdd = () => {
    closeSizeRow();
    setRenamingIndex(null);
    setRenameQuery("");
    setMealPickerOpen(false);
    setPendingAllergenAdd(null);
    setAddOpen((prev) => !prev);
    setAddQuery("");
  };

  const markFoodAsked = (item) => {
    const key = getBrandAskKey(item);
    if (!key) return;
    setAskedBrandKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const applyBrandProductToIndex = (index, product, opts = {}) => {
    const current = draftItems[index];
    if (!current || !product) return;
    pushEditHistory();
    const updated = normalizePhotoItemForDisplay(applyProductToItem(current, product, opts));
    const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
    setDraftItems(nextItems);
    markFoodAsked(current);
    setTypingBrandIndex(null);
    setTypedBrandText("");
    setPendingBrandAllergen(null);
    setPendingPacketConfirm(null);
    setBrandNotice("");
    if (product.nutritionSource !== "typical-value") {
      onRememberProduct?.(product);
    }
    emitDraftChange(draftMealType, nextItems, {
      type: "change",
      itemId: current.id || null
    });
  };

  const handleChooseBrand = (index, product) => {
    if (!product) return;
    const warnInfo = getProductAllergenInfo(product, allergies);
    if (warnInfo.warn) {
      setPendingBrandAllergen({
        index,
        product,
        message: warnInfo.message
      });
      return;
    }
    applyBrandProductToIndex(index, product);
  };

  const handleDismissBrandQuestion = (index) => {
    const current = draftItems[index];
    if (!current) return;
    markFoodAsked(current);
    setTypingBrandIndex(null);
    setTypedBrandText("");
    setPendingBrandAllergen(null);
    if (current.brandMismatch) {
      const typical = buildTypicalProductForFood(current);
      pushEditHistory();
      const updated = normalizePhotoItemForDisplay({
        ...current,
        item: current.item || typical?.displayName || "Food item",
        per100g: current.per100g || typical?.per100g || null,
        nutritionSource: "typical-value",
        brandMismatch: false,
        needsBrandChoice: false,
        brandDismissed: true,
        brandResolved: false,
      });
      const nextItems = draftItems.map((it, i) => (i === index ? updated : it));
      setDraftItems(nextItems);
      emitDraftChange(draftMealType, nextItems, {
        type: "change",
        itemId: current.id || null,
      });
      return;
    }
    const typical = buildTypicalProductForFood(current.item || current.dish || current.name || "");
    if (typical && (current.kcal === null || current.kcal === undefined)) {
      applyBrandProductToIndex(index, typical);
    }
  };

  const handleSelectSizeOption = (index, opt) => {
    const currentItems = draftItemsRef.current;
    const current = currentItems[index];
    if (!current || !opt) return;
    pushEditHistory();
    let updated = current;
    if (opt.kind === "one_biscuit") {
      updated = applyOneBiscuitToItem(current, opt.grams);
    } else if (opt.kind === "pack_size") {
      updated = applyPackSizeToItem(current, opt.grams);
    } else if (opt.kind === "amount") {
      updated = applyAmountChoiceToItem(current, opt.qty, opt.unit);
    } else if (opt.kind === "custom_grams") {
      updated = applyCustomGramsToItem(current, opt.grams);
    }
    const nextItems = currentItems.map((it, i) => (i === index ? updated : it));
    const nextCfg = getItemSizePickerConfig(updated);
    const nextWeight = nextCfg.currentWeight ?? null;
    const nextWeightText =
      typeof nextWeight === "number" && Number.isFinite(nextWeight) ? String(nextWeight) : "";
    const rk = getRowKey(updated, index);
    draftItemsRef.current = nextItems;
    activeSizeRowKeyRef.current = rk;
    baselineWeightRef.current = nextWeight;
    typedGramsTextRef.current = nextWeightText;
    setDraftItems(nextItems);
    setWeightDraft({ rowKey: rk, text: nextWeightText });
    setGramsError("");
    emitDraftChange(draftMealType, nextItems, {
      type: "change",
      itemId: current.id || null
    });
  };

  const commitTypedGrams = (index, sizeConfig, { allowEmptyIfNoBaseline = false, blurInput = false } = {}) => {
    const rawText = typedGramsTextRef.current;
    const trimmed = String(rawText ?? "").trim();
    const baseline = baselineWeightRef.current;
    const unitSuffix = sizeConfig?.unitSuffix || "g";
    const rk = activeSizeInfo.rowKey || activeSizeRowKeyRef.current;

    if (!trimmed && baseline === null && allowEmptyIfNoBaseline) {
      setGramsError("");
      return { ok: true, changed: false, items: draftItemsRef.current };
    }

    const check = validateTypedGramsInput(trimmed, unitSuffix);
    if (!check.ok) {
      setGramsError(check.error);
      return { ok: false, changed: false, items: draftItemsRef.current };
    }

    if (baseline !== null && Math.abs(check.value - baseline) < 1e-6) {
      setGramsError("");
      const canonicalText = String(baseline);
      if (typedGramsTextRef.current !== canonicalText) {
        typedGramsTextRef.current = canonicalText;
        setWeightDraft({ rowKey: rk, text: canonicalText });
      }
      if (blurInput) {
        weightInputRef.current?.blur?.();
      }
      return { ok: true, changed: false, items: draftItemsRef.current };
    }

    const currentItems = draftItemsRef.current;
    const current = currentItems[index];
    if (!current) {
      return { ok: false, changed: false, items: currentItems };
    }

    pushEditHistory();
    const updated = normalizePhotoItemForDisplay(applyCustomGramsToItem(current, check.value));
    const nextItems = currentItems.map((it, i) => (i === index ? updated : it));
    const nextText = String(check.value);
    const nextRk = getRowKey(updated, index);

    draftItemsRef.current = nextItems;
    activeSizeRowKeyRef.current = nextRk;
    baselineWeightRef.current = check.value;
    typedGramsTextRef.current = nextText;

    setDraftItems(nextItems);
    setWeightDraft({ rowKey: nextRk, text: nextText });
    setGramsError("");
    if (blurInput) {
      weightInputRef.current?.blur?.();
    }
    emitDraftChange(draftMealType, nextItems, {
      type: "change",
      itemId: current.id || null
    });
    return { ok: true, changed: true, items: nextItems };
  };

  const resolveProductViaHandlerOrClient = async (query, itemContext = null) => {
    const trimmed = String(query || "").trim();
    if (!trimmed) return null;
    const qty = Number(itemContext?.quantity ?? itemContext?.count);
    const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
    const transcript = typeof itemContext?.sourceTranscript === "string" ? itemContext.sourceTranscript : "";
    if (typeof onResolveProduct === "function") {
      return onResolveProduct({
        query: trimmed,
        quantity: safeQty,
        unit: itemContext?.unit || undefined,
        ...(transcript ? { transcript } : {}),
        includeShape: true,
        allowGemini: !isOffline
      });
    }
    if (isOffline) return null;
    return resolveProduct({
      query: trimmed,
      quantity: safeQty,
      unit: itemContext?.unit || undefined,
      ...(transcript ? { transcript } : {}),
      includeShape: true,
      allowGemini: true,
      deviceId
    });
  };

  const handleSubmitTypedBrand = async (index) => {
    const trimmed = typedBrandText.trim();
    const current = draftItems[index];
    if (!trimmed || !current || isResolvingBrand) return;
    setIsResolvingBrand(true);
    setBrandNotice("");
    try {
      const res = await resolveProductViaHandlerOrClient(trimmed, current);
      const product = res?.product || null;
      if (product) {
        const enriched = res?.shapeRecipe && !product.shapeRecipe
          ? { ...product, shapeRecipe: res.shapeRecipe }
          : product;
        handleChooseBrand(index, enriched);
      } else {
        setBrandNotice("Couldn’t find that brand. You can still log as is.");
      }
    } catch {
      setBrandNotice("Couldn’t look up that brand right now. You can still log as is.");
    } finally {
      setIsResolvingBrand(false);
    }
  };

  const triggerPacketPhotoPicker = (itemIndex = null) => {
    packetTargetIndexRef.current = itemIndex;
    setPacketStatus("");
    const input = packetFileInputRef.current;
    if (input) {
      input.value = "";
      input.click();
    }
  };

  const handlePacketFileChange = async (e) => {
    const file = e.target?.files?.[0];
    if (e.target) e.target.value = "";
    if (!file) return;

    const targetIndex = packetTargetIndexRef.current;
    packetTargetIndexRef.current = null;
    const existingItem = typeof targetIndex === "number" ? draftItems[targetIndex] : null;

    setPacketStatus("Reading packet…");
    setBrandNotice("");
    try {
      const detectedBarcode = await detectBarcodeInImageFile(file);
      let packetRes = null;

      if (detectedBarcode && typeof onPacketPhoto !== "function" && !isOffline) {
        try {
          const bcRes = await lookupBarcode({ code: detectedBarcode, deviceId });
          if (bcRes?.found && bcRes?.product) {
            packetRes = {
              product: { ...bcRes.product, nutritionSource: "from-packet" },
              barcode: detectedBarcode,
              needsConfirm: false,
              plausibilityWarning: "",
              nutritionSource: "from-packet"
            };
          }
        } catch {
          // fall through to packet photo endpoint
        }
      }

      if (!packetRes) {
        if (typeof onPacketPhoto === "function") {
          packetRes = await onPacketPhoto({ file, barcode: detectedBarcode });
        } else if (!isOffline) {
          packetRes = await uploadPacketPhoto({
            file,
            barcode: detectedBarcode,
            deviceId
          });
        } else {
          setPacketStatus("Reading a packet needs internet.");
          return;
        }
      }

      const product = buildPacketProductFromResponse(packetRes, existingItem);
      if (!product) {
        setPacketStatus("Could not read values from that packet photo.");
        return;
      }

      // Brief Point 5: photographing a packet for a line that is already there
      // replaces that line and keeps its amount (never adds a second duplicate line).
      const resolvedTargetIndex = findExistingLineToReplaceForPacket(
        draftItems,
        product,
        targetIndex
      );

      if (packetRes?.needsConfirm) {
        setPacketStatus("");
        setPendingPacketConfirm({
          targetIndex: resolvedTargetIndex >= 0 ? resolvedTargetIndex : null,
          product,
          warning:
            packetRes.plausibilityWarning ||
            "These packet numbers look unusual. Use them anyway?"
        });
        return;
      }

      setPacketStatus("");
      setAddOpen(false);
      setAddQuery("");
      setLocalProductResults([]);
      if (resolvedTargetIndex >= 0 && draftItems[resolvedTargetIndex]) {
        handleChooseBrand(resolvedTargetIndex, product);
      } else {
        commitProductAdd(product);
      }
    } catch {
      setPacketStatus("Could not read that packet photo. You can still log as is.");
    }
  };

  const handleConfirmPacketValues = () => {
    if (!pendingPacketConfirm) return;
    const { targetIndex, product } = pendingPacketConfirm;
    setPendingPacketConfirm(null);
    if (typeof targetIndex === "number" && draftItems[targetIndex]) {
      applyBrandProductToIndex(targetIndex, product);
    } else {
      commitProductAddDirect(product);
    }
  };

  const commitProductAddDirect = (product) => {
    if (!product) return;
    pushEditHistory();
    const newItem = createItemFromProduct(product, generateUuidV4());
    const nextItems = [...draftItems, newItem];
    setDraftItems(nextItems);
    setAddOpen(false);
    setAddQuery("");
    setLocalProductResults([]);
    setPendingAllergenAdd(null);
    setRemovedUndo(null);
    if (product.nutritionSource !== "typical-value") {
      onRememberProduct?.(product);
    }
    emitDraftChange(draftMealType, nextItems, {
      type: "add",
      itemIds: newItem.id ? [newItem.id] : []
    });
  };

  const commitProductAdd = (product) => {
    if (!product) return;
    const warning = getAllergenAddWarning(product, allergies);
    if (warning.warn) {
      setPendingAllergenAdd({
        kind: "product",
        product,
        message: warning.message
      });
      return;
    }
    commitProductAddDirect(product);
  };

  const handlePickOutsideChoice = async (choiceName) => {
    const label = String(choiceName || "").trim();
    if (!label || isResolvingAdd) return;
    onRecordOutsideFood?.(label);
    const spec = findDishSpec(label);
    if (spec) {
      const entryDish = spec.allergensKnown === false ? label : spec.dish;
      handlePickKnownAdd({ dish: entryDish, displayName: label, spec });
      return;
    }
    const warning = getAllergenAddWarning(label, allergies);
    if (warning.warn) {
      setPendingAllergenAdd({
        kind: "unknown",
        text: label,
        message: warning.message
      });
      return;
    }
    await commitUnknownAdd(label);
  };

  const commitKnownAdd = (catalogEntry) => {
    pushEditHistory();
    const newItem = createItemFromCatalogEntry(catalogEntry, generateUuidV4());
    const nextItems = [...draftItems, newItem];
    setDraftItems(nextItems);
    setAddOpen(false);
    setAddQuery("");
    setPendingAllergenAdd(null);
    setRemovedUndo(null);
    emitDraftChange(draftMealType, nextItems, {
      type: "add",
      itemIds: newItem.id ? [newItem.id] : []
    });
  };

  const handlePickKnownAdd = (catalogEntry) => {
    const warning = getAllergenAddWarning(catalogEntry?.dish || catalogEntry?.displayName || "", allergies);
    if (warning.warn) {
      setPendingAllergenAdd({
        kind: "catalog",
        entry: catalogEntry,
        message: warning.message
      });
      return;
    }
    commitKnownAdd(catalogEntry);
  };

  const commitUnknownAdd = async (rawText) => {
    const trimmed = String(rawText || "").trim();
    if (!trimmed || isResolvingAdd) return;
    addAbortRef.current?.abort();
    const controller = new AbortController();
    addAbortRef.current = controller;
    setIsResolvingAdd(true);
    try {
      const result = await resolveUnknownDishAddition({
        text: trimmed,
        mealType: draftMealType,
        deviceId,
        isOffline,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      if (result.rejected) {
        setAddRejection(result.rejected);
        if (result.rejected.edible === "cant_tell") {
          setAddOpen(true);
          setAddQuery("");
        } else {
          setAddQuery("");
        }
        return;
      }
      setAddRejection(null);
      if (result.items.length > 0) {
        pushEditHistory();
        const nextItems = [...draftItems, ...result.items];
        setDraftItems(nextItems);
        setAddOpen(false);
        setAddQuery("");
        setPendingAllergenAdd(null);
        setRemovedUndo(null);
        emitDraftChange(draftMealType, nextItems, {
          type: "add",
          itemIds: result.items.map((it) => it?.id).filter(Boolean)
        });
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        // Fallback already handled inside resolveUnknownDishAddition
      }
    } finally {
      if (addAbortRef.current === controller) {
        addAbortRef.current = null;
        setIsResolvingAdd(false);
      }
    }
  };

  const handleAddUnknown = async (rawText) => {
    const trimmed = String(rawText || "").trim();
    if (!trimmed || isResolvingAdd) return;
    const warning = getAllergenAddWarning(trimmed, allergies);
    if (warning.warn) {
      setPendingAllergenAdd({
        kind: "unknown",
        text: trimmed,
        message: warning.message
      });
      return;
    }
    await commitUnknownAdd(trimmed);
  };

  const handleConfirmAllergenAdd = async () => {
    if (!pendingAllergenAdd) return;
    const pending = pendingAllergenAdd;
    setPendingAllergenAdd(null);
    if (pending.kind === "catalog") {
      commitKnownAdd(pending.entry);
    } else if (pending.kind === "product") {
      commitProductAddDirect(pending.product);
    } else {
      await commitUnknownAdd(pending.text);
    }
  };

  // Item 36: "+ Add an item" lists THIS meal's dishes first, never breakfast's for lunch/dinner
  const activeMealDishes = useMemo(() => {
    const fromMenuDay = getMealMenuDishesForSlot(menuDay, draftMealType, []);
    if (fromMenuDay.length > 0) return fromMenuDay;
    if (draftMealType === mealType && Array.isArray(currentMealMenuDishes) && currentMealMenuDishes.length > 0) {
      return currentMealMenuDishes;
    }
    return menuDishes;
  }, [menuDay, draftMealType, mealType, currentMealMenuDishes, menuDishes]);

  // Calm follow-up selector: max 1 question per line, max 2 open questions per meal (largest kcal impact first)
  const openQuestions = useMemo(
    () =>
      selectOpenQuestionsForMeal(draftItems, {
        source,
        menuDishes: activeMealDishes,
        dishMemory,
        allergies,
        rememberedProducts,
        productCandidatesByItem,
        askedBrandKeys: askedBrandKeys
      }),
    [draftItems, source, activeMealDishes, dishMemory, allergies, rememberedProducts, productCandidatesByItem, askedBrandKeys]
  );

  const handleRetryItemLookup = async (index) => {
    const current = draftItems[index];
    if (!current || current.lookupStatus === "loading") return;
    const itemId = current.id;
    const loadingItem = { ...current, lookupStatus: "loading", lookupError: undefined };
    const loadingItems = draftItems.map((it, i) => (i === index ? loadingItem : it));
    setDraftItems(loadingItems);
    emitDraftChange(draftMealType, loadingItems, { type: "change", itemId: itemId || null });

    const resolved = await resolveActionItemViaProducts(loadingItem, {
      resolveProductFn: onResolveProduct,
      deviceId,
      isOffline
    });
    const normalized = normalizePhotoItemForDisplay(resolved);
    setDraftItems((prev) => {
      const next = prev.map((it) => (it?.id === itemId ? normalized : it));
      emitDraftChange(draftMealType, next, { type: "change", itemId: itemId || null });
      return next;
    });
  };

  const handleSubmit = () => {
    let workingItems = draftItemsRef.current;
    if (activeSizeInfo.index !== null && activeSizeInfo.config) {
      const commitResult = commitTypedGrams(activeSizeInfo.index, activeSizeInfo.config, {
        allowEmptyIfNoBaseline: true
      });
      if (!commitResult.ok) return;
      workingItems = commitResult.items;
    }
    if (hasUnresolvedLookupItems(workingItems)) return;
    const rawClean = sanitizeCheckLogItems(workingItems);
    const cleanItems = rawClean.map((it, i) => {
      const q = openQuestions.get(i);
      if (!q) return it;
      return {
        ...it,
        notSure: true,
        ...(q.kind === "how_made" ? { prepUnresolved: true, prepGroup: q.groupId } : {})
      };
    });
    if (mode === "draft" && cleanItems.length === 0) return;
    // Item 17: removing the last dish in edit mode cleanly deletes the meal with Undo
    if (mode === "edit" && cleanItems.length === 0) {
      if (typeof onRemoveLastDish === "function") {
        onRemoveLastDish(loggedMeal?.id);
        return;
      }
      if (typeof onSubmit === "function") {
        onSubmit({ mealType: draftMealType, items: [] });
        return;
      }
    }
    onSubmit?.({
      mealType: draftMealType,
      items: cleanItems
    });
  };

  const mealTotals = useMemo(() => calculateMealTotals(draftItems), [draftItems]);
  const summaryParts = useMemo(
    () =>
      buildCheckLogSummaryParts({
        items: draftItems,
        mealTotals
      }),
    [draftItems, mealTotals]
  );

  const hasPendingLookup = hasUnresolvedLookupItems(draftItems);
  const mealLabel = formatMealHeaderLabel(draftMealType, targetDayKey, todayKey);
  const primaryLabel = formatLogButtonLabel(draftMealType, mode);
  const secondaryLabel = formatSecondaryButtonLabel(source, mode);
  const primaryDisabled = mode === "draft" && sanitizeCheckLogItems(draftItems).length === 0;
  const canUndoEdit = Boolean(removedUndo) || editHistory.length > 0 || Boolean(onUndoEdit);
  const alreadySavedFav =
    Boolean(isFavouriteSaved) ||
    justSavedFav ||
    isFavouriteDuplicate(favourites, { mealType: draftMealType, items: draftItems });

  const filterPrefs = useMemo(
    () => ({ allergies, dislikes, diet, menuDay }),
    [allergies, dislikes, diet, menuDay]
  );

  const renameMatches = useMemo(() => {
    if (renamingIndex === null || !draftItems[renamingIndex]) return [];
    const targetName =
      draftItems[renamingIndex].item ||
      draftItems[renamingIndex].dish ||
      draftItems[renamingIndex].name ||
      "";
    const matches = findCloseDishMatches(targetName, activeMealDishes, {
      query: renameQuery,
      limit: 6
    });
    return filterCatalogForPreferences(matches, {
      ...filterPrefs,
      includeAllergens: Boolean(renameQuery.trim())
    });
  }, [renamingIndex, draftItems, activeMealDishes, renameQuery, filterPrefs]);

  const addMatches = useMemo(() => {
    if (!addOpen) return [];
    return searchDishes(addQuery, menuDishes, {
      currentMealDishes: activeMealDishes,
      limit: 8,
      preferences: filterPrefs
    });
  }, [addOpen, addQuery, menuDishes, activeMealDishes, filterPrefs]);

  const outsideChoices = useMemo(() => {
    const all = getAteOutsideChoices(recentOutsideFoods);
    const q = addQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter((label) => label.toLowerCase().includes(q));
  }, [recentOutsideFoods, addQuery]);

  const trimmedAddQuery = addQuery.trim();
  const showAddUnknownOption = Boolean(trimmedAddQuery) && !findDishSpec(trimmedAddQuery);
  const trimmedRenameQuery = renameQuery.trim();
  const showCustomRenameOption =
    Boolean(trimmedRenameQuery) &&
    !renameMatches.some(
      (m) => m.dish.toLowerCase() === trimmedRenameQuery.toLowerCase()
    );

  return (
    <ScreenFrame className="pc-check-screen" screenKey={`${mode}-${source}`}>
      <input
        ref={packetFileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="pc-hidden-file-input"
        aria-label="Photograph the packet"
        onChange={handlePacketFileChange}
      />
      {photoUrl ? (
        <div
          ref={heroRef}
          className="pc-photo-hero pc-photo-hero--result pc-check-hero"
        >
          <img
            ref={imgRef}
            src={photoUrl}
            alt="Your meal tray"
            className="pc-photo-hero-img"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
          />
          {placedLabels.map((entry, placedIdx) => {
            const item = entry.item;
            const baseKey =
              item.id || `${item.item || item.name || "dish"}-${entry.idx}`;
            const renderKey = `${baseKey}-${placedIdx}`;
            const isUncertain = item.confidence === "low";
            const labelText = entry.labelText;

            return (
              <button
                key={renderKey}
                ref={(node) => {
                  if (node) labelRefs.current.set(renderKey, node);
                  else labelRefs.current.delete(renderKey);
                }}
                type="button"
                className={`pc-photo-label${isUncertain ? " pc-photo-label--low" : ""}`}
                style={{
                  left: `${entry.leftPx}px`,
                  top: `${entry.topPx}px`
                }}
                onClick={() => handleToggleRename(entry.idx)}
                aria-label={isUncertain ? `Check ${labelText}` : `Rename ${labelText}`}
              >
                <span className="pc-photo-label-text">{labelText}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="pc-check-header">
        {onBack ? (
          <button
            type="button"
            className="pc-topbar-back"
            aria-label="Back"
            onClick={onBack}
          >
            <BackIcon />
          </button>
        ) : null}
        <button
          type="button"
          className="pc-check-meal-trigger"
          aria-expanded={mealPickerOpen}
          aria-label={`Meal: ${mealLabel}. Tap to change meal`}
          onClick={() => setMealPickerOpen((prev) => !prev)}
        >
          <h1 ref={headingRef} tabIndex={-1} className="pc-check-heading">
            {mealLabel}
          </h1>
          <span className="pc-check-meal-caret" aria-hidden="true">
            {mealPickerOpen ? "▴" : "▾"}
          </span>
        </button>
        {canUndoEdit ? (
          <Button variant="text" className="pc-check-header-undo" onClick={handleUndoEdit}>
            Undo
          </Button>
        ) : null}
      </div>

      {mealPickerOpen ? (
        <div className="pc-check-meal-picker" role="group" aria-label="Choose meal">
          {MEAL_TYPE_OPTIONS.map((slot) => {
            const active = slot === draftMealType;
            return (
              <button
                key={slot}
                type="button"
                aria-pressed={active}
                className={`pc-check-meal-option${active ? " pc-check-meal-option--active" : ""}`}
                onClick={() => handleSelectMealType(slot)}
              >
                {formatMealTypeLabel(slot)}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="pc-check-summary-group">
        <Sentence size="lg" className="pc-check-summary">
          {summaryParts.kcalLine}
        </Sentence>
        <p className="pc-check-summary-macros">
          {summaryParts.macroLine}
        </p>
        {summaryParts.missingMacrosNotice ? (
          <p className="pc-check-status-note">
            {summaryParts.missingMacrosNotice}
          </p>
        ) : null}
        {summaryParts.uncountedNotice ? (
          <p className="pc-check-status-note">
            {summaryParts.uncountedNotice}
          </p>
        ) : null}
      </div>

      {checkingStatus === "checking" || checkingStatus === "checked" ? (
        <p className="pc-check-status-note" role="status" aria-live="polite">
          {checkingStatus === "checking" ? "Checking the names…" : "Checked."}
        </p>
      ) : null}

      {removedUndo ? (
        <div className="pc-check-undo-bar" role="status" aria-live="polite">
          <span className="pc-check-undo-text">{formatRemovedNotice(removedUndo)}</span>
          <button
            type="button"
            className="pc-check-undo-btn"
            onClick={handleUndoRemove}
          >
            Undo
          </button>
        </div>
      ) : null}

      <div className="pc-check-list-scroll">
        {packetStatus ? (
          <p className="pc-check-status-note" role="status" aria-live="polite">
            {packetStatus}
          </p>
        ) : null}

        {brandNotice ? (
          <p className="pc-check-status-note" role="status" aria-live="polite">
            {brandNotice}
          </p>
        ) : null}

        {pendingPacketConfirm ? (
          <div className="pc-check-packet-confirm" role="alertdialog" aria-label={pendingPacketConfirm.warning}>
            <span className="pc-check-packet-confirm-title">
              Check packet values
            </span>
            <span className="pc-check-packet-confirm-meta">
              {pendingPacketConfirm.warning}
              {pendingPacketConfirm.product?.per100g
                ? ` (${[
                    pendingPacketConfirm.product.per100g.kcal !== null && pendingPacketConfirm.product.per100g.kcal !== undefined
                      ? `${pendingPacketConfirm.product.per100g.kcal} kcal`
                      : "kcal not on the packet",
                    pendingPacketConfirm.product.per100g.protein !== null && pendingPacketConfirm.product.per100g.protein !== undefined
                      ? `${pendingPacketConfirm.product.per100g.protein} g protein`
                      : "protein not on the packet",
                    pendingPacketConfirm.product.per100g.carbs !== null && pendingPacketConfirm.product.per100g.carbs !== undefined
                      ? `${pendingPacketConfirm.product.per100g.carbs} g carbs`
                      : "carbs not on the packet",
                    pendingPacketConfirm.product.per100g.fat !== null && pendingPacketConfirm.product.per100g.fat !== undefined
                      ? `${pendingPacketConfirm.product.per100g.fat} g fat`
                      : "fat not on the packet"
                  ].join(", ")} per 100 g)`
                : ""}
            </span>
            <div className="pc-check-allergen-actions">
              <Button variant="primary" onClick={handleConfirmPacketValues}>
                Use these values
              </Button>
              <Button variant="secondary" onClick={() => setPendingPacketConfirm(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        <div className="pc-check-list">
          {draftItems.map((item, idx) => {
            const displayName = formatItemDisplayName(item) || "Item";
            const portionParts = formatCheckLogPortionParts(item);
            const ariaAmount = (
              portionParts.size
                ? `${portionParts.primary}, ${portionParts.size}`
                : portionParts.primary
            ).replace(/\u00A0/g, " ");
            const isLow = item.confidence === "low" || item.notSure === true;
            const isRenaming = renamingIndex === idx;
            const rowKey = item.id || `${displayName}-${idx}`;
            const trustLabel = formatTrustSourceLabel(item.nutritionSource);
            const packetMissingNote = formatPacketMissingMacroNote(item);
            const activeQuestion = openQuestions.get(idx) || null;
            const isSizeRowOpen = activeSizeInfo.index === idx;
            const sizeConfig = isSizeRowOpen ? activeSizeInfo.config : null;
            const isAutoPackRow = isSizeRowOpen && activeSizeInfo.isAutoPackOpen;
            const sizeRowLabel = isAutoPackRow ? "Pack size:" : sizeConfig?.label || "Size:";
            const shouldShowProductAllergen =
              item.brandResolved ||
              item.allergensKnown === false ||
              Boolean(item.productId) ||
              ["open-food-facts", "from-packet", "gemini-estimate"].includes(
                item.nutritionSource
              );
            const isPackagedRow =
              item.brandResolved ||
              Boolean(item.productId) ||
              ["open-food-facts", "from-packet"].includes(item.nutritionSource);
            const rowAllergenInfo =
              allergies.length > 0
                ? isPackagedRow ||
                  (shouldShowProductAllergen &&
                    item.nutritionSource !== "typical-value" &&
                    item.allergensKnown === false)
                  ? getProductAllergenInfo(item, allergies)
                  : getDishAllergenInfo(item.item || displayName, allergies)
                : null;
            const isTypingBrand = typingBrandIndex === idx;

            return (
              <div key={rowKey} className="pc-check-item-wrap">
                <div className="pc-check-row">
                  <button
                    type="button"
                    className="pc-check-row-name-btn"
                    aria-expanded={isRenaming}
                    onClick={() => handleToggleRename(idx)}
                  >
                    <span className="pc-check-row-text">
                      <span className="pc-check-row-name">
                        <span className="pc-check-row-name-tappable">{displayName}</span>
                        {isLow ? (
                          <>
                            {" "}
                            <span className="pc-photo-result-unsure">not sure</span>
                          </>
                        ) : null}
                      </span>
                      {item.lookupStatus === "loading" ? (
                        <span className="pc-check-row-meta">
                          <span>{LOOKUP_LOADING_TEXT}</span>
                        </span>
                      ) : item.lookupStatus === "failed" ? null : (
                        <span className="pc-check-row-meta">
                          <span>{trustLabel}</span>
                          {packetMissingNote ? (
                            <span className="pc-check-row-missing">{packetMissingNote}</span>
                          ) : null}
                          {rowAllergenInfo?.badgeText ? (
                            <span className="pc-check-row-allergen">
                              {rowAllergenInfo.badgeText}
                            </span>
                          ) : null}
                        </span>
                      )}
                    </span>
                  </button>

                  <div className="pc-check-stepper" role="group" aria-label={`${displayName} amount`}>
                    <button
                      type="button"
                      className="pc-check-step-btn"
                      aria-label={`Less ${displayName}`}
                      onClick={() => handleStep(idx, -1)}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className={`pc-check-step-amount pc-check-step-amount-btn${portionParts.size ? " pc-check-step-amount-two-line" : ""}`}
                      aria-expanded={isSizeRowOpen}
                      aria-label={`Change ${displayName} amount: ${ariaAmount}`}
                      onClick={() => handleToggleSizeRow(idx, rowKey, isSizeRowOpen)}
                    >
                      {portionParts.size ? (
                        <span className="pc-check-step-amount-stack">
                          <span className="pc-check-step-amount-primary pc-check-step-amount-tappable">
                            {portionParts.primary}
                          </span>
                          <span className="pc-check-step-amount-size pc-check-step-amount-tappable">
                            {portionParts.size}
                          </span>
                        </span>
                      ) : (
                        <span className="pc-check-step-amount-tappable">{portionParts.primary}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="pc-check-step-btn"
                      aria-label={`More ${displayName}`}
                      disabled={isAtMaxItemGrams(item)}
                      onClick={() => handleStep(idx, 1)}
                    >
                      +
                    </button>
                  </div>
                </div>

                {item.lookupStatus === "failed" ? (
                  <div className="pc-check-which-line" role="alert">
                    <span className="pc-check-row-allergen">Couldn&apos;t look this up. </span>
                    <button
                      type="button"
                      className="pc-check-which-link"
                      onClick={() => handleRetryItemLookup(idx)}
                    >
                      Try again
                    </button>
                  </div>
                ) : null}

                {activeQuestion ? (
                  <ItemQuestionLine
                    question={activeQuestion}
                    displayName={displayName}
                    disabled={isResolvingBrand}
                    isTypingBrand={isTypingBrand}
                    typedBrandText={typedBrandText}
                    onChooseDish={(choice) => handleChooseDishChoice(idx, choice)}
                    onSomethingElse={() => handleToggleRename(idx)}
                    onChoosePrep={(choice, groupId) => handleChoosePrepChoice(idx, choice, groupId)}
                    onChooseBrand={(prod) => handleChooseBrand(idx, prod)}
                    onToggleTypeBrand={() => {
                      setTypingBrandIndex(isTypingBrand ? null : idx);
                      setTypedBrandText("");
                    }}
                    onChangeTypedBrand={(val) => setTypedBrandText(val)}
                    onSubmitTypedBrand={() => handleSubmitTypedBrand(idx)}
                    onPhotoPacket={() => triggerPacketPhotoPicker(idx)}
                    onDismissBrand={() => handleDismissBrandQuestion(idx)}
                  />
                ) : null}

                {pendingBrandAllergen && pendingBrandAllergen.index === idx ? (
                  <div className="pc-check-allergen-confirm" role="alertdialog" aria-label={pendingBrandAllergen.message}>
                    <span className="pc-check-allergen-msg">{pendingBrandAllergen.message}</span>
                    <div className="pc-check-allergen-actions">
                      <Button
                        variant="danger"
                        onClick={() =>
                          applyBrandProductToIndex(idx, pendingBrandAllergen.product)
                        }
                      >
                        Add anyway
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => setPendingBrandAllergen(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : null}

                {isSizeRowOpen && sizeConfig ? (
                  <div className="pc-check-pack-row" role="group" aria-label={`${sizeRowLabel.replace(":", "")} for ${displayName}`}>
                    <form
                      className="pc-check-size-input-row"
                      noValidate
                      onSubmit={(e) => {
                        e.preventDefault();
                        commitTypedGrams(idx, sizeConfig, { blurInput: true });
                      }}
                    >
                      <label className="pc-check-pack-label" htmlFor={`pc-weight-${rowKey}`}>
                        {sizeConfig.weightLabel}
                      </label>
                      <input
                        id={`pc-weight-${rowKey}`}
                        ref={weightInputRef}
                        type="text"
                        inputMode="decimal"
                        className="pc-check-size-input"
                        value={displayedGramsText}
                        onFocus={(e) => {
                          weightJustFocusedRef.current = true;
                          e.currentTarget?.select?.();
                        }}
                        onMouseUp={(e) => {
                          if (weightJustFocusedRef.current) {
                            e.preventDefault();
                            weightJustFocusedRef.current = false;
                          }
                        }}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          typedGramsTextRef.current = nextVal;
                          setWeightDraft({ rowKey, text: nextVal });
                          if (gramsError) setGramsError("");
                        }}
                        onBlur={() => {
                          commitTypedGrams(idx, sizeConfig, { allowEmptyIfNoBaseline: true });
                        }}
                        placeholder={sizeConfig.currentWeight !== null ? String(sizeConfig.currentWeight) : "1–2000"}
                        aria-label={`${sizeConfig.isLiquid ? "Millilitres" : "Grams"} for ${displayName}`}
                      />
                      <span className="pc-check-size-unit">{sizeConfig.unitSuffix}</span>
                      <button
                        type="submit"
                        className="pc-check-which-submit"
                        onPointerDown={(e) => e.preventDefault()}
                      >
                        Done
                      </button>
                    </form>
                    {gramsError ? (
                      <span className="pc-check-row-allergen" role="alert">{gramsError}</span>
                    ) : null}
                    {sizeConfig.options.length > 0 ? (
                      <div className="pc-check-pack-line">
                        {sizeConfig.options.map((opt) => (
                          <button
                            key={opt.key || opt.grams || opt.qty}
                            type="button"
                            aria-pressed={Boolean(opt.active)}
                            className={`pc-check-which-btn${opt.active ? " pc-check-which-btn--active" : ""}`}
                            onPointerDown={(e) => e.preventDefault()}
                            onClick={() => handleSelectSizeOption(idx, opt)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {isRenaming ? (
                  <div className="pc-check-inline-panel" role="region" aria-label={`Rename ${displayName}`}>
                    <form
                      className="pc-check-panel-search-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!trimmedRenameQuery) return;
                        blurActiveKeyboard();
                        if (renameMatches.length > 0 && !showCustomRenameOption) {
                          handlePickRenameMatch(idx, renameMatches[0]);
                        } else if (showCustomRenameOption) {
                          handlePickCustomRename(idx, trimmedRenameQuery);
                        } else if (renameMatches.length > 0) {
                          handlePickRenameMatch(idx, renameMatches[0]);
                        }
                      }}
                    >
                      <input
                        type="search"
                        enterKeyHint="send"
                        className="pc-check-search-input"
                        value={renameQuery}
                        onChange={(e) => setRenameQuery(e.target.value)}
                        placeholder="Search dish"
                        aria-label="Search dish to rename"
                        autoFocus
                      />
                      <FirstTapButton
                        type="button"
                        className="pc-check-panel-close"
                        aria-label="Close dish picker"
                        onClick={() => {
                          setRenamingIndex(null);
                          setRenameQuery("");
                        }}
                      >
                        <CloseIcon size={18} />
                      </FirstTapButton>
                    </form>
                    <div className="pc-check-match-list">
                      {renameMatches.map((entry) => (
                        <FirstTapButton
                          key={entry.key}
                          type="button"
                          className="pc-check-match-row"
                          onClick={() => handlePickRenameMatch(idx, entry)}
                        >
                          <span className="pc-check-match-name">{entry.displayName}</span>
                          {entry.fromMenu ? (
                            <span className="pc-check-match-tag">
                              {formatMealTypeLabel(draftMealType)} menu
                            </span>
                          ) : null}
                        </FirstTapButton>
                      ))}
                      <button
                        type="button"
                        className="pc-check-add-packet-btn"
                        disabled={isResolvingBrand}
                        onClick={() => triggerPacketPhotoPicker(idx)}
                      >
                        <span>Photograph the packet</span>
                        <span className="pc-check-match-tag">Replace line</span>
                      </button>
                      {showCustomRenameOption ? (
                        <FirstTapButton
                          type="button"
                          className="pc-check-match-row pc-check-match-row--custom"
                          onClick={() => handlePickCustomRename(idx, trimmedRenameQuery)}
                        >
                          <span className="pc-check-match-name">
                            Use “{trimmedRenameQuery}”
                          </span>
                        </FirstTapButton>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="pc-check-add-wrap">
          <button
            type="button"
            className="pc-check-add-trigger"
            aria-expanded={addOpen}
            onClick={handleOpenAdd}
          >
            + Add an item
          </button>
          {canSaveFavourite && onSaveFavourite && draftItems.length > 0 ? (
            <button
              type="button"
              className="pc-check-save-fav-link"
              disabled={alreadySavedFav || isResolvingAdd}
              onClick={() => {
                if (alreadySavedFav) return;
                setJustSavedFav(true);
                onSaveFavourite({
                  ...(loggedMeal || null),
                  mealType: draftMealType,
                  items: sanitizeCheckLogItems(draftItems)
                });
              }}
            >
              {alreadySavedFav ? "Saved" : "Save favourite"}
            </button>
          ) : null}

          {addOpen ? (
            <div className="pc-check-inline-panel" role="region" aria-label="Add an item">
              <form
                className="pc-check-panel-search-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!trimmedAddQuery) return;
                  blurActiveKeyboard();
                  if (addMatches.length > 0 && !showAddUnknownOption) {
                    handlePickKnownAdd(addMatches[0]);
                  } else if (showAddUnknownOption) {
                    handleAddUnknown(trimmedAddQuery);
                  }
                }}
              >
                <input
                  type="search"
                  enterKeyHint="send"
                  className="pc-check-search-input"
                  value={addQuery}
                  onChange={(e) => {
                    setAddQuery(e.target.value);
                    if (addRejection) setAddRejection(null);
                  }}
                  placeholder={addRejection?.edible === "cant_tell" ? "What is it?" : "Search dishes or menu"}
                  aria-label="Search dishes to add"
                  autoFocus
                />
                <FirstTapButton
                  type="button"
                  className="pc-check-panel-close"
                  aria-label="Close add item search"
                  onClick={() => {
                    setAddOpen(false);
                    setAddQuery("");
                    setAddRejection(null);
                  }}
                >
                  <CloseIcon size={18} />
                </FirstTapButton>
              </form>
              <button
                type="button"
                className="pc-check-add-packet-link"
                disabled={isResolvingAdd}
                onClick={() => triggerPacketPhotoPicker(null)}
              >
                Photograph the packet
              </button>
              {addRejection ? (
                <div className="pc-check-add-section-head" role="alert">
                  {addRejection.message}
                </div>
              ) : null}
              <div className="pc-check-match-list">
                {addMatches.map((entry) => (
                  <FirstTapButton
                    key={entry.key}
                    type="button"
                    className="pc-check-match-row"
                    disabled={isResolvingAdd}
                    onClick={() => handlePickKnownAdd(entry)}
                  >
                    <span className="pc-check-match-name">{entry.displayName}</span>
                    {entry.fromMenu ? (
                      <span className="pc-check-match-tag">
                        {formatMealTypeLabel(draftMealType)} menu
                      </span>
                    ) : null}
                  </FirstTapButton>
                ))}

                {localProductResults.length > 0 ? (
                  <>
                    <div className="pc-check-add-section-head">Packaged foods</div>
                    {localProductResults.map((prod) => (
                      <button
                        key={prod.id || prod.displayName || prod.name}
                        type="button"
                        className="pc-check-match-row"
                        disabled={isResolvingAdd}
                        onClick={() => commitProductAdd(prod)}
                      >
                        <span className="pc-check-match-name">
                          {prod.displayName || prod.name}
                        </span>
                        <span className="pc-check-match-tag">
                          {formatTrustSourceLabel(prod.nutritionSource)}
                        </span>
                      </button>
                    ))}
                  </>
                ) : isSearchingProducts ? (
                  <div className="pc-check-add-section-head">Searching packaged foods…</div>
                ) : null}

                {outsideChoices.length > 0 ? (
                  <>
                    <div className="pc-check-add-section-head">Ate outside</div>
                    <div className="pc-check-outside-grid">
                      {outsideChoices.map((choice) => (
                        <button
                          key={`out-${choice}`}
                          type="button"
                          className="pc-check-which-btn"
                          disabled={isResolvingAdd}
                          onClick={() => handlePickOutsideChoice(choice)}
                        >
                          {choice}
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}

                {showAddUnknownOption ? (
                  <FirstTapButton
                    type="button"
                    className="pc-check-match-row pc-check-match-row--custom"
                    disabled={isResolvingAdd}
                    onClick={() => handleAddUnknown(trimmedAddQuery)}
                  >
                    <span className="pc-check-match-name">
                      {isResolvingAdd
                        ? `Adding ‘${trimmedAddQuery}’…`
                        : `Add ‘${trimmedAddQuery}’`}
                    </span>
                    <span className="pc-check-match-tag">
                      {isOffline ? "Offline" : "Gemini estimate"}
                    </span>
                  </FirstTapButton>
                ) : null}
              </div>

              {pendingAllergenAdd ? (
                <div className="pc-check-allergen-confirm" role="alertdialog" aria-label={pendingAllergenAdd.message}>
                  <span className="pc-check-allergen-msg">{pendingAllergenAdd.message}</span>
                  <div className="pc-check-allergen-actions">
                    <Button variant="danger" onClick={handleConfirmAllergenAdd}>
                      Add anyway
                    </Button>
                    <Button variant="secondary" onClick={() => setPendingAllergenAdd(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {mode === "edit" && onDeleteMeal ? (
          confirmDeleteMeal ? (
            <div className="pc-photo-delete-confirm" role="alertdialog" aria-label="Delete this meal?">
              <span className="pc-photo-delete-prompt">Delete this meal?</span>
              <div className="pc-photo-delete-actions">
                <Button
                  variant="danger"
                  onClick={() => {
                    setConfirmDeleteMeal(false);
                    onDeleteMeal(loggedMeal?.id);
                  }}
                >
                  Delete
                </Button>
                <Button variant="secondary" onClick={() => setConfirmDeleteMeal(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="pc-photo-fix-remove pc-photo-delete-trigger"
              onClick={() => setConfirmDeleteMeal(true)}
            >
              Delete meal
            </button>
          )
        ) : null}
      </div>

      <div className="pc-footer pc-check-footer">
        {onSubmitCommand ? (
          <>
            {commandNotice ? (
              <p className="pc-sentence pc-sentence--muted" role="status" aria-live="polite">
                {commandNotice}
              </p>
            ) : null}
            <CommandBar
              mode="input"
              value={barDraft}
              placeholder="Say or type anything"
              onChange={setBarDraft}
              onSubmit={(submitted) => {
                const clean = String(submitted !== undefined ? submitted : barDraft || "").trim();
                if (!clean || isCommandBusy || isResolvingAdd) return;
                setBarDraft("");
                onSubmitCommand({
                  text: clean,
                  mealType: draftMealType,
                  items: draftItems
                });
              }}
              busy={isCommandBusy}
              busyLabel="Working…"
              disabled={isCommandBusy || isResolvingAdd}
              disclaimer={false}
            />
          </>
        ) : null}
        <ButtonRow>
          <Button
            variant="primary"
            disabled={primaryDisabled || hasPendingLookup || isResolvingAdd}
            onClick={handleSubmit}
          >
            {primaryLabel}
          </Button>
          <Button
            variant="secondary"
            disabled={isResolvingAdd}
            onClick={() => onSecondary?.()}
          >
            {secondaryLabel}
          </Button>
        </ButtonRow>
        <Disclaimer />
      </div>
    </ScreenFrame>
  );
}
