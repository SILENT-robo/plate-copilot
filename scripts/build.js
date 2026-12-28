import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compressDistDir } from "./compressDist.js";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptsDir, "..");
const clientDir = path.join(rootDir, "client");
const distDir = path.join(clientDir, "dist");

function resolveViteBin() {
  const candidates = [
    path.join(rootDir, "node_modules", "vite", "bin", "vite.js"),
    path.join(clientDir, "node_modules", "vite", "bin", "vite.js"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
}

function getFirstScreenPaths(distRoot) {
  const indexPath = path.join(distRoot, "index.html");
  const paths = new Set(["index.html"]);
  if (!existsSync(indexPath)) return paths;

  const html = readFileSync(indexPath, "utf8");
  const attrRe = /(?:src|href)=["'](\/[^"']+)["']/gi;
  let match;
  while ((match = attrRe.exec(html)) !== null) {
    const urlPath = match[1].split("?")[0].split("#")[0];
    if (
      urlPath.endsWith(".js") ||
      urlPath.endsWith(".mjs") ||
      urlPath.endsWith(".css")
    ) {
      paths.add(urlPath.replace(/^\/+/, ""));
    }
  }
  return paths;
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

if (result.status !== 0 || result.signal) {
  process.exit(result.status ?? 1);
}

const summary = compressDistDir(distDir);
const firstScreenPaths = getFirstScreenPaths(distDir);
let totalRaw = 0;
let totalBr = 0;
let totalGz = 0;

console.log(`[compress] Pre-compressed ${summary.length} text asset(s) (.br + .gz):`);
for (const entry of summary) {
  if (firstScreenPaths.has(entry.path)) {
    totalRaw += entry.rawBytes;
    totalBr += entry.brBytes;
    totalGz += entry.gzBytes;
    console.log(
      `  [first-screen] ${entry.path}: ${formatKb(entry.rawBytes)} | br: ${formatKb(entry.brBytes)} | gz: ${formatKb(entry.gzBytes)}`
    );
  }
}
console.log(
  `[compress] First-screen total (HTML+JS+CSS): ${formatKb(totalRaw)} | br: ${formatKb(totalBr)} | gz: ${formatKb(totalGz)}`
);

process.exit(0);
