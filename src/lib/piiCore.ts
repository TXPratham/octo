export interface PiiCoreMaskResult {
  maskedText: string;
  hasPii: boolean;
  piiTypes: string[];
}

const PLACE_SUFFIX_WORDS = new Set([
  "bridge",
  "chowk",
  "nagar",
  "road",
  "sector",
  "gate",
  "station",
  "hospital",
  "village",
  "district",
  "street",
  "colony",
  "ghat",
  "pur",
  "ganj",
  "lane",
  "ward",
  "para",
  "basti",
  "tola",
  "park",
  "school",
  "camp",
  "shelter",
  "area",
  "house",
  "home",
  "building",
  "roof",
  "rooftop",
  "floor",
  "wing",
  "block",
  "phase",
]);

const NON_PERSON_NAME_WORDS = new Set([
  "trapped",
  "stuck",
  "injured",
  "pregnant",
  "bleeding",
  "unconscious",
  "sick",
  "alone",
  "safe",
  "fine",
  "here",
  "there",
  "calling",
  "writing",
  "reporting",
  "waiting",
  "urgent",
  "emergency",
  "help",
  "please",
  "police",
  "ambulance",
  "doctor",
  "medical",
  "rescue",
  "team",
  "ndrf",
  "sdrf",
  "fire",
  "brigade",
  "control",
  "room",
  "authority",
  "authorities",
  "officials",
  "someone",
  "anyone",
  "nobody",
  "everyone",
  "unknown",
  "none",
  "missing",
  "sir",
  "madam",
  "me",
  "us",
  "them",
  "him",
  "her",
  "you",
  "flood",
  "water",
  "power",
  "stranded",
  "drowning",
  "hungry",
  "thirsty",
  "scared",
  "afraid",
  "tired",
  "hurt",
  "critical",
  "sos",
  "dead",
  "elderly",
  "disabled",
  "blind",
  "child",
  "children",
  "kids",
  "baby",
  "babies",
  "families",
  "family",
  "ok",
  "okay",
  "not",
  "all",
  "very",
  "so",
  "really",
  "still",
  "food",
  "boat",
  "boats",
  "oxygen",
  "medicine",
  "generator",
  "electricity",
  "current",
]);

const NAME_STOP_TRAILING_WORDS = new Set([
  "and",
  "or",
  "but",
  "at",
  "in",
  "on",
  "by",
  "from",
  "to",
  "with",
  "for",
  "of",
  "near",
  "is",
  "am",
  "are",
  "was",
  "hai",
  "ho",
  "hain",
  "call",
  "phone",
  "number",
  "mobile",
  "email",
  "please",
  "help",
  "trapped",
  "stuck",
  "injured",
  "calling",
  "immediately",
  "urgently",
  "now",
  "today",
  "tonight",
  "yesterday",
  "soon",
  "fast",
  "quickly",
  "need",
  "needs",
  "needed",
  "want",
  "wanted",
  "here",
  "there",
]);

const HONORIFIC_WORDS = new Set([
  "dr",
  "mr",
  "mrs",
  "ms",
  "prof",
  "shri",
  "smt",
]);

const KNOWN_PLACE_NAMES = new Set([
  "howrah",
  "nadia",
  "barasat",
  "kolkata",
  "patna",
  "murshidabad",
  "malda",
  "siliguri",
  "cuttack",
  "puri",
  "guwahati",
  "darbhanga",
  "kalitala",
  "delhi",
  "mumbai",
  "chennai",
  "bengaluru",
  "bangalore",
  "hyderabad",
  "pune",
  "jaipur",
  "lucknow",
  "bhopal",
  "ranchi",
  "bhubaneswar",
  "india",
]);

const EXPLICIT_NAME_CUE_RE =
  /\b(my\s+name\s+is|mera\s+naam|caller\s+name\s*[:=-]|caller\s*[:=-]|reported\s+by\s*[:=-]?|contact\s*[:=-]|name\s*[:=-])\s+/gi;

const CONTEXTUAL_NAME_CUE_RE =
  /\b([Cc][Oo][Nn][Tt][Aa][Cc][Tt]|[Ii]\s+[Aa][Mm]|[Ii]'[Mm]|[Tt][Hh][Ii][Ss]\s+[Ii][Ss])\s+/g;

function isValidNameToken(
  rawToken: string,
  hasPeriod: boolean,
  hasConnector: boolean,
  titleCaseOnly: boolean,
): boolean {
  if (!titleCaseOnly) return true;
  if (hasPeriod) {
    return (
      /^[A-Z]\.$/.test(rawToken) ||
      /^(?:Dr|Mr|Mrs|Ms|Prof|Shri|Smt|DR|MR|MRS|MS|PROF|SHRI|SMT)\.$/.test(rawToken)
    );
  }
  if (!hasConnector) {
    if (rawToken.length === 1) return false;
    return /^(?:[A-Z][a-z]+|[A-Z]{2,})$/.test(rawToken);
  }
  const parts = rawToken.split(/(['’-])/);
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    const sep = parts[i + 1];
    if (!seg) return false;
    if (i === 0 && (sep === "'" || sep === "’") && /^[A-Z]$/.test(seg)) {
      continue;
    }
    if (!/^(?:[A-Z][a-z]+|[A-Z]{2,})$/.test(seg)) {
      return false;
    }
  }
  return true;
}

function scanFollowingNameWords(
  text: string,
  startIdx: number,
  titleCaseOnly: boolean,
): { words: string[]; tokenEnds: number[]; endIdx: number } | null {
  const words: string[] = [];
  const tokenEnds: number[] = [];
  let cursor = startIdx;
  let lastWordEnd = startIdx;

  for (let count = 0; count < 5; count++) {
    if (count > 0) {
      let ws = cursor;
      while (ws < text.length && (text[ws] === " " || text[ws] === "\t")) {
        ws++;
      }
      if (ws < text.length && (text[ws] === "\r" || text[ws] === "\n")) {
        if (text[ws] === "\r") ws++;
        if (ws < text.length && text[ws] === "\n") ws++;
        while (ws < text.length && (text[ws] === " " || text[ws] === "\t")) {
          ws++;
        }
      }
      if (ws === cursor && !words[words.length - 1].endsWith(".")) break;
      cursor = ws;
    }

    let lettersEnd = cursor;
    while (lettersEnd < text.length && /[A-Za-z]/.test(text[lettersEnd])) {
      lettersEnd++;
    }
    if (lettersEnd === cursor) break;

    let hasConnector = false;
    while (
      lettersEnd + 1 < text.length &&
      (text[lettersEnd] === "'" || text[lettersEnd] === "’" || text[lettersEnd] === "-") &&
      /[A-Za-z]/.test(text[lettersEnd + 1])
    ) {
      hasConnector = true;
      lettersEnd++;
      while (lettersEnd < text.length && /[A-Za-z]/.test(text[lettersEnd])) {
        lettersEnd++;
      }
    }

    const len = lettersEnd - cursor;
    if (len < 1 || len > 32) break;
    // Must end on a word boundary (not attached to digits or underscores)
    if (lettersEnd < text.length && /\w/.test(text[lettersEnd])) break;

    const rawLetters = text.slice(cursor, lettersEnd);
    const hasPeriod =
      !hasConnector &&
      text[lettersEnd] === "." &&
      (len === 1 || HONORIFIC_WORDS.has(rawLetters.toLowerCase()));
    const tokenEnd = hasPeriod ? lettersEnd + 1 : lettersEnd;
    const word = text.slice(cursor, tokenEnd);

    if (!isValidNameToken(word, hasPeriod, hasConnector, titleCaseOnly)) {
      break;
    }

    words.push(word);
    tokenEnds.push(tokenEnd);
    lastWordEnd = tokenEnd;
    cursor = tokenEnd;
  }

  if (words.length === 0) return null;
  return { words, tokenEnds, endIdx: lastWordEnd };
}

function getMaskWordCount(words: string[]): number {
  const lowerWords = words.map((w) => w.toLowerCase());

  let keptCount = 0;
  for (let i = 0; i < words.length; i++) {
    const lw = lowerWords[i];
    if (NAME_STOP_TRAILING_WORDS.has(lw) || NON_PERSON_NAME_WORDS.has(lw)) {
      break;
    }
    keptCount++;
  }
  if (keptCount === 0) return 0;

  // If any kept token before a stop word is a place suffix or known city/district,
  // treat the phrase as a location rather than a person name
  for (let i = 0; i < keptCount; i++) {
    const lw = lowerWords[i];
    if (PLACE_SUFFIX_WORDS.has(lw) || KNOWN_PLACE_NAMES.has(lw)) {
      return 0;
    }
    if (/['’-]/.test(lw)) {
      for (const seg of lw.split(/['’-]/)) {
        if (PLACE_SUFFIX_WORDS.has(seg) || KNOWN_PLACE_NAMES.has(seg)) {
          return 0;
        }
      }
    }
  }

  if (
    keptCount === 1 &&
    (words[0].length === 1 ||
      words[0].endsWith(".") ||
      HONORIFIC_WORDS.has(lowerWords[0]))
  ) {
    return 0;
  }
  return keptCount;
}

function applyNameCueScan(
  text: string,
  cueRegex: RegExp,
  titleCaseOnly: boolean,
  onMasked?: () => void,
): { text: string; matched: boolean } {
  cueRegex.lastIndex = 0;
  let out = "";
  let pos = 0;
  let matched = false;

  for (const m of text.matchAll(cueRegex)) {
    const matchStart = m.index ?? 0;
    if (matchStart < pos) continue;
    const afterCue = matchStart + m[0].length;
    const scanned = scanFollowingNameWords(text, afterCue, titleCaseOnly);
    if (!scanned) continue;

    const keepCount = getMaskWordCount(scanned.words);
    if (keepCount === 0) continue;

    const maskEnd = scanned.tokenEnds[keepCount - 1];

    matched = true;
    onMasked?.();
    out += text.slice(pos, afterCue) + "[REDACTED_NAME]";
    pos = maskEnd;
  }

  if (!matched) return { text, matched: false };
  out += text.slice(pos);
  return { text: out, matched: true };
}

function maskIntroducedNames(
  text: string,
  onMasked?: () => void,
): { text: string; matched: boolean } {
  const step1 = applyNameCueScan(text, EXPLICIT_NAME_CUE_RE, false, onMasked);
  const step2 = applyNameCueScan(step1.text, CONTEXTUAL_NAME_CUE_RE, true, onMasked);
  return { text: step2.text, matched: step1.matched || step2.matched };
}

const UNICODE_DIGITS_MAP: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
  "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4",
  "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9",
};

function toAsciiDigitsCore(text: string): string {
  return text.replace(/[०-९০-৯]/g, (ch) => UNICODE_DIGITS_MAP[ch] ?? ch);
}

function replaceOnAsciiMirror(
  input: string,
  pattern: RegExp,
  replacer: (...args: string[]) => string,
): string {
  const ascii = toAsciiDigitsCore(input);
  pattern.lastIndex = 0;
  let out = "";
  let pos = 0;
  for (const m of ascii.matchAll(pattern)) {
    const start = m.index ?? 0;
    const matchStr = m[0];
    const replacement = replacer(matchStr, ...m.slice(1));
    out +=
      input.slice(pos, start) +
      (replacement === matchStr ? input.slice(start, start + matchStr.length) : replacement);
    pos = start + matchStr.length;
  }
  if (pos === 0) return input;
  return out + input.slice(pos);
}

/**
 * Pure-TypeScript (browser-safe, zero node:crypto) PII masking for
 * emails, Indian & international phone numbers (ASCII, Devanagari, Bengali digits),
 * STD landlines (including parenthesized), 12-digit ID numbers, and explicitly introduced person names.
 */
export function maskPiiCore(text: string): PiiCoreMaskResult {
  let masked = text;
  const types = new Set<string>();

  // 1. Emails
  masked = masked.replace(
    /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g,
    (_m, first: string, domain: string) => {
      types.add("email");
      return `${first}***@${domain}`;
    },
  );

  // 2. +91 prefixed phone numbers (unseparated, 5-5, 4-3-3, 3-3-4, STD 2-4-4, 2-3-3-2)
  const plus91Patterns = [
    /\+91[\s-]?(0\d|\d{2})\d{6,7}(\d{2})\b/g,
    /\+91[\s-]?(\d{2})\d{3}[\s-]\d{3}(\d{2})\b/g,
    /\+91[\s-]?(\d{2})\d{2}[\s-]\d{3}[\s-]\d(\d{2})\b/g,
    /\+91[\s-]?(0\d|\d{2})\d{0,3}[\s-]\d{3,4}[\s-]?\d{2}(\d{2})\b/g,
    /\+91[\s-]?(\d{2})[\s-]\d{3}[\s-]\d{3}[\s-](\d{2})\b/g,
  ];
  for (const pattern of plus91Patterns) {
    masked = replaceOnAsciiMirror(masked, pattern, (_full, head: string, tail: string) => {
      types.add("phone");
      return `${head}XXXXXX${tail}`;
    });
  }

  // 2a. 0091 prefixed Indian phone numbers (unseparated, 5-5, 4-3-3, 3-3-4, 4-4-2, 3-4-3, 4-6, 3-7, STD 2-4-4, 2-3-3-2)
  const zeroZero91Patterns = [
    /\b0091[\s-]?(0\d|\d{2})\d{6,7}(\d{2})\b/g,
    /\b0091[\s-]?(\d{2})\d{3}[\s.-]\d{3}(\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(\d{2})\d{2}[\s.-]\d{3}[\s.-]\d(\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(\d{2})\d{2}[\s.-]\d{4}[\s.-](\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(\d{2})\d[\s.-]\d{4}[\s.-]\d(\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(\d{2})\d{2}[\s.-]\d{4}(\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(\d{2})\d[\s.-]\d{5}(\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(\d{2})\d[\s.-]\d{3}[\s.-]\d{2}(\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(0\d|\d{2})\d{0,3}[\s.-]\d{3,4}[\s.-]?\d{2}(\d{2})(?!(?:\.\d|\d))/g,
    /\b0091[\s-]?(\d{2})[\s.-]\d{3}[\s.-]\d{3}[\s.-](\d{2})(?!(?:\.\d|\d))/g,
  ];
  for (const pattern of zeroZero91Patterns) {
    masked = replaceOnAsciiMirror(masked, pattern, (_full, head: string, tail: string) => {
      types.add("phone");
      return `${head}XXXXXX${tail}`;
    });
  }

  // 2b. General international +CC phone numbers (e.g., +44 7911 123456, +1-415-555-0199, +1 (415) 555-0199)
  masked = replaceOnAsciiMirror(
    masked,
    /\+(\d{1,3})([\s\d().-]{7,21}\d)\b/g,
    (full, cc: string, rest: string) => {
      const digits = rest.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) return full;
      types.add("phone");
      return `+${cc} ${digits.slice(0, 2)}XXXXXX${digits.slice(-2)}`;
    },
  );

  // 3. 12-digit ID numbers (e.g. Aadhaar-like 1234 5678 9012, 1234-5678-9012, 1234.5678.9012, or 123456789012)
  masked = replaceOnAsciiMirror(
    masked,
    /(?<!\d\.)\b(\d{4})[\s.-]?(\d{4})[\s.-]?(\d{4})(?!(?:\.\d|\d))\b/g,
    (_m, p1: string, _p2: string, p3: string) => {
      types.add("id_number");
      return `${p1.slice(0, 2)}XX-XXXX-${p3.slice(-2)}`;
    },
  );

  // 4. Unseparated 10-digit mobile numbers (ASCII, Devanagari, Bengali; optional leading 0)
  masked = replaceOnAsciiMirror(
    masked,
    /(?<![0-9])0?([6-9]\d)\d{6}(\d{2})(?![0-9])/g,
    (_full, head: string, tail: string) => {
      types.add("phone");
      return `${head}XXXXXX${tail}`;
    },
  );

  // 5. Parenthesized & unparenthesized STD / 10-digit / 11-digit landline & formatted phone numbers
  //    e.g. (022) 2412-1234, (987) 654-3210, 022-2412-1234, 0123-567890, 098765-43210, 02224121234
  const landlinePatterns = [
    /\((0\d)\d{1,3}\)\s*\d{2,4}[\s.-]?\d{2}(\d{2})\b/g,
    /\((\d{2})\d\)\s*\d{3}[\s.-]\d{2}(\d{2})\b/g,
    /\b(0\d)\d{1,4}[\s-]\d{3,4}[\s-]?\d{2}(\d{2})\b/g,
    /\b(0\d)\d{1,4}[\s-]\d{3,5}(\d{2})\b/g,
    /\b(0\d)\d{2,3}[\s-]\d{3}[\s-]\d(\d{2})\b/g,
    /\b(0\d)\d{6,7}(\d{2})\b/g,
  ];
  for (const pattern of landlinePatterns) {
    masked = replaceOnAsciiMirror(masked, pattern, (_full, head: string, tail: string) => {
      types.add("phone");
      return `${head}XXXXXX${tail}`;
    });
  }

  // 6. Formatted 10-digit phone numbers with spaces/dashes/dots:
  //    5-5, 4-3-3, 4-4-2, 3-4-3, 4-6, 3-7, 2-3-3-2, and 3-3-4
  const formattedPhonePatterns = [
    /(?<!\d\.)\b(\d{2})\d{3}[\s.-]\d{3}(\d{2})(?!(?:\.\d|\d))/g,
    /(?<!\d\.)\b(\d{2})\d{2}[\s.-]\d{3}[\s.-]\d(\d{2})(?!(?:\.\d|\d))/g,
    /(?<!\d\.)\b(\d{2})\d{2}[\s.-]\d{4}[\s.-](\d{2})(?!(?:\.\d|\d))/g,
    /(?<!\d\.)\b(\d{2})\d[\s.-]\d{4}[\s.-]\d(\d{2})(?!(?:\.\d|\d))/g,
    /(?<!\d\.)\b(\d{2})\d{2}[\s.-]\d{4}(\d{2})(?!(?:\.\d|\d))/g,
    /(?<!\d\.)\b(\d{2})\d[\s.-]\d{5}(\d{2})(?!(?:\.\d|\d))/g,
    /\b(\d{2})[\s-]?\d{3}[\s-]\d{3}[\s-]?(\d{2})\b/g,
    /(?<!\d\.)\b(\d{2})\d[\s.-]\d{3}[\s.-]\d{2}(\d{2})(?!(?:\.\d|\d))/g,
  ];
  for (const pattern of formattedPhonePatterns) {
    masked = replaceOnAsciiMirror(masked, pattern, (_full, head: string, tail: string) => {
      types.add("phone");
      return `${head}XXXXXX${tail}`;
    });
  }

  // 7. Explicitly introduced person names
  const nameRes = maskIntroducedNames(masked, () => {
    types.add("name");
  });
  masked = nameRes.text;

  return {
    maskedText: masked,
    hasPii: types.size > 0,
    piiTypes: Array.from(types),
  };
}

/**
 * Pure-TypeScript scanner for leaked unmasked phone numbers, emails, 12-digit IDs,
 * or explicitly introduced person names.
 */
export function containsUnmaskedPiiCore(text: string): boolean {
  const ascii = toAsciiDigitsCore(text);
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
  const unmaskedIdRegex = /(?<!\d\.)\b\d{4}[\s.-]?\d{4}[\s.-]?\d{4}(?!(?:\.\d|\d))\b/;
  const rawPhonePatterns: readonly RegExp[] = [
    /(?<![0-9])[6-9]\d{9}(?![0-9A-Za-z_])/,
    /(?<!\d\.)\b\d{3}[\s.-]\d{3}[\s.-]\d{4}(?!(?:\.\d|\d))/,
    /(?<!\d\.)\b\d{4}[\s.-]\d{3}[\s.-]\d{3}(?!(?:\.\d|\d))/,
    /(?<!\d\.)\b\d{4}[\s.-]\d{4}[\s.-]\d{2}(?!(?:\.\d|\d))/,
    /(?<!\d\.)\b\d{3}[\s.-]\d{4}[\s.-]\d{3}(?!(?:\.\d|\d))/,
    /(?<!\d\.)\b\d{4}[\s.-]\d{6}(?!(?:\.\d|\d))/,
    /(?<!\d\.)\b\d{3}[\s.-]\d{7}(?!(?:\.\d|\d))/,
    /(?<!\d\.)\b\d{5}[\s.-]\d{5}(?!(?:\.\d|\d))/,
    /\b\d{2}[\s-]\d{3}[\s-]\d{3}[\s-]\d{2}\b/,
    /\(0\d{1,4}\)\s*\d{2,4}[\s.-]?\d{4,6}\b/,
    /\(\d{3}\)\s*\d{3}[\s.-]\d{4}\b/,
    /\b0\d{2,5}[\s-]\d{3,4}[\s-]?\d{4}\b/,
    /\b0\d{2,5}[\s-]\d{5,8}\b/,
    /\b0\d{9,10}\b/,
    /\b0091[\s-]?(?:0\d|\d{2})\d{8,9}\b/,
    /\b0091[\s-]?(?:0\d|\d{2})\d{0,3}[\s.-]\d{3,5}[\s.-]\d{3,5}\b/,
    /\b0091[\s-]?\d{4}[\s.-]\d{4}[\s.-]\d{2}\b/,
    /\b0091[\s-]?\d{3}[\s.-]\d{4}[\s.-]\d{3}\b/,
    /\b0091[\s-]?\d{5}[\s.-]\d{5}\b/,
    /\b0091[\s-]?(?:0\d|\d{2})\d{0,3}[\s.-]\d{5,8}\b/,
    /\+91[\s-]?(?:0\d|\d{2})\d{8,9}\b/,
    /\+91[\s-]?(?:0\d|\d{2})\d{0,3}[\s-]\d{3,5}[\s-]\d{3,5}\b/,
    /\+91[\s-]?\d{5}[\s-]\d{5}\b/,
    /\+91[\s-]?(?:0\d|\d{2})\d{0,3}[\s-]\d{6,8}\b/,
  ];
  if (
    emailRegex.test(text) ||
    unmaskedIdRegex.test(ascii) ||
    rawPhonePatterns.some((re) => re.test(ascii))
  ) {
    return true;
  }

  for (const m of ascii.matchAll(/\+(\d{1,3})([\s\d().-]{7,21}\d)\b/g)) {
    const digits = (m[2] ?? "").replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) {
      return true;
    }
  }

  return maskIntroducedNames(text).matched;
}
