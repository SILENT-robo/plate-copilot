import test from "node:test";
import assert from "node:assert/strict";
import {
  createStorage,
  getMealsForLogicalDay,
  migrateV1ToV2,
  migrateV2ToV3,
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

test("storage initializes fresh v3 state with valid UUID v4 deviceId", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);
  const { state, error } = storage.loadState();

  assert.equal(error, null);
  assert.equal(state.version, STORAGE_VERSION);
  assert.equal(STORAGE_VERSION, 3);
  assert.equal(state.ageConfirmed, false);
  assert.equal(state.setupDismissed, false);
  assert.equal(state.profile, null);
  assert.equal(state.menu, null);
  assert.equal(state.canteen, null);
  assert.deepEqual(state.plansByDate, {});
  assert.deepEqual(state.waterByDate, {});
  assert.deepEqual(state.weightLog, []);
  assert.deepEqual(state.notesByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);
  assert.equal(isValidUuidV4(state.deviceId), true);
  assert.deepEqual(state.meals, []);
});

test("storage migrates Phase 1 v1 state directly to v3 cleanly without losing data", () => {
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
  assert.equal(state.version, 3);
  assert.equal(state.ageConfirmed, true);
  assert.equal(state.setupDismissed, false);
  assert.equal(state.deviceId, "550e8400-e29b-41d4-a716-446655440000");
  assert.equal(state.meals.length, 1);
  assert.equal(state.meals[0].items[0].item, "Chapati");
  assert.deepEqual(state.waterByDate, {});
  assert.deepEqual(state.weightLog, []);
  assert.deepEqual(state.notesByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);

  // Also test direct export
  const direct = migrateV1ToV2(v1Payload);
  assert.equal(direct.version, 3);
  assert.equal(direct.meals.length, 1);

  const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
  assert.equal(persisted.version, 3);
  assert.equal(persisted.meals.length, 1);
});

test("storage migrates v2 state to v3 cleanly preserving profile, menu, canteen, plans, and meals", () => {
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
  assert.equal(state.version, 3);
  assert.equal(state.ageConfirmed, true);
  assert.equal(state.setupDismissed, true);
  assert.equal(state.profile.weightKg, 68);
  assert.equal(state.menu.days.length, 1);
  assert.equal(state.canteen.items.length, 1);
  assert.equal(state.plansByDate["2026-12-28"].totals.kcal, 2100);
  assert.equal(state.meals.length, 1);
  assert.deepEqual(state.waterByDate, {});
  assert.deepEqual(state.weightLog, []);
  assert.deepEqual(state.notesByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);

  const direct = migrateV2ToV3(v2Payload);
  assert.equal(direct.version, 3);
  assert.equal(direct.profile.diet, "veg");

  const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
  assert.equal(persisted.version, 3);
});

test("storage sanitizes waterByDate, weightLog, notesByDate, preferences, and favourites", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const manyWeights = Array.from({ length: 400 }, (_, i) => ({
    id: `w-${i}`,
    dateKey: "2026-12-28",
    weightKg: 65.46,
    timestamp: 1700000000000 + i
  }));
  manyWeights.unshift(
    { id: "bad-low", dateKey: "2026-12-28", weightKg: 10, timestamp: 1700000000000 },
    { id: "bad-high", dateKey: "2026-12-28", weightKg: 400, timestamp: 1700000000000 },
    { id: "bad-nan", dateKey: "2026-12-28", weightKg: Number.NaN, timestamp: 1700000000000 }
  );

  const manyPrefs = Array.from({ length: 40 }, (_, i) => `  Item ${i}  `);
  manyPrefs.unshift("Peanuts", "peanuts", "  PEANUTS  ", "");

  const longNote = "A".repeat(600);
  const res = storage.saveState({
    version: STORAGE_VERSION,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    waterByDate: {
      "2026-12-27": { ml: -100, goalMl: 100 },
      "2026-12-28": { ml: 99999, goalMl: 99999 },
      "2026-12-26": { ml: 1250.6 }
    },
    weightLog: manyWeights,
    notesByDate: {
      "2026-12-28": `  ${longNote}  `,
      "2026-12-27": "   ",
      "2026-12-26": "Felt energetic after mess lunch."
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

  // Weight log filtering, rounding, capping at 365
  assert.equal(saved.weightLog.length, 365);
  assert.equal(saved.weightLog[0].weightKg, 65.5);
  assert.equal(saved.weightLog.some((w) => w.id === "bad-low"), false);

  // Notes trimming & length cap
  assert.equal(saved.notesByDate["2026-12-28"].length, 500);
  assert.equal(saved.notesByDate["2026-12-27"], undefined);
  assert.equal(saved.notesByDate["2026-12-26"], "Felt energetic after mess lunch.");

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

test("storage never persists photos or image data URLs in meals, favourites, or notesByDate", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const res = storage.saveState({
    version: STORAGE_VERSION,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    notesByDate: {
      "2026-12-28": "data:image/png;base64,iVBORw0KGgo=",
      "2026-12-27": "blob:http://localhost:5173/abc-123",
      "2026-12-26": "Normal diary note"
    },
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
  assert.equal(res.state.notesByDate["2026-12-26"], "Normal diary note");
  assert.equal(res.state.notesByDate["2026-12-28"], undefined);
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
