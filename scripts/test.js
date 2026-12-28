import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptsDir, "..");

function discoverTestFiles(dir) {
  if (!existsSync(dir)) {
    return [];
  }

  const results = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...discoverTestFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".test.js")) {
      results.push(fullPath);
    }
  }

  return results;
}

const workspaces = [
  {
    name: "server",
    cwd: path.join(rootDir, "server"),
    testDir: path.join(rootDir, "server", "test"),
  },
  {
    name: "client",
    cwd: path.join(rootDir, "client"),
    testDir: path.join(rootDir, "client", "test"),
  },
];

const extraArgs = process.argv.slice(2);
let totalFiles = 0;
let exitCode = 0;

for (const workspace of workspaces) {
  const files = discoverTestFiles(workspace.testDir);
  if (files.length === 0) {
    console.log(`[test] No *.test.js files found in ${workspace.name}/test/`);
    continue;
  }

  totalFiles += files.length;
  const relativeFiles = files.map((file) => path.relative(workspace.cwd, file));
  console.log(`[test] Running ${files.length} ${workspace.name} test file(s)...`);

  const result = spawnSync(
    process.execPath,
    ["--test", ...extraArgs, ...relativeFiles],
    {
      cwd: workspace.cwd,
      env: process.env,
      stdio: "inherit",
    }
  );

  if (result.error) {
    console.error(`[test] Failed to run ${workspace.name} tests:`, result.error.message);
    exitCode = 1;
  } else if (result.status !== 0) {
    exitCode = result.status ?? 1;
  }
}

if (totalFiles === 0) {
  console.error("[test] No test files found in server/test/ or client/test/.");
  process.exit(1);
}

process.exit(exitCode);
