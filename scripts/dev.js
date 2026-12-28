import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptsDir, "..");
const clientDir = path.join(rootDir, "client");
const serverEntry = path.join(rootDir, "server", "src", "index.js");

function resolveViteBin() {
  const candidates = [
    path.join(rootDir, "node_modules", "vite", "bin", "vite.js"),
    path.join(clientDir, "node_modules", "vite", "bin", "vite.js"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

if (!existsSync(serverEntry)) {
  console.error(`Missing server entry file: ${serverEntry}`);
  process.exit(1);
}

const viteBin = resolveViteBin();
if (!viteBin) {
  console.error("Could not locate Vite binary. Run `npm install` first.");
  process.exit(1);
}

const children = [];
let shuttingDown = false;
let finalExitCode = 0;

function shutdown(exitCode = 0) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  finalExitCode = exitCode;

  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
    }
  }
}

function startProcess(label, args, cwd) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: process.env,
    stdio: "inherit",
  });

  children.push(child);

  child.on("error", (err) => {
    console.error(`[${label}] failed to start:`, err.message);
    shutdown(1);
  });

  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      const exitCode = code ?? (signal ? 1 : 0);
      if (exitCode !== 0) {
        console.error(`[${label}] exited unexpectedly (code=${code}, signal=${signal})`);
      }
      shutdown(exitCode);
    }

    const allExited = children.every(
      (proc) => proc.exitCode !== null || proc.signalCode !== null
    );
    if (allExited) {
      process.exit(finalExitCode);
    }
  });

  return child;
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

startProcess("server", ["--env-file-if-exists=.env", serverEntry], rootDir);
startProcess("client", [viteBin], clientDir);
