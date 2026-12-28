import { generateUuidV4 } from "./uuid.js";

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
 * Sanitize optional menu dish name hints for /api/analyze:
 * max 40 names of max 80 chars each.
 * @param {Array<string>} [hints]
 * @returns {Array<string>}
 */
export function sanitizeAnalyzeHints(hints) {
  if (!Array.isArray(hints)) return [];
  const cleaned = [];
  const seen = new Set();
  for (const raw of hints) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().slice(0, 80);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
    if (cleaned.length >= 40) break;
  }
  return cleaned;
}

/**
 * Upload a prepared photo to POST /api/analyze with NDJSON stage streaming.
 * If the stream breaks or ends early, retries once automatically without streaming
 * using the same X-Request-Id so the server returns its cached reply immediately.
 * @param {{
 *   blob: Blob,
 *   filename: string,
 *   deviceId: string,
 *   requestId?: string,
 *   hints?: Array<string>,
 *   signal?: AbortSignal,
 *   onStage?: (stage: { stage: string, message: string, foundItems?: Array<object> }) => void,
 *   onDraft?: (draft: { items: Array<object>, totals: object }) => void,
 *   fetchImpl?: typeof fetch
 * }} params
 * @returns {Promise<{ items: Array<object>, totals: object, checked?: boolean }>}
 */
export async function analyzePlatePhoto({
  blob,
  filename,
  deviceId,
  requestId,
  hints,
  barcode,
  signal,
  onStage,
  onDraft,
  fetchImpl = globalThis.fetch
}) {
  const safeHints = sanitizeAnalyzeHints(hints);
  const effectiveRequestId =
    (typeof requestId === "string" && requestId.trim()) || generateUuidV4();

  const buildFormData = () => {
    const formData = new FormData();
    formData.append("photo", blob, filename || "plate.jpg");
    if (safeHints.length > 0) {
      formData.append("hints", JSON.stringify(safeHints));
    }
    if (typeof barcode === "string" && barcode.trim()) {
      formData.append("barcode", barcode.trim());
    }
    return formData;
  };

  const buildHeaders = (accept) => {
    const headers = {
      Accept: accept,
      "X-Request-Id": effectiveRequestId
    };
    if (deviceId) {
      headers["X-Device-Id"] = deviceId;
    }
    return headers;
  };

  async function readJsonResult(response) {
    if (!response.ok) {
      let errorBody = null;
      try {
        errorBody = await response.json();
      } catch {
        errorBody = null;
      }
      const code = errorBody?.error?.code || "SERVER_ERROR";
      const message =
        errorBody?.error?.message || "Could not analyze this photo. Please try again.";
      throw new AnalyzeError(code, message, response.status);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new AnalyzeError("UNREADABLE_REPLY", "Could not read analysis results. Please try again.");
    }
    if (data?.error) {
      throw new AnalyzeError(data.error.code, data.error.message, response.status);
    }
    return data;
  }

  async function retryWithoutStreaming() {
    if (signal?.aborted) {
      const abortErr = new Error("Request cancelled.");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    let fallbackResponse;
    try {
      fallbackResponse = await fetchImpl("/api/analyze", {
        method: "POST",
        headers: buildHeaders("application/json"),
        body: buildFormData(),
        signal
      });
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new AnalyzeError(
        "NETWORK_ERROR",
        "Connection interrupted while reading analysis results. Please try again."
      );
    }
    return readJsonResult(fallbackResponse);
  }

  let response;
  try {
    response = await fetchImpl("/api/analyze", {
      method: "POST",
      headers: buildHeaders("application/x-ndjson"),
      body: buildFormData(),
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new AnalyzeError("NETWORK_ERROR", "Could not reach the server. Check your connection and try again.");
  }

  const contentType = response.headers?.get("content-type") || "";

  if (!response.ok) {
    return readJsonResult(response);
  }

  if (contentType.includes("application/x-ndjson") && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult = null;
    let receivedResult = false;
    let streamError = null;

    const handleEvent = (evt) => {
      if (!evt || typeof evt !== "object") return;
      if (evt.type === "stage") {
        const stagePayload = { stage: evt.stage, message: evt.message };
        if (Array.isArray(evt.foundItems)) {
          stagePayload.foundItems = evt.foundItems;
        }
        onStage?.(stagePayload);
      } else if (evt.type === "draft") {
        if (!receivedResult && evt.data && typeof evt.data === "object") {
          onDraft?.(evt.data);
        }
      } else if (evt.type === "result") {
        receivedResult = true;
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
      streamError = new AnalyzeError(
        "STREAM_ERROR",
        "Connection interrupted while reading analysis results. Please try again."
      );
    }

    if (streamError || !finalResult) {
      return retryWithoutStreaming();
    }
    return finalResult;
  }

  return readJsonResult(response);
}
