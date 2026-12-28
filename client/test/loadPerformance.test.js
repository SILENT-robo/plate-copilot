import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { isCompressibleFile } from "../../scripts/compressDist.js";
import {
  CHUNK_RELOAD_KEY,
  installChunkReloadHandler,
  isChunkLoadError,
  tryChunkReloadOnce,
} from "../src/lib/chunkReload.js";
import { prefetchWhenIdle } from "../src/lib/idlePrefetch.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "../dist");
const FIRST_SCREEN_LIMIT_BYTES = 145 * 1024;

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(String(k), String(v));
    },
    _map: map,
  };
}

function walkDist(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkDist(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

test("chunkReload detects stale chunk errors and reloads at most once per release", () => {
  assert.equal(
    isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /assets/Week-abc.js")),
    true
  );
  assert.equal(isChunkLoadError(new Error("Importing a module script failed.")), true);
  assert.equal(isChunkLoadError(new Error("Unable to preload CSS for /assets/week.css")), true);
  assert.equal(isChunkLoadError(new Error("Loading chunk 42 failed")), true);
  assert.equal(isChunkLoadError(new Error("Normal application error")), false);
  assert.equal(isChunkLoadError(null), false);

  const storage = createMemoryStorage();
  let reloads = 0;
  const reload = () => {
    reloads += 1;
  };

  // Offline: never reload
  assert.equal(
    tryChunkReloadOnce({ storage, online: false, entrySrc: "/assets/index-v1.js", reload }),
    false
  );
  assert.equal(reloads, 0);

  // First failure on release v1: reloads once
  assert.equal(
    tryChunkReloadOnce({ storage, online: true, entrySrc: "/assets/index-v1.js", reload }),
    true
  );
  assert.equal(reloads, 1);
  assert.equal(storage.getItem(CHUNK_RELOAD_KEY), "/assets/index-v1.js");

  // Second failure on same release v1: blocked (no infinite loop)
  assert.equal(
    tryChunkReloadOnce({ storage, online: true, entrySrc: "/assets/index-v1.js", reload }),
    false
  );
  assert.equal(reloads, 1);

  // New release v2: allowed to reload once again
  assert.equal(
    tryChunkReloadOnce({ storage, online: true, entrySrc: "/assets/index-v2.js", reload }),
    true
  );
  assert.equal(reloads, 2);

  // Throwing storage: never reloads or throws
  const brokenStorage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(
    tryChunkReloadOnce({ storage: brokenStorage, online: true, entrySrc: "/assets/index-v3.js", reload }),
    false
  );
  assert.equal(reloads, 2);
});

test("installChunkReloadHandler handles vite:preloadError and cleans up", () => {
  const listeners = new Map();
  const fakeWindow = {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };

  const storage = createMemoryStorage();
  let reloads = 0;
  const dispose = installChunkReloadHandler({
    windowObj: fakeWindow,
    storage,
    online: true,
    entrySrc: "/assets/index-v1.js",
    reload: () => {
      reloads += 1;
    },
  });

  let prevented = 0;
  listeners.get("vite:preloadError")({
    preventDefault() {
      prevented += 1;
    },
  });
  assert.equal(reloads, 1);
  assert.equal(prevented, 1);

  // Second preloadError on same release does not reload again
  listeners.get("vite:preloadError")({
    preventDefault() {
      prevented += 1;
    },
  });
  assert.equal(reloads, 1);
  assert.equal(prevented, 1);

  dispose();
  assert.equal(listeners.size, 0);
});

test("idlePrefetch respects saveData, swallows rejections, and cancels cleanly", async () => {
  let idleCb = null;
  let canceledId = null;
  let called = 0;

  // saveData skips scheduling altogether
  const skipCleanup = prefetchWhenIdle({
    shouldSkip: () => true,
    scheduleIdle: (cb) => {
      idleCb = cb;
      return 1;
    },
    loaders: [() => Promise.resolve()],
  });
  assert.equal(idleCb, null);
  skipCleanup();

  // Normal idle run executes loaders and swallows errors
  prefetchWhenIdle({
    shouldSkip: () => false,
    scheduleIdle: (cb) => {
      idleCb = cb;
      return 7;
    },
    cancelIdle: (id) => {
      canceledId = id;
    },
    loaders: [
      async () => {
        called += 1;
      },
      () => Promise.reject(new Error("offline")),
      {
        skip: () => true,
        load: () => {
          called += 100;
          return Promise.resolve();
        },
      },
    ],
  });
  assert.equal(called, 0);
  idleCb();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(called, 1);

  // Cleanup cancels pending callback before execution
  let pendingCb = null;
  let pendingRan = false;
  const cancel = prefetchWhenIdle({
    shouldSkip: () => false,
    scheduleIdle: (cb) => {
      pendingCb = cb;
      return 99;
    },
    cancelIdle: (id) => {
      canceledId = id;
    },
    loaders: [
      () => {
        pendingRan = true;
        return Promise.resolve();
      },
    ],
  });
  cancel();
  assert.equal(canceledId, 99);
  pendingCb();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pendingRan, false);
});

test("dist/index.html renders instant storyboard shell, error fallback, and no three preload", (t) => {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    t.skip("run npm run build first");
    return;
  }
  const html = fs.readFileSync(path.join(DIST_DIR, "index.html"), "utf8");

  assert.match(html, /Plate Copilot/);
  assert.match(html, /\/tray\/empty\.webp/);
  assert.match(html, /Estimates only\. General meal planning, not medical advice\./);
  assert.match(html, /Couldn't load\. Try again\./);
  assert.match(html, /Try again/);
  assert.match(html, /<script src="\/boot\.js"><\/script>/);

  // Strict CSP: zero inline <script> blocks
  const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>/gi)];
  assert.equal(inlineScripts.length, 0, "index.html must not contain inline scripts");

  // Three.js must NOT be in index.html
  assert.doesNotMatch(html, /three-/i);
});

test("dist has valid .br and .gz copies for text files only and splits lazy chunks", (t) => {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    t.skip("run npm run build first");
    return;
  }
  const files = walkDist(DIST_DIR);

  for (const filePath of files) {
    if (filePath.endsWith(".br") || filePath.endsWith(".gz")) continue;
    const rel = path.relative(DIST_DIR, filePath);
    if (isCompressibleFile(filePath)) {
      assert.ok(fs.existsSync(`${filePath}.br`), `missing .br for ${rel}`);
      assert.ok(fs.existsSync(`${filePath}.gz`), `missing .gz for ${rel}`);
      const raw = fs.readFileSync(filePath);
      const br = zlib.brotliDecompressSync(fs.readFileSync(`${filePath}.br`));
      const gz = zlib.gunzipSync(fs.readFileSync(`${filePath}.gz`));
      assert.ok(br.equals(raw), `.br mismatch for ${rel}`);
      assert.ok(gz.equals(raw), `.gz mismatch for ${rel}`);
    } else {
      assert.equal(fs.existsSync(`${filePath}.br`), false, `unexpected .br for binary ${rel}`);
      assert.equal(fs.existsSync(`${filePath}.gz`), false, `unexpected .gz for binary ${rel}`);
    }
  }

  const assetNames = fs.readdirSync(path.join(DIST_DIR, "assets")).filter((n) => n.endsWith(".js"));
  for (const expectedChunk of [/^three-/, /^trayController-/, /^PhotoFlow-/, /^AgentFlow-/, /^WeekScreen-/, /^MoreScreen-/]) {
    assert.ok(
      assetNames.some((n) => expectedChunk.test(n)),
      `expected separate lazy chunk matching ${expectedChunk}`
    );
  }
});

test("first-screen brotli transfer size is strictly under 145 KB", (t) => {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    t.skip("run npm run build first");
    return;
  }
  const html = fs.readFileSync(path.join(DIST_DIR, "index.html"), "utf8");

  const refs = new Set(["index.html"]);
  const attrRe = /(?:src|href)=["'](\/[^"']+)["']/gi;
  let match;
  while ((match = attrRe.exec(html)) !== null) {
    const clean = match[1].split("?")[0].split("#")[0];
    if (clean.endsWith(".js") || clean.endsWith(".mjs") || clean.endsWith(".css")) {
      refs.add(clean.replace(/^\/+/, ""));
    }
  }

  let totalRaw = 0;
  let totalBr = 0;
  let totalGz = 0;
  for (const rel of refs) {
    const full = path.join(DIST_DIR, rel);
    assert.ok(fs.existsSync(full), `first-screen file missing: ${rel}`);
    totalRaw += fs.statSync(full).size;
    totalBr += fs.statSync(`${full}.br`).size;
    totalGz += fs.statSync(`${full}.gz`).size;
  }

  assert.ok(
    totalBr < FIRST_SCREEN_LIMIT_BYTES,
    `Expected first-screen brotli (${totalBr} B) < ${FIRST_SCREEN_LIMIT_BYTES} B (145 KB). Raw=${totalRaw} B, Gz=${totalGz} B, Files=${[...refs].join(", ")}`
  );
});
