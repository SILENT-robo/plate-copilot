import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, "..");

test("Item 5b: WeekScreen and DayScreen render Disclaimer ONLY when !commandBar", () => {
  const weekSrc = fs.readFileSync(path.join(clientRoot, "src/week/WeekScreen.jsx"), "utf8");
  const daySrc = fs.readFileSync(path.join(clientRoot, "src/week/DayScreen.jsx"), "utf8");

  // No unconditional <Disclaimer /> anywhere in WeekScreen or DayScreen
  const weekDisclaimers = weekSrc.match(/<Disclaimer\s*\/>/g) || [];
  const weekGuarded = weekSrc.match(/\{!commandBar\s*&&\s*<Disclaimer\s*\/>\}/g) || [];
  assert.equal(weekDisclaimers.length, 2, "Expected empty and non-empty Disclaimer slots in WeekScreen");
  assert.equal(weekGuarded.length, 2, "Both WeekScreen Disclaimer slots must be guarded by !commandBar");

  const dayDisclaimers = daySrc.match(/<Disclaimer\s*\/>/g) || [];
  const dayGuarded = daySrc.match(/\{!commandBar\s*&&\s*<Disclaimer\s*\/>\}/g) || [];
  assert.equal(dayDisclaimers.length, 1, "Expected single Disclaimer slot in DayScreen");
  assert.equal(dayGuarded.length, 1, "DayScreen Disclaimer slot must be guarded by !commandBar");
});

test("Item 5b & Item 17: SourcesScreen has single Disclaimer, Open Food Facts ODbL/DbCL attribution, and all 4 trust labels", () => {
  const sourcesSrc = fs.readFileSync(path.join(clientRoot, "src/pages/SourcesScreen.jsx"), "utf8");

  // Single disclaimer (no hardcoded duplicate <p> text)
  const disclaimerTextMatches =
    sourcesSrc.match(/Estimates only\. General meal planning, not medical advice\./g) || [];
  assert.equal(disclaimerTextMatches.length, 0, "SourcesScreen must not duplicate disclaimer text in a <p>");
  assert.equal((sourcesSrc.match(/<Disclaimer\s*\/>/g) || []).length, 1);

  // Open Food Facts + ODbL + DbCL attribution
  assert.match(sourcesSrc, /Packaged foods/);
  assert.match(sourcesSrc, /https:\/\/world\.openfoodfacts\.org/);
  assert.match(sourcesSrc, /Open Database License \(ODbL 1\.0\)/);
  assert.match(sourcesSrc, /Database Contents License \(DbCL 1\.0\)/);

  // All 4 trust source labels
  assert.match(sourcesSrc, /From the packet/);
  assert.match(sourcesSrc, /Typical value/);
  assert.match(sourcesSrc, /Open Food Facts/);
  assert.match(sourcesSrc, /Gemini estimate/);
});
