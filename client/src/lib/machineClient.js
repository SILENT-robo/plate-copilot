import { parseNdjsonChunk } from "./analyzeClient.js";

export class MachineClientError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "MachineClientError";
    this.code = code || "MACHINE_REQUEST_FAILED";
    this.status = status;
  }
}

function buildHeaders(deviceId, extra = {}) {
  const headers = { ...extra };
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }
  return headers;
}

async function throwResponseError(response, fallbackMessage) {
  let errorBody = null;
  try {
    errorBody = await response.json();
  } catch {
    errorBody = null;
  }
  const code = errorBody?.error?.code || "SERVER_ERROR";
  const message =
    errorBody?.error?.message || fallbackMessage || `Request failed with status ${response.status}. Please try again.`;
  throw new MachineClientError(code, message, response.status);
}

async function sendJsonRequest(url, payload, { deviceId, signal, fetchImpl = globalThis.fetch, fallbackMessage } = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: buildHeaders(deviceId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new MachineClientError(
      "NETWORK_ERROR",
      "Could not reach the server. Check your connection and try again."
    );
  }

  if (!response.ok) {
    await throwResponseError(response, fallbackMessage);
  }

  const data = await response.json();
  if (data?.error) {
    throw new MachineClientError(data.error.code, data.error.message, response.status);
  }
  return data;
}

/**
 * Identify a gym machine from a photo via multipart POST /api/machine/identify.
 */
export async function identifyGymMachine({
  file,
  includeAudio = true,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const formData = new FormData();
  if (file) {
    formData.append("photo", file, file.name || "machine.jpg");
  }
  formData.append("includeAudio", includeAudio ? "true" : "false");

  let response;
  try {
    response = await fetchImpl("/api/machine/identify", {
      method: "POST",
      headers: buildHeaders(deviceId),
      body: formData,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new MachineClientError(
      "NETWORK_ERROR",
      "Could not reach the server. Check your connection and try again."
    );
  }

  if (!response.ok) {
    await throwResponseError(response, `Machine identification failed with status ${response.status}.`);
  }

  const data = await response.json();
  if (data?.error) {
    throw new MachineClientError(data.error.code, data.error.message, response.status);
  }
  return data;
}

/**
 * Generate a demo video for a gym machine via multipart POST /api/machine/demo-video
 * with NDJSON stage streaming.
 */
export async function generateMachineDemoVideo({
  file,
  machineName = "",
  howToSteps = [],
  deviceId,
  onStage,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const formData = new FormData();
  if (file) {
    formData.append("photo", file, file.name || "machine.jpg");
  }
  formData.append("machineName", String(machineName || ""));
  formData.append("howToSteps", JSON.stringify(Array.isArray(howToSteps) ? howToSteps : []));

  let response;
  try {
    response = await fetchImpl("/api/machine/demo-video", {
      method: "POST",
      headers: buildHeaders(deviceId, { Accept: "application/x-ndjson" }),
      body: formData,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new MachineClientError(
      "NETWORK_ERROR",
      "Could not reach the server. Check your connection and try again."
    );
  }

  if (!response.ok) {
    await throwResponseError(response, `Demo video generation failed with status ${response.status}.`);
  }

  const contentType = response.headers?.get("content-type") || "";
  if (contentType.includes("application/x-ndjson") && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult = null;

    const handleEvent = (evt) => {
      if (!evt || typeof evt !== "object") return;
      if (evt.type === "stage") {
        onStage?.({ stage: evt.stage, message: evt.message });
      } else if (evt.type === "result") {
        finalResult = evt.data;
      } else if (evt.type === "error") {
        throw new MachineClientError(
          evt.error?.code || "DEMO_VIDEO_FAILED",
          evt.error?.message || "Could not generate demo video. Please try again.",
          response.status
        );
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, remainder } = parseNdjsonChunk(buffer);
        buffer = remainder;
        for (const evt of events) {
          handleEvent(evt);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        const { events } = parseNdjsonChunk(`${buffer}\n`);
        for (const evt of events) {
          handleEvent(evt);
        }
      }
    } catch (err) {
      if (err?.name === "AbortError" || err instanceof MachineClientError) {
        throw err;
      }
      throw new MachineClientError(
        "STREAM_ERROR",
        "Connection interrupted while reading demo video status."
      );
    }

    if (!finalResult) {
      throw new MachineClientError(
        "INCOMPLETE_STREAM",
        "Demo video generation ended before results arrived. Please try again."
      );
    }
    return finalResult;
  }

  const data = await response.json();
  if (data?.error) {
    throw new MachineClientError(data.error.code, data.error.message, response.status);
  }
  return data;
}

/**
 * Sync workouts from the Hevy API via JSON POST /api/hevy/sync.
 */
export async function syncHevyApiWorkouts({
  apiKey,
  pageSize = 10,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  return sendJsonRequest(
    "/api/hevy/sync",
    { apiKey, pageSize },
    {
      deviceId,
      signal,
      fetchImpl,
      fallbackMessage: "Could not sync workouts from Hevy."
    }
  );
}

/**
 * Request a tailored workout recommendation via JSON POST /api/workout/recommend.
 */
export async function fetchRecommendedWorkout({
  goal,
  activity,
  weightKg,
  targets,
  dayTotals,
  eatenDishes,
  workoutBurnToday,
  workoutBurnNeeded,
  deviceId,
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  return sendJsonRequest(
    "/api/workout/recommend",
    {
      goal,
      activity,
      weightKg,
      targets,
      dayTotals,
      eatenDishes,
      workoutBurnToday,
      workoutBurnNeeded
    },
    {
      deviceId,
      signal,
      fetchImpl,
      fallbackMessage: "Could not load workout recommendation."
    }
  );
}
