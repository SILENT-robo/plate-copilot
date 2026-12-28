/**
 * Express application factory for Plate Copilot.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { analyzeTrayPhoto } from './analyze.js';
import { MAX_AUDIO_BYTES, validateWavBuffer } from './audioValidation.js';
import { calculateDayPlan, calculateMealNutrition } from './calculate.js';
import { isGeminiConfigured, loadConfig } from './config.js';
import { getDefaultDishCatalog } from './dishes.js';
import { AppError, formatErrorBody, isAbortError, mapToAppError } from './errors.js';
import { createGeminiAnalyzer, createGenAIClient } from './gemini.js';
import { detectImageMimeType, detectUploadMimeType } from './imageValidation.js';
import { createIpMinuteRateLimiter, createRateLimiter } from './rateLimit.js';
import {
  parseAnalyzeHints,
  parseModelJson,
  validateCanteenOutput,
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
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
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
        ? createGenAIClient(config)
        : null;

  const analyzer =
    options.analyzer ??
    createGeminiAnalyzer({
      aiClient,
      findModel: config.findModel,
      portionModel: config.portionModel,
      menuModel: config.menuModel,
      planModel: config.planModel,
      textLogModel: config.textLogModel,
      baseTimeoutMs: options.baseTimeoutMs,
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

  const dishCatalog = options.dishCatalog ?? getDefaultDishCatalog();
  const clientDistDir = options.clientDistDir ?? DEFAULT_CLIENT_DIST_DIR;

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

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers on every response.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'microphone=(self)');
    res.setHeader('Content-Security-Policy', CSP_HEADER);
    next();
  });

  // Never cache API responses.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (req, res) => {
    res.status(200).json({
      ok: true,
      geminiConfigured,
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
          return {
            name,
            matched: true,
            dish: match.dish,
            per100g: { ...match.per100g },
            defaultUnit: match.defaultUnit,
            defaultGrams: match.defaultGrams,
            nutritionSource: 'typical-value',
            allergens: [...(match.allergens ?? [])],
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

  app.post('/api/analyze', rateLimitMiddleware, uploadPhotoMiddleware, async (req, res) => {
    const file = req.file;
    const detectedMime =
      file && Buffer.isBuffer(file.buffer) && file.buffer.length > 0
        ? detectImageMimeType(file.buffer)
        : null;

    if (!detectedMime) {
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
    const streamMode = wantsNdjson(req);
    const { abortController, cleanup } = bindAbortController(res);

    if (streamMode) {
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.flushHeaders?.();
    }

    try {
      const result = await analyzeTrayPhoto({
        imageBuffer: file.buffer,
        mimeType: detectedMime,
        hints,
        analyzer,
        dishCatalog,
        signal: abortController.signal,
        onStage: streamMode
          ? (stageEvent) => {
              writeNdjson(res, stageEvent);
            }
          : undefined,
      });

      if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }

      if (streamMode) {
        writeNdjson(res, { type: 'result', data: result });
        res.end();
      } else {
        res.status(200).json(result);
      }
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

      const { abortController, cleanup } = bindAbortController(res);
      try {
        const rawText = await analyzer.generateDayPlan({
          planInput,
          signal: abortController.signal,
        });

        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return;
        }

        const parsed = parseModelJson(rawText);
        const validatedPlan = validatePlanOutput(parsed, planInput);
        const result = calculateDayPlan(validatedPlan, planInput, { dishCatalog });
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
        const validatedItems = validatePortionOutput(parsed);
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
        const validatedItems = validatePortionOutput(parsed);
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

  // Unknown /api/* routes return JSON 404.
  app.use('/api', (req, res) => {
    res.status(404).json(formatErrorBody('NOT_FOUND', 'API endpoint not found.'));
  });

  // Static client bundle + SPA fallback.
  app.use(express.static(clientDistDir));

  app.get('/{*splat}', (req, res) => {
    const indexPath = path.join(clientDistDir, 'index.html');
    res.sendFile(indexPath, (err) => {
      if (err && !res.headersSent) {
        res.status(404).json(formatErrorBody('NOT_FOUND', 'Page not found.'));
      }
    });
  });

  // Safe fallback error handler.
  app.use((err, req, res, _next) => {
    const appErr = err instanceof AppError ? err : mapToAppError(err);
    if (!res.headersSent) {
      res.status(appErr.status).json(formatErrorBody(appErr.code, appErr.message));
    }
  });

  return app;
}
