/**
 * Runtime configuration loader for Plate Copilot server.
 */

export const DEFAULT_PORT = 8080;
export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_FIND_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_PORTION_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_MENU_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_PLAN_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_TEXT_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_COMMAND_STRONG_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash';
export const DEFAULT_FALLBACK_PHOTOS_PER_DAY = 80;
export const DEFAULT_FALLBACK_REQUESTS_PER_DAY = 300;
export const DEFAULT_LAST_RESORT_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_VERTEX_LOCATION = 'global';

function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function parseNonNegativeInt(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

function parseFallbackModel(value) {
  const trimmed = trimOrEmpty(value);
  if (!trimmed) {
    return DEFAULT_FALLBACK_MODEL;
  }
  if (trimmed.toLowerCase() === 'none') {
    return null;
  }
  return trimmed;
}

function trimOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Loads server configuration from an environment object.
 * @param {Record<string, string | undefined>} env
 */
export function loadConfig(env = process.env) {
  const useVertexAi = trimOrEmpty(env.GOOGLE_GENAI_USE_VERTEXAI).toLowerCase() === 'true';
  const project = trimOrEmpty(env.GOOGLE_CLOUD_PROJECT);
  const location = trimOrEmpty(env.GOOGLE_CLOUD_LOCATION) || DEFAULT_VERTEX_LOCATION;
  const apiKey = trimOrEmpty(env.GEMINI_API_KEY);
  const backupApiKey = trimOrEmpty(env.GEMINI_BACKUP_API_KEY);
  const spareApiKey = trimOrEmpty(env.GEMINI_SPARE_API_KEY);
  const backupKeyIsFree = trimOrEmpty(env.GEMINI_BACKUP_KEY_IS_FREE).toLowerCase() === 'true';
  const lastResortApiKey = trimOrEmpty(env.GEMINI_LAST_RESORT_API_KEY);
  const lastResortModel = trimOrEmpty(env.GEMINI_LAST_RESORT_MODEL) || DEFAULT_LAST_RESORT_MODEL;

  return {
    port: parsePositiveInt(env.PORT, DEFAULT_PORT),
    useVertexAi,
    project,
    location,
    apiKey,
    backupApiKey,
    spareApiKey,
    backupKeyIsFree,
    lastResortApiKey,
    lastResortModel,
    findModel: trimOrEmpty(env.GEMINI_FIND_MODEL) || DEFAULT_FIND_MODEL,
    portionModel: trimOrEmpty(env.GEMINI_PORTION_MODEL) || DEFAULT_PORTION_MODEL,
    menuModel: trimOrEmpty(env.GEMINI_MENU_MODEL) || DEFAULT_MENU_MODEL,
    planModel: trimOrEmpty(env.GEMINI_PLAN_MODEL) || DEFAULT_PLAN_MODEL,
    textLogModel: trimOrEmpty(env.GEMINI_TEXT_MODEL) || DEFAULT_TEXT_MODEL,
    commandStrongModel: trimOrEmpty(env.GEMINI_COMMAND_STRONG_MODEL) || DEFAULT_COMMAND_STRONG_MODEL,
    fallbackModel: parseFallbackModel(env.GEMINI_FALLBACK_MODEL),
    fallbackPhotosPerDay: parseNonNegativeInt(env.FALLBACK_PHOTOS_PER_DAY, DEFAULT_FALLBACK_PHOTOS_PER_DAY),
    fallbackRequestsPerDay: parseNonNegativeInt(env.FALLBACK_REQUESTS_PER_DAY, DEFAULT_FALLBACK_REQUESTS_PER_DAY),
    accountsGcsBucket: trimOrEmpty(env.ACCOUNTS_GCS_BUCKET),
    sessionSecret: trimOrEmpty(env.SESSION_SECRET),
    isProduction: trimOrEmpty(env.NODE_ENV).toLowerCase() === 'production',
    maxUploadBytes: parsePositiveInt(env.MAX_UPLOAD_BYTES, DEFAULT_MAX_UPLOAD_BYTES),
    rateLimits: {
      ipPerMin: parsePositiveInt(env.RATE_LIMIT_IP_PER_MIN, 30),
      ipPerDay: parsePositiveInt(env.RATE_LIMIT_IP_PER_DAY, 600),
      devicePerMin: parsePositiveInt(env.RATE_LIMIT_DEVICE_PER_MIN, 15),
      devicePerDay: parsePositiveInt(env.RATE_LIMIT_DEVICE_PER_DAY, 100),
    },
  };
}

/**
 * Returns true when GEMINI_BACKUP_API_KEY is configured.
 * @param {ReturnType<typeof loadConfig>} config
 */
export function isBackupConfigured(config) {
  return Boolean(config?.backupApiKey);
}

/**
 * Returns true when GEMINI_LAST_RESORT_API_KEY is configured.
 * @param {ReturnType<typeof loadConfig>} config
 */
export function isLastResortConfigured(config) {
  return Boolean(config?.lastResortApiKey);
}

/**
 * Returns true when a free Gemini API service key can be used
 * (GEMINI_SPARE_API_KEY is set, GEMINI_BACKUP_KEY_IS_FREE=true, or GEMINI_LAST_RESORT_API_KEY is set).
 * @param {ReturnType<typeof loadConfig>} config
 */
export function isFreeGeminiServiceConfigured(config) {
  return (
    Boolean(config?.spareApiKey) ||
    Boolean(config?.backupKeyIsFree) ||
    Boolean(config?.lastResortApiKey)
  );
}

/**
 * Returns true if Vertex AI (with project), GEMINI_API_KEY, or GEMINI_BACKUP_API_KEY is configured.
 * @param {ReturnType<typeof loadConfig>} config
 */
export function isGeminiConfigured(config) {
  const primaryConfigured = config.useVertexAi
    ? Boolean(config.project)
    : Boolean(config.apiKey);
  return primaryConfigured || isBackupConfigured(config);
}

/**
 * Returns how Gemini is reached ("vertex", "key", or null when unconfigured).
 * Never returns any credential or secret value.
 * @param {ReturnType<typeof loadConfig>} config
 * @returns {'vertex' | 'key' | null}
 */
export function getGeminiMode(config) {
  if (config?.useVertexAi && Boolean(config?.project)) {
    return 'vertex';
  }
  if (Boolean(config?.apiKey) || Boolean(config?.backupApiKey)) {
    return 'key';
  }
  return null;
}
