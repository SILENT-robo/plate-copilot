import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

import {
  FREE_GEMINI_ACCOUNT_PRIVACY_TEXT,
  FREE_GEMINI_CAMERA_PRIVACY_TEXT,
  fetchServerHealth
} from "../src/lib/healthClient.js";
import { normalizeAnalyzedItem } from "../src/lib/nutrition.js";
import { resolveParallelPhotoResult, runParallelPhotoFlow } from "../src/photo/photoCheckMerge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

let vite;
let CameraScreen;
let AccountScreen;
let SourcesScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ CameraScreen } = await vite.ssrLoadModule("/src/photo/CameraScreen.jsx"));
  ({ AccountScreen } = await vite.ssrLoadModule("/src/pages/AccountScreen.jsx"));
  ({ SourcesScreen } = await vite.ssrLoadModule("/src/pages/SourcesScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

test("fetchServerHealth reads backupConfigured, freeGeminiConfigured, and lastResort and returns null cleanly on failure", async () => {
  const ok = await fetchServerHealth({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ ok: true, backupConfigured: true, freeGeminiConfigured: true, lastResort: true, careful: "key" })
    })
  });
  assert.equal(ok.backupConfigured, true);
  assert.equal(ok.freeGeminiConfigured, true);
  assert.equal(ok.lastResort, true);
  assert.equal(ok.careful, "key");

  const failed = await fetchServerHealth({
    fetchImpl: async () => {
      throw new Error("network down");
    }
  });
  assert.equal(failed, null);
});

test("resolveParallelPhotoResult trusts checkedByHydrogen over checked and clears Checking silently when false", () => {
  const baseDraft = {
    mode: "check",
    requestId: "req-1",
    items: [
      {
        id: "i1",
        item: "Lobia",
        count: 1,
        unit: "katori",
        grams: 120,
        box_2d: [100, 100, 300, 300]
      }
    ]
  };

  // checked: true but checkedByHydrogen: false -> MUST NOT merge or claim Checked.
  const notHydrogen = resolveParallelPhotoResult({
    requestId: "req-1",
    result: {
      checked: true,
      checkedByHydrogen: false,
      items: [{ item: "Beetroot sabzi", count: 1, grams: 140, box_2d: [100, 100, 300, 300] }]
    },
    openedFromDraft: true,
    pfNow: baseDraft,
    pendingLog: null,
    edits: null,
    shownNameDiffRequestIds: new Set(),
    normalizeItem: (raw, id) => normalizeAnalyzedItem(raw, id)
  });
  assert.equal(notHydrogen.kind, "draft_unchecked");

  // Post-log diff must NOT fire when checkedByHydrogen: false
  const postLogSkip = resolveParallelPhotoResult({
    requestId: "req-2",
    result: {
      checked: true,
      checkedByHydrogen: false,
      items: [{ item: "Beetroot sabzi", count: 1, grams: 140, box_2d: [100, 100, 300, 300] }]
    },
    openedFromDraft: true,
    pfNow: null,
    pendingLog: {
      requestId: "req-2",
      mealId: "m1",
      loggedItems: [{ id: "i1", item: "Lobia", grams: 120, box_2d: [100, 100, 300, 300] }],
      renamedIds: new Set()
    },
    edits: null,
    shownNameDiffRequestIds: new Set(),
    normalizeItem: (raw, id) => normalizeAnalyzedItem(raw, id)
  });
  assert.equal(postLogSkip.kind, "post_log_noop");

  // checkedByHydrogen: true -> merges careful update
  const withHydrogen = resolveParallelPhotoResult({
    requestId: "req-1",
    result: {
      checked: true,
      checkedByHydrogen: true,
      checkedBy: "gemini-4-hydrogen",
      items: [{ item: "Beetroot sabzi", count: 1, grams: 140, box_2d: [100, 100, 300, 300] }]
    },
    openedFromDraft: true,
    pfNow: baseDraft,
    pendingLog: null,
    edits: null,
    shownNameDiffRequestIds: new Set(),
    normalizeItem: (raw, id) => normalizeAnalyzedItem(raw, id)
  });
  assert.equal(withHydrogen.kind, "draft_merged");
  assert.equal(withHydrogen.items[0].item, "Beetroot sabzi");

  // checkedBy set to fallback model (checkedByHydrogen: false) -> still merges and shows Checked.
  const withFallback = resolveParallelPhotoResult({
    requestId: "req-1",
    result: {
      checked: true,
      checkedByHydrogen: false,
      checkedBy: "gemini-3.5-flash",
      items: [{ item: "Beetroot sabzi", count: 1, grams: 140, box_2d: [100, 100, 300, 300] }]
    },
    openedFromDraft: true,
    pfNow: baseDraft,
    pendingLog: null,
    edits: null,
    shownNameDiffRequestIds: new Set(),
    normalizeItem: (raw, id) => normalizeAnalyzedItem(raw, id)
  });
  assert.equal(withFallback.kind, "draft_merged");
  assert.equal(withFallback.items[0].item, "Beetroot sabzi");

  // checkedBy: null -> clears Checking silently without showing Checked.
  const withNullCheckedBy = resolveParallelPhotoResult({
    requestId: "req-1",
    result: {
      checked: false,
      checkedByHydrogen: false,
      checkedBy: null,
      items: [{ item: "Beetroot sabzi", count: 1, grams: 140, box_2d: [100, 100, 300, 300] }]
    },
    openedFromDraft: true,
    pfNow: baseDraft,
    pendingLog: null,
    edits: null,
    shownNameDiffRequestIds: new Set(),
    normalizeItem: (raw, id) => normalizeAnalyzedItem(raw, id)
  });
  assert.equal(withNullCheckedBy.kind, "draft_unchecked");
});

test("runParallelPhotoFlow clears 'Checking the names…' silently when checkedByHydrogen is false", async () => {
  let flowState = null;
  await runParallelPhotoFlow({
    file: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }),
    requestId: "req-no-h",
    draftId: "draft-no-h",
    chosenMealType: "lunch",
    targetDayKey: "2026-12-28",
    returnToDayKey: null,
    hints: [],
    objectUrl: "blob:fake",
    deviceId: "11111111-1111-4111-8111-111111111111",
    signal: new AbortController().signal,
    preparePhotoForUpload: async (f) => ({ blob: f, filename: "plate.jpg" }),
    analyzePlatePhoto: async ({ onDraft }) => {
      onDraft({
        items: [{ item: "Yellow Dal", count: 1, grams: 150, kcal: 165, protein: 9, carbs: 22.5, fat: 4.5, per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }, confidence: "high" }],
        totals: { kcal: 165, protein: 9, carbs: 22.5, fat: 4.5 }
      });
      return {
        items: [{ item: "Different Name", count: 1, grams: 200, kcal: 220, protein: 12, carbs: 30, fat: 6, per100g: { kcal: 110, protein: 6, carbs: 15, fat: 3 }, confidence: "high" }],
        totals: { kcal: 220, protein: 12, carbs: 30, fat: 6 },
        checked: false,
        checkedByHydrogen: false
      };
    },
    normalizeAnalyzedItem,
    genId: () => "id-1",
    setStageMessage: () => {},
    setPhotoFlow: (updater) => {
      flowState = typeof updater === "function" ? updater(flowState) : updater;
    },
    getPhotoFlow: () => flowState,
    persistMealDraft: () => {},
    getPendingLog: () => null,
    clearPendingLog: () => {},
    getEdits: () => null,
    shownNameDiffRequestIds: new Set(),
    setPhotoNameCorrection: () => {},
    scheduleClearChecked: () => {}
  });
  assert.equal(flowState.checkingStatus, "");
  assert.equal(flowState.items[0].item, "Yellow Dal");
});

test("Free-key privacy text appears on Camera, Account (signed out & in), and Sources ONLY when freeGeminiConfigured is true (hidden when only paid first key is set)", () => {
  const esc = (s) => s.replace(/'/g, "&#x27;");
  const hasFreeAccountText = (html) =>
    html.includes(FREE_GEMINI_ACCOUNT_PRIVACY_TEXT) ||
    html.includes(esc(FREE_GEMINI_ACCOUNT_PRIVACY_TEXT));

  assert.equal(
    FREE_GEMINI_CAMERA_PRIVACY_TEXT,
    "If Google's paid service is down, photos go to its free one, which may use them to improve its products."
  );
  assert.equal(
    FREE_GEMINI_ACCOUNT_PRIVACY_TEXT,
    "If Google's paid service is down, photos, menus and requests can go to Google's free Gemini service, which may use them to improve its products, and people may review them. Don't photograph faces or personal papers."
  );

  const hasFreeCameraText = (html) =>
    html.includes(FREE_GEMINI_CAMERA_PRIVACY_TEXT) ||
    html.includes(esc(FREE_GEMINI_CAMERA_PRIVACY_TEXT));

  // CameraScreen
  const camOff = renderToStaticMarkup(React.createElement(CameraScreen, { backupConfigured: false, freeGeminiConfigured: false }));
  assert.equal(hasFreeCameraText(camOff), false);
  const camPaidOnly = renderToStaticMarkup(React.createElement(CameraScreen, { backupConfigured: true, freeGeminiConfigured: false }));
  assert.equal(hasFreeCameraText(camPaidOnly), false);
  const camFreeOn = renderToStaticMarkup(React.createElement(CameraScreen, { backupConfigured: true, freeGeminiConfigured: true }));
  assert.equal(hasFreeCameraText(camFreeOn), true);

  // AccountScreen (signed out)
  const accOutOff = renderToStaticMarkup(React.createElement(AccountScreen, { backupConfigured: false, freeGeminiConfigured: false }));
  assert.equal(hasFreeAccountText(accOutOff), false);
  const accOutPaidOnly = renderToStaticMarkup(React.createElement(AccountScreen, { backupConfigured: true, freeGeminiConfigured: false }));
  assert.equal(hasFreeAccountText(accOutPaidOnly), false);
  assert.equal(accOutPaidOnly.includes("None of your private details"), true);
  const accOutFreeOn = renderToStaticMarkup(React.createElement(AccountScreen, { backupConfigured: true, freeGeminiConfigured: true }));
  assert.equal(hasFreeAccountText(accOutFreeOn), true);

  // AccountScreen (signed in)
  const accInOff = renderToStaticMarkup(
    React.createElement(AccountScreen, { user: { email: "u@example.com" }, isSignedIn: true, backupConfigured: false, freeGeminiConfigured: false })
  );
  assert.equal(hasFreeAccountText(accInOff), false);
  const accInPaidOnly = renderToStaticMarkup(
    React.createElement(AccountScreen, { user: { email: "u@example.com" }, isSignedIn: true, backupConfigured: true, freeGeminiConfigured: false })
  );
  assert.equal(hasFreeAccountText(accInPaidOnly), false);
  assert.equal(accInPaidOnly.includes("never go to Gemini"), true);
  const accInFreeOn = renderToStaticMarkup(
    React.createElement(AccountScreen, { user: { email: "u@example.com" }, isSignedIn: true, backupConfigured: true, freeGeminiConfigured: true })
  );
  assert.equal(hasFreeAccountText(accInFreeOn), true);

  // SourcesScreen
  const srcOff = renderToStaticMarkup(React.createElement(SourcesScreen, { backupConfigured: false, freeGeminiConfigured: false }));
  assert.equal(hasFreeAccountText(srcOff), false);
  const srcPaidOnly = renderToStaticMarkup(React.createElement(SourcesScreen, { backupConfigured: true, freeGeminiConfigured: false }));
  assert.equal(hasFreeAccountText(srcPaidOnly), false);
  assert.equal(srcPaidOnly.includes("Without an account, these details stay on this phone"), true);
  const srcFreeOn = renderToStaticMarkup(React.createElement(SourcesScreen, { backupConfigured: true, freeGeminiConfigured: true }));
  assert.equal(hasFreeAccountText(srcFreeOn), true);

  // CSS matches existing small text style and handles 320 px narrow viewport cleanly
  const photoCss = fs.readFileSync(path.join(clientRoot, "src/photo/photo.css"), "utf8");
  assert.match(photoCss, /\.pc-camera-privacy-note\s*\{[^}]*text-align:\s*center;[^}]*font-size:\s*12px;[^}]*line-height:\s*1\.3;/s);
  assert.match(photoCss, /@media\s*\(max-width:\s*350px\)\s*\{[\s\S]*\.pc-camera-controls/);
});
