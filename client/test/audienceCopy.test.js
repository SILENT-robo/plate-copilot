import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { renderReportCardCanvasBlob } from "../src/week/reportCanvas.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

const HEADLINE = "Living in a hostel? Know what to take before you join the mess line.";
const BYLINE_WITH_PERIOD = "Built by a hostel student, for hostel students.";
const BYLINE_NO_PERIOD = "Built by a hostel student, for hostel students";
const PAGE_TITLE = "Plate Copilot: built by a hostel student, for hostel students";
const DESCRIPTION =
  "Living in a hostel? Know what to take before you join the mess line. Log a plate from one photo.";

let vite;
let WelcomeScreen;

before(async () => {
  vite = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });
  ({ WelcomeScreen } = await vite.ssrLoadModule("/src/onboarding/WelcomeScreen.jsx"));
});

after(async () => {
  if (vite) await vite.close();
});

function getMetaContent(html, attrName, attrValue) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const keyRe = new RegExp(`\\b${attrName}=(["'])${attrValue}\\1`, "i");
    if (!keyRe.test(tag)) continue;
    const contentMatch = tag.match(/\bcontent=(["'])([\s\S]*?)\1/i);
    if (contentMatch) return contentMatch[2];
  }
  return null;
}

test("index.html has exact title, description, OG, Twitter tags, no external URLs, and loading headline", () => {
  const html = fs.readFileSync(path.join(clientRoot, "index.html"), "utf8");

  assert.match(html, new RegExp(`<title>${PAGE_TITLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</title>`));
  assert.equal(getMetaContent(html, "name", "description"), DESCRIPTION);

  assert.equal(getMetaContent(html, "property", "og:type"), "website");
  assert.equal(getMetaContent(html, "property", "og:title"), PAGE_TITLE);
  assert.equal(getMetaContent(html, "property", "og:description"), DESCRIPTION);
  assert.equal(getMetaContent(html, "property", "og:url"), "/");
  assert.equal(getMetaContent(html, "property", "og:image"), "/share.png");
  assert.equal(getMetaContent(html, "property", "og:image:width"), "1200");
  assert.equal(getMetaContent(html, "property", "og:image:height"), "630");

  assert.equal(getMetaContent(html, "name", "twitter:card"), "summary_large_image");
  assert.equal(getMetaContent(html, "name", "twitter:title"), PAGE_TITLE);
  assert.equal(getMetaContent(html, "name", "twitter:description"), DESCRIPTION);
  assert.equal(getMetaContent(html, "name", "twitter:image"), "/share.png");

  assert.doesNotMatch(html, /https?:\/\//i);

  const bootStart = html.indexOf('id="pc-boot"');
  assert.ok(bootStart !== -1, "Expected #pc-boot in index.html");
  const bootSection = html.slice(bootStart);
  assert.ok(bootSection.includes(HEADLINE), "Expected exact headline inside #pc-boot");
});

test("manifest.webmanifest has exact approved description", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(clientRoot, "public", "manifest.webmanifest"), "utf8")
  );
  assert.equal(manifest.description, DESCRIPTION);
});

test("WelcomeScreen renders exact headline, soft-grey byline, age question, buttons, and disclaimer", () => {
  const html = renderToStaticMarkup(
    React.createElement(WelcomeScreen, {
      onConfirmAdult: () => {},
      onDeclineAdult: () => {},
    })
  );

  assert.ok(
    html.includes(`<h1 class="pc-onb-h1-welcome">${HEADLINE}</h1>`),
    "Expected exact headline in WelcomeScreen <h1>"
  );
  assert.ok(
    html.includes(`<p class="pc-onb-byline">${BYLINE_WITH_PERIOD}</p>`),
    "Expected exact soft-grey byline right under headline"
  );
  assert.ok(html.indexOf(HEADLINE) < html.indexOf(BYLINE_WITH_PERIOD));
  assert.ok(html.indexOf(BYLINE_WITH_PERIOD) < html.indexOf("Are you 18 or older?"));
  assert.match(html, /<h2[^>]*>Are you 18 or older\?<\/h2>/);
  assert.ok(html.includes("Yes, I am"));
  assert.ok(html.includes(">No<"));
  assert.ok(html.includes("Estimates only. General meal planning, not medical advice."));
});

test("onboarding.css defines responsive welcome tray/headline sizing and muted normal-size byline", () => {
  const css = fs.readFileSync(path.join(clientRoot, "src/onboarding/onboarding.css"), "utf8");

  assert.match(css, /--pc-onb-welcome-h:\s*234px/);
  assert.match(css, /@media\s*\(max-height:\s*760px\)[\s\S]*--pc-onb-welcome-h:\s*186px/);
  assert.match(css, /@media\s*\(max-height:\s*660px\)[\s\S]*--pc-onb-welcome-h:\s*147px/);

  assert.match(
    css,
    /\.pc-onb-byline\s*\{[^}]*font-size:\s*var\(--pc-sentence-size,\s*16px\);[^}]*color:\s*var\(--muted\);/s
  );
});

test("reportCanvas draws small tagline beside Plate Copilot", async () => {
  const origDocument = globalThis.document;
  const textCalls = [];

  const parseFontPx = (fontStr) => {
    const m = String(fontStr || "").match(/(\d+(?:\.\d+)?)px/);
    return m ? Number(m[1]) : 0;
  };

  const fakeCtx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    textAlign: "left",
    textBaseline: "top",
    fillRect() {},
    save() {},
    restore() {},
    beginPath() {},
    ellipse() {},
    fill() {},
    stroke() {},
    measureText(str) {
      const px = parseFontPx(this.font) || 20;
      return { width: String(str).length * px * 0.55 };
    },
    fillText(text, x, y) {
      textCalls.push({
        text: String(text),
        x,
        y,
        font: this.font,
        fontPx: parseFontPx(this.font),
        fillStyle: this.fillStyle,
      });
    },
  };

  globalThis.document = {
    createElement(tag) {
      if (tag !== "canvas") throw new Error(`Unexpected tag ${tag}`);
      return {
        width: 0,
        height: 0,
        getContext(kind) {
          return kind === "2d" ? fakeCtx : null;
        },
        toBlob(cb) {
          cb(new Blob(["fake-png"], { type: "image/png" }));
        },
      };
    },
  };

  try {
    const blob = await renderReportCardCanvasBlob({
      reportCard: {
        rangeLabel: "22–28 Dec",
        cardHeadline: ["9 chapati.", "3 bananas.", "One mess."],
        bestPlate: "Monday dinner",
        mostEaten: "Dal, 4 times",
        neverTouched: "Lauki",
        friedSnackEvenings: "2 of 7",
        topBreadStackCount: 9,
      },
    });
    assert.ok(blob instanceof Blob);

    const brandCall = textCalls.find((c) => c.text === "Plate Copilot");
    const tagCall = textCalls.find((c) => c.text === BYLINE_NO_PERIOD);
    assert.ok(brandCall, 'Expected fillText("Plate Copilot") on report card canvas');
    assert.ok(tagCall, `Expected fillText("${BYLINE_NO_PERIOD}") on report card canvas`);
    assert.ok(Math.abs(tagCall.y - brandCall.y) <= 8, "Tagline should sit beside Plate Copilot");
    assert.ok(tagCall.x > brandCall.x, "Tagline should sit to the right of Plate Copilot");
    assert.ok(tagCall.fontPx < brandCall.fontPx, "Tagline should be smaller than Plate Copilot");
  } finally {
    globalThis.document = origDocument;
  }
});

test("HomeView, CheckLogScreen, and CommandBar do not include hostel tagline or welcome headline", () => {
  for (const rel of [
    "src/home/HomeView.jsx",
    "src/photo/CheckLogScreen.jsx",
    "src/ui/CommandBar.jsx",
  ]) {
    const src = fs.readFileSync(path.join(clientRoot, rel), "utf8");
    assert.equal(src.includes("Built by a hostel student"), false, `Unexpected byline in ${rel}`);
    assert.equal(src.includes("Living in a hostel?"), false, `Unexpected headline in ${rel}`);
  }
});
