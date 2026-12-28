import test from "node:test";
import assert from "node:assert/strict";
import {
  MachineClientError,
  identifyGymMachine,
  generateMachineDemoVideo,
  syncHevyApiWorkouts,
  fetchRecommendedWorkout
} from "../src/lib/machineClient.js";

test("identifyGymMachine posts multipart form-data with X-Device-Id and returns payload", async () => {
  let capturedUrl = null;
  let capturedInit = null;
  const fakeFile = new Blob(["img"], { type: "image/jpeg" });

  const result = await identifyGymMachine({
    file: fakeFile,
    includeAudio: false,
    deviceId: "device-123",
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(
        JSON.stringify({ machineName: "Lat Pulldown", howToSteps: ["Sit down", "Pull bar"] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });

  assert.equal(capturedUrl, "/api/machine/identify");
  assert.equal(capturedInit.method, "POST");
  assert.equal(capturedInit.headers["X-Device-Id"], "device-123");
  assert.ok(capturedInit.body instanceof FormData);
  assert.ok(capturedInit.body.get("photo"));
  assert.equal(capturedInit.body.get("includeAudio"), "false");
  assert.equal(result.machineName, "Lat Pulldown");
});

test("generateMachineDemoVideo streams NDJSON across split chunks and forwards stages", async () => {
  const fullPayload = [
    '{"type":"stage","stage":"preparing","message":"Preparing reference photo"}',
    '{"type":"stage","stage":"rendering","message":"Generating demo clip"}',
    '{"type":"result","data":{"videoUrl":"https://example.com/demo.mp4","durationSeconds":6}}'
  ].join("\n") + "\n";

  // Split intentionally in the middle of JSON lines
  const part1 = fullPayload.slice(0, 42);
  const part2 = fullPayload.slice(42, 130);
  const part3 = fullPayload.slice(130);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(part1));
      controller.enqueue(encoder.encode(part2));
      controller.enqueue(encoder.encode(part3));
      controller.close();
    }
  });

  let capturedHeaders = null;
  let capturedFormData = null;
  const stages = [];

  const result = await generateMachineDemoVideo({
    file: new Blob(["img"], { type: "image/jpeg" }),
    machineName: "Leg Press",
    howToSteps: ["Place feet shoulder-width", "Lower smoothly"],
    deviceId: "device-456",
    onStage: (evt) => stages.push(evt),
    fetchImpl: async (url, init) => {
      assert.equal(url, "/api/machine/demo-video");
      capturedHeaders = init.headers;
      capturedFormData = init.body;
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" }
      });
    }
  });

  assert.equal(capturedHeaders.Accept, "application/x-ndjson");
  assert.equal(capturedHeaders["X-Device-Id"], "device-456");
  assert.equal(capturedFormData.get("machineName"), "Leg Press");
  assert.deepEqual(JSON.parse(capturedFormData.get("howToSteps")), [
    "Place feet shoulder-width",
    "Lower smoothly"
  ]);
  assert.deepEqual(stages, [
    { stage: "preparing", message: "Preparing reference photo" },
    { stage: "rendering", message: "Generating demo clip" }
  ]);
  assert.equal(result.videoUrl, "https://example.com/demo.mp4");
  assert.equal(result.durationSeconds, 6);
});

test("generateMachineDemoVideo surfaces NDJSON error events with .code", async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          '{"type":"stage","stage":"rendering","message":"Working"}\n' +
            '{"type":"error","error":{"code":"VIDEO_QUOTA","message":"Daily video limit reached."}}\n'
        )
      );
      controller.close();
    }
  });

  await assert.rejects(
    () =>
      generateMachineDemoVideo({
        file: new Blob(["img"], { type: "image/jpeg" }),
        machineName: "Row",
        fetchImpl: async () =>
          new Response(stream, {
            status: 200,
            headers: { "Content-Type": "application/x-ndjson" }
          })
      }),
    (err) => {
      assert.ok(err instanceof MachineClientError);
      assert.equal(err.code, "VIDEO_QUOTA");
      assert.equal(err.message, "Daily video limit reached.");
      return true;
    }
  );
});

test("generateMachineDemoVideo handles non-OK JSON error responses gracefully", async () => {
  await assert.rejects(
    () =>
      generateMachineDemoVideo({
        file: new Blob(["img"], { type: "image/jpeg" }),
        deviceId: "device-789",
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: { code: "BAD_PHOTO", message: "Please upload a clear gym machine photo." }
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          )
      }),
    (err) => {
      assert.ok(err instanceof MachineClientError);
      assert.equal(err.code, "BAD_PHOTO");
      assert.equal(err.status, 400);
      assert.equal(err.message, "Please upload a clear gym machine photo.");
      return true;
    }
  );
});

test("syncHevyApiWorkouts sends JSON payload and X-Device-Id header", async () => {
  let capturedInit = null;
  let capturedUrl = null;

  const data = await syncHevyApiWorkouts({
    apiKey: "hevy-secret-key",
    pageSize: 15,
    deviceId: "device-abc",
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(JSON.stringify({ workouts: [{ name: "Pull Day" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });

  assert.equal(capturedUrl, "/api/hevy/sync");
  assert.equal(capturedInit.method, "POST");
  assert.equal(capturedInit.headers["Content-Type"], "application/json");
  assert.equal(capturedInit.headers["X-Device-Id"], "device-abc");
  assert.deepEqual(JSON.parse(capturedInit.body), { apiKey: "hevy-secret-key", pageSize: 15 });
  assert.equal(data.workouts.length, 1);
});

test("fetchRecommendedWorkout sends full recommendation context and surfaces errors", async () => {
  let capturedUrl = null;
  let capturedBody = null;

  const payload = {
    goal: "lose",
    activity: "moderate",
    weightKg: 72,
    targets: { kcal: 1900, protein: 130 },
    dayTotals: { kcal: 1400, protein: 95 },
    eatenDishes: ["Dal Tadka", "Chapati"],
    workoutBurnToday: 120,
    workoutBurnNeeded: 250
  };

  const res = await fetchRecommendedWorkout({
    ...payload,
    deviceId: "device-xyz",
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ title: "Brisk Incline Walk", durationMinutes: 30 }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
  });

  assert.equal(capturedUrl, "/api/workout/recommend");
  assert.deepEqual(capturedBody, payload);
  assert.equal(res.title, "Brisk Incline Walk");

  await assert.rejects(
    () =>
      fetchRecommendedWorkout({
        ...payload,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ error: { code: "RATE_LIMIT", message: "Slow down." } }),
            { status: 429, headers: { "Content-Type": "application/json" } }
          )
      }),
    (err) => {
      assert.ok(err instanceof MachineClientError);
      assert.equal(err.code, "RATE_LIMIT");
      assert.equal(err.status, 429);
      return true;
    }
  );
});
