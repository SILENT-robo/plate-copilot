/**
 * Runtime configuration loader for Plate Copilot server.
 */

export const DEFAULT_PORT = 8080;
export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_FIND_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_PORTION_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_MENU_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_PLAN_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_TEXT_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_WORKOUT_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const DEFAULT_VIDEO_MODEL = 'veo-3.1-fast-generate-001';
export const DEFAULT_FALLBACK_VIDEO_MODEL = 'veo-3.0-fast-generate-001';
export const DEFAULT_VIDEO_LOCATION = 'us-central1';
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

  return {
    port: parsePositiveInt(env.PORT, DEFAULT_PORT),
    useVertexAi,
    project,
    location,
    apiKey,
    findModel: trimOrEmpty(env.GEMINI_FIND_MODEL) || DEFAULT_FIND_MODEL,
    portionModel: trimOrEmpty(env.GEMINI_PORTION_MODEL) || DEFAULT_PORTION_MODEL,
    menuModel: trimOrEmpty(env.GEMINI_MENU_MODEL) || DEFAULT_MENU_MODEL,
    planModel: trimOrEmpty(env.GEMINI_PLAN_MODEL) || DEFAULT_PLAN_MODEL,
    textLogModel: trimOrEmpty(env.GEMINI_TEXT_MODEL) || DEFAULT_TEXT_MODEL,
    workoutModel: trimOrEmpty(env.GEMINI_WORKOUT_MODEL) || DEFAULT_WORKOUT_MODEL,
    ttsModel: trimOrEmpty(env.GEMINI_TTS_MODEL) || DEFAULT_TTS_MODEL,
    videoModel: trimOrEmpty(env.GEMINI_VIDEO_MODEL) || DEFAULT_VIDEO_MODEL,
    fallbackVideoModel:
      trimOrEmpty(env.GEMINI_FALLBACK_VIDEO_MODEL) || DEFAULT_FALLBACK_VIDEO_MODEL,
    videoLocation: trimOrEmpty(env.GEMINI_VIDEO_LOCATION) || DEFAULT_VIDEO_LOCATION,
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
 * Returns true if either Vertex AI (with project) or GEMINI_API_KEY is configured.
 * @param {ReturnType<typeof loadConfig>} config
 */
export function isGeminiConfigured(config) {
  if (config.useVertexAi) {
    return Boolean(config.project);
  }
  return Boolean(config.apiKey);
}
