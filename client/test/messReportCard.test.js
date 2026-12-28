import test from "node:test";
import assert from "node:assert/strict";
import { computeMessReportCard } from "../src/lib/messReportCard.js";

test("computeMessReportCard builds 7-day window ending at todayKey with accurate stats", () => {
  // 2026-12-28 is Monday -> 7-day window is Tue 22 Dec .. Mon 28 Dec
  const todayKey = "2026-12-28";
  const meals = [
    {
      id: "m1",
      dayKey: "2026-12-22",
      mealType: "breakfast",
      items: [
        { item: "Chapati", count: 2, grams: 60, gramsPerPiece: 30, protein: 6, kcal: 180 },
        { item: "Banana", count: 1, grams: 110, gramsPerPiece: 110, protein: 1, kcal: 99 }
      ]
    },
    {
      id: "m2",
      dayKey: "2026-12-23",
      mealType: "snacks",
      items: [
        { item: "Samosa", count: 1, grams: 65, gramsPerPiece: 65, protein: 3, kcal: 180 },
        { item: "Yellow Dal", grams: 150, protein: 9, kcal: 165 }
      ]
    },
    {
      id: "m3",
      dayKey: "2026-12-24",
      mealType: "lunch",
      items: [
        { item: "Chapati", count: 3, grams: 90, gramsPerPiece: 30, protein: 9, kcal: 270 },
        { item: "Yellow Dal", grams: 150, protein: 9, kcal: 165 },
        { item: "Banana", count: 2, grams: 220, gramsPerPiece: 110, protein: 2, kcal: 198 }
      ]
    },
    {
      id: "m4",
      dayKey: "2026-12-25",
      mealType: "snacks",
      items: [
        { item: "Bread Pakora", count: 1, grams: 70, gramsPerPiece: 70, protein: 4, kcal: 185 },
        { item: "Dal Tadka", grams: 150, protein: 9, kcal: 165 }
      ]
    },
    {
      id: "m5",
      dayKey: "2026-12-28",
      mealType: "dinner",
      items: [
        { item: "Chapati", count: 4, grams: 120, gramsPerPiece: 30, protein: 12, kcal: 360 },
        { item: "Chicken Curry", grams: 200, protein: 30, kcal: 330 },
        { item: "Yellow Dal", grams: 150, protein: 9, kcal: 165 }
      ]
    }
  ];

  const menu = {
    days: [
      {
        day: "monday",
        meals: {
          lunch: [
            { dish: "Yellow Dal", type: "veg" },
            { dish: "Lauki Sabzi", type: "veg" }
          ]
        }
      }
    ]
  };

  const card = computeMessReportCard({
    meals,
    menu,
    targets: { kcal: 2000, protein: 50 },
    profile: { diet: "nonveg" },
    todayKey
  });

  assert.equal(card.days.length, 7);
  assert.equal(card.days[0].dayKey, "2026-12-22");
  assert.equal(card.days[0].shortDay, "Tue");
  assert.equal(card.days[6].dayKey, "2026-12-28");
  assert.equal(card.days[6].shortDay, "Mon");
  assert.equal(card.loggedDaysCount, 5);
  assert.equal(card.needsMoreDays, false);
  assert.equal(card.proteinTargetG, 50);
  assert.equal(card.daysHitProtein, 1); // Mon 51g >= 45g (90% of 50)
  assert.equal(card.weekHeadline, "Protein was fine on 1 of 7 days.");
  assert.equal(card.totalChapatiCount, 9);
  assert.equal(card.totalBananaCount, 3);
  assert.deepEqual(card.cardHeadline, ["9 chapati.", "3 bananas.", "One mess."]);
  assert.equal(card.bestPlate, "Monday dinner");
  assert.equal(card.mostEaten, "Dal, 4 times");
  assert.equal(card.neverTouched, "Lauki");
  assert.equal(card.friedSnackEvenings, "2 of 7");
  assert.match(card.shortfallInsight, /eggs/i);
});

test("computeMessReportCard handles < 3 days without target and respects veg / egg allergy in insight", () => {
  const todayKey = "2026-12-28";
  const cardNoTarget = computeMessReportCard({
    meals: [
      {
        id: "m1",
        dayKey: "2026-12-28",
        mealType: "lunch",
        items: [{ item: "Steamed Rice", grams: 150, protein: 4, kcal: 195 }]
      }
    ],
    targets: null,
    profile: { diet: "veg" },
    preferences: { allergies: [] },
    todayKey
  });

  assert.equal(cardNoTarget.needsMoreDays, true);
  assert.equal(cardNoTarget.weekHeadline, "Log 3 days to see your week.");
  assert.doesNotMatch(cardNoTarget.shortfallInsight, /egg/i);
  assert.match(cardNoTarget.shortfallInsight, /paneer|curd/i);

  const cardEggMilkAllergy = computeMessReportCard({
    meals: [
      {
        id: "m1",
        dayKey: "2026-12-28",
        mealType: "lunch",
        items: [{ item: "Steamed Rice", grams: 150, protein: 4, kcal: 195 }]
      }
    ],
    targets: { protein: 60 },
    profile: { diet: "nonveg" },
    preferences: { allergies: ["egg", "milk"] },
    todayKey
  });

  assert.doesNotMatch(cardEggMilkAllergy.shortfallInsight, /egg|paneer|curd/i);
  assert.match(cardEggMilkAllergy.shortfallInsight, /dal|chana/i);
});

test("computeMessReportCard handles empty meals cleanly", () => {
  const card = computeMessReportCard({ meals: [], todayKey: "2026-12-28" });
  assert.equal(card.loggedDaysCount, 0);
  assert.equal(card.needsMoreDays, true);
  assert.equal(card.bestPlate, "—");
  assert.equal(card.mostEaten, "—");
  assert.equal(card.neverTouched, "None");
  assert.equal(card.friedSnackEvenings, "0 of 7");
  assert.deepEqual(card.cardHeadline, ["0 days.", "0 meals.", "One mess."]);
});

test("computeMessReportCard does not count empty meal shells as logged days", () => {
  const card = computeMessReportCard({
    meals: [
      { id: "e1", dayKey: "2026-12-26", mealType: "breakfast", items: [] },
      { id: "e2", dayKey: "2026-12-27", mealType: "lunch", items: [] },
      { id: "e3", dayKey: "2026-12-28", mealType: "dinner", items: [] }
    ],
    todayKey: "2026-12-28"
  });
  assert.equal(card.loggedDaysCount, 0);
  assert.equal(card.needsMoreDays, true);
});
