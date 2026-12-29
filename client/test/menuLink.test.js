import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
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
  normalizeMenuLinkInput
} from "../src/lib/menuLink.js";
import { sanitizeStateForStorage } from "../src/lib/storage.js";
import { formatSingleDayLinkNote } from "../src/onboarding/onboardingHelpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_SRC = path.resolve(__dirname, "../src");

test("normalizeMenuLinkInput adds https:// when missing and preserves explicit schemes", () => {
  assert.equal(normalizeMenuLinkInput(""), "");
  assert.equal(normalizeMenuLinkInput("   "), "");
  assert.equal(normalizeMenuLinkInput("tikmit.com"), "https://tikmit.com");
  assert.equal(normalizeMenuLinkInput("HTTP://tikmit.com/menu"), "http://tikmit.com/menu");
  assert.equal(normalizeMenuLinkInput("https://tikmit.com/"), "https://tikmit.com/");
  assert.equal(normalizeMenuLinkInput("ftp://example.com/a"), "ftp://example.com/a");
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

test("MenuAskScreen, MenuReadScreen, MessMenuScreen, and AgentFlow match required link UX contracts", () => {
  const askSrc = readFileSync(path.join(CLIENT_SRC, "onboarding/MenuAskScreen.jsx"), "utf8");
  assert.match(askSrc, /Paste a link/);
  assert.match(askSrc, /FirstTapButton/);
  assert.match(askSrc, /type="url"/);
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
