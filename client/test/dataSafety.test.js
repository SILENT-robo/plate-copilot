import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  detectSyncConflict,
  hasMeaningfulState,
  mergeLocalAndCloudState,
  summarizeSyncState
} from "../src/lib/syncConflict.js";
import {
  computeTargetDiff,
  formatTargetDiffMessage
} from "../src/pages/pagesHelpers.js";
import { computeTargets } from "../src/lib/targets.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pagesDir = path.resolve(__dirname, "../src/pages");

describe("Item 10 — Truth in privacy text across owned screens", () => {
  it("AccountScreen lists exact backed-up fields before sign-up and distinguishes signed-out vs signed-in copy", () => {
    const src = readFileSync(path.join(pagesDir, "AccountScreen.jsx"), "utf8");
    assert.doesNotMatch(src, /and notes stay on this phone/i);
    assert.match(src, /never go to Gemini\. A copy is in your private backup\./);
    assert.match(src, /stay on this phone and never go to Gemini/i);

    for (const term of [
      "meals",
      "plans",
      "skipped meals",
      "menu",
      "canteen",
      "favourites",
      "water",
      "weight",
      "height",
      "age",
      "sex",
      "allergies",
      "dislikes"
    ]) {
      assert.match(src, new RegExp(term, "i"), `AccountScreen must disclose "${term}" in backup copy`);
    }
  });

  it("YouTargetsScreen accepts isSignedIn and shows truthful signed-out vs signed-in privacy copy", () => {
    const src = readFileSync(path.join(pagesDir, "YouTargetsScreen.jsx"), "utf8");
    assert.match(src, /isSignedIn/);
    assert.match(src, /stay on this phone and never go to Gemini/);
    assert.match(src, /never go to Gemini\. A copy is in your private backup\./);
  });

  it("SourcesScreen accepts isSignedIn and shows truthful signed-out vs signed-in privacy copy", () => {
    const src = readFileSync(path.join(pagesDir, "SourcesScreen.jsx"), "utf8");
    assert.match(src, /isSignedIn/);
    assert.match(src, /stay on this phone and never go to Gemini/);
    assert.match(src, /never go to Gemini\. A copy is in your private backup\./);
  });

  it("AllergiesDislikesScreen accepts isSignedIn and shows truthful signed-out vs signed-in privacy copy", () => {
    const src = readFileSync(path.join(pagesDir, "AllergiesDislikesScreen.jsx"), "utf8");
    assert.match(src, /isSignedIn/);
    assert.match(src, /stay on this phone and never go to Gemini/);
    assert.match(src, /never go to Gemini\. A copy is in your private backup\./);
  });

  it("WipeScreen accepts isSignedIn and shows truthful signed-out vs signed-in privacy copy", () => {
    const src = readFileSync(path.join(pagesDir, "WipeScreen.jsx"), "utf8");
    assert.match(src, /isSignedIn/);
    assert.match(src, /stay on this phone and never go to Gemini/);
    assert.match(src, /never go to Gemini\. A copy is in your private backup\./);
  });
});

describe("Item 11 — syncConflict helpers (no silent data loss)", () => {
  const emptyState = {
    version: 4,
    ageConfirmed: true,
    profile: null,
    menu: null,
    canteen: null,
    plansByDate: {},
    skippedMealsByDate: {},
    waterByDate: {},
    preferences: { allergies: [], dislikes: [] },
    favourites: [],
    meals: []
  };

  it("hasMeaningfulState detects empty vs populated states accurately", () => {
    assert.equal(hasMeaningfulState(null), false);
    assert.equal(hasMeaningfulState(emptyState), false);
    assert.equal(
      hasMeaningfulState({ ...emptyState, waterByDate: { "2026-12-28": { ml: 0, goalMl: 2500 } } }),
      false
    );
    assert.equal(
      hasMeaningfulState({ ...emptyState, profile: { weightKg: 68 } }),
      true
    );
    assert.equal(
      hasMeaningfulState({ ...emptyState, meals: [{ id: "m1", mealType: "lunch", timestamp: 1, items: [] }] }),
      true
    );
    assert.equal(
      hasMeaningfulState({ ...emptyState, menu: { uploadedAt: 1, days: [{ day: "monday", meals: {} }] } }),
      true
    );
    assert.equal(
      hasMeaningfulState({ ...emptyState, favourites: [{ id: "f1", name: "Poha", mealType: "breakfast", items: [] }] }),
      true
    );
    assert.equal(
      hasMeaningfulState({ ...emptyState, canteen: { uploadedAt: 1, items: [{ id: "c1", name: "Egg" }] } }),
      true
    );
    assert.equal(
      hasMeaningfulState({ ...emptyState, waterByDate: { "2026-12-28": { ml: 500, goalMl: 2500 } } }),
      true
    );
  });

  it("detectSyncConflict only triggers when BOTH sides have meaningful differing data", () => {
    const localMeal = {
      ...emptyState,
      deviceId: "device-a",
      meals: [{ id: "m1", mealType: "lunch", timestamp: 100, dayKey: "2026-12-28", items: [{ item: "Dal", kcal: 150 }] }]
    };
    const cloudSame = {
      ...emptyState,
      deviceId: "device-b",
      meals: [{ id: "m1", mealType: "lunch", timestamp: 100, dayKey: "2026-12-28", items: [{ item: "Dal", kcal: 150 }] }]
    };
    const cloudDifferent = {
      ...emptyState,
      deviceId: "device-b",
      meals: [{ id: "m2", mealType: "dinner", timestamp: 200, dayKey: "2026-12-28", items: [{ item: "Roti", kcal: 200 }] }]
    };

    assert.equal(detectSyncConflict(emptyState, cloudDifferent), false);
    assert.equal(detectSyncConflict(localMeal, emptyState), false);
    assert.equal(detectSyncConflict(localMeal, cloudSame), false);
    assert.equal(detectSyncConflict(localMeal, cloudDifferent), true);
  });

  it("mergeLocalAndCloudState never drops any meal and merges all collections cleanly", () => {
    const local = {
      version: 4,
      ageConfirmed: false,
      setupDismissed: true,
      deviceId: "local-dev",
      profile: { weightKg: 70, heightCm: 175, age: 20, sex: "male", activity: "walking", goal: "gain", diet: "egg" },
      preferences: { allergies: ["peanut"], dislikes: ["karela"] },
      menu: { uploadedAt: 100, days: [{ day: "monday", meals: { breakfast: [{ id: "b1", dish: "Poha", type: "veg" }] } }] },
      canteen: { uploadedAt: 500, items: [{ id: "c1", name: "Boiled egg", priceRupees: 15, type: "egg" }] },
      meals: [
        { id: "m1", mealType: "breakfast", timestamp: 1000, dayKey: "2026-12-28", items: [{ item: "Old poha", kcal: 200 }] },
        { id: "m-local", mealType: "lunch", timestamp: 2000, dayKey: "2026-12-28", items: [{ item: "Dal", kcal: 180 }] }
      ],
      favourites: [
        { id: "f1", name: "Morning poha", mealType: "breakfast", createdAt: 100, items: [{ item: "Poha" }] },
        { id: "f-local", name: "Hostel dinner", mealType: "dinner", createdAt: 200, items: [{ item: "Roti" }] }
      ],
      waterByDate: {
        "2026-12-28": { ml: 750, goalMl: 2500 },
        "2026-12-27": { ml: 2000, goalMl: 2500 }
      },
      plansByDate: {
        "2026-12-28": { updatedAt: 100, meals: { lunch: [] } },
        "2026-12-29": { updatedAt: 300, meals: { dinner: [] } }
      },
      skippedMealsByDate: {
        "2026-12-28": {
          snacks: { reason: "skipped", timestamp: 100 }
        },
        "2026-12-29": {
          breakfast: { reason: "mess_closed", timestamp: 250 }
        }
      }
    };

    const cloud = {
      version: 4,
      ageConfirmed: true,
      deviceId: "cloud-dev",
      profile: { weightKg: 68, heightCm: 175, age: 20, sex: "male", activity: "walking", goal: "maintain", diet: "egg" },
      preferences: { allergies: ["milk"], dislikes: [] },
      menu: { uploadedAt: 400, days: [{ day: "tuesday", meals: { lunch: [{ id: "l1", dish: "Rajma", type: "veg" }] } }] },
      canteen: { uploadedAt: 200, items: [{ id: "c2", name: "Samosa", priceRupees: 12, type: "veg" }] },
      meals: [
        { id: "m1", mealType: "breakfast", timestamp: 1500, dayKey: "2026-12-28", items: [{ item: "Updated poha", kcal: 240 }] },
        { id: "m-cloud", mealType: "dinner", timestamp: 3000, dayKey: "2026-12-28", items: [{ item: "Roti", kcal: 220 }] }
      ],
      favourites: [
        { id: "f-dup", name: "  morning poha  ", mealType: "breakfast", createdAt: 300, items: [{ item: "Poha + tea" }] },
        { id: "f-cloud", name: "Evening chai", mealType: "snacks", createdAt: 150, items: [{ item: "Chai" }] }
      ],
      waterByDate: {
        "2026-12-28": { ml: 1500, goalMl: 3000 },
        "2026-12-26": { ml: 1250, goalMl: 2500 }
      },
      plansByDate: {
        "2026-12-28": { updatedAt: 500, meals: { lunch: [{ dish: "Rajma" }] } },
        "2026-12-27": { updatedAt: 200, meals: { breakfast: [] } }
      },
      skippedMealsByDate: {
        "2026-12-28": {
          snacks: { reason: "mess_closed", timestamp: 400 },
          dinner: { reason: "skipped", timestamp: 350 }
        }
      }
    };

    const merged = mergeLocalAndCloudState(local, cloud, {
      localUpdatedAt: 900,
      cloudUpdatedAt: 500
    });

    assert.equal(merged.ageConfirmed, true);
    assert.equal(merged.setupDismissed, true);
    assert.equal(merged.deviceId, "local-dev");

    // Meals merged by id, keeping newest m1 and preserving both unique meals
    assert.equal(merged.meals.length, 3);
    assert.deepEqual(
      merged.meals.map((m) => m.id),
      ["m-cloud", "m-local", "m1"]
    );
    assert.equal(merged.meals.find((m) => m.id === "m1").items[0].item, "Updated poha");

    // Favourites deduped by name+mealType (keeping newest) while preserving unique ones
    assert.equal(merged.favourites.length, 3);
    assert.equal(
      merged.favourites.find((f) => f.name.trim().toLowerCase() === "morning poha").items[0].item,
      "Poha + tea"
    );

    // Water keeps max per day across union of days
    assert.equal(merged.waterByDate["2026-12-28"].ml, 1500);
    assert.equal(merged.waterByDate["2026-12-27"].ml, 2000);
    assert.equal(merged.waterByDate["2026-12-26"].ml, 1250);

    // Plans combine keys, newest wins
    assert.equal(merged.plansByDate["2026-12-28"].updatedAt, 500);
    assert.ok(merged.plansByDate["2026-12-29"]);
    assert.ok(merged.plansByDate["2026-12-27"]);

    // Skipped meals combine keys, newest wins
    assert.equal(merged.skippedMealsByDate["2026-12-28"].snacks.reason, "mess_closed");
    assert.equal(merged.skippedMealsByDate["2026-12-28"].dinner.reason, "skipped");
    assert.equal(merged.skippedMealsByDate["2026-12-29"].breakfast.reason, "mess_closed");

    // Newest menu (cloud) & newest canteen (local)
    assert.equal(merged.menu.uploadedAt, 400);
    assert.equal(merged.canteen.uploadedAt, 500);

    // Newest profile & preferences (localUpdatedAt 900 > cloudUpdatedAt 500)
    assert.equal(merged.profile.weightKg, 70);
    assert.deepEqual(merged.preferences.allergies, ["peanut"]);
  });

  it("mergeLocalAndCloudState falls back to local profile/preferences on tie and keeps cloud when newer", () => {
    const local = {
      ...emptyState,
      profile: { weightKg: 65, heightCm: 170, age: 20, sex: "female", activity: "sitting", goal: "maintain", diet: "veg" },
      preferences: { allergies: ["soya"], dislikes: [] },
      meals: [{ id: "m1", mealType: "lunch", timestamp: 10, items: [] }]
    };
    const cloud = {
      ...emptyState,
      profile: { weightKg: 72, heightCm: 170, age: 20, sex: "female", activity: "sitting", goal: "gain", diet: "veg" },
      preferences: { allergies: ["egg"], dislikes: ["onion"] },
      meals: [{ id: "m2", mealType: "dinner", timestamp: 20, items: [] }]
    };

    const tied = mergeLocalAndCloudState(local, cloud, { localUpdatedAt: 100, cloudUpdatedAt: 100 });
    assert.equal(tied.profile.weightKg, 65);
    assert.deepEqual(tied.preferences.allergies, ["soya"]);

    const cloudNewer = mergeLocalAndCloudState(local, cloud, { localUpdatedAt: 100, cloudUpdatedAt: 200 });
    assert.equal(cloudNewer.profile.weightKg, 72);
    assert.deepEqual(cloudNewer.preferences.allergies, ["egg"]);
    assert.equal(cloudNewer.meals.length, 2);
  });

  it("summarizeSyncState returns readable summaries", () => {
    const s = summarizeSyncState({
      meals: [{ id: "m1" }, { id: "m2" }],
      menu: { days: [{ day: "monday" }] },
      profile: { weightKg: 68 }
    });
    assert.equal(s.mealCount, 2);
    assert.equal(s.hasMenu, true);
    assert.equal(s.hasProfile, true);
    assert.match(s.summaryText, /2 meals/i);
  });

  it("AccountScreen exports SyncConflictPrompt with exact 3 options", () => {
    const src = readFileSync(path.join(pagesDir, "AccountScreen.jsx"), "utf8");
    assert.match(src, /export function SyncConflictPrompt/);
    assert.match(src, /Use my backup/);
    assert.match(src, /Use this phone/);
    assert.match(src, /Keep both/);
    assert.match(src, /onResolveSyncConflict/);
    assert.match(src, /syncConflict/);
  });

  it("WipeScreen asks separately about private backup when signed in, defaulting unchecked", () => {
    const src = readFileSync(path.join(pagesDir, "WipeScreen.jsx"), "utf8");
    assert.match(src, /Also delete my private backup/);
    assert.match(src, /useState\(false\)/);
    assert.match(src, /deleteBackup/);
  });
});

describe("Item 21 — Single weight & one target diff", () => {
  it("computeTargetDiff formats old vs new kcal and protein clearly", () => {
    assert.equal(computeTargetDiff(null, { valid: true, kcal: 2450, protein: 82 }), null);
    assert.equal(
      computeTargetDiff(
        { valid: true, kcal: 2450, protein: 82 },
        { valid: true, kcal: 2450, protein: 82 }
      ),
      null
    );

    const diff = computeTargetDiff(
      { valid: true, kcal: 2450, protein: 82 },
      { valid: true, kcal: 2520, protein: 84 }
    );
    assert.equal(diff.message, "Target updated: 2,450 → 2,520 kcal, 82 → 84 g protein.");
    assert.equal(formatTargetDiffMessage(2450, 2520, 82, 84), "Target updated: 2,450 → 2,520 kcal, 82 → 84 g protein.");
  });

  it("YouTargetsScreen computes and shows one target diff and accepts externalTargetChange", () => {
    const src = readFileSync(path.join(pagesDir, "YouTargetsScreen.jsx"), "utf8");
    assert.match(src, /computeTargetDiff/);
    assert.match(src, /externalTargetChange/);
    const occurrences = src.match(/targetDiffMessage/g) || [];
    assert.ok(occurrences.length >= 2);
  });

  it("BMI < 18.5 no-weight-loss and 1,500 kcal floor remain enforced", () => {
    const underweightLose = computeTargets({
      weightKg: 48,
      heightCm: 175,
      age: 20,
      sex: "male",
      activity: "walking",
      goal: "lose",
      diet: "veg"
    });
    assert.equal(underweightLose.valid, false);
    assert.equal(underweightLose.isUnderweight, true);

    const floorCase = computeTargets({
      weightKg: 45,
      heightCm: 150,
      age: 40,
      sex: "female",
      activity: "sitting",
      goal: "lose",
      diet: "veg"
    });
    assert.equal(floorCase.valid, true);
    assert.ok(floorCase.kcal >= 1500);
  });

  it("weight editing lives only in YouTargetsScreen among owned page screens", () => {
    for (const file of [
      "AccountScreen.jsx",
      "WipeScreen.jsx",
      "SourcesScreen.jsx",
      "AllergiesDislikesScreen.jsx"
    ]) {
      const src = readFileSync(path.join(pagesDir, file), "utf8");
      assert.doesNotMatch(src, /onSaveWeight|weightLog|handleSaveWeight/);
    }
  });
});
