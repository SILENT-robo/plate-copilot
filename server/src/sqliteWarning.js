/**
 * Suppresses ONLY Node's ExperimentalWarning for the built-in `node:sqlite` module.
 * All other warnings (including other ExperimentalWarnings and DeprecationWarnings)
 * are forwarded unchanged.
 */

const SUPPRESSED_FLAG = Symbol.for('plateCopilot.sqliteWarningSuppressed');
const SQLITE_WARNING_RE = /^SQLite is an experimental feature\b/i;

/**
 * Returns true strictly for Node's built-in SQLite ExperimentalWarning.
 * Handles all `process.emitWarning` call signatures.
 * @param {unknown} warning
 * @param {unknown} [typeOrOptions]
 * @returns {boolean}
 */
export function isSqliteExperimentalWarning(warning, typeOrOptions) {
  let type = '';
  let message = '';

  if (warning instanceof Error) {
    message = warning.message;
    type =
      typeof typeOrOptions === 'string'
        ? typeOrOptions
        : typeOrOptions && typeof typeOrOptions === 'object' && typeof typeOrOptions.type === 'string'
          ? typeOrOptions.type
          : warning.name;
  } else {
    message = typeof warning === 'string' ? warning : String(warning ?? '');
    type =
      typeof typeOrOptions === 'string'
        ? typeOrOptions
        : typeOrOptions && typeof typeOrOptions === 'object' && typeof typeOrOptions.type === 'string'
          ? typeOrOptions.type
          : '';
  }

  return type === 'ExperimentalWarning' && SQLITE_WARNING_RE.test(message.trim());
}

/**
 * Idempotently wraps `proc.emitWarning` so only the SQLite ExperimentalWarning is dropped.
 * @param {{ emitWarning: Function }} [proc]
 */
export function suppressSqliteExperimentalWarning(proc = process) {
  if (!proc || typeof proc.emitWarning !== 'function') return;
  if (proc[SUPPRESSED_FLAG]) return;

  const originalEmitWarning = proc.emitWarning.bind(proc);
  proc[SUPPRESSED_FLAG] = true;
  proc.emitWarning = function filteredEmitWarning(warning, ...args) {
    if (isSqliteExperimentalWarning(warning, args[0])) {
      return;
    }
    return originalEmitWarning(warning, ...args);
  };
}

suppressSqliteExperimentalWarning();
