import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { inferMacroQuery } from '../src/commandValidate.js';
import { buildCodeAnswer } from '../../client/src/agent/answerBuilder.js';

async function postJson(server, path, body) {
  const addr = server.address();
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-device-id': 'test-multi-macro',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch (err) {
            reject(new Error(`Invalid JSON (${res.statusCode}): ${data}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

const SAMPLE_CTX = {
  todayKey: '2026-12-28',
  meals: [
    {
      id: 'm1',
      dayKey: '2026-12-28',
      mealType: 'lunch',
      items: [{ item: 'Meal', kcal: 1700, protein: 82, carbs: 181, fat: 72 }],
    },
  ],
  targets: { kcal: 2400, protein: 100, carbs: 408, fat: 81 },
};

test('inferMacroQuery preserves exact 2- and 3-macro lists', () => {
  const q2 = inferMacroQuery('how much carbs and fat did I eat today?');
  assert.deepEqual(q2.metrics, ['carbs', 'fat']);
  assert.equal(q2.mode, 'eaten');

  const q3 = inferMacroQuery('how much protein, carbs and fat left today?');
  assert.deepEqual(q3.metrics, ['protein', 'carbs', 'fat']);
  assert.equal(q3.mode, 'left');

  const qKcalProt = inferMacroQuery('calories and protein today?');
  assert.deepEqual(qKcalProt.metrics, ['kcal', 'protein']);
});

test('buildCodeAnswer answers BOTH/ALL requested macros even when action.args.metric is a single macro', () => {
  // Model erroneously passed metric: "carbs" only for "carbs and fat"
  const a2 = buildCodeAnswer(
    { type: 'what_is_left', args: { day: 'today', metric: 'carbs', mode: 'eaten' } },
    { ...SAMPLE_CTX, transcript: 'how much carbs and fat did I eat today?' }
  );
  const text2 = `${a2.heading} ${a2.copy}`;
  assert.match(text2, /181.*carbs/i);
  assert.match(text2, /72.*fat/i);
  assert.doesNotMatch(text2, /protein/i);

  // 3 macros: protein, carbs and fat (left)
  const a3 = buildCodeAnswer(
    { type: 'what_is_left', args: { day: 'today', metrics: ['protein', 'carbs', 'fat'], mode: 'left' } },
    { ...SAMPLE_CTX, transcript: 'how much protein, carbs and fat left today?' }
  );
  const text3 = `${a3.heading} ${a3.copy}`;
  assert.match(text3, /18.*protein/i);
  assert.match(text3, /227.*carbs/i);
  assert.match(text3, /9.*fat/i);
});

test('/api/command propagates metrics array for "how much carbs and fat did I eat today?"', async () => {
  const mockAi = {
    models: {
      generateContent: async () => ({
        candidates: [{
          content: {
            role: 'model',
            parts: [{
              functionCall: {
                name: 'what_is_left',
                args: { day: 'today', metric: 'carbs', mode: 'eaten' },
              },
            }],
          },
        }],
      }),
    },
  };

  const app = createApp({ geminiConfigured: true, aiClient: mockAi, rateLimiter: { consume() {} } });
  const server = app.listen(0);
  try {
    const res = await postJson(server, '/api/command', {
      text: 'how much carbs and fat did I eat today?',
      context: { todayKey: '2026-12-28', activeMealType: 'snacks' },
    });
    assert.equal(res.status, 200);
    const act = res.body?.actions?.find((a) => a.type === 'what_is_left');
    assert.ok(act, 'Expected what_is_left action');
    assert.deepEqual(act.args.metrics, ['carbs', 'fat']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
