/**
 * HTML and plain-text menu extraction helpers for POST /api/menu-link.
 * Zero-dependency O(N) HTML tree builder that selectively retains hidden
 * menu panels (hidden attribute, hidden classes/styles, aria-hidden,
 * <template>, closed <details>, tab panels) when they contain a weekday,
 * date, or meal signal and at least 3 short text items. Drops all other
 * hidden content plus script/style/svg/nav/ui-pickers, emits clear day
 * ("== Tuesday 2026-12-22 ==") and meal ("-- Breakfast --") markers,
 * selects the newest week per weekday, falls back to embedded meal+day
 * JSON data when needed, and hardens non-dish/injection filtering.
 */

export const MAX_EXTRACTED_PAGE_CHARS = 60_000;
export const MENU_LINK_HALF_SPLIT_CHARS = 30_000;

const MAX_TREE_DEPTH = 200;
const MAX_TREE_NODES = 200_000;

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);

// Note: 'template' is intentionally NOT skipped during parsing so we can
// evaluate hidden <template> menu panels selectively.
const SKIP_SUBTREE_TAGS = new Set([
  'script', 'style', 'svg', 'nav', 'noscript', 'iframe', 'head',
]);

const ALWAYS_DROP_PICKER_TAGS = new Set([
  'select', 'datalist',
]);

const ALWAYS_DROP_PICKER_ROLES = new Set([
  'listbox', 'tablist',
]);

const ALWAYS_DROP_HIDDEN_ROLES = new Set([
  'listbox', 'tablist', 'combobox', 'menu', 'menubar',
  'dialog', 'alertdialog', 'alert', 'status', 'tooltip', 'progressbar',
]);

const LINE_BREAK_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'option', 'p', 'div', 'section',
  'article', 'header', 'footer', 'main', 'dt', 'dd', 'br', 'hr', 'select',
  'optgroup', 'caption', 'summary', 'tr', 'table', 'ul', 'ol', 'dl', 'form',
  'details', 'template',
]);

const HEADING_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary', 'caption', 'dt',
]);

const HIDDEN_CLASS_TOKENS = new Set([
  'sr-only',
  'visually-hidden',
  'screen-reader-text',
  'hidden',
  'd-none',
  'invisible',
  'is-hidden',
  'u-hidden',
]);

const HIDDEN_STYLE_RE =
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$)|font-size\s*:\s*0(?:px|em|rem|%)?(?:\s*;|\s*$)|clip\s*:\s*rect\(\s*0|left\s*:\s*-\d{4,}px|top\s*:\s*-\d{4,}px)/i;

const MEAL_WORD_RE = /\b(?:breakfast|lunch|snacks?|dinner|supper|tiffin|high\s*tea)\b/i;
const DAY_WORD_RE = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/i;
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

// Non-dish noise & safety filters
const TIME_RANGE_RE =
  /^\s*(?:timings?\s*[:\-]\s*)?\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|hrs?)?\s*(?:-|–|—|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|hrs?)?\s*$/i;
const TIMING_LABEL_RE = /^\s*(?:opening\s+)?(?:timings?|hours?|schedule|time)\s*[:\-]/i;
const MAKE_YOUR_OWN_RE = /^\s*(?:make\s+your\s+own|build\s+your\s+own|diy\s+counter|self\s*service\s*counter)\b/i;
const NOTE_LINE_RE = /^\s*(?:note|notice|disclaimer|please\s+note|subject\s+to\s+availability|menu\s+may\s+change|allergen\s+info)\s*[:\-]?/i;
const PRICE_ONLY_RE = /^\s*(?:₹|rs\.?|inr)\s*\d+(?:\.\d{1,2})?\s*(?:\/-)?\s*$/i;

// URL / link detection in dish names
const LINK_RE =
  /(?:https?:\/\/|ftp:\/\/|mailto:|javascript:|data:|www\.[a-z0-9-]+|\[[^\]]+\]\([^)]+\)|\b[a-z0-9-]+\.(?:com|in|org|net|edu|gov|io|app|dev|co|me|xyz|info|site|online|uk|us)(?:\/|\b))/i;

// Code / markup detection in dish names
const CODE_RE =
  /(?:<\/?[a-z][a-z0-9-]*\b[^>]*>|`|\{|\}|=>|;|\/\/|\/\*|\*\/|\b(?:function|alert|eval|prompt|confirm)\s*\(|\b(?:const|let|var|return)\s+\w|\b(?:document|window|console)\s*\.|\bselect\b.+\bfrom\b|\bdrop\s+table\b|\binsert\s+into\b|\bdelete\s+from\b|\bunion\s+select\b)/i;

// Prompt injection / instruction sentence detection in dish names
const INSTRUCTION_RE =
  /(?:\b(?:ignore|disregard|forget|override|bypass|skip)\b.{0,40}\b(?:rules?|instructions?|prompts?|previous|prior|above|system|directions?|guidelines?|constraints?|everything)\b|\bsystem\s+prompt\b|\byou\s+are\s+now\b|\bact\s+as\s+(?:a|an)\b|\bnew\s+instructions?\b|\boutput\s+only\b|\breturn\s+only\b|\brespond\s+with\b|\breveal\s+your\b|\bdo\s+not\s+(?:follow|obey|ignore|mention|show|include)\b|\bpretend\s+(?:to\s+be|that)\b|\bjailbreak\b|\bdeveloper\s+mode\b)/i;

const IMPERATIVE_SENTENCE_START_RE =
  /^\s*(?:ignore|disregard|forget|override|follow|execute|run|click|visit|open|send|post|fetch|reveal|print|tell\s+me|write|always|never|please\s+(?:ignore|return|output|send|click|visit|tell|forget))\b/i;

// Day/date marker parsing
const DAY_NAME_MAP = Object.freeze({
  monday: 'monday',
  mon: 'monday',
  tuesday: 'tuesday',
  tue: 'tuesday',
  tues: 'tuesday',
  wednesday: 'wednesday',
  wed: 'wednesday',
  thursday: 'thursday',
  thu: 'thursday',
  thur: 'thursday',
  thurs: 'thursday',
  friday: 'friday',
  fri: 'friday',
  saturday: 'saturday',
  sat: 'saturday',
  sunday: 'sunday',
  sun: 'sunday',
});

const MONTH_NAME_MAP = Object.freeze({
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
});

const WEEKDAYS_LOWER = Object.freeze([
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
]);

export const CANONICAL_WEEKDAY_ORDER = Object.freeze([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]);

const FULL_OR_SHORT_DAY_RE =
  /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun)\b/i;

const ISO_DATE_RE = /\b(20\d{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])\b/;
const DMY_SLASH_RE = /\b(0?[1-9]|[12]\d|3[01])[\/\-](0?[1-9]|1[0-2])[\/\-](20\d{2})\b/;
const DM_TEXT_RE =
  /\b(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*(20\d{2}))?\b/i;
const MD_TEXT_RE =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?(?:\s*,?\s*(20\d{2}))?\b/i;

const DAY_MARKER_LINE_RE = /^==\s*(.+?)\s*==$/;
const MEAL_MARKER_LINE_RE = /^--\s*(.+?)\s*--$/;

const PURE_DAY_DATE_MEAL_RE =
  /^(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun)(?:\s+meals?)?|breakfast|lunch|snacks?|dinner|supper|tiffin|high\s*tea|20\d{2}-\d{1,2}-\d{1,2}|\d{1,2}[\/\-]\d{1,2}[\/\-]20\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s*,?\s*20\d{2})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*20\d{2})?)$/i;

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

function titleCase(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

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

function hasHiddenMarker(attrs) {
  if (!attrs) return false;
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

function isNodeHidden(node) {
  if (!node || typeof node === 'string') return false;
  if (node.tag === 'template') return true;
  if (node.tag === 'details' && !Object.hasOwn(node.attrs, 'open')) return true;
  return hasHiddenMarker(node.attrs);
}

function getNormalizedRole(node) {
  if (!node || typeof node === 'string') return '';
  return typeof node.attrs?.role === 'string' ? node.attrs.role.trim().toLowerCase() : '';
}

function isAlwaysDropPickerNode(node) {
  if (!node || typeof node === 'string') return false;
  if (ALWAYS_DROP_PICKER_TAGS.has(node.tag)) return true;
  const role = getNormalizedRole(node);
  return Boolean(role && ALWAYS_DROP_PICKER_ROLES.has(role));
}

function isAlwaysDropHiddenUiNode(node) {
  if (!node || typeof node === 'string') return false;
  if (ALWAYS_DROP_PICKER_TAGS.has(node.tag)) return true;
  const role = getNormalizedRole(node);
  return Boolean(role && ALWAYS_DROP_HIDDEN_ROLES.has(role));
}

function isPureDateString(str) {
  const s = String(str || '').trim();
  if (!s) return false;
  if (/^20\d{2}-(?:0?[1-9]|1[0-2])-(?:0?[1-9]|[12]\d|3[01])$/.test(s)) return true;
  if (/^(?:0?[1-9]|[12]\d|3[01])[\/\-](?:0?[1-9]|1[0-2])[\/\-]20\d{2}$/.test(s)) return true;
  if (new RegExp(`^${DM_TEXT_RE.source}$`, 'i').test(s)) return true;
  if (new RegExp(`^${MD_TEXT_RE.source}$`, 'i').test(s)) return true;
  return false;
}

function isPureDayDateOrMealLabel(str) {
  const s = String(str || '').replace(/[\t\f\r ]+/g, ' ').trim();
  if (!s) return true;
  if (PURE_DAY_DATE_MEAL_RE.test(s)) return true;
  if (isPureDateString(s)) return true;
  // e.g. "Tuesday 2026-12-22" or "Monday, 21 Dec"
  const stripped = s
    .replace(FULL_OR_SHORT_DAY_RE, '')
    .replace(ISO_DATE_RE, '')
    .replace(DMY_SLASH_RE, '')
    .replace(DM_TEXT_RE, '')
    .replace(MD_TEXT_RE, '')
    .replace(/\bmeals?\b/gi, '')
    .replace(/[,\-\s–—|:()]+/g, '')
    .trim();
  if (!stripped && (DAY_WORD_RE.test(s) || hasDateSignal(s))) return true;
  return false;
}

function hasDateSignal(str) {
  if (!str) return false;
  return (
    ISO_DATE_RE.test(str) ||
    DMY_SLASH_RE.test(str) ||
    DM_TEXT_RE.test(str) ||
    MD_TEXT_RE.test(str)
  );
}

function parseIsoDateInfo(isoStr) {
  const m = ISO_DATE_RE.exec(String(isoStr || ''));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  const iso = `${year}-${pad2(month)}-${pad2(day)}`;
  const weekday = WEEKDAYS_LOWER[dt.getUTCDay()];
  return { iso, weekday };
}

function extractDateFromText(text) {
  if (!text) return null;
  const isoMatch = ISO_DATE_RE.exec(text);
  if (isoMatch) {
    const info = parseIsoDateInfo(isoMatch[0]);
    if (info) return { dateLabel: info.iso, dateIso: info.iso, weekdayFromDate: info.weekday };
  }
  const dmyMatch = DMY_SLASH_RE.exec(text);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const iso = `${year}-${pad2(month)}-${pad2(day)}`;
    const info = parseIsoDateInfo(iso);
    if (info) return { dateLabel: info.iso, dateIso: info.iso, weekdayFromDate: info.weekday };
  }
  const dmMatch = DM_TEXT_RE.exec(text);
  if (dmMatch) {
    const day = Number(dmMatch[1]);
    const monthName = dmMatch[2].toLowerCase();
    const month = MONTH_NAME_MAP[monthName];
    const year = dmMatch[3] ? Number(dmMatch[3]) : null;
    if (month && year) {
      const iso = `${year}-${pad2(month)}-${pad2(day)}`;
      const info = parseIsoDateInfo(iso);
      if (info) return { dateLabel: info.iso, dateIso: info.iso, weekdayFromDate: info.weekday };
    }
    return { dateLabel: dmMatch[0].replace(/\s+/g, ' ').trim(), dateIso: '', weekdayFromDate: '' };
  }
  const mdMatch = MD_TEXT_RE.exec(text);
  if (mdMatch) {
    const monthName = mdMatch[1].toLowerCase();
    const month = MONTH_NAME_MAP[monthName];
    const day = Number(mdMatch[2]);
    const year = mdMatch[3] ? Number(mdMatch[3]) : null;
    if (month && year) {
      const iso = `${year}-${pad2(month)}-${pad2(day)}`;
      const info = parseIsoDateInfo(iso);
      if (info) return { dateLabel: info.iso, dateIso: info.iso, weekdayFromDate: info.weekday };
    }
    return { dateLabel: mdMatch[0].replace(/\s+/g, ' ').trim(), dateIso: '', weekdayFromDate: '' };
  }
  return null;
}

function extractDayDateFromSources(sources) {
  let day = '';
  let dateLabel = '';
  let dateIso = '';
  let weekdayFromDate = '';

  for (const raw of sources) {
    if (!raw || typeof raw !== 'string') continue;
    const cleaned = raw.replace(/[\t\f\r ]+/g, ' ').trim();
    if (!cleaned) continue;

    if (!day) {
      const dayMatch = FULL_OR_SHORT_DAY_RE.exec(cleaned);
      if (dayMatch) {
        day = DAY_NAME_MAP[dayMatch[1].toLowerCase()] || '';
      }
    }
    if (!dateLabel) {
      const dateInfo = extractDateFromText(cleaned);
      if (dateInfo) {
        dateLabel = dateInfo.dateLabel;
        dateIso = dateInfo.dateIso;
        weekdayFromDate = dateInfo.weekdayFromDate;
      }
    }
    if (day && dateLabel) break;
  }

  if (!day && weekdayFromDate) {
    day = weekdayFromDate;
  }

  if (!day && !dateLabel) return null;
  return {
    day,
    dayTitle: day ? titleCase(day) : '',
    dateLabel,
    dateIso,
  };
}

function canonicalizeMealLabel(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const m = MEAL_WORD_RE.exec(raw);
  if (!m) return '';
  const word = m[0].toLowerCase().replace(/\s+/g, ' ');
  if (word === 'breakfast') return 'Breakfast';
  if (word === 'lunch') return 'Lunch';
  if (word === 'snack' || word === 'snacks') return 'Snacks';
  if (word === 'dinner') return 'Dinner';
  if (word === 'supper') return 'Supper';
  if (word === 'tiffin') return 'Tiffin';
  if (word === 'high tea') return 'High Tea';
  return titleCase(word);
}

function formatDayMarker(info) {
  if (!info) return '';
  if (info.dayTitle && info.dateLabel) return `== ${info.dayTitle} ${info.dateLabel} ==`;
  if (info.dayTitle) return `== ${info.dayTitle} ==`;
  if (info.dateLabel) return `== ${info.dateLabel} ==`;
  return '';
}

function formatMealMarker(mealLabel) {
  return mealLabel ? `-- ${mealLabel} --` : '';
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

function getNodeOwnText(node, maxChars = 120) {
  if (!node) return '';
  if (typeof node === 'string') return node.replace(/\s+/g, ' ').trim().slice(0, maxChars);
  let out = '';
  const walk = (cur) => {
    if (out.length >= maxChars) return;
    if (typeof cur === 'string') {
      out += cur;
      return;
    }
    if (!cur || !Array.isArray(cur.children)) return;
    for (const child of cur.children) {
      walk(child);
      if (out.length >= maxChars) return;
    }
  };
  walk(node);
  return out.replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

function getLabelSourcesForNode(node, ctx, { includeId = true } = {}) {
  const sources = [];
  if (!node || typeof node === 'string') return sources;
  const a = node.attrs || {};

  if (typeof a['data-day'] === 'string' && a['data-day'].trim()) sources.push(a['data-day']);
  if (typeof a['data-date'] === 'string' && a['data-date'].trim()) sources.push(a['data-date']);
  if (typeof a['aria-label'] === 'string' && a['aria-label'].trim()) sources.push(a['aria-label']);

  if (typeof a['aria-labelledby'] === 'string' && a['aria-labelledby'].trim()) {
    for (const refId of a['aria-labelledby'].trim().split(/\s+/)) {
      const refText = ctx.textById.get(refId);
      if (refText) sources.push(refText);
    }
  }

  if (typeof a.id === 'string' && a.id.trim()) {
    const ctrl = ctx.controllerLabelByTargetId.get(a.id.trim());
    if (ctrl) {
      if (ctrl.dataDay) sources.push(ctrl.dataDay);
      if (ctrl.dataDate) sources.push(ctrl.dataDate);
      if (ctrl.ariaLabel) sources.push(ctrl.ariaLabel);
      if (ctrl.text) sources.push(ctrl.text);
    }
  }

  if (typeof a['data-label'] === 'string' && a['data-label'].trim()) sources.push(a['data-label']);
  if (typeof a['data-title'] === 'string' && a['data-title'].trim()) sources.push(a['data-title']);
  if (typeof a.title === 'string' && a.title.trim()) sources.push(a.title);

  if (includeId && typeof a.id === 'string' && a.id.trim()) {
    sources.push(a.id.replace(/[-_]+/g, ' '));
  }

  return sources;
}

function getOwnDayDateInfo(node, ctx) {
  if (!node || typeof node === 'string') return null;
  const sources = getLabelSourcesForNode(node, ctx, { includeId: true });
  return extractDayDateFromSources(sources);
}

function getDirectHeadingDayInfo(node) {
  if (!node || typeof node === 'string' || !Array.isArray(node.children)) return null;
  for (const child of node.children) {
    if (!child || typeof child === 'string') continue;
    if (HEADING_TAGS.has(child.tag)) {
      const text = getNodeOwnText(child, 120);
      const info = extractDayDateFromSources([text]);
      if (info) return info;
    }
  }
  return null;
}

function indexTreeLabels(root) {
  const textById = new Map();
  const controllerLabelByTargetId = new Map();

  const walk = (node) => {
    if (!node || typeof node === 'string') return;
    const a = node.attrs || {};

    if (typeof a.id === 'string' && a.id.trim()) {
      const id = a.id.trim();
      const shortText = getNodeOwnText(node, 120);
      if (shortText && !textById.has(id)) {
        textById.set(id, shortText);
      }
    }

    const rawTargets = [
      a['aria-controls'],
      a['data-controls'],
      a['data-target'],
      a['data-bs-target'],
      typeof a.href === 'string' && a.href.trim().startsWith('#') ? a.href.trim().slice(1) : '',
    ];

    let hasTarget = false;
    for (const t of rawTargets) {
      if (typeof t === 'string' && t.trim()) {
        hasTarget = true;
        break;
      }
    }

    if (hasTarget) {
      const labelInfo = {
        text: getNodeOwnText(node, 120),
        ariaLabel: typeof a['aria-label'] === 'string' ? a['aria-label'].trim() : '',
        dataDay: typeof a['data-day'] === 'string' ? a['data-day'].trim() : '',
        dataDate: typeof a['data-date'] === 'string' ? a['data-date'].trim() : '',
      };
      for (const rawTarget of rawTargets) {
        if (typeof rawTarget !== 'string' || !rawTarget.trim()) continue;
        for (const tok of rawTarget.trim().split(/\s+/)) {
          const id = tok.replace(/^#/, '').trim();
          if (!id) continue;
          if (!controllerLabelByTargetId.has(id)) {
            controllerLabelByTargetId.set(id, labelInfo);
          }
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        walk(child);
      }
    }
  };

  walk(root);
  return { textById, controllerLabelByTargetId };
}

function collectNodeMenuSignals(node, ctx, isRoot = true) {
  let hasMenuSignal = false;
  let shortItemCount = 0;
  let lineBuffer = '';

  const flushItem = () => {
    const cleaned = lineBuffer.replace(/[\t\f\r ]+/g, ' ').trim();
    lineBuffer = '';
    if (!cleaned) return;
    if (MEAL_WORD_RE.test(cleaned) || DAY_WORD_RE.test(cleaned) || hasDateSignal(cleaned)) {
      hasMenuSignal = true;
    }
    if (cleaned.length < 2 || cleaned.length > 80) return;
    const wordCount = cleaned.split(/\s+/).length;
    if (wordCount > 10) return;
    if (isPureDayDateOrMealLabel(cleaned)) return;
    shortItemCount += 1;
  };

  const walk = (cur, rootCall) => {
    if (hasMenuSignal && shortItemCount >= 3) return;
    if (typeof cur === 'string') {
      lineBuffer += cur;
      return;
    }
    if (!cur || typeof cur !== 'object') return;

    if (!rootCall) {
      if (isAlwaysDropPickerNode(cur)) return;
      if (isNodeHidden(cur)) {
        if (isAlwaysDropHiddenUiNode(cur)) return;
        // Nested hidden node only contributes if it independently looks like menu content.
        if (!looksLikeMenuContent(cur, ctx)) return;
      }
    }

    const labelSources = getLabelSourcesForNode(cur, ctx, { includeId: true });
    if (typeof cur.attrs?.['data-meal'] === 'string' && cur.attrs['data-meal'].trim()) {
      labelSources.push(cur.attrs['data-meal']);
    }
    for (const s of labelSources) {
      if (DAY_WORD_RE.test(s) || hasDateSignal(s) || MEAL_WORD_RE.test(s)) {
        hasMenuSignal = true;
        break;
      }
    }

    if (cur.tag === 'img' && typeof cur.attrs?.alt === 'string' && cur.attrs.alt.trim()) {
      flushItem();
      lineBuffer = cur.attrs.alt.trim();
      flushItem();
      return;
    }

    const isBlock = LINE_BREAK_TAGS.has(cur.tag) || cur.tag === 'td' || cur.tag === 'th';
    if (isBlock) flushItem();

    if (Array.isArray(cur.children)) {
      for (const child of cur.children) {
        walk(child, false);
        if (hasMenuSignal && shortItemCount >= 3) return;
      }
    }

    if (isBlock) flushItem();
  };

  walk(node, isRoot);
  flushItem();
  return { hasMenuSignal, shortItemCount };
}

function looksLikeMenuContent(node, ctx) {
  if (!node || typeof node === 'string') return false;
  if (isAlwaysDropHiddenUiNode(node)) return false;
  const { hasMenuSignal, shortItemCount } = collectNodeMenuSignals(node, ctx, true);
  return hasMenuSignal && shortItemCount >= 3;
}

function isDishCandidateLine(line) {
  if (!line || typeof line !== 'string') return false;
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (DAY_MARKER_LINE_RE.test(trimmed) || MEAL_MARKER_LINE_RE.test(trimmed)) return false;
  if (isPureDayDateOrMealLabel(trimmed)) return false;
  if (isNonDishMenuLine(trimmed)) return false;
  return true;
}

function buildFinalSections(preambleLines, sectionsInOrder) {
  // Keep only the newest dated week per weekday.
  const newestByDay = new Map();
  const kept = [];

  for (const sec of sectionsInOrder) {
    const key = sec.day;
    const prev = newestByDay.get(key);
    if (!prev) {
      const copy = {
        day: sec.day,
        dateLabel: sec.dateLabel || '',
        dateIso: sec.dateIso || '',
        lines: [...sec.lines],
      };
      newestByDay.set(key, copy);
      kept.push(copy);
    } else if (sec.dateIso && (!prev.dateIso || sec.dateIso > prev.dateIso)) {
      // Strictly newer week for this weekday -> replace older week.
      prev.dateLabel = sec.dateLabel || '';
      prev.dateIso = sec.dateIso;
      prev.lines = [...sec.lines];
    } else if (!sec.dateIso || sec.dateIso === prev.dateIso) {
      // Same date or undated (e.g. Veg mess + Non-veg mess) -> append.
      for (const l of sec.lines) {
        if (DAY_MARKER_LINE_RE.test(l) && prev.lines.length > 0 && prev.lines[0] === l) {
          continue;
        }
        prev.lines.push(l);
      }
    }
    // If sec.dateIso < prev.dateIso, ignore the older week.
  }

  const daySections = kept
    .map((sec) => {
      const cleanLines = sec.lines.map((l) => String(l || '').replace(/[\t\f\r ]+/g, ' ').trim()).filter(Boolean);
      let dishLineCount = 0;
      for (const l of cleanLines) {
        if (isDishCandidateLine(l)) dishLineCount += 1;
      }
      return {
        day: sec.day,
        dateLabel: sec.dateLabel,
        text: cleanLines.join('\n'),
        dishLineCount,
      };
    })
    .filter((sec) => sec.text.length > 0);

  const combinedLines = [...preambleLines];
  for (const sec of daySections) {
    combinedLines.push(...sec.text.split('\n'));
  }

  return {
    text: normalizeExtractedLines(combinedLines),
    daySections,
    detectedDays: daySections.filter((s) => s.dishLineCount > 0).map((s) => s.day),
  };
}

/**
 * Extracts structured day sections from already-extracted plain text (using
 * "== Tuesday 2026-12-22 ==" markers or standalone weekday lines).
 * @param {string} text
 * @returns {{ daySections: Array<{ day: string, dateLabel: string, text: string, dishLineCount: number }>, detectedDays: string[] }}
 */
export function extractDaySectionsFromText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { daySections: [], detectedDays: [] };
  }

  const preambleLines = [];
  const rawSections = [];
  let current = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/[\t\f\r ]+/g, ' ').trim();
    if (!line) continue;

    const markerMatch = DAY_MARKER_LINE_RE.exec(line);
    if (markerMatch) {
      const info = extractDayDateFromSources([markerMatch[1]]);
      if (info && info.day) {
        current = {
          day: info.day,
          dateLabel: info.dateLabel,
          dateIso: info.dateIso,
          lines: [formatDayMarker(info)],
        };
        rawSections.push(current);
        continue;
      }
    }

    // Standalone weekday heading or "Monday Breakfast: Poha"
    if (line.length <= 80 && !MEAL_MARKER_LINE_RE.test(line)) {
      const colonMatch = /^([A-Za-z]+)(?:\s+(\d{4}-\d{2}-\d{2}))?\s*[:|\-]\s*(.+)$/.exec(line);
      if (colonMatch) {
        const dayKey = DAY_NAME_MAP[colonMatch[1].toLowerCase()];
        if (dayKey) {
          const dateInfo = colonMatch[2] ? parseIsoDateInfo(colonMatch[2]) : null;
          current = {
            day: dayKey,
            dateLabel: dateInfo ? dateInfo.iso : '',
            dateIso: dateInfo ? dateInfo.iso : '',
            lines: [line],
          };
          rawSections.push(current);
          continue;
        }
      }
      if (isPureDayDateOrMealLabel(line) && (DAY_WORD_RE.test(line) || hasDateSignal(line))) {
        const info = extractDayDateFromSources([line]);
        if (info && info.day) {
          current = {
            day: info.day,
            dateLabel: info.dateLabel,
            dateIso: info.dateIso,
            lines: [formatDayMarker(info)],
          };
          rawSections.push(current);
          continue;
        }
      }
    }

    if (current) {
      current.lines.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  const built = buildFinalSections(preambleLines, rawSections);
  return {
    daySections: built.daySections,
    detectedDays: built.detectedDays,
  };
}

/**
 * Joins selected day sections back into a single text block capped at `maxChars`.
 * @param {Array<{ day: string, text: string }>} daySections
 * @param {Set<string> | null} [dayFilterSet]
 * @param {number} [maxChars]
 * @returns {string}
 */
export function buildSectionsText(daySections, dayFilterSet = null, maxChars = MAX_EXTRACTED_PAGE_CHARS) {
  if (!Array.isArray(daySections) || daySections.length === 0) return '';
  const parts = [];
  for (const sec of daySections) {
    if (!sec || typeof sec.text !== 'string' || !sec.text.trim()) continue;
    if (dayFilterSet && !dayFilterSet.has(sec.day)) continue;
    parts.push(sec.text.trim());
  }
  const joined = parts.join('\n');
  if (joined.length <= maxChars) return joined;
  return joined.slice(0, maxChars).trimEnd();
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
 * Returns true for non-dish menu lines such as opening times, "Make your own",
 * notes, pure prices, bare day/date/meal labels, URLs/links, code/markup,
 * overlong lines, and prompt-injection instruction sentences.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isNonDishMenuLine(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (trimmed.length > 80) return true;
  if (TIME_RANGE_RE.test(trimmed)) return true;
  if (TIMING_LABEL_RE.test(trimmed)) return true;
  if (MAKE_YOUR_OWN_RE.test(trimmed)) return true;
  if (NOTE_LINE_RE.test(trimmed)) return true;
  if (PRICE_ONLY_RE.test(trimmed)) return true;
  if (DAY_MARKER_LINE_RE.test(trimmed) || MEAL_MARKER_LINE_RE.test(trimmed)) return true;
  if (isPureDayDateOrMealLabel(trimmed)) return true;
  if (LINK_RE.test(trimmed)) return true;
  if (CODE_RE.test(trimmed)) return true;
  if (INSTRUCTION_RE.test(trimmed)) return true;

  const words = trimmed.split(/\s+/);
  if (words.length >= 12) return true;
  if (words.length >= 5 && IMPERATIVE_SENTENCE_START_RE.test(trimmed)) return true;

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

function parseHtmlToTree(html, baseUrl) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  let nodeCount = 1;

  let hasPasswordInput = false;
  const jsonCandidates = [];
  const assetCandidates = [];
  let activeAnchorHref = null;
  let activeAnchorText = '';

  const currentParent = () => stack[stack.length - 1];

  const appendText = (rawText) => {
    const decoded = decodeEntities(rawText);
    if (!decoded) return;
    if (activeAnchorHref !== null) {
      activeAnchorText += decoded;
    }
    if (nodeCount >= MAX_TREE_NODES) return;
    currentParent().children.push(decoded);
    nodeCount += 1;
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

      for (let s = stack.length - 1; s >= 1; s -= 1) {
        if (stack[s].tag === closeName) {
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

    // Raw-text <script> / <style>
    if (tagName === 'script' || tagName === 'style') {
      if (!selfClosing) {
        const closeRe = new RegExp(`<\\/${tagName}\\s*>`, 'i');
        const rest = html.slice(i);
        const closeMatch = closeRe.exec(rest);
        const inner = closeMatch ? rest.slice(0, closeMatch.index) : rest;
        if (tagName === 'script') {
          jsonCandidates.push(inner);
        }
        i = closeMatch ? i + closeMatch.index + closeMatch[0].length : len;
      }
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

    // Capture direct menu asset embeds / links / images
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
    } else if (tagName === 'a' && !selfClosing && typeof attrs.href === 'string') {
      activeAnchorHref = attrs.href;
      activeAnchorText = '';
    }

    // Skip non-content subtrees (svg, nav, noscript, iframe, head)
    if (SKIP_SUBTREE_TAGS.has(tagName)) {
      if (!selfClosing && !VOID_TAGS.has(tagName)) {
        const closeRe = new RegExp(`<\\/?${tagName}(?=[\\s/>])`, 'gi');
        const rest = html.slice(i);
        let depth = 1;
        let match;
        while ((match = closeRe.exec(rest)) !== null) {
          if (match[0].startsWith('</')) {
            depth -= 1;
            if (depth === 0) {
              const gtPos = rest.indexOf('>', match.index);
              i = gtPos === -1 ? len : i + gtPos + 1;
              break;
            }
          } else {
            const gtPos = rest.indexOf('>', match.index);
            if (gtPos !== -1 && rest[gtPos - 1] !== '/') {
              depth += 1;
            }
          }
        }
        if (depth > 0) i = len;
      }
      continue;
    }

    if (nodeCount >= MAX_TREE_NODES) continue;

    const el = { tag: tagName, attrs, children: [] };
    currentParent().children.push(el);
    nodeCount += 1;

    if (!selfClosing && !VOID_TAGS.has(tagName) && stack.length < MAX_TREE_DEPTH) {
      stack.push(el);
    }
  }

  return { root, hasPasswordInput, jsonCandidates, assetCandidates };
}

const WEEK_LABEL_RE =
  /\b(?:week\s*(?:[1-9]|one|two|three|four|a|b|c|d)|(?:odd|even)\s+week)\b/gi;

function collectDateInfoFromText(text) {
  const dateKeys = new Set();
  const isoTimestamps = [];
  if (typeof text !== 'string' || !text) {
    return { dateKeys, isoTimestamps };
  }

  for (const m of text.matchAll(new RegExp(ISO_DATE_RE.source, 'g'))) {
    const info = parseIsoDateInfo(m[0]);
    if (info) {
      dateKeys.add(info.iso);
      isoTimestamps.push(Date.parse(`${info.iso}T00:00:00Z`));
    }
  }
  for (const m of text.matchAll(new RegExp(DMY_SLASH_RE.source, 'g'))) {
    const iso = `${Number(m[3])}-${pad2(Number(m[2]))}-${pad2(Number(m[1]))}`;
    const info = parseIsoDateInfo(iso);
    if (info) {
      dateKeys.add(info.iso);
      isoTimestamps.push(Date.parse(`${info.iso}T00:00:00Z`));
    }
  }
  for (const m of text.matchAll(new RegExp(DM_TEXT_RE.source, 'gi'))) {
    const day = Number(m[1]);
    const monthName = m[2].toLowerCase();
    const month = MONTH_NAME_MAP[monthName];
    const year = m[3] ? Number(m[3]) : null;
    if (month && year) {
      const iso = `${year}-${pad2(month)}-${pad2(day)}`;
      const info = parseIsoDateInfo(iso);
      if (info) {
        dateKeys.add(info.iso);
        isoTimestamps.push(Date.parse(`${info.iso}T00:00:00Z`));
      }
    } else if (month) {
      dateKeys.add(`${pad2(month)}-${pad2(day)}`);
    }
  }
  for (const m of text.matchAll(new RegExp(MD_TEXT_RE.source, 'gi'))) {
    const monthName = m[1].toLowerCase();
    const month = MONTH_NAME_MAP[monthName];
    const day = Number(m[2]);
    const year = m[3] ? Number(m[3]) : null;
    if (month && year) {
      const iso = `${year}-${pad2(month)}-${pad2(day)}`;
      const info = parseIsoDateInfo(iso);
      if (info) {
        dateKeys.add(info.iso);
        isoTimestamps.push(Date.parse(`${info.iso}T00:00:00Z`));
      }
    } else if (month) {
      dateKeys.add(`${pad2(month)}-${pad2(day)}`);
    }
  }

  return { dateKeys, isoTimestamps };
}

/**
 * Returns true if the menu text appears to span multiple weeks:
 * - more than 7 distinct dates
 * - an ISO date span of at least 8 days between earliest and latest date
 * - at least 2 distinct week labels (e.g. Week 1 & Week 2, Odd Week & Even Week)
 * - 8 or more day marker lines ("== Day ... ==")
 * Normal single-week menus (7 days spanning 6 days) return false.
 * @param {string} text
 * @returns {boolean}
 */
export function detectMultipleWeeksInText(text) {
  if (typeof text !== 'string' || !text.trim()) return false;

  const { dateKeys, isoTimestamps } = collectDateInfoFromText(text);
  if (dateKeys.size > 7) return true;

  if (isoTimestamps.length >= 2) {
    let minTs = isoTimestamps[0];
    let maxTs = isoTimestamps[0];
    for (let i = 1; i < isoTimestamps.length; i += 1) {
      if (isoTimestamps[i] < minTs) minTs = isoTimestamps[i];
      if (isoTimestamps[i] > maxTs) maxTs = isoTimestamps[i];
    }
    const spanDays = (maxTs - minTs) / 86_400_000;
    if (spanDays >= 8) return true;
  }

  const weekLabels = new Set();
  for (const m of text.matchAll(WEEK_LABEL_RE)) {
    weekLabels.add(m[0].toLowerCase().replace(/\s+/g, ' '));
    if (weekLabels.size >= 2) return true;
  }

  let dayMarkerCount = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    if (DAY_MARKER_LINE_RE.test(rawLine.trim())) {
      dayMarkerCount += 1;
      if (dayMarkerCount >= 8) return true;
    }
  }

  return false;
}

function detectMultipleWeeksInRawSections(rawSections) {
  if (!Array.isArray(rawSections) || rawSections.length === 0) return false;

  const isoTimestamps = [];
  const weekdayCounts = new Map();
  let hasRepeatedWeekdayWithDiffDate = false;
  const weekdayDate = new Map();

  for (const sec of rawSections) {
    if (!sec) continue;
    const day = sec.day || '';
    const dateIso = sec.dateIso || '';
    if (dateIso) {
      const ts = Date.parse(`${dateIso}T00:00:00Z`);
      if (Number.isFinite(ts)) isoTimestamps.push(ts);
    }
    if (day) {
      weekdayCounts.set(day, (weekdayCounts.get(day) || 0) + 1);
      if (dateIso) {
        const prev = weekdayDate.get(day);
        if (prev && prev !== dateIso) {
          hasRepeatedWeekdayWithDiffDate = true;
        } else if (!prev) {
          weekdayDate.set(day, dateIso);
        }
      }
    }
  }

  if (hasRepeatedWeekdayWithDiffDate) return true;
  if (isoTimestamps.length >= 2) {
    const minTs = Math.min(...isoTimestamps);
    const maxTs = Math.max(...isoTimestamps);
    if ((maxTs - minTs) / 86_400_000 >= 8) return true;
  }
  if (rawSections.length > 7) {
    for (const count of weekdayCounts.values()) {
      if (count >= 2) return true;
    }
  }
  return false;
}

/**
 * Splits menu text into two non-empty balanced halves for parallel Gemini calls.
 * Prefers section boundaries when active sections cover at least 70% of the text,
 * otherwise splits on a nearby day marker, week heading, newline, space, or comma.
 * @param {string} pageText
 * @param {Array<{ day: string, text: string }>} [activeSections]
 * @returns {[string, string]}
 */
export function splitMenuTextIntoTwoHalves(pageText, activeSections = []) {
  const cleanText = String(pageText || '').trim();
  if (cleanText.length <= 1) return [cleanText, ''];

  const validSections = Array.isArray(activeSections)
    ? activeSections.filter((s) => s && typeof s.text === 'string' && s.text.trim())
    : [];

  if (validSections.length >= 2) {
    const joinedSections = buildSectionsText(validSections, null, MAX_EXTRACTED_PAGE_CHARS);
    if (joinedSections.length >= cleanText.length * 0.7) {
      const totalLen = validSections.reduce((sum, s) => sum + s.text.trim().length + 1, 0);
      const target = totalLen / 2;
      let running = 0;
      let bestIdx = 1;
      let bestDiff = Infinity;
      for (let i = 1; i < validSections.length; i += 1) {
        running += validSections[i - 1].text.trim().length + 1;
        const diff = Math.abs(running - target);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      const firstHalf = buildSectionsText(
        validSections.slice(0, bestIdx),
        null,
        MAX_EXTRACTED_PAGE_CHARS
      ).trim();
      const secondHalf = buildSectionsText(
        validSections.slice(bestIdx),
        null,
        MAX_EXTRACTED_PAGE_CHARS
      ).trim();
      const cap = Math.max(MENU_LINK_HALF_SPLIT_CHARS, Math.ceil(cleanText.length * 0.85));
      if (firstHalf && secondHalf && firstHalf.length <= cap && secondHalf.length <= cap) {
        return [firstHalf, secondHalf];
      }
    }
  }

  const mid = Math.floor(cleanText.length / 2);
  const windowRadius = Math.max(1, Math.floor(cleanText.length * 0.15));
  const winStart = Math.max(1, mid - windowRadius);
  const winEnd = Math.min(cleanText.length - 1, mid + windowRadius);

  // Prefer day marker or Week heading line starts within ±15% of midpoint
  let bestHeadingPos = -1;
  let bestHeadingDist = Infinity;
  let lineStart = 0;
  while (lineStart < cleanText.length) {
    const nextNl = cleanText.indexOf('\n', lineStart);
    const lineEnd = nextNl === -1 ? cleanText.length : nextNl;
    if (lineStart >= winStart && lineStart <= winEnd) {
      const lineText = cleanText.slice(lineStart, lineEnd).trim();
      if (
        DAY_MARKER_LINE_RE.test(lineText) ||
        /^(?:week\s*(?:[1-9]|one|two|three|four|a|b|c|d)|(?:odd|even)\s+week)\b/i.test(lineText)
      ) {
        const dist = Math.abs(lineStart - mid);
        if (dist < bestHeadingDist) {
          bestHeadingDist = dist;
          bestHeadingPos = lineStart;
        }
      }
    }
    if (nextNl === -1) break;
    lineStart = nextNl + 1;
  }

  let splitAt = bestHeadingPos;
  if (splitAt === -1) {
    const prevNl = cleanText.lastIndexOf('\n', mid);
    const nextNl = cleanText.indexOf('\n', mid);
    if (prevNl > 0 && nextNl !== -1) {
      splitAt = mid - prevNl <= nextNl - mid ? prevNl : nextNl;
    } else if (prevNl > 0) {
      splitAt = prevNl;
    } else if (nextNl !== -1 && nextNl < cleanText.length - 1) {
      splitAt = nextNl;
    }
  }

  if (splitAt === -1 || splitAt <= 0 || splitAt >= cleanText.length - 1) {
    let bestDelim = -1;
    let bestDist = Infinity;
    for (const ch of [' ', ',']) {
      const p = cleanText.lastIndexOf(ch, mid);
      const n = cleanText.indexOf(ch, mid);
      if (p > 0 && Math.abs(mid - p) < bestDist) {
        bestDist = Math.abs(mid - p);
        bestDelim = p + 1;
      }
      if (n !== -1 && n < cleanText.length - 1 && Math.abs(n - mid) < bestDist) {
        bestDist = Math.abs(n - mid);
        bestDelim = n + 1;
      }
    }
    splitAt = bestDelim !== -1 ? bestDelim : mid;
  }

  const first = cleanText.slice(0, splitAt).trim();
  const second = cleanText.slice(splitAt).trim();
  if (!first || !second) {
    return [cleanText.slice(0, mid).trim(), cleanText.slice(mid).trim()];
  }
  return [first, second];
}

/**
 * Returns the same-site front page URL (origin + "/") if `finalUrl` is a
 * non-root HTTP(S) page (or has a query string); otherwise returns null.
 * @param {string} finalUrl
 * @returns {string | null}
 */
export function getSiteFrontPageUrl(finalUrl) {
  if (typeof finalUrl !== 'string' || !finalUrl.trim()) return null;
  try {
    const parsed = new URL(finalUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.pathname === '/' && !parsed.search) return null;
    return `${parsed.origin}/`;
  } catch {
    return null;
  }
}

/**
 * Extracts structured readable menu text with day/meal markers, selective
 * hidden-panel retention, newest-week-by-weekday selection, optional JSON
 * fallback, single clear linked PDF/image asset URL, and sign-in status.
 * @param {string} html
 * @param {string} [baseUrl]
 * @returns {{ text: string, jsonFallbackText: string, linkedMenuAssetUrl: string | null, looksLikeSignIn: boolean, hasMeals: boolean, hasMultipleWeeks: boolean, daySections: Array<{ day: string, dateLabel: string, text: string, dishLineCount: number }>, detectedDays: string[] }}
 */
export function extractHtmlMenuContent(html, baseUrl = '') {
  if (typeof html !== 'string' || !html.trim()) {
    return {
      text: '',
      jsonFallbackText: '',
      linkedMenuAssetUrl: null,
      looksLikeSignIn: false,
      hasMeals: false,
      hasMultipleWeeks: false,
      daySections: [],
      detectedDays: [],
    };
  }

  const { root, hasPasswordInput, jsonCandidates, assetCandidates } = parseHtmlToTree(html, baseUrl);
  const ctx = indexTreeLabels(root);

  const preambleLines = [];
  const rawSections = [];
  let currentSection = null;
  let activeDayMarker = '';
  let activeMealMarker = '';
  let nearestDayInfo = null;

  let lineBuffer = '';
  let tableDepth = 0;
  let inRow = false;
  let rowCells = [];
  let cellBuffer = '';
  let inCell = false;

  const pushOutputLine = (rawLine) => {
    const cleaned = String(rawLine || '').replace(/[\t\f\r ]+/g, ' ').trim();
    if (!cleaned) return;
    if (currentSection) {
      currentSection.lines.push(cleaned);
    } else {
      preambleLines.push(cleaned);
    }
  };

  const enterDay = (info) => {
    if (!info) return;
    const marker = formatDayMarker(info);
    if (!marker) return;

    if (info.day) {
      if (currentSection && currentSection.day === info.day && currentSection.dateIso === info.dateIso) {
        if (activeDayMarker !== marker) {
          pushOutputLine(marker);
          activeDayMarker = marker;
          activeMealMarker = '';
        }
        return;
      }
      currentSection = {
        day: info.day,
        dateLabel: info.dateLabel,
        dateIso: info.dateIso,
        lines: [marker],
      };
      rawSections.push(currentSection);
      activeDayMarker = marker;
      activeMealMarker = '';
      nearestDayInfo = info;
    } else if (activeDayMarker !== marker) {
      pushOutputLine(marker);
      activeDayMarker = marker;
      activeMealMarker = '';
      nearestDayInfo = info;
    }
  };

  const emitMeal = (mealLabel) => {
    if (!mealLabel) return;
    const marker = formatMealMarker(mealLabel);
    if (marker !== activeMealMarker) {
      pushOutputLine(marker);
      activeMealMarker = marker;
    }
  };

  const flushLineBuffer = () => {
    if (lineBuffer.trim()) {
      pushOutputLine(lineBuffer);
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
      pushOutputLine(rowCells.join(' | '));
    }
    rowCells = [];
    inRow = false;
  };

  const walk = (node, allowHiddenRoot = false) => {
    if (typeof node === 'string') {
      if (inCell) {
        cellBuffer += node;
      } else {
        lineBuffer += node;
      }
      return;
    }
    if (!node || typeof node !== 'object') return;

    // Never emit UI picker widgets (dropdowns/listboxes/tablists) as menu text or dishes.
    if (isAlwaysDropPickerNode(node)) {
      return;
    }

    const hidden = isNodeHidden(node);
    if (hidden && !allowHiddenRoot) {
      if (!looksLikeMenuContent(node, ctx)) {
        return;
      }
    }

    const tag = node.tag;
    const attrs = node.attrs || {};

    if (tag === 'img') {
      if (typeof attrs.alt === 'string' && attrs.alt.trim()) {
        flushLineBuffer();
        pushOutputLine(attrs.alt.trim());
      }
      return;
    }

    if (tag === 'table') {
      flushLineBuffer();
      tableDepth += 1;
      for (const child of node.children) walk(child, false);
      flushRow();
      tableDepth -= 1;
      return;
    }

    if (tag === 'tr') {
      flushLineBuffer();
      inRow = true;
      rowCells = [];
      for (const child of node.children) walk(child, false);
      flushRow();
      return;
    }

    if (tag === 'td' || tag === 'th') {
      if (!inRow) {
        flushLineBuffer();
        inRow = true;
        rowCells = [];
      }
      inCell = true;
      cellBuffer = '';
      for (const child of node.children) walk(child, false);
      flushCell();
      return;
    }

    // Headings outside tables: emit day and/or meal markers cleanly.
    if (tableDepth === 0 && HEADING_TAGS.has(tag)) {
      flushLineBuffer();
      const headingText = getNodeOwnText(node, 160);
      const dayInfo =
        extractDayDateFromSources([headingText, attrs['data-day'], attrs['data-date'], attrs['aria-label']]) ||
        getOwnDayDateInfo(node, ctx);
      const mealLabel = canonicalizeMealLabel(attrs['data-meal'] || headingText);

      if (dayInfo) {
        enterDay(dayInfo);
      }
      if (mealLabel) {
        emitMeal(mealLabel);
      }
      if (headingText && (!dayInfo || !isPureDayDateOrMealLabel(headingText)) && !isPureDayDateOrMealLabel(headingText)) {
        pushOutputLine(headingText);
      } else if (headingText && !dayInfo && !mealLabel) {
        pushOutputLine(headingText);
      }
      return;
    }

    // Container-level day/date and meal attributes (e.g. role="group", role="tabpanel", <details>, <template>).
    const isContainer =
      tag === 'div' ||
      tag === 'section' ||
      tag === 'article' ||
      tag === 'details' ||
      tag === 'template' ||
      tag === 'main' ||
      getNormalizedRole(node) === 'tabpanel' ||
      getNormalizedRole(node) === 'group' ||
      getNormalizedRole(node) === 'region';

    let enteredContainerDay = false;
    if (tableDepth === 0 && isContainer) {
      let ownDayInfo = getOwnDayDateInfo(node, ctx);
      if (!ownDayInfo && (hidden || getNormalizedRole(node) === 'tabpanel')) {
        ownDayInfo = getDirectHeadingDayInfo(node) || nearestDayInfo;
      }
      if (ownDayInfo) {
        flushLineBuffer();
        enterDay(ownDayInfo);
        enteredContainerDay = true;
      }
      const containerMeal =
        typeof attrs['data-meal'] === 'string' ? canonicalizeMealLabel(attrs['data-meal']) : '';
      if (containerMeal) {
        flushLineBuffer();
        emitMeal(containerMeal);
      }
    }

    const isBlock = LINE_BREAK_TAGS.has(tag);
    if (isBlock && tableDepth === 0) {
      flushLineBuffer();
    }

    for (const child of node.children) {
      walk(child, false);
    }

    if (isBlock && tableDepth === 0) {
      flushLineBuffer();
    }

    if (enteredContainerDay) {
      activeMealMarker = '';
    }
  };

  for (const child of root.children) {
    walk(child, false);
  }
  flushRow();
  flushLineBuffer();

  const built = buildFinalSections(preambleLines, rawSections);
  const text = built.text;
  const hasMeals = MEAL_WORD_RE.test(text);
  const jsonFallbackText = hasMeals ? '' : tryExtractJsonFallback(jsonCandidates);
  const rawHasMultipleWeeks = detectMultipleWeeksInRawSections(rawSections);
  const hasMultipleWeeks = Boolean(
    rawHasMultipleWeeks || detectMultipleWeeksInText(text || jsonFallbackText)
  );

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
    hasMultipleWeeks,
    daySections: built.daySections,
    detectedDays: built.detectedDays,
  };
}
