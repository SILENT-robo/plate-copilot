/**
 * HTML and plain-text menu extraction helpers for POST /api/menu-link.
 * Stack-based O(N) tokenizer — drops script/style/svg/nav and hidden elements,
 * preserves headings/lists/tables/image alt text in order, falls back to
 * embedded meal+day JSON data when visible text has no meals, and detects
 * single clear menu PDF/image links and sign-in pages.
 */

export const MAX_EXTRACTED_PAGE_CHARS = 60_000;

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);

const SKIP_SUBTREE_TAGS = new Set([
  'script', 'style', 'svg', 'nav', 'noscript', 'template', 'iframe', 'head',
]);

const LINE_BREAK_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'option', 'p', 'div', 'section',
  'article', 'header', 'footer', 'main', 'dt', 'dd', 'br', 'hr', 'select',
  'optgroup', 'caption', 'summary', 'tr', 'table', 'ul', 'ol', 'dl', 'form',
]);

const HIDDEN_CLASS_TOKENS = new Set([
  'sr-only',
  'visually-hidden',
  'screen-reader-text',
  'hidden',
  'd-none',
  'invisible',
]);

const HIDDEN_STYLE_RE =
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$)|font-size\s*:\s*0(?:px|em|rem|%)?(?:\s*;|\s*$)|clip\s*:\s*rect\(\s*0|left\s*:\s*-\d{4,}px|top\s*:\s*-\d{4,}px)/i;

const MEAL_WORD_RE = /\b(?:breakfast|lunch|snacks?|dinner|supper|tiffin|high\s*tea)\b/i;
const DAY_WORD_RE = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/i;
const MENU_ASSET_EXT_RE = /\.(?:pdf|jpe?g|png|webp)$/i;
const MENU_ASSET_HINT_RE = /\b(?:menu|mess|weekly)\b|menu|mess|weekly/i;

const SIGN_IN_PATH_RE = /\/(?:login|signin|sign-in|log-in|accounts\/login|oauth|sso|auth\/login)(?:\/|$|\?)/i;
const SIGN_IN_HOSTS = new Set([
  'accounts.google.com',
  'login.microsoftonline.com',
  'login.live.com',
]);

const SIGN_IN_TEXT_RE =
  /\b(?:sign\s*in\s+to\s+continue|log\s*in\s+to\s+continue|please\s+(?:sign|log)\s*in|enter\s+your\s+password|forgot\s+password|create\s+an\s+account|microsoft\s+sign\s+in|google\s+sign\s+in)\b/i;

// Non-dish noise lines filtered both in prompts and validateMenuOutput
const TIME_RANGE_RE =
  /^\s*(?:timings?\s*[:\-]\s*)?\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|hrs?)?\s*(?:-|–|—|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|hrs?)?\s*$/i;
const TIMING_LABEL_RE = /^\s*(?:opening\s+)?(?:timings?|hours?|schedule|time)\s*[:\-]/i;
const MAKE_YOUR_OWN_RE = /^\s*(?:make\s+your\s+own|build\s+your\s+own|diy\s+counter|self\s*service\s*counter)\b/i;
const NOTE_LINE_RE = /^\s*(?:note|notice|disclaimer|please\s+note|subject\s+to\s+availability|menu\s+may\s+change|allergen\s+info)\s*[:\-]?/i;
const PRICE_ONLY_RE = /^\s*(?:₹|rs\.?|inr)\s*\d+(?:\.\d{1,2})?\s*(?:\/-)?\s*$/i;

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  hellip: '…',
  bull: '•',
  middot: '·',
});

const WEEKDAYS_LOWER = Object.freeze([
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
]);

function decodeEntities(str) {
  if (!str || !str.includes('&')) return str;
  return str.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (Object.hasOwn(NAMED_ENTITIES, lower)) return NAMED_ENTITIES[lower];
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      if (Number.isInteger(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
    } else if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      if (Number.isInteger(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
    }
    return match;
  });
}

function parseAttributes(attrText) {
  const attrs = {};
  if (!attrText) return attrs;
  let i = 0;
  const len = attrText.length;

  while (i < len) {
    while (i < len && /\s/.test(attrText[i])) i += 1;
    if (i >= len || attrText[i] === '/') break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrText[i])) i += 1;
    const name = attrText.slice(nameStart, i).toLowerCase();
    if (!name) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(attrText[i])) i += 1;
    if (attrText[i] !== '=') {
      attrs[name] = '';
      continue;
    }
    i += 1;
    while (i < len && /\s/.test(attrText[i])) i += 1;

    let value = '';
    const quote = attrText[i];
    if (quote === '"' || quote === "'") {
      i += 1;
      const valStart = i;
      while (i < len && attrText[i] !== quote) i += 1;
      value = attrText.slice(valStart, i);
      if (i < len) i += 1;
    } else {
      const valStart = i;
      while (i < len && !/[\s>]/.test(attrText[i])) i += 1;
      value = attrText.slice(valStart, i);
    }

    attrs[name] = decodeEntities(value);
  }

  return attrs;
}

function isElementHidden(attrs) {
  if (Object.hasOwn(attrs, 'hidden')) return true;
  if (typeof attrs['aria-hidden'] === 'string' && attrs['aria-hidden'].trim().toLowerCase() === 'true') {
    return true;
  }
  if (typeof attrs.style === 'string' && HIDDEN_STYLE_RE.test(attrs.style)) {
    return true;
  }
  if (typeof attrs.class === 'string' && attrs.class.trim()) {
    const tokens = attrs.class.toLowerCase().split(/\s+/);
    if (tokens.some((tok) => HIDDEN_CLASS_TOKENS.has(tok))) {
      return true;
    }
  }
  return false;
}

function normalizeExtractedLines(lines, maxChars = MAX_EXTRACTED_PAGE_CHARS) {
  const out = [];
  for (const raw of lines) {
    const cleaned = String(raw || '').replace(/[\t\f\r ]+/g, ' ').trim();
    if (!cleaned) continue;
    out.push(cleaned);
  }
  const joined = out.join('\n');
  if (joined.length <= maxChars) return joined;
  return joined.slice(0, maxChars).trimEnd();
}

function resolveCandidateAssetUrl(rawHref, baseUrl) {
  if (!rawHref || typeof rawHref !== 'string') return null;
  const trimmed = rawHref.trim();
  if (!trimmed || /^(?:javascript|data|mailto|tel):/i.test(trimmed)) return null;
  try {
    const resolved = new URL(trimmed, baseUrl || undefined);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    if (!MENU_ASSET_EXT_RE.test(resolved.pathname)) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

function flattenJsonToLines(value, lines, prefix = '', depth = 0) {
  if (depth > 8 || lines.length >= 2500) return;
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    const clean = value.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    lines.push(prefix ? `${prefix}: ${clean}` : clean);
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return;
  }
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === 'string')) {
      const items = value.map((v) => v.replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (items.length > 0) {
        lines.push(prefix ? `${prefix}: ${items.join(', ')}` : items.join(', '));
      }
      return;
    }
    for (const item of value) {
      flattenJsonToLines(item, lines, prefix, depth + 1);
      if (lines.length >= 2500) break;
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (/^(?:id|class|style|href|src|icon|color|theme|svg)$/i.test(k)) continue;
      flattenJsonToLines(v, lines, k, depth + 1);
      if (lines.length >= 2500) break;
    }
  }
}

function tryExtractJsonFallback(rawJsonCandidates) {
  const collectedLines = [];
  for (const raw of rawJsonCandidates) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 500_000) continue;

    let candidateStr = trimmed;
    if (!candidateStr.startsWith('{') && !candidateStr.startsWith('[')) {
      // Handle simple assignment wrappers like window.__DATA__ = {...};
      const eqIdx = candidateStr.indexOf('=');
      if (eqIdx === -1 || eqIdx > 80) continue;
      candidateStr = candidateStr.slice(eqIdx + 1).trim().replace(/;\s*$/, '');
      if (!candidateStr.startsWith('{') && !candidateStr.startsWith('[')) continue;
    }

    if (!MEAL_WORD_RE.test(candidateStr) || !DAY_WORD_RE.test(candidateStr)) {
      continue;
    }

    let parsed;
    try {
      parsed = JSON.parse(candidateStr);
    } catch {
      continue;
    }

    flattenJsonToLines(parsed, collectedLines);
    if (collectedLines.length >= 2500) break;
  }

  if (collectedLines.length === 0) return '';
  return normalizeExtractedLines(collectedLines);
}

/**
 * Returns true if the final URL looks like a login/SSO redirect.
 * @param {string} urlStr
 * @returns {boolean}
 */
export function isSignInUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    if (SIGN_IN_HOSTS.has(host)) return true;
    return SIGN_IN_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Returns true for non-dish menu lines such as pure opening times,
 * "Make your own", notes, and pure prices.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isNonDishMenuLine(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (TIME_RANGE_RE.test(trimmed)) return true;
  if (TIMING_LABEL_RE.test(trimmed)) return true;
  if (MAKE_YOUR_OWN_RE.test(trimmed)) return true;
  if (NOTE_LINE_RE.test(trimmed)) return true;
  if (PRICE_ONLY_RE.test(trimmed)) return true;
  return false;
}

/**
 * Returns current date and weekday in Asia/Kolkata for menu date mapping.
 * @param {Date} [now]
 * @returns {{ isoDate: string, weekday: string }}
 */
export function getKolkataDateInfo(now = new Date()) {
  const dateObj = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const isoDate = fmt.format(dateObj);
  const weekdayFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
  });
  const weekdayRaw = weekdayFmt.format(dateObj).toLowerCase();
  const weekday = WEEKDAYS_LOWER.includes(weekdayRaw) ? weekdayRaw : 'monday';
  return { isoDate, weekday };
}

/**
 * Normalizes plain-text menu content into short lines capped at 60,000 chars.
 * @param {string} text
 * @returns {string}
 */
export function extractPlainTextMenu(text) {
  if (typeof text !== 'string') return '';
  return normalizeExtractedLines(text.split(/\r?\n/));
}

/**
 * Extracts structured readable menu text, optional JSON fallback, single clear
 * linked PDF/image asset URL, and sign-in status from raw HTML.
 * @param {string} html
 * @param {string} [baseUrl]
 * @returns {{ text: string, jsonFallbackText: string, linkedMenuAssetUrl: string | null, looksLikeSignIn: boolean, hasMeals: boolean }}
 */
export function extractHtmlMenuContent(html, baseUrl = '') {
  if (typeof html !== 'string' || !html.trim()) {
    return {
      text: '',
      jsonFallbackText: '',
      linkedMenuAssetUrl: null,
      looksLikeSignIn: false,
      hasMeals: false,
    };
  }

  const lines = [];
  let lineBuffer = '';
  let inRow = false;
  let rowCells = [];
  let cellBuffer = '';
  let inCell = false;

  // Stack of open non-void tags: { tag, skip }
  const stack = [];
  let skipDepth = 0;

  let hasPasswordInput = false;
  const jsonCandidates = [];
  const assetCandidates = [];
  let activeAnchorHref = null;
  let activeAnchorText = '';

  const flushLineBuffer = () => {
    if (lineBuffer.trim()) {
      lines.push(lineBuffer);
    }
    lineBuffer = '';
  };

  const flushCell = () => {
    if (!inCell) return;
    const cleanCell = cellBuffer.replace(/\s+/g, ' ').trim();
    if (cleanCell) rowCells.push(cleanCell);
    cellBuffer = '';
    inCell = false;
  };

  const flushRow = () => {
    flushCell();
    if (inRow && rowCells.length > 0) {
      lines.push(rowCells.join(' | '));
    }
    rowCells = [];
    inRow = false;
  };

  const appendText = (rawText) => {
    const decoded = decodeEntities(rawText);
    if (!decoded) return;
    if (activeAnchorHref !== null) {
      activeAnchorText += decoded;
    }
    if (skipDepth > 0) return;
    if (inCell) {
      cellBuffer += decoded;
    } else {
      lineBuffer += decoded;
    }
  };

  let i = 0;
  const len = html.length;

  while (i < len) {
    const ltIdx = html.indexOf('<', i);
    if (ltIdx === -1) {
      appendText(html.slice(i));
      break;
    }
    if (ltIdx > i) {
      appendText(html.slice(i, ltIdx));
    }

    // HTML comment
    if (html.startsWith('<!--', ltIdx)) {
      const endComment = html.indexOf('-->', ltIdx + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Doctype / PI
    if (html.startsWith('<!', ltIdx) || html.startsWith('<?', ltIdx)) {
      const endDecl = html.indexOf('>', ltIdx + 2);
      i = endDecl === -1 ? len : endDecl + 1;
      continue;
    }

    // Find end of tag respecting quoted attribute values
    let gtIdx = ltIdx + 1;
    let inQuote = null;
    while (gtIdx < len) {
      const ch = html[gtIdx];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      gtIdx += 1;
    }
    if (gtIdx >= len) break;

    const rawTag = html.slice(ltIdx + 1, gtIdx).trim();
    i = gtIdx + 1;
    if (!rawTag) continue;

    // Closing tag
    if (rawTag[0] === '/') {
      const closeName = rawTag.slice(1).trim().split(/[\s/>]/)[0].toLowerCase();
      if (!closeName) continue;

      if (closeName === 'a' && activeAnchorHref !== null) {
        const resolved = resolveCandidateAssetUrl(activeAnchorHref, baseUrl);
        if (resolved && (MENU_ASSET_HINT_RE.test(resolved) || MENU_ASSET_HINT_RE.test(activeAnchorText))) {
          assetCandidates.push(resolved);
        }
        activeAnchorHref = null;
        activeAnchorText = '';
      }

      if (skipDepth === 0) {
        if (closeName === 'td' || closeName === 'th') {
          flushCell();
        } else if (closeName === 'tr') {
          flushRow();
        } else if (LINE_BREAK_TAGS.has(closeName)) {
          flushLineBuffer();
        }
      }

      // Pop stack up to matching tag
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s].tag === closeName) {
          for (let k = stack.length - 1; k >= s; k -= 1) {
            if (stack[k].skip) skipDepth = Math.max(0, skipDepth - 1);
          }
          stack.length = s;
          break;
        }
      }
      continue;
    }

    // Opening or self-closing tag
    const selfClosing = rawTag.endsWith('/');
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spIdx = tagBody.search(/\s/);
    const tagName = (spIdx === -1 ? tagBody : tagBody.slice(0, spIdx)).toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(tagName)) continue;

    const attrStr = spIdx === -1 ? '' : tagBody.slice(spIdx + 1);
    const attrs = parseAttributes(attrStr);

    // Special raw-text <script> / <style> handling
    if (tagName === 'script' || tagName === 'style') {
      const closeRe = new RegExp(`<\\/${tagName}\\s*>`, 'i');
      const rest = html.slice(i);
      const closeMatch = closeRe.exec(rest);
      const inner = closeMatch ? rest.slice(0, closeMatch.index) : rest;
      if (tagName === 'script' && !selfClosing) {
        jsonCandidates.push(inner);
      }
      i = closeMatch ? i + closeMatch.index + closeMatch[0].length : len;
      continue;
    }

    // Capture Astro island JSON props
    if (tagName === 'astro-island' && typeof attrs.props === 'string' && attrs.props.trim()) {
      jsonCandidates.push(attrs.props);
    }

    // Detect password input for sign-in detection
    if (tagName === 'input' && typeof attrs.type === 'string' && attrs.type.trim().toLowerCase() === 'password') {
      hasPasswordInput = true;
    }

    // Capture direct menu asset embeds / images
    if (tagName === 'iframe' || tagName === 'embed') {
      const resolved = resolveCandidateAssetUrl(attrs.src, baseUrl);
      if (resolved && MENU_ASSET_HINT_RE.test(resolved)) {
        assetCandidates.push(resolved);
      }
    } else if (tagName === 'object') {
      const resolved = resolveCandidateAssetUrl(attrs.data, baseUrl);
      if (resolved && MENU_ASSET_HINT_RE.test(resolved)) {
        assetCandidates.push(resolved);
      }
    } else if (tagName === 'img') {
      const resolved = resolveCandidateAssetUrl(attrs.src, baseUrl);
      if (resolved && (MENU_ASSET_HINT_RE.test(resolved) || MENU_ASSET_HINT_RE.test(attrs.alt || ''))) {
        assetCandidates.push(resolved);
      }
      if (skipDepth === 0 && !isElementHidden(attrs) && typeof attrs.alt === 'string' && attrs.alt.trim()) {
        flushLineBuffer();
        lines.push(attrs.alt.trim());
      }
    } else if (tagName === 'a' && !selfClosing && typeof attrs.href === 'string') {
      activeAnchorHref = attrs.href;
      activeAnchorText = '';
    }

    const shouldSkip = SKIP_SUBTREE_TAGS.has(tagName) || isElementHidden(attrs);

    if (skipDepth === 0 && !shouldSkip) {
      if (tagName === 'tr') {
        flushLineBuffer();
        inRow = true;
        rowCells = [];
      } else if (tagName === 'td' || tagName === 'th') {
        if (!inRow) {
          flushLineBuffer();
          inRow = true;
          rowCells = [];
        }
        inCell = true;
        cellBuffer = '';
      } else if (LINE_BREAK_TAGS.has(tagName)) {
        flushLineBuffer();
      }
    }

    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push({ tag: tagName, skip: shouldSkip });
      if (shouldSkip) skipDepth += 1;
    }
  }

  flushRow();
  flushLineBuffer();

  const text = normalizeExtractedLines(lines);
  const hasMeals = MEAL_WORD_RE.test(text);
  const jsonFallbackText = hasMeals ? '' : tryExtractJsonFallback(jsonCandidates);

  const uniqueAssets = [...new Set(assetCandidates)];
  const linkedMenuAssetUrl = uniqueAssets.length === 1 ? uniqueAssets[0] : null;

  const looksLikeSignIn =
    !hasMeals &&
    !jsonFallbackText &&
    (hasPasswordInput || SIGN_IN_TEXT_RE.test(text));

  return {
    text,
    jsonFallbackText,
    linkedMenuAssetUrl,
    looksLikeSignIn,
    hasMeals,
  };
}
