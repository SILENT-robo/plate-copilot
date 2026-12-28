import { buildCommandContext } from "../agent/privacyGuard.js";
import { sanitizeAnalyzeHints } from "./analyzeClient.js";
import { resolveFoods } from "./foodsResolveClient.js";

const MAX_COMMAND_TEXT_LENGTH = 500;
const MAX_RESOLVE_NAMES = 40;

export class CommandError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "CommandError";
    this.code = code || "COMMAND_FAILED";
    this.status = status;
  }
}

/**
 * Send a voice recording (audioBlob) or text command to POST /api/command.
 * Context is strictly allowlisted via buildCommandContext() so PII never leaves the browser.
 * @param {{
 *   text?: string,
 *   audioBlob?: Blob | null,
 *   hints?: Array<string>,
 *   context?: object | null,
 *   deviceId?: string,
 *   signal?: AbortSignal,
 *   fetchImpl?: typeof fetch
 * }} params
 */
export async function sendVoiceOrTextCommand({
  text = "",
  audioBlob = null,
  hints = [],
  context = null,
  deviceId = "",
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const safeHints = sanitizeAnalyzeHints(hints);
  const safeContext = context ? buildCommandContext(context, context.targets) : null;
  const headers = {};
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }

  let body;
  if (audioBlob) {
    const formData = new FormData();
    formData.append("audio", audioBlob, "recording.wav");
    if (safeHints.length > 0) {
      formData.append("hints", JSON.stringify(safeHints));
    }
    if (safeContext) {
      formData.append("context", JSON.stringify(safeContext));
    }
    body = formData;
  } else {
    headers["Content-Type"] = "application/json";
    const payload = {
      text: String(text || "").trim().slice(0, MAX_COMMAND_TEXT_LENGTH),
      hints: safeHints
    };
    if (safeContext) {
      payload.context = safeContext;
    }
    body = JSON.stringify(payload);
  }

  let response;
  try {
    response = await fetchImpl("/api/command", {
      method: "POST",
      headers,
      body,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new CommandError(
      "NETWORK_ERROR",
      "Could not reach the server. Check your connection and try again."
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new CommandError(
      data?.error?.code || "COMMAND_FAILED",
      data?.error?.message || `Command failed with status ${response.status}. Please try again.`,
      response.status
    );
  }

  if (data?.error) {
    throw new CommandError(
      data.error.code || "COMMAND_FAILED",
      data.error.message || "Command failed. Please try again.",
      response.status
    );
  }

  return data;
}

/**
 * Look up nutrition & allergens from data/dishes.csv via POST /api/foods/resolve (zero Gemini calls).
 * @param {{ names?: Array<string>, signal?: AbortSignal, fetchImpl?: typeof fetch }} params
 */
export async function resolveDishByName({
  names = [],
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const limited = Array.isArray(names) ? names.slice(0, MAX_RESOLVE_NAMES) : [];
  return resolveFoods(limited, { signal, fetchImpl });
}
