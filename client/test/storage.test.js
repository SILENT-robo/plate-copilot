import test from "node:test";
import assert from "node:assert/strict";
import {
  createStorage,
  getActiveMealDraft,
  getMealsForLogicalDay,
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
  assert.deepEqual(state.weightLog, []);
  assert.deepEqual(state.notesByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);
  assert.deepEqual(state.gymEquipment, []);
  assert.deepEqual(state.workoutRoutines, []);
  assert.deepEqual(state.workoutLogs, []);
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
  assert.deepEqual(state.weightLog, []);
  assert.deepEqual(state.notesByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);
  assert.deepEqual(state.gymEquipment, []);
  assert.deepEqual(state.workoutRoutines, []);
  assert.deepEqual(state.workoutLogs, []);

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
  assert.deepEqual(state.weightLog, []);
  assert.deepEqual(state.notesByDate, {});
  assert.deepEqual(state.preferences, { allergies: [], dislikes: [] });
  assert.deepEqual(state.favourites, []);
  assert.deepEqual(state.gymEquipment, []);
  assert.deepEqual(state.workoutRoutines, []);
  assert.deepEqual(state.workoutLogs, []);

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
  assert.equal(state.weightLog.length, 1);
  assert.equal(state.notesByDate["2026-12-28"], "Good energy");
  assert.deepEqual(state.preferences.allergies, ["Peanuts"]);
  assert.equal(state.favourites.length, 1);
  assert.equal(state.meals.length, 1);
  assert.deepEqual(state.gymEquipment, []);
  assert.deepEqual(state.workoutRoutines, []);
  assert.deepEqual(state.workoutLogs, []);

  const direct = migrateV3ToV4(v3Payload);
  assert.equal(direct.version, 4);
  assert.equal(direct.profile.goal, "gain");
});

test("storage sanitizes gymEquipment, workoutRoutines, and workoutLogs and strips photos/URIs", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const equipmentInput = Array.from({ length: 70 }, (_, i) => ({
    id: `eq-${i}`,
    name: `  Dumbbells ${i} `.padEnd(95, "x"),
    category: i % 2 === 0 ? "free_weights" : "unknown_cat",
    quantity: i === 0 ? 0 : i === 1 ? 2.6 : null,
    notes: `  Note ${i} `.padEnd(140, "n"),
    photo: "secret-photo"
  }));
  equipmentInput.unshift({
    id: "eq-bad-uri",
    name: "data:image/png;base64,abc",
    category: "free_weights"
  });

  const routinesInput = Array.from({ length: 35 }, (_, i) => ({
    id: `rt-${i}`,
    name: `  Routine ${i} `.padEnd(95, "r"),
    focus: `  Focus ${i} `.padEnd(95, "f"),
    estimatedMinutes: i === 0 ? 1 : i === 1 ? 999 : 45,
    exercises: Array.from({ length: 25 }, (_, j) => ({
      id: `ex-${j}`,
      name: `Exercise ${j}`,
      sets: 3,
      reps: 10,
      imageUrl: "blob:http://localhost/x",
      note: j === 0 ? "data:image/jpeg;base64,xyz" : "Clean form"
    }))
  }));

  const logsInput = Array.from({ length: 375 }, (_, i) => ({
    id: `wl-${i}`,
    dateKey: "2026-12-28",
    timestamp: 1700000000000 + i,
    name: `  Session ${i} `.padEnd(95, "s"),
    durationSeconds: i === 0 ? -50 : i === 1 ? 99999 : 1800,
    estimatedKcalBurned: i === 0 ? -20 : i === 1 ? 9999 : 250,
    exercises: Array.from({ length: 30 }, (_, j) => ({
      id: `lex-${j}`,
      name: `Move ${j}`,
      previewUrl: "blob:http://localhost/frame",
      dataUrl: "data:image/png;base64,secret"
    }))
  }));

  const res = storage.saveState({
    version: STORAGE_VERSION,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    gymEquipment: equipmentInput,
    workoutRoutines: routinesInput,
    workoutLogs: logsInput,
    meals: []
  });

  assert.equal(res.ok, true);
  const saved = res.state;
  const raw = backend.getItem(STORAGE_KEY);
  assert.equal(raw.includes("data:image"), false);
  assert.equal(raw.includes("blob:"), false);
  assert.equal(raw.includes("secret-photo"), false);

  // gymEquipment caps and validation
  assert.equal(saved.gymEquipment.length, 60);
  assert.equal(saved.gymEquipment[0].name.length, 80);
  assert.equal(saved.gymEquipment[0].category, "free_weights");
  assert.equal(saved.gymEquipment[0].quantity, null);
  assert.equal(saved.gymEquipment[0].notes.length, 120);
  assert.equal(saved.gymEquipment[1].category, "other");
  assert.equal(saved.gymEquipment[1].quantity, 3);

  // workoutRoutines caps and validation
  assert.equal(saved.workoutRoutines.length, 30);
  assert.equal(saved.workoutRoutines[0].name.length, 80);
  assert.equal(saved.workoutRoutines[0].focus.length, 80);
  assert.equal(saved.workoutRoutines[0].estimatedMinutes, 5);
  assert.equal(saved.workoutRoutines[1].estimatedMinutes, 240);
  assert.equal(saved.workoutRoutines[0].exercises.length, 20);
  assert.equal(saved.workoutRoutines[0].exercises[0].note, undefined);

  // workoutLogs caps and validation
  assert.equal(saved.workoutLogs.length, 365);
  assert.equal(saved.workoutLogs[0].name.length, 80);
  assert.equal(saved.workoutLogs[0].durationSeconds, 0);
  assert.equal(saved.workoutLogs[0].estimatedKcalBurned, 0);
  assert.equal(saved.workoutLogs[1].durationSeconds, 18000);
  assert.equal(saved.workoutLogs[1].estimatedKcalBurned, 5000);
  assert.equal(saved.workoutLogs[0].exercises.length, 25);

  const cleared = storage.clearState();
  assert.deepEqual(cleared.gymEquipment, []);
  assert.deepEqual(cleared.workoutRoutines, []);
  assert.deepEqual(cleared.workoutLogs, []);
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
