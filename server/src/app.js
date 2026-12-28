/**
 * Express application factory for Plate Copilot.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { analyzeTrayPhoto } from './analyze.js';
import { isGeminiConfigured, loadConfig } from './config.js';
import { AppError, formatErrorBody, isAbortError, mapToAppError } from './errors.js';
import { createGeminiAnalyzer, createGenAIClient } from './gemini.js';
import { detectImageMimeType } from './imageValidation.js';
import { createRateLimiter } from './rateLimit.js';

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
    options.geminiConfigured ?? (Boolean(options.aiClient) || Boolean(options.analyzer) || isGeminiConfigured(config));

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
      baseTimeoutMs: options.baseTimeoutMs,
    });

  const rateLimiter =
    options.rateLimiter ??
    createRateLimiter({
      limits: config.rateLimits,
      maxEntries: options.rateLimitMaxEntries,
      now: options.now,
    });

  const clientDistDir = options.clientDistDir ?? DEFAULT_CLIENT_DIST_DIR;

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  }).single('photo');

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers on every response.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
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

  function uploadPhotoMiddleware(req, res, next) {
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
              'That photo is too large. Please upload a smaller photo.'
            )
          );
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
    });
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

    const streamMode = wantsNdjson(req);
    const abortController = new AbortController();

    const onResClose = () => {
      if (!res.writableFinished) {
        abortController.abort(new DOMException('Client disconnected', 'AbortError'));
      }
    };
    res.on('close', onResClose);

    if (streamMode) {
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.flushHeaders?.();
    }

    try {
      const result = await analyzeTrayPhoto({
        imageBuffer: file.buffer,
        mimeType: detectedMime,
        analyzer,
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

      const appErr =
        err instanceof AppError ? err : mapToAppError(err);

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
      res.off('close', onResClose);
    }
  });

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
