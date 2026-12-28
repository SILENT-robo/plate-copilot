import test from "node:test";
import assert from "node:assert/strict";
import { analyzePlatePhoto, AnalyzeError, parseNdjsonChunk } from "../src/lib/analyzeClient.js";
import { computeScaledDimensions } from "../src/lib/imageResize.js";

test("computeScaledDimensions scales long side to max 1600px without upscaling", () => {
  assert.deepEqual(computeScaledDimensions(4000, 3000, 1600), {
    width: 1600,
    height: 1200,
    scaled: true
  });
  assert.deepEqual(computeScaledDimensions(1800, 3200, 1600), {
    width: 900,
    height: 1600,
    scaled: true
  });
  assert.deepEqual(computeScaledDimensions(1200, 900, 1600), {
    width: 1200,
    height: 900,
    scaled: false
  });
});

test("parseNdjsonChunk handles partial lines and complete events", () => {
  const first = parseNdjsonChunk('{"type":"stage","stage":"finding","message":"Finding the food"}\n{"type":"stage"');
  assert.equal(first.events.length, 1);
  assert.equal(first.events[0].message, "Finding the food");
  assert.equal(first.remainder, '{"type":"stage"');

  const second = parseNdjsonChunk(
    `${first.remainder},"stage":"estimating","message":"Estimating amounts"}\n`
  );
  assert.equal(second.events.length, 1);
  assert.equal(second.events[0].message, "Estimating amounts");
  assert.equal(second.remainder, "");
});

test("analyzePlatePhoto streams NDJSON stages and returns result with X-Device-Id header", async () => {
  const chunks = [
    '{"type":"stage","stage":"finding","message":"Finding the food"}\n',
    '{"type":"stage","stage":"estimating","message":"Estimating amounts"}\n',
    '{"type":"result","data":{"items":[{"item":"Chapati","count":2,"grams":60,"kcal":180,"protein":6}],"totals":{"kcal":180,"protein":6}}}\n'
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

  let capturedHeaders = null;
  const stages = [];

  const result = await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    onStage: (evt) => stages.push(evt.message),
    fetchImpl: async (_url, init) => {
      capturedHeaders = init.headers;
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" }
      });
    }
  });

  assert.equal(capturedHeaders["Accept"], "application/x-ndjson");
  assert.equal(capturedHeaders["X-Device-Id"], "550e8400-e29b-41d4-a716-446655440000");
  assert.deepEqual(stages, ["Finding the food", "Estimating amounts"]);
  assert.equal(result.items.length, 1);
  assert.equal(result.totals.kcal, 180);
});

test("analyzePlatePhoto propagates server error code and message", async () => {
  await assert.rejects(
    () =>
      analyzePlatePhoto({
        blob: new Blob(["fake"], { type: "image/jpeg" }),
        filename: "plate.jpg",
        deviceId: "550e8400-e29b-41d4-a716-446655440000",
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: { code: "RATE_LIMIT_MINUTE", message: "Too many requests. Wait a minute." }
            }),
            { status: 429, headers: { "Content-Type": "application/json" } }
          )
      }),
    (err) => {
      assert.ok(err instanceof AnalyzeError);
      assert.equal(err.code, "RATE_LIMIT_MINUTE");
      assert.equal(err.status, 429);
      return true;
    }
  );
});

test("analyzePlatePhoto sends sanitized hints (max 40 names x 80 chars) when provided", async () => {
  let capturedFormData = null;
  const manyHints = Array.from({ length: 45 }, (_, i) => `Dish ${i + 1} ${"x".repeat(90)}`);

  await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    hints: ["  Yellow Dal  ", "yellow dal", "", ...manyHints],
    fetchImpl: async (_url, init) => {
      capturedFormData = init.body;
      return new Response(JSON.stringify({ items: [], totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });

  const sentHints = JSON.parse(capturedFormData.get("hints"));
  assert.equal(sentHints.length, 40);
  assert.equal(sentHints[0], "Yellow Dal");
  assert.ok(sentHints.every((h) => h.length <= 80));
});

test("analyzePlatePhoto preserves box_2d and labelPos on streamed foundItems and final result items", async () => {
  const foundItems = [
    { item: "Paneer Curry", count: 1, confidence: "high", box_2d: [120, 80, 320, 380], labelPos: { x: 23, y: 22 } }
  ];
  const resultItems = [
    { item: "Paneer Curry", count: 1, grams: 250, kcal: 538, protein: 18.8, box_2d: [120, 80, 320, 380], labelPos: { x: 23, y: 22 } }
  ];
  const chunks = [
    `${JSON.stringify({ type: "stage", stage: "finding", message: "Finding the food" })}\n`,
    `${JSON.stringify({ type: "stage", stage: "estimating", message: "Estimating amounts", foundItems })}\n`,
    `${JSON.stringify({ type: "result", data: { items: resultItems, totals: { kcal: 538, protein: 18.8 } } })}\n`
  ];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    }
  });

  const stages = [];
  const result = await analyzePlatePhoto({
    blob: new Blob(["fake"], { type: "image/jpeg" }),
    filename: "plate.jpg",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    onStage: (evt) => stages.push(evt),
    fetchImpl: async () =>
      new Response(stream, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" }
      })
  });

  assert.deepEqual(stages[1].foundItems[0].box_2d, [120, 80, 320, 380]);
  assert.deepEqual(result.items[0].box_2d, [120, 80, 320, 380]);
  assert.deepEqual(result.items[0].labelPos, { x: 23, y: 22 });
});
