import test from "node:test";
import assert from "node:assert/strict";
import {
  createStorage,
  getMealsForLogicalDay,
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

test("storage initializes fresh versioned state with valid UUID v4 deviceId", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);
  const { state, error } = storage.loadState();

  assert.equal(error, null);
  assert.equal(state.version, STORAGE_VERSION);
  assert.equal(STORAGE_VERSION, 2);
  assert.equal(state.ageConfirmed, false);
  assert.equal(state.setupDismissed, false);
  assert.equal(state.profile, null);
  assert.equal(state.menu, null);
  assert.equal(state.canteen, null);
  assert.deepEqual(state.plansByDate, {});
  assert.equal(isValidUuidV4(state.deviceId), true);
  assert.deepEqual(state.meals, []);
});

test("storage migrates Phase 1 v1 state to v2 cleanly without losing meals, ageConfirmed, or deviceId", () => {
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
  assert.equal(state.version, 2);
  assert.equal(state.ageConfirmed, true);
  assert.equal(state.setupDismissed, false);
  assert.equal(state.deviceId, "550e8400-e29b-41d4-a716-446655440000");
  assert.equal(state.meals.length, 1);
  assert.equal(state.meals[0].items[0].item, "Chapati");
  assert.equal(state.profile, null);
  assert.deepEqual(state.plansByDate, {});

  const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
  assert.equal(persisted.version, 2);
  assert.equal(persisted.meals.length, 1);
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

test("storage never persists photos or image data URLs", () => {
  const backend = makeMemoryBackend();
  const storage = createStorage(backend);

  const res = storage.saveState({
    version: STORAGE_VERSION,
    ageConfirmed: true,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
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
