import test from "node:test";
import assert from "node:assert/strict";
import { logMealFromText, TextLogError } from "../src/lib/textLogClient.js";

test("logMealFromText rejects empty or whitespace-only text without calling fetch", async () => {
  let called = false;
  const fakeFetch = async () => {
    called = true;
    throw new Error("Should not be called");
  };

  await assert.rejects(
    () => logMealFromText({ text: "   ", fetchImpl: fakeFetch }),
    (err) => {
      assert.ok(err instanceof TextLogError);
      assert.equal(err.code, "EMPTY_TEXT");
      return true;
    }
  );
  assert.equal(called, false);
});

test("logMealFromText sends strictly { text, hints } with caps and optional X-Device-Id", async () => {
  let capturedUrl = "";
  let capturedOptions = null;

  const fakeFetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        items: [{ item: "Chapati", count: 2, grams: 60, kcal: 180, protein: 6 }],
        totals: { kcal: 180, protein: 6, carbs: 32, fat: 3 }
      })
    };
  };

  const hints = Array.from({ length: 50 }, (_, i) => `  Dish ${i} ${"x".repeat(90)}  `);
  hints.unshift("Yellow Dal", "yellow dal", "");

  const result = await logMealFromText({
    text: "  2 chapati aur 1 katori dal  ",
    hints,
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    // Extra sensitive fields should never be forwarded
    weightKg: 70,
    heightCm: 175,
    age: 21,
    sex: "male",
    bmi: 22.9,
    notes: "private diary note",
    fetchImpl: fakeFetch
  });

  assert.equal(capturedUrl, "/api/log-text");
  assert.equal(capturedOptions.method, "POST");
  assert.equal(capturedOptions.headers["Content-Type"], "application/json");
  assert.equal(capturedOptions.headers["X-Device-Id"], "550e8400-e29b-41d4-a716-446655440000");

  const body = JSON.parse(capturedOptions.body);
  assert.deepEqual(Object.keys(body).sort(), ["hints", "text"]);
  assert.equal(body.text, "2 chapati aur 1 katori dal");
  assert.equal(body.hints.length, 40);
  assert.equal(body.hints[0], "Yellow Dal");
  assert.ok(body.hints.every((h) => h.length <= 80));

  assert.equal(result.items.length, 1);
  assert.equal(result.totals.kcal, 180);
});

test("logMealFromText propagates server error code, message, and HTTP status", async () => {
  const fakeFetch = async () => ({
    ok: false,
    status: 429,
    json: async () => ({
      error: {
        code: "RATE_LIMIT_MINUTE",
        message: "Too many requests right now. Please wait a minute."
      }
    })
  });

  await assert.rejects(
    () => logMealFromText({ text: "1 plate poha", fetchImpl: fakeFetch }),
    (err) => {
      assert.ok(err instanceof TextLogError);
      assert.equal(err.code, "RATE_LIMIT_MINUTE");
      assert.equal(err.status, 429);
      assert.match(err.message, /wait a minute/i);
      return true;
    }
  );
});
