/**
 * GCS-backed account & synced state store with an in-memory fallback
 * for local development and offline tests.
 *
 * Storage layout:
 *   emails/<sha256(normalizedEmail)>.json -> { userId }
 *   users/<userId>/account.json           -> { id, email, displayName, passwordHash, createdAt }
 *   users/<userId>/state.json             -> { state, updatedAt }
 */

import crypto from 'node:crypto';
import { Storage } from '@google-cloud/storage';
import { AppError } from './errors.js';
import { normalizeEmail, sanitizeDisplayName } from './auth.js';
import { validateProfileBounds } from './validate.js';

export const MAX_ACCOUNT_STATE_BYTES = 1_048_576;

const FORBIDDEN_PHOTO_KEYS = new Set([
  'photo',
  'image',
  'imageUrl',
  'dataUrl',
  'previewUrl',
  'blob',
  'file',
]);

const FORBIDDEN_URI_PATTERN = /data:image\/|blob:/i;
const SAFE_USER_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenStringValue(value) {
  return typeof value === 'string' && FORBIDDEN_URI_PATTERN.test(value);
}

/**
 * Recursively strips forbidden photo keys and string values containing
 * `data:image/` or `blob:` URIs from synced account state.
 * @param {unknown} value
 * @returns {unknown}
 */
export function stripForbiddenPhotoData(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') {
    return isForbiddenStringValue(value) ? undefined : value;
  }

  if (seen.has(value)) {
    return undefined;
  }
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      const cleaned = [];
      for (const item of value) {
        if (isForbiddenStringValue(item)) {
          continue;
        }
        const sanitized = stripForbiddenPhotoData(item, seen);
        cleaned.push(sanitized);
      }
      return cleaned;
    }

    const cleaned = {};
    for (const [key, entryValue] of Object.entries(value)) {
      if (FORBIDDEN_PHOTO_KEYS.has(key)) {
        continue;
      }
      if (isForbiddenStringValue(entryValue)) {
        continue;
      }
      const sanitized = stripForbiddenPhotoData(entryValue, seen);
      if (sanitized !== undefined) {
        cleaned[key] = sanitized;
      }
    }
    return cleaned;
  } finally {
    seen.delete(value);
  }
}

/**
 * Computes a deterministic SHA-256 hex digest of a normalized email for GCS key paths.
 * @param {string} normalizedEmail
 * @returns {string}
 */
export function hashEmailForKey(normalizedEmail) {
  return crypto.createHash('sha256').update(normalizedEmail).digest('hex');
}

function isGcsNotFound(err) {
  return err?.code === 404 || err?.response?.statusCode === 404;
}

function isGcsPreconditionFailed(err) {
  return err?.code === 412;
}

function emailIndexPath(normalizedEmail) {
  return `emails/${hashEmailForKey(normalizedEmail)}.json`;
}

function accountPath(userId) {
  return `users/${userId}/account.json`;
}

function statePath(userId) {
  return `users/${userId}/state.json`;
}

function toPublicUser(account) {
  return {
    id: account.id,
    email: account.email,
    displayName: account.displayName,
    createdAt: account.createdAt,
  };
}

/**
 * Creates an account store backed by a GCS bucket when `bucketName` is non-empty,
 * or an in-memory Map when `bucketName` is empty.
 * @param {{ bucketName?: string, storageClient?: import('@google-cloud/storage').Storage | null }} [options]
 */
export function createAccountStore({ bucketName = '', storageClient = null } = {}) {
  const trimmedBucket = typeof bucketName === 'string' ? bucketName.trim() : '';
  const useGcs = trimmedBucket.length > 0;
  const bucket = useGcs ? (storageClient ?? new Storage()).bucket(trimmedBucket) : null;
  const memory = useGcs ? null : new Map();

  async function readJson(key) {
    if (useGcs) {
      try {
        const [buffer] = await bucket.file(key).download();
        return JSON.parse(buffer.toString('utf8'));
      } catch (err) {
        if (isGcsNotFound(err)) {
          return null;
        }
        throw err;
      }
    }

    const raw = memory.get(key);
    if (raw === undefined) {
      return null;
    }
    return JSON.parse(raw);
  }

  async function writeJson(key, serialized, { ifGenerationMatch } = {}) {
    if (useGcs) {
      const options = {
        contentType: 'application/json',
        resumable: false,
        ...(ifGenerationMatch !== undefined
          ? { preconditionOpts: { ifGenerationMatch } }
          : {}),
      };
      await bucket.file(key).save(serialized, options);
      return;
    }

    if (ifGenerationMatch === 0 && memory.has(key)) {
      const err = new Error('Precondition Failed');
      err.code = 412;
      throw err;
    }
    memory.set(key, serialized);
  }

  async function deleteObject(key) {
    if (useGcs) {
      try {
        await bucket.file(key).delete({ ignoreNotFound: true });
      } catch (err) {
        if (!isGcsNotFound(err)) {
          throw err;
        }
      }
      return;
    }
    memory.delete(key);
  }

  /**
   * Creates a new user account and atomically claims the normalized email index.
   * Throws AppError('EMAIL_TAKEN', 409) if the email already exists.
   * @param {{ email: string, passwordHash: string, displayName?: string }} input
   */
  async function createUser({ email, passwordHash, displayName = '' }) {
    const normalizedEmail = normalizeEmail(email);
    const indexKey = emailIndexPath(normalizedEmail);

    const existingIndex = await readJson(indexKey);
    if (existingIndex) {
      throw new AppError('EMAIL_TAKEN', 409, 'An account with this email already exists.');
    }

    const userId = crypto.randomUUID();
    const account = {
      id: userId,
      email: normalizedEmail,
      displayName: sanitizeDisplayName(displayName),
      passwordHash,
      createdAt: Date.now(),
    };

    try {
      await writeJson(indexKey, JSON.stringify({ userId }), { ifGenerationMatch: 0 });
    } catch (err) {
      if (isGcsPreconditionFailed(err)) {
        throw new AppError('EMAIL_TAKEN', 409, 'An account with this email already exists.');
      }
      throw err;
    }

    try {
      await writeJson(accountPath(userId), JSON.stringify(account));
    } catch (err) {
      try {
        await deleteObject(indexKey);
      } catch {
        // Best-effort cleanup of email index if account write fails.
      }
      throw err;
    }

    return toPublicUser(account);
  }

  /**
   * Finds a full account record (including `passwordHash`) by email.
   * @param {string} email
   */
  async function findUserByEmail(email) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
      return null;
    }
    const index = await readJson(emailIndexPath(normalizedEmail));
    if (!index || typeof index.userId !== 'string' || !SAFE_USER_ID_PATTERN.test(index.userId)) {
      return null;
    }
    return readJson(accountPath(index.userId));
  }

  /**
   * Finds a public user record (without `passwordHash`) by user ID.
   * @param {string} userId
   */
  async function findUserById(userId) {
    if (typeof userId !== 'string' || !SAFE_USER_ID_PATTERN.test(userId)) {
      return null;
    }
    const account = await readJson(accountPath(userId));
    if (!account) {
      return null;
    }
    return toPublicUser(account);
  }

  /**
   * Reads a user's synced state object and last-updated timestamp.
   * @param {string} userId
   * @returns {Promise<{ state: object | null, updatedAt: number | null }>}
   */
  async function getUserState(userId) {
    if (typeof userId !== 'string' || !SAFE_USER_ID_PATTERN.test(userId)) {
      return { state: null, updatedAt: null };
    }
    const data = await readJson(statePath(userId));
    if (!data || typeof data !== 'object') {
      return { state: null, updatedAt: null };
    }
    return {
      state: isPlainObject(data.state) ? data.state : null,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : null,
    };
  }

  /**
   * Strips forbidden photo data, enforces the 1 MB byte cap, and persists user state.
   * @param {string} userId
   * @param {object} rawState
   * @returns {Promise<{ updatedAt: number }>}
   */
  async function saveUserState(userId, rawState) {
    if (typeof userId !== 'string' || !SAFE_USER_ID_PATTERN.test(userId)) {
      throw new AppError('INVALID_USER_ID', 400, 'Invalid user identifier.');
    }
    if (!isPlainObject(rawState)) {
      throw new AppError('INVALID_STATE', 400, 'Account data must be a JSON object.');
    }

    validateProfileBounds(rawState.profile);

    const state = stripForbiddenPhotoData(rawState);
    const updatedAt = Date.now();
    const serialized = JSON.stringify({ state, updatedAt });

    if (Buffer.byteLength(serialized, 'utf8') > MAX_ACCOUNT_STATE_BYTES) {
      throw new AppError('STATE_TOO_LARGE', 413, 'Account data is too large to sync.');
    }

    await writeJson(statePath(userId), serialized);
    return { updatedAt };
  }

  /**
   * Deletes a user's synced state object (if present).
   * @param {string} userId
   * @returns {Promise<{ deleted: boolean }>}
   */
  async function deleteUserState(userId) {
    if (typeof userId !== 'string' || !SAFE_USER_ID_PATTERN.test(userId)) {
      throw new AppError('INVALID_USER_ID', 400, 'Invalid user identifier.');
    }
    await deleteObject(statePath(userId));
    return { deleted: true };
  }

  return {
    createUser,
    findUserByEmail,
    findUserById,
    getUserState,
    saveUserState,
    deleteUserState,
  };
}
