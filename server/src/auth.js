/**
 * Authentication helpers: email/password validation, scrypt password hashing,
 * HMAC-SHA256 signed session tokens, and HttpOnly cookie helpers.
 */

import crypto from 'node:crypto';
import { AppError } from './errors.js';

export const SESSION_COOKIE_NAME = 'pc_session';
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const SESSION_MAX_AGE_SECONDS = Math.floor(SESSION_TTL_MS / 1000);
const EMAIL_MAX_LENGTH = 254;
const EMAIL_LOCAL_MAX_LENGTH = 64;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;
const DISPLAY_NAME_MAX_LENGTH = 60;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_KEY_LENGTH = 64;
const HEX_PATTERN = /^[0-9a-f]+$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Normalizes an email address by trimming surrounding whitespace and lowercasing.
 * @param {unknown} email
 * @returns {string}
 */
export function normalizeEmail(email) {
  if (typeof email !== 'string') {
    return '';
  }
  return email.trim().toLowerCase();
}

/**
 * Validates and normalizes an email address.
 * @param {unknown} email
 * @returns {string}
 */
export function validateEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized || normalized.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(normalized)) {
    throw new AppError('INVALID_EMAIL', 400, 'Enter a valid email address.');
  }

  const [localPart, domainPart] = normalized.split('@');
  if (
    !localPart ||
    !domainPart ||
    localPart.length > EMAIL_LOCAL_MAX_LENGTH ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    domainPart.startsWith('.') ||
    domainPart.endsWith('.') ||
    localPart.includes('..') ||
    domainPart.includes('..')
  ) {
    throw new AppError('INVALID_EMAIL', 400, 'Enter a valid email address.');
  }

  return normalized;
}

/**
 * Validates that a password is a string between 8 and 128 characters.
 * @param {unknown} password
 * @returns {string}
 */
export function validatePassword(password) {
  if (
    typeof password !== 'string' ||
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH
  ) {
    throw new AppError('INVALID_PASSWORD', 400, 'Password must be 8 to 128 characters.');
  }
  return password;
}

/**
 * Sanitizes an optional display name into a trimmed string of at most 60 characters.
 * @param {unknown} name
 * @returns {string}
 */
export function sanitizeDisplayName(name) {
  if (typeof name !== 'string') {
    return '';
  }
  return name.trim().slice(0, DISPLAY_NAME_MAX_LENGTH);
}

/**
 * Hashes a password with a random 16-byte salt using scrypt.
 * Format: `scrypt$<saltHex>$<hashHex>`
 * @param {string} password
 * @returns {string}
 */
export function hashPassword(password) {
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

/**
 * Precomputed dummy scrypt hash used on login for unknown emails so response
 * timing matches checking a real account password.
 */
export const DUMMY_PASSWORD_HASH = hashPassword('plate-copilot-dummy-timing-guard');

/**
 * Verifies a password against a stored `scrypt$<saltHex>$<hashHex>` hash
 * using constant-time comparison. Returns false for any malformed input.
 * @param {unknown} password
 * @param {unknown} storedHash
 * @returns {boolean}
 */
export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const [, saltHex, hashHex] = parts;
  if (
    !saltHex ||
    !hashHex ||
    saltHex.length !== SCRYPT_SALT_BYTES * 2 ||
    hashHex.length !== SCRYPT_KEY_LENGTH * 2 ||
    !HEX_PATTERN.test(saltHex) ||
    !HEX_PATTERN.test(hashHex)
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (salt.length !== SCRYPT_SALT_BYTES || expected.length !== SCRYPT_KEY_LENGTH) {
      return false;
    }
    const derived = crypto.scryptSync(password, salt, expected.length);
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader) {
  const result = Object.create(null);
  if (typeof cookieHeader !== 'string' || !cookieHeader) {
    return result;
  }

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const separatorIdx = pair.indexOf('=');
    if (separatorIdx === -1) {
      continue;
    }
    const key = pair.slice(0, separatorIdx).trim();
    if (!key) {
      continue;
    }
    let value = pair.slice(separatorIdx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    try {
      result[key] = decodeURIComponent(value);
    } catch {
      result[key] = value;
    }
  }

  return result;
}

function appendSetCookie(res, cookieValue) {
  if (typeof res.append === 'function') {
    res.append('Set-Cookie', cookieValue);
    return;
  }
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  if (!existing) {
    res.setHeader('Set-Cookie', cookieValue);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

/**
 * Creates a session manager that signs, verifies, parses, sets, and clears
 * HMAC-SHA256 session tokens stored in an HttpOnly cookie.
 * @param {{ secret?: string, isProduction?: boolean }} [options]
 */
export function createSessionManager({ secret, isProduction = false } = {}) {
  const signingSecret =
    typeof secret === 'string' && secret.length > 0
      ? secret
      : crypto.randomBytes(32).toString('hex');

  function signPayload(encodedPayload) {
    return crypto
      .createHmac('sha256', signingSecret)
      .update(encodedPayload)
      .digest('base64url');
  }

  /**
   * Signs a session payload into `<base64url(json)>.<base64url(hmac)>`.
   * @param {{ userId: string, email: string }} session
   * @returns {string}
   */
  function signSession({ userId, email }) {
    const payload = {
      userId,
      email,
      exp: Date.now() + SESSION_TTL_MS,
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = signPayload(encodedPayload);
    return `${encodedPayload}.${signature}`;
  }

  /**
   * Verifies a session token's signature and expiration.
   * @param {unknown} token
   * @returns {{ userId: string, email: string, exp: number } | null}
   */
  function verifySessionToken(token) {
    if (typeof token !== 'string' || !token) {
      return null;
    }

    const parts = token.split('.');
    if (parts.length !== 2) {
      return null;
    }

    const [encodedPayload, providedSignature] = parts;
    if (!encodedPayload || !providedSignature) {
      return null;
    }

    const expectedSignature = signPayload(encodedPayload);
    const providedBuf = Buffer.from(providedSignature, 'utf8');
    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    if (providedBuf.length !== expectedBuf.length) {
      return null;
    }
    if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.userId !== 'string' ||
        !parsed.userId ||
        typeof parsed.email !== 'string' ||
        typeof parsed.exp !== 'number' ||
        !Number.isFinite(parsed.exp) ||
        parsed.exp <= Date.now()
      ) {
        return null;
      }
      return {
        userId: parsed.userId,
        email: parsed.email,
        exp: parsed.exp,
      };
    } catch {
      return null;
    }
  }

  /**
   * Extracts and verifies the session cookie from an HTTP request.
   * @param {import('node:http').IncomingMessage & { get?: (name: string) => string | undefined }} req
   * @returns {{ userId: string, email: string, exp: number } | null}
   */
  function parseSessionFromRequest(req) {
    const cookieHeader =
      (typeof req?.get === 'function' ? req.get('cookie') : undefined) ??
      req?.headers?.cookie;
    const cookies = parseCookies(cookieHeader);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      return null;
    }
    return verifySessionToken(token);
  }

  /**
   * Sets the signed session cookie on the response.
   * @param {import('node:http').ServerResponse & { append?: (name: string, value: string) => void }} res
   * @param {{ userId: string, email: string }} session
   * @returns {string} The signed token
   */
  function setSessionCookie(res, { userId, email }) {
    const token = signSession({ userId, email });
    const parts = [
      `${SESSION_COOKIE_NAME}=${token}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    ];
    if (isProduction) {
      parts.push('Secure');
    }
    appendSetCookie(res, parts.join('; '));
    return token;
  }

  /**
   * Expires the session cookie on the response.
   * @param {import('node:http').ServerResponse & { append?: (name: string, value: string) => void }} res
   */
  function clearSessionCookie(res) {
    const parts = [
      `${SESSION_COOKIE_NAME}=`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      'Max-Age=0',
    ];
    if (isProduction) {
      parts.push('Secure');
    }
    appendSetCookie(res, parts.join('; '));
  }

  return {
    signSession,
    verifySessionToken,
    parseSessionFromRequest,
    setSessionCookie,
    clearSessionCookie,
  };
}
