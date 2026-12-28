import test from "node:test";
import assert from "node:assert/strict";
import {
  generateAiWorkoutPlan,
  playCoachVoice,
  requestCoachCue,
  requestFormReview,
  scanGymEquipment,
  WorkoutClientError
} from "../src/lib/workoutClient.js";

test("scanGymEquipment posts multipart frames to /api/gym/scan and rejects empty frames", async () => {
  await assert.rejects(
    () => scanGymEquipment({ frames: [], fetchImpl: async () => ({}) }),
    (err) => err instanceof WorkoutClientError && err.code === "NO_FRAMES"
  );

  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, init };
    return {
      ok: true,
      status: 200,
      json: async () => ({ equipment: [{ name: "Dumbbells", category: "free_weights" }] })
    };
  };

  const blob1 = new Blob(["frame1"], { type: "image/jpeg" });
  const blob2 = new Blob(["frame2"], { type: "image/jpeg" });
  const result = await scanGymEquipment({
    frames: [{ blob: blob1, filename: "f1.jpg" }, blob2],
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    fetchImpl
  });

  assert.equal(captured.url, "/api/gym/scan");
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.headers["X-Device-Id"], "550e8400-e29b-41d4-a716-446655440000");
  assert.ok(captured.init.body instanceof FormData);
  assert.equal(captured.init.body.getAll("frames").length, 2);
  assert.equal(result.equipment.length, 1);
});

test("generateAiWorkoutPlan posts JSON to /api/workout/plan", async () => {
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, init };
    return {
      ok: true,
      status: 200,
      json: async () => ({ routines: [{ name: "Full Body A" }] })
    };
  };

  const res = await generateAiWorkoutPlan({
    equipment: [{ name: "Dumbbells", category: "free_weights" }],
    goal: "muscle_gain",
    experience: "beginner",
    daysPerWeek: 3,
    minutesPerSession: 45,
    focus: "full_body",
    deviceId: "dev-123",
    fetchImpl
  });

  assert.equal(captured.url, "/api/workout/plan");
  assert.equal(captured.init.headers["Content-Type"], "application/json");
  assert.equal(captured.init.headers["X-Device-Id"], "dev-123");
  const body = JSON.parse(captured.init.body);
  assert.deepEqual(body.equipment, ["Dumbbells"]);
  assert.equal(body.daysPerWeek, 3);
  assert.equal(body.goal, "muscle_gain");
  assert.equal(body.bodyContext, undefined);
  assert.equal(res.routines[0].name, "Full Body A");
});

test("requestCoachCue posts JSON to /api/workout/coach-cue", async () => {
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, init };
    return {
      ok: true,
      status: 200,
      json: async () => ({ cue: "Chest up!", audioBase64: null })
    };
  };

  const res = await requestCoachCue({
    exercise: "squat",
    repCount: 5,
    fault: "forward_lean",
    jointAngles: { kneeAngle: 95, torsoAngle: 48 },
    includeAudio: true,
    fetchImpl
  });

  assert.equal(captured.url, "/api/workout/coach-cue");
  const body = JSON.parse(captured.init.body);
  assert.equal(body.exercise, "squat");
  assert.equal(body.fault, "forward_lean");
  assert.equal(body.includeAudio, true);
  assert.equal(res.cue, "Chest up!");
});

test("requestFormReview posts multipart frames + JSON summary to /api/workout/form-review", async () => {
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, init };
    return {
      ok: true,
      status: 200,
      json: async () => ({ score: 8, tips: ["Keep chest tall"] })
    };
  };

  const summary = { exercise: "squat", reps: 8, faults: { forward_lean: 1 } };
  const frame = new Blob(["jpg"], { type: "image/jpeg" });
  const res = await requestFormReview({ frames: [frame], summary, fetchImpl });

  assert.equal(captured.url, "/api/workout/form-review");
  assert.ok(captured.init.body instanceof FormData);
  assert.equal(captured.init.body.getAll("frames").length, 1);
  assert.deepEqual(JSON.parse(captured.init.body.get("summary")), {
    exercise: "squat",
    reps: 8,
    faults: [{ label: "forward_lean", count: 1 }]
  });
  assert.equal(res.score, 8);
});

test("playCoachVoice returns stop handle and calls onDone safely when Audio/speechSynthesis unavailable", () => {
  let doneCalls = 0;
  const handle = playCoachVoice({
    audioBase64: null,
    fallbackText: "Keep going!",
    onDone: () => {
      doneCalls += 1;
    }
  });
  assert.equal(typeof handle.stop, "function");
  handle.stop();
  assert.equal(doneCalls, 1);
});
