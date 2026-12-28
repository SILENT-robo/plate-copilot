/**
 * Safe static asset middleware with pre-compressed .br/.gz negotiation,
 * exact Content-Type/Content-Encoding/Vary headers, and immutable/no-cache rules.
 */

import fs from 'node:fs';
import path from 'node:path';
import { formatErrorBody } from './errors.js';

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.svg',
  '.json',
  '.webmanifest',
  '.txt',
  '.xml',
]);

const STATIC_ASSET_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.map',
  '.woff2',
  '.woff',
  '.ttf',
  '.webp',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.ico',
  '.webmanifest',
  '.json',
  '.txt',
  '.xml',
  '.br',
  '.gz',
]);

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
});

const HASHED_ASSET_BASENAME_RE = /-[A-Za-z0-9_-]{6,}\.[a-z0-9]+$/i;
const NO_CACHE_PATHS = new Set(['/', '/index.html', '/boot.js']);
const ENCODED_TRAVERSAL_RE = /%2e%2e|%5c|%00/i;

/**
 * Parse an RFC 9110 Accept-Encoding header and return accepted encodings
 * from ['br', 'gzip'] ordered by preference (highest q first; ties prefer 'br').
 * @param {string | undefined | null} headerValue
 * @returns {Array<'br' | 'gzip'>}
 */
export function parseAcceptEncoding(headerValue) {
  if (typeof headerValue !== 'string' || !headerValue.trim()) {
    return [];
  }

  const weights = new Map();
  const parts = headerValue.split(',');

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;

    const segments = part.split(';');
    const coding = segments[0].trim().toLowerCase();
    if (!coding) continue;

    let q = 1;
    let validQ = true;
    for (let i = 1; i < segments.length; i += 1) {
      const param = segments[i].trim();
      const eqIdx = param.indexOf('=');
      if (eqIdx === -1) continue;
      const key = param.slice(0, eqIdx).trim().toLowerCase();
      if (key !== 'q') continue;
      const rawQ = param.slice(eqIdx + 1).trim();
      const parsed = Number(rawQ);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
        validQ = false;
      } else {
        q = parsed;
      }
      break;
    }

    if (!validQ) continue;
    if (coding === 'br' || coding === 'gzip') {
      const prev = weights.get(coding);
      if (prev === undefined || q > prev) {
        weights.set(coding, q);
      }
    }
  }

  const candidates = [];
  for (const coding of ['br', 'gzip']) {
    const q = weights.get(coding);
    if (q !== undefined && q > 0) {
      candidates.push({ coding, q });
    }
  }

  candidates.sort((a, b) => {
    if (b.q !== a.q) return b.q - a.q;
    return a.coding === 'br' ? -1 : 1;
  });

  return candidates.map((c) => c.coding);
}

/**
 * Return the exact Content-Type header for a static file path.
 * @param {string} filePath
 * @returns {string}
 */
export function getMimeType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function isCompressibleExt(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return COMPRESSIBLE_EXTENSIONS.has(ext);
}

/**
 * Return true for Vite content-hashed asset files under /assets/.
 * @param {string} normalizedPath
 * @returns {boolean}
 */
export function isHashedAssetPath(normalizedPath) {
  if (typeof normalizedPath !== 'string' || !normalizedPath.startsWith('/assets/')) {
    return false;
  }
  const base = path.posix.basename(normalizedPath);
  return HASHED_ASSET_BASENAME_RE.test(base);
}

/**
 * Compute Cache-Control header value for a normalized URL path.
 * @param {string} normalizedPath
 * @returns {string}
 */
export function getCacheControlForPath(normalizedPath) {
  if (NO_CACHE_PATHS.has(normalizedPath)) {
    return 'no-cache';
  }
  if (isHashedAssetPath(normalizedPath)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=86400';
}

/**
 * Safely resolve a raw request URL path against distDir.
 * Rejects null bytes, backslashes, raw/encoded traversal, and escapes.
 * @param {string} distDir
 * @param {string} rawUrlPath
 * @returns {{ ok: true, normalizedPath: string, filePath: string } | { ok: false, status: number }}
 */
export function resolveSafeStaticPath(distDir, rawUrlPath) {
  const resolvedDistDir = path.resolve(distDir);
  if (typeof rawUrlPath !== 'string') {
    return { ok: false, status: 400 };
  }

  const queryIdx = rawUrlPath.indexOf('?');
  const hashIdx = rawUrlPath.indexOf('#');
  let cutIdx = rawUrlPath.length;
  if (queryIdx !== -1 && queryIdx < cutIdx) cutIdx = queryIdx;
  if (hashIdx !== -1 && hashIdx < cutIdx) cutIdx = hashIdx;
  const rawPathname = rawUrlPath.slice(0, cutIdx);

  if (
    !rawPathname.startsWith('/') ||
    rawPathname.includes('\0') ||
    rawPathname.includes('\\') ||
    ENCODED_TRAVERSAL_RE.test(rawPathname)
  ) {
    return { ok: false, status: 400 };
  }

  const rawSegments = rawPathname.split('/');
  if (rawSegments.some((seg) => seg === '..')) {
    return { ok: false, status: 400 };
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return { ok: false, status: 400 };
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    return { ok: false, status: 400 };
  }

  const decodedSegments = decoded.split('/');
  if (decodedSegments.some((seg) => seg === '..')) {
    return { ok: false, status: 400 };
  }

  const normalizedPosix = path.posix.normalize(decoded);
  if (normalizedPosix.includes('..')) {
    return { ok: false, status: 400 };
  }

  const normalizedPath = normalizedPosix === '/' ? '/index.html' : normalizedPosix;
  if (!normalizedPath.startsWith('/')) {
    return { ok: false, status: 400 };
  }

  // Block direct access to pre-compressed sidecar files unless requested?
  // Allow path resolution normally; 404/dotfiles/realpath guard handles access.
  const relPath = normalizedPath.replace(/^\/+/, '');
  const candidate = path.resolve(resolvedDistDir, relPath);

  if (candidate !== resolvedDistDir && !candidate.startsWith(resolvedDistDir + path.sep)) {
    return { ok: false, status: 403 };
  }

  return { ok: true, normalizedPath, filePath: candidate };
}

function getRealRoot(distRoot) {
  try {
    return fs.realpathSync(distRoot);
  } catch {
    return null;
  }
}

function resolveRegularFileInsideRoot(filePath, distRootReal) {
  if (!distRootReal) return { status: 'missing' };

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return { status: 'missing' };
  }

  if (!stat.isFile()) {
    return { status: 'missing' };
  }

  let realFile;
  try {
    realFile = fs.realpathSync(filePath);
  } catch {
    return { status: 'missing' };
  }

  if (realFile !== distRootReal && !realFile.startsWith(distRootReal + path.sep)) {
    return { status: 'forbidden' };
  }

  return { status: 'ok', realPath: realFile };
}

function sendStaticFile(req, res, distRoot, filePath, normalizedPath) {
  const distRootReal = getRealRoot(distRoot);
  const check = resolveRegularFileInsideRoot(filePath, distRootReal);

  if (check.status === 'forbidden') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json(formatErrorBody('INVALID_PATH', 'Invalid request path.'));
    return true;
  }

  if (check.status !== 'ok') {
    return false;
  }

  const contentType = getMimeType(filePath);
  const cacheControl = getCacheControlForPath(normalizedPath);
  const compressible = isCompressibleExt(filePath);

  let chosenPath = check.realPath;
  let encoding = null;

  if (compressible) {
    res.vary('Accept-Encoding');
    const accepted = parseAcceptEncoding(req.get('accept-encoding'));
    for (const candidateEncoding of accepted) {
      const ext = candidateEncoding === 'br' ? '.br' : '.gz';
      const compressedCheck = resolveRegularFileInsideRoot(`${filePath}${ext}`, distRootReal);
      if (compressedCheck.status === 'ok') {
        chosenPath = compressedCheck.realPath;
        encoding = candidateEncoding;
        break;
      }
    }
  }

  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  };
  if (encoding) {
    headers['Content-Encoding'] = encoding;
  }

  res.sendFile(
    chosenPath,
    {
      cacheControl: false,
      etag: true,
      lastModified: true,
      dotfiles: 'ignore',
      headers,
    },
    (err) => {
      if (err && !res.headersSent) {
        const status = err.statusCode === 404 ? 404 : 500;
        res.setHeader('Cache-Control', 'no-store');
        res
          .status(status)
          .json(formatErrorBody(status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR', status === 404 ? 'File not found.' : 'Failed to serve file.'));
      }
    }
  );

  return true;
}

function isMissingStaticAssetPath(normalizedPath) {
  if (normalizedPath.startsWith('/assets/')) return true;
  const ext = path.extname(normalizedPath).toLowerCase();
  return STATIC_ASSET_EXTENSIONS.has(ext);
}

/**
 * Create Express middleware serving static files from clientDistDir with
 * pre-compressed .br/.gz negotiation, caching headers, and strict path safety.
 * @param {string} clientDistDir
 */
export function createStaticAssetMiddleware(clientDistDir) {
  const distRoot = path.resolve(clientDistDir);

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }

    const rawUrl = req.originalUrl || req.url || '/';
    if (rawUrl === '/api' || rawUrl.startsWith('/api/') || rawUrl.startsWith('/api?')) {
      next();
      return;
    }

    const resolved = resolveSafeStaticPath(distRoot, rawUrl);
    if (!resolved.ok) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(resolved.status).json(formatErrorBody('INVALID_PATH', 'Invalid request path.'));
      return;
    }

    // Disallow dotfiles anywhere in path (mirrors dotfiles: 'ignore')
    if (resolved.normalizedPath.split('/').some((seg) => seg.startsWith('.') && seg.length > 1)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json(formatErrorBody('NOT_FOUND', 'File not found.'));
      return;
    }

    const handled = sendStaticFile(req, res, distRoot, resolved.filePath, resolved.normalizedPath);
    if (handled) return;

    if (isMissingStaticAssetPath(resolved.normalizedPath)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json(formatErrorBody('NOT_FOUND', 'File not found.'));
      return;
    }

    next();
  };
}

/**
 * Create Express handler for SPA fallback routes, serving index.html with
 * Cache-Control: no-cache, Vary: Accept-Encoding, and .br/.gz negotiation.
 * @param {string} clientDistDir
 */
export function createSpaFallbackHandler(clientDistDir) {
  const distRoot = path.resolve(clientDistDir);

  return (req, res) => {
    const indexPath = path.join(distRoot, 'index.html');
    const handled = sendStaticFile(req, res, distRoot, indexPath, '/index.html');
    if (!handled && !res.headersSent) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).json(formatErrorBody('NOT_FOUND', 'Page not found.'));
    }
  };
}
