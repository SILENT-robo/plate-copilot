/**
 * Express application factory for Plate Copilot.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { createAccountStore } from './accountStore.js';
import { analyzeTrayPhoto, createAnalyzeResultCache } from './analyze.js';
import {
  DUMMY_PASSWORD_HASH,
  createSessionManager,
  hashPassword,
  sanitizeDisplayName,
  validateEmail,
  validatePassword,
  verifyPassword,
} from './auth.js';
import { MAX_AUDIO_BYTES, validateWavBuffer } from './audioValidation.js';
import { calculateDayPlan, calculateMealNutrition } from './calculate.js';
import { createCommandHandler } from './commandRoute.js';
import {
  getGeminiMode,
  isBackupConfigured,
  isFreeGeminiServiceConfigured,
  isGeminiConfigured,
  isLastResortConfigured,
  loadConfig,
} from './config.js';
import { getDefaultDishCatalog } from './dishes.js';
import { AppError, formatErrorBody, isAbortError, isTimeoutError, mapToAppError } from './errors.js';
import { createFoodShapeHandler } from './foodShapeRoute.js';
import { createOffClient } from './offClient.js';
import { openProductsDb } from './productsDb.js';
import { createProductResolver, createProductsRouter } from './productsRoute.js';
import { createSpaFallbackHandler, createStaticAssetMiddleware } from './staticAssets.js';
import { createGeminiAnalyzer, createGenAIClient, MENU_LINK_GEMINI_TIMEOUT_MS } from './gemini.js';
import { abortableSleep, createFallbackBudget, createGeminiLimitTracker } from './geminiLimits.js';
import { createLastResortClient, createLastResortController } from './lastResort.js';
import {
  DAMAGED_IMAGE_CODE,
  DAMAGED_IMAGE_MESSAGE,
  detectUploadMimeType,
  validateImageBuffer,
} from './imageValidation.js';
import {
  createAuthRateLimiter,
  createDeviceMinuteRateLimiter,
  createIpMinuteRateLimiter,
  createRateLimiter,
} from './rateLimit.js';
import {
  buildSectionsText,
  detectMultipleWeeksInText,
  extractDaySectionsFromText,
  extractHtmlMenuContent,
  extractPlainTextMenu,
  getKolkataDateInfo,
  getSiteFrontPageUrl,
  isSignInUrl,
  MAX_EXTRACTED_PAGE_CHARS,
  MENU_LINK_HALF_SPLIT_CHARS,
  splitMenuTextIntoTwoHalves,
} from './menuLinkExtract.js';
import {
  SAFE_FETCH_TIMEOUT_MS,
  SafeFetchError,
  safeFetch,
  validateMenuUrl,
} from './safeFetch.js';
import {
  parseAnalyzeHints,
  parseModelJson,
  validateCanteenOutput,
  validateCommandOutput,
  validateFoodsResolveRequest,
  validateLogTextRequest,
  validateMenuOutput,
  validatePlanOutput,
  validatePlanRequest,
  validatePortionOutput,
} from './validate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIENT_DIST_DIR = path.resolve(__dirname, '../../client/dist');

const CSP_HEADER = [
  "default-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

function wantsNdjson(req) {
  const accept = req.get('accept');
  return typeof accept === 'string' && accept.toLowerCase().includes('application/x-ndjson');
}

function writeNdjson(res, payload) {
  if (!res.writableEnded && !res.destroyed) {
    res.write(`${JSON.stringify(payload)}\n`);
  }
}

/**
 * Builds the configured Express app without listening on a socket.
 * Accepts optional overrides for offline automated testing.
 * @param {object} [options]
 */
export function createApp(options = {}) {
  const config = options.config ?? loadConfig(options.env ?? process.env);
  const geminiConfigured =
    options.geminiConfigured ??
    (Boolean(options.aiClient) || Boolean(options.analyzer) || isGeminiConfigured(config));

  const aiClient =
    options.aiClient !== undefined
      ? options.aiClient
      : geminiConfigured
        ? createGenAIClient(config, undefined, { now: options.now })
        : null;

  const limitTracker =
    options.limitTracker ??
    createGeminiLimitTracker({
      now: options.now,
    });
  const isVertexMode =
    Boolean(config.useVertexAi && config.project) ||
    aiClient?.getActiveMode?.() === 'vertex';
  const lastResortClient =
    options.lastResortClient !== undefined
      ? options.lastResortClient
      : isVertexMode && isLastResortConfigured(config)
        ? createLastResortClient(config)
        : null;
  const lastResort =
    options.lastResort !== undefined
      ? options.lastResort
      : lastResortClient
        ? createLastResortController({
            client: lastResortClient,
            model: config.lastResortModel,
            secrets: [
              config.apiKey,
              config.backupApiKey,
              config.spareApiKey,
              config.lastResortApiKey,
            ].filter(Boolean),
            now: options.now,
            setTimer: options.setTimer,
            clearTimer: options.clearTimer,
            log: options.logLastResort,
          })
        : null;
  const fallbackBudget =
    options.fallbackBudget ??
    createFallbackBudget({
      photosPerDay: config.fallbackPhotosPerDay,
      requestsPerDay: config.fallbackRequestsPerDay,
      now: options.now,
    });
  const sleep = options.sleep ?? abortableSleep;

  const planCache = new Map();
  const planInFlight = new Map();
  const MAX_PLAN_CACHE_ENTRIES = 200;

  const analyzer =
    options.analyzer ??
    createGeminiAnalyzer({
      aiClient,
      findModel: config.findModel,
      portionModel: config.portionModel,
      menuModel: config.menuModel,
      planModel: config.planModel,
      textLogModel: config.textLogModel,
      fallbackModel: config.fallbackModel,
      fallbackBudget,
      baseTimeoutMs: options.baseTimeoutMs,
      now: options.now,
      hydrogenPortionTimeoutMs: options.hydrogenPortionTimeoutMs,
      carefulPhotoTimeoutMs: options.carefulPhotoTimeoutMs ?? options.hydrogenPortionTimeoutMs,
      hydrogenPhotoMaxTries: options.hydrogenPhotoMaxTries,
      hydrogenPhotoRetryWindowMs: options.hydrogenPhotoRetryWindowMs,
      hydrogenFallbackStartMs: options.hydrogenFallbackStartMs,
      hydrogenAfterFallbackGraceMs: options.hydrogenAfterFallbackGraceMs,
      limitTracker,
      lastResort,
      sleep,
      random: options.random,
      setTimer: options.setTimer,
      clearTimer: options.clearTimer,
      logCareful: options.logCareful,
    });

  const analyzeCache =
    options.analyzeCache ??
    createAnalyzeResultCache({
      now: options.now,
    });

  const rateLimiter =
    options.rateLimiter ??
    createRateLimiter({
      limits: config.rateLimits,
      maxEntries: options.rateLimitMaxEntries,
      now: options.now,
    });

  const foodsResolveRateLimiter =
    options.foodsResolveRateLimiter ??
    createIpMinuteRateLimiter({
      perMin: options.foodsResolvePerMin ?? 120,
      maxEntries: options.rateLimitMaxEntries,
      now: options.now,
    });

  const menuLinkRateLimiter =
    options.menuLinkRateLimiter ??
    createDeviceMinuteRateLimiter({
      perMin: options.menuLinkPerMin ?? 6,
      maxEntries: options.rateLimitMaxEntries,
      now: options.now,
    });

  const safeFetchImpl = options.safeFetchImpl ?? safeFetch;
  const nowFn = options.now ?? (() => Date.now());

  const authRateLimiter =
    options.authRateLimiter ??
    createAuthRateLimiter({
      maxEntries: options.rateLimitMaxEntries,
      now: options.now,
    });

  function sendAppError(res, err) {
    const appErr = err instanceof AppError ? err : mapToAppError(err);
    if (Number.isInteger(appErr.retryAfterSeconds) && appErr.retryAfterSeconds > 0) {
      res.setHeader('Retry-After', String(appErr.retryAfterSeconds));
    }
    res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
  }

  const dishCatalog = options.dishCatalog ?? getDefaultDishCatalog();
  const productsDb = options.productsDb ?? openProductsDb({ gzPath: options.productsGzPath });
  const offClient = options.offClient ?? createOffClient({ fetchImpl: options.fetchImpl });
  const productResolver =
    options.productResolver ??
    createProductResolver({
      productsDb,
      offClient,
      aiClient,
      config,
      dishCatalog,
      limitTracker,
      lastResort,
      now: options.now,
      sleep,
      setTimer: options.setTimer,
      clearTimer: options.clearTimer,
    });
  const clientDistDir = options.clientDistDir ?? DEFAULT_CLIENT_DIST_DIR;

  const accountStore =
    options.accountStore ??
    createAccountStore({
      bucketName: config.accountsGcsBucket,
      storageClient: options.storageClient,
    });

  const sessionManager =
    options.sessionManager ??
    createSessionManager({
      secret: config.sessionSecret,
      isProduction: config.isProduction,
    });

  function createSingleFileUpload(fieldName, invalidMessage, maxFileSize = config.maxUploadBytes) {
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: {
        fileSize: maxFileSize,
        files: 1,
      },
    }).single(fieldName);

    return (req, res, next) => {
      upload(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res
            .status(413)
            .json(
              formatErrorBody(
                'FILE_TOO_LARGE',
                'That file is too large. Please upload a smaller file.'
              )
            );
          return;
        }
        res.status(400).json(formatErrorBody('INVALID_FILE', invalidMessage));
      });
    };
  }

  const uploadPhotoMiddleware = createSingleFileUpload(
    'photo',
    'Please upload a valid JPEG, PNG, or WebP meal photo.'
  );
  const uploadMenuMiddleware = createSingleFileUpload(
    'menu',
    'Please upload a valid JPEG, PNG, WebP, or PDF menu file.'
  );
  const uploadCanteenMiddleware = createSingleFileUpload(
    'canteen',
    'Please upload a valid JPEG, PNG, WebP, or PDF canteen file.'
  );
  const uploadAudioMiddleware = createSingleFileUpload(
    'audio',
    'Please upload a valid 16 kHz mono PCM WAV recording (30 seconds or less).',
    MAX_AUDIO_BYTES
  );
  const describeJsonParser = express.json({ limit: '64kb' });
  const authJsonParser = express.json({ limit: '16kb' });
  const accountStateJsonParser = express.json({ limit: '1200kb' });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers on every response.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self)');
    res.setHeader('Content-Security-Policy', CSP_HEADER);
    next();
  });

  // Never cache API responses.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (req, res) => {
    const geminiMode = !geminiConfigured
      ? null
      : typeof aiClient?.getActiveMode === 'function'
        ? aiClient.getActiveMode() || getGeminiMode(config)
        : getGeminiMode(config);
    let careful = 'paused';
    if (geminiConfigured) {
      const clientCareful =
        typeof aiClient?.getCarefulMode === 'function'
          ? aiClient.getCarefulMode()
          : geminiMode === 'vertex'
            ? 'vertex'
            : geminiMode === 'key'
              ? 'key'
              : 'paused';
      const carefulStatus =
        typeof analyzer?.getCarefulStatus === 'function'
          ? analyzer.getCarefulStatus()
          : null;
      const fallbackPhotoAvailable = carefulStatus
        ? Boolean(carefulStatus.fallbackPhotoAvailable)
        : Boolean(config.fallbackModel && fallbackBudget.canUse('photo'));
      if (carefulStatus?.lastOutcome === 'fallback') {
        careful = fallbackPhotoAvailable ? 'fallback' : 'paused';
      } else if (clientCareful === 'paused' || carefulStatus?.lastOutcome === 'paused') {
        careful = fallbackPhotoAvailable ? 'fallback' : 'paused';
      } else {
        careful = clientCareful;
      }
    }
    const { limitActive, activeLimits } = limitTracker.getHealthSummary();
    res.status(200).json({
      ok: true,
      geminiConfigured,
      geminiMode,
      backupConfigured: isBackupConfigured(config),
      freeGeminiConfigured: isFreeGeminiServiceConfigured(config),
      lastResort: isLastResortConfigured(config),
      careful,
      limitActive,
      activeLimits,
      maxUploadBytes: config.maxUploadBytes,
    });
  });

  app.get('/api/foods', (req, res) => {
    const items = dishCatalog.search(req.query.q, req.query.limit);
    res.status(200).json({ items });
  });

  app.post('/api/foods/resolve', express.json({ limit: '64kb' }), (req, res) => {
    try {
      foodsResolveRateLimiter.consume(req.ip);
      const { names } = validateFoodsResolveRequest(req.body);
      const items = names.map((name) => {
        const match = dishCatalog.findExact(name);
        if (match) {
          const allergensKnown = match.allergensKnown !== false;
          return {
            name,
            matched: true,
            dish: match.dish,
            per100g: { ...match.per100g },
            defaultUnit: match.defaultUnit,
            defaultGrams: match.defaultGrams,
            nutritionSource: 'typical-value',
            allergens: allergensKnown ? [...(match.allergens ?? [])] : [],
            allergensKnown,
          };
        }
        return {
          name,
          matched: false,
          dish: null,
          per100g: null,
          defaultUnit: 'katori',
          defaultGrams: 150,
          nutritionSource: null,
          allergens: [],
          allergensKnown: false,
        };
      });
      res.status(200).json({ items });
    } catch (err) {
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  });

  function rateLimitMiddleware(req, res, next) {
    try {
      rateLimiter.consume({
        ip: req.ip,
        deviceId: req.get('x-device-id'),
      });
      next();
    } catch (err) {
      const appErr = mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  }

  function bindAbortController(res) {
    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableFinished) {
        abortController.abort(new DOMException('Client disconnected', 'AbortError'));
      }
    };
    res.on('close', onResClose);
    return {
      abortController,
      cleanup: () => res.off('close', onResClose),
    };
  }

  function getAnalyzeCacheKey(req) {
    return analyzeCache.buildKey(
      req.get('x-device-id'),
      req.get('x-request-id') || req.body?.requestId
    );
  }

  function analyzeRateLimitMiddleware(req, res, next) {
    const cacheKey = getAnalyzeCacheKey(req);
    if (cacheKey && analyzeCache.hasActive(cacheKey)) {
      next();
      return;
    }
    rateLimitMiddleware(req, res, next);
  }

  function sendAnalyzeResult(res, streamMode, result) {
    if (res.writableEnded || res.destroyed) return;
    if (streamMode) {
      writeNdjson(res, { type: 'result', data: result });
      res.end();
    } else {
      res.status(200).json(result);
    }
  }

  app.post('/api/analyze', analyzeRateLimitMiddleware, uploadPhotoMiddleware, async (req, res) => {
    const cacheKey = getAnalyzeCacheKey(req);
    const streamMode = wantsNdjson(req);

    const cachedResult = analyzeCache.get(cacheKey);
    if (cachedResult) {
      if (streamMode) {
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.flushHeaders?.();
      }
      sendAnalyzeResult(res, streamMode, cachedResult);
      return;
    }

    const existingEntry = analyzeCache.getInFlightEntry(cacheKey);
    if (existingEntry) {
      if (streamMode) {
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.flushHeaders?.();
        if (existingEntry.draft) {
          writeNdjson(res, { type: 'draft', data: existingEntry.draft });
        }
      }
      try {
        const result = await existingEntry.promise;
        sendAnalyzeResult(res, streamMode, result);
      } catch (err) {
        const appErr = err instanceof AppError ? err : mapToAppError(err);
        if (streamMode) {
          writeNdjson(res, {
            type: 'error',
            error: { code: appErr.code, message: appErr.message },
          });
          if (!res.writableEnded && !res.destroyed) res.end();
        } else if (!res.headersSent) {
          res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        }
      }
      return;
    }

    const file = req.file;
    const imgCheck =
      file && Buffer.isBuffer(file.buffer) && file.buffer.length > 0
        ? validateImageBuffer(file.buffer)
        : { valid: false, reason: 'invalid', mimeType: null };

    if (!imgCheck.valid) {
      if (imgCheck.reason === 'damaged') {
        res
          .status(400)
          .json(formatErrorBody(DAMAGED_IMAGE_CODE, DAMAGED_IMAGE_MESSAGE));
        return;
      }
      res
        .status(400)
        .json(
          formatErrorBody(
            'INVALID_FILE',
            'Please upload a valid JPEG, PNG, or WebP meal photo.'
          )
        );
      return;
    }

    const detectedMime = imgCheck.mimeType;

    if (!geminiConfigured) {
      res
        .status(503)
        .json(
          formatErrorBody(
            'NOT_CONFIGURED',
            'Meal analysis is not configured on this server yet.'
          )
        );
      return;
    }

    const hints = parseAnalyzeHints(req.body?.hints);
    const contentKey = analyzeCache.buildContentKey(
      req.get('x-device-id') || req.ip,
      file.buffer,
      hints
    );
    const cachedByContent = analyzeCache.get(contentKey);
    if (cachedByContent) {
      if (streamMode) {
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.flushHeaders?.();
      }
      sendAnalyzeResult(res, streamMode, cachedByContent);
      return;
    }
    const inFlightByContent = analyzeCache.getInFlightEntry(contentKey);
    if (inFlightByContent) {
      if (streamMode) {
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.flushHeaders?.();
        if (inFlightByContent.draft) {
          writeNdjson(res, { type: 'draft', data: inFlightByContent.draft });
        }
      }
      try {
        const result = await inFlightByContent.promise;
        sendAnalyzeResult(res, streamMode, result);
      } catch (err) {
        const appErr = err instanceof AppError ? err : mapToAppError(err);
        if (streamMode) {
          writeNdjson(res, {
            type: 'error',
            error: { code: appErr.code, message: appErr.message },
          });
          if (!res.writableEnded && !res.destroyed) res.end();
        } else if (!res.headersSent) {
          res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        }
      }
      return;
    }

    // Keep shared streamed work running when a requestId is present so a broken
    // mobile stream (e.g. ERR_QUIC_PROTOCOL_ERROR) still finishes into cache.
    const detachAbort = Boolean((cacheKey || contentKey) && streamMode);
    const { abortController, cleanup } = detachAbort
      ? { abortController: new AbortController(), cleanup: () => {} }
      : bindAbortController(res);

    if (streamMode) {
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.flushHeaders?.();
    }

    let latestDraft = null;
    const workPromise = analyzeTrayPhoto({
      imageBuffer: file.buffer,
      mimeType: detectedMime,
      hints,
      analyzer,
      dishCatalog,
      readPacketPhoto: productResolver?.readPacketPhotoCombined || null,
      hintBarcode: typeof req.body?.barcode === 'string' && req.body.barcode.trim() ? req.body.barcode.trim() : null,
      signal: abortController.signal,
      totalTimeoutMs: options.carefulPhotoTimeoutMs,
      setTimer: options.setTimer,
      clearTimer: options.clearTimer,
      onStage: streamMode
        ? (stageEvent) => {
            writeNdjson(res, stageEvent);
          }
        : undefined,
      onDraft: (draftData) => {
        latestDraft = draftData;
        if (cacheKey) {
          analyzeCache.setInFlightDraft(cacheKey, draftData);
        }
        if (contentKey) {
          analyzeCache.setInFlightDraft(contentKey, draftData);
        }
        if (streamMode) {
          writeNdjson(res, { type: 'draft', data: draftData });
        }
      },
    }).then((result) => {
      if (cacheKey) {
        analyzeCache.set(cacheKey, result, latestDraft);
      }
      if (contentKey) {
        analyzeCache.set(contentKey, result, latestDraft);
      }
      return result;
    });

    if (cacheKey) {
      analyzeCache.setInFlight(cacheKey, workPromise);
    }
    if (contentKey) {
      analyzeCache.setInFlight(contentKey, workPromise);
    }

    try {
      const result = await workPromise;

      if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      sendAnalyzeResult(res, streamMode, result);
    } catch (err) {
      if (abortController.signal.aborted && isAbortError(err)) {
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
        return;
      }

      const appErr = err instanceof AppError ? err : mapToAppError(err);

      if (streamMode) {
        writeNdjson(res, {
          type: 'error',
          error: {
            code: appErr.code,
            message: appErr.message,
          },
        });
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      } else if (!res.headersSent) {
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
      }
    } finally {
      if (cacheKey) {
        analyzeCache.clearInFlight(cacheKey);
      }
      if (contentKey) {
        analyzeCache.clearInFlight(contentKey);
      }
      cleanup();
    }
  });

  app.post('/api/menu', rateLimitMiddleware, uploadMenuMiddleware, async (req, res) => {
    const file = req.file;
    const detectedMime =
      file && Buffer.isBuffer(file.buffer) && file.buffer.length > 0
        ? detectUploadMimeType(file.buffer, { allowPdf: true })
        : null;

    if (!detectedMime) {
      res
        .status(400)
        .json(
          formatErrorBody(
            'INVALID_FILE',
            'Please upload a valid JPEG, PNG, WebP, or PDF menu file.'
          )
        );
      return;
    }
    if (detectedMime.startsWith('image/') && validateImageBuffer(file.buffer).reason === 'damaged') {
      res
        .status(400)
        .json(formatErrorBody(DAMAGED_IMAGE_CODE, DAMAGED_IMAGE_MESSAGE));
      return;
    }

    if (!geminiConfigured) {
      res
        .status(503)
        .json(
          formatErrorBody(
            'NOT_CONFIGURED',
            'Menu extraction is not configured on this server yet.'
          )
        );
      return;
    }

    const { abortController, cleanup } = bindAbortController(res);
    try {
      const rawText = await analyzer.extractMenu({
        fileBase64: file.buffer.toString('base64'),
        mimeType: detectedMime,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      const parsed = parseModelJson(rawText);
      const result = validateMenuOutput(parsed);
      res.status(200).json(result);
    } catch (err) {
      if (abortController.signal.aborted && isAbortError(err)) {
        return;
      }
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      if (!res.headersSent) {
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
      }
    } finally {
      cleanup();
    }
  });

  function menuLinkRateLimitMiddleware(req, res, next) {
    try {
      menuLinkRateLimiter.consume({
        ip: req.ip,
        deviceId: req.get('x-device-id'),
      });
      next();
    } catch (err) {
      const appErr = mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  }

  const MENU_LINK_MESSAGES = Object.freeze({
    OPEN: "Couldn't open that link. Check it and try again.",
    NO_MENU: "That page doesn't show a menu. Take a screenshot of it and choose that.",
    SIGN_IN: 'That page needs a sign-in. Take a screenshot of it and choose that.',
    REFUSED: "That isn't a link I can open.",
    TIMEOUT: 'That page took too long to read. Try again, or choose a file.',
    UPSTREAM: 'Could not read that page right now. Try again, or choose a file.',
  });

  const menuLinkGeminiTimeoutMs =
    typeof options.menuLinkGeminiTimeoutMs === 'number' && options.menuLinkGeminiTimeoutMs > 0
      ? options.menuLinkGeminiTimeoutMs
      : MENU_LINK_GEMINI_TIMEOUT_MS;
  const MENU_LINK_TOTAL_TIMEOUT_MS =
    typeof options.menuLinkTotalTimeoutMs === 'number' && options.menuLinkTotalTimeoutMs > 0
      ? options.menuLinkTotalTimeoutMs
      : Math.max(32_000, menuLinkGeminiTimeoutMs + SAFE_FETCH_TIMEOUT_MS + 4_000);

  function mapMenuLinkError(err) {
    if (err instanceof SafeFetchError) {
      if (err.code === 'REFUSED_URL') {
        return new AppError('REFUSED_URL', 400, MENU_LINK_MESSAGES.REFUSED);
      }
      if (err.code === 'LINK_SIGN_IN_REQUIRED') {
        return new AppError('LINK_SIGN_IN_REQUIRED', 422, MENU_LINK_MESSAGES.SIGN_IN);
      }
      if (err.code === 'TIMEOUT') {
        return new AppError('TIMEOUT', 504, MENU_LINK_MESSAGES.TIMEOUT);
      }
      return new AppError('LINK_FETCH_FAILED', 502, MENU_LINK_MESSAGES.OPEN);
    }

    const appErr = err instanceof AppError ? err : mapToAppError(err);

    if (
      appErr.code === 'TIMEOUT' ||
      appErr.status === 504 ||
      isTimeoutError(err)
    ) {
      return new AppError('TIMEOUT', 504, MENU_LINK_MESSAGES.TIMEOUT);
    }
    if (appErr.code === 'DAMAGED_IMAGE') {
      return new AppError('LINK_FETCH_FAILED', 502, MENU_LINK_MESSAGES.OPEN);
    }
    if (
      appErr.code === 'UPSTREAM_ERROR' ||
      appErr.code === 'UNREADABLE_REPLY' ||
      appErr.code === 'EMPTY_REPLY'
    ) {
      return new AppError(appErr.code, 502, MENU_LINK_MESSAGES.UPSTREAM);
    }
    if (/\bphoto\b/i.test(appErr.message)) {
      return new AppError(appErr.code, appErr.status, MENU_LINK_MESSAGES.UPSTREAM);
    }
    return appErr;
  }

  async function extractMenuFromPageText({
    pageText,
    daySections: providedSections,
    hasMultipleWeeks = false,
    todayIsoDate,
    todayWeekday,
    signal,
    requestDeadline,
  }) {
    const rawSections =
      Array.isArray(providedSections) && providedSections.length > 0
        ? providedSections
        : extractDaySectionsFromText(pageText).daySections;
    const activeSections = rawSections.filter((s) => s && s.dishLineCount > 0);
    const totalDishLines = activeSections.reduce((sum, s) => sum + s.dishLineCount, 0);

    const remainingMs = () => Math.max(0, requestDeadline - nowFn());

    const callOne = async (
      text,
      { maxAttempts = 1, maxTimeoutMs = menuLinkGeminiTimeoutMs } = {}
    ) => {
      const timeoutMsOverride = Math.min(maxTimeoutMs, Math.max(1_000, remainingMs()));
      const rawText = await analyzer.extractMenuFromText({
        pageText: text,
        todayIsoDate,
        todayWeekday,
        timeoutMsOverride,
        maxAttempts,
        signal,
      });
      const parsed = parseModelJson(rawText);
      return validateMenuOutput(parsed);
    };

    const mergeMenuDays = (lists) => {
      const combined = [];
      for (const list of lists) {
        if (Array.isArray(list)) combined.push(...list);
      }
      if (combined.length === 0) return { days: [], message: null };
      return validateMenuOutput({ isMenu: true, days: combined });
    };

    const runTwoHalves = async () => {
      const [firstHalfText, secondHalfText] = splitMenuTextIntoTwoHalves(pageText, activeSections);
      if (!secondHalfText) {
        return callOne(firstHalfText || pageText, {
          maxAttempts: 1,
          maxTimeoutMs: menuLinkGeminiTimeoutMs,
        });
      }
      const settled = await Promise.allSettled([
        callOne(firstHalfText, { maxAttempts: 1, maxTimeoutMs: menuLinkGeminiTimeoutMs }),
        callOne(secondHalfText, { maxAttempts: 1, maxTimeoutMs: menuLinkGeminiTimeoutMs }),
      ]);
      if (signal?.aborted) {
        throw signal.reason || new DOMException('Request cancelled', 'AbortError');
      }
      const okDays = [];
      let firstErr = null;
      for (const item of settled) {
        if (item.status === 'fulfilled') {
          if (Array.isArray(item.value?.days) && item.value.days.length > 0) {
            okDays.push(item.value.days);
          }
        } else if (!firstErr) {
          firstErr = item.reason;
        }
      }
      if (okDays.length === 0) {
        if (firstErr) throw firstErr;
        return { days: [], message: null };
      }
      return mergeMenuDays(okDays);
    };

    const multiWeek = Boolean(hasMultipleWeeks) || detectMultipleWeeksInText(pageText);
    const shouldSplit =
      multiWeek ||
      pageText.length > MENU_LINK_HALF_SPLIT_CHARS ||
      (activeSections.length >= 5 && (totalDishLines >= 140 || pageText.length >= 10_000));

    let result;
    if (shouldSplit) {
      result = await runTwoHalves();
    } else {
      try {
        result = await callOne(pageText, { maxAttempts: 1, maxTimeoutMs: menuLinkGeminiTimeoutMs });
      } catch (err) {
        if (
          !signal?.aborted &&
          err instanceof AppError &&
          err.code === 'UNREADABLE_REPLY' &&
          (activeSections.length >= 4 || pageText.length > 10_000) &&
          remainingMs() > 3_000
        ) {
          result = await runTwoHalves();
        } else {
          throw err;
        }
      }
    }

    if (signal?.aborted) {
      return result;
    }

    // If the page names several days but the reply missed some, ask once more
    // with ONLY the missing days' text.
    const expectedDays = activeSections.map((s) => s.day);
    const foundDays = new Set(
      (Array.isArray(result?.days) ? result.days : []).map((d) => d.day)
    );
    const missingDays = expectedDays.filter((d) => !foundDays.has(d));

    if (
      expectedDays.length > 1 &&
      missingDays.length > 0 &&
      remainingMs() > 1_500 &&
      !signal?.aborted
    ) {
      const missingText = buildSectionsText(
        activeSections,
        new Set(missingDays),
        MAX_EXTRACTED_PAGE_CHARS
      );
      if (missingText) {
        try {
          const retryResult = await callOne(missingText, {
            maxAttempts: 1,
            maxTimeoutMs: Math.min(10_000, menuLinkGeminiTimeoutMs),
          });
          if (Array.isArray(retryResult?.days) && retryResult.days.length > 0) {
            result = mergeMenuDays([result?.days || [], retryResult.days]);
          }
        } catch (err) {
          if (signal?.aborted && isAbortError(err)) {
            throw err;
          }
          // Keep already-found days from the first pass.
        }
      }
    }

    return result;
  }

  app.post(
    '/api/menu-link',
    express.json({ limit: '16kb' }),
    rateLimitMiddleware,
    menuLinkRateLimitMiddleware,
    async (req, res) => {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json(formatErrorBody('REFUSED_URL', MENU_LINK_MESSAGES.REFUSED));
        return;
      }
      const keys = Object.keys(body);
      if (keys.length !== 1 || keys[0] !== 'url' || typeof body.url !== 'string' || !body.url.trim()) {
        res.status(400).json(formatErrorBody('REFUSED_URL', MENU_LINK_MESSAGES.REFUSED));
        return;
      }

      try {
        validateMenuUrl(body.url);
      } catch {
        res.status(400).json(formatErrorBody('REFUSED_URL', MENU_LINK_MESSAGES.REFUSED));
        return;
      }

      if (!geminiConfigured) {
        res
          .status(503)
          .json(
            formatErrorBody(
              'NOT_CONFIGURED',
              'Menu extraction is not configured on this server yet.'
            )
          );
        return;
      }

      const { abortController, cleanup } = bindAbortController(res);
      const requestDeadline = nowFn() + MENU_LINK_TOTAL_TIMEOUT_MS;
      const fetchTimeoutMs = () =>
        Math.min(SAFE_FETCH_TIMEOUT_MS, Math.max(100, requestDeadline - nowFn()));

      const readBinaryMenu = async (buffer) => {
        const detectedMime =
          Buffer.isBuffer(buffer) && buffer.length > 0
            ? detectUploadMimeType(buffer, { allowPdf: true })
            : null;
        if (!detectedMime) {
          throw new AppError('LINK_FETCH_FAILED', 502, MENU_LINK_MESSAGES.OPEN);
        }
        if (detectedMime.startsWith('image/') && validateImageBuffer(buffer).reason === 'damaged') {
          throw new AppError('LINK_FETCH_FAILED', 502, MENU_LINK_MESSAGES.OPEN);
        }
        const rawText = await analyzer.extractMenu({
          fileBase64: buffer.toString('base64'),
          mimeType: detectedMime,
          lastResortJob: 'menu_link',
          signal: abortController.signal,
        });
        const parsed = parseModelJson(rawText);
        return validateMenuOutput(parsed);
      };

      const tryFrontPageFallback = async (finalUrl) => {
        const frontPageUrl = getSiteFrontPageUrl(finalUrl);
        if (!frontPageUrl || requestDeadline - nowFn() <= 500) {
          return { days: [] };
        }
        let frontFetched;
        try {
          frontFetched = await safeFetchImpl(frontPageUrl, {
            signal: abortController.signal,
            timeoutMs: fetchTimeoutMs(),
          });
        } catch (err) {
          if (abortController.signal.aborted && isAbortError(err)) {
            return { aborted: true };
          }
          if (err instanceof SafeFetchError && err.code === 'REFUSED_URL') {
            throw err;
          }
          return { days: [] };
        }
        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return { aborted: true };
        }
        if (isSignInUrl(frontFetched.finalUrl)) {
          return { days: [] };
        }
        return readFetchedMenu(frontFetched, { allowFrontPageFallback: false });
      };

      const readFetchedMenu = async (fetched, { allowFrontPageFallback }) => {
        if (isSignInUrl(fetched.finalUrl)) {
          return { signIn: true };
        }

        if (fetched.kind === 'pdf' || fetched.kind === 'image') {
          const result = await readBinaryMenu(fetched.buffer);
          return { days: result?.days || [] };
        }

        if (fetched.kind === 'html') {
          const extracted = extractHtmlMenuContent(fetched.buffer.toString('utf8'), fetched.finalUrl);
          if (extracted.looksLikeSignIn) {
            return { signIn: true };
          }

          const pageText = extracted.hasMeals ? extracted.text : extracted.jsonFallbackText;
          if (!pageText && extracted.linkedMenuAssetUrl) {
            let asset;
            try {
              asset = await safeFetchImpl(extracted.linkedMenuAssetUrl, {
                signal: abortController.signal,
                timeoutMs: fetchTimeoutMs(),
              });
            } catch (err) {
              if (abortController.signal.aborted && isAbortError(err)) {
                return { aborted: true };
              }
              throw mapMenuLinkError(err);
            }
            if (isSignInUrl(asset.finalUrl)) {
              return { signIn: true };
            }
            if (asset.kind === 'pdf' || asset.kind === 'image') {
              const result = await readBinaryMenu(asset.buffer);
              return { days: result?.days || [] };
            }
            return { days: [] };
          }

          if (!pageText) {
            if (allowFrontPageFallback) {
              return tryFrontPageFallback(fetched.finalUrl);
            }
            return { days: [] };
          }

          const { isoDate, weekday } = getKolkataDateInfo(new Date(nowFn()));
          const result = await extractMenuFromPageText({
            pageText,
            daySections: extracted.hasMeals ? extracted.daySections : null,
            hasMultipleWeeks: extracted.hasMultipleWeeks,
            todayIsoDate: isoDate,
            todayWeekday: weekday,
            signal: abortController.signal,
            requestDeadline,
          });
          if (
            (!result || !Array.isArray(result.days) || result.days.length === 0) &&
            allowFrontPageFallback
          ) {
            return tryFrontPageFallback(fetched.finalUrl);
          }
          return { days: result?.days || [] };
        }

        if (fetched.kind === 'text') {
          const pageText = extractPlainTextMenu(fetched.buffer.toString('utf8'));
          if (!pageText) {
            return { days: [] };
          }
          const { isoDate, weekday } = getKolkataDateInfo(new Date(nowFn()));
          const result = await extractMenuFromPageText({
            pageText,
            daySections: null,
            hasMultipleWeeks: false,
            todayIsoDate: isoDate,
            todayWeekday: weekday,
            signal: abortController.signal,
            requestDeadline,
          });
          return { days: result?.days || [] };
        }

        throw new AppError('LINK_FETCH_FAILED', 502, MENU_LINK_MESSAGES.OPEN);
      };

      try {
        let fetched;
        try {
          fetched = await safeFetchImpl(body.url, {
            signal: abortController.signal,
            timeoutMs: fetchTimeoutMs(),
          });
        } catch (err) {
          if (abortController.signal.aborted && isAbortError(err)) {
            return;
          }
          throw mapMenuLinkError(err);
        }

        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return;
        }

        const outcome = await readFetchedMenu(fetched, { allowFrontPageFallback: true });

        if (outcome?.aborted || abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return;
        }

        if (outcome?.signIn) {
          res.status(422).json(formatErrorBody('LINK_SIGN_IN_REQUIRED', MENU_LINK_MESSAGES.SIGN_IN));
          return;
        }

        if (!outcome || !Array.isArray(outcome.days) || outcome.days.length === 0) {
          res.status(200).json({ days: [], message: MENU_LINK_MESSAGES.NO_MENU });
          return;
        }

        res.status(200).json({ days: outcome.days, message: null });
      } catch (err) {
        if (abortController.signal.aborted && isAbortError(err)) {
          return;
        }
        const appErr = mapMenuLinkError(err);
        if (!res.headersSent) {
          res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        }
      } finally {
        cleanup();
      }
    }
  );

  app.post('/api/canteen', rateLimitMiddleware, uploadCanteenMiddleware, async (req, res) => {
    const file = req.file;
    const detectedMime =
      file && Buffer.isBuffer(file.buffer) && file.buffer.length > 0
        ? detectUploadMimeType(file.buffer, { allowPdf: true })
        : null;

    if (!detectedMime) {
      res
        .status(400)
        .json(
          formatErrorBody(
            'INVALID_FILE',
            'Please upload a valid JPEG, PNG, WebP, or PDF canteen file.'
          )
        );
      return;
    }
    if (detectedMime.startsWith('image/') && validateImageBuffer(file.buffer).reason === 'damaged') {
      res
        .status(400)
        .json(formatErrorBody(DAMAGED_IMAGE_CODE, DAMAGED_IMAGE_MESSAGE));
      return;
    }

    if (!geminiConfigured) {
      res
        .status(503)
        .json(
          formatErrorBody(
            'NOT_CONFIGURED',
            'Canteen list extraction is not configured on this server yet.'
          )
        );
      return;
    }

    const { abortController, cleanup } = bindAbortController(res);
    try {
      const rawText = await analyzer.extractCanteen({
        fileBase64: file.buffer.toString('base64'),
        mimeType: detectedMime,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      const parsed = parseModelJson(rawText);
      const result = validateCanteenOutput(parsed);
      res.status(200).json(result);
    } catch (err) {
      if (abortController.signal.aborted && isAbortError(err)) {
        return;
      }
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      if (!res.headersSent) {
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
      }
    } finally {
      cleanup();
    }
  });

  app.post(
    '/api/plan',
    express.json({ limit: '256kb' }),
    rateLimitMiddleware,
    async (req, res) => {
      let planInput;
      try {
        planInput = validatePlanRequest(req.body);
      } catch (err) {
        const appErr = err instanceof AppError ? err : mapToAppError(err);
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        return;
      }

      if (!geminiConfigured) {
        res
          .status(503)
          .json(
            formatErrorBody(
              'NOT_CONFIGURED',
              'Meal planning is not configured on this server yet.'
            )
          );
        return;
      }

      const planKey = createHash('sha256').update(JSON.stringify(planInput)).digest('hex');
      if (planCache.has(planKey)) {
        res.status(200).json(planCache.get(planKey));
        return;
      }
      if (planInFlight.has(planKey)) {
        try {
          const sharedResult = await planInFlight.get(planKey);
          if (!res.writableEnded && !res.destroyed) {
            res.status(200).json(sharedResult);
          }
        } catch (err) {
          const appErr = err instanceof AppError ? err : mapToAppError(err);
          if (!res.headersSent) {
            res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
          }
        }
        return;
      }

      const { abortController, cleanup } = bindAbortController(res);
      const workPromise = analyzer
        .generateDayPlan({
          planInput,
          signal: abortController.signal,
        })
        .then((rawText) => {
          const parsed = parseModelJson(rawText);
          const validatedPlan = validatePlanOutput(parsed, planInput);
          const calculated = calculateDayPlan(validatedPlan, planInput, { dishCatalog });
          while (planCache.size >= MAX_PLAN_CACHE_ENTRIES) {
            const oldestKey = planCache.keys().next().value;
            if (oldestKey === undefined) break;
            planCache.delete(oldestKey);
          }
          planCache.set(planKey, calculated);
          return calculated;
        });
      planInFlight.set(planKey, workPromise);

      try {
        const result = await workPromise;

        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return;
        }

        res.status(200).json(result);
      } catch (err) {
        if (abortController.signal.aborted && isAbortError(err)) {
          return;
        }
        const appErr = err instanceof AppError ? err : mapToAppError(err);
        if (!res.headersSent) {
          res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        }
      } finally {
        planInFlight.delete(planKey);
        cleanup();
      }
    }
  );

  app.post(
    '/api/log-text',
    express.json({ limit: '64kb' }),
    rateLimitMiddleware,
    async (req, res) => {
      let input;
      try {
        input = validateLogTextRequest(req.body);
      } catch (err) {
        const appErr = err instanceof AppError ? err : mapToAppError(err);
        res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        return;
      }

      if (!geminiConfigured) {
        res
          .status(503)
          .json(
            formatErrorBody(
              'NOT_CONFIGURED',
              'Meal logging is not configured on this server yet.'
            )
          );
        return;
      }

      const { abortController, cleanup } = bindAbortController(res);
      try {
        const rawText = await analyzer.parseHinglishMeal({
          text: input.text,
          hints: input.hints,
          signal: abortController.signal,
        });

        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return;
        }

        const parsed = parseModelJson(rawText);
        if (parsed?.edible === 'no') {
          const cleanText = String(input.text || '').trim();
          const cap = cleanText ? cleanText.charAt(0).toUpperCase() + cleanText.slice(1) : 'That';
          res.status(200).json({
            items: [],
            totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
            edible: 'no',
            message: `${cap} isn't a food I can log.`,
            unknownTerm: null,
          });
          return;
        }
        if (parsed?.edible === 'cant_tell') {
          const cleanText = String(input.text || '').trim();
          res.status(200).json({
            items: [],
            totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
            edible: 'cant_tell',
            message: `I don't know ${cleanText}. What is it?`,
            unknownTerm: cleanText,
          });
          return;
        }
        const validatedItems = validatePortionOutput(parsed);
        if (options.productResolver?.resolveProduct && input.text) {
          const queries = validatedItems.length > 0
            ? validatedItems.map((it) => it.item)
            : [input.text];
          const kept = [];
          let firstRejection = null;
          for (let i = 0; i < queries.length; i += 1) {
            const q = queries[i];
            const inCatalog = Boolean(dishCatalog?.findExact?.(q));
            if (inCatalog) {
              if (validatedItems[i]) kept.push(validatedItems[i]);
              continue;
            }
            const check = await options.productResolver.resolveProduct({
              query: q,
              allowGemini: true,
              includeShape: false,
              signal: abortController.signal,
            });
            if (check && (check.edible === 'no' || check.edible === 'cant_tell')) {
              if (!firstRejection) firstRejection = check;
              continue;
            }
            if (validatedItems[i]) kept.push(validatedItems[i]);
          }
          if (kept.length === 0 && firstRejection) {
            res.status(200).json({
              items: [],
              totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
              edible: firstRejection.edible,
              message: firstRejection.message,
              unknownTerm: firstRejection.unknownTerm || null,
            });
            return;
          }
          const result = calculateMealNutrition(kept, [], { dishCatalog });
          res.status(200).json(result);
          return;
        }
        const result = calculateMealNutrition(validatedItems, [], { dishCatalog });
        res.status(200).json(result);
      } catch (err) {
        if (abortController.signal.aborted && isAbortError(err)) {
          return;
        }
        const appErr = err instanceof AppError ? err : mapToAppError(err);
        if (!res.headersSent) {
          res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        }
      } finally {
        cleanup();
      }
    }
  );

  app.post(
    '/api/describe',
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        rateLimitMiddleware(req, res, (err) => {
          if (err) {
            next(err);
            return;
          }
          uploadAudioMiddleware(req, res, next);
        });
        return;
      }
      if (req.is('application/json')) {
        describeJsonParser(req, res, (err) => {
          if (err) {
            next(err);
            return;
          }
          rateLimitMiddleware(req, res, next);
        });
        return;
      }
      res
        .status(400)
        .json(
          formatErrorBody(
            'INVALID_REQUEST',
            'Request must be application/json or multipart/form-data.'
          )
        );
    },
    async (req, res) => {
      let describeParams;

      if (req.is('multipart/form-data')) {
        const file = req.file;
        const wavCheck = validateWavBuffer(file?.buffer);
        if (!wavCheck.valid) {
          res.status(400).json(formatErrorBody('INVALID_FILE', wavCheck.reason));
          return;
        }
        if (!geminiConfigured) {
          res
            .status(503)
            .json(
              formatErrorBody(
                'NOT_CONFIGURED',
                'Meal logging is not configured on this server yet.'
              )
            );
          return;
        }
        describeParams = {
          audioBase64: file.buffer.toString('base64'),
          mimeType: 'audio/wav',
          hints: parseAnalyzeHints(req.body?.hints),
        };
      } else {
        let input;
        try {
          input = validateLogTextRequest(req.body);
        } catch (err) {
          const appErr = err instanceof AppError ? err : mapToAppError(err);
          res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
          return;
        }
        if (!geminiConfigured) {
          res
            .status(503)
            .json(
              formatErrorBody(
                'NOT_CONFIGURED',
                'Meal logging is not configured on this server yet.'
              )
            );
          return;
        }
        describeParams = {
          text: input.text,
          hints: input.hints,
        };
      }

      const { abortController, cleanup } = bindAbortController(res);
      try {
        const rawText = await analyzer.describeMeal({
          ...describeParams,
          signal: abortController.signal,
        });

        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return;
        }

        const parsed = parseModelJson(rawText);
        if (parsed?.edible === 'no' && describeParams.text) {
          const cleanText = String(describeParams.text).trim();
          const cap = cleanText ? cleanText.charAt(0).toUpperCase() + cleanText.slice(1) : 'That';
          res.status(200).json({
            items: [],
            totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
            edible: 'no',
            message: `${cap} isn't a food I can log.`,
            unknownTerm: null,
          });
          return;
        }
        if (parsed?.edible === 'cant_tell' && describeParams.text) {
          const cleanText = String(describeParams.text).trim();
          res.status(200).json({
            items: [],
            totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
            edible: 'cant_tell',
            message: `I don't know ${cleanText}. What is it?`,
            unknownTerm: cleanText,
          });
          return;
        }
        const validatedItems = validatePortionOutput(parsed);
        if (options.productResolver?.resolveProduct && describeParams.text) {
          const queries = validatedItems.length > 0
            ? validatedItems.map((it) => it.item)
            : [describeParams.text];
          const kept = [];
          let firstRejection = null;
          for (let i = 0; i < queries.length; i += 1) {
            const q = queries[i];
            const inCatalog = Boolean(dishCatalog?.findExact?.(q));
            if (inCatalog) {
              if (validatedItems[i]) kept.push(validatedItems[i]);
              continue;
            }
            const check = await options.productResolver.resolveProduct({
              query: q,
              allowGemini: true,
              includeShape: false,
              signal: abortController.signal,
            });
            if (check && (check.edible === 'no' || check.edible === 'cant_tell')) {
              if (!firstRejection) firstRejection = check;
              continue;
            }
            if (validatedItems[i]) kept.push(validatedItems[i]);
          }
          if (kept.length === 0 && firstRejection) {
            res.status(200).json({
              items: [],
              totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
              edible: firstRejection.edible,
              message: firstRejection.message,
              unknownTerm: firstRejection.unknownTerm || null,
            });
            return;
          }
          const result = calculateMealNutrition(kept, [], { dishCatalog });
          res.status(200).json(result);
          return;
        }
        const result = calculateMealNutrition(validatedItems, [], { dishCatalog });
        res.status(200).json(result);
      } catch (err) {
        if (abortController.signal.aborted && isAbortError(err)) {
          return;
        }
        const appErr = err instanceof AppError ? err : mapToAppError(err);
        if (!res.headersSent) {
          res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
        }
      } finally {
        cleanup();
      }
    }
  );

  const handleCommand = createCommandHandler({
    aiClient,
    analyzer,
    useLegacyAnalyzer: Boolean(options.analyzer && !options.aiClient),
    geminiConfigured,
    textLogModel: config.textLogModel,
    commandStrongModel: config.commandStrongModel,
    fallbackModel: config.fallbackModel,
    fallbackBudget,
    dishCatalog,
    productResolver,
    baseTimeoutMs: options.baseTimeoutMs,
    bindAbortController,
    now: options.now,
    limitTracker,
    lastResort,
    sleep,
    random: options.random,
    hydrogenPhotoMaxTries: options.hydrogenPhotoMaxTries,
    hydrogenPhotoRetryWindowMs: options.hydrogenPhotoRetryWindowMs,
    hydrogenFallbackStartMs: options.hydrogenFallbackStartMs,
    hydrogenAfterFallbackGraceMs: options.hydrogenAfterFallbackGraceMs,
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
  });

  // Round 6: packaged product search, barcode lookup, resolve, packet photo, and 3D shape recipes.
  const productsRouter = createProductsRouter({
    productsDb,
    offClient,
    aiClient,
    config,
    dishCatalog,
    productResolver,
    rateLimiter,
    foodsResolveRateLimiter,
    uploadPhotoMiddleware,
    limitTracker,
    lastResort,
    now: options.now,
    sleep,
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
  });
  app.use('/api/products', productsRouter);

  const handleFoodShape = createFoodShapeHandler({
    aiClient,
    config,
    rateLimiter,
    timeoutMs: options.baseTimeoutMs,
    now: options.now,
    limitTracker,
  });
  app.post('/api/food-shape', express.json({ limit: '16kb' }), handleFoodShape);

  app.post(
    '/api/command',
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        rateLimitMiddleware(req, res, (err) => {
          if (err) {
            next(err);
            return;
          }
          uploadAudioMiddleware(req, res, next);
        });
        return;
      }
      if (req.is('application/json')) {
        describeJsonParser(req, res, (err) => {
          if (err) {
            next(err);
            return;
          }
          rateLimitMiddleware(req, res, next);
        });
        return;
      }
      res
        .status(400)
        .json(
          formatErrorBody(
            'INVALID_REQUEST',
            'Request must be application/json or multipart/form-data.'
          )
        );
    },
    handleCommand
  );

  // --- Account & Cloud Sync Routes ---
  app.get('/api/auth/me', async (req, res) => {
    const session = sessionManager.parseSessionFromRequest(req);
    if (!session) {
      res.status(200).json({ user: null });
      return;
    }
    try {
      const user = await accountStore.findUserById(session.userId);
      if (!user) {
        sessionManager.clearSessionCookie(res);
        res.status(200).json({ user: null });
        return;
      }
      res.status(200).json({
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName || '',
        },
      });
    } catch (err) {
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  });

  app.post('/api/auth/signup', authJsonParser, async (req, res) => {
    try {
      authRateLimiter.consume({ ip: req.ip, email: req.body?.email });
      const email = validateEmail(req.body?.email);
      const password = validatePassword(req.body?.password);
      const displayName = sanitizeDisplayName(req.body?.displayName);
      const passwordHash = hashPassword(password);
      const user = await accountStore.createUser({ email, passwordHash, displayName });
      authRateLimiter.clearEmail({ ip: req.ip, email });
      sessionManager.setSessionCookie(res, { userId: user.id, email: user.email });
      res.status(201).json({
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName || '',
        },
      });
    } catch (err) {
      sendAppError(res, err);
    }
  });

  app.post('/api/auth/login', authJsonParser, async (req, res) => {
    try {
      authRateLimiter.consume({ ip: req.ip, email: req.body?.email });
      const email = validateEmail(req.body?.email);
      const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!rawPassword) {
        res
          .status(400)
          .json(formatErrorBody('INVALID_PASSWORD', 'Enter your password.'));
        return;
      }
      const account = await accountStore.findUserByEmail(email);
      const boundedPassword = rawPassword.length <= 128 ? rawPassword : rawPassword.slice(0, 128);
      const hashToCheck = account ? account.passwordHash : DUMMY_PASSWORD_HASH;
      const passwordOk = verifyPassword(boundedPassword, hashToCheck) && rawPassword.length <= 128;
      if (!account || !passwordOk) {
        res
          .status(401)
          .json(formatErrorBody('INVALID_CREDENTIALS', 'Incorrect email or password.'));
        return;
      }
      authRateLimiter.clearEmail({ ip: req.ip, email });
      sessionManager.setSessionCookie(res, { userId: account.id, email: account.email });
      res.status(200).json({
        user: {
          id: account.id,
          email: account.email,
          displayName: account.displayName || '',
        },
      });
    } catch (err) {
      sendAppError(res, err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    sessionManager.clearSessionCookie(res);
    res.status(200).json({ ok: true });
  });

  function requireSession(req, res, next) {
    const session = sessionManager.parseSessionFromRequest(req);
    if (!session) {
      res
        .status(401)
        .json(formatErrorBody('UNAUTHORIZED', 'Please sign in to sync your account.'));
      return;
    }
    req.session = session;
    next();
  }

  app.get('/api/account/state', requireSession, async (req, res) => {
    try {
      const result = await accountStore.getUserState(req.session.userId);
      res.status(200).json(result);
    } catch (err) {
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  });

  app.put('/api/account/state', requireSession, accountStateJsonParser, async (req, res) => {
    try {
      const result = await accountStore.saveUserState(req.session.userId, req.body?.state);
      res.status(200).json({ ok: true, updatedAt: result.updatedAt });
    } catch (err) {
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  });

  app.delete('/api/account/state', requireSession, async (req, res) => {
    try {
      await accountStore.deleteUserState(req.session.userId);
      res.status(200).json({ ok: true });
    } catch (err) {
      const appErr = err instanceof AppError ? err : mapToAppError(err);
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  });

  // Unknown /api/* routes return JSON 404.
  app.use('/api', (req, res) => {
    res.status(404).json(formatErrorBody('NOT_FOUND', 'API endpoint not found.'));
  });

  // Static client bundle + SPA fallback (pre-compressed .br/.gz, safe paths, cache headers).
  app.use(createStaticAssetMiddleware(clientDistDir));

  app.get('/{*splat}', createSpaFallbackHandler(clientDistDir));

  // Safe fallback error handler.
  app.use((err, req, res, _next) => {
    if (!res.headersSent) {
      sendAppError(res, err);
    }
  });

  return app;
}
