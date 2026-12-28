/**
 * Error types and safe upstream error mapping.
 * Never exposes upstream text, stack traces, or credentials.
 */

export class AppError extends Error {
  /**
   * @param {string} code
   * @param {number} status
   * @param {string} message
   * @param {{ retryAfterSeconds?: number }} [options]
   */
  constructor(code, status, message, { retryAfterSeconds } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    if (Number.isInteger(retryAfterSeconds) && retryAfterSeconds > 0) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export function formatErrorBody(code, message) {
  return {
    error: {
      code,
      message,
    },
  };
}

const PER_DAY_TEXT_RE = /PerDay|requests_per_day|\bper\s+day\b|\bdaily\s+(?:limit|quota)\b/i;

function containsPerDayQuotaId(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) {
    return false;
  }
  if (typeof value === 'string') {
    if (value.includes('PerDay') || PER_DAY_TEXT_RE.test(value)) {
      if (value.trim().startsWith('{') || value.trim().startsWith('[')) {
        try {
          const parsed = JSON.parse(value);
          return containsPerDayQuotaId(parsed, depth + 1);
        } catch {
          return /quotaId["']?\s*:\s*["'][^"']*PerDay/i.test(value) || PER_DAY_TEXT_RE.test(value);
        }
      }
      return PER_DAY_TEXT_RE.test(value);
    }
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsPerDayQuotaId(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (typeof value.quotaId === 'string' && value.quotaId.includes('PerDay')) {
      return true;
    }
    if (typeof value.quotaMetric === 'string' && value.quotaMetric.toLowerCase().includes('per_day')) {
      return true;
    }
    if (typeof value.quota_metric === 'string' && value.quota_metric.toLowerCase().includes('per_day')) {
      return true;
    }
    return Object.values(value).some((v) => containsPerDayQuotaId(v, depth + 1));
  }
  return false;
}

export function isPerDayRateLimitError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  return (
    containsPerDayQuotaId(err.details) ||
    containsPerDayQuotaId(err.error) ||
    containsPerDayQuotaId(err.message)
  );
}

export function getUpstreamStatus(err) {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  if (typeof err.status === 'number') {
    return err.status;
  }
  if (typeof err.statusCode === 'number') {
    return err.statusCode;
  }
  if (err.error && typeof err.error.code === 'number') {
    return err.error.code;
  }
  return undefined;
}

export function isTimeoutError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  return (
    err.code === 'TIMEOUT' ||
    err.name === 'TimeoutError' ||
    err.code === 'ETIMEDOUT' ||
    err.code === 'UND_ERR_HEADERS_TIMEOUT' ||
    err.code === 'UND_ERR_BODY_TIMEOUT'
  );
}

export function isAbortError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  return err.name === 'AbortError' || err.code === 'ABORT_ERR';
}

const DAMAGED_IMAGE_UPSTREAM_RE =
  /unable to process input image|cannot decode image|could not decode|invalid image|corrupt(?:ed)?\s+image|damaged\s+image|image\s+decoding\s+failed|unsupported\s+image/i;

/**
 * Maps any internal or upstream Gemini error into a safe AppError.
 * @param {unknown} err
 * @returns {AppError}
 */
export function mapToAppError(err) {
  if (err instanceof AppError) {
    return err;
  }

  if (
    err &&
    typeof err === 'object' &&
    (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400))
  ) {
    return new AppError('INVALID_REQUEST', 400, 'Invalid JSON request body.');
  }

  if (
    err &&
    typeof err === 'object' &&
    err.type === 'entity.too.large'
  ) {
    return new AppError('INVALID_REQUEST', 400, 'Request body is too large.');
  }

  if (isTimeoutError(err)) {
    return new AppError(
      'TIMEOUT',
      504,
      'This photo took too long to analyze. Please try again.'
    );
  }

  const status = getUpstreamStatus(err);

  if (status === 400) {
    const rawMsg = String(err?.message || err?.error?.message || '');
    if (DAMAGED_IMAGE_UPSTREAM_RE.test(rawMsg)) {
      return new AppError(
        'DAMAGED_IMAGE',
        400,
        'This photo is damaged. Take it again or choose another.'
      );
    }
  }

  if (status === 402) {
    return new AppError(
      'BILLING_ERROR',
      402,
      'The meal analysis service is temporarily unavailable due to a billing issue.'
    );
  }

  if (status === 401 || status === 403) {
    return new AppError(
      'ACCESS_DENIED',
      403,
      'The meal analysis service could not authorize this request.'
    );
  }

  if (status === 429) {
    if (isPerDayRateLimitError(err)) {
      return new AppError(
        'RATE_LIMIT_DAILY',
        429,
        'The free limit for today is used up. You can still add food from the list.'
      );
    }
    return new AppError(
      'RATE_LIMIT_MINUTE',
      429,
      'Lots of people are using this right now. Try again in a minute.'
    );
  }

  if (status === 504) {
    return new AppError(
      'TIMEOUT',
      504,
      'This photo took too long to analyze. Please try again.'
    );
  }

  return new AppError(
    'UPSTREAM_ERROR',
    502,
    'Could not analyze the meal right now. Please try again.'
  );
}
