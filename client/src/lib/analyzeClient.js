export class AnalyzeError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "AnalyzeError";
    this.code = code || "ANALYZE_FAILED";
    this.status = status;
  }
}

/**
 * Split an incremental NDJSON text buffer into complete parsed objects and trailing remainder.
 * @param {string} buffer
 * @returns {{ events: Array<object>, remainder: string }}
 */
export function parseNdjsonChunk(buffer) {
  const lines = buffer.split("\n");
  const remainder = lines.pop() ?? "";
  const events = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    events.push(JSON.parse(line));
  }

  return { events, remainder };
}

/**
 * Upload a prepared photo to POST /api/analyze with NDJSON stage streaming.
 * @param {{
 *   blob: Blob,
 *   filename: string,
 *   deviceId: string,
 *   signal?: AbortSignal,
 *   onStage?: (stage: { stage: string, message: string }) => void,
 *   fetchImpl?: typeof fetch
 * }} params
 * @returns {Promise<{ items: Array<object>, totals: object }>}
 */
export async function analyzePlatePhoto({
  blob,
  filename,
  deviceId,
  signal,
  onStage,
  fetchImpl = globalThis.fetch
}) {
  const formData = new FormData();
  formData.append("photo", blob, filename || "plate.jpg");

  const headers = {
    Accept: "application/x-ndjson"
  };
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }

  let response;
  try {
    response = await fetchImpl("/api/analyze", {
      method: "POST",
      headers,
      body: formData,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new AnalyzeError("NETWORK_ERROR", "Could not reach the server. Check your connection and try again.");
  }

  const contentType = response.headers?.get("content-type") || "";

  if (!response.ok) {
    let errorBody = null;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = null;
    }
    const code = errorBody?.error?.code || "SERVER_ERROR";
    const message =
      errorBody?.error?.message || `Analysis failed with status ${response.status}. Please try again.`;
    throw new AnalyzeError(code, message, response.status);
  }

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
        throw new AnalyzeError(
          evt.error?.code || "ANALYZE_FAILED",
          evt.error?.message || "Could not analyze this photo. Please try again."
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
      if (err?.name === "AbortError" || err instanceof AnalyzeError) {
        throw err;
      }
      throw new AnalyzeError("STREAM_ERROR", "Connection interrupted while reading analysis results.");
    }

    if (!finalResult) {
      throw new AnalyzeError("INCOMPLETE_STREAM", "Analysis ended before results arrived. Please try again.");
    }
    return finalResult;
  }

  const data = await response.json();
  if (data?.error) {
    throw new AnalyzeError(data.error.code, data.error.message, response.status);
  }
  return data;
}
