import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.svg',
  '.json',
  '.webmanifest',
  '.txt',
  '.xml',
]);

/**
 * Return true when a file path should receive pre-compressed .br and .gz copies.
 * Skips already-compressed files and binary media/fonts.
 * @param {string} filePath
 * @returns {boolean}
 */
export function isCompressibleFile(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (!ext || ext === '.br' || ext === '.gz') return false;
  return COMPRESSIBLE_EXTENSIONS.has(ext);
}

function walkFiles(dir, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, out);
    } else if (entry.isFile()) {
      out.push(fullPath);
    }
  }
  return out;
}

/**
 * Recursively create .br (brotli quality 11 text) and .gz (gzip level 9) copies
 * for every compressible text file in distDir.
 * @param {string} distDir
 * @returns {Array<{ path: string, rawBytes: number, brBytes: number, gzBytes: number }>}
 */
export function compressDistDir(distDir) {
  const resolvedRoot = path.resolve(distDir);
  if (!fs.existsSync(resolvedRoot)) {
    throw new Error(`Build output directory does not exist: ${resolvedRoot}`);
  }

  const allFiles = walkFiles(resolvedRoot);
  const summary = [];

  for (const filePath of allFiles) {
    if (!isCompressibleFile(filePath)) continue;
    const raw = fs.readFileSync(filePath);
    const br = zlib.brotliCompressSync(raw, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      },
    });
    const gz = zlib.gzipSync(raw, { level: 9 });

    fs.writeFileSync(`${filePath}.br`, br);
    fs.writeFileSync(`${filePath}.gz`, gz);

    summary.push({
      path: path.relative(resolvedRoot, filePath).split(path.sep).join('/'),
      rawBytes: raw.length,
      brBytes: br.length,
      gzBytes: gz.length,
    });
  }

  return summary;
}
