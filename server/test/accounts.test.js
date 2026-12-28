import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  normalizeEmail,
  validateEmail,
  validatePassword,
  sanitizeDisplayName,
  hashPassword,
  verifyPassword,
  createSessionManager,
} from '../src/auth.js';
import {
  MAX_ACCOUNT_STATE_BYTES,
  stripForbiddenPhotoData,
  hashEmailForKey,
  createAccountStore,
} from '../src/accountStore.js';
import { AppError } from '../src/errors.js';

function createMockRes() {
  const headers = new Map();
  return {
    headers,
    getHeader(name) {
      return headers.get(name.toLowerCase());
    },
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
  };
}

function createMockGcs({ failDownloadWith, failSaveHook } = {}) {
  const objects = new Map();
  const saveCalls = [];
  const deleteCalls = [];

  const storageClient = {
    bucket(bucketName) {
      return {
        name: bucketName,
        file(key) {
          return {
            async download() {
              if (failDownloadWith) {
                throw failDownloadWith(key);
              }
              if (!objects.has(key)) {
                const err = new Error('No such object');
                err.code = 404;
                throw err;
              }
              return [Buffer.from(objects.get(key), 'utf8')];
            },
            async save(data, options) {
              saveCalls.push({ key, data, options });
              if (failSaveHook) {
                await failSaveHook(key, data, options, objects);
              }
              if (options?.preconditionOpts?.ifGenerationMatch === 0 && objects.has(key)) {
                const err = new Error('Precondition Failed');
                err.code = 412;
                throw err;
              }
              objects.set(key, typeof data === 'string' ? data : data.toString('utf8'));
            },
            async delete(options) {
              deleteCalls.push({ key, options });
              objects.delete(key);
            },
          };
        },
      };
    },
  };

  return { storageClient, objects, saveCalls, deleteCalls };
}

describe('auth validation and password helpers', () => {
  it('normalizes email by trimming and lowercasing', () => {
    assert.equal(normalizeEmail('  Alice@Example.COM \n'), 'alice@example.com');
    assert.equal(normalizeEmail(null), '');
    assert.equal(normalizeEmail(123), '');
  });

  it('validates email addresses and rejects malformed inputs', () => {
    assert.equal(validateEmail('  User.Name+tag@Sub.Example.CO  '), 'user.name+tag@sub.example.co');

    const badEmails = [
      '',
      '   ',
      null,
      undefined,
      'plain',
      'a@b',
      'a@b.c',
      'a b@example.com',
      'a..b@example.com',
      '.a@example.com',
      'a.@example.com',
      'a@.example.com',
      'a@example..com',
      `${'a'.repeat(65)}@example.com`,
      `${'a'.repeat(245)}@example.com`,
    ];

    for (const bad of badEmails) {
      assert.throws(
        () => validateEmail(bad),
        (err) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.code, 'INVALID_EMAIL');
          assert.equal(err.status, 400);
          return true;
        }
      );
    }
  });

  it('validates password length between 8 and 128 characters', () => {
    assert.equal(validatePassword('12345678'), '12345678');
    assert.equal(validatePassword('x'.repeat(128)), 'x'.repeat(128));

    for (const bad of ['', '1234567', 'x'.repeat(129), null, undefined, 12345678]) {
      assert.throws(
        () => validatePassword(bad),
        (err) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.code, 'INVALID_PASSWORD');
          assert.equal(err.status, 400);
          return true;
        }
      );
    }
  });

  it('sanitizes display names safely', () => {
    assert.equal(sanitizeDisplayName('  Chef Maya  '), 'Chef Maya');
    assert.equal(sanitizeDisplayName('A'.repeat(80)).length, 60);
    assert.equal(sanitizeDisplayName(undefined), '');
    assert.equal(sanitizeDisplayName(42), '');
  });

  it('hashes passwords with random scrypt salts and verifies with timing-safe comparison', () => {
    const hash1 = hashPassword('correct-horse-battery');
    const hash2 = hashPassword('correct-horse-battery');

    assert.match(hash1, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    assert.notEqual(hash1, hash2);

    assert.equal(verifyPassword('correct-horse-battery', hash1), true);
    assert.equal(verifyPassword('correct-horse-battery', hash2), true);
    assert.equal(verifyPassword('wrong-password', hash1), false);

    // Malformed inputs return false safely without throwing
    assert.equal(verifyPassword('correct-horse-battery', ''), false);
    assert.equal(verifyPassword('correct-horse-battery', 'bcrypt$abc$def'), false);
    assert.equal(verifyPassword('correct-horse-battery', 'scrypt$zz$ff'), false);
    assert.equal(verifyPassword('correct-horse-battery', `scrypt$${'aa'.repeat(16)}$short`), false);
    assert.equal(verifyPassword('correct-horse-battery', `scrypt$short$${'bb'.repeat(64)}`), false);
    assert.equal(verifyPassword('correct-horse-battery', null), false);
    assert.equal(verifyPassword(null, hash1), false);
    assert.equal(verifyPassword('correct-horse-battery', 'scrypt$a$b$c'), false);
  });
});

describe('session manager', () => {
  it('signs and verifies sessions and rejects tampering, wrong secret, or malformed tokens', () => {
    const manager = createSessionManager({ secret: 'test-secret-one' });
    const otherManager = createSessionManager({ secret: 'test-secret-two' });

    const before = Date.now();
    const token = manager.signSession({ userId: 'user-1', email: 'alice@example.com' });
    const session = manager.verifySessionToken(token);

    assert.ok(session);
    assert.equal(session.userId, 'user-1');
    assert.equal(session.email, 'alice@example.com');
    assert.ok(session.exp >= before + SESSION_TTL_MS - 1000);

    // Tampered payload
    const [payload, sig] = token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ userId: 'admin', email: 'admin@example.com', exp: Date.now() + 60_000 }),
      'utf8'
    ).toString('base64url');
    assert.equal(manager.verifySessionToken(`${forgedPayload}.${sig}`), null);

    // Tampered signature
    const badSig = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
    assert.equal(manager.verifySessionToken(`${payload}.${badSig}`), null);

    // Wrong secret
    assert.equal(otherManager.verifySessionToken(token), null);

    // Malformed tokens
    assert.equal(manager.verifySessionToken(''), null);
    assert.equal(manager.verifySessionToken(null), null);
    assert.equal(manager.verifySessionToken('onlyonepart'), null);
    assert.equal(manager.verifySessionToken('a.b.c'), null);
    assert.equal(manager.verifySessionToken('.signature'), null);
  });

  it('rejects expired session tokens', () => {
    const secret = 'expiration-test-secret';
    const manager = createSessionManager({ secret });

    const expiredPayload = Buffer.from(
      JSON.stringify({ userId: 'user-1', email: 'alice@example.com', exp: Date.now() - 1000 }),
      'utf8'
    ).toString('base64url');
    const expiredSig = crypto
      .createHmac('sha256', secret)
      .update(expiredPayload)
      .digest('base64url');

    assert.equal(manager.verifySessionToken(`${expiredPayload}.${expiredSig}`), null);
  });

  it('generates a random secret when omitted', () => {
    const manager = createSessionManager();
    const token = manager.signSession({ userId: 'u-42', email: 'bob@example.com' });
    const session = manager.verifySessionToken(token);
    assert.equal(session?.userId, 'u-42');
    assert.equal(session?.email, 'bob@example.com');
  });

  it('parses session cookies from requests and handles invalid headers safely', () => {
    const manager = createSessionManager({ secret: 'cookie-secret' });
    const token = manager.signSession({ userId: 'u-9', email: 'maya@example.com' });

    const req = {
      headers: {
        cookie: `theme=dark; ${SESSION_COOKIE_NAME}=${token}; other=1`,
      },
    };
    const parsed = manager.parseSessionFromRequest(req);
    assert.equal(parsed?.userId, 'u-9');
    assert.equal(parsed?.email, 'maya@example.com');

    // Quoted & req.get fallback
    const reqWithGet = {
      headers: {},
      get(name) {
        return name.toLowerCase() === 'cookie' ? `${SESSION_COOKIE_NAME}="${token}"` : undefined;
      },
    };
    assert.equal(manager.parseSessionFromRequest(reqWithGet)?.userId, 'u-9');

    assert.equal(manager.parseSessionFromRequest({ headers: {} }), null);
    assert.equal(manager.parseSessionFromRequest({ headers: { cookie: 'pc_session=bad.token' } }), null);
    assert.equal(manager.parseSessionFromRequest({ headers: { cookie: 'other=value' } }), null);
  });

  it('sets and clears session cookies with production Secure flag handling', () => {
    const devManager = createSessionManager({ secret: 'dev-secret', isProduction: false });
    const devRes = createMockRes();
    const token = devManager.setSessionCookie(devRes, { userId: 'u-1', email: 'a@example.com' });
    const devCookie = devRes.getHeader('Set-Cookie');
    assert.equal(
      devCookie,
      `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600`
    );

    const clearDevRes = createMockRes();
    devManager.clearSessionCookie(clearDevRes);
    assert.equal(
      clearDevRes.getHeader('Set-Cookie'),
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
    );

    const prodManager = createSessionManager({ secret: 'prod-secret', isProduction: true });
    const prodRes = createMockRes();
    const prodToken = prodManager.setSessionCookie(prodRes, { userId: 'u-2', email: 'b@example.com' });
    assert.equal(
      prodRes.getHeader('Set-Cookie'),
      `${SESSION_COOKIE_NAME}=${prodToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600; Secure`
    );

    const clearProdRes = createMockRes();
    prodManager.clearSessionCookie(clearProdRes);
    assert.equal(
      clearProdRes.getHeader('Set-Cookie'),
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure`
    );

    // Preserves existing Set-Cookie headers when res.append is absent
    const multiRes = createMockRes();
    multiRes.setHeader('Set-Cookie', 'foo=bar');
    devManager.clearSessionCookie(multiRes);
    assert.deepEqual(multiRes.getHeader('Set-Cookie'), [
      'foo=bar',
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
    ]);
  });
});

describe('accountStore helpers', () => {
  it('hashes normalized emails deterministically with sha256', () => {
    const expected = crypto.createHash('sha256').update('alice@example.com').digest('hex');
    assert.equal(hashEmailForKey('alice@example.com'), expected);
  });

  it('strips forbidden photo keys and data:image/ or blob: URIs recursively', () => {
    const shared = { kcal: 250 };
    const input = {
      name: 'Bowl',
      photo: 'keep-no',
      image: 'keep-no',
      imageUrl: 'https://example.com/img.png',
      dataUrl: 'data:image/jpeg;base64,abc',
      previewUrl: 'blob:http://localhost/123',
      blob: { size: 10 },
      file: { name: 'meal.jpg' },
      customField: 'data:image/png;base64,xyz',
      otherField: 'blob:https://example.com/uuid',
      nested: {
        title: 'Lunch',
        items: [
          { label: 'Rice', imageUrl: 'x', note: 'steamed', macros: shared },
          'data:image/webp;base64,123',
          'blob:http://localhost/456',
          'plain note',
        ],
        macros: shared,
      },
    };

    const cleaned = stripForbiddenPhotoData(input);
    assert.deepEqual(cleaned, {
      name: 'Bowl',
      nested: {
        title: 'Lunch',
        items: [{ label: 'Rice', note: 'steamed', macros: { kcal: 250 } }, 'plain note'],
        macros: { kcal: 250 },
      },
    });
  });

  it('handles circular references without infinite recursion', () => {
    const obj = { ok: true };
    obj.self = obj;
    assert.deepEqual(stripForbiddenPhotoData(obj), { ok: true });
  });
});

describe('accountStore (in-memory)', () => {
  it('supports full account and state CRUD without exposing passwordHash publicly', async () => {
    const store = createAccountStore();
    const passwordHash = hashPassword('super-secret-123');

    const created = await store.createUser({
      email: '  Alice@Example.COM ',
      passwordHash,
      displayName: '  Alice  ',
    });

    assert.equal(created.email, 'alice@example.com');
    assert.equal(created.displayName, 'Alice');
    assert.equal(typeof created.id, 'string');
    assert.equal(typeof created.createdAt, 'number');
    assert.equal('passwordHash' in created, false);

    const byEmail = await store.findUserByEmail('ALICE@example.com');
    assert.ok(byEmail);
    assert.equal(byEmail.id, created.id);
    assert.equal(byEmail.passwordHash, passwordHash);

    const byId = await store.findUserById(created.id);
    assert.deepEqual(byId, created);
    assert.equal('passwordHash' in byId, false);

    assert.equal(await store.findUserByEmail('missing@example.com'), null);
    assert.equal(await store.findUserById('missing-id'), null);
    assert.equal(await store.findUserById('../etc/passwd'), null);

    // State missing initially
    assert.deepEqual(await store.getUserState(created.id), { state: null, updatedAt: null });

    const saved = await store.saveUserState(created.id, {
      meals: [{ id: 'm1', name: 'Oats', photo: 'drop-me', thumb: 'data:image/png;base64,abc' }],
      streak: 3,
    });
    assert.equal(typeof saved.updatedAt, 'number');

    const loaded = await store.getUserState(created.id);
    assert.equal(loaded.updatedAt, saved.updatedAt);
    assert.deepEqual(loaded.state, {
      meals: [{ id: 'm1', name: 'Oats' }],
      streak: 3,
    });

    const deleted = await store.deleteUserState(created.id);
    assert.deepEqual(deleted, { deleted: true });
    assert.deepEqual(await store.getUserState(created.id), { state: null, updatedAt: null });
    await assert.rejects(
      () => store.deleteUserState('../etc/passwd'),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.code, 'INVALID_USER_ID');
        assert.equal(err.status, 400);
        return true;
      }
    );
  });

  it('rejects duplicate email with 409 EMAIL_TAKEN', async () => {
    const store = createAccountStore();
    await store.createUser({
      email: 'dup@example.com',
      passwordHash: hashPassword('password123'),
    });

    await assert.rejects(
      () =>
        store.createUser({
          email: '  DUP@Example.com ',
          passwordHash: hashPassword('otherpass123'),
        }),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.code, 'EMAIL_TAKEN');
        assert.equal(err.status, 409);
        return true;
      }
    );
  });

  it('enforces MAX_ACCOUNT_STATE_BYTES (413) and requires a plain object state (400)', async () => {
    const store = createAccountStore();
    const user = await store.createUser({
      email: 'size@example.com',
      passwordHash: hashPassword('password123'),
    });

    await assert.rejects(
      () => store.saveUserState(user.id, { blobText: 'a'.repeat(MAX_ACCOUNT_STATE_BYTES + 1) }),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.code, 'STATE_TOO_LARGE');
        assert.equal(err.status, 413);
        return true;
      }
    );

    await assert.rejects(
      () => store.saveUserState(user.id, ['not', 'an', 'object']),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.code, 'INVALID_STATE');
        assert.equal(err.status, 400);
        return true;
      }
    );
  });
});

describe('accountStore (mock GCS bucket)', () => {
  it('uses ifGenerationMatch: 0 for email index writes and completes CRUD', async () => {
    const { storageClient, objects, saveCalls } = createMockGcs();
    const store = createAccountStore({ bucketName: 'plate-copilot-test', storageClient });

    const user = await store.createUser({
      email: 'gcs@example.com',
      passwordHash: hashPassword('password123'),
      displayName: 'GCS User',
    });

    const expectedEmailKey = `emails/${hashEmailForKey('gcs@example.com')}.json`;
    const indexWrite = saveCalls.find((call) => call.key === expectedEmailKey);
    assert.ok(indexWrite);
    assert.equal(indexWrite.options?.preconditionOpts?.ifGenerationMatch, 0);
    assert.equal(indexWrite.options?.contentType, 'application/json');
    assert.equal(indexWrite.options?.resumable, false);

    assert.ok(objects.has(`users/${user.id}/account.json`));
    assert.deepEqual(await store.findUserById(user.id), user);

    await store.saveUserState(user.id, { goalKcal: 2000, imageUrl: 'https://bad.example/x.jpg' });
    const loaded = await store.getUserState(user.id);
    assert.deepEqual(loaded.state, { goalKcal: 2000 });
  });

  it('handles 404 via err.response.statusCode as null', async () => {
    const { storageClient } = createMockGcs({
      failDownloadWith: () => {
        const err = new Error('Not found');
        err.response = { statusCode: 404 };
        return err;
      },
    });
    const store = createAccountStore({ bucketName: 'plate-copilot-test', storageClient });

    assert.equal(await store.findUserByEmail('nope@example.com'), null);
    assert.equal(await store.findUserById('no-such-user'), null);
    assert.deepEqual(await store.getUserState('no-such-user'), { state: null, updatedAt: null });
  });

  it('maps GCS 412 race condition on email index write to 409 EMAIL_TAKEN', async () => {
    const { storageClient } = createMockGcs({
      failSaveHook: async (key) => {
        if (key.startsWith('emails/')) {
          const err = new Error('Precondition Failed');
          err.code = 412;
          throw err;
        }
      },
    });
    const store = createAccountStore({ bucketName: 'plate-copilot-test', storageClient });

    await assert.rejects(
      () =>
        store.createUser({
          email: 'race@example.com',
          passwordHash: hashPassword('password123'),
        }),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.code, 'EMAIL_TAKEN');
        assert.equal(err.status, 409);
        return true;
      }
    );
  });

  it('cleans up email index if writing account.json fails on GCS', async () => {
    const { storageClient, objects, deleteCalls } = createMockGcs({
      failSaveHook: async (key) => {
        if (key.endsWith('/account.json')) {
          throw new Error('Transient GCS failure');
        }
      },
    });
    const store = createAccountStore({ bucketName: 'plate-copilot-test', storageClient });
    const expectedEmailKey = `emails/${hashEmailForKey('rollback@example.com')}.json`;

    await assert.rejects(
      () =>
        store.createUser({
          email: 'rollback@example.com',
          passwordHash: hashPassword('password123'),
        }),
      /Transient GCS failure/
    );

    assert.equal(objects.has(expectedEmailKey), false);
    assert.equal(deleteCalls.some((call) => call.key === expectedEmailKey), true);
  });
});
