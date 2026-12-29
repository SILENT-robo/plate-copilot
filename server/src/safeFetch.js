/**
 * Hardened outbound HTTP(S) fetcher for user-supplied menu links.
 * Enforces scheme/port/hostname rules, rejects obfuscated IPs, blocks all
 * private/reserved/metadata IPv4 & IPv6 addresses, pins DNS lookup to the
 * validated address, follows redirects manually, enforces streaming byte caps
 * before and after decompression, and never leaks URLs/headers/IPs in errors.
 */

import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { detectUploadMimeType } from './imageValidation.js';

export const SAFE_FETCH_MAX_URL_LENGTH = 2000;
export const SAFE_FETCH_TIMEOUT_MS = 8000;
export const SAFE_FETCH_MAX_REDIRECTS = 3;
export const SAFE_FETCH_MAX_PAGE_BYTES = 3 * 1024 * 1024;
export const SAFE_FETCH_MAX_BINARY_BYTES = 10 * 1024 * 1024;
export const SAFE_FETCH_USER_AGENT = 'PlateCopilotMenuReader/1.0';

const DEFAULT_ERROR_MESSAGES = Object.freeze({
  REFUSED_URL: "That isn't a link I can open.",
  LINK_FETCH_FAILED: "Couldn't open that link. Check it and try again.",
  LINK_SIGN_IN_REQUIRED: 'That page needs a sign-in. Take a screenshot of it and choose that.',
  BODY_TOO_LARGE: "Couldn't open that link. Check it and try again.",
  UNSUPPORTED_CONTENT_TYPE: "Couldn't open that link. Check it and try again.",
  TIMEOUT: "Couldn't open that link. Check it and try again.",
  TOO_MANY_REDIRECTS: "Couldn't open that link. Check it and try again.",
});

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SIGN_IN_STATUSES = new Set([401, 403, 407]);

const PAGE_CONTENT_TYPES = Object.freeze({
  'text/html': 'html',
  'application/xhtml+xml': 'html',
  'text/plain': 'text',
});

const BINARY_CONTENT_TYPES = Object.freeze({
  'application/pdf': 'pdf',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
});

const CONTROL_OR_SPACE_RE = /[\u0000-\u001F\u007F\s]/;
const RAW_SCHEME_AUTH_RE = /^(https?):\/\/([^/?#]+)/i;
const PURE_INTEGER_HOST_RE = /^(?:0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)$/i;
const NUMERIC_LABEL_RE = /^(?:0x[0-9a-f]+|[0-9]+)$/i;

/**
 * Error thrown by safeFetch / validateMenuUrl.
 * Messages are intentionally generic and never include URLs, IPs, headers, or page content.
 */
export class SafeFetchError extends Error {
  /**
   * @param {string} code
   * @param {string} [message]
   */
  constructor(code, message) {
    super(message || DEFAULT_ERROR_MESSAGES[code] || DEFAULT_ERROR_MESSAGES.LINK_FETCH_FAILED);
    this.name = 'SafeFetchError';
    this.code = code || 'LINK_FETCH_FAILED';
  }
}

function refusedError() {
  return new SafeFetchError('REFUSED_URL');
}

function parseStrictIpv4Octets(ip) {
  if (typeof ip !== 'string') return null;
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets = [];
  for (const part of parts) {
    if (!/^[0-9]+$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

/**
 * Returns true if an IPv4 address belongs to any private, loopback, link-local,
 * CGNAT, multicast, benchmarking, documentation, or reserved range.
 * @param {string} ip
 * @returns {boolean}
 */
export function isBlockedIpv4(ip) {
  const octets = parseStrictIpv4Octets(ip);
  if (!octets) return true;
  const [a, b, c] = octets;

  // 0.0.0.0/8 (unspecified / "this network")
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC 6598 carrier-grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local + cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && c === 2) return true;
  // 192.88.99.0/24 (6to4 relay anycast)
  if (a === 192 && b === 88 && c === 99) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && b === 51 && c === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved + 255.255.255.255 broadcast)
  if (a >= 224) return true;

  return false;
}

function parseIpv6Hextets(rawIp) {
  if (typeof rawIp !== 'string') return null;
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  if (!ip || ip.includes('%')) return null;

  // Handle embedded dotted-quad IPv4 suffix (e.g. ::ffff:127.0.0.1 or ::127.0.0.1)
  let tailHextets = [];
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.includes('.')) {
    const v4Part = ip.slice(lastColon + 1);
    const octets = parseStrictIpv4Octets(v4Part);
    if (!octets) return null;
    tailHextets = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    ip = ip.slice(0, lastColon);
    if (ip === '') ip = '::';
    else if (ip.endsWith(':')) ip += ':';
  }

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parsePart = (segment) => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const out = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 2) {
    const left = parsePart(doubleColonParts[0]);
    const right = parsePart(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length + tailHextets.length);
    if (missing < 1) return null;
    return [...left, ...new Array(missing).fill(0), ...right, ...tailHextets];
  }

  const full = parsePart(ip);
  if (!full || full.length + tailHextets.length !== 8) return null;
  return [...full, ...tailHextets];
}

function embeddedIpv4FromHextets(h6, h7) {
  return `${(h6 >> 8) & 0xff}.${h6 & 0xff}.${(h7 >> 8) & 0xff}.${h7 & 0xff}`;
}

/**
 * Returns true if an IPv6 address (including IPv4-mapped/compatible/NAT64/6to4/Teredo)
 * is private, loopback, link-local, multicast, documentation, or otherwise non-global.
 * @param {string} ip
 * @returns {boolean}
 */
export function isBlockedIpv6(ip) {
  const h = parseIpv6Hextets(ip);
  if (!h) return true;

  const [h0, h1, h2, h3, h4, h5, h6, h7] = h;
  const allZeroPrefix5 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (allZeroPrefix5 && h5 === 0 && h6 === 0 && (h7 === 0 || h7 === 1)) return true;

  // ::/96 (deprecated IPv4-compatible IPv6)
  if (allZeroPrefix5 && h5 === 0) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix5 && h5 === 0xffff) {
    return isBlockedIpv4(embeddedIpv4FromHextets(h6, h7));
  }

  // ::ffff:0:0:0/96 (IPv4-translated)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    return isBlockedIpv4(embeddedIpv4FromHextets(h6, h7));
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return true;
  }

  // 64:ff9b:1::/48 (NAT64 local-use)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) return true;

  // 100::/64 (discard-only)
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;

  // fc00::/7 (unique local address)
  if ((h0 & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (link-local)
  if ((h0 & 0xffc0) === 0xfe80) return true;

  // fec0::/10 (deprecated site-local)
  if ((h0 & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (multicast)
  if ((h0 & 0xff00) === 0xff00) return true;

  // 2002::/16 (6to4 — encodes IPv4 in h1:h2)
  if (h0 === 0x2002) return true;

  // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:10::/28, 2001:20::/28, 2001:db8::/32 (docs)
  if (h0 === 0x2001) {
    if (h1 === 0x0000) return true;
    if (h1 === 0x0002 && h2 === 0x0000) return true;
    if ((h1 & 0xfff0) === 0x0010) return true;
    if ((h1 & 0xfff0) === 0x0020) return true;
    if (h1 === 0x0db8) return true;
  }

  // Only allow public global unicast 2000::/3
  if ((h0 & 0xe000) !== 0x2000) return true;

  return false;
}

/**
 * Returns true if any IPv4 or IPv6 literal is blocked (or invalid).
 * @param {string} ip
 * @returns {boolean}
 */
export function isBlockedIp(ip) {
  if (typeof ip !== 'string') return true;
  const trimmed = ip.trim().replace(/^\[|\]$/g, '');
  if (!trimmed || trimmed.includes('%')) return true;
  const family = net.isIP(trimmed);
  if (family === 4) return isBlockedIpv4(trimmed);
  if (family === 6) return isBlockedIpv6(trimmed);
  return true;
}

function isUnusualNumericHost(rawHost) {
  if (!rawHost) return true;
  if (rawHost.startsWith('[') && rawHost.endsWith(']')) {
    return false;
  }
  const stripped = rawHost.replace(/\.+$/, '');
  if (!stripped) return true;

  // Single integer host (decimal, octal, or hex like 2130706433, 017700000001, 0x7f000001)
  if (PURE_INTEGER_HOST_RE.test(stripped)) {
    return true;
  }

  const labels = stripped.split('.');
  if (labels.some((l) => l.length === 0)) {
    return true;
  }

  // If every label looks numeric (decimal, octal, or hex), enforce strict dotted-quad decimal.
  const allNumeric = labels.every((l) => NUMERIC_LABEL_RE.test(l));
  if (allNumeric) {
    if (labels.length !== 4) return true;
    for (const label of labels) {
      if (/^0x/i.test(label)) return true;
      if (label.length > 1 && label.startsWith('0')) return true;
      const n = Number(label);
      if (!Number.isInteger(n) || n < 0 || n > 255) return true;
    }
  }

  return false;
}

function isForbiddenHostname(hostname) {
  if (!hostname) return true;
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
  if (hostname === 'local' || hostname.endsWith('.local')) return true;
  if (hostname === 'internal' || hostname.endsWith('.internal')) return true;
  if (
    hostname === 'metadata' ||
    hostname.endsWith('.metadata') ||
    hostname.startsWith('metadata.') ||
    hostname.includes('.metadata.') ||
    hostname === 'metadata.goog' ||
    hostname === 'instance-data'
  ) {
    return true;
  }
  return false;
}

function extractRawHostFromAuthority(authority) {
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx === -1) return null;
    const after = authority.slice(closeIdx + 1);
    if (after && !/^:\d*$/.test(after)) return null;
    return authority.slice(0, closeIdx + 1);
  }
  const colonIdx = authority.indexOf(':');
  if (colonIdx === -1) return authority;
  // Reject multiple colons without brackets
  if (authority.indexOf(':', colonIdx + 1) !== -1) return null;
  const portPart = authority.slice(colonIdx + 1);
  if (portPart && !/^\d+$/.test(portPart)) return null;
  return authority.slice(0, colonIdx);
}

/**
 * Strictly validates a user-supplied menu URL before any network resolution.
 * @param {unknown} rawUrl
 * @returns {{ url: URL, normalizedUrl: string, hostname: string, port: number, isHttps: boolean }}
 */
export function validateMenuUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    throw refusedError();
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > SAFE_FETCH_MAX_URL_LENGTH) {
    throw refusedError();
  }
  if (CONTROL_OR_SPACE_RE.test(trimmed)) {
    throw refusedError();
  }

  const rawMatch = RAW_SCHEME_AUTH_RE.exec(trimmed);
  if (!rawMatch) {
    throw refusedError();
  }
  const rawAuthority = rawMatch[2];
  if (!rawAuthority || rawAuthority.includes('\\') || rawAuthority.includes('@')) {
    throw refusedError();
  }

  const rawHost = extractRawHostFromAuthority(rawAuthority);
  if (!rawHost || isUnusualNumericHost(rawHost)) {
    throw refusedError();
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw refusedError();
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw refusedError();
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw refusedError();
  }

  const isHttps = parsed.protocol === 'https:';
  const defaultPort = isHttps ? '443' : '80';
  if (parsed.port !== '' && parsed.port !== defaultPort) {
    throw refusedError();
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!hostname || hostname.includes('%')) {
    throw refusedError();
  }
  if (isForbiddenHostname(hostname)) {
    throw refusedError();
  }

  const ipFamily = net.isIP(hostname);
  if (ipFamily !== 0 && isBlockedIp(hostname)) {
    throw refusedError();
  }

  return {
    url: parsed,
    normalizedUrl: parsed.href,
    hostname,
    port: isHttps ? 443 : 80,
    isHttps,
  };
}

function normalizeContentType(headerValue) {
  if (typeof headerValue !== 'string') return '';
  return headerValue.split(';')[0].trim().toLowerCase();
}

function classifyContentType(contentType) {
  if (Object.hasOwn(PAGE_CONTENT_TYPES, contentType)) {
    return {
      kind: PAGE_CONTENT_TYPES[contentType],
      maxBytes: SAFE_FETCH_MAX_PAGE_BYTES,
      needsSniff: false,
    };
  }
  if (Object.hasOwn(BINARY_CONTENT_TYPES, contentType)) {
    return {
      kind: BINARY_CONTENT_TYPES[contentType],
      maxBytes: SAFE_FETCH_MAX_BINARY_BYTES,
      needsSniff: false,
    };
  }
  if (!contentType || contentType === 'application/octet-stream') {
    return {
      kind: null,
      maxBytes: SAFE_FETCH_MAX_BINARY_BYTES,
      needsSniff: true,
    };
  }
  return null;
}

function createDecompressor(contentEncoding) {
  const enc = typeof contentEncoding === 'string' ? contentEncoding.trim().toLowerCase() : '';
  if (!enc || enc === 'identity') {
    return null;
  }
  if (enc === 'gzip' || enc === 'x-gzip') {
    return zlib.createGunzip();
  }
  if (enc === 'deflate') {
    return zlib.createInflate();
  }
  if (enc === 'br') {
    return zlib.createBrotliDecompress();
  }
  throw new SafeFetchError('UNSUPPORTED_CONTENT_TYPE');
}

function createPinnedLookup(pinnedAddress, pinnedFamily) {
  return function pinnedLookup(_hostname, opts, cb) {
    const callback = typeof opts === 'function' ? opts : cb;
    const wantAll = Boolean(opts && typeof opts === 'object' && opts.all);
    if (wantAll) {
      callback(null, [{ address: pinnedAddress, family: pinnedFamily }]);
      return;
    }
    callback(null, pinnedAddress, pinnedFamily);
  };
}

function readBoundedResponseBody(res, req, { maxBytes, needsSniff, contentEncoding, abortSignal }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let wireBytes = 0;
    let decodedBytes = 0;
    let sniffedKind = null;
    let sniffedContentType = null;
    const chunks = [];
    let decompressor = null;

    const cleanup = () => {
      if (abortSignal) {
        abortSignal.removeEventListener('abort', onAbort);
      }
      if (decompressor) {
        decompressor.removeAllListeners();
      }
      res.removeAllListeners('data');
      res.removeAllListeners('end');
      res.removeAllListeners('error');
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        decompressor?.destroy();
      } catch {
        // ignore
      }
      try {
        res.destroy();
      } catch {
        // ignore
      }
      try {
        req.destroy();
      } catch {
        // ignore
      }
      reject(err);
    };

    const onAbort = () => {
      const code = abortSignal?.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'LINK_FETCH_FAILED';
      fail(new SafeFetchError(code));
    };

    if (abortSignal?.aborted) {
      onAbort();
      return;
    }
    if (abortSignal) {
      abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      decompressor = createDecompressor(contentEncoding);
    } catch (err) {
      fail(err);
      return;
    }

    const handleDecodedChunk = (chunk) => {
      if (settled) return;
      decodedBytes += chunk.length;
      if (decodedBytes > maxBytes) {
        fail(new SafeFetchError('BODY_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);

      if (needsSniff && !sniffedKind) {
        const preview = chunks.length === 1 ? chunk : Buffer.concat(chunks, Math.min(decodedBytes, 32));
        if (preview.length >= 12) {
          const detected = detectUploadMimeType(preview, { allowPdf: true });
          if (!detected || !BINARY_CONTENT_TYPES[detected]) {
            fail(new SafeFetchError('UNSUPPORTED_CONTENT_TYPE'));
            return;
          }
          sniffedKind = BINARY_CONTENT_TYPES[detected];
          sniffedContentType = detected;
        }
      }
    };

    const finish = () => {
      if (settled) return;
      const buffer = Buffer.concat(chunks, decodedBytes);
      if (needsSniff && !sniffedKind) {
        const detected = detectUploadMimeType(buffer, { allowPdf: true });
        if (!detected || !BINARY_CONTENT_TYPES[detected]) {
          fail(new SafeFetchError('UNSUPPORTED_CONTENT_TYPE'));
          return;
        }
        sniffedKind = BINARY_CONTENT_TYPES[detected];
        sniffedContentType = detected;
      }
      settled = true;
      cleanup();
      resolve({ buffer, sniffedKind, sniffedContentType });
    };

    if (decompressor) {
      decompressor.on('data', handleDecodedChunk);
      decompressor.on('end', finish);
      decompressor.on('error', () => fail(new SafeFetchError('LINK_FETCH_FAILED')));
      res.on('data', (chunk) => {
        if (settled) return;
        wireBytes += chunk.length;
        if (wireBytes > maxBytes) {
          fail(new SafeFetchError('BODY_TOO_LARGE'));
          return;
        }
        decompressor.write(chunk);
      });
      res.on('end', () => {
        if (!settled) decompressor.end();
      });
      res.on('error', () => fail(new SafeFetchError('LINK_FETCH_FAILED')));
    } else {
      res.on('data', (chunk) => {
        if (settled) return;
        wireBytes += chunk.length;
        if (wireBytes > maxBytes) {
          fail(new SafeFetchError('BODY_TOO_LARGE'));
          return;
        }
        handleDecodedChunk(chunk);
      });
      res.on('end', finish);
      res.on('error', () => fail(new SafeFetchError('LINK_FETCH_FAILED')));
    }
  });
}

function sendSingleHopRequest({
  validated,
  pinnedAddress,
  pinnedFamily,
  abortSignal,
  requestImpl,
  remainingMs,
}) {
  const AgentClass = validated.isHttps ? https.Agent : http.Agent;
  const agent = new AgentClass({
    keepAlive: false,
    autoSelectFamily: false,
    lookup: createPinnedLookup(pinnedAddress, pinnedFamily),
  });

  const doRequest =
    requestImpl || (validated.isHttps ? https.request : http.request);

  const reqOptions = {
    protocol: validated.url.protocol,
    hostname: validated.hostname,
    port: validated.port,
    path: `${validated.url.pathname}${validated.url.search}`,
    method: 'GET',
    agent,
    timeout: Math.max(1, remainingMs),
    headers: {
      'User-Agent': SAFE_FETCH_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,text/plain,application/pdf,image/jpeg,image/png,image/webp;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      Connection: 'close',
    },
    ...(validated.isHttps ? { servername: validated.hostname } : {}),
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;

    const cleanup = () => {
      if (abortSignal) {
        abortSignal.removeEventListener('abort', onAbort);
      }
      agent.destroy();
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      try {
        req?.destroy();
      } catch {
        // ignore
      }
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      const code = abortSignal?.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'LINK_FETCH_FAILED';
      fail(new SafeFetchError(code));
    };

    if (abortSignal?.aborted) {
      onAbort();
      return;
    }
    if (abortSignal) {
      abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      req = doRequest(reqOptions, (res) => {
        if (settled) {
          res.destroy();
          return;
        }
        resolve({
          req,
          res,
          releaseAgent: cleanup,
          markSettled: () => {
            settled = true;
          },
        });
      });
    } catch {
      fail(new SafeFetchError('LINK_FETCH_FAILED'));
      return;
    }

    req.on('timeout', () => fail(new SafeFetchError('TIMEOUT')));
    req.on('error', () => {
      const code = abortSignal?.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'LINK_FETCH_FAILED';
      fail(new SafeFetchError(code));
    });
    req.end();
  });
}

async function resolveAndCheckHostname(hostname, lookupFn) {
  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedIp(hostname)) {
      throw refusedError();
    }
    return { address: hostname, family: literalFamily };
  }

  let records;
  try {
    records = await lookupFn(hostname, { all: true, verbatim: true });
  } catch {
    throw new SafeFetchError('LINK_FETCH_FAILED');
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new SafeFetchError('LINK_FETCH_FAILED');
  }

  for (const rec of records) {
    if (!rec || typeof rec.address !== 'string' || isBlockedIp(rec.address)) {
      throw refusedError();
    }
  }

  const first = records[0];
  const family = first.family === 6 ? 6 : 4;
  return { address: first.address, family };
}

/**
 * Safely fetches an HTTP(S) menu page, PDF, or image with strict SSRF defenses.
 * @param {string} rawUrl
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxRedirects]
 * @param {AbortSignal} [options.signal]
 * @param {Function} [options.lookup]
 * @param {Function} [options.requestImpl]
 * @param {() => number} [options.now]
 * @returns {Promise<{ status: number, contentType: string, kind: 'html' | 'text' | 'pdf' | 'image', buffer: Buffer, finalUrl: string }>}
 */
export async function safeFetch(rawUrl, options = {}) {
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : SAFE_FETCH_TIMEOUT_MS;
  const maxRedirects =
    Number.isInteger(options.maxRedirects) && options.maxRedirects >= 0
      ? options.maxRedirects
      : SAFE_FETCH_MAX_REDIRECTS;
  const lookupFn = options.lookup || ((host, opts) => dns.lookup(host, opts));
  const nowFn = options.now || (() => Date.now());
  const deadline = nowFn() + timeoutMs;

  const controller = new AbortController();
  const timeoutErr = new DOMException('Request timed out', 'TimeoutError');
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort(timeoutErr);
    }
  }, timeoutMs);

  const onCallerAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(options.signal.reason || new DOMException('Aborted', 'AbortError'));
    }
  };
  if (options.signal) {
    if (options.signal.aborted) {
      onCallerAbort();
    } else {
      options.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  try {
    let currentUrl = rawUrl;
    const visited = new Set();

    for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
      if (controller.signal.aborted) {
        throw new SafeFetchError(
          controller.signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'LINK_FETCH_FAILED'
        );
      }

      const validated = validateMenuUrl(currentUrl);
      if (visited.has(validated.normalizedUrl)) {
        throw new SafeFetchError('TOO_MANY_REDIRECTS');
      }
      visited.add(validated.normalizedUrl);

      const pinned = await resolveAndCheckHostname(validated.hostname, lookupFn);
      const remainingMs = deadline - nowFn();
      if (remainingMs <= 0) {
        throw new SafeFetchError('TIMEOUT');
      }

      const hop = await sendSingleHopRequest({
        validated,
        pinnedAddress: pinned.address,
        pinnedFamily: pinned.family,
        abortSignal: controller.signal,
        requestImpl: options.requestImpl,
        remainingMs,
      });

      const { req, res, releaseAgent, markSettled } = hop;
      try {
        const status = res.statusCode || 0;

        if (REDIRECT_STATUSES.has(status)) {
          const location = res.headers?.location;
          res.resume();
          res.destroy();
          req.destroy();
          if (!location || typeof location !== 'string') {
            throw new SafeFetchError('LINK_FETCH_FAILED');
          }
          if (redirectCount >= maxRedirects) {
            throw new SafeFetchError('TOO_MANY_REDIRECTS');
          }
          let nextUrl;
          try {
            nextUrl = new URL(location.trim(), validated.normalizedUrl).href;
          } catch {
            throw refusedError();
          }
          // Re-check immediately so private/non-http redirects fail with REFUSED_URL.
          validateMenuUrl(nextUrl);
          currentUrl = nextUrl;
          continue;
        }

        if (SIGN_IN_STATUSES.has(status)) {
          res.destroy();
          req.destroy();
          throw new SafeFetchError('LINK_SIGN_IN_REQUIRED');
        }

        if (status !== 200) {
          res.destroy();
          req.destroy();
          throw new SafeFetchError('LINK_FETCH_FAILED');
        }

        const contentType = normalizeContentType(res.headers?.['content-type']);
        const spec = classifyContentType(contentType);
        if (!spec) {
          res.destroy();
          req.destroy();
          throw new SafeFetchError('UNSUPPORTED_CONTENT_TYPE');
        }

        const rawContentLength = res.headers?.['content-length'];
        if (typeof rawContentLength === 'string' && /^\d+$/.test(rawContentLength.trim())) {
          if (Number(rawContentLength.trim()) > spec.maxBytes) {
            res.destroy();
            req.destroy();
            throw new SafeFetchError('BODY_TOO_LARGE');
          }
        }

        const bodyResult = await readBoundedResponseBody(res, req, {
          maxBytes: spec.maxBytes,
          needsSniff: spec.needsSniff,
          contentEncoding: res.headers?.['content-encoding'],
          abortSignal: controller.signal,
        });

        markSettled();
        return {
          status,
          contentType: bodyResult.sniffedContentType || contentType,
          kind: bodyResult.sniffedKind || spec.kind,
          buffer: bodyResult.buffer,
          finalUrl: validated.normalizedUrl,
        };
      } finally {
        markSettled();
        releaseAgent();
      }
    }

    throw new SafeFetchError('TOO_MANY_REDIRECTS');
  } catch (err) {
    if (err instanceof SafeFetchError) {
      throw err;
    }
    if (controller.signal.aborted && controller.signal.reason?.name === 'TimeoutError') {
      throw new SafeFetchError('TIMEOUT');
    }
    throw new SafeFetchError('LINK_FETCH_FAILED');
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}
