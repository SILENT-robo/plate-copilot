import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptsDir, "..");
const clientDir = path.join(rootDir, "client");

function resolveViteBin() {
  const candidates = [
    path.join(rootDir, "node_modules", "vite", "bin", "vite.js"),
    path.join(clientDir, "node_modules", "vite", "bin", "vite.js"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

const viteBin = resolveViteBin();
if (!viteBin) {
  console.error("Could not locate Vite binary. Run `npm install` first.");
  process.exit(1);
}

const result = spawnSync(process.execPath, [viteBin, "build"], {
  cwd: clientDir,
  env: process.env,
  stdio: "inherit",
});

if (result.error) {
  console.error("Client build failed to start:", result.error.message);
  process.exit(1);
}

process.exit(result.status ?? (result.signal ? 1 : 0));
