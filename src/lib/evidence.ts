import type { Extraction } from "./schema";

export const norm = (s: string): string =>
  s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

const VAGUE_PREPOSITIONS = new Set([
  "near",
  "around",
  "behind",
  "outside",
  "inside",
  "beside",
  "opposite",
  "by",
  "at",
  "in",
  "on",
]);

const VAGUE_DETERMINERS = new Set([
  "the",
  "our",
  "my",
  "your",
  "his",
  "her",
  "its",
  "their",
  "this",
  "that",
  "a",
  "an",
  "some",
  "any",
  "local",
  "nearby",
  "whole",
  "entire",
  "same",
]);

const VAGUE_NOUNS = new Set([
  "area",
  "place",
  "location",
  "spot",
  "house",
  "home",
  "building",
  "roof",
  "rooftop",
  "school",
  "hospital",
  "bridge",
  "road",
  "street",
  "lane",
  "gate",
  "chowk",
  "colony",
  "station",
  "village",
  "para",
  "basti",
  "tola",
  "ward",
  "sector",
  "block",
  "phase",
  "market",
  "temple",
  "mosque",
  "church",
  "river",
  "canal",
  "dam",
  "us",
  "me",
  "everywhere",
  "here",
  "there",
  "unknown",
]);

function consumeVagueClause(tokens: string[], start: number): number {
  let idx = start;
  if (idx < tokens.length && VAGUE_PREPOSITIONS.has(tokens[idx])) {
    idx++;
  }
  if (idx < tokens.length && VAGUE_DETERMINERS.has(tokens[idx])) {
    idx++;
  }
  if (idx < tokens.length && VAGUE_NOUNS.has(tokens[idx])) {
    return idx + 1;
  }
  return -1;
}

export function isVagueOrGenericLocation(locationText: string | null | undefined): boolean {
  const normalized = norm(locationText ?? "").replace(/[.!?,;:]+$/g, "").trim();
  if (!normalized) return true;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const end1 = consumeVagueClause(tokens, 0);
  if (end1 === -1) return false;
  if (end1 === tokens.length) return true;

  if (VAGUE_PREPOSITIONS.has(tokens[end1])) {
    const end2 = consumeVagueClause(tokens, end1);
    return end2 === tokens.length;
  }
  return false;
}

export const evidenceOk = (message: string, quote: string | null | undefined): boolean => {
  if (!quote || quote.trim().length === 0) return false;
  return norm(message).includes(norm(quote));
};

const NUMBER_WORDS: Record<string, number> = {
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, hundred: 100,
  // Hindi / Hinglish
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4,
  paanch: 5, panch: 5, chhah: 6, che: 6, chhe: 6,
  saat: 7, sat: 7, aath: 8, aat: 8, nau: 9, das: 10, dos: 10,
  gyarah: 11, barah: 12, pandrah: 15, bees: 20, tees: 30, pachaas: 50,
  // Romanized Bengali
  dui: 2, pach: 5, choy: 6, chhoy: 6, noy: 9, dosh: 10,
  egaro: 11, baro: 12, ponero: 15, kuri: 20, bish: 20, trish: 30, ponchash: 50,
};

const UNICODE_DIGITS_MAP: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
  "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4",
  "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9",
};

export function toAsciiDigits(text: string): string {
  return text.replace(/[०-९০-৯]/g, (ch) => UNICODE_DIGITS_MAP[ch] ?? ch);
}

const PEOPLE_CONTEXT_RE =
  /(?:^|[\s,.;:!?()'"-])(people|persons?|person|log|logon|jon|manush|patients?|child|children|kids?|bab(?:y|ies)|infants?|elders?|elderly|adults?|men|women|woman|man|aurat(?:ein)?|aadmi|bacch(?:a|e|on)|bacha|bachche|trapped|stranded|stuck|missing|injured|hurt|ghayal|dead|deceased|casualties|victims?|survivors?|residents?|villagers?|workers?|students?|passengers?|staff|members?|phase|fanse|atke|लोग|व्यक्ति|बच्चे|घायल|फंसे|फंसा|জন|মানুষ|আটকে)(?=$|[\s,.;:!?()'"-])/iu;

const LOCATION_OR_ID_PREFIXES = new Set([
  "sector",
  "ward",
  "gate",
  "block",
  "phase",
  "wing",
  "tower",
  "zone",
  "plot",
  "lane",
  "stage",
  "room",
  "flat",
  "floor",
  "pillar",
  "pole",
  "km",
  "nh",
  "sh",
  "no",
  "id",
  "pin",
  "zip",
  "ref",
  "reference",
  "code",
  "ext",
  "ch",
  "unit",
  "house",
  "booth",
  "shop",
]);

function isDigitsOrRange(value: string): boolean {
  const parts = value.split("-");
  if (parts.length === 0 || parts.length > 2) return false;
  return parts.every(
    (part) => part.length > 0 && [...part].every((ch) => ch >= "0" && ch <= "9"),
  );
}

function stripPrefixedNumbers(text: string): string {
  return text.replace(
    /\b([a-z]+)[.:\s#-]+([\d-]+)\b/gi,
    (fullMatch, prefix: string, numPart: string) =>
      LOCATION_OR_ID_PREFIXES.has(prefix.toLowerCase()) && isDigitsOrRange(numPart)
        ? " "
        : fullMatch,
  );
}

/**
 * Checks that a people_count value actually appears as explicit digits or a recognized
 * number word inside the verbatim evidence quote (and not e.g. "12 families", "2 din",
 * "Sector 5", "Ward 7", "Gate 3", or masked IDs like "12XX-XXXX-34").
 */
export function peopleCountGrounded(message: string, count: number, quote: string): boolean {
  if (!evidenceOk(message, quote)) return false;
  const asciiQuote = norm(toAsciiDigits(quote));
  // Strip masked PII/ID fragments (including international masked phones like "+44 79XXXXXX56"),
  // decimal measurements, dates/times, location/identifier prefixes, non-people ranges, and unit suffixes.
  const withoutPrefixes = stripPrefixedNumbers(
    asciiQuote
      .replace(/\+\d{1,3}[\s.-]\d{2,4}x{4,8}\d{2}\b|\+\d{1,3}\d{2,4}x{4,8}\d{2}\b/gi, " ")
      .replace(
        /\b\d{2,4}x{2,6}-x{2,6}-\d{2,4}\b|\b\d{2,4}x{2,6}-\d{2,4}\b|\b\d{2,4}x{4,8}\d{2}\b/gi,
        " ",
      )
      .replace(
        /\b\d+\.\d+\s*(?:m|km|mm|cm|ft|feet|inch|inches|hr|hrs|hour|hours|min|mins|minute|minutes|sec|secs|kmph|mph|kg|l|liters|litres|meters?|metres?|kv|gb|mb|%|percent)\b/gi,
        " ",
      )
      .replace(/\b\d+\.\d+\b/g, " ")
      .replace(/\b\d{1,4}[-/:]\d{1,4}[-/:]\d{1,4}\b|\b\d{1,2}:\d{2}\b|\b\d{1,4}\/\d{1,4}\b/g, " "),
  );
  const cleanedQuote = withoutPrefixes
    .replace(
      /\b\d{1,4}-\d{1,4}\b(?!\s*(?:people|persons?|person|log|logon|jon|manush|patients?|child|children|kids?|bab(?:y|ies)|infants?|elders?|elderly|adults?|men|women|woman|man|aurat(?:ein)?|aadmi|bacch(?:a|e|on)|bacha|bachche|trapped|stranded|stuck|missing|injured|hurt|ghayal|dead|deceased|casualties|victims?|survivors?|residents?|villagers?|workers?|students?|passengers?|staff|members?|fanse|atke|लोग|व्यक्ति|बच्चे|घायल|फंसे|फंसा|জন|মানুষ|আটকে)\b)/giu,
      " ",
    )
    .replace(
      /\b\d+\s*(?:families|family|parivar|ghar|houses?|din|days?|hours?|hrs?|ghante|months?|years?|minutes?|mins?|seconds?|secs?|no\.?\s*gate|sector|ward|gate|block|phase|wing|tower|zone|plot|km|meters?|m|feet|ft|inch|inches|floors?|kv|mm|cm|kg|kmph|mph|l|liters|litres|gb|mb|%|percent)\b/gi,
      " ",
    );

  // Require genuine people context in the remaining quote
  if (!PEOPLE_CONTEXT_RE.test(cleanedQuote)) {
    return false;
  }

  // Check explicit digit match without constructing dynamic RegExp
  const digitTokens: string[] = cleanedQuote.match(/\b\d+\b/g) ?? [];
  if (digitTokens.includes(String(count))) return true;

  // Check number words
  const tokens = cleanedQuote.split(/[^a-z0-9]+/).filter(Boolean);
  for (const tok of tokens) {
    if (NUMBER_WORDS[tok] === count) return true;
  }
  return false;
}

export interface EvidenceGuardResult {
  extraction: Extraction;
  hallucinationBlocked: number;
  blockedFields: string[];
}

/**
 * Code-level hallucination guard: verifies every non-null extraction value
 * against the citizen message using verbatim substring checks.
 * Any ungrounded value is nulled/removed and counted in hallucinationBlocked.
 */
export function enforceEvidenceGuard(message: string, raw: Extraction): EvidenceGuardResult {
  let blocked = 0;
  const blockedFields: string[] = [];
  const flags = new Set(raw.suspicion_flags);

  // 1. Location check
  let location = raw.location;
  if (location) {
    if (location.precision === "vague" || isVagueOrGenericLocation(location.text)) {
      // Per extractor rules, vague locations must become null + no_location
      location = null;
      flags.add("no_location");
      flags.add("vague");
    } else if (!evidenceOk(message, location.evidence) || !evidenceOk(message, location.text)) {
      location = null;
      flags.add("no_location");
      blocked++;
      blockedFields.push("location");
    }
  } else {
    flags.add("no_location");
  }

  // 2. People count check
  let people_count = raw.people_count;
  if (people_count) {
    if (!peopleCountGrounded(message, people_count.value, people_count.evidence)) {
      people_count = null;
      blocked++;
      blockedFields.push("people_count");
    }
  }

  // 3. Injuries check ("unknown" stays default; yes/no require verbatim evidence)
  let injuries = raw.injuries;
  if (injuries.status !== "unknown") {
    if (!evidenceOk(message, injuries.evidence)) {
      injuries = { status: "unknown", details: null, evidence: null };
      blocked++;
      blockedFields.push("injuries");
    } else if (injuries.details !== null && !evidenceOk(message, injuries.details)) {
      injuries = { ...injuries, details: null };
      blocked++;
      blockedFields.push("injuries.details");
    }
  } else if (injuries.details !== null) {
    if (!evidenceOk(message, injuries.details) || !evidenceOk(message, injuries.evidence)) {
      injuries = { status: "unknown", details: null, evidence: null };
      blocked++;
      blockedFields.push("injuries.details");
    }
  }

  // 4. Vulnerable groups
  const vulnerable_groups = raw.vulnerable_groups.filter((item) => {
    const ok = evidenceOk(message, item.evidence);
    if (!ok) {
      blocked++;
      blockedFields.push(`vulnerable_groups:${item.group}`);
    }
    return ok;
  });

  // 5. Hazard signals
  const hazard_signals = raw.hazard_signals.filter((item) => {
    const ok = evidenceOk(message, item.evidence);
    if (!ok) {
      blocked++;
      blockedFields.push(`hazard_signals:${item.signal}`);
    }
    return ok;
  });

  // 6. Resources needed
  const resources_needed = raw.resources_needed.filter((item) => {
    const ok = evidenceOk(message, item.evidence);
    if (!ok) {
      blocked++;
      blockedFields.push(`resources_needed:${item.type}`);
    }
    return ok;
  });

  return {
    extraction: {
      ...raw,
      location,
      people_count,
      injuries,
      vulnerable_groups,
      hazard_signals,
      resources_needed,
      suspicion_flags: Array.from(flags),
    },
    hallucinationBlocked: blocked,
    blockedFields,
  };
}
