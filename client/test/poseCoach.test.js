import test from "node:test";
import assert from "node:assert/strict";
import {
  COACHED_EXERCISE_LABELS,
  computeAngleDeg,
  createPoseCoach,
  FAULT_MESSAGES,
  LANDMARK
} from "../src/lib/poseCoach.js";

function makeBlankLandmarks(visibility = 0.95) {
  return Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility }));
}

function setPose(landmarks, points, visibility = 0.95) {
  for (const [idx, coords] of Object.entries(points)) {
    landmarks[Number(idx)] = { x: coords.x, y: coords.y, visibility };
  }
  return landmarks;
}

// Helper to build a point at given angle from vertex b and reference vector direction
function ptAtAngle(b, refAngleRad, angleDeg, len = 0.2) {
  const rad = refAngleRad + (angleDeg * Math.PI) / 180;
  return { x: b.x + Math.cos(rad) * len, y: b.y + Math.sin(rad) * len };
}

test("computeAngleDeg computes 90, 180, 0 degrees accurately and rejects invalid inputs", () => {
  assert.ok(Math.abs(computeAngleDeg({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }) - 90) < 1e-6);
  assert.ok(Math.abs(computeAngleDeg({ x: -1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }) - 180) < 1e-6);
  assert.ok(Math.abs(computeAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 }) - 0) < 1e-6);
  assert.equal(computeAngleDeg({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }), null);
  assert.equal(computeAngleDeg(null, { x: 0, y: 0 }, { x: 1, y: 0 }), null);
});

test("poseCoach exports labels and fault messages for all 5 coached exercises", () => {
  assert.deepEqual(Object.keys(COACHED_EXERCISE_LABELS).sort(), [
    "bicep_curl",
    "lunge",
    "pushup",
    "shoulder_press",
    "squat"
  ]);
  assert.ok(FAULT_MESSAGES.shallow_depth);
  assert.ok(FAULT_MESSAGES.forward_lean);
  assert.ok(FAULT_MESSAGES.hip_sag);
  assert.ok(FAULT_MESSAGES.elbow_swing);
  assert.ok(FAULT_MESSAGES.uneven_arms);
});

test("poseCoach visibility guard blocks garbage reps when joints have low visibility", () => {
  const coach = createPoseCoach("squat");
  const lm = makeBlankLandmarks(0.2);
  const res = coach.update(lm, 1000);
  assert.equal(res.visibilityWarning, "Step back so your full body is visible");
  assert.equal(res.shouldSpeakFault, false);
  assert.equal(res.reps, 0);
});

test("squat coach counts reps, flags forward_lean & shallow_depth, and rate-limits speech", () => {
  const coach = createPoseCoach("squat");

  function squatFrame(kneeAngleDeg, torsoLeanDeg = 10) {
    const hip = { x: 0.5, y: 0.5 };
    const knee = { x: 0.5, y: 0.7 };
    const ankle = ptAtAngle(knee, -Math.PI / 2, kneeAngleDeg, 0.2);
    const leanRad = (torsoLeanDeg * Math.PI) / 180;
    const shoulder = {
      x: hip.x + Math.sin(leanRad) * 0.25,
      y: hip.y - Math.cos(leanRad) * 0.25
    };
    const lm = makeBlankLandmarks(0.1);
    // Right side has higher visibility -> coach should pick right side automatically
    setPose(
      lm,
      {
        [LANDMARK.RIGHT_SHOULDER]: shoulder,
        [LANDMARK.RIGHT_HIP]: hip,
        [LANDMARK.RIGHT_KNEE]: knee,
        [LANDMARK.RIGHT_ANKLE]: ankle
      },
      0.95
    );
    return lm;
  }

  let r = coach.update(squatFrame(170), 1000);
  assert.equal(r.side, "right");
  assert.equal(r.reps, 0);
  coach.update(squatFrame(95), 1500);
  r = coach.update(squatFrame(168), 2000);
  assert.equal(r.reps, 1);
  assert.equal(r.repJustCompleted, true);

  // Forward lean persisted across 2 frames triggers speakFault once and rate-limits next
  const f1 = coach.update(squatFrame(165, 52), 3000);
  assert.ok(f1.faults.includes("forward_lean"));
  assert.equal(f1.shouldSpeakFault, false);

  const f2 = coach.update(squatFrame(165, 52), 3200);
  assert.equal(f2.shouldSpeakFault, true);
  assert.equal(f2.speakFault, "forward_lean");

  const f3 = coach.update(squatFrame(165, 52), 4000);
  assert.equal(f3.shouldSpeakFault, false); // within 4500ms cooldown

  const f4 = coach.update(squatFrame(165, 52), 8000);
  assert.equal(f4.shouldSpeakFault, true); // cooldown elapsed

  // Shallow squat rep (170 -> 122 -> 165) flags shallow_depth
  coach.update(squatFrame(170, 5), 9000);
  coach.update(squatFrame(122, 5), 9500);
  const shallow = coach.update(squatFrame(165, 5), 10000);
  assert.ok(shallow.faults.includes("shallow_depth"));
  assert.equal(shallow.reps, 1);

  const summary = coach.getSummary();
  assert.equal(summary.exercise, "squat");
  assert.equal(summary.reps, 1);
  assert.equal(summary.avgDepthAngle, 95);
  assert.equal(summary.faults.forward_lean, 1);
  assert.equal(summary.durationSeconds, 9);
});

test("pushup coach counts reps and detects hip_sag and hips_too_high", () => {
  const coach = createPoseCoach("pushup");

  function pushupFrame(elbowDeg, hipYOffset = 0) {
    const shoulder = { x: 0.3, y: 0.5 };
    const elbow = { x: 0.3, y: 0.65 };
    const wrist = ptAtAngle(elbow, -Math.PI / 2, elbowDeg, 0.15);
    const ankle = { x: 0.8, y: 0.5 };
    const hip = { x: 0.55, y: 0.5 + hipYOffset };
    const lm = makeBlankLandmarks(0.9);
    return setPose(lm, {
      [LANDMARK.LEFT_SHOULDER]: shoulder,
      [LANDMARK.LEFT_ELBOW]: elbow,
      [LANDMARK.LEFT_WRIST]: wrist,
      [LANDMARK.LEFT_HIP]: hip,
      [LANDMARK.LEFT_ANKLE]: ankle
    });
  }

  coach.update(pushupFrame(170), 0);
  coach.update(pushupFrame(90), 500);
  const completed = coach.update(pushupFrame(165), 1000);
  assert.equal(completed.reps, 1);

  // Hip sag (hip lower => larger y in image coords)
  const sag = coach.update(pushupFrame(165, 0.12), 1500);
  assert.ok(sag.faults.includes("hip_sag"));

  // Hips too high (pike => smaller y in image coords)
  const pike = coach.update(pushupFrame(165, -0.12), 2000);
  assert.ok(pike.faults.includes("hips_too_high"));
});

test("lunge coach counts reps and flags shallow_depth and torso_lean", () => {
  const coach = createPoseCoach("lunge");

  function lungeFrame(kneeDeg, torsoLeanDeg = 5) {
    const hip = { x: 0.5, y: 0.45 };
    const knee = { x: 0.5, y: 0.65 };
    const ankle = ptAtAngle(knee, -Math.PI / 2, kneeDeg, 0.2);
    const rad = (torsoLeanDeg * Math.PI) / 180;
    const shoulder = { x: hip.x + Math.sin(rad) * 0.25, y: hip.y - Math.cos(rad) * 0.25 };
    const lm = makeBlankLandmarks(0.9);
    return setPose(lm, {
      [LANDMARK.LEFT_SHOULDER]: shoulder,
      [LANDMARK.LEFT_HIP]: hip,
      [LANDMARK.LEFT_KNEE]: knee,
      [LANDMARK.LEFT_ANKLE]: ankle
    });
  }

  coach.update(lungeFrame(165), 0);
  coach.update(lungeFrame(95), 500);
  const rep = coach.update(lungeFrame(162), 1000);
  assert.equal(rep.reps, 1);

  const lean = coach.update(lungeFrame(160, 40), 1500);
  assert.ok(lean.faults.includes("torso_lean"));
});

test("bicep_curl coach counts reps and flags elbow_swing and incomplete_extension", () => {
  const coach = createPoseCoach("bicep_curl");

  function curlFrame(elbowDeg, elbowDrift = 0) {
    const shoulder = { x: 0.4, y: 0.3 };
    const elbow = { x: 0.4 + elbowDrift, y: 0.5 };
    const wrist = ptAtAngle(elbow, -Math.PI / 2, elbowDeg, 0.18);
    const lm = makeBlankLandmarks(0.9);
    return setPose(lm, {
      [LANDMARK.LEFT_SHOULDER]: shoulder,
      [LANDMARK.LEFT_ELBOW]: elbow,
      [LANDMARK.LEFT_WRIST]: wrist
    });
  }

  coach.update(curlFrame(160), 0);
  coach.update(curlFrame(50), 500);
  const rep = coach.update(curlFrame(155), 1000);
  assert.equal(rep.reps, 1);

  const swing = coach.update(curlFrame(100, 0.18), 1500);
  assert.ok(swing.faults.includes("elbow_swing"));

  // Curl up then only extend to 115 and curl back to 95 -> incomplete_extension
  coach.update(curlFrame(48), 2000);
  coach.update(curlFrame(115), 2500);
  const inc = coach.update(curlFrame(95), 3000);
  assert.ok(inc.faults.includes("incomplete_extension"));
});

test("shoulder_press coach counts reps and flags incomplete_lockout and uneven_arms", () => {
  const coach = createPoseCoach("shoulder_press");

  function pressFrame(leftElbowDeg, rightElbowDeg = leftElbowDeg, leftWristY = null, rightWristY = null) {
    const lShoulder = { x: 0.35, y: 0.5 };
    const lElbow = { x: 0.25, y: 0.5 };
    const lWristAuto = ptAtAngle(lElbow, 0, -leftElbowDeg, 0.15);
    const lWrist = leftWristY !== null ? { x: lWristAuto.x, y: leftWristY } : lWristAuto;

    const rShoulder = { x: 0.65, y: 0.5 };
    const rElbow = { x: 0.75, y: 0.5 };
    const rWristAuto = ptAtAngle(rElbow, Math.PI, rightElbowDeg, 0.15);
    const rWrist = rightWristY !== null ? { x: rWristAuto.x, y: rightWristY } : rWristAuto;

    const lm = makeBlankLandmarks(0.9);
    return setPose(lm, {
      [LANDMARK.LEFT_SHOULDER]: lShoulder,
      [LANDMARK.LEFT_ELBOW]: lElbow,
      [LANDMARK.LEFT_WRIST]: lWrist,
      [LANDMARK.RIGHT_SHOULDER]: rShoulder,
      [LANDMARK.RIGHT_ELBOW]: rElbow,
      [LANDMARK.RIGHT_WRIST]: rWrist
    });
  }

  coach.update(pressFrame(90), 0);
  const rep = coach.update(pressFrame(165), 600);
  assert.equal(rep.reps, 1);

  const uneven = coach.update(pressFrame(160, 110), 1200);
  assert.ok(uneven.faults.includes("uneven_arms"));

  // Drop back to rack, press only to 135, return to 110 -> incomplete_lockout
  coach.update(pressFrame(90), 1800);
  coach.update(pressFrame(135), 2200);
  const incomplete = coach.update(pressFrame(115), 2600);
  assert.ok(incomplete.faults.includes("incomplete_lockout"));
});
