import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { submitAgentCommand } from "../src/app/agentController.js";
import {
  MenuClientError,
  normalizeMenuForStorage,
  uploadMenuLink
} from "../src/lib/menuClient.js";
import {
  countMenuDishChanges,
  detectMenuLinkInText,
  formatMenuChangesLabel,
  getDisplayHostFromUrl,
  MENU_LINK_ERROR_OPEN,
  MENU_LINK_ERROR_REFUSED,
  MENU_LINK_ERROR_TIMEOUT,
  normalizeMenuLinkInput,
  resolveMenuLinkSubmission
} from "../src/lib/menuLink.js";
import { sanitizeStateForStorage } from "../src/lib/storage.js";
import { formatSingleDayLinkNote } from "../src/onboarding/onboardingHelpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = path.resolve(__dirname, "..");
const CLIENT_SRC = path.resolve(__dirname, "../src");

let vite;
let MenuAskScreen;

before(async () => {
  vite = await createServer({
    root: CLIENT_ROOT,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent"
  });
  ({ MenuAskScreen } = await vite.ssrLoadModule("/src/onboarding/MenuAskScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

test("normalizeMenuLinkInput adds https://, cleans spaces/punctuation/case, and extracts from sentences", () => {
  assert.equal(normalizeMenuLinkInput(""), "");
  assert.equal(normalizeMenuLinkInput("   "), "");
  assert.equal(normalizeMenuLinkInput("tikmit.com"), "https://tikmit.com");
  assert.equal(normalizeMenuLinkInput("  tikmit.com  "), "https://tikmit.com");
  assert.equal(normalizeMenuLinkInput("tikmit.com."), "https://tikmit.com");
  assert.equal(normalizeMenuLinkInput("https://tikmit.com/."), "https://tikmit.com/");
  assert.equal(normalizeMenuLinkInput("www.tikmit.com"), "https://www.tikmit.com");
  assert.equal(normalizeMenuLinkInput("  WWW.TIKMIT.COM/Menu.  "), "https://www.tikmit.com/Menu");
  assert.equal(normalizeMenuLinkInput("HTTPS://TIKMIT.COM/"), "https://tikmit.com/");
  assert.equal(normalizeMenuLinkInput("HTTP://tikmit.com/menu"), "http://tikmit.com/menu");
  assert.equal(normalizeMenuLinkInput("https://tikmit.com/"), "https://tikmit.com/");
  assert.equal(
    normalizeMenuLinkInput("our menu is at https://tikmit.com/ thanks"),
    "https://tikmit.com/"
  );
  assert.equal(
    normalizeMenuLinkInput("our menu is at tikmit.com. thanks"),
    "https://tikmit.com"
  );
  assert.equal(
    normalizeMenuLinkInput("see (WWW.TIKMIT.COM/Week?id=A1), please!"),
    "https://www.tikmit.com/Week?id=A1"
  );
  assert.equal(normalizeMenuLinkInput("not a link"), "");
  assert.equal(normalizeMenuLinkInput("ftp://example.com/a"), "ftp://example.com/a");
});

test("resolveMenuLinkSubmission accepts real links and cleanly refuses invalid inputs", () => {
  const cases = [
    ["tikmit.com", "https://tikmit.com", "tikmit.com"],
    ["  tikmit.com  ", "https://tikmit.com", "tikmit.com"],
    ["tikmit.com.", "https://tikmit.com", "tikmit.com"],
    ["www.tikmit.com", "https://www.tikmit.com", "tikmit.com"],
    ["WWW.TIKMIT.COM/Menu", "https://www.tikmit.com/Menu", "tikmit.com"],
    ["HTTPS://TIKMIT.COM/", "https://tikmit.com/", "tikmit.com"],
    ["our menu is at https://tikmit.com/ thanks", "https://tikmit.com/", "tikmit.com"],
    ["our menu is at tikmit.com. thanks", "https://tikmit.com", "tikmit.com"]
  ];
  for (const [raw, expectedUrl, expectedHost] of cases) {
    assert.deepEqual(resolveMenuLinkSubmission(raw), {
      ok: true,
      url: expectedUrl,
      host: expectedHost,
      error: ""
    });
  }

  for (const bad of ["", "   ", "not a link", "localhost", "ftp://example.com/a"]) {
    assert.deepEqual(resolveMenuLinkSubmission(bad), {
      ok: false,
      url: "",
      host: "",
      error: MENU_LINK_ERROR_REFUSED
    });
  }
});

test("getDisplayHostFromUrl strips www. and trailing dot", () => {
  assert.equal(getDisplayHostFromUrl("https://www.tikmit.com/menu"), "tikmit.com");
  assert.equal(getDisplayHostFromUrl("tikmit.com"), "tikmit.com");
  assert.equal(getDisplayHostFromUrl("ftp://tikmit.com"), "");
});

test("detectMenuLinkInText detects links in bar input without false positives", () => {
  assert.deepEqual(detectMenuLinkInText("https://tikmit.com/"), {
    url: "https://tikmit.com/",
    host: "tikmit.com"
  });
  assert.deepEqual(detectMenuLinkInText("read mess menu from tikmit.com."), {
    url: "https://tikmit.com",
    host: "tikmit.com"
  });
  assert.deepEqual(detectMenuLinkInText("www.hostel.ac.in/menu"), {
    url: "https://www.hostel.ac.in/menu",
    host: "hostel.ac.in"
  });
  assert.equal(detectMenuLinkInText("ate 1.5 katori dal"), null);
  assert.equal(detectMenuLinkInText("weight is 68.5 kg"), null);
  assert.equal(detectMenuLinkInText("2 roti aur dahi"), null);
});

test("countMenuDishChanges and formatMenuChangesLabel count changed dishes cleanly", () => {
  const prev = {
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [{ dish: "Poha" }, { dish: "Tea" }],
          lunch: [{ dish: "Dal" }, { dish: "Rice" }],
          snacks: [],
          dinner: []
        }
      }
    ]
  };
  const next = {
    days: [
      {
        day: "monday",
        meals: {
          breakfast: [{ dish: "Upma" }, { dish: "Tea" }],
          lunch: [{ dish: "Rajma" }, { dish: "Rice" }, { dish: "Curd" }],
          snacks: [],
          dinner: []
        }
      }
    ]
  };

  assert.equal(countMenuDishChanges(prev, prev), 0);
  assert.equal(countMenuDishChanges(prev, next), 3);
  assert.equal(formatMenuChangesLabel(0), "No dishes changed");
  assert.equal(formatMenuChangesLabel(1), "1 dish changed");
  assert.equal(formatMenuChangesLabel(12), "12 dishes changed");
});

test("uploadMenuLink posts JSON to /api/menu-link, handles offline and errors", async () => {
  await assert.rejects(
    () => uploadMenuLink({ url: "tikmit.com", isOffline: true }),
    (err) => err instanceof MenuClientError && err.code === "OFFLINE"
  );

  let captured = null;
  const ok = await uploadMenuLink({
    url: "tikmit.com",
    deviceId: "550e8400-e29b-41d4-a716-446655440000",
    isOffline: false,
    fetchImpl: async (url, init) => {
      captured = { url, headers: init.headers, body: JSON.parse(init.body) };
      return new Response(
        JSON.stringify({ days: [{ day: "monday", meals: { breakfast: [{ dish: "Poha", type: "veg" }], lunch: [], snacks: [], dinner: [] } }], message: null }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  });
  assert.equal(captured.url, "/api/menu-link");
  assert.equal(captured.body.url, "https://tikmit.com");
  assert.equal(ok.sourceUrl, "https://tikmit.com");
  assert.equal(ok.sourceHost, "tikmit.com");

  await assert.rejects(
    () =>
      uploadMenuLink({
        url: "tikmit.com",
        isOffline: false,
        fetchImpl: async () => {
          throw new TypeError("Failed to fetch");
        }
      }),
    (err) => err instanceof MenuClientError && err.message === MENU_LINK_ERROR_OPEN
  );

  // Timeout and photo-word errors never say "photo"
  await assert.rejects(
    () =>
      uploadMenuLink({
        url: "tikmit.com",
        isOffline: false,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "TIMEOUT",
                message: "This photo took too long to analyze. Please try again."
              }
            }),
            { status: 504, headers: { "Content-Type": "application/json" } }
          )
      }),
    (err) =>
      err instanceof MenuClientError &&
      err.message === MENU_LINK_ERROR_TIMEOUT &&
      !/\bphoto\b/i.test(err.message)
  );

  await assert.rejects(
    () =>
      uploadMenuLink({
        url: "tikmit.com",
        isOffline: false,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "DAMAGED_IMAGE",
                message: "This photo is damaged. Take it again or choose another."
              }
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          )
      }),
    (err) =>
      err instanceof MenuClientError &&
      err.message === MENU_LINK_ERROR_OPEN &&
      !/\bphoto\b/i.test(err.message)
  );
});

test("normalizeMenuForStorage and storage.js preserve sourceUrl/sourceHost only when present", () => {
  const fromLink = normalizeMenuForStorage(
    {
      days: [{ day: "monday", meals: { breakfast: [{ dish: "Poha", type: "veg" }], lunch: [], snacks: [], dinner: [] } }],
      sourceUrl: "https://tikmit.com/",
      sourceHost: "tikmit.com"
    },
    1700000000000
  );
  assert.equal(fromLink.sourceUrl, "https://tikmit.com/");
  assert.equal(fromLink.sourceHost, "tikmit.com");

  const stored = sanitizeStateForStorage({ menu: fromLink, meals: [] });
  assert.equal(stored.menu.sourceUrl, "https://tikmit.com/");
  assert.equal(stored.menu.sourceHost, "tikmit.com");

  const fromPhoto = normalizeMenuForStorage({
    days: [{ day: "monday", meals: { breakfast: [{ dish: "Poha", type: "veg" }], lunch: [], snacks: [], dinner: [] } }]
  });
  assert.equal("sourceUrl" in fromPhoto, false);
  assert.equal("sourceHost" in fromPhoto, false);
});

test("submitAgentCommand intercepts pasted menu links and never calls the command server", async () => {
  let sendCalls = 0;
  let capturedFlow = null;

  const res = await submitAgentCommand({
    text: "https://tikmit.com/",
    sendCommand: async () => {
      sendCalls += 1;
      throw new Error("Should never call Gemini");
    },
    onSetAgentFlow: (flow) => {
      capturedFlow = flow;
    }
  });

  assert.equal(sendCalls, 0);
  assert.equal(res.sentToServer, false);
  assert.equal(capturedFlow.mode, "menu_link");
  assert.equal(capturedFlow.resultData.menuLink.host, "tikmit.com");
  assert.equal(capturedFlow.resultData.menuLink.url, "https://tikmit.com/");
});

test("MenuAskScreen renders noValidate form with text/url-keyboard input and lets app handle submission", () => {
  const inputs = [
    "tikmit.com",
    "  tikmit.com.  ",
    "www.tikmit.com",
    "HTTPS://TIKMIT.COM/",
    "our menu is at https://tikmit.com/ thanks",
    "not a link"
  ];

  for (const rawValue of inputs) {
    const html = renderToStaticMarkup(
      React.createElement(MenuAskScreen, {
        initialLinkMode: true,
        initialUrl: rawValue,
        sampleAvailable: false
      })
    );

    const formMatch = html.match(/<form[^>]*class="pc-onb-link-form"[^>]*>/i);
    assert.ok(formMatch, "Expected rendered link form");
    assert.match(formMatch[0], /\bnovalidate\b/i, "Browser native validation must be disabled");

    const inputMatch = html.match(/<input[^>]*aria-label="Menu website link"[^>]*>/i);
    assert.ok(inputMatch, "Expected rendered link input");
    assert.match(inputMatch[0], /\btype="text"/i);
    assert.doesNotMatch(inputMatch[0], /\btype="url"/i);
    assert.match(inputMatch[0], /\binputmode="url"/i);
    assert.match(inputMatch[0], /\bplaceholder="https:\/\/"/i);
    assert.match(inputMatch[0], /\bautocapitalize="none"/i);
    assert.match(inputMatch[0], /\bautocorrect="off"/i);

    const submitMatch = html.match(/<button[^>]*type="submit"[^>]*>Read the menu<\/button>/i);
    assert.ok(submitMatch, "Expected rendered Read the menu submit button");

    // Simulate browser HTML5 form submission constraint validation:
    // Because form has noValidate and input is type="text", the browser never blocks submission.
    const formHasNoValidate = /\bnovalidate\b/i.test(formMatch[0]);
    const inputIsUrlType = /\btype="url"/i.test(inputMatch[0]);
    const browserBlocksSubmit = !formHasNoValidate && inputIsUrlType && !/^https?:\/\//i.test(rawValue);
    assert.equal(browserBlocksSubmit, false, `Browser must not block "${rawValue}"`);

    // Simulate the app's own submit handler on the same value.
    const resolved = resolveMenuLinkSubmission(rawValue);
    if (rawValue === "not a link") {
      assert.equal(resolved.ok, false);
      assert.equal(resolved.error, MENU_LINK_ERROR_REFUSED);
    } else {
      assert.equal(resolved.ok, true);
      assert.match(resolved.url, /^https:\/\/(?:www\.)?tikmit\.com\/?$/);
    }
  }
});

test("MenuAskScreen, onboarding.css, and ui.css prevent horizontal overflow on paste-a-link view", () => {
  const html = renderToStaticMarkup(
    React.createElement(MenuAskScreen, {
      initialLinkMode: true,
      initialUrl: "https://tikmit.com/week/full?id=2026-12-21_to_2026-12-27",
      sampleAvailable: false
    })
  );
  assert.match(html, /class="pc-onb-tray-wrap"/);

  const onbCss = readFileSync(path.join(CLIENT_SRC, "onboarding/onboarding.css"), "utf8");
  const bodyRule = onbCss.match(/\.pc-onb-body\s*\{[^}]*\}/);
  assert.ok(bodyRule);
  assert.match(bodyRule[0], /min-width:\s*0/);
  assert.match(bodyRule[0], /max-width:\s*100%/);

  const scrollRule = onbCss.match(/\.pc-onb-body--scroll\s*\{[^}]*\}/);
  assert.ok(scrollRule);
  assert.match(scrollRule[0], /overflow-x:\s*hidden/);

  const trayWrapRule = onbCss.match(/\.pc-onb-tray-wrap\s*\{[^}]*\}/);
  assert.ok(trayWrapRule);
  assert.match(trayWrapRule[0], /overflow-x:\s*clip/);
  assert.match(trayWrapRule[0], /overflow-y:\s*visible/);

  const formRule = onbCss.match(/\.pc-onb-link-form\s*\{[^}]*\}/);
  assert.ok(formRule);
  assert.match(formRule[0], /min-width:\s*0/);
  assert.match(formRule[0], /max-width:\s*100%/);

  const uiCss = readFileSync(path.join(CLIENT_SRC, "ui/ui.css"), "utf8");
  const btnRowRule = uiCss.match(/\.pc-btn-row\s*\{[^}]*\}/);
  assert.ok(btnRowRule);
  assert.match(btnRowRule[0], /min-width:\s*0/);
  assert.match(btnRowRule[0], /max-width:\s*100%/);

  const inputRule = uiCss.match(/\.pc-input,\s*\.pc-select,\s*\.pc-textarea\s*\{[^}]*\}/);
  assert.ok(inputRule);
  assert.match(inputRule[0], /min-width:\s*0/);
  assert.match(inputRule[0], /max-width:\s*100%/);
});

test("MenuAskScreen, MenuReadScreen, MessMenuScreen, and AgentFlow match required link UX contracts", () => {
  const askSrc = readFileSync(path.join(CLIENT_SRC, "onboarding/MenuAskScreen.jsx"), "utf8");
  assert.match(askSrc, /Paste a link/);
  assert.match(askSrc, /FirstTapButton/);
  assert.match(askSrc, /noValidate/);
  assert.match(askSrc, /type="text"/);
  assert.match(askSrc, /inputMode="url"/);
  assert.doesNotMatch(askSrc, /type="url"/);
  assert.match(askSrc, /placeholder="https:\/\/"/);
  assert.match(askSrc, /autoCapitalize="none"/);
  assert.match(askSrc, /autoCorrect="off"/);
  assert.match(askSrc, /Read the menu/);
  assert.match(askSrc, /Choose a file/);
  assert.doesNotMatch(askSrc, /clipboard\.readText/);

  const readSrc = readFileSync(path.join(CLIENT_SRC, "onboarding/MenuReadScreen.jsx"), "utf8");
  assert.match(readSrc, /From \{sourceHost\}/);
  assert.match(readSrc, /Found \{formatNumberUnit\(daySummaries\.length, dayWord\)\}/);
  assert.match(readSrc, /formatSingleDayLinkNote/);
  assert.match(readSrc, /Choose a file/);
  assert.match(readSrc, /isn’t kept on the server/);

  const menuSrc = readFileSync(path.join(CLIENT_SRC, "pages/MessMenuScreen.jsx"), "utf8");
  assert.match(menuSrc, /Update from \$\{sourceHost\}/);
  assert.match(menuSrc, /Clear saved menu/);
  assert.match(menuSrc, /Undo/);
  assert.match(menuSrc, /Choose a file/);

  const agentSrc = readFileSync(path.join(CLIENT_SRC, "agent/AgentFlow.jsx"), "utf8");
  assert.match(agentSrc, /Read the menu from \{host\}\?/);
  assert.match(agentSrc, /Read the menu/);
  assert.match(agentSrc, /Leave it/);
});

test("formatSingleDayLinkNote explains when only one day was found on a pasted page", () => {
  assert.equal(
    formatSingleDayLinkNote([{ day: "monday", label: "Monday", dishCount: 10 }]),
    "Only Monday was on that page."
  );
  assert.equal(
    formatSingleDayLinkNote([{ day: "wednesday", label: "Wednesday", dishCount: 8 }]),
    "Only Wednesday was on that page."
  );
  assert.equal(
    formatSingleDayLinkNote([{ day: "any", label: "Any day", dishCount: 4 }]),
    "Only one day was on that page."
  );
  assert.equal(
    formatSingleDayLinkNote([
      { day: "monday", label: "Monday", dishCount: 10 },
      { day: "tuesday", label: "Tuesday", dishCount: 10 }
    ]),
    ""
  );
  assert.equal(formatSingleDayLinkNote([]), "");
});
