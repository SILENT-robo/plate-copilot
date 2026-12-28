/**
 * Pure conflict detection and lossless merge helpers for local phone state vs cloud backup.
 * Guarantees no meal is ever silently dropped during sign-in sync.
 */

const IGNORED_DIFF_KEYS = new Set([
  "deviceId",
  "mealDraft",
  "updatedAt",
  "localUpdatedAt",
  "cloudUpdatedAt",
  "ageConfirmed",
  "setupDismissed",
  "version"
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function stableStringify(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

function stripEphemeralForDiff(state) {
  if (!isPlainObject(state)) return {};
  const clean = {};
  for (const [k, v] of Object.entries(state)) {
    if (IGNORED_DIFF_KEYS.has(k) || v === undefined) continue;
    clean[k] = v;
  }
  return clean;
}

function hasWaterData(waterByDate) {
  if (!isPlainObject(waterByDate)) return false;
  return Object.values(waterByDate).some((entry) => {
    if (typeof entry === "number") return Number.isFinite(entry) && entry > 0;
    return isPlainObject(entry) && Number(entry.ml) > 0;
  });
}

function countWaterDays(waterByDate) {
  if (!isPlainObject(waterByDate)) return 0;
  return Object.values(waterByDate).filter((entry) => {
    if (typeof entry === "number") return Number.isFinite(entry) && entry > 0;
    return isPlainObject(entry) && Number(entry.ml) > 0;
  }).length;
}

function hasProfileData(profile) {
  return isPlainObject(profile) && Object.keys(profile).length > 0;
}

function hasMenuData(menu) {
  return isPlainObject(menu) && Array.isArray(menu.days) && menu.days.length > 0;
}

function hasCanteenData(canteen) {
  return isPlainObject(canteen) && Array.isArray(canteen.items) && canteen.items.length > 0;
}

function hasPreferencesData(prefs) {
  if (!isPlainObject(prefs)) return false;
  const allergies = Array.isArray(prefs.allergies) ? prefs.allergies : [];
  const dislikes = Array.isArray(prefs.dislikes) ? prefs.dislikes : [];
  return allergies.length > 0 || dislikes.length > 0;
}

/**
 * Returns true if the given app state contains any meaningful user data:
 * profile, meals, menu, favourites, canteen items, or logged water entries.
 */
export function hasMeaningfulState(state) {
  if (!isPlainObject(state)) return false;
  if (hasProfileData(state.profile)) return true;
  if (Array.isArray(state.meals) && state.meals.length > 0) return true;
  if (hasMenuData(state.menu)) return true;
  if (Array.isArray(state.favourites) && state.favourites.length > 0) return true;
  if (hasCanteenData(state.canteen)) return true;
  if (hasWaterData(state.waterByDate)) return true;
  return false;
}

/**
 * Returns a short plain-language summary of a state object for conflict prompts.
 */
export function summarizeSyncState(state) {
  const safe = isPlainObject(state) ? state : {};
  const mealCount = Array.isArray(safe.meals) ? safe.meals.length : 0;
  const hasProfile = hasProfileData(safe.profile);
  const hasMenu = hasMenuData(safe.menu);
  const hasCanteen = hasCanteenData(safe.canteen);
  const favouriteCount = Array.isArray(safe.favourites) ? safe.favourites.length : 0;
  const waterDays = countWaterDays(safe.waterByDate);

  const parts = [];
  if (mealCount > 0) {
    parts.push(`${mealCount} ${mealCount === 1 ? "meal" : "meals"}`);
  }
  if (hasProfile) parts.push("profile");
  if (hasMenu) parts.push("menu");
  if (hasCanteen) parts.push("canteen");
  if (favouriteCount > 0) parts.push("favourites");
  if (waterDays > 0) parts.push("water log");

  let summaryText = "No saved data";
  if (parts.length === 1) {
    summaryText = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
  } else if (parts.length > 1) {
    const joined = `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
    summaryText = joined.charAt(0).toUpperCase() + joined.slice(1);
  }

  return {
    mealCount,
    hasProfile,
    hasMenu,
    hasCanteen,
    favouriteCount,
    waterDays,
    summaryText
  };
}

/**
 * True only when BOTH local and cloud states contain meaningful data and differ.
 */
export function detectSyncConflict(localState, cloudState) {
  if (!hasMeaningfulState(localState) || !hasMeaningfulState(cloudState)) {
    return false;
  }
  const localCanonical = stableStringify(stripEphemeralForDiff(localState));
  const cloudCanonical = stableStringify(stripEphemeralForDiff(cloudState));
  return localCanonical !== cloudCanonical;
}

function mergeMeals(localMeals = [], cloudMeals = []) {
  const byId = new Map();
  const anonymous = [];

  const upsert = (meal, isCloud) => {
    if (!isPlainObject(meal)) return;
    const id = typeof meal.id === "string" && meal.id.trim() ? meal.id.trim() : "";
    if (!id) {
      anonymous.push(meal);
      return;
    }
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, meal);
      return;
    }
    const existingTs = toTimestamp(existing.updatedAt ?? existing.timestamp);
    const candidateTs = toTimestamp(meal.updatedAt ?? meal.timestamp);
    if (isCloud ? candidateTs > existingTs : candidateTs >= existingTs) {
      byId.set(id, meal);
    }
  };

  for (const meal of Array.isArray(localMeals) ? localMeals : []) upsert(meal, false);
  for (const meal of Array.isArray(cloudMeals) ? cloudMeals : []) upsert(meal, true);

  return [...byId.values(), ...anonymous].sort(
    (a, b) => toTimestamp(b.timestamp) - toTimestamp(a.timestamp)
  );
}

function favouriteNameKey(fav) {
  const name = typeof fav?.name === "string" ? fav.name.trim().toLowerCase() : "";
  const mealType = typeof fav?.mealType === "string" ? fav.mealType.trim().toLowerCase() : "";
  return name ? `${name}::${mealType}` : "";
}

function mergeFavourites(localFavs = [], cloudFavs = []) {
  const merged = [];
  const indexById = new Map();
  const indexByNameKey = new Map();

  const upsert = (fav, isCloud) => {
    if (!isPlainObject(fav)) return;
    const id = typeof fav.id === "string" && fav.id.trim() ? fav.id.trim() : "";
    const nameKey = favouriteNameKey(fav);
    const existingIdx =
      (id && indexById.has(id) ? indexById.get(id) : undefined) ??
      (nameKey && indexByNameKey.has(nameKey) ? indexByNameKey.get(nameKey) : undefined);

    if (existingIdx === undefined) {
      const idx = merged.length;
      merged.push(fav);
      if (id) indexById.set(id, idx);
      if (nameKey) indexByNameKey.set(nameKey, idx);
      return;
    }

    const existing = merged[existingIdx];
    const existingTs = toTimestamp(existing.updatedAt ?? existing.createdAt);
    const candidateTs = toTimestamp(fav.updatedAt ?? fav.createdAt);
    if (isCloud ? candidateTs > existingTs : candidateTs >= existingTs) {
      merged[existingIdx] = fav;
      if (id) indexById.set(id, existingIdx);
      if (nameKey) indexByNameKey.set(nameKey, existingIdx);
    }
  };

  for (const fav of Array.isArray(localFavs) ? localFavs : []) upsert(fav, false);
  for (const fav of Array.isArray(cloudFavs) ? cloudFavs : []) upsert(fav, true);
  return merged;
}

function mergeWaterByDate(localWater = {}, cloudWater = {}, cloudIsNewer = false) {
  const safeLocal = isPlainObject(localWater) ? localWater : {};
  const safeCloud = isPlainObject(cloudWater) ? cloudWater : {};
  const allDays = new Set([...Object.keys(safeLocal), ...Object.keys(safeCloud)]);
  const merged = {};

  for (const dayKey of allDays) {
    const l = safeLocal[dayKey];
    const c = safeCloud[dayKey];
    if (l && !c) {
      merged[dayKey] = l;
      continue;
    }
    if (c && !l) {
      merged[dayKey] = c;
      continue;
    }
    if (!isPlainObject(l) && !isPlainObject(c)) continue;

    const lObj = isPlainObject(l) ? l : { ml: Number(l) || 0, goalMl: 2500 };
    const cObj = isPlainObject(c) ? c : { ml: Number(c) || 0, goalMl: 2500 };
    const lTs = toTimestamp(lObj.updatedAt);
    const cTs = toTimestamp(cObj.updatedAt);

    if (lTs > 0 && cTs > 0 && lTs !== cTs) {
      merged[dayKey] = cTs > lTs ? cObj : lObj;
      continue;
    }

    const lMl = Number.isFinite(Number(lObj.ml)) ? Number(lObj.ml) : 0;
    const cMl = Number.isFinite(Number(cObj.ml)) ? Number(cObj.ml) : 0;
    const preferred = cloudIsNewer ? cObj : lObj;
    const goalMl = Number.isFinite(Number(preferred.goalMl))
      ? Number(preferred.goalMl)
      : Number(lObj.goalMl ?? cObj.goalMl ?? 2500);

    merged[dayKey] = {
      ...preferred,
      ml: Math.max(lMl, cMl),
      goalMl
    };
  }

  return merged;
}

function mergePlansByDate(localPlans = {}, cloudPlans = {}, cloudIsNewer = false) {
  const safeLocal = isPlainObject(localPlans) ? localPlans : {};
  const safeCloud = isPlainObject(cloudPlans) ? cloudPlans : {};
  const allDays = new Set([...Object.keys(safeLocal), ...Object.keys(safeCloud)]);
  const merged = {};

  for (const dayKey of allDays) {
    const l = safeLocal[dayKey];
    const c = safeCloud[dayKey];
    if (l && !c) {
      merged[dayKey] = l;
      continue;
    }
    if (c && !l) {
      merged[dayKey] = c;
      continue;
    }
    if (!isPlainObject(l) && !isPlainObject(c)) continue;

    const lTs = toTimestamp(l?.updatedAt ?? l?.createdAt ?? l?.generatedAt);
    const cTs = toTimestamp(c?.updatedAt ?? c?.createdAt ?? c?.generatedAt);
    if (lTs !== cTs) {
      merged[dayKey] = cTs > lTs ? c : l;
    } else {
      merged[dayKey] = cloudIsNewer ? c : l;
    }
  }

  return merged;
}

function mergeSkippedMealsByDate(localSkipped = {}, cloudSkipped = {}, cloudIsNewer = false) {
  const safeLocal = isPlainObject(localSkipped) ? localSkipped : {};
  const safeCloud = isPlainObject(cloudSkipped) ? cloudSkipped : {};
  const allDays = new Set([...Object.keys(safeLocal), ...Object.keys(safeCloud)]);
  const merged = {};

  for (const dayKey of allDays) {
    const lDay = isPlainObject(safeLocal[dayKey]) ? safeLocal[dayKey] : null;
    const cDay = isPlainObject(safeCloud[dayKey]) ? safeCloud[dayKey] : null;
    if (lDay && !cDay) {
      merged[dayKey] = { ...lDay };
      continue;
    }
    if (cDay && !lDay) {
      merged[dayKey] = { ...cDay };
      continue;
    }
    if (!lDay && !cDay) continue;

    const dayMerged = {};
    const mealKeys = new Set([...Object.keys(lDay), ...Object.keys(cDay)]);
    for (const mealType of mealKeys) {
      const lEntry = lDay[mealType];
      const cEntry = cDay[mealType];
      if (lEntry && !cEntry) {
        dayMerged[mealType] = lEntry;
        continue;
      }
      if (cEntry && !lEntry) {
        dayMerged[mealType] = cEntry;
        continue;
      }
      const lTs = toTimestamp(lEntry?.timestamp ?? lEntry?.updatedAt);
      const cTs = toTimestamp(cEntry?.timestamp ?? cEntry?.updatedAt);
      if (lTs !== cTs) {
        dayMerged[mealType] = cTs > lTs ? cEntry : lEntry;
      } else {
        dayMerged[mealType] = cloudIsNewer ? cEntry : lEntry;
      }
    }
    merged[dayKey] = dayMerged;
  }

  return merged;
}

function pickNewestSection(localVal, cloudVal, hasDataFn, cloudIsNewer) {
  const lHas = hasDataFn(localVal);
  const cHas = hasDataFn(cloudVal);
  if (lHas && !cHas) return localVal;
  if (cHas && !lHas) return cloudVal;
  if (!lHas && !cHas) return localVal ?? cloudVal ?? null;

  const lTs = toTimestamp(localVal?.uploadedAt ?? localVal?.updatedAt);
  const cTs = toTimestamp(cloudVal?.uploadedAt ?? cloudVal?.updatedAt);
  if (lTs !== cTs) {
    return cTs > lTs ? cloudVal : localVal;
  }
  return cloudIsNewer ? cloudVal : localVal;
}

/**
 * Lossless merge of local phone state and cloud backup state.
 * - Meals: union by id (newest timestamp/updatedAt wins, never drops any meal).
 * - Favourites: union deduped by id or name+mealType (newest wins).
 * - Water: union by dayKey keeping newest (if timestamped) or max ml per day.
 * - Plans & skippedMealsByDate: combine keys, newest timestamp wins.
 * - Menu & canteen: newest uploadedAt/updatedAt wins.
 * - Profile & preferences: newest state timestamp (localUpdatedAt/cloudUpdatedAt) wins, local fallback on tie.
 * - ageConfirmed: always true.
 */
export function mergeLocalAndCloudState(localState = {}, cloudState = {}, options = {}) {
  const local = isPlainObject(localState) ? localState : {};
  const cloud = isPlainObject(cloudState) ? cloudState : {};

  const localTs = toTimestamp(options.localUpdatedAt ?? local.updatedAt);
  const cloudTs = toTimestamp(options.cloudUpdatedAt ?? cloud.updatedAt);
  const cloudIsNewer = cloudTs > localTs;

  const profile = (() => {
    const lHas = hasProfileData(local.profile);
    const cHas = hasProfileData(cloud.profile);
    if (lHas && !cHas) return local.profile;
    if (cHas && !lHas) return cloud.profile;
    if (!lHas && !cHas) return null;
    const pLocalTs = toTimestamp(options.localUpdatedAt ?? local.profile?.updatedAt ?? local.updatedAt);
    const pCloudTs = toTimestamp(options.cloudUpdatedAt ?? cloud.profile?.updatedAt ?? cloud.updatedAt);
    return pCloudTs > pLocalTs ? cloud.profile : local.profile;
  })();

  const preferences = (() => {
    const lHas = hasPreferencesData(local.preferences);
    const cHas = hasPreferencesData(cloud.preferences);
    if (lHas && !cHas && !cloudIsNewer) return local.preferences;
    if (cHas && !lHas && cloudTs >= localTs) return cloud.preferences;
    if (!lHas && !cHas) return { allergies: [], dislikes: [] };
    if (lHas && !cHas) return local.preferences;
    if (cHas && !lHas) return cloud.preferences;
    return cloudIsNewer ? cloud.preferences : local.preferences;
  })();

  return {
    version: local.version ?? cloud.version ?? 4,
    ageConfirmed: true,
    setupDismissed: Boolean(local.setupDismissed || cloud.setupDismissed),
    deviceId: local.deviceId || cloud.deviceId,
    profile,
    menu: pickNewestSection(local.menu, cloud.menu, hasMenuData, cloudIsNewer),
    canteen: pickNewestSection(local.canteen, cloud.canteen, hasCanteenData, cloudIsNewer),
    plansByDate: mergePlansByDate(local.plansByDate, cloud.plansByDate, cloudIsNewer),
    skippedMealsByDate: mergeSkippedMealsByDate(
      local.skippedMealsByDate,
      cloud.skippedMealsByDate,
      cloudIsNewer
    ),
    waterByDate: mergeWaterByDate(local.waterByDate, cloud.waterByDate, cloudIsNewer),
    preferences,
    favourites: mergeFavourites(local.favourites, cloud.favourites),
    mealDraft: local.mealDraft ?? cloud.mealDraft ?? null,
    meals: mergeMeals(local.meals, cloud.meals)
  };
}
