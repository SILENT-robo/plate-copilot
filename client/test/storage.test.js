import test from "node:test";
import assert from "node:assert/strict";
import {
  createStorage,
  getActiveMealDraft,
  getMealsForLogicalDay,
  isMealSkippedForDay,
  migrateV1ToV2,
  migrateV2ToV3,
  migrateV3ToV4,
  STORAGE_KEY,
  STORAGE_VERSION
} from "../src/lib/storage.js";
import { isValidUuidV4 } from "../src/lib/uuid.js";

function makeMemoryBackend(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    }
  };
}

test("storage initializes fresh v4 state with valid UUID v4 deviceId", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);
  const { state, error } = storage.loadState();

  assert.equal(error, null);
  assert.equal(state.version, STORAGE_VERSION);
  assert.equal(STORAGE_VERSION, 4);
  assert.equal(state.ageConfirmed, false);
  assert.equal(state.setupDismissed, false);
  assert.equal(state.profile, null);
  assert.equal(state.menu, null);
  assert.equal(state.canteen, null);
  assert.deepEqual(state.plansByDate, {});
  assert.deepEqual(state.waterByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);
  assert.equal("weightLog" in state, false);
  assert.equal("notesByDate" in state, false);
  assert.equal("gymEquipment" in state, false);
  assert.equal("workoutRoutines" in state, false);
  assert.equal("workoutLogs" in state, false);
  assert.equal(isValidUuidV4(state.deviceId), true);
  assert.deepEqual(state.meals, []);
});

test("storage migrates Phase 1 v1 state directly to v4 cleanly without losing data", () => {
  const v1Payload = {
    version: 1,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    meals: [
      {
        id: "meal-1",
        mealType: "lunch",
        timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
        dayKey: "2026-12-28",
        items: [
          {
            id: "i1",
            item: "Chapati",
            count: 3,
            grams: 90,
            kcal: 270,
            protein: 9,
            nutritionSource: "gemini-estimate"
          }
        ]
      }
    ]
  };
  const backend = makeMemoryBackend({ [STORAGE_KEY]: JSON.stringify(v1Payload) });
  const storage = createStorage(backend);
  const { state, error } = storage.loadState();

  assert.equal(error, null);
  assert.equal(state.version, 4);
  assert.equal(state.ageConfirmed, true);
  assert.equal(state.setupDismissed, false);
  assert.equal(state.deviceId, "550e8400-e29b-41d4-a716-446655440000");
  assert.equal(state.meals.length, 1);
  assert.equal(state.meals[0].items[0].item, "Chapati");
  assert.deepEqual(state.waterByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);
  assert.equal("weightLog" in state, false);
  assert.equal("notesByDate" in state, false);
  assert.equal("gymEquipment" in state, false);
  assert.equal("workoutRoutines" in state, false);
  assert.equal("workoutLogs" in state, false);

  // Also test direct export
  const direct = migrateV1ToV2(v1Payload);
  assert.equal(direct.version, 4);
  assert.equal(direct.meals.length, 1);

  const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
  assert.equal(persisted.version, 4);
  assert.equal(persisted.meals.length, 1);
});

test("storage migrates v2 state to v4 cleanly preserving profile, menu, canteen, plans, and meals", () => {
  const v2Payload = {
    version: 2,
    ageConfirmed: true,
    setupDismissed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    profile: {
      weightKg: 68,
      heightCm: 175,
      age: 20,
      sex: "male",
      activity: "walking",
      goal: "maintain",
      diet: "veg"
    },
    menu: {
      uploadedAt: 1700000000000,
      days: [
        {
          day: "monday",
          meals: {
            breakfast: [{ id: "d1", dish: "Poha", type: "veg" }],
            lunch: [],
            snacks: [],
            dinner: []
          }
        }
      ]
    },
    canteen: {
      uploadedAt: 1700000000000,
      items: [{ id: "c1", name: "Boiled Egg", priceRupees: 15, type: "egg" }]
    },
    plansByDate: {
      "2026-12-28": { dateKey: "2026-12-28", totals: { kcal: 2100 } }
    },
    meals: [
      {
        id: "meal-2",
        mealType: "breakfast",
        timestamp: new Date(2026, 11, 28, 8, 30).getTime(),
        dayKey: "2026-12-28",
        items: [{ id: "i2", item: "Poha", kcal: 250, protein: 5 }]
      }
    ]
  };

  const backend = makeMemoryBackend({ [STORAGE_KEY]: JSON.stringify(v2Payload) });
  const storage = createStorage(backend);
  const { state, error } = storage.loadState();

  assert.equal(error, null);
  assert.equal(state.version, 4);
  assert.equal(state.ageConfirmed, true);
  assert.equal(state.setupDismissed, true);
  assert.equal(state.profile.weightKg, 68);
  assert.equal(state.menu.days.length, 1);
  assert.equal(state.canteen.items.length, 1);
  assert.equal(state.plansByDate["2026-12-28"].totals.kcal, 2100);
  assert.equal(state.meals.length, 1);
  assert.deepEqual(state.waterByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);
  assert.equal("weightLog" in state, false);
  assert.equal("notesByDate" in state, false);
  assert.equal("gymEquipment" in state, false);
  assert.equal("workoutRoutines" in state, false);
  assert.equal("workoutLogs" in state, false);

  const direct = migrateV2ToV3(v2Payload);
  assert.equal(direct.version, 4);
  assert.equal(direct.profile.diet, "veg");

  const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
  assert.equal(persisted.version, 4);
});

test("storage migrates v3 state to v4 cleanly preserving all v3 fields", () => {
  const v3Payload = {
    version: 3,
    ageConfirmed: true,
    setupDismissed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    profile: {
      weightKg: 70,
      heightCm: 178,
      age: 21,
      sex: "male",
      activity: "sport",
      goal: "gain",
      diet: "egg"
    },
    menu: null,
    canteen: null,
    plansByDate: { "2026-12-28": { dateKey: "2026-12-28" } },
    waterByDate: { "2026-12-28": { ml: 1500, goalMl: 3000 } },
    weightLog: [{ id: "w1", dateKey: "2026-12-28", weightKg: 70, timestamp: 1700000000000 }],
    notesByDate: { "2026-12-28": "Good energy" },
    preferences: { allergies: ["Peanuts"], dislikes: ["Karela"] },
    favourites: [
      {
        id: "fav1",
        name: "Egg Breakfast",
        mealType: "breakfast",
        items: [{ id: "fi1", item: "Boiled Egg", kcal: 155, protein: 13 }],
        createdAt: 1700000000000
      }
    ],
    meals: [
      {
        id: "m1",
        mealType: "breakfast",
        timestamp: 1700000000000,
        dayKey: "2026-12-28",
        items: [{ id: "i1", item: "Boiled Egg", kcal: 155, protein: 13 }]
      }
    ]
  };

  const backend = makeMemoryBackend({ [STORAGE_KEY]: JSON.stringify(v3Payload) });
  const storage = createStorage(backend);
  const { state, error } = storage.loadState();

  assert.equal(error, null);
  assert.equal(state.version, 4);
  assert.equal(state.waterByDate["2026-12-28"].ml, 1500);
  assert.deepEqual(state.preferences.allergies, ["Peanuts"]);
  assert.equal(state.favourites.length, 1);
  assert.equal(state.meals.length, 1);
  assert.equal("weightLog" in state, false);
  assert.equal("notesByDate" in state, false);
  assert.equal("gymEquipment" in state, false);
  assert.equal("workoutRoutines" in state, false);
  assert.equal("workoutLogs" in state, false);

  const direct = migrateV3ToV4(v3Payload);
  assert.equal(direct.version, 4);
  assert.equal(direct.profile.goal, "gain");
  assert.equal("weightLog" in direct, false);
  assert.equal("notesByDate" in direct, false);
});

test("storage loads older v4 state containing removed gym/notes/weightLog fields without error, drops them on save, and preserves all food/water data", () => {
  const oldV4Payload = {
    version: 4,
    ageConfirmed: true,
    setupDismissed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    profile: {
      weightKg: 68,
      heightCm: 175,
      age: 20,
      sex: "male",
      activity: "walking",
      goal: "maintain",
      diet: "veg"
    },
    menu: {
      uploadedAt: 1700000000000,
      days: [
        {
          day: "monday",
          meals: {
            breakfast: [{ id: "d1", dish: "Poha", type: "veg" }],
            lunch: [],
            snacks: [],
            dinner: []
          }
        }
      ]
    },
    canteen: {
      uploadedAt: 1700000000000,
      items: [{ id: "c1", name: "Banana", priceRupees: 10, type: "veg" }]
    },
    plansByDate: {
      "2026-12-28": { dateKey: "2026-12-28", totals: { kcal: 2100 } }
    },
    waterByDate: {
      "2026-12-28": { ml: 1750, goalMl: 2500 }
    },
    preferences: { allergies: ["milk"], dislikes: ["karela"] },
    favourites: [
      {
        id: "fav-1",
        name: "Hostel Breakfast",
        mealType: "breakfast",
        items: [{ id: "fi1", item: "Poha", kcal: 250, protein: 5 }],
        createdAt: 1700000000000
      }
    ],
    mealDraft: {
      id: "draft-1",
      mealType: "lunch",
      dayKey: "2026-12-28",
      source: "photo",
      createdAt: 1700000000000,
      items: [{ id: "di1", item: "Yellow Dal", grams: 150, kcal: 165, protein: 9 }]
    },
    meals: [
      {
        id: "m1",
        mealType: "breakfast",
        timestamp: 1700000000000,
        dayKey: "2026-12-28",
        items: [{ id: "i1", item: "Poha", kcal: 250, protein: 5 }]
      }
    ],
    // Removed fields from older v4 data:
    gymEquipment: [{ id: "eq-1", name: "Dumbbells", category: "free_weights" }],
    workoutRoutines: [{ id: "rt-1", name: "Push", focus: "Chest", estimatedMinutes: 45, exercises: [] }],
    workoutLogs: [{ id: "wl-1", dateKey: "2026-12-28", timestamp: 1700000000000, name: "Push", durationSeconds: 2700, estimatedKcalBurned: 240, exercises: [] }],
    notesByDate: { "2026-12-28": "Tired after class" },
    weightLog: [{ id: "w1", dateKey: "2026-12-28", weightKg: 68, timestamp: 1700000000000 }]
  };

  const backend = makeMemoryBackend({ [STORAGE_KEY]: JSON.stringify(oldV4Payload) });
  const storage = createStorage(backend);
  const { state, error } = storage.loadState();

  assert.equal(error, null);
  assert.equal(state.version, 4);
  // Every surviving food/water/profile field preserved
  assert.equal(state.ageConfirmed, true);
  assert.equal(state.setupDismissed, true);
  assert.equal(state.deviceId, "550e8400-e29b-41d4-a716-446655440000");
  assert.equal(state.profile.weightKg, 68);
  assert.equal(state.menu.days[0].meals.breakfast[0].dish, "Poha");
  assert.equal(state.canteen.items[0].name, "Banana");
  assert.equal(state.plansByDate["2026-12-28"].totals.kcal, 2100);
  assert.equal(state.waterByDate["2026-12-28"].ml, 1750);
  assert.deepEqual(state.preferences, { allergies: ["milk"], dislikes: ["karela"] });
  assert.equal(state.favourites.length, 1);
  assert.equal(state.mealDraft.id, "draft-1");
  assert.equal(state.meals.length, 1);

  // Removed fields dropped cleanly
  for (const removed of ["gymEquipment", "workoutRoutines", "workoutLogs", "notesByDate", "weightLog"]) {
    assert.equal(removed in state, false, `${removed} must be dropped on load`);
  }

  // Next save drops removed fields from persisted JSON too
  const saveRes = storage.saveState(state);
  assert.equal(saveRes.ok, true);
  const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
  for (const removed of ["gymEquipment", "workoutRoutines", "workoutLogs", "notesByDate", "weightLog"]) {
    assert.equal(removed in persisted, false, `${removed} must not be persisted on save`);
  }
  assert.equal(persisted.meals.length, 1);
  assert.equal(persisted.waterByDate["2026-12-28"].ml, 1750);
  assert.equal(persisted.favourites.length, 1);
  assert.equal(persisted.plansByDate["2026-12-28"].totals.kcal, 2100);
  assert.equal(persisted.menu.days.length, 1);
  assert.equal(persisted.canteen.items.length, 1);
  assert.equal(persisted.mealDraft.id, "draft-1");
});

test("storage sanitizes waterByDate, preferences, and favourites", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const manyPrefs = Array.from({ length: 40 }, (_, i) => `  Item ${i}  `);
  manyPrefs.unshift("Peanuts", "peanuts", "  PEANUTS  ", "");

  const res = storage.saveState({
    version: STORAGE_VERSION,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    waterByDate: {
      "2026-12-27": { ml: -100, goalMl: 100 },
      "2026-12-28": { ml: 99999, goalMl: 99999 },
      "2026-12-26": { ml: 1250.6 }
    },
    preferences: {
      allergies: manyPrefs,
      dislikes: ["Bitter gourd", "bitter gourd", "X".repeat(80)]
    },
    favourites: Array.from({ length: 25 }, (_, i) => ({
      id: `fav-${i}`,
      name: `  Hostel Combo ${i} `.padEnd(95, "z"),
      mealType: i % 2 === 0 ? "lunch" : "invalid-type",
      items: [{ id: `fi-${i}`, item: "Yellow Dal", kcal: 150, protein: 8 }],
      createdAt: 1700000000000 + i
    })),
    meals: []
  });

  assert.equal(res.ok, true);
  const saved = res.state;

  // Water clamping & defaults
  assert.deepEqual(saved.waterByDate["2026-12-27"], { ml: 0, goalMl: 500 });
  assert.deepEqual(saved.waterByDate["2026-12-28"], { ml: 10000, goalMl: 6000 });
  assert.deepEqual(saved.waterByDate["2026-12-26"], { ml: 1251, goalMl: 2500 });

  // Preferences dedup, cap 30, length 50
  assert.equal(saved.preferences.allergies.length, 30);
  assert.equal(saved.preferences.allergies[0], "Peanuts");
  assert.equal(saved.preferences.dislikes.length, 2);
  assert.equal(saved.preferences.dislikes[1].length, 50);

  // Favourites cap 20, name cap 80, valid mealType fallback
  assert.equal(saved.favourites.length, 20);
  assert.equal(saved.favourites[0].name.length, 80);
  assert.equal(saved.favourites[1].mealType, "lunch");

  const cleared = storage.clearState();
  assert.deepEqual(cleared.favourites, []);
  assert.deepEqual(cleared.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(cleared.waterByDate, {});
  assert.deepEqual(cleared.meals, []);
});

test("storage survives corrupt JSON and unexpected schema versions", () => {
  const corruptBackend = makeMemoryBackend({ [STORAGE_KEY]: "{bad json!!!" });
  const storage1 = createStorage(corruptBackend);
  const res1 = storage1.loadState();

  assert.equal(res1.error?.code, "CORRUPT_DATA");
  assert.equal(res1.state.version, STORAGE_VERSION);
  assert.deepEqual(res1.state.meals, []);

  const wrongVersionBackend = makeMemoryBackend({
    [STORAGE_KEY]: JSON.stringify({
      version: 99,
      deviceId: "550e8400-e29b-41d4-a716-446655440000",
      meals: []
    })
  });
  const storage2 = createStorage(wrongVersionBackend);
  const res2 = storage2.loadState();

  assert.equal(res2.error?.code, "CORRUPT_DATA");
  assert.equal(res2.state.version, STORAGE_VERSION);
  assert.equal(res2.state.deviceId, "550e8400-e29b-41d4-a716-446655440000");
});

test("storage survives QuotaExceededError with a clear STORAGE_FULL message", () => {
  const fullBackend = {
    getItem: () => null,
    setItem: () => {
      const err = new Error("Quota exceeded");
      err.name = "QuotaExceededError";
      err.code = 22;
      throw err;
    }
  };

  const storage = createStorage(fullBackend);
  const res = storage.saveState({
    version: STORAGE_VERSION,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    meals: []
  });

  assert.equal(res.ok, false);
  assert.equal(res.error?.code, "STORAGE_FULL");
  assert.match(res.error?.message, /full/i);
});

test("storage never persists photos or image data URLs in meals or favourites", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const res = storage.saveState({
    version: STORAGE_VERSION,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    favourites: [
      {
        id: "fav-photo",
        name: "My Lunch",
        mealType: "lunch",
        createdAt: Date.now(),
        items: [
          {
            id: "fi1",
            item: "Rajma",
            kcal: 180,
            protein: 9,
            photo: "secret-fav-photo",
            image: "raw-image",
            imageUrl: "blob:http://localhost/fav",
            dataUrl: "data:image/jpeg;base64,/9j/fav",
            previewUrl: "blob:http://localhost/preview",
            blob: "fake-blob",
            file: "fake-file"
          }
        ]
      }
    ],
    meals: [
      {
        id: "m1",
        mealType: "lunch",
        timestamp: Date.now(),
        items: [
          {
            id: "i1",
            item: "Dal",
            kcal: 150,
            protein: 8,
            photo: "secret-photo",
            imageUrl: "blob:http://localhost/123",
            dataUrl: "data:image/jpeg;base64,/9j/4AAQ",
            customData: "data:image/png;base64,abc"
          }
        ]
      }
    ]
  });

  assert.equal(res.ok, true);
  const savedRaw = backend.getItem(STORAGE_KEY);
  assert.equal(savedRaw.includes("data:image"), false);
  assert.equal(savedRaw.includes("blob:"), false);
  assert.equal(savedRaw.includes("secret-photo"), false);
  assert.equal(savedRaw.includes("secret-fav-photo"), false);
  assert.equal(savedRaw.includes("raw-image"), false);
  assert.equal(savedRaw.includes("fake-blob"), false);
  assert.equal(savedRaw.includes("fake-file"), false);
});

test("getMealsForLogicalDay filters by 5 AM boundary and sorts newest first", () => {
  const may15_0030 = new Date(2026, 4, 15, 0, 30).getTime(); // belongs to May 14
  const may14_2000 = new Date(2026, 4, 14, 20, 0).getTime(); // belongs to May 14
  const may15_0800 = new Date(2026, 4, 15, 8, 0).getTime(); // belongs to May 15

  const meals = [
    { id: "dinner", mealType: "dinner", timestamp: may14_2000, items: [] },
    { id: "late", mealType: "dinner", timestamp: may15_0030, items: [] },
    { id: "breakfast", mealType: "breakfast", timestamp: may15_0800, items: [] }
  ];

  const may14Meals = getMealsForLogicalDay(meals, "2026-05-14");
  assert.deepEqual(
    may14Meals.map((m) => m.id),
    ["late", "dinner"]
  );

  const may15Meals = getMealsForLogicalDay(meals, "2026-05-15");
  assert.deepEqual(
    may15Meals.map((m) => m.id),
    ["breakfast"]
  );
});

test("storage persists sanitized mealDraft, strips photos/URIs, and expires drafts at end of 5 AM food day", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  // Default state has mealDraft: null
  const init = storage.loadState();
  assert.equal(init.state.mealDraft, null);
  assert.equal(getActiveMealDraft(init.state, "2026-12-28"), null);

  const res = storage.saveState({
    ...init.state,
    mealDraft: {
      id: "draft-1",
      mealType: "dinner",
      dayKey: "2026-12-28",
      source: "photo",
      photoUrl: "blob:http://localhost:5173/tray-photo",
      photo: "raw-photo-bytes",
      dataUrl: "data:image/jpeg;base64,/9j/4AAQ",
      createdAt: 1700000000000,
      items: [
        {
          id: "di-1",
          item: "Yellow Dal",
          grams: 150,
          kcal: 165,
          protein: 9,
          photoUrl: "blob:http://localhost/item",
          imageUrl: "data:image/png;base64,abc",
          nestedUri: "data:image/webp;base64,xyz"
        },
        {
          id: "di-zero",
          item: "Curd",
          grams: 0,
          kcal: 0,
          protein: 0
        }
      ]
    }
  });

  assert.equal(res.ok, true);
  const raw = backend.getItem(STORAGE_KEY);
  assert.equal(raw.includes("data:image"), false);
  assert.equal(raw.includes("blob:"), false);
  assert.equal(raw.includes("raw-photo-bytes"), false);
  assert.equal(raw.includes("photoUrl"), false);

  // Only valid non-zero item kept in draft
  assert.ok(res.state.mealDraft);
  assert.equal(res.state.mealDraft.id, "draft-1");
  assert.equal(res.state.mealDraft.mealType, "dinner");
  assert.equal(res.state.mealDraft.dayKey, "2026-12-28");
  assert.equal(res.state.mealDraft.source, "photo");
  assert.equal(res.state.mealDraft.items.length, 1);
  assert.equal(res.state.mealDraft.items[0].item, "Yellow Dal");
  assert.equal(res.state.mealDraft.items[0].nestedUri, undefined);

  // Active on same logical food day
  const active = getActiveMealDraft(res.state, "2026-12-28");
  assert.ok(active);
  assert.equal(active.id, "draft-1");

  // Automatically expired on next logical food day (after 5 AM boundary)
  assert.equal(getActiveMealDraft(res.state, "2026-12-29"), null);

  // Draft never counts in meals / day totals
  assert.deepEqual(getMealsForLogicalDay(res.state.meals, "2026-12-28"), []);

  // Empty items draft sanitizes to null
  const emptyDraftRes = storage.saveState({
    ...res.state,
    mealDraft: {
      id: "draft-empty",
      mealType: "lunch",
      dayKey: "2026-12-28",
      source: "text",
      items: [],
      createdAt: 1700000000000
    }
  });
  assert.equal(emptyDraftRes.state.mealDraft, null);
  assert.equal(getActiveMealDraft(emptyDraftRes.state, "2026-12-28"), null);

  // Migrations preserve null mealDraft cleanly
  assert.equal(migrateV1ToV2({ version: 1, meals: [] }).mealDraft, null);
  assert.equal(migrateV2ToV3({ version: 2, meals: [] }).mealDraft, null);
  assert.equal(migrateV3ToV4({ version: 3, meals: [] }).mealDraft, null);

  // clearState resets mealDraft to null
  const cleared = storage.clearState();
  assert.equal(cleared.mealDraft, null);
});

test("getMealsForLogicalDay uses meal.dayKey before falling back to timestamp (item 15)", () => {
  // Logged on Dec 28 at 2 PM, but explicitly saved for past day Dec 25
  const loggedTodayForPast = {
    id: "past-entry",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 28, 14, 0).getTime(),
    dayKey: "2026-12-25",
    items: [{ id: "i1", item: "Dal" }]
  };
  // Legacy meal missing dayKey falls back to timestamp's logical day
  const legacyNoDayKey = {
    id: "legacy-dec28",
    mealType: "breakfast",
    timestamp: new Date(2026, 11, 28, 9, 0).getTime(),
    items: [{ id: "i2", item: "Poha" }]
  };

  assert.deepEqual(
    getMealsForLogicalDay([loggedTodayForPast, legacyNoDayKey], "2026-12-25").map((m) => m.id),
    ["past-entry"]
  );
  assert.deepEqual(
    getMealsForLogicalDay([loggedTodayForPast, legacyNoDayKey], "2026-12-28").map((m) => m.id),
    ["legacy-dec28"]
  );
});

test("storage sanitizes and preserves skippedMealsByDate across v1-v4 loads and saves", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const init = storage.loadState();
  assert.deepEqual(init.state.skippedMealsByDate, {});
  assert.equal(isMealSkippedForDay(init.state, "2026-12-28", "dinner"), false);

  const saveRes = storage.saveState({
    ...init.state,
    skippedMealsByDate: {
      "2026-12-28": {
        dinner: { reason: "skipped", timestamp: 1700000000000 },
        snacks: { reason: "invalid_reason", timestamp: 1700000000001 },
        not_a_meal: { reason: "skipped", timestamp: 1700000000002 }
      },
      "2026-12-29": {
        lunch: { reason: "mess_closed", timestamp: 1700000000003 }
      },
      "2026-12-30": {}
    }
  });

  assert.equal(saveRes.ok, true);
  assert.deepEqual(saveRes.state.skippedMealsByDate["2026-12-28"], {
    dinner: { reason: "skipped", timestamp: 1700000000000 },
    snacks: { reason: "skipped", timestamp: 1700000000001 }
  });
  assert.deepEqual(saveRes.state.skippedMealsByDate["2026-12-29"], {
    lunch: { reason: "mess_closed", timestamp: 1700000000003 }
  });
  assert.equal("2026-12-30" in saveRes.state.skippedMealsByDate, false);
  assert.equal(isMealSkippedForDay(saveRes.state, "2026-12-28", "dinner"), true);
  assert.equal(isMealSkippedForDay(saveRes.state, "2026-12-29", "lunch"), true);
  assert.equal(isMealSkippedForDay(saveRes.state, "2026-12-28", "breakfast"), false);

  // Reloading preserves skippedMealsByDate
  const reloaded = storage.loadState();
  assert.equal(isMealSkippedForDay(reloaded.state, "2026-12-28", "dinner"), true);
  assert.equal(reloaded.state.skippedMealsByDate["2026-12-29"].lunch.reason, "mess_closed");

  // Older v1-v3 states without skippedMealsByDate migrate cleanly with empty object
  assert.deepEqual(migrateV1ToV2({ version: 1, meals: [] }).skippedMealsByDate, {});
  assert.deepEqual(migrateV2ToV3({ version: 2, meals: [] }).skippedMealsByDate, {});
  assert.deepEqual(migrateV3ToV4({ version: 3, meals: [] }).skippedMealsByDate, {});

  // clearState resets skippedMealsByDate
  const cleared = storage.clearState();
  assert.deepEqual(cleared.skippedMealsByDate, {});
});

test("storage persists weekMacro defaulting to protein and keeps missing carbs/fat null", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const init = storage.loadState();
  assert.equal(init.state.weekMacro, "protein");

  const saved = storage.saveState({
    ...init.state,
    weekMacro: "fat",
    meals: [
      {
        id: "old-meal",
        mealType: "lunch",
        timestamp: 1700000000000,
        dayKey: "2026-12-28",
        items: [{ id: "old-item", item: "Mystery dish", kcal: 200, protein: 8 }]
      }
    ],
    rememberedProducts: [
      {
        id: "pkt-1",
        name: "Test Chips",
        displayName: "Test Chips",
        per100g: { kcal: 530, protein: 6.5, carbs: null, fat: null },
        missingMacros: ["carbs", "fat"]
      }
    ]
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.state.weekMacro, "fat");
  assert.equal("carbs" in saved.state.meals[0].items[0], false);
  assert.equal("fat" in saved.state.meals[0].items[0], false);
  assert.equal(saved.state.rememberedProducts[0].per100g.carbs, null);
  assert.equal(saved.state.rememberedProducts[0].per100g.fat, null);
  assert.deepEqual(saved.state.rememberedProducts[0].missingMacros, ["carbs", "fat"]);

  const bad = storage.saveState({ ...saved.state, weekMacro: "sugar" });
  assert.equal(bad.state.weekMacro, "protein");

  const reloaded = storage.loadState();
  assert.equal(reloaded.state.weekMacro, "protein");

  const cleared = storage.clearState();
  assert.equal(cleared.weekMacro, "protein");
});
