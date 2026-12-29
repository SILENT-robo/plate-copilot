/**
 * Last-resort free Gemini Developer API key helper.
 * Used at most once per request after Vertex AI has failed for good
 * (never after caller 400 errors, safety blocks, or caller cancellations).
 * Never logs content, prompts, error details, or credentials.
 */

import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { DEFAULT_LAST_RESORT_MODEL } from './config.js';
import { getUpstreamStatus, isAbortError, isTimeoutError } from './errors.js';
import {
  DEFAULT_MINUTE_SKIP_MS,
  isRateLimitError,
  parseGemini429,
} from './geminiLimits.js';

export const LAST_RESORT_PHOTO_MENU_TIMEOUT_MS = 15_000;
export const LAST_RESORT_OTHER_TIMEOUT_MS = 8_000;

export const VERTEX_BILLING_RE =
  /billing|payment\s+required|account\s+not\s+active|delinquent|BILLING_DISABLED|ACCOUNT_STATE_INVALID/i;
export const VERTEX_DISABLED_RE =
  /SERVICE_DISABLED|project\b[^.\n]{0,40}\bdisabled|disabled\s+project|API\s+has\s+not\s+been\s+used|has\s+been\s+disabled|consumer\b[^.\n]{0,40}\bsuspended|CONSUMER_INVALID/i;
export const VERTEX_NO_CREDS_RE =
  /could not load the default credentials|unable to detect a project id|no credentials|missing credentials|default credentials|metadata\s+server|METADATA_SERVER|invalid_grant|ENOTFOUND\s+metadata\.google\.internal|failed to retrieve[^.\n]{0,40}token|unauthorized_client/i;

export const BACKUP_KEY_BILLING_RE =
  /\bbilling\b|BILLING_DISABLED|BILLING_NOT_ACTIVE|\bprepaid\b|\bprepayment\b|\bpayment[\s_-]+required\b|\bcredits?\b[^.\n]{0,30}\b(?:depleted|exhausted|run\s+out)\b|\b(?:depleted|exhausted)\b[^.\n]{0,30}\bcredits?\b|CREDITS?_(?:DEPLETED|EXHAUSTED)/i;
export const DEAD_KEY_RATE_LIMIT_RE =
  /RESOURCE_EXHAUSTED|RATE_LIMIT_EXCEEDED|QUOTA_EXCEEDED|QuotaFailure|GenerateRequestsPer(?:Day|Minute)|quota\s+exceeded|too\s+many\s+requests/i;
export const DEAD_KEY_RE =
  /API_KEY_INVALID|API_KEY_EXPIRED|API_KEY_REVOKED|API\s+key\s+(?:not\s+valid|invalid|expired|revoked)|invalid\s+api\s+key|SERVICE_DISABLED|CONSUMER_SUSPENDED|CONSUMER_INVALID|API\s+has\s+not\s+been\s+used|has\s+been\s+disabled|project\b[^.\n]{0,40}\bdisabled|disabled\s+project/i;

const SAFETY_ERROR_RE =
  /\b(?:SAFETY|PROHIBITED_CONTENT|BLOCKLIST|RECITATION|IMAGE_SAFETY|IMAGE_PROHIBITED_CONTENT|SPII|HARM_CATEGORY|JAILBREAK)\b|blocked\s+(?:by|due\s+to)\s+safety|safety\s+(?:block|filter|settings|violation)|prompt\s+(?:was\s+)?blocked/i;

const SAFETY_BLOCK_CODES = new Set(['SAFETY_BLOCK', 'PROHIBITED_CONTENT', 'SAFETY']);
const SAFETY_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
]);

export function collectErrorText(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => collectErrorText(item, depth + 1)).filter(Boolean).join(' ');
  }
  if (typeof value === 'object') {
    const parts = [];
    for (const key of ['message', 'status', 'code', 'reason', 'details', 'error']) {
      if (value[key] !== undefined) {
        const text = collectErrorText(value[key], depth + 1);
        if (text) parts.push(text);
      }
    }
    return parts.join(' ');
  }
  return '';
}

function scrubString(text, secrets) {
  if (typeof text !== 'string' || !text || secrets.length === 0) {
    return text;
  }
  let out = text;
  for (const secret of secrets) {
    if (secret && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

/**
 * Scrubs any configured API key values from an error before it propagates.
 * @param {unknown} err
 * @param {string[]} [secrets]
 */
export function sanitizeErrorSecrets(err, secrets = []) {
  const activeSecrets = Array.isArray(secrets)
    ? secrets.filter((s) => typeof s === 'string' && s.length > 0)
    : [];
  if (!err || typeof err !== 'object' || activeSecrets.length === 0) {
    return err;
  }
  const rawMessage = typeof err.message === 'string' ? err.message : '';
  const scrubbedMessage = scrubString(rawMessage, activeSecrets);
  const rawInnerMsg = typeof err.error?.message === 'string' ? err.error.message : undefined;
  const scrubbedInnerMsg =
    rawInnerMsg !== undefined ? scrubString(rawInnerMsg, activeSecrets) : undefined;

  if (scrubbedMessage === rawMessage && scrubbedInnerMsg === rawInnerMsg) {
    return err;
  }

  const sanitized = new Error(scrubbedMessage);
  sanitized.name = typeof err.name === 'string' ? err.name : 'Error';
  if (err.status !== undefined) sanitized.status = err.status;
  if (err.statusCode !== undefined) sanitized.statusCode = err.statusCode;
  if (err.code !== undefined) sanitized.code = err.code;
  if (err.details !== undefined) sanitized.details = err.details;
  if (err.error && typeof err.error === 'object') {
    sanitized.error = {
      ...err.error,
      ...(scrubbedInnerMsg !== undefined ? { message: scrubbedInnerMsg } : {}),
    };
  }
  if (err._backupAttempted) {
    Object.defineProperty(sanitized, '_backupAttempted', {
      value: true,
      enumerable: false,
      configurable: true,
    });
  }
  return sanitized;
}

function getDeveloperThinkingLevel(modelName) {
  return typeof modelName === 'string' && modelName.toLowerCase().includes('hydrogen')
    ? ThinkingLevel.LOW
    : ThinkingLevel.MINIMAL;
}

function cleanDeveloperModelName(modelName) {
  if (typeof modelName !== 'string' || !modelName.trim()) {
    return DEFAULT_LAST_RESORT_MODEL;
  }
  return modelName
    .trim()
    .replace(/^(?:projects\/[^/]+\/locations\/[^/]+\/)?publishers\/google\/models\//i, '')
    .replace(/^models\//i, '')
    .replace(/@[A-Za-z0-9._-]+$/, '');
}

function isKeyDeadError(err) {
  if (!err || typeof err !== 'object' || isAbortError(err) || isRateLimitError(err)) {
    return false;
  }
  const text = [
    err.message,
    err.code,
    err.name,
    err.reason,
    typeof err.status === 'string' ? err.status : '',
    collectErrorText(err.error),
    collectErrorText(err.details),
  ]
    .filter(Boolean)
    .join(' ');
  if (BACKUP_KEY_BILLING_RE.test(text) || getUpstreamStatus(err) === 402) {
    return false;
  }
  if (text && DEAD_KEY_RATE_LIMIT_RE.test(text)) {
    return false;
  }
  const status = getUpstreamStatus(err);
  if (status === 401 || status === 403) {
    return true;
  }
  if (status === 400 || status === undefined) {
    return Boolean(text && DEAD_KEY_RE.test(text));
  }
  return false;
}

/**
 * Returns true when an error indicates a Gemini safety / policy block.
 * @param {unknown} err
 */
export function isSafetyBlockError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (typeof err.code === 'string' && SAFETY_BLOCK_CODES.has(err.code)) {
    return true;
  }
  const text = [
    err.message,
    err.code,
    err.name,
    err.reason,
    typeof err.status === 'string' ? err.status : '',
    collectErrorText(err.error),
    collectErrorText(err.details),
  ]
    .filter(Boolean)
    .join(' ');
  return Boolean(text && SAFETY_ERROR_RE.test(text));
}

/**
 * Returns true when a Gemini response was blocked by safety filters.
 * @param {any} response
 */
export function isSafetyBlockedResponse(response) {
  if (!response || typeof response !== 'object') {
    return false;
  }
  const blockReason = response?.promptFeedback?.blockReason;
  if (typeof blockReason === 'string' && blockReason.trim() && blockReason.trim() !== 'BLOCK_REASON_UNSPECIFIED') {
    return true;
  }
  const finishReason = response?.candidates?.[0]?.finishReason;
  if (typeof finishReason === 'string' && SAFETY_FINISH_REASONS.has(finishReason.trim().toUpperCase())) {
    return true;
  }
  return false;
}

/**
 * Returns true when a Vertex failure should be tried once on the last-resort free key.
 * Eligible: 401, 402, 403, 404, 429, 5xx, timeouts, billing/project disabled, no credentials.
 * Excluded: plain 400 request errors, safety blocks, caller cancellations.
 * @param {unknown} err
 * @param {{ signal?: AbortSignal }} [options]
 */
export function isLastResortEligibleError(err, { signal } = {}) {
  if (signal?.aborted) {
    return false;
  }
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (isAbortError(err) && !isTimeoutError(err) && err.code !== 'TIMEOUT') {
    return false;
  }
  if (isSafetyBlockError(err)) {
    return false;
  }
  if (err.code === 'INVALID_REQUEST' || err.code === 'DAMAGED_IMAGE') {
    return false;
  }
  const text = [
    err.message,
    err.code,
    err.name,
    err.reason,
    typeof err.status === 'string' ? err.status : '',
    collectErrorText(err.error),
    collectErrorText(err.details),
  ]
    .filter(Boolean)
    .join(' ');
  const status = getUpstreamStatus(err);
  if (status === 400) {
    return Boolean(text && (VERTEX_BILLING_RE.test(text) || VERTEX_DISABLED_RE.test(text)));
  }
  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 429 ||
    (typeof status === 'number' && status >= 500)
  ) {
    return true;
  }
  if (isTimeoutError(err) || isRateLimitError(err)) {
    return true;
  }
  if (err.code === 'ERR_GOOGLE_AUTH_NO_CREDENTIALS' || err.name === 'GoogleAuthError') {
    return true;
  }
  if (
    text &&
    (VERTEX_BILLING_RE.test(text) || VERTEX_DISABLED_RE.test(text) || VERTEX_NO_CREDS_RE.test(text))
  ) {
    return true;
  }
  return false;
}

/**
 * Creates a standalone Gemini Developer API client for GEMINI_LAST_RESORT_API_KEY,
 * or null when unset.
 * @param {import('./config.js').loadConfig extends (...args: any) => infer R ? R : any} config
 * @param {typeof GoogleGenAI} [ClientClass]
 */
export function createLastResortClient(config, ClientClass = GoogleGenAI) {
  if (!config?.lastResortApiKey) {
    return null;
  }
  return new ClientClass({
    vertexai: false,
    apiKey: config.lastResortApiKey,
  });
}

/**
 * Creates the in-memory last-resort controller guarding rate limits, invalid keys,
 * per-job timeouts, single-attempt execution, and content-free logging.
 * @param {object} [options]
 */
export function createLastResortController({
  client = null,
  model = DEFAULT_LAST_RESORT_MODEL,
  secrets = [],
  now = () => Date.now(),
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
  log = (line) => console.log(line),
} = {}) {
  const mappedModel = cleanDeveloperModelName(model || DEFAULT_LAST_RESORT_MODEL);
  const thinkingLevel = getDeveloperThinkingLevel(mappedModel);
  let skipUntilMs = 0;
  let keyInvalid = false;

  function safeLog(job, outcome, ms) {
    if (typeof log !== 'function') return;
    try {
      const safeJob = typeof job === 'string' && /^[a-z0-9_]+$/i.test(job) ? job : 'unknown';
      const safeOutcome = typeof outcome === 'string' && /^[a-z0-9_]+$/i.test(outcome) ? outcome : 'error';
      log(`[last-resort] job=${safeJob} outcome=${safeOutcome} ms=${Math.max(0, Math.round(ms))}`);
    } catch {
      // Never let logging break error handling.
    }
  }

  return {
    isConfigured() {
      return Boolean(client);
    },

    isAvailable() {
      return Boolean(client) && !keyInvalid && now() >= skipUntilMs;
    },

    getModel() {
      return mappedModel;
    },

    /**
     * Tries the last-resort free key ONCE for a request that has failed on Vertex for good.
     * Always returns `{ ok: true, response, modelUsed }` or `{ ok: false, skipped }`,
     * except rethrowing caller abort errors when `signal` aborts.
     */
    async tryOnce({
      job,
      timeoutMs = LAST_RESORT_OTHER_TIMEOUT_MS,
      request,
      signal,
      validateResponse,
    }) {
      if (!client || keyInvalid || signal?.aborted) {
        return { ok: false, skipped: true };
      }
      if (now() < skipUntilMs) {
        return { ok: false, skipped: true };
      }

      const effectiveTimeoutMs =
        typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
          ? timeoutMs
          : LAST_RESORT_OTHER_TIMEOUT_MS;

      const { purpose: _removedPurpose, ...restRequest } = request || {};
      const startMs = now();
      const attemptController = new AbortController();
      let timedOut = false;
      let timer = null;
      let rejectRace;
      const raceCancelPromise = new Promise((_, reject) => {
        rejectRace = reject;
      });

      const onCallerAbort = () => {
        const abortErr = signal.reason || new DOMException('Request cancelled', 'AbortError');
        attemptController.abort(abortErr);
        rejectRace(abortErr);
      };

      if (signal) {
        signal.addEventListener('abort', onCallerAbort, { once: true });
      }

      timer = setTimer(() => {
        timedOut = true;
        const timeoutErr = new DOMException('Request timed out', 'TimeoutError');
        attemptController.abort(timeoutErr);
        rejectRace(timeoutErr);
      }, effectiveTimeoutMs);

      let response;
      try {
        response = await Promise.race([
          client.models.generateContent({
            ...restRequest,
            model: mappedModel,
            config: {
              ...(restRequest.config || {}),
              thinkingConfig: { thinkingLevel },
              httpOptions: {
                timeout: effectiveTimeoutMs,
                retryOptions: { attempts: 1 },
              },
              abortSignal: attemptController.signal,
            },
          }),
          raceCancelPromise,
        ]);
      } catch (err) {
        const safeErr = sanitizeErrorSecrets(err, secrets);
        const ms = now() - startMs;
        if (signal?.aborted) {
          safeLog(job, 'aborted', ms);
          throw signal.reason || new DOMException('Request cancelled', 'AbortError');
        }
        if (timedOut || isTimeoutError(safeErr)) {
          safeLog(job, 'timeout', ms);
          return { ok: false, skipped: false };
        }
        if (isRateLimitError(err)) {
          const ts = now();
          const parsed = parseGemini429(err, ts);
          const nextUntil =
            parsed.kind === 'day'
              ? parsed.resetAtMs
              : ts +
                (parsed.retryAfterMs !== null && parsed.retryAfterMs > 0
                  ? parsed.retryAfterMs
                  : DEFAULT_MINUTE_SKIP_MS);
          skipUntilMs = Math.max(skipUntilMs, nextUntil);
          safeLog(job, 'rate_limited', ms);
          return { ok: false, skipped: false };
        }
        if (isKeyDeadError(err)) {
          keyInvalid = true;
          safeLog(job, 'invalid_key', ms);
          return { ok: false, skipped: false };
        }
        safeLog(job, 'error', ms);
        return { ok: false, skipped: false };
      } finally {
        if (timer !== null) {
          clearTimer(timer);
        }
        if (signal) {
          signal.removeEventListener('abort', onCallerAbort);
        }
      }

      const ms = now() - startMs;
      if (isSafetyBlockedResponse(response)) {
        safeLog(job, 'safety_blocked', ms);
        return { ok: false, skipped: false };
      }

      if (typeof validateResponse === 'function') {
        try {
          validateResponse(response);
        } catch {
          safeLog(job, 'invalid_reply', ms);
          return { ok: false, skipped: false };
        }
      }

      safeLog(job, 'ok', ms);
      return { ok: true, response, modelUsed: mappedModel };
    },
  };
}
