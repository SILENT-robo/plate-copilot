import test from "node:test";
import assert from "node:assert/strict";
import {
  downmixToMono,
  encodeAudioChunksToWav,
  encodePcm16MonoWav,
  MAX_AUDIO_BYTES,
  resampleLinear,
  TARGET_SAMPLE_RATE
} from "../src/lib/audioRecorder.js";
import { describeMeal, DescribeError } from "../src/lib/describeClient.js";
import { filterMenuForDiet } from "../src/lib/dietFilter.js";
import {
  buildMealItemsFromResolveResponse,
  resolveFoods,
  ResolveFoodsError
} from "../src/lib/foodsResolveClient.js";
import { calculateMealTotals, formatUncountedNotice } from "../src/lib/nutrition.js";
import {
  ALLERGY_SAFETY_NOTICE,
  buildAteAsPlannedMeal,
  buildMealFromPlan,
  canUseAteAsPlanned,
  checkAllergyMatches,
  cloneMealForDay,
  COMMON_ALLERGENS,
  computeNextBestBite,
  countMealsOfTypeForDay,
  createTapLock,
  findLastLoggedMealOfType,
  findSameAsLastTimeCandidate,
  findSameAsYesterdayCandidate,
  formatFirstTwoDishes,
  formatMealLoggedStatus,
  formatSkippedMealLabel,
  getMealOccurrenceNumber,
  getNextPlannedMealForQuickLog
} from "../src/lib/quickLog.js";

test("COMMON_ALLERGENS and ALLERGY_SAFETY_NOTICE are defined", () => {
  assert.equal(COMMON_ALLERGENS.length, 7);
  assert.match(ALLERGY_SAFETY_NOTICE, /cannot guarantee/i);
});

test("checkAllergyMatches matches Indian allergen aliases and custom terms without duplicates", () => {
  assert.deepEqual(checkAllergyMatches("Paneer Butter Masala", ["dairy", "Dairy"]), ["Dairy"]);
  assert.deepEqual(checkAllergyMatches("Whole Wheat Chapati", ["gluten"]), ["Gluten / Wheat"]);
  assert.deepEqual(checkAllergyMatches("Anda Bhurji", ["egg"]), ["Egg"]);
  assert.deepEqual(checkAllergyMatches("Kaju Katli", ["nuts"]), ["Tree nuts"]);
  assert.deepEqual(checkAllergyMatches("Moongfali Chutney", ["peanuts"]), ["Peanuts"]);
  assert.deepEqual(checkAllergyMatches("Soya Chunks Curry", ["soy"]), ["Soy"]);
  assert.deepEqual(checkAllergyMatches("Machli Curry", ["fish"]), ["Fish / Seafood"]);
  assert.deepEqual(checkAllergyMatches("Brinjal Fry", ["brinjal"]), ["brinjal"]);
  assert.deepEqual(checkAllergyMatches("Steamed Rice", ["dairy", "gluten"]), []);
});

test("filterMenuForDiet filters disliked items backward-compatibly", () => {
  const menuDay = {
    day: "monday",
    meals: {
      breakfast: [
        { dish: "Poha", type: "veg" },
        { dish: "Upma", type: "veg" }
      ],
      lunch: [
        { dish: "Karela Sabzi", type: "veg" },
        { dish: "Mystery Curry", type: "unknown" }
      ],
      snacks: [{ dish: "Egg Roll", type: "egg" }],
      dinner: [{ dish: "Yellow Dal", type: "veg" }]
    }
  };
  const canteenItems = [
    { name: "Karela Juice", priceRupees: 25, type: "veg" },
    { name: "Boiled Egg", priceRupees: 15, type: "egg" }
  ];

  const withoutDislikes = filterMenuForDiet(menuDay, canteenItems, "veg");
  assert.equal(withoutDislikes.excludedUnknownCount, 1);
  assert.equal(withoutDislikes.excludedDislikeCount, 0);
  assert.deepEqual(withoutDislikes.meals.lunch, ["Karela Sabzi"]);

  const withDislikes = filterMenuForDiet(menuDay, canteenItems, "veg", ["karela", "upma"]);
  assert.equal(withDislikes.excludedUnknownCount, 1);
  assert.equal(withDislikes.excludedDislikeCount, 3);
  assert.deepEqual(withDislikes.meals.breakfast, ["Poha"]);
  assert.deepEqual(withDislikes.meals.lunch, []);
  assert.deepEqual(withDislikes.canteenItems, []);
});

test("buildMealFromPlan creates ready-to-save meal record including matching canteenAddOns", () => {
  const plan = {
    meals: {
      breakfast: [
        {
          dish: "Poha",
          quantity: 1.5,
          unit: "katori",
          grams: 225,
          kcal: 315,
          protein: 6.8,
          carbs: 56.3,
          fat: 7.2,
          per100g: { kcal: 140, protein: 3, carbs: 25, fat: 3.2 },
          nutritionSource: "typical-value"
        }
      ],
      lunch: [],
      snacks: [],
      dinner: []
    },
    canteenAddOns: [
      {
        name: "Boiled Egg",
        meal: "breakfast",
        quantity: 2,
        unit: "pieces",
        grams: 100,
        kcal: 155,
        protein: 13,
        carbs: 1.1,
        fat: 10.6,
        per100g: { kcal: 155, protein: 13, carbs: 1.1, fat: 10.6 },
        priceRupees: 15,
        nutritionSource: "typical-value"
      },
      {
        name: "Banana Shake",
        meal: "snacks",
        quantity: 1,
        unit: "glass",
        grams: 250,
        kcal: 220,
        protein: 6,
        carbs: 38,
        fat: 5
      }
    ]
  };

  const now = new Date(2026, 11, 28, 9, 0);
  const meal = buildMealFromPlan(plan, "breakfast", now);
  assert.ok(meal);
  assert.equal(meal.mealType, "breakfast");
  assert.equal(meal.dayKey, "2026-12-28");
  assert.equal(meal.items.length, 2);
  assert.equal(meal.items[0].item, "Poha");
  assert.equal(meal.items[1].item, "Boiled Egg");
  assert.notEqual(meal.items[0].id, meal.items[1].id);

  assert.equal(buildMealFromPlan(plan, "lunch", now), null);
});

test("findLastLoggedMealOfType prefers another day and cloneMealForDay creates fresh UUIDs", () => {
  const todayMeal = {
    id: "today-lunch",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
    dayKey: "2026-12-28",
    items: [{ id: "old-1", item: "Chole", kcal: 240, protein: 10 }]
  };
  const yesterdayMeal = {
    id: "yest-lunch",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 27, 13, 0).getTime(),
    dayKey: "2026-12-27",
    items: [{ id: "old-2", item: "Rajma", kcal: 220, protein: 11, per100g: { kcal: 110, protein: 5.5 } }]
  };

  const found = findLastLoggedMealOfType([todayMeal, yesterdayMeal], "lunch", "2026-12-28");
  assert.equal(found.id, "yest-lunch");

  const fallback = findLastLoggedMealOfType([todayMeal], "lunch", "2026-12-28");
  assert.equal(fallback.id, "today-lunch");

  assert.equal(findLastLoggedMealOfType([todayMeal], "dinner", "2026-12-28"), null);

  const cloned = cloneMealForDay(found, "dinner", new Date(2026, 11, 28, 20, 0));
  assert.equal(cloned.mealType, "dinner");
  assert.equal(cloned.dayKey, "2026-12-28");
  assert.notEqual(cloned.id, found.id);
  assert.notEqual(cloned.items[0].id, found.items[0].id);
  assert.equal(cloned.items[0].item, "Rajma");
});

test("computeNextBestBite prioritizes allergy-safe planned protein items and never invents nutrition", () => {
  const todayPlan = {
    meals: {
      dinner: [
        {
          dish: "Paneer Bhurji",
          quantity: 1,
          unit: "katori",
          grams: 150,
          kcal: 280,
          protein: 20
        },
        {
          dish: "Steamed Rice",
          quantity: 1,
          unit: "katori",
          grams: 150,
          kcal: 195,
          protein: 4
        }
      ]
    },
    canteenAddOns: [
      {
        name: "Boiled Egg",
        meal: "snacks",
        quantity: 2,
        unit: "pieces",
        grams: 100,
        kcal: 155,
        protein: 13,
        priceRupees: 15
      }
    ]
  };

  // Already met target -> returns null
  assert.equal(
    computeNextBestBite({
      todayPlan,
      dayMeals: [{ mealType: "lunch", items: [{ item: "Big Meal", kcal: 2150, protein: 88 }] }],
      targets: { kcal: 2200, protein: 90 }
    }),
    null
  );

  // Dairy allergy should deprioritize Paneer Bhurji in favor of Boiled Egg (higher protein density & safe)
  const bite = computeNextBestBite({
    todayPlan,
    dayMeals: [{ mealType: "breakfast", items: [{ item: "Poha", kcal: 300, protein: 6 }] }],
    targets: { kcal: 2000, protein: 80 },
    diet: "egg",
    preferences: { allergies: ["dairy"], dislikes: [] }
  });
  assert.ok(bite);
  assert.equal(bite.dish, "Boiled Egg");
  assert.equal(bite.isCanteen, true);
  assert.equal(bite.priceRupees, 15);
  assert.deepEqual(bite.allergyMatches, []);
  assert.equal(bite.kcal, 155);
  assert.equal(bite.protein, 13);

  // Unplanned dish must have null kcal/protein (never invented)
  const unplanned = computeNextBestBite({
    todayPlan: null,
    dayMeals: [],
    menuDay: { meals: { dinner: [{ dish: "Mixed Dal", type: "veg" }] } },
    canteenItems: [{ name: "Sprouts Chaat", priceRupees: 30, type: "veg" }],
    targets: { kcal: 2000, protein: 75 },
    diet: "veg",
    preferences: { allergies: [], dislikes: [] }
  });
  assert.ok(unplanned);
  assert.equal(unplanned.dish, "Sprouts Chaat");
  assert.equal(unplanned.kcal, null);
  assert.equal(unplanned.protein, null);
  assert.equal(unplanned.itemPayload.kcal, null);
  assert.equal(unplanned.itemPayload.protein, null);
});

test("A.2 Same as last time prefers same weekday first and formats first two dishes", () => {
  // 2026-12-28 is Monday; 2026-12-21 is previous Monday; 2026-12-27 is Sunday
  const todayLunch = {
    id: "mon-today",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
    dayKey: "2026-12-28",
    items: [{ id: "1", item: "Poha" }]
  };
  const sundayLunch = {
    id: "sun-lunch",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 27, 13, 0).getTime(),
    dayKey: "2026-12-27",
    items: [{ id: "2", item: "Veg Pulao" }, { id: "3", item: "Boondi Raita" }]
  };
  const prevMondayLunch = {
    id: "mon-prev",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 21, 13, 0).getTime(),
    dayKey: "2026-12-21",
    items: [
      { id: "4", item: "yellow dal" },
      { id: "5", item: "steamed rice" },
      { id: "6", item: "chapati" }
    ]
  };

  assert.equal(formatFirstTwoDishes(prevMondayLunch.items), "Yellow dal, Steamed rice");

  const candidate = findSameAsLastTimeCandidate(
    [todayLunch, sundayLunch, prevMondayLunch],
    "lunch",
    "2026-12-28"
  );
  assert.ok(candidate);
  assert.equal(candidate.meal.id, "mon-prev");
  assert.equal(candidate.label, "Yellow dal, Steamed rice");

  // Also check findLastLoggedMealOfType prefers same weekday
  const found = findLastLoggedMealOfType(
    [todayLunch, sundayLunch, prevMondayLunch],
    "lunch",
    "2026-12-28"
  );
  assert.equal(found.id, "mon-prev");

  // Falls back to latest previous day when no same-weekday match exists
  const fallbackPrev = findSameAsLastTimeCandidate([todayLunch, sundayLunch], "lunch", "2026-12-28");
  assert.equal(fallbackPrev.meal.id, "sun-lunch");
  assert.equal(fallbackPrev.label, "Veg Pulao, Boondi Raita");

  // Never picks today's own meal when no previous day exists
  assert.equal(findSameAsLastTimeCandidate([todayLunch], "lunch", "2026-12-28"), null);
});

test("A.1 Ate as planned is available only when planned meal is not yet logged today", () => {
  const plan = {
    meals: {
      breakfast: [{ dish: "Poha", quantity: 1.5, unit: "katori", grams: 225, kcal: 315, protein: 6.8 }],
      lunch: [{ dish: "Yellow Dal", quantity: 1, unit: "katori", grams: 150, kcal: 165, protein: 9.8 }],
      snacks: [],
      dinner: []
    },
    canteenAddOns: []
  };

  const now = new Date(2026, 11, 28, 9, 30);
  assert.equal(canUseAteAsPlanned(plan, [], "breakfast", now), true);
  assert.equal(getNextPlannedMealForQuickLog(plan, [], now).mealType, "breakfast");

  const built = buildAteAsPlannedMeal(plan, [], "breakfast", now);
  assert.ok(built);
  assert.equal(built.mealType, "breakfast");
  assert.equal(built.items[0].item, "Poha");

  // Once breakfast is logged, Ate as planned for breakfast is unavailable and next planned is lunch
  const loggedBreakfast = [{ id: "b1", mealType: "breakfast", timestamp: now.getTime(), items: [{ id: "i1", item: "Poha" }] }];
  assert.equal(canUseAteAsPlanned(plan, loggedBreakfast, "breakfast", now), false);
  assert.equal(buildAteAsPlannedMeal(plan, loggedBreakfast, "breakfast", now), null);
  assert.equal(getNextPlannedMealForQuickLog(plan, loggedBreakfast, now).mealType, "lunch");

  // Once lunch is also logged, no next planned meal remains
  const loggedBoth = [...loggedBreakfast, { id: "l1", mealType: "lunch", timestamp: now.getTime(), items: [{ id: "i2", item: "Dal" }] }];
  assert.equal(canUseAteAsPlanned(plan, loggedBoth, undefined, now), false);
  assert.equal(getNextPlannedMealForQuickLog(plan, loggedBoth, now), null);
});

test("0.5 Second lunch logged status and occurrence helpers", () => {
  const dayKey = "2026-12-28";
  const lunch1 = { id: "l1", mealType: "lunch", timestamp: new Date(2026, 11, 28, 12, 30).getTime(), dayKey };
  const lunch2 = { id: "l2", mealType: "lunch", timestamp: new Date(2026, 11, 28, 14, 15).getTime(), dayKey };
  const dinner1 = { id: "d1", mealType: "dinner", timestamp: new Date(2026, 11, 28, 20, 0).getTime(), dayKey };

  assert.equal(countMealsOfTypeForDay([lunch1, lunch2, dinner1], "lunch", dayKey), 2);
  assert.equal(formatMealLoggedStatus("lunch", 1), "Lunch logged");
  assert.equal(formatMealLoggedStatus("lunch", 2), "Second lunch logged");
  assert.equal(formatMealLoggedStatus("lunch", 3), "Third lunch logged");
  assert.equal(getMealOccurrenceNumber([lunch2, lunch1, dinner1], lunch1), 1);
  assert.equal(getMealOccurrenceNumber([lunch2, lunch1, dinner1], lunch2), 2);
});

test("A.3 foodsResolveClient resolves matched typical-value and unmatched null nutrition", async () => {
  assert.deepEqual(await resolveFoods([], { fetchImpl: async () => { throw new Error("should not run"); } }), { items: [] });

  let capturedBody = null;
  const fakeFetch = async (url, options) => {
    assert.equal(url, "/api/foods/resolve");
    assert.equal(options.method, "POST");
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        items: [
          {
            name: "Yellow Dal",
            matched: true,
            dish: "Yellow Dal",
            per100g: { kcal: 110, protein: 6.5, carbs: 14, fat: 3 },
            defaultUnit: "katori",
            defaultGrams: 150,
            nutritionSource: "typical-value",
            allergens: []
          },
          {
            name: "Hostel Mystery Curry",
            matched: false,
            dish: null,
            per100g: null,
            defaultUnit: "katori",
            defaultGrams: 150,
            nutritionSource: null,
            allergens: []
          }
        ]
      })
    };
  };

  const resolved = await resolveFoods(["  Yellow Dal ", "yellow dal", "Hostel Mystery Curry"], {
    fetchImpl: fakeFetch
  });
  assert.deepEqual(capturedBody, { names: ["Yellow Dal", "Hostel Mystery Curry"] });

  const items = buildMealItemsFromResolveResponse(
    [
      { name: "Yellow Dal", quantity: 1.5, unit: "katori" },
      { name: "Hostel Mystery Curry", quantity: 1, unit: "serving" }
    ],
    resolved
  );

  assert.equal(items.length, 2);
  assert.equal(items[0].item, "Yellow Dal");
  assert.equal(items[0].grams, 225);
  assert.equal(items[0].kcal, 248);
  assert.equal(items[0].protein, 14.6);
  assert.equal(items[0].nutritionSource, "typical-value");

  // Unmatched item strictly has null macros and counts as "not counted"
  assert.equal(items[1].item, "Hostel Mystery Curry");
  assert.equal(items[1].kcal, null);
  assert.equal(items[1].protein, null);
  assert.equal(items[1].carbs, null);
  assert.equal(items[1].fat, null);

  const totals = calculateMealTotals(items);
  assert.equal(totals.kcal, 248);
  assert.equal(totals.uncountedCount, 1);
  assert.equal(formatUncountedNotice(totals.uncountedCount), "1 item not counted");

  await assert.rejects(
    () =>
      resolveFoods(["Dal"], {
        fetchImpl: async () => ({
          ok: false,
          status: 429,
          json: async () => ({ error: { code: "RATE_LIMIT_MINUTE", message: "Slow down" } })
        })
      }),
    (err) => err instanceof ResolveFoodsError && err.code === "RATE_LIMIT_MINUTE" && err.status === 429
  );
});

test("A.4 describeClient sends text or WAV audio strictly without profile/allergy leaks", async () => {
  await assert.rejects(
    () => describeMeal({ text: "   ", fetchImpl: async () => { throw new Error("should not run"); } }),
    (err) => err instanceof DescribeError && err.code === "EMPTY_TEXT"
  );

  let textBody = null;
  let textHeaders = null;
  const textResult = await describeMeal({
    text: "2 roti, dal aur dahi",
    hints: ["Yellow Dal", "Chapati"],
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    weightKg: 70,
    allergies: ["milk"],
    fetchImpl: async (url, opts) => {
      assert.equal(url, "/api/describe");
      textHeaders = opts.headers;
      textBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [{ item: "Chapati", count: 2, grams: 60, kcal: 180, protein: 6 }],
          totals: { kcal: 180, protein: 6, carbs: 32, fat: 3 }
        })
      };
    }
  });
  assert.equal(textHeaders["X-Device-Id"], "550e8400-e29b-41d4-a716-446655440000");
  assert.deepEqual(Object.keys(textBody).sort(), ["hints", "text"]);
  assert.equal(textResult.items.length, 1);

  // Audio WAV encoding + FormData upload
  const stereoLeft = new Float32Array(4800).fill(0.25); // 0.1s at 48 kHz
  const stereoRight = new Float32Array(4800).fill(-0.25);
  const mono = downmixToMono([stereoLeft, stereoRight]);
  const resampled = resampleLinear(mono, 48000, TARGET_SAMPLE_RATE);
  assert.equal(resampled.length, 1600);

  const wavBytes = encodePcm16MonoWav(resampled, TARGET_SAMPLE_RATE);
  assert.equal(String.fromCharCode(...wavBytes.slice(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...wavBytes.slice(8, 12)), "WAVE");
  const view = new DataView(wavBytes.buffer);
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 16000); // 16 kHz
  assert.equal(view.getUint16(34, true), 16); // 16-bit

  const encoded = encodeAudioChunksToWav([new Float32Array(16000).fill(0.1)], 16000);
  assert.equal(encoded.sampleRate, 16000);
  assert.ok(encoded.wavBytes.byteLength <= MAX_AUDIO_BYTES);

  let audioForm = null;
  const audioRes = await describeMeal({
    audioBlob: encoded.blob,
    hints: ["Curd"],
    fetchImpl: async (url, opts) => {
      assert.equal(url, "/api/describe");
      audioForm = opts.body;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [{ item: "Curd", count: 1, grams: 150, kcal: 90, protein: 5 }],
          totals: { kcal: 90, protein: 5, carbs: 6, fat: 5 }
        })
      };
    }
  });
  assert.ok(audioForm instanceof FormData);
  assert.ok(audioForm.get("audio"));
  assert.equal(audioForm.get("hints"), JSON.stringify(["Curd"]));
  assert.equal(audioRes.items[0].item, "Curd");

  // Reject oversized audio without calling fetch
  const oversizedFakeBlob = { size: MAX_AUDIO_BYTES + 1 };
  await assert.rejects(
    () => describeMeal({ audioBlob: oversizedFakeBlob, fetchImpl: async () => { throw new Error("should not run"); } }),
    (err) => err instanceof DescribeError && err.code === "FILE_TOO_LARGE"
  );
});

test("createTapLock prevents rapid double taps and concurrent in-flight runs", async () => {
  let fakeTime = 1000;
  const lock = createTapLock({ cooldownMs: 500, now: () => fakeTime });

  let syncCalls = 0;
  const r1 = lock.run(() => {
    syncCalls += 1;
    return "first";
  });
  const r2 = lock.run(() => {
    syncCalls += 1;
    return "second";
  });
  assert.equal(r1.ran, true);
  assert.equal(r1.value, "first");
  assert.equal(r2.ran, false);
  assert.equal(syncCalls, 1);

  fakeTime += 600;
  const r3 = lock.run(() => {
    syncCalls += 1;
    return "third";
  });
  assert.equal(r3.ran, true);
  assert.equal(syncCalls, 2);

  // In-flight async lock even with cooldownMs = 0
  const asyncLock = createTapLock({ cooldownMs: 0 });
  let resolvePending;
  const pendingPromise = new Promise((resolve) => {
    resolvePending = resolve;
  });

  let asyncCalls = 0;
  const a1 = asyncLock.run(async () => {
    asyncCalls += 1;
    await pendingPromise;
    return "done";
  });
  const a2 = asyncLock.run(async () => {
    asyncCalls += 1;
    return "duplicate";
  });

  assert.equal(a1.ran, true);
  assert.equal(a2.ran, false);
  assert.equal(asyncCalls, 1);
  assert.equal(asyncLock.isLocked(), true);

  resolvePending();
  assert.equal(await a1.promise, "done");
  assert.equal(asyncLock.isLocked(), false);

  const a3 = asyncLock.run(async () => {
    asyncCalls += 1;
    return "next";
  });
  assert.equal(a3.ran, true);
  assert.equal(await a3.promise, "next");
  assert.equal(asyncCalls, 2);
});

test("Point 2 guard: Ate as planned filters allergens, unknown ingredients, and dislikes, and hides when nothing is left", () => {
  const stalePlan = {
    dateKey: "2026-12-28",
    meals: {
      breakfast: [{ dish: "Hostel Mystery Bowl", quantity: 1, unit: "katori", grams: 150, kcal: 200, protein: 5 }],
      lunch: [{ dish: "Karela Sabzi", quantity: 1, unit: "katori", grams: 150, kcal: 120, protein: 3 }],
      snacks: [],
      dinner: [
        { dish: "Chapati", quantity: 2, unit: "pieces", grams: 60, kcal: 180, protein: 6 },
        { dish: "Paneer Curry", quantity: 1, unit: "katori", grams: 150, kcal: 300, protein: 12 },
        { dish: "Dal Makhani", quantity: 1, unit: "katori", grams: 150, kcal: 225, protein: 8 }
      ]
    },
    canteenAddOns: [
      { name: "Milk", meal: "dinner", quantity: 1, unit: "cup", grams: 150, kcal: 93, protein: 5 }
    ]
  };
  const now = new Date(2026, 11, 28, 20, 0);
  const filterOpts = {
    allergies: ["milk"],
    dislikes: ["karela"],
    diet: "veg"
  };

  // Dinner still has Chapati -> Ate as planned is available, and logs ONLY Chapati
  assert.equal(canUseAteAsPlanned(stalePlan, [], "dinner", now, filterOpts), true);
  const loggedDinner = buildAteAsPlannedMeal(stalePlan, [], "dinner", now, filterOpts);
  assert.ok(loggedDinner);
  assert.deepEqual(
    loggedDinner.items.map((it) => it.item),
    ["Chapati"]
  );

  // Breakfast only has unknown-ingredient dish for allergic user -> Ate as planned NOT shown
  assert.equal(canUseAteAsPlanned(stalePlan, [], "breakfast", now, filterOpts), false);
  assert.equal(buildAteAsPlannedMeal(stalePlan, [], "breakfast", now, filterOpts), null);

  // Lunch only has disliked dish -> Ate as planned NOT shown
  assert.equal(canUseAteAsPlanned(stalePlan, [], "lunch", now, filterOpts), false);

  // If dinner only had Paneer Curry + Dal Makhani, nothing is left -> Ate as planned NOT shown
  const milkOnlyDinnerPlan = {
    ...stalePlan,
    meals: {
      ...stalePlan.meals,
      dinner: [
        { dish: "Paneer Curry", quantity: 1, unit: "katori", grams: 150, kcal: 300, protein: 12 },
        { dish: "Dal Makhani", quantity: 1, unit: "katori", grams: 150, kcal: 225, protein: 8 }
      ]
    }
  };
  assert.equal(canUseAteAsPlanned(milkOnlyDinnerPlan, [], "dinner", now, filterOpts), false);
  assert.equal(buildAteAsPlannedMeal(milkOnlyDinnerPlan, [], "dinner", now, filterOpts), null);
});

test("findSameAsYesterdayCandidate checks yesterday first, then -2..-7 with weekday label, using dayKey (item 32)", () => {
  // targetDayKey is Mon 2026-12-28 -> yesterday is Sun 2026-12-27
  const yesterdayMeal = {
    id: "yest-lunch",
    mealType: "lunch",
    // timestamp is actually Dec 28, dayKey is Dec 27 -> MUST use dayKey!
    timestamp: new Date(2026, 11, 28, 13, 0).getTime(),
    dayKey: "2026-12-27",
    items: [{ id: "1", item: "Rajma" }]
  };
  const tuesdayMeal = {
    id: "tue-lunch",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 22, 13, 0).getTime(),
    dayKey: "2026-12-22", // Tuesday (-6 days)
    items: [{ id: "2", item: "Chole" }]
  };
  const tooOldMeal = {
    id: "old-lunch",
    mealType: "lunch",
    timestamp: new Date(2026, 11, 20, 13, 0).getTime(),
    dayKey: "2026-12-20", // -8 days
    items: [{ id: "3", item: "Kadhi" }]
  };

  const fromYesterday = findSameAsYesterdayCandidate(
    [yesterdayMeal, tuesdayMeal, tooOldMeal],
    "lunch",
    "2026-12-28"
  );
  assert.ok(fromYesterday);
  assert.equal(fromYesterday.meal.id, "yest-lunch");
  assert.equal(fromYesterday.sourceDayKey, "2026-12-27");
  assert.equal(fromYesterday.label, "Same as yesterday");

  // Falls back to -2..-7 with weekday name
  const fromTuesday = findSameAsYesterdayCandidate(
    [tuesdayMeal, tooOldMeal],
    "lunch",
    "2026-12-28"
  );
  assert.ok(fromTuesday);
  assert.equal(fromTuesday.meal.id, "tue-lunch");
  assert.equal(fromTuesday.sourceDayKey, "2026-12-22");
  assert.equal(fromTuesday.label, "Same as Tuesday");

  // Beyond 7 days returns null
  assert.equal(findSameAsYesterdayCandidate([tooOldMeal], "lunch", "2026-12-28"), null);
  assert.equal(findSameAsYesterdayCandidate([], "lunch", "2026-12-28"), null);
});

test("formatSkippedMealLabel formats skipped vs mess_closed (item 31)", () => {
  assert.equal(formatSkippedMealLabel({ reason: "mess_closed" }), "Mess closed");
  assert.equal(formatSkippedMealLabel({ reason: "skipped" }), "Skipped");
  assert.equal(formatSkippedMealLabel({}), "Skipped");
  assert.equal(formatSkippedMealLabel(null), "Skipped");
});
