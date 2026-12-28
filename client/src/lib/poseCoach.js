export const LANDMARK = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28
};

export const COACHED_EXERCISE_LABELS = {
  squat: "Squats",
  pushup: "Push-ups",
  lunge: "Lunges",
  bicep_curl: "Bicep Curls",
  shoulder_press: "Shoulder Press"
};

export const FAULT_MESSAGES = {
  shallow_depth: {
    label: "Go deeper",
    cue: "Lower a bit deeper on your next rep."
  },
  forward_lean: {
    label: "Chest up",
    cue: "Keep your chest up and torso tall."
  },
  hip_sag: {
    label: "Brace core",
    cue: "Squeeze your core so your hips do not sag."
  },
  hips_too_high: {
    label: "Lower hips",
    cue: "Lower your hips into a straight plank line."
  },
  torso_lean: {
    label: "Stay upright",
    cue: "Keep your torso upright through the lunge."
  },
  elbow_swing: {
    label: "Pin elbows",
    cue: "Keep your elbows tucked close to your sides."
  },
  incomplete_extension: {
    label: "Full extension",
    cue: "Extend your arms all the way down between reps."
  },
  incomplete_lockout: {
    label: "Full lockout",
    cue: "Press all the way overhead to a full lockout."
  },
  uneven_arms: {
    label: "Even press",
    cue: "Press both arms evenly overhead."
  }
};

const VISIBILITY_THRESHOLD = 0.5;
const VISIBILITY_WARNING = "Step back so your full body is visible";
const SPEAK_COOLDOWN_MS = 4500;
const MIN_FAULT_STREAK = 2;

const SIDE_JOINTS = {
  squat: {
    left: [LANDMARK.LEFT_SHOULDER, LANDMARK.LEFT_HIP, LANDMARK.LEFT_KNEE, LANDMARK.LEFT_ANKLE],
    right: [LANDMARK.RIGHT_SHOULDER, LANDMARK.RIGHT_HIP, LANDMARK.RIGHT_KNEE, LANDMARK.RIGHT_ANKLE]
  },
  pushup: {
    left: [
      LANDMARK.LEFT_SHOULDER,
      LANDMARK.LEFT_ELBOW,
      LANDMARK.LEFT_WRIST,
      LANDMARK.LEFT_HIP,
      LANDMARK.LEFT_ANKLE
    ],
    right: [
      LANDMARK.RIGHT_SHOULDER,
      LANDMARK.RIGHT_ELBOW,
      LANDMARK.RIGHT_WRIST,
      LANDMARK.RIGHT_HIP,
      LANDMARK.RIGHT_ANKLE
    ]
  },
  lunge: {
    left: [LANDMARK.LEFT_SHOULDER, LANDMARK.LEFT_HIP, LANDMARK.LEFT_KNEE, LANDMARK.LEFT_ANKLE],
    right: [LANDMARK.RIGHT_SHOULDER, LANDMARK.RIGHT_HIP, LANDMARK.RIGHT_KNEE, LANDMARK.RIGHT_ANKLE]
  },
  bicep_curl: {
    left: [LANDMARK.LEFT_SHOULDER, LANDMARK.LEFT_ELBOW, LANDMARK.LEFT_WRIST],
    right: [LANDMARK.RIGHT_SHOULDER, LANDMARK.RIGHT_ELBOW, LANDMARK.RIGHT_WRIST]
  },
  shoulder_press: {
    left: [LANDMARK.LEFT_SHOULDER, LANDMARK.LEFT_ELBOW, LANDMARK.LEFT_WRIST],
    right: [LANDMARK.RIGHT_SHOULDER, LANDMARK.RIGHT_ELBOW, LANDMARK.RIGHT_WRIST]
  }
};

function isValidPoint(point) {
  return (
    point !== null &&
    typeof point === "object" &&
    typeof point.x === "number" &&
    Number.isFinite(point.x) &&
    typeof point.y === "number" &&
    Number.isFinite(point.y)
  );
}

function getVisibility(point) {
  if (!isValidPoint(point)) return 0;
  if (typeof point.visibility === "number" && Number.isFinite(point.visibility)) {
    return point.visibility;
  }
  return 1;
}

/**
 * Compute the angle in degrees (0..180) at vertex b formed by points a-b-c.
 * Returns null if any point is invalid or a vector has zero length.
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 * @param {{ x: number, y: number }} c
 * @returns {number | null}
 */
export function computeAngleDeg(a, b, c) {
  if (!isValidPoint(a) || !isValidPoint(b) || !isValidPoint(c)) return null;
  const bax = a.x - b.x;
  const bay = a.y - b.y;
  const bcx = c.x - b.x;
  const bcy = c.y - b.y;
  const magBA = Math.hypot(bax, bay);
  const magBC = Math.hypot(bcx, bcy);
  if (magBA < 1e-6 || magBC < 1e-6) return null;
  const rawCos = (bax * bcx + bay * bcy) / (magBA * magBC);
  const cos = Math.min(1, Math.max(-1, rawCos));
  return Math.acos(cos) * (180 / Math.PI);
}

function computeTorsoAngleFromVertical(shoulder, hip) {
  if (!isValidPoint(shoulder) || !isValidPoint(hip)) return null;
  const dx = Math.abs(shoulder.x - hip.x);
  const dy = hip.y - shoulder.y; // upright => shoulder.y < hip.y => dy > 0
  if (dy <= 0) {
    return 90;
  }
  return Math.atan2(dx, dy) * (180 / Math.PI);
}

function pickBestSide(landmarks, exerciseKey) {
  const pair = SIDE_JOINTS[exerciseKey] || SIDE_JOINTS.squat;
  const avgVis = (indices) => {
    let sum = 0;
    for (const idx of indices) {
      sum += getVisibility(landmarks?.[idx]);
    }
    return indices.length > 0 ? sum / indices.length : 0;
  };
  const leftAvg = avgVis(pair.left);
  const rightAvg = avgVis(pair.right);
  return rightAvg > leftAvg ? "right" : "left";
}

function getSideJoints(landmarks, side) {
  if (side === "right") {
    return {
      shoulder: landmarks[LANDMARK.RIGHT_SHOULDER],
      elbow: landmarks[LANDMARK.RIGHT_ELBOW],
      wrist: landmarks[LANDMARK.RIGHT_WRIST],
      hip: landmarks[LANDMARK.RIGHT_HIP],
      knee: landmarks[LANDMARK.RIGHT_KNEE],
      ankle: landmarks[LANDMARK.RIGHT_ANKLE]
    };
  }
  return {
    shoulder: landmarks[LANDMARK.LEFT_SHOULDER],
    elbow: landmarks[LANDMARK.LEFT_ELBOW],
    wrist: landmarks[LANDMARK.LEFT_WRIST],
    hip: landmarks[LANDMARK.LEFT_HIP],
    knee: landmarks[LANDMARK.LEFT_KNEE],
    ankle: landmarks[LANDMARK.LEFT_ANKLE]
  };
}

function hasVisibleJoints(landmarks, indices) {
  if (!Array.isArray(landmarks)) return false;
  for (const idx of indices) {
    const pt = landmarks[idx];
    if (!isValidPoint(pt)) return false;
    if (getVisibility(pt) < VISIBILITY_THRESHOLD) return false;
  }
  return true;
}

/**
 * Create a stateful rep & posture evaluator for one of the 5 camera-coached exercises.
 * @param {"squat" | "pushup" | "lunge" | "bicep_curl" | "shoulder_press"} exerciseKey
 */
export function createPoseCoach(exerciseKey) {
  const key = COACHED_EXERCISE_LABELS[exerciseKey] ? exerciseKey : "squat";

  let phase;
  let reps;
  let minAngle;
  let maxAngle;
  let repMinAngle;
  let repMaxAngle;
  let seenBottom;
  let descending;
  let pressing;
  let depthAngles;
  let faultCounts;
  let activeFault;
  let faultStreak;
  let lastSpokenAt;
  let startTimeMs;
  let lastTimeMs;
  let shallowFlaggedThisRep;
  let incompleteFlaggedThisRep;

  function reset() {
    phase = key === "bicep_curl" || key === "shoulder_press" ? "down" : "up";
    reps = 0;
    minAngle = Infinity;
    maxAngle = -Infinity;
    repMinAngle = Infinity;
    repMaxAngle = -Infinity;
    seenBottom = false;
    descending = false;
    pressing = false;
    depthAngles = [];
    faultCounts = {};
    activeFault = null;
    faultStreak = 0;
    lastSpokenAt = -Infinity;
    startTimeMs = null;
    lastTimeMs = null;
    shallowFlaggedThisRep = false;
    incompleteFlaggedThisRep = false;
  }

  reset();

  function trackPrimaryAngle(angle) {
    if (typeof angle !== "number" || !Number.isFinite(angle)) return;
    if (angle < minAngle) minAngle = angle;
    if (angle > maxAngle) maxAngle = angle;
    if (angle < repMinAngle) repMinAngle = angle;
    if (angle > repMaxAngle) repMaxAngle = angle;
  }

  function update(landmarks, nowMs = Date.now()) {
    const safeNow = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
    if (startTimeMs === null) startTimeMs = safeNow;
    lastTimeMs = safeNow;

    const side = Array.isArray(landmarks) ? pickBestSide(landmarks, key) : "left";
    const requiredIndices = (SIDE_JOINTS[key] || SIDE_JOINTS.squat)[side];

    if (!hasVisibleJoints(landmarks, requiredIndices)) {
      return {
        exercise: key,
        side,
        phase,
        reps,
        angle: null,
        angles: {},
        activeFault: null,
        faults: [],
        visibilityWarning: VISIBILITY_WARNING,
        shouldSpeakFault: false,
        speakFault: null,
        repJustCompleted: false
      };
    }

    const joints = getSideJoints(landmarks, side);
    const faults = [];
    const angles = {};
    let primaryAngle = null;
    let repJustCompleted = false;

    if (key === "squat") {
      const kneeAngle = computeAngleDeg(joints.hip, joints.knee, joints.ankle);
      const torsoAngle = computeTorsoAngleFromVertical(joints.shoulder, joints.hip);
      primaryAngle = kneeAngle;
      angles.kneeAngle = kneeAngle !== null ? Math.round(kneeAngle * 10) / 10 : null;
      angles.torsoAngle = torsoAngle !== null ? Math.round(torsoAngle * 10) / 10 : null;
      trackPrimaryAngle(kneeAngle);

      if (torsoAngle !== null && torsoAngle > 42) {
        faults.push("forward_lean");
      }

      if (kneeAngle !== null) {
        if (phase === "up") {
          if (kneeAngle < 145) {
            descending = true;
            if (kneeAngle < repMinAngle) repMinAngle = kneeAngle;
          }
          if (kneeAngle <= 105) {
            phase = "down";
            seenBottom = true;
            descending = false;
            shallowFlaggedThisRep = false;
          } else if (descending && !shallowFlaggedThisRep) {
            const turnedAround = kneeAngle >= repMinAngle + 10 || kneeAngle >= 158;
            if (turnedAround && repMinAngle >= 110 && repMinAngle <= 135) {
              faults.push("shallow_depth");
              if (kneeAngle >= 158) {
                descending = false;
                repMinAngle = Infinity;
                shallowFlaggedThisRep = false;
              } else {
                shallowFlaggedThisRep = true;
              }
            } else if (kneeAngle >= 158) {
              descending = false;
              repMinAngle = Infinity;
              shallowFlaggedThisRep = false;
            }
          } else if (shallowFlaggedThisRep) {
            if (kneeAngle >= 158) {
              descending = false;
              repMinAngle = Infinity;
              shallowFlaggedThisRep = false;
            } else {
              faults.push("shallow_depth");
            }
          }
        } else if (phase === "down") {
          if (kneeAngle >= 158 && seenBottom) {
            reps += 1;
            repJustCompleted = true;
            if (Number.isFinite(repMinAngle)) {
              depthAngles.push(repMinAngle);
            }
            phase = "up";
            seenBottom = false;
            descending = false;
            repMinAngle = Infinity;
            shallowFlaggedThisRep = false;
          }
        }
      }
    } else if (key === "pushup") {
      const elbowAngle = computeAngleDeg(joints.shoulder, joints.elbow, joints.wrist);
      const bodyLineAngle = computeAngleDeg(joints.shoulder, joints.hip, joints.ankle);
      primaryAngle = elbowAngle;
      angles.elbowAngle = elbowAngle !== null ? Math.round(elbowAngle * 10) / 10 : null;
      angles.bodyLineAngle = bodyLineAngle !== null ? Math.round(bodyLineAngle * 10) / 10 : null;
      trackPrimaryAngle(elbowAngle);

      const dxSA = joints.ankle.x - joints.shoulder.x;
      const t =
        Math.abs(dxSA) > 1e-6
          ? Math.min(1, Math.max(0, (joints.hip.x - joints.shoulder.x) / dxSA))
          : 0.5;
      const expectedHipY = joints.shoulder.y + t * (joints.ankle.y - joints.shoulder.y);

      if (bodyLineAngle !== null && bodyLineAngle < 152) {
        if (joints.hip.y < expectedHipY - 0.02) {
          faults.push("hips_too_high");
        } else {
          faults.push("hip_sag");
        }
      } else if (expectedHipY - joints.hip.y > 0.08) {
        faults.push("hips_too_high");
      }

      if (elbowAngle !== null) {
        if (phase === "up") {
          if (elbowAngle < 142) {
            descending = true;
          }
          if (elbowAngle <= 100) {
            phase = "down";
            seenBottom = true;
            descending = false;
            shallowFlaggedThisRep = false;
          } else if (descending && !shallowFlaggedThisRep) {
            const turnedAround = elbowAngle >= repMinAngle + 10 || elbowAngle >= 155;
            if (turnedAround && repMinAngle >= 105 && repMinAngle <= 135) {
              faults.push("shallow_depth");
              if (elbowAngle >= 155) {
                descending = false;
                repMinAngle = Infinity;
                shallowFlaggedThisRep = false;
              } else {
                shallowFlaggedThisRep = true;
              }
            } else if (elbowAngle >= 155) {
              descending = false;
              repMinAngle = Infinity;
              shallowFlaggedThisRep = false;
            }
          } else if (shallowFlaggedThisRep) {
            if (elbowAngle >= 155) {
              descending = false;
              repMinAngle = Infinity;
              shallowFlaggedThisRep = false;
            } else {
              faults.push("shallow_depth");
            }
          }
        } else if (phase === "down") {
          if (elbowAngle >= 155 && seenBottom) {
            reps += 1;
            repJustCompleted = true;
            if (Number.isFinite(repMinAngle)) {
              depthAngles.push(repMinAngle);
            }
            phase = "up";
            seenBottom = false;
            descending = false;
            repMinAngle = Infinity;
            shallowFlaggedThisRep = false;
          }
        }
      }
    } else if (key === "lunge") {
      const kneeAngle = computeAngleDeg(joints.hip, joints.knee, joints.ankle);
      const torsoAngle = computeTorsoAngleFromVertical(joints.shoulder, joints.hip);
      primaryAngle = kneeAngle;
      angles.kneeAngle = kneeAngle !== null ? Math.round(kneeAngle * 10) / 10 : null;
      angles.torsoAngle = torsoAngle !== null ? Math.round(torsoAngle * 10) / 10 : null;
      trackPrimaryAngle(kneeAngle);

      if (torsoAngle !== null && torsoAngle > 32) {
        faults.push("torso_lean");
      }

      if (kneeAngle !== null) {
        if (phase === "up") {
          if (kneeAngle < 145) {
            descending = true;
          }
          if (kneeAngle <= 105) {
            phase = "down";
            seenBottom = true;
            descending = false;
            shallowFlaggedThisRep = false;
          } else if (descending && !shallowFlaggedThisRep) {
            const turnedAround = kneeAngle >= repMinAngle + 10 || kneeAngle >= 155;
            if (turnedAround && repMinAngle >= 110 && repMinAngle <= 135) {
              faults.push("shallow_depth");
              if (kneeAngle >= 155) {
                descending = false;
                repMinAngle = Infinity;
                shallowFlaggedThisRep = false;
              } else {
                shallowFlaggedThisRep = true;
              }
            } else if (kneeAngle >= 155) {
              descending = false;
              repMinAngle = Infinity;
              shallowFlaggedThisRep = false;
            }
          } else if (shallowFlaggedThisRep) {
            if (kneeAngle >= 155) {
              descending = false;
              repMinAngle = Infinity;
              shallowFlaggedThisRep = false;
            } else {
              faults.push("shallow_depth");
            }
          }
        } else if (phase === "down") {
          if (kneeAngle >= 155 && seenBottom) {
            reps += 1;
            repJustCompleted = true;
            if (Number.isFinite(repMinAngle)) {
              depthAngles.push(repMinAngle);
            }
            phase = "up";
            seenBottom = false;
            descending = false;
            repMinAngle = Infinity;
            shallowFlaggedThisRep = false;
          }
        }
      }
    } else if (key === "bicep_curl") {
      const elbowAngle = computeAngleDeg(joints.shoulder, joints.elbow, joints.wrist);
      const elbowDrift = Math.abs(joints.elbow.x - joints.shoulder.x);
      primaryAngle = elbowAngle;
      angles.elbowAngle = elbowAngle !== null ? Math.round(elbowAngle * 10) / 10 : null;
      angles.elbowDrift = Math.round(elbowDrift * 1000) / 1000;
      trackPrimaryAngle(elbowAngle);

      if (elbowDrift > 0.12) {
        faults.push("elbow_swing");
      }

      if (elbowAngle !== null) {
        if (phase === "down") {
          if (elbowAngle <= 58) {
            phase = "up";
            seenBottom = true;
            repMaxAngle = -Infinity;
            incompleteFlaggedThisRep = false;
          }
        } else if (phase === "up") {
          if (elbowAngle > repMaxAngle) repMaxAngle = elbowAngle;
          if (elbowAngle >= 145 && seenBottom) {
            reps += 1;
            repJustCompleted = true;
            if (Number.isFinite(repMinAngle)) {
              depthAngles.push(repMinAngle);
            }
            phase = "down";
            seenBottom = false;
            repMinAngle = Infinity;
            repMaxAngle = -Infinity;
            incompleteFlaggedThisRep = false;
          } else if (
            repMaxAngle >= 90 &&
            repMaxAngle < 140 &&
            elbowAngle <= repMaxAngle - 10
          ) {
            faults.push("incomplete_extension");
            incompleteFlaggedThisRep = true;
          } else if (incompleteFlaggedThisRep && elbowAngle < 145) {
            faults.push("incomplete_extension");
          }
        }
      }
    } else if (key === "shoulder_press") {
      const elbowAngle = computeAngleDeg(joints.shoulder, joints.elbow, joints.wrist);
      const wristAboveShoulder = joints.wrist.y < joints.shoulder.y;
      primaryAngle = elbowAngle;
      angles.elbowAngle = elbowAngle !== null ? Math.round(elbowAngle * 10) / 10 : null;
      trackPrimaryAngle(elbowAngle);

      const leftArmVisible = hasVisibleJoints(landmarks, SIDE_JOINTS.shoulder_press.left);
      const rightArmVisible = hasVisibleJoints(landmarks, SIDE_JOINTS.shoulder_press.right);
      if (leftArmVisible && rightArmVisible) {
        const leftAngle = computeAngleDeg(
          landmarks[LANDMARK.LEFT_SHOULDER],
          landmarks[LANDMARK.LEFT_ELBOW],
          landmarks[LANDMARK.LEFT_WRIST]
        );
        const rightAngle = computeAngleDeg(
          landmarks[LANDMARK.RIGHT_SHOULDER],
          landmarks[LANDMARK.RIGHT_ELBOW],
          landmarks[LANDMARK.RIGHT_WRIST]
        );
        const wristDiffY = Math.abs(
          landmarks[LANDMARK.LEFT_WRIST].y - landmarks[LANDMARK.RIGHT_WRIST].y
        );
        if (
          (leftAngle !== null && rightAngle !== null && Math.abs(leftAngle - rightAngle) > 25) ||
          wristDiffY > 0.08
        ) {
          faults.push("uneven_arms");
        }
      }

      if (elbowAngle !== null) {
        if (elbowAngle <= 100) {
          if (pressing && !incompleteFlaggedThisRep && repMaxAngle >= 120 && repMaxAngle < 155) {
            faults.push("incomplete_lockout");
          }
          phase = "down";
          seenBottom = true;
          pressing = false;
          repMaxAngle = -Infinity;
          incompleteFlaggedThisRep = false;
        } else if (phase === "down") {
          if (elbowAngle > 110 && wristAboveShoulder) {
            pressing = true;
          }
          if (elbowAngle > repMaxAngle) repMaxAngle = elbowAngle;
          if (seenBottom && elbowAngle >= 155 && wristAboveShoulder) {
            reps += 1;
            repJustCompleted = true;
            depthAngles.push(elbowAngle);
            phase = "up";
            seenBottom = false;
            pressing = false;
            repMaxAngle = -Infinity;
            incompleteFlaggedThisRep = false;
          } else if (
            pressing &&
            repMaxAngle >= 120 &&
            repMaxAngle < 155 &&
            elbowAngle <= repMaxAngle - 10
          ) {
            faults.push("incomplete_lockout");
            incompleteFlaggedThisRep = true;
          } else if (incompleteFlaggedThisRep && !(elbowAngle >= 155 && wristAboveShoulder)) {
            faults.push("incomplete_lockout");
          }
        }
      }
    }

    const primaryFault = faults.length > 0 ? faults[0] : null;
    let shouldSpeakFault = false;
    let speakFault = null;

    if (primaryFault) {
      if (primaryFault === activeFault) {
        faultStreak += 1;
      } else {
        activeFault = primaryFault;
        faultStreak = 1;
      }
      if (faultStreak === MIN_FAULT_STREAK) {
        faultCounts[primaryFault] = (faultCounts[primaryFault] || 0) + 1;
      }
      if (faultStreak >= MIN_FAULT_STREAK && safeNow - lastSpokenAt >= SPEAK_COOLDOWN_MS) {
        shouldSpeakFault = true;
        speakFault = primaryFault;
        lastSpokenAt = safeNow;
      }
    } else {
      activeFault = null;
      faultStreak = 0;
    }

    return {
      exercise: key,
      side,
      phase,
      reps,
      angle: primaryAngle !== null ? Math.round(primaryAngle * 10) / 10 : null,
      angles,
      activeFault,
      faults,
      visibilityWarning: null,
      shouldSpeakFault,
      speakFault,
      repJustCompleted
    };
  }

  function getSummary() {
    const avgDepthAngle =
      depthAngles.length > 0
        ? Math.round(depthAngles.reduce((sum, a) => sum + a, 0) / depthAngles.length)
        : null;
    const durationSeconds =
      startTimeMs !== null && lastTimeMs !== null
        ? Math.max(0, Math.round((lastTimeMs - startTimeMs) / 1000))
        : 0;
    return {
      exercise: key,
      reps,
      avgDepthAngle,
      minAngle: Number.isFinite(minAngle) ? Math.round(minAngle) : null,
      maxAngle: Number.isFinite(maxAngle) ? Math.round(maxAngle) : null,
      faults: { ...faultCounts },
      durationSeconds
    };
  }

  return {
    update,
    getSummary,
    reset
  };
}
