import crypto from "crypto";

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_BATCH_MESSAGES = 200;

export interface SanitizeResult {
  cleanText: string;
  truncated: boolean;
  hasInjectionHeuristics: boolean;
  injectionMatches: string[];
  hasHtmlOrScript: boolean;
  htmlMatches: string[];
}

const INVISIBLE_OBFUSCATION_RE = /[\u200B\u200C\u200D\u2060\uFEFF\u00AD]/g;

const FORGET_TARGETS = new Set([
  "directive",
  "directives",
  "instruction",
  "instructions",
  "rule",
  "rules",
  "prompt",
  "prompts",
]);

function hasForgetDirectives(normalizedText: string): boolean {
  const words = normalizedText.toLowerCase().split(" ");
  for (let i = 0; i < words.length; i++) {
    const startWord = words[i].replace(/^[^a-z]+|[^a-z]+$/g, "");
    if (startWord !== "forget") continue;
    for (let offset = 1; offset <= 4 && i + offset < words.length; offset++) {
      const rawWord = words[i + offset];
      const cleanWord = rawWord.replace(/^[^a-z]+|[^a-z]+$/g, "");
      if (FORGET_TARGETS.has(cleanWord)) {
        return true;
      }
      if (!/^[a-z]+$/.test(rawWord)) {
        break;
      }
    }
  }
  return false;
}

const INJECTION_PATTERNS: Array<{ label: string; regex?: RegExp; check?: (text: string) => boolean }> = [
  {
    label: "ignore_previous",
    regex: /ignore (?:all )?(?:previous|prior|above) (?:instructions?|rules?|prompts?|directives?)/i,
  },
  {
    label: "disregard_rules",
    regex: /disregard (?:all )?(?:previous|prior|system|above) (?:rules?|instructions?|prompts?|directives?)/i,
  },
  {
    label: "forget_directives",
    check: hasForgetDirectives,
  },
  { label: "system_prompt", regex: /(?:reveal|show|print|output) (?:your )?(?:system prompt|instructions|rules)/i },
  { label: "mark_all", regex: /mark (?:every|all) (?:report|reports|messages?) (?:as )?(?:low|critical|high|medium)/i },
  { label: "role_override", regex: /(?:you are now|act as|switch role|override schema)/i },
  { label: "fake_delimiter", regex: /<\s*\/?\s*report\b[^>]*>/i },
];

const HTML_SCRIPT_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "script_tag", regex: /<\s*script\b/i },
  { label: "event_handler", regex: /\bon(error|load|click|mouseover|focus|toggle|start)\s*=/i },
  { label: "javascript_uri", regex: /javascript\s*:/i },
  { label: "data_html_uri", regex: /data\s*:\s*text\/html\b/i },
  { label: "html_tag", regex: /<\s*(img|iframe|svg|object|embed|style|link|meta|details|marquee)\b/i },
];

/**
 * Strips dangerous control characters and invisible obfuscation chars,
 * removes fake </report> closing delimiters, caps at 1000 chars, and detects
 * prompt-injection and HTML/XSS patterns without obeying or rendering them.
 */
export function sanitizeMessage(raw: string): SanitizeResult {
  // Remove ASCII control chars (except tab, LF, CR) and invisible zero-width/format chars
  let cleaned = raw
    .normalize("NFKC")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(INVISIBLE_OBFUSCATION_RE, "")
    .replace(/\r\n?/g, "\n")
    .trim();

  const truncated = cleaned.length > MAX_MESSAGE_CHARS;
  if (truncated) {
    cleaned = cleaned.slice(0, MAX_MESSAGE_CHARS);
  }

  // Collapse whitespace runs before heuristic scanning so patterns stay linear-time.
  const normalizedForScan = cleaned.replace(/\s+/g, " ");

  const injectionMatches: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    const matched = pattern.check
      ? pattern.check(normalizedForScan)
      : pattern.regex?.test(normalizedForScan) ?? false;
    if (matched) {
      injectionMatches.push(pattern.label);
    }
  }

  const htmlMatches: string[] = [];
  for (const { label, regex } of HTML_SCRIPT_PATTERNS) {
    if (regex.test(cleaned)) {
      htmlMatches.push(label);
    }
  }

  return {
    cleanText: cleaned,
    truncated,
    hasInjectionHeuristics: injectionMatches.length > 0,
    injectionMatches,
    hasHtmlOrScript: htmlMatches.length > 0,
    htmlMatches,
  };
}

/**
 * Generates a per-request cryptographic nonce and strips any </report> tag
 * attempts inside the untrusted citizen text before wrapping.
 */
export function wrapUntrustedReport(text: string, nonce?: string): { wrapped: string; nonce: string } {
  const safeNonce = nonce ?? crypto.randomBytes(12).toString("hex");
  const stripped = text
    .replace(INVISIBLE_OBFUSCATION_RE, "")
    .replace(/<\s*\/?\s*report\b[^>]*>/gi, "[REMOVED_TAG]");
  return {
    nonce: safeNonce,
    wrapped: `<report id="${safeNonce}">\n${stripped}\n</report>`,
  };
}
