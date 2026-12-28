import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { compressDistDir } from '../../scripts/compressDist.js';
import { createApp } from '../src/app.js';
import {
  deriveRequestOrigin,
  escapeHtmlAttribute,
  injectIndexHtmlOrigin,
} from '../src/staticAssets.js';
import {
  isSqliteExperimentalWarning,
  suppressSqliteExperimentalWarning,
} from '../src/sqliteWarning.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Plate Copilot: built by a hostel student, for hostel students</title>
    <meta name="description" content="Living in a hostel? Know what to take before you join the mess line. Log a plate from one photo." />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="Plate Copilot: built by a hostel student, for hostel students" />
    <meta property="og:description" content="Living in a hostel? Know what to take before you join the mess line. Log a plate from one photo." />
    <meta property="og:url" content="/" />
    <meta property="og:image" content="/share.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="Plate Copilot: built by a hostel student, for hostel students" />
    <meta name="twitter:description" content="Living in a hostel? Know what to take before you join the mess line. Log a plate from one photo." />
    <meta name="twitter:image" content="/share.png" />
  </head>
  <body><div id="root"></div></body>
</html>`;

async function startRawServer(t, appOptions = {}) {
  const app = createApp(appOptions);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { host: '127.0.0.1', port: server.address().port };
}

function rawHttpRequest({ host, port, method = 'GET', path: reqPath, headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function createTempDist(t, indexHtml = SAMPLE_INDEX_HTML) {
  const distDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-share-origin-'));
  t.after(() => fs.rm(distDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(distDir, 'index.html'), indexHtml, 'utf8');
  compressDistDir(distDir);
  return distDir;
}

test('escapeHtmlAttribute, deriveRequestOrigin, and injectIndexHtmlOrigin handle safe and malicious inputs', () => {
  assert.equal(escapeHtmlAttribute(`a&b"c'd<e>f`), 'a&amp;b&quot;c&#39;d&lt;e&gt;f');

  const injected = injectIndexHtmlOrigin(SAMPLE_INDEX_HTML, 'https://example.run.app');
  assert.ok(injected.includes('<meta property="og:url" content="https://example.run.app/" />'));
  assert.ok(injected.includes('<meta property="og:image" content="https://example.run.app/share.png" />'));
  assert.ok(injected.includes('<meta name="twitter:image" content="https://example.run.app/share.png" />'));

  // Trailing slash stripped and $-patterns never interpreted
  const tricky = injectIndexHtmlOrigin(SAMPLE_INDEX_HTML, 'https://a.test/$&/');
  assert.ok(tricky.includes('content="https://a.test/$&amp;/share.png"'));
  assert.equal(tricky.includes('/share.png/share.png'), false);

  // Malicious characters escaped in attribute context
  const escaped = injectIndexHtmlOrigin(SAMPLE_INDEX_HTML, 'https://evil.test"><script>x</script>');
  assert.equal(escaped.includes('<script>'), false);
  assert.ok(escaped.includes('&quot;&gt;&lt;script&gt;'));

  const makeReq = ({ protocol, secure = false, headers = {}, trustProxy = true }) => ({
    protocol,
    secure,
    app: { get: (k) => (k === 'trust proxy' ? (trustProxy ? 1 : false) : undefined) },
    get: (k) => headers[String(k).toLowerCase()],
  });

  assert.equal(
    deriveRequestOrigin(
      makeReq({
        protocol: 'https',
        headers: { host: 'plate-copilot-xyz.a.run.app', 'x-forwarded-proto': 'https' },
      })
    ),
    'https://plate-copilot-xyz.a.run.app'
  );
  assert.equal(
    deriveRequestOrigin(
      makeReq({
        protocol: 'http',
        headers: {
          host: 'internal:8080',
          'x-forwarded-host': 'public.example.com',
          'x-forwarded-proto': 'https, http',
        },
      })
    ),
    'http://public.example.com'
  );
  assert.equal(
    deriveRequestOrigin(
      makeReq({
        protocol: 'http',
        headers: { host: 'evil.com"><script>alert(1)</script>' },
      })
    ),
    ''
  );
});

test('server injects request origin into index.html for br, gzip, identity, SPA fallback, and HEAD', async (t) => {
  const distDir = await createTempDist(t);
  const srv = await startRawServer(t, { clientDistDir: distDir });

  // br across /, /index.html, and SPA fallback /today with Cloud Run proxy headers
  for (const route of ['/', '/index.html', '/today']) {
    const res = await rawHttpRequest({
      ...srv,
      path: route,
      headers: {
        Host: 'plate-copilot-test.a.run.app',
        'X-Forwarded-Proto': 'https',
        'Accept-Encoding': 'br, gzip',
      },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-encoding'], 'br');
    assert.equal(res.headers['cache-control'], 'no-cache');
    assert.match(String(res.headers.vary), /Accept-Encoding/i);
    assert.match(String(res.headers['content-type']), /^text\/html;\s*charset=utf-8$/i);
    const html = zlib.brotliDecompressSync(res.body).toString('utf8');
    assert.ok(html.includes('property="og:image" content="https://plate-copilot-test.a.run.app/share.png"'));
    assert.ok(html.includes('name="twitter:image" content="https://plate-copilot-test.a.run.app/share.png"'));
    assert.ok(html.includes('property="og:url" content="https://plate-copilot-test.a.run.app/"'));
  }

  // gzip
  const gzRes = await rawHttpRequest({
    ...srv,
    path: '/',
    headers: {
      Host: 'plate-copilot-test.a.run.app',
      'X-Forwarded-Proto': 'https',
      'Accept-Encoding': 'gzip',
    },
  });
  assert.equal(gzRes.statusCode, 200);
  assert.equal(gzRes.headers['content-encoding'], 'gzip');
  const gzHtml = zlib.gunzipSync(gzRes.body).toString('utf8');
  assert.ok(gzHtml.includes('content="https://plate-copilot-test.a.run.app/share.png"'));

  // identity (no proxy headers -> http://127.0.0.1:<port>)
  const idRes = await rawHttpRequest({
    ...srv,
    path: '/',
    headers: { 'Accept-Encoding': 'identity' },
  });
  assert.equal(idRes.statusCode, 200);
  assert.equal(idRes.headers['content-encoding'], undefined);
  const idHtml = idRes.body.toString('utf8');
  assert.ok(idHtml.includes(`content="http://127.0.0.1:${srv.port}/share.png"`));

  // HEAD / with br
  const headRes = await rawHttpRequest({
    ...srv,
    method: 'HEAD',
    path: '/',
    headers: {
      Host: 'plate-copilot-test.a.run.app',
      'X-Forwarded-Proto': 'https',
      'Accept-Encoding': 'br',
    },
  });
  assert.equal(headRes.statusCode, 200);
  assert.equal(headRes.headers['content-encoding'], 'br');
  assert.ok(Number(headRes.headers['content-length']) > 0);
  assert.equal(headRes.body.length, 0);

  // Crafted malicious Host/X-Forwarded-Host falls back safely to relative /share.png
  const evilRes = await rawHttpRequest({
    ...srv,
    path: '/',
    headers: {
      Host: 'evil.com"><script>alert(1)</script>',
      'X-Forwarded-Host': 'evil.com"><script>alert(1)</script>',
      'Accept-Encoding': 'identity',
    },
  });
  // Express/Node may reject invalid Host with 400 or serve safely escaped/relative
  if (evilRes.statusCode === 200) {
    const evilHtml = evilRes.body.toString('utf8');
    assert.equal(evilHtml.includes('<script>'), false);
    assert.ok(evilHtml.includes('property="og:image" content="/share.png"'));
  } else {
    assert.equal(evilRes.statusCode, 400);
  }
});

test('package.json start script loads .env and Dockerfile CMD stays unchanged', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.start, 'node --env-file-if-exists=.env server/src/index.js');

  const dockerfile = await fs.readFile(path.join(repoRoot, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^CMD \["node", "server\/src\/index\.js"\]$/m);
});

test('suppressSqliteExperimentalWarning hides only SQLite ExperimentalWarning', () => {
  assert.equal(
    isSqliteExperimentalWarning('SQLite is an experimental feature and might change at any time', 'ExperimentalWarning'),
    true
  );
  assert.equal(
    isSqliteExperimentalWarning('SQLite is an experimental feature', { type: 'ExperimentalWarning' }),
    true
  );
  const sqliteErr = new Error('SQLite is an experimental feature and might change at any time');
  sqliteErr.name = 'ExperimentalWarning';
  assert.equal(isSqliteExperimentalWarning(sqliteErr), true);

  assert.equal(isSqliteExperimentalWarning('Other experimental feature', 'ExperimentalWarning'), false);
  assert.equal(isSqliteExperimentalWarning('SQLite is an experimental feature', 'DeprecationWarning'), false);
  assert.equal(isSqliteExperimentalWarning('Plain warning'), false);

  const forwarded = [];
  const fakeProc = {
    emitWarning(...args) {
      forwarded.push(args);
    },
  };
  suppressSqliteExperimentalWarning(fakeProc);
  suppressSqliteExperimentalWarning(fakeProc); // idempotent

  fakeProc.emitWarning('SQLite is an experimental feature and might change at any time', 'ExperimentalWarning');
  fakeProc.emitWarning('Other experimental feature', 'ExperimentalWarning');
  fakeProc.emitWarning('Old API', 'DeprecationWarning');
  fakeProc.emitWarning('Just a note');

  assert.equal(forwarded.length, 3);
  assert.equal(forwarded[0][0], 'Other experimental feature');
  assert.equal(forwarded[1][0], 'Old API');
  assert.equal(forwarded[2][0], 'Just a note');
});

test('server startup hides SQLite ExperimentalWarning', async () => {
  const entryPath = path.join(repoRoot, 'server/src/index.js');
  const child = spawn(process.execPath, [entryPath], {
    cwd: repoRoot,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Server did not start in time. stdout=${stdout} stderr=${stderr}`));
    }, 10000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.includes('listening on')) {
        clearTimeout(timer);
        child.kill();
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  assert.match(stdout, /listening on/);
  assert.equal(stderr.includes('ExperimentalWarning'), false, `Unexpected stderr: ${stderr}`);
  assert.equal(stderr.includes('SQLite'), false, `Unexpected stderr: ${stderr}`);
});

test('productsDb import hides SQLite ExperimentalWarning while forwarding other warnings', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-sqlite-warn-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

  const productsDbUrl = pathToFileURL(path.join(repoRoot, 'server/src/productsDb.js')).href;
  const scriptPath = path.join(tmpDir, 'check.mjs');
  await fs.writeFile(
    scriptPath,
    `import { DEFAULT_PRODUCTS_GZ_PATH, openProductsDb } from ${JSON.stringify(productsDbUrl)};\n` +
      `const db = openProductsDb({ gzPath: DEFAULT_PRODUCTS_GZ_PATH });\n` +
      `db.close();\n` +
      `process.emitWarning('Other test feature', 'ExperimentalWarning');\n` +
      `process.emitWarning('Old API', 'DeprecationWarning');\n`,
    'utf8'
  );

  const child = spawn(process.execPath, [scriptPath], {
    cwd: repoRoot,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  const code = await new Promise((resolve, reject) => {
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', resolve);
  });

  assert.equal(code, 0, `Subprocess failed with stderr: ${stderr}`);
  assert.equal(stderr.includes('SQLite is an experimental feature'), false, `Unexpected stderr: ${stderr}`);
  assert.ok(stderr.includes('Other test feature'), `Expected forwarded ExperimentalWarning in stderr: ${stderr}`);
  assert.ok(stderr.includes('Old API'), `Expected forwarded DeprecationWarning in stderr: ${stderr}`);
});
