export class WorkoutClientError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "WorkoutClientError";
    this.code = code || "WORKOUT_REQUEST_FAILED";
    this.status = status;
  }
}

function buildHeaders(deviceId, isJson = false) {
  const headers = {};
  if (isJson) {
    headers["Content-Type"] = "application/json";
  }
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }
  return headers;
}

async function handleResponse(response) {
  if (!response.ok) {
    let errorBody = null;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = null;
    }
    const code = errorBody?.error?.code || "SERVER_ERROR";
    const message =
      errorBody?.error?.message || `Request failed with status ${response.status}. Please try again.`;
    throw new WorkoutClientError(code, message, response.status);
  }

  const data = await response.json();
  if (data?.error) {
    throw new WorkoutClientError(data.error.code, data.error.message, response.status);
  }
  return data;
}

async function sendRequest(url, options, fetchImpl = globalThis.fetch) {
  let response;
  try {
    response = await fetchImpl(url, options);
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new WorkoutClientError(
      "NETWORK_ERROR",
      "Could not reach the server. Check your connection and try again.",
      0
    );
  }
  return handleResponse(response);
}

function appendFrameBlobs(formData, frames) {
  if (!Array.isArray(frames)) return 0;
  let appended = 0;
  for (let i = 0; i < frames.length; i += 1) {
    const entry = frames[i];
    if (!entry) continue;
    const blob = entry.blob || entry;
    const filename = entry.filename || `frame-${i + 1}.jpg`;
    formData.append("frames", blob, filename);
    appended += 1;
  }
  return appended;
}

/**
 * Scan gym equipment photos/video keyframes via multipart POST /api/gym/scan.
 */
export async function scanGymEquipment({
  frames,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const formData = new FormData();
  const count = appendFrameBlobs(formData, frames);
  if (count === 0) {
    throw new WorkoutClientError("NO_FRAMES", "Please provide at least one image frame to scan.", 0);
  }

  return sendRequest(
    "/api/gym/scan",
    {
      method: "POST",
      headers: buildHeaders(deviceId, false),
      body: formData,
      signal
    },
    fetchImpl
  );
}

/**
 * Generate a personalized AI workout plan via JSON POST /api/workout/plan.
 */
export async function generateAiWorkoutPlan({
  equipment,
  goal,
  experience,
  daysPerWeek,
  minutesPerSession,
  focus,
  bodyContext,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const normalizedEquipment = Array.isArray(equipment)
    ? equipment
        .map((item) => (typeof item === "string" ? item.trim() : typeof item?.name === "string" ? item.name.trim() : ""))
        .filter(Boolean)
    : [];

  const payload = {
    equipment: normalizedEquipment,
    goal,
    experience,
    daysPerWeek,
    minutesPerSession,
    focus
  };
  if (bodyContext !== undefined && bodyContext !== null) {
    payload.bodyContext = bodyContext;
  }

  return sendRequest(
    "/api/workout/plan",
    {
      method: "POST",
      headers: buildHeaders(deviceId, true),
      body: JSON.stringify(payload),
      signal
    },
    fetchImpl
  );
}

/**
 * Request a live AI form-coach cue (with optional synthesized audio) via JSON POST /api/workout/coach-cue.
 */
export async function requestCoachCue({
  exercise,
  repCount,
  fault,
  jointAngles,
  includeAudio = true,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  return sendRequest(
    "/api/workout/coach-cue",
    {
      method: "POST",
      headers: buildHeaders(deviceId, true),
      body: JSON.stringify({
        exercise,
        repCount,
        fault,
        jointAngles,
        includeAudio
      }),
      signal
    },
    fetchImpl
  );
}

/**
 * Request a post-set AI form review via multipart POST /api/workout/form-review.
 */
export async function requestFormReview({
  frames = [],
  summary,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const formData = new FormData();
  appendFrameBlobs(formData, frames);

  let normalizedSummary = summary ?? {};
  if (
    normalizedSummary &&
    typeof normalizedSummary === "object" &&
    !Array.isArray(normalizedSummary) &&
    normalizedSummary.faults &&
    typeof normalizedSummary.faults === "object" &&
    !Array.isArray(normalizedSummary.faults)
  ) {
    normalizedSummary = {
      ...normalizedSummary,
      faults: Object.entries(normalizedSummary.faults).map(([label, count]) => ({
        label,
        count: typeof count === "number" && Number.isFinite(count) ? Math.max(0, Math.round(count)) : 1
      }))
    };
  }

  formData.append("summary", JSON.stringify(normalizedSummary));

  return sendRequest(
    "/api/workout/form-review",
    {
      method: "POST",
      headers: buildHeaders(deviceId, false),
      body: formData,
      signal
    },
    fetchImpl
  );
}

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Play base64 coach audio via HTMLAudioElement; falls back cleanly to window.speechSynthesis.
 * Returns a handle with stop() to interrupt playback safely.
 * @param {{ audioBase64?: string | null, audioMimeType?: string, fallbackText?: string, onDone?: () => void }} params
 * @returns {{ stop: () => void }}
 */
export function playCoachVoice({
  audioBase64,
  audioMimeType = "audio/wav",
  fallbackText = "",
  onDone
} = {}) {
  let finished = false;
  let audio = null;
  let objectUrl = null;
  let utterance = null;

  function finish() {
    if (finished) return;
    finished = true;
    if (objectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore revoke errors
      }
      objectUrl = null;
    }
    if (typeof onDone === "function") {
      onDone();
    }
  }

  function speakFallback() {
    const text = String(fallbackText || "").trim();
    const synth =
      typeof window !== "undefined" && window.speechSynthesis ? window.speechSynthesis : null;
    if (!text || !synth || typeof SpeechSynthesisUtterance === "undefined") {
      finish();
      return;
    }
    try {
      utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.05;
      utterance.onend = () => finish();
      utterance.onerror = () => finish();
      synth.speak(utterance);
    } catch {
      finish();
    }
  }

  if (audioBase64 && typeof Audio !== "undefined") {
    try {
      const blob = base64ToBlob(audioBase64, audioMimeType);
      objectUrl = URL.createObjectURL(blob);
      audio = new Audio(objectUrl);
      audio.onended = () => finish();
      audio.onerror = () => {
        if (!finished) {
          if (objectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objectUrl);
            objectUrl = null;
          }
          speakFallback();
        }
      };
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          if (!finished) {
            if (objectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
              URL.revokeObjectURL(objectUrl);
              objectUrl = null;
            }
            speakFallback();
          }
        });
      }
    } catch {
      speakFallback();
    }
  } else {
    speakFallback();
  }

  return {
    stop() {
      if (finished) return;
      if (audio) {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch {
          // Ignore pause errors
        }
        audio = null;
      }
      if (
        utterance &&
        typeof window !== "undefined" &&
        window.speechSynthesis &&
        typeof window.speechSynthesis.cancel === "function"
      ) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore cancel errors
        }
        utterance = null;
      }
      finish();
    }
  };
}
