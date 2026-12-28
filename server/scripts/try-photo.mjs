/**
 * Live evaluation script for the two-stage tray photo analyzer.
 * Runs FIND -> PORTION -> CALCULATE N times on an in-memory photo buffer with a menu JSON,
 * printing per-run FIND decisions (`seenAs`, `menuMatch`, `looksLikeMenuDish` -> resolved `item`),
 * final dish names, and honest counts across all runs.
 *
 * Usage:
 *   node --env-file-if-exists=.env server/scripts/try-photo.mjs <photoPath> <menuJsonOrPath> [runs]
 */

import { existsSync, readFileSync } from 'node:fs';
import { analyzeTrayPhoto } from '../src/analyze.js';
import { isGeminiConfigured, loadConfig } from '../src/config.js';
import { createGeminiAnalyzer, createGenAIClient } from '../src/gemini.js';
import { detectImageMimeType } from '../src/imageValidation.js';
import { parseModelJson, validateFindOutput } from '../src/validate.js';

function usage() {
  console.error(
    'Usage: node --env-file-if-exists=.env server/scripts/try-photo.mjs <photoPath> <menuJsonOrPath> [runs]'
  );
}

function flattenMenuDishes(raw) {
  const names = [];
  const seen = new Set();

  function addName(value) {
    if (typeof value !== 'string') {
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    names.push(trimmed);
  }

  function walk(node) {
    if (node === null || node === undefined) {
      return;
    }
    if (typeof node === 'string') {
      addName(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const entry of node) {
        walk(entry);
      }
      return;
    }
    if (typeof node === 'object') {
      if (typeof node.dish === 'string') {
        addName(node.dish);
      } else if (typeof node.name === 'string') {
        addName(node.name);
      }
      for (const [key, value] of Object.entries(node)) {
        if (key === 'dish' || key === 'name' || key === 'type' || key === 'id' || key === 'day') {
          continue;
        }
        walk(value);
      }
    }
  }

  walk(raw);
  return names;
}

function parseMenuArg(menuArg) {
  if (!menuArg || !menuArg.trim()) {
    return [];
  }
  const source = existsSync(menuArg) ? readFileSync(menuArg, 'utf8') : menuArg;
  const parsed = JSON.parse(source);
  return flattenMenuDishes(parsed);
}

async function main() {
  const [, , photoPath, menuArg = '[]', runsArg = '5'] = process.argv;
  if (!photoPath) {
    usage();
    process.exit(1);
  }

  if (!existsSync(photoPath)) {
    console.error(`Photo file not found: ${photoPath}`);
    process.exit(1);
  }

  const runs = Number.parseInt(runsArg, 10);
  if (!Number.isInteger(runs) || runs < 1 || runs > 50) {
    console.error(`Invalid runs count: ${runsArg} (expected integer 1..50)`);
    process.exit(1);
  }

  const config = loadConfig();
  if (!isGeminiConfigured(config)) {
    console.error(
      'Gemini is not configured. Set GEMINI_API_KEY, GEMINI_BACKUP_API_KEY, or GOOGLE_GENAI_USE_VERTEXAI=true with GOOGLE_CLOUD_PROJECT.'
    );
    process.exit(2);
  }

  const imageBuffer = readFileSync(photoPath);
  const mimeType = detectImageMimeType(imageBuffer);
  if (!mimeType) {
    console.error('Photo must be a valid JPEG, PNG, or WebP image.');
    process.exit(1);
  }

  const hints = parseMenuArg(menuArg);
  const aiClient = createGenAIClient(config);
  const baseAnalyzer = createGeminiAnalyzer({
    aiClient,
    findModel: config.findModel,
    portionModel: config.portionModel,
    carefulModel: config.carefulModel,
    menuModel: config.menuModel,
    planModel: config.planModel,
    textLogModel: config.textLogModel,
  });

  console.log(`Photo: ${photoPath} (${mimeType})`);
  console.log(`Menu hints (${hints.length}): ${hints.length > 0 ? hints.join(', ') : '(none)'}`);
  console.log(`Runs: ${runs}`);
  console.log('');

  const finalCounts = new Map();
  const findCounts = new Map();
  let failures = 0;

  const runResults = new Array(runs);
  let nextIndex = 0;
  const concurrency = Math.min(4, runs);

  async function worker() {
    while (nextIndex < runs) {
      const idx = nextIndex;
      nextIndex += 1;
      let lastFindItems = [];
      const wrappedAnalyzer = {
        async findFood(params) {
          const raw = await baseAnalyzer.findFood(params);
          try {
            lastFindItems = validateFindOutput(parseModelJson(raw));
          } catch {
            lastFindItems = [];
          }
          return raw;
        },
        estimatePortions(params) {
          return baseAnalyzer.estimatePortions(params);
        },
        ...(typeof baseAnalyzer.readPhotoCareful === 'function'
          ? {
              readPhotoCareful(params) {
                return baseAnalyzer.readPhotoCareful(params);
              },
            }
          : {}),
      };

      try {
        const result = await analyzeTrayPhoto({
          imageBuffer,
          mimeType,
          hints,
          analyzer: wrappedAnalyzer,
        });
        runResults[idx] = { ok: true, result, lastFindItems };
      } catch (err) {
        runResults[idx] = { ok: false, err };
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  for (let i = 0; i < runs; i += 1) {
    const entry = runResults[i];
    if (!entry?.ok) {
      failures += 1;
      console.log(`Run ${i + 1}: ERROR (${entry?.err?.code || 'ERR'}): ${entry?.err?.message || 'failed'}`);
      continue;
    }

    const { result, lastFindItems } = entry;
    const finalNames = result.items.map((item) => item.item);
    const uniqueFinal = new Set(finalNames);
    for (const name of uniqueFinal) {
      finalCounts.set(name, (finalCounts.get(name) ?? 0) + 1);
    }

    const uniqueFind = new Set(lastFindItems.map((item) => item.item));
    for (const name of uniqueFind) {
      findCounts.set(name, (findCounts.get(name) ?? 0) + 1);
    }

    console.log(
      `Run ${i + 1}: ${
        result.items.length > 0
          ? result.items
              .map((item) =>
                item.pieceBoxCount
                  ? `${item.item} x${item.count} (boxes:${item.pieceBoxCount})`
                  : `${item.item} x${item.count}`
              )
              .join(', ')
          : '(none)'
      }`
    );
    for (const item of lastFindItems) {
      if (item.seenAs) {
        console.log(
          `  FIND: seenAs="${item.seenAs}" menuMatch=${item.menuMatch ? `"${item.menuMatch}"` : 'null'} looksLikeMenuDish=${item.looksLikeMenuDish} -> "${item.item}"`
        );
      }
    }
  }

  console.log('');
  console.log(`Summary across ${runs} run(s) (${failures} error(s)):`);
  console.log('Final dish names (runs containing dish):');
  const sortedFinal = [...finalCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [name, count] of sortedFinal) {
    console.log(`  ${name}: ${count}/${runs}`);
  }
  console.log('FIND resolved names (runs containing dish):');
  const sortedFind = [...findCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [name, count] of sortedFind) {
    console.log(`  ${name}: ${count}/${runs}`);
  }
}

main().catch((err) => {
  console.error(`try-photo failed: ${err?.message || 'unknown error'}`);
  process.exit(1);
});
