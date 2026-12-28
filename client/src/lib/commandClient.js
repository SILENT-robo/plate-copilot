import { buildCommandContext } from "../agent/privacyGuard.js";
import { sanitizeAnalyzeHints } from "./analyzeClient.js";
import { resolveFoods } from "./foodsResolveClient.js";

const MAX_COMMAND_TEXT_LENGTH = 500;
const MAX_RESOLVE_NAMES = 40;
const MAX_HISTORY_ENTRIES = 8; // up to 4 user+assistant pairs
const MAX_HISTORY_SUMMARY_LEN = 240;
const MAX_TOOL_RESULTS = 12;

export class CommandError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "CommandError";
    this.code = code || "COMMAND_FAILED";
    this.status = status;
  }
}

function sanitizeHistory(history) {
  if (!Array.isArray(history) || history.length === 0) return [];
  const out = [];
  for (const entry of history.slice(-MAX_HISTORY_ENTRIES)) {
    if (!entry || typeof entry !== "object") continue;
    const role = entry.role === "assistant" ? "assistant" : entry.role === "user" ? "user" : null;
    if (!role) continue;
    const summary = String(entry.summary || entry.text || "")
      .replace(/[\u0000-\u001F\u007F<>]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_HISTORY_SUMMARY_LEN);
    if (!summary) continue;
    out.push({ role, summary });
  }
  return out;
}

function sanitizeToolResults(toolResults) {
  if (!Array.isArray(toolResults) || toolResults.length === 0) return [];
  const out = [];
  for (const item of toolResults.slice(0, MAX_TOOL_RESULTS)) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 64) : "";
    if (!name) continue;
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 80) : `call-${out.length + 1}`;
    out.push({
      id,
      name,
      result: item.result && typeof item.result === "object" ? item.result : { value: item.result ?? null }
    });
  }
  return out;
}

/**
 * Send a voice recording (audioBlob) or text command to POST /api/command.
 * Context is strictly allowlisted via buildCommandContext() so PII never leaves the browser.
 * Supports multi-step Round 5 protocol (`history`, `round`, `toolResults`, `conversationState`).
 *
 * @param {{
 *   text?: string,
 *   audioBlob?: Blob | null,
 *   hints?: Array<string>,
 *   context?: object | null,
 *   history?: Array<{ role: 'user'|'assistant', summary: string }>,
 *   round?: number,
 *   toolResults?: Array<{ id: string, name: string, result: object }>,
 *   conversationState?: unknown,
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
  history = [],
  round = 0,
  toolResults = [],
  conversationState = null,
  deviceId = "",
  signal,
  fetchImpl = globalThis.fetch
} = {}) {
  const safeHints = sanitizeAnalyzeHints(hints);
  const safeContext = context ? buildCommandContext(context, context.targets) : null;
  const safeHistory = sanitizeHistory(history);
  const safeToolResults = sanitizeToolResults(toolResults);
  const safeRound = Number.isInteger(round) && round >= 0 && round <= 10 ? round : 0;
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
    if (safeHistory.length > 0) {
      formData.append("history", JSON.stringify(safeHistory));
    }
    if (safeRound > 0) {
      formData.append("round", String(safeRound));
    }
    if (safeToolResults.length > 0) {
      formData.append("toolResults", JSON.stringify(safeToolResults));
    }
    if (conversationState !== null && conversationState !== undefined) {
      formData.append("conversationState", JSON.stringify(conversationState));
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
    if (safeHistory.length > 0) {
      payload.history = safeHistory;
    }
    if (safeRound > 0) {
      payload.round = safeRound;
    }
    if (safeToolResults.length > 0) {
      payload.toolResults = safeToolResults;
    }
    if (conversationState !== null && conversationState !== undefined) {
      payload.conversationState = conversationState;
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
