import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  BoundedWindowStore,
  createRateLimiter,
  parseValidDeviceId,
} from '../src/rateLimit.js';

test('parseValidDeviceId accepts UUID v4 and rejects missing/malformed ids', () => {
  const valid = crypto.randomUUID();
  assert.equal(parseValidDeviceId(valid.toUpperCase()), valid.toLowerCase());
  assert.equal(parseValidDeviceId(undefined), null);
  assert.equal(parseValidDeviceId(''), null);
  assert.equal(parseValidDeviceId('not-a-uuid'), null);
  assert.equal(parseValidDeviceId('11111111-1111-1111-1111-111111111111'), null);
});

test('rateLimiter enforces per-IP and per-device minute/day limits and resets on window expiry', () => {
  let nowMs = 1_700_000_000_000;
  const limiter = createRateLimiter({
    limits: {
      ipPerMin: 5,
      ipPerDay: 8,
      devicePerMin: 2,
      devicePerDay: 3,
    },
    now: () => nowMs,
  });

  const deviceA = crypto.randomUUID();
  const deviceB = crypto.randomUUID();

  // Device A hits per-minute limit of 2
  limiter.consume({ ip: '10.0.0.1', deviceId: deviceA });
  limiter.consume({ ip: '10.0.0.1', deviceId: deviceA });
  assert.throws(() => limiter.consume({ ip: '10.0.0.1', deviceId: deviceA }), {
    code: 'RATE_LIMIT_MINUTE',
    status: 429,
  });

  // Device B on same IP still succeeds up to IP minute limit (5)
  limiter.consume({ ip: '10.0.0.1', deviceId: deviceB });
  limiter.consume({ ip: '10.0.0.1', deviceId: deviceB });
  // Malformed device id is limited by IP only (5th request on IP succeeds)
  limiter.consume({ ip: '10.0.0.1', deviceId: 'bad-id' });
  // 6th request on IP fails with RATE_LIMIT_MINUTE
  assert.throws(() => limiter.consume({ ip: '10.0.0.1', deviceId: 'bad-id' }), {
    code: 'RATE_LIMIT_MINUTE',
    status: 429,
  });

  // Advance 61 seconds -> minute windows reset, device A hits daily limit (3) on 3rd total request
  nowMs += 61_000;
  limiter.consume({ ip: '10.0.0.1', deviceId: deviceA });
  assert.throws(() => limiter.consume({ ip: '10.0.0.1', deviceId: deviceA }), {
    code: 'RATE_LIMIT_DAILY',
    status: 429,
  });
});

test('BoundedWindowStore enforces maximum entry cap by sweeping expired then oldest', () => {
  const store = new BoundedWindowStore(3);
  store.increment('k1', 1000, 100);
  store.increment('k2', 1000, 100);
  store.increment('k3', 5000, 100);
  assert.equal(store.size, 3);

  // k1 and k2 expired at t=1200, so adding k4 sweeps expired entries first
  store.increment('k4', 5000, 1200);
  assert.equal(store.size <= 3, true);
  assert.equal(store.getCount('k3', 1200), 1);

  // Active entries beyond cap evict oldest
  store.increment('k5', 5000, 1200);
  store.increment('k6', 5000, 1200);
  assert.equal(store.size, 3);
});
