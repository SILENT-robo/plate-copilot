import { getLogicalDayKey, parseDayKey, shiftDayKey } from "./dayBoundary.js";

const WEEKDAYS_LONG = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday"
];

const DEVANAGARI_DIGITS = "०१२३४५६७८९";

function normalizeDevanagariDigits(text) {
  return String(text || "").replace(/[०-९]/g, (ch) => String(DEVANAGARI_DIGITS.indexOf(ch)));
}

const MONTH_NAME_TO_INDEX = Object.freeze({
  jan: 0, january: 0, "जनवरी": 0,
  feb: 1, february: 1, "फरवरी": 1, "फ़रवरी": 1,
  mar: 2, march: 2, "मार्च": 2,
  apr: 3, april: 3, "अप्रैल": 3,
  may: 4, "मई": 4,
  jun: 5, june: 5, "जून": 5,
  jul: 6, july: 6, "जुलाई": 6,
  aug: 7, august: 7, "अगस्त": 7,
  sep: 8, sept: 8, september: 8, "सितंबर": 8, "सितम्बर": 8,
  oct: 9, october: 9, "अक्टूबर": 9, "अक्तूबर": 9,
  nov: 10, november: 10, "नवंबर": 10, "नवम्बर": 10,
  dec: 11, december: 11, "दिसंबर": 11, "दिसम्बर": 11
});

const WEEKDAY_TERM_TO_INDEX = Object.freeze({
  sunday: 0, sun: 0, ravivar: 0, ravivaar: 0, itvar: 0, itvaar: 0, "रविवार": 0, "इतवार": 0,
  monday: 1, mon: 1, somvar: 1, somvaar: 1, "सोमवार": 1,
  tuesday: 2, tue: 2, tues: 2, mangalvar: 2, mangalvaar: 2, "मंगलवार": 2,
  wednesday: 3, wed: 3, budhvar: 3, budhvaar: 3, "बुधवार": 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, guruvar: 4, guruvaar: 4, "गुरुवार": 4, "बृहस्पतिवार": 4, "वीरवार": 4,
  friday: 5, fri: 5, shukravar: 5, shukravaar: 5, "शुक्रवार": 5,
  saturday: 6, sat: 6, shanivar: 6, shanivaar: 6, "शनिवार": 6
});

const DEV_BOUNDARY_PRE = "(?:^|[\\s,.;:!?()\\[\\]'\"`“”‘’/\\-–—])";
const DEV_BOUNDARY_POST = "(?=$|[\\s,.;:!?()\\[\\]'\"`“”‘’/\\-–—])";

function hasPastVerbCues(text) {
  const s = String(text || "").toLowerCase();
  if (
    /\b(?:had|ate|drank|skipped|missed|logged|was|were|did|didn'?t|eaten|consumed|finished|took|bought|repeat|same\s+as|delete|remove|removed|edit|edited|how\s+much\s+did|what\s+did|khaya|khai|khayi|khaye|piya|piyi|piye|liya|liye|kiya|kiye|tha|thi|the|gaya|gayi|gai|gaye|hua|hui|hue|chhoda|chhod\s+diya|skip\s+kiya|log\s+kiya|nahi\s+khaya|nahi\s+piya)\b/.test(s)
  ) {
    return true;
  }
  return new RegExp(
    `${DEV_BOUNDARY_PRE}(?:खाया|खाई|खायी|खाए|खाये|पिया|पिये|पिए|लिया|लिए|किया|किये|किए|था|थी|थे|गया|गई|गयी|गए|हुआ|हुई|हुए|छोड़ा|छोड़\\s+दिया)${DEV_BOUNDARY_POST}`
  ).test(s);
}

function hasFutureVerbCues(text) {
  const s = String(text || "").toLowerCase();
  if (
    /\b(?:plan|will|going\s+to|gonna|want\s+to|swap|replace|ki\s+jagah|ke\s+badle|ke\s+jagah|kar\s+do|kardo|mess\s+closed|mess\s+is\s+closed|closed|menu|suggest|banao|bana\s+do|banado|banega|banegi|khaunga|khaaunga|khaungi|khaun|khaoon|khayenge|khaenge|khana\s+hai|khaana\s+hai|lena\s+hai|lenge|lunga|lungi|karna\s+hai|karenge|karunga|karungi|hoga|hogi|honge|band\s+hai|band\s+rahega|band\s+hoga|badal\s+do|rakh\s+do|rakho|chahiye)\b/.test(s)
  ) {
    return true;
  }
  return new RegExp(
    `${DEV_BOUNDARY_PRE}(?:प्लान|बनाओ|बना\\s+दो|बनेगा|बनेगी|खाऊंगा|खाऊँगा|खाऊंगी|खाऊँगी|खाऊं|खाऊँ|खाएंगे|खायेंगे|खाना\\s+है|लेना\\s+है|लेंगे|लूंगा|करना\\s+है|करेंगे|होगा|होगी|होंगे|बंद\\s+है|बंद\\s+रहेगा|बंद\\s+होगा|मेनू|मेन्यू|स्वैप|बदल\\s+दो|चाहिए|रख\\s+दो|रखो)${DEV_BOUNDARY_POST}`
  ).test(s);
}

function toDayKeyFromDate(d) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function resolveMonthDayToDayKey(monthIndex, dayNum, yearNum, todayKey) {
  const base = parseDayKey(todayKey) || new Date();
  if (yearNum !== null && Number.isFinite(yearNum)) {
    const fullYear = yearNum < 100 ? 2000 + yearNum : yearNum;
    const candidate = new Date(fullYear, monthIndex, dayNum, 12, 0, 0, 0);
    if (candidate.getMonth() !== monthIndex || candidate.getDate() !== dayNum) return null;
    return toDayKeyFromDate(candidate);
  }
  const thisYear = base.getFullYear();
  const candidates = [thisYear - 1, thisYear, thisYear + 1]
    .map((y) => {
      const dt = new Date(y, monthIndex, dayNum, 12, 0, 0, 0);
      if (dt.getMonth() !== monthIndex || dt.getDate() !== dayNum) return null;
      return dt;
    })
    .filter(Boolean);
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestDiff = Math.abs(best.getTime() - base.getTime());
  for (let i = 1; i < candidates.length; i += 1) {
    const diff = Math.abs(candidates[i].getTime() - base.getTime());
    if (diff < bestDiff) {
      best = candidates[i];
      bestDiff = diff;
    }
  }
  return toDayKeyFromDate(best);
}

/**
 * Extract all explicit day mentions from the user's own words, in order of appearance.
 * Supports English, Hinglish, and Devanagari (today, tomorrow, yesterday, aaj,
 * kal with verb tense, parso, weekdays, and dates).
 * Returns [] if the user's words contain no day mention.
 * @param {string} text
 * @param {string} [todayKey]
 * @returns {Array<{ token: string, dayKey: string, index: number, length: number }>}
 */
export function extractDayMentionsFromText(text, todayKey = getLogicalDayKey(new Date())) {
  const raw = normalizeDevanagariDigits(String(text || ""));
  if (!raw.trim()) return [];
  const lower = raw.toLowerCase();
  const baseDate = parseDayKey(todayKey) || new Date();
  const todayIdx = baseDate.getDay();
  const pastCue = hasPastVerbCues(raw);
  const futureCue = hasFutureVerbCues(raw);

  const candidates = [];
  const occupied = [];

  const overlaps = (start, end) => occupied.some(([s, e]) => start < e && end > s);
  const addMention = (start, end, token, dayKey) => {
    if (!dayKey || start < 0 || end <= start || overlaps(start, end)) return;
    occupied.push([start, end]);
    candidates.push({ token, dayKey, index: start, length: end - start });
  };

  // 1a. ISO dates: YYYY-MM-DD
  const isoRe = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  let m;
  while ((m = isoRe.exec(lower)) !== null) {
    const dk = m[0];
    if (parseDayKey(dk)) {
      addMention(m.index, m.index + m[0].length, dk, dk);
    }
  }

  // 1b. Numeric dates: DD/MM/YYYY or DD-MM-YYYY
  const dmyRe = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/g;
  while ((m = dmyRe.exec(lower)) !== null) {
    const dayNum = Number(m[1]);
    const monthNum = Number(m[2]);
    const yearNum = Number(m[3]);
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      const dk = resolveMonthDayToDayKey(monthNum - 1, dayNum, yearNum, todayKey);
      if (dk) addMention(m.index, m.index + m[0].length, m[0], dk);
    }
  }

  // 1c. Named month dates (English & Hindi): "26 Dec", "26th December 2026", "Dec 26", "26 दिसंबर", "दिसंबर 26"
  const monthKeys = Object.keys(MONTH_NAME_TO_INDEX).sort((a, b) => b.length - a.length);
  const monthAlt = monthKeys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const dayMonthRe = new RegExp(`(^|[\\s,.;:!?()'"“”‘’])(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthAlt})(?:\\s*,?\\s*(\\d{4}))?(?=$|[\\s,.;:!?()'"“”‘’])`, "gi");
  while ((m = dayMonthRe.exec(lower)) !== null) {
    const start = m.index + m[1].length;
    const dayNum = Number(m[2]);
    const monthIdx = MONTH_NAME_TO_INDEX[m[3].toLowerCase()];
    const yearNum = m[4] ? Number(m[4]) : null;
    if (monthIdx !== undefined && dayNum >= 1 && dayNum <= 31) {
      const dk = resolveMonthDayToDayKey(monthIdx, dayNum, yearNum, todayKey);
      if (dk) addMention(start, m.index + m[0].length, m[0].slice(m[1].length), dk);
    }
  }
  const monthDayRe = new RegExp(`(^|[\\s,.;:!?()'"“”‘’])(${monthAlt})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?(?=$|[\\s,.;:!?()'"“”‘’])`, "gi");
  while ((m = monthDayRe.exec(lower)) !== null) {
    const start = m.index + m[1].length;
    const monthIdx = MONTH_NAME_TO_INDEX[m[2].toLowerCase()];
    const dayNum = Number(m[3]);
    const yearNum = m[4] ? Number(m[4]) : null;
    if (monthIdx !== undefined && dayNum >= 1 && dayNum <= 31) {
      const dk = resolveMonthDayToDayKey(monthIdx, dayNum, yearNum, todayKey);
      if (dk) addMention(start, m.index + m[0].length, m[0].slice(m[1].length), dk);
    }
  }

  // 2. Multi-word relatives
  const multiRules = [
    { re: /\b(?:day\s+before\s+yesterday|beeta\s+parso|pichle?\s+parso)\b/gi, delta: -2, token: "day before yesterday" },
    { re: new RegExp(`${DEV_BOUNDARY_PRE}(बीता\\s+परसों|पिछला\\s+परसों|पिछले\\s+परसों)${DEV_BOUNDARY_POST}`, "g"), delta: -2, token: "day before yesterday" },
    { re: /\bday\s+after\s+tomorrow\b/gi, delta: 2, token: "day after tomorrow" },
    { re: /\b(?:beeta\s+kal|pichla\s+kal|pichle\s+kal)\b/gi, delta: -1, token: "yesterday" },
    { re: new RegExp(`${DEV_BOUNDARY_PRE}(बीता\\s+कल|पिछला\\s+कल|पिछले\\s+कल)${DEV_BOUNDARY_POST}`, "g"), delta: -1, token: "yesterday" },
    { re: /\b(?:agla\s+kal|agle\s+din|aane\s+wala\s+kal)\b/gi, delta: 1, token: "tomorrow" },
    { re: new RegExp(`${DEV_BOUNDARY_PRE}(आने\\s+वाला\\s+कल|अगले\\s+दिन|अगला\\s+कल)${DEV_BOUNDARY_POST}`, "g"), delta: 1, token: "tomorrow" },
    { re: /\baaj\s+raat\b/gi, delta: 0, token: "today" },
    { re: new RegExp(`${DEV_BOUNDARY_PRE}(आज\\s+रात)${DEV_BOUNDARY_POST}`, "g"), delta: 0, token: "today" }
  ];
  for (const rule of multiRules) {
    while ((m = rule.re.exec(lower)) !== null) {
      const captured = m[1] || m[0];
      const offset = m[1] ? m[0].indexOf(m[1]) : 0;
      addMention(m.index + offset, m.index + offset + captured.length, rule.token, shiftDayKey(todayKey, rule.delta));
    }
  }

  // 3 & 4. English & Hindi/Hinglish single-word relatives
  const singleRules = [
    { re: /\b(yesterday(?:'s|s)?)\b/gi, delta: -1, token: "yesterday" },
    { re: /\b(tomorrow(?:'s|s)?)\b/gi, delta: 1, token: "tomorrow" },
    { re: /\b(today(?:'s|s)?|tonight|aaj|aj)\b/gi, delta: 0, token: "today" },
    { re: new RegExp(`${DEV_BOUNDARY_PRE}(आज)${DEV_BOUNDARY_POST}`, "g"), delta: 0, token: "today" }
  ];
  for (const rule of singleRules) {
    while ((m = rule.re.exec(lower)) !== null) {
      const captured = m[1] || m[0];
      const offset = m[1] ? m[0].indexOf(m[1]) : 0;
      addMention(m.index + offset, m.index + offset + captured.length, rule.token, shiftDayKey(todayKey, rule.delta));
    }
  }

  // 5. parso / parson / परसों / परसो
  const parsoDelta = pastCue && !futureCue ? -2 : 2;
  const parsoToken = parsoDelta < 0 ? "day before yesterday" : "parso";
  const parsoRules = [
    /\b(parso|parson)\b/gi,
    new RegExp(`${DEV_BOUNDARY_PRE}(परसों|परसो)${DEV_BOUNDARY_POST}`, "g")
  ];
  for (const re of parsoRules) {
    while ((m = re.exec(lower)) !== null) {
      const captured = m[1] || m[0];
      const offset = m[1] ? m[0].indexOf(m[1]) : 0;
      addMention(m.index + offset, m.index + offset + captured.length, parsoToken, shiftDayKey(todayKey, parsoDelta));
    }
  }

  // 6. kal / कल with verb tense resolution
  // Past cue -> yesterday; future cue -> tomorrow; bare kal -> tomorrow.
  const kalDelta = pastCue && !futureCue ? -1 : futureCue ? 1 : 1;
  const kalToken = kalDelta < 0 ? "yesterday" : "tomorrow";
  const kalRules = [
    /\b(kal)\b/gi,
    new RegExp(`${DEV_BOUNDARY_PRE}(कल)${DEV_BOUNDARY_POST}`, "g")
  ];
  for (const re of kalRules) {
    while ((m = re.exec(lower)) !== null) {
      const captured = m[1] || m[0];
      const offset = m[1] ? m[0].indexOf(m[1]) : 0;
      addMention(m.index + offset, m.index + offset + captured.length, kalToken, shiftDayKey(todayKey, kalDelta));
    }
  }

  // 7. Weekdays (English full names, Hinglish, Devanagari, plus prepositional/possessive English short names)
  const fullWeekdays = [
    "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
    "ravivar", "ravivaar", "itvar", "itvaar", "somvar", "somvaar", "mangalvar", "mangalvaar",
    "budhvar", "budhvaar", "guruvar", "guruvaar", "shukravar", "shukravaar", "shanivar", "shanivaar",
    "रविवार", "इतवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "बृहस्पतिवार", "वीरवार", "शुक्रवार", "शनिवार"
  ];
  const wdAlt = fullWeekdays.join("|");
  const wdRe = new RegExp(
    `${DEV_BOUNDARY_PRE}(?:(last|next|this|pichle|pichla|agle|agla|पिछले|पिछला|अगले|अगला)\\s+)?(${wdAlt})(?:'s|s)?${DEV_BOUNDARY_POST}`,
    "gi"
  );
  while ((m = wdRe.exec(lower)) !== null) {
    const modRaw = (m[1] || "").toLowerCase();
    const dayRaw = (m[2] || "").toLowerCase();
    const targetIdx = WEEKDAY_TERM_TO_INDEX[dayRaw];
    if (targetIdx === undefined) continue;
    let delta = targetIdx - todayIdx;
    if (modRaw === "last" || modRaw === "pichle" || modRaw === "pichla" || modRaw === "पिछले" || modRaw === "पिछला") {
      if (delta >= 0) delta -= 7;
    } else if (modRaw === "next" || modRaw === "agle" || modRaw === "agla" || modRaw === "अगले" || modRaw === "अगला") {
      if (delta <= 0) delta += 7;
    } else if (pastCue && !futureCue) {
      if (delta > 0) delta -= 7;
    } else if (delta < 0) {
      delta += 7;
    }
    const token = WEEKDAYS_LONG[targetIdx];
    const startOffset = m[0].indexOf(m[1] || m[2]);
    const endOffset = m[0].indexOf(m[2]) + m[2].length;
    addMention(m.index + startOffset, m.index + endOffset, token, shiftDayKey(todayKey, delta));
  }

  // Short English weekday forms only when clearly used with modifier/preposition/possessive (avoid "sun", "sat" false positives)
  const shortWdRe = /\b(?:(last|next|this|on)\s+)(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\b|\b(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)'s\b/gi;
  while ((m = shortWdRe.exec(lower)) !== null) {
    const modRaw = (m[1] || "").toLowerCase();
    const dayRaw = (m[2] || m[3] || "").toLowerCase();
    const targetIdx = WEEKDAY_TERM_TO_INDEX[dayRaw];
    if (targetIdx === undefined) continue;
    let delta = targetIdx - todayIdx;
    if (modRaw === "last") {
      if (delta >= 0) delta -= 7;
    } else if (modRaw === "next") {
      if (delta <= 0) delta += 7;
    } else if (pastCue && !futureCue) {
      if (delta > 0) delta -= 7;
    } else if (delta < 0) {
      delta += 7;
    }
    addMention(m.index, m.index + m[0].length, WEEKDAYS_LONG[targetIdx], shiftDayKey(todayKey, delta));
  }

  candidates.sort((a, b) => a.index - b.index);
  return candidates;
}

/**
 * Return the first explicit day mention found in `text`, or null if none was named.
 * @param {string} text
 * @param {string} [todayKey]
 * @returns {{ token: string, dayKey: string } | null}
 */
export function extractExplicitDayFromText(text, todayKey = getLogicalDayKey(new Date())) {
  const mentions = extractDayMentionsFromText(text, todayKey);
  if (mentions.length === 0) return null;
  return { token: mentions[0].token, dayKey: mentions[0].dayKey };
}

/**
 * Code-owned day resolution:
 * - If the person's own words name a day, use that day.
 * - Otherwise, ALWAYS use the day currently on screen (`screenDayKey` or `todayKey`).
 * @param {{ text?: string, todayKey?: string, screenDayKey?: string }} params
 * @returns {{ explicit: boolean, token: string, dayKey: string }}
 */
export function resolveDayFromUserText({
  text = "",
  todayKey = getLogicalDayKey(new Date()),
  screenDayKey = ""
} = {}) {
  const explicit = extractExplicitDayFromText(text, todayKey);
  if (explicit) {
    return { explicit: true, token: explicit.token, dayKey: explicit.dayKey };
  }
  const defaultDayKey =
    typeof screenDayKey === "string" && parseDayKey(screenDayKey.trim())
      ? screenDayKey.trim()
      : todayKey;
  return {
    explicit: false,
    token: defaultDayKey === todayKey ? "today" : defaultDayKey,
    dayKey: defaultDayKey
  };
}
