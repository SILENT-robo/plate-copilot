import test from "node:test";
import assert from "node:assert/strict";
import {
  filterValidLabelBoxes,
  hasValidLabelBox,
  formatPhotoLabelText,
  formatMealTypeLabel
} from "../src/photo/labelBoxes.js";
import { analyzePlatePhoto } from "../src/lib/analyzeClient.js";
import { analyzeTrayPhoto } from "../../server/src/analyze.js";

test("filterValidLabelBoxes accepts valid coordinates inside [5, 95] inclusive", () => {
  const input = [
    { item: "Chapati", labelPos: { x: 56, y: 36 } },
    { item: "Dal", labelPos: { x: 5, y: 95 } },
    { item: "Curd", labelPos: { x: 95, y: 5 } },
    { item: "Paneer curry", labelPos: { x: 12.5, y: 18.2 } }
  ];

  const valid = filterValidLabelBoxes(input);
  assert.equal(valid.length, 4);
  assert.deepEqual(
    valid.map((item) => item.item),
    ["Chapati", "Dal", "Curd", "Paneer curry"]
  );
});

test("filterValidLabelBoxes drops missing, NaN, Infinity, non-numeric, and out-of-range boxes", () => {
  const input = [
    null,
    undefined,
    "not an object",
    { item: "No labelPos" },
    { item: "Null labelPos", labelPos: null },
    { item: "Empty labelPos", labelPos: {} },
    { item: "Missing y", labelPos: { x: 50 } },
    { item: "Missing x", labelPos: { y: 50 } },
    { item: "String coords", labelPos: { x: "50", y: "50" } },
    { item: "NaN x", labelPos: { x: Number.NaN, y: 50 } },
    { item: "NaN y", labelPos: { x: 50, y: Number.NaN } },
    { item: "Infinity x", labelPos: { x: Number.POSITIVE_INFINITY, y: 50 } },
    { item: "Neg Infinity y", labelPos: { x: 50, y: Number.NEGATIVE_INFINITY } },
    { item: "Too low x", labelPos: { x: 4.99, y: 50 } },
    { item: "Too low y", labelPos: { x: 50, y: 0 } },
    { item: "Negative x", labelPos: { x: -10, y: 50 } },
    { item: "Too high x", labelPos: { x: 95.01, y: 50 } },
    { item: "Too high y", labelPos: { x: 50, y: 100 } },
    { item: "Valid middle", labelPos: { x: 20, y: 46 } }
  ];

  const valid = filterValidLabelBoxes(input);
  assert.equal(valid.length, 1);
  assert.equal(valid[0].item, "Valid middle");
  assert.equal(hasValidLabelBox(input[0]), false);
  assert.equal(hasValidLabelBox(input[18]), true);
  assert.deepEqual(filterValidLabelBoxes(null), []);
  assert.deepEqual(filterValidLabelBoxes(undefined), []);
});

test("formatPhotoLabelText handles counts and low-confidence question marks", () => {
  assert.equal(
    formatPhotoLabelText({ item: "Chapati", count: 3, confidence: "high" }, { isCountable: true }),
    "3 chapati"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Chapati", count: 3, confidence: "high" }, { showCount: false, isCountable: true }),
    "Chapati"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Paneer curry", count: 1, confidence: "high" }, { isCountable: false }),
    "Paneer curry"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Mixed veg", count: 1, confidence: "low" }, { isCountable: false }),
    "Mixed veg?"
  );
  assert.equal(
    formatPhotoLabelText({ item: "Mixed veg?", count: 1, confidence: "low" }, { isCountable: false }),
    "Mixed veg?"
  );
  assert.equal(formatMealTypeLabel("dinner"), "Dinner");
  assert.equal(formatMealTypeLabel("BREAKFAST"), "Breakfast");
  assert.equal(formatMealTypeLabel(""), "Meal");
});

test("server/src/analyze.js emits foundItems with labelPos on the estimating stage", async () => {
  const stageEvents = [];
  const fakeAnalyzer = {
    async findFood() {
      return JSON.stringify({
        items: [
          { item: "Chapati", count: 3, confidence: "high", labelX: 56, labelY: 36 },
          { item: "Yellow Dal", count: 1, confidence: "medium", labelX: 20, labelY: 46 },
          { item: "Curd", count: 1, confidence: "high", labelX: 2, labelY: 70 }
        ]
      });
    },
    async estimatePortions() {
      return JSON.stringify({
        items: [
          {
            item: "Chapati",
            count: 3,
            grams: 120,
            low: 100,
            high: 140,
            kcalPer100g: 300,
            proteinPer100g: 10,
            carbsPer100g: 53,
            fatPer100g: 4,
            confidence: "high"
          },
          {
            item: "Yellow Dal",
            count: 1,
            grams: 150,
            low: 120,
            high: 180,
            kcalPer100g: 105,
            proteinPer100g: 5.5,
            carbsPer100g: 14,
            fatPer100g: 3,
            confidence: "medium"
          }
        ]
      });
    }
  };

  const result = await analyzeTrayPhoto({
    imageBuffer: Buffer.from("fake-image-bytes"),
    mimeType: "image/jpeg",
    analyzer: fakeAnalyzer,
    onStage: (evt) => stageEvents.push(evt)
  });

  assert.equal(stageEvents.length, 2);
  assert.equal(stageEvents[0].stage, "finding");
  assert.equal(stageEvents[1].stage, "estimating");
  assert.ok(Array.isArray(stageEvents[1].foundItems));
  assert.equal(stageEvents[1].foundItems.length, 3);
  assert.deepEqual(stageEvents[1].foundItems[0].labelPos, { x: 56, y: 36 });
  assert.deepEqual(stageEvents[1].foundItems[1].labelPos, { x: 20, y: 46 });
  // Curd had labelX: 2 (< 5), so validateFindOutput dropped its labelPos
  assert.equal(Object.hasOwn(stageEvents[1].foundItems[2], "labelPos"), false);
  // filterValidLabelBoxes only keeps the 2 valid labels for the overlay
  assert.equal(filterValidLabelBoxes(stageEvents[1].foundItems).length, 2);
  assert.equal(result.items.length, 2);
});

test("analyzePlatePhoto forwards foundItems on stage events cleanly", async () => {
  const foundItems = [
    { item: "Chapati", count: 3, confidence: "high", labelPos: { x: 56, y: 36 } },
    { item: "Dal", count: 1, confidence: "medium", labelPos: { x: 20, y: 46 } }
  ];
  const chunks = [
    `${JSON.stringify({ type: "stage", stage: "finding", message: "Finding the food" })}\n`,
    `${JSON.stringify({ type: "stage", stage: "estimating", message: "Estimating amounts", foundItems })}\n`,
    `${JSON.stringify({ type: "result", data: { items: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 } } })}\n`
  ];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    }
  });

  const receivedStages = [];
  await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    onStage: (evt) => receivedStages.push(evt),
    fetchImpl: async () =>
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" }
      })
  });

  assert.equal(receivedStages.length, 2);
  assert.equal(receivedStages[0].stage, "finding");
  assert.equal(Object.hasOwn(receivedStages[0], "foundItems"), false);
  assert.equal(receivedStages[1].stage, "estimating");
  assert.deepEqual(receivedStages[1].foundItems, foundItems);
});
