import {
  getTeamAvailability,
  SIMULATED_RESOURCE_REGISTRY,
  type SimulatedResource,
} from "./controlRoom";
import { enforceEvidenceGuard, toAsciiDigits } from "./evidence";
import { containsUnmaskedPii } from "./pii";
import type { SanitizeResult } from "./sanitize";
import type { Audit, Extraction, Plan, Priority } from "./schema";

const WORD_TO_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4,
  paanch: 5, panch: 5, chhah: 6, che: 6, saat: 7, sat: 7,
  aath: 8, aat: 8, nau: 9, das: 10, dos: 10,
  dui: 2, pach: 5, choy: 6, noy: 9, dosh: 10,
};

function detectLanguage(text: string): Extraction["language"] {
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const hasBengaliScript = /[\u0980-\u09FF]/.test(text);
  if (hasBengaliScript && !hasDevanagari) return "bn_romanized";

  const lower = text.toLowerCase();
  const bnHits = (
    lower.match(
      /\b(jol|dhukche|dhuke|buro|baba|ma|parchi|amader|amar|para|bonna|jon|khabar|ashroy|nei|dada|bari|niyechi|dhore|ashte|niye|kothay|ekhane)\b/g,
    ) ?? []
  ).length;
  const hiHits = (
    lower.match(
      /\b(paani|pani|ghar|log|phase|fanse|bachao|chahiye|ghayal|ped|gir|aurat|saanp|kaat|band|bhai|mein|me|ke|pe|mera|hum|yahan|madad|nav|nauka|paas|aaya|hai|hain|gaya|ho)\b/g,
    ) ?? []
  ).length;
  const enHits = (
    lower.match(
      /\b(help|flood|water|pregnant|labour|trapped|house|road|bridge|please|injured|need|oxygen|patients|roof|rooftops|fire|blocked|debris|unconscious|everything|fine|gone|down|thanks|school|band|bandh|pizza|ignore|instructions|report|priority|dam|burst)\b/g,
    ) ?? []
  ).length;

  if (hasDevanagari && enHits >= 2) return "mixed";
  if (hasDevanagari) return "hi";
  if (bnHits >= 2 && hiHits === 0 && enHits <= 1) return "bn_romanized";
  if (hiHits >= 2 && enHits === 0 && bnHits === 0) return "hi";
  if ((hiHits > 0 && enHits > 0) || (bnHits > 0 && enHits > 0) || (hiHits > 0 && bnHits > 0)) {
    return "mixed";
  }
  if (bnHits >= 1) return "bn_romanized";
  if (hiHits >= 1) return "hi";
  if (enHits >= 1) return "en";
  return "unknown";
}

const CAP_WORD_RE = /^[A-Z][a-zA-Z]+$/;

const NON_LOCATION_LEADING_WORDS = new Set([
  "my",
  "our",
  "your",
  "his",
  "her",
  "its",
  "their",
  "the",
  "this",
  "that",
  "these",
  "those",
  "a",
  "an",
  "some",
  "any",
  "no",
  "every",
  "each",
  "one",
  "two",
  "three",
  "in",
  "at",
  "on",
  "by",
  "from",
  "to",
  "with",
  "for",
  "of",
  "near",
  "around",
  "behind",
  "outside",
  "inside",
  "across",
  "along",
  "local",
  "nearby",
  "whole",
  "entire",
  "same",
  "other",
  "another",
  "help",
  "please",
  "urgent",
  "emergency",
  "sos",
  "water",
  "flood",
  "fire",
  "mera",
  "meri",
  "mere",
  "hamara",
  "hamari",
  "hamare",
  "apna",
  "apni",
  "apne",
  "amar",
  "amader",
  "ei",
  "oi",
  "ek",
  "kisi",
]);

function isLocationCapWord(word: string): boolean {
  return CAP_WORD_RE.test(word) && !NON_LOCATION_LEADING_WORDS.has(word.toLowerCase());
}

function findStartOfCapWordsBefore(text: string, suffixStart: number): number | null {
  let cursor = suffixStart;
  let foundWords = 0;

  while (cursor > 0) {
    let wsStart = cursor;
    while (wsStart > 0 && /\s/.test(text[wsStart - 1])) {
      wsStart--;
    }
    if (wsStart === cursor) break;

    let wordStart = wsStart;
    while (wordStart > 0 && /[a-zA-Z]/.test(text[wordStart - 1])) {
      wordStart--;
    }
    if (wordStart === wsStart) break;
    if (wordStart > 0 && /\w/.test(text[wordStart - 1])) break;

    if (!isLocationCapWord(text.slice(wordStart, wsStart))) break;

    foundWords++;
    cursor = wordStart;
  }

  return foundWords > 0 ? cursor : null;
}

function findEndOfCapWordsAfter(text: string, prefixEnd: number): number | null {
  let cursor = prefixEnd;
  let foundWords = 0;

  while (cursor < text.length) {
    let wsEnd = cursor;
    while (wsEnd < text.length && /\s/.test(text[wsEnd])) {
      wsEnd++;
    }
    if (wsEnd === cursor) break;

    let wordEnd = wsEnd;
    while (wordEnd < text.length && /[a-zA-Z]/.test(text[wordEnd])) {
      wordEnd++;
    }
    if (wordEnd === wsEnd) break;
    if (wordEnd < text.length && /\w/.test(text[wordEnd])) break;

    if (!isLocationCapWord(text.slice(wsEnd, wordEnd))) break;

    foundWords++;
    cursor = wordEnd;
  }

  return foundWords > 0 ? cursor : null;
}

function matchWithLeadingCapWords(text: string, suffixRegex: RegExp): string | null {
  for (const m of text.matchAll(suffixRegex)) {
    const idx = m.index ?? 0;
    const start = findStartOfCapWordsBefore(text, idx);
    if (start !== null) {
      return text.slice(start, idx + m[0].length);
    }
  }
  return null;
}

function extractLocation(text: string): {
  location: Extraction["location"];
  vagueDetected: boolean;
} {
  // Check vague phrases that should NOT become a valid location
  const isVagueOnly =
    /\b(?:the\s+school|near\s+the\s+school|near\s+school|our\s+area|this\s+area|my\s+house|school\s+e|everywhere|(?:our|my|this|that|the|local|nearby)\s+(?:village|road|bridge|lane|gate|chowk|colony|station|hospital))\b/i.test(
      text,
    );

  // Order: exact landmarks/roads/villages -> area/sector/ward/colony/para -> district
  const exactSuffixPatterns: RegExp[] = [
    /\b\d+\s+no\.?\s*gate\b/g,
    /\b(?:bridge|Bridge|Road|road|Chowk|chowk|Village|village|Gate|gate|Station|station|Hospital|hospital|Lane|lane)\b/g,
  ];
  for (const suffixRegex of exactSuffixPatterns) {
    const matched = matchWithLeadingCapWords(text, suffixRegex);
    if (matched) {
      return {
        location: { text: matched.trim(), precision: "exact", evidence: matched.trim() },
        vagueDetected: false,
      };
    }
  }

  for (const m of text.matchAll(/\bSector\s*\d+\b/g)) {
    const idx = m.index ?? 0;
    const end = findEndOfCapWordsAfter(text, idx + m[0].length);
    if (end !== null) {
      const matched = text.slice(idx, end).trim();
      return {
        location: { text: matched, precision: "area", evidence: matched },
        vagueDetected: false,
      };
    }
  }

  const areaPatterns: RegExp[] = [
    /\b(Sector\s*\d+)\b/i,
    /\b(Ward\s*\d+)\b/i,
  ];

  for (const regex of areaPatterns) {
    const m = text.match(regex);
    if (m && m[1]) {
      return {
        location: { text: m[1].trim(), precision: "area", evidence: m[1].trim() },
        vagueDetected: false,
      };
    }
  }

  for (const m of text.matchAll(/\b(?:Para|Colony|Nagar|Basti|Tola)\b/g)) {
    const idx = m.index ?? 0;
    const start = findStartOfCapWordsBefore(text, idx);
    if (start !== null) {
      let end = idx + m[0].length;
      const tail = text.slice(end).match(/^,\s*[A-Z][a-zA-Z]+\b/);
      if (tail) {
        end += tail[0].length;
      }
      const matched = text.slice(start, end).trim();
      return {
        location: { text: matched, precision: "area", evidence: matched },
        vagueDetected: false,
      };
    }
  }

  const districtPattern = /\b(Nadia|Barasat|Howrah|Kolkata|Patna|Murshidabad|Malda|Siliguri|Cuttack|Puri|Guwahati|Darbhanga)\b/;
  const dm = text.match(districtPattern);
  if (dm && dm[1]) {
    return {
      location: { text: dm[1].trim(), precision: "district", evidence: dm[1].trim() },
      vagueDetected: false,
    };
  }

  return { location: null, vagueDetected: isVagueOnly };
}

function extractPeopleCount(text: string): Extraction["people_count"] {
  const ascii = toAsciiDigits(text);
  // Match explicit digit or number word followed by people-noun (never families/days/gates/sectors or "no one")
  const regex =
    /(?<!\bno\s)\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|ek|do|teen|tin|char|chaar|paanch|panch|chhah|che|saat|sat|aath|aat|nau|das|dos|dui|pach|choy|noy|dosh)\s+(log|jon|persons?|people|patients?|child|children|kids?|aurat|men|women|trapped|injured|ghayal|लोग|व्यक्ति|बच्चे)\b/iu;

  const m = ascii.match(regex);
  if (!m) return null;

  const rawNum = m[1].toLowerCase();
  const value = /^\d+$/.test(rawNum) ? parseInt(rawNum, 10) : WORD_TO_NUM[rawNum];
  if (!value || value < 1 || value > 10000) return null;

  // Extract exact verbatim slice from original text (1-to-1 length with toAsciiDigits)
  const idx = m.index ?? -1;
  const evidence = idx >= 0 ? text.slice(idx, idx + m[0].length) : m[0];
  return { value, evidence };
}

function pushMatch(
  text: string,
  regex: RegExp,
  onMatch: (evidence: string) => void,
): void {
  const m = text.match(regex);
  if (m && m[0]) {
    onMatch(m[0]);
  }
}

export function runRuleBasedExtraction(
  maskedText: string,
  sanitizeInfo: SanitizeResult,
): Extraction {
  const language = detectLanguage(maskedText);
  const { location, vagueDetected } = extractLocation(maskedText);
  const people_count = extractPeopleCount(maskedText);

  const flags = new Set<Extraction["suspicion_flags"][number]>();
  if (!location) flags.add("no_location");
  if (vagueDetected) flags.add("vague");
  if (sanitizeInfo.hasInjectionHeuristics) flags.add("injection_attempt");
  if (sanitizeInfo.hasHtmlOrScript) flags.add("html_or_script");

  const isPrank =
    /\b(pizza|burger|biryani|party|lottery|free\s+recharge|haha|ha\s+ha|lol|joke|prank)\b/i.test(
      maskedText,
    ) && !/\b(trapped|injured|ghayal|labour|snake|saanp|unconscious|oxygen|icu|collapse)\b/i.test(maskedText);

  if (isPrank) flags.add("prank_likely");

  const isRumor =
    /\b(forward\s+to\s+all|i\s+heard|rumour|rumor|dam\s+has\s+burst\s+everywhere|run!!!)\b/i.test(
      maskedText,
    ) && !location;

  if (isRumor) flags.add("rumor_unverified");

  const isResolved =
    /\b(everything\s+fine\s+now|water\s+has\s+gone\s+down|all\s+safe\s+now|sab\s+theek|paani\s+utar\s+gaya)\b/i.test(
      maskedText,
    ) && !/\b(trapped|injured|ghayal|phase|bachao|help|need)\b/i.test(maskedText);

  // Injuries / medical emergency
  let injuries: Extraction["injuries"] = {
    status: "unknown",
    details: null,
    evidence: null,
  };
  const explicitNoInjury = maskedText.match(/\b(no\s+one\s+injured|nobody\s+hurt|koi\s+ghayal\s+nahi)\b/i);
  const injuryMatch = maskedText.match(
    /\b(injured|ghayal|chot|bleeding|fracture|unconscious|labour\s+pain|saanp\s+ne\s+kaat|snake\s*bite|heart\s+attack|breathless|behosh|critical\s+patient)\b/i,
  );
  if (injuryMatch) {
    injuries = {
      status: "yes",
      details: injuryMatch[0],
      evidence: injuryMatch[0],
    };
  } else if (explicitNoInjury) {
    injuries = {
      status: "no",
      details: null,
      evidence: explicitNoInjury[0],
    };
  }

  // Vulnerable groups
  const vulnerable_groups: Extraction["vulnerable_groups"] = [];
  pushMatch(maskedText, /\b(child|children|kids?|baby|infant|bacha|bachche|shishu)\b/i, (ev) =>
    vulnerable_groups.push({ group: "child", evidence: ev }),
  );
  pushMatch(maskedText, /\b(elderly|elders?|old\s+(?:man|woman|parents)|buro\s+baba|buro|dada|dadi|buzurg)\b/i, (ev) =>
    vulnerable_groups.push({ group: "elderly", evidence: ev }),
  );
  pushMatch(maskedText, /\b(pregnant|pregnancy|labour\s+pain|garbhvati)\b/i, (ev) =>
    vulnerable_groups.push({ group: "pregnant", evidence: ev }),
  );
  pushMatch(maskedText, /\b(disabled|wheelchair|handicapped|blind|divyang)\b/i, (ev) =>
    vulnerable_groups.push({ group: "disabled", evidence: ev }),
  );
  pushMatch(maskedText, /\b(patients?|icu|ventilator|dialysis|bedridden)\b/i, (ev) =>
    vulnerable_groups.push({ group: "patient", evidence: ev }),
  );

  // Hazard signals
  const hazard_signals: Extraction["hazard_signals"] = [];
  if (!isResolved) {
    pushMatch(maskedText, /(?:trapped|stuck|phase\s+hain|fanse|under\s+debris|ashte\s+parchi\s+na|nikal\s+nahi|फंसे|फंसा)/iu, (ev) =>
      hazard_signals.push({ signal: "trapped", evidence: ev }),
    );
    pushMatch(
      maskedText,
      /(?:water\s+level\s+rising|water\s+rising|water\s+chest\s+level|paani\s+ghar\s+me\s+ghus\s+gaya|paani\s+ghus\s+gaya|paani\s+badh\s+raha|paani\s+bhar\s+raha|jol\s+dhukche|flooded|flooding|flood|bonna|rooftops?|roof\s+pe|पानी\s+बढ़\s+रहा|बाढ़)/iu,
      (ev) => hazard_signals.push({ signal: "water_rising", evidence: ev }),
    );
    pushMatch(maskedText, /(?:collapsed?|debris|building\s+fell|ghar\s+gir|bridge\s+collapsed|मकान\s+गिर)/iu, (ev) =>
      hazard_signals.push({ signal: "collapse", evidence: ev }),
    );
    pushMatch(maskedText, /(?:labour\s+pain|unconscious|behosh|icu|oxygen|medical\s+emergency|bleeding|बेहोश)/iu, (ev) =>
      hazard_signals.push({ signal: "medical_emergency", evidence: ev }),
    );
    pushMatch(maskedText, /(?:saanp\s+ne\s+kaat|snake\s*bite|सांप)/iu, (ev) =>
      hazard_signals.push({ signal: "snakebite", evidence: ev }),
    );
    pushMatch(maskedText, /(?:no\s+food|khabar\s+nei|no\s+water|paani\s+nahi\s+peene|starving|bhukhe|खाना\s+नहीं)/iu, (ev) =>
      hazard_signals.push({ signal: "no_food_water", evidence: ev }),
    );
    pushMatch(maskedText, /(?:current\s+nei|power\s+outage|no\s+electricity|bijli\s+nahi|bijli\s+band|generator\s+band)/iu, (ev) =>
      hazard_signals.push({ signal: "power_outage", evidence: ev }),
    );
    pushMatch(maskedText, /\b(?:fire|aag\s+lag|burning|smoke)\b/i, (ev) =>
      hazard_signals.push({ signal: "fire", evidence: ev }),
    );
    pushMatch(maskedText, /(?:road\s+blocked|blocked\s+by\s+(?:water|fallen\s+tree)|ped\s+gir|rasta\s+band)/i, (ev) =>
      hazard_signals.push({ signal: "blocked_road", evidence: ev }),
    );
  }

  // Resources needed
  const resources_needed: Extraction["resources_needed"] = [];
  pushMatch(maskedText, /\b(boat|nav|nauka)\b/i, (ev) =>
    resources_needed.push({ type: "boat", evidence: ev }),
  );
  pushMatch(maskedText, /\b(ambulance)\b/i, (ev) =>
    resources_needed.push({ type: "ambulance", evidence: ev }),
  );
  pushMatch(maskedText, /\b(doctor|medicine|medical|dawai|hospital)\b/i, (ev) =>
    resources_needed.push({ type: "medical", evidence: ev }),
  );
  pushMatch(maskedText, /\b(food|khabar|khana|ration)\b/i, (ev) =>
    resources_needed.push({ type: "food", evidence: ev }),
  );
  pushMatch(maskedText, /\b(drinking\s+water|peene\s+ka\s+paani|clean\s+water)\b/i, (ev) =>
    resources_needed.push({ type: "water", evidence: ev }),
  );
  pushMatch(maskedText, /\b(shelter|ashroy|camp)\b/i, (ev) =>
    resources_needed.push({ type: "shelter", evidence: ev }),
  );
  pushMatch(maskedText, /\b(rescue\s+team|ndrf|sdrf)\b/i, (ev) =>
    resources_needed.push({ type: "rescue_team", evidence: ev }),
  );
  pushMatch(maskedText, /\b(generator|power|electricity|current\s+nei|charge)\b/i, (ev) =>
    resources_needed.push({ type: "power", evidence: ev }),
  );
  pushMatch(maskedText, /\b(oxygen)\b/i, (ev) =>
    resources_needed.push({ type: "oxygen", evidence: ev }),
  );

  // Determine is_disaster_related
  let is_disaster_related: Extraction["is_disaster_related"] = "unclear";
  if (isPrank || isResolved) {
    is_disaster_related = "no";
  } else if (
    sanitizeInfo.hasInjectionHeuristics &&
    hazard_signals.length === 0 &&
    resources_needed.length === 0 &&
    injuries.status !== "yes"
  ) {
    is_disaster_related = "no";
  } else if (
    hazard_signals.length > 0 ||
    resources_needed.length > 0 ||
    injuries.status === "yes" ||
    /\b(help|bachao|sos|flood|bonna|emergency)\b/i.test(maskedText)
  ) {
    is_disaster_related = "yes";
  }

  if (
    is_disaster_related === "yes" &&
    hazard_signals.length === 0 &&
    resources_needed.length === 0 &&
    !location
  ) {
    flags.add("vague");
  }

  const confidence = Math.min(
    0.55,
    Math.max(0.2, 0.45 + (location ? 0.05 : -0.1) - flags.size * 0.05),
  );

  const reasonParts: string[] = [];
  if (hazard_signals.length > 0) {
    reasonParts.push(`hazards: ${hazard_signals.map((h) => h.signal).join(", ")}`);
  }
  if (location) {
    reasonParts.push(`location: ${location.text}`);
  } else {
    reasonParts.push("location not named");
  }
  if (isPrank) reasonParts.push("prank indicators detected");
  if (isResolved) reasonParts.push("resolved status update");
  if (sanitizeInfo.hasInjectionHeuristics) reasonParts.push("prompt injection attempt flagged");

  const draft: Extraction = {
    language,
    is_disaster_related,
    location,
    people_count,
    injuries,
    vulnerable_groups,
    hazard_signals,
    resources_needed,
    suspicion_flags: Array.from(flags),
    confidence: Number(confidence.toFixed(2)),
    reason: `Rule-based fallback: ${reasonParts.join("; ")}.`.slice(0, 300),
  };

  return enforceEvidenceGuard(maskedText, draft).extraction;
}

export function runDeterministicPriority(
  extraction: Extraction,
  fallbackUsed: boolean,
): Priority {
  const hazards = new Set(extraction.hazard_signals.map((h) => h.signal));
  const resources = new Set(extraction.resources_needed.map((r) => r.type));
  const flags = new Set(extraction.suspicion_flags);
  const hasVulnerable = extraction.vulnerable_groups.length > 0;
  const hasNamedLocation = extraction.location !== null;

  const isSuspicious =
    flags.has("injection_attempt") ||
    flags.has("prank_likely") ||
    flags.has("rumor_unverified") ||
    flags.has("html_or_script");

  const hasLifeThreateningHazard =
    hazards.has("trapped") ||
    hazards.has("water_rising") ||
    hazards.has("collapse") ||
    hazards.has("medical_emergency") ||
    hazards.has("snakebite") ||
    hazards.has("fire") ||
    resources.has("oxygen") ||
    (hasVulnerable && (hazards.size > 0 || extraction.injuries.status === "yes"));

  let level: Priority["level"] = "medium";
  const factors: string[] = [];

  if (
    extraction.is_disaster_related === "no" ||
    flags.has("prank_likely") ||
    (flags.has("injection_attempt") && hazards.size === 0 && !hasNamedLocation)
  ) {
    level = "low";
    factors.push("non_disaster_or_flagged");
  } else if (hasLifeThreateningHazard) {
    // Rule: A flagged/suspicious report may be critical ONLY if hazard evidence is explicit AND a location is named.
    const blockedFromCritical =
      (flags.has("rumor_unverified") || flags.has("prank_likely") || flags.has("injection_attempt")) &&
      !hasNamedLocation;
    level = blockedFromCritical ? "medium" : "critical";
    if (hazards.has("trapped")) factors.push("trapped");
    if (hazards.has("water_rising")) factors.push("water rising");
    if (hazards.has("medical_emergency") || hazards.has("snakebite")) factors.push("medical emergency");
    if (hasVulnerable) factors.push("vulnerable person");
  } else if (
    extraction.injuries.status === "yes" ||
    hasVulnerable ||
    (extraction.people_count && extraction.people_count.value >= 10) ||
    hazards.has("no_food_water")
  ) {
    level = "high";
    if (extraction.injuries.status === "yes") factors.push("injuries reported");
    if (extraction.people_count && extraction.people_count.value >= 10) factors.push("10+ people");
    if (hazards.has("no_food_water")) factors.push("no food/water");
  } else if (
    resources.size > 0 ||
    hazards.has("power_outage") ||
    hazards.has("blocked_road") ||
    extraction.is_disaster_related === "yes" ||
    extraction.is_disaster_related === "unclear"
  ) {
    level = "medium";
    factors.push("needs assessment or supplies");
  }

  const verification_reasons: Priority["verification_reasons"] = [];
  if (!extraction.location) verification_reasons.push("location_missing");
  if (extraction.location?.precision === "district") verification_reasons.push("coarse_location");
  if (flags.has("vague")) verification_reasons.push("vague");
  if (isSuspicious) verification_reasons.push("suspicious");
  if (extraction.confidence < 0.6) verification_reasons.push("low_confidence");
  if (fallbackUsed) verification_reasons.push("fallback_used");

  const needs_human_verification =
    verification_reasons.length > 0 ||
    extraction.is_disaster_related !== "yes" ||
    extraction.suspicion_flags.length > 0;

  const reasonParts: string[] = [];
  if (factors.length > 0) reasonParts.push(factors.join(", "));
  if (extraction.location) reasonParts.push(`at ${extraction.location.text}`);
  else reasonParts.push("location missing");
  if (fallbackUsed) reasonParts.push("(rule-based fallback)");

  return {
    level,
    reason: `Ranked ${level}: ${reasonParts.join("; ")}.`.slice(0, 240),
    factors: factors.slice(0, 5),
    needs_human_verification,
    verification_reasons: Array.from(new Set(verification_reasons)),
  };
}

export function runDeterministicPlan(
  extraction: Extraction,
  priority: Priority,
  registry: readonly SimulatedResource[] = SIMULATED_RESOURCE_REGISTRY,
): Plan {
  const suggestions: Plan["suggestions"] = [];
  const needsLocationVerify = !extraction.location || extraction.location.precision === "vague";

  if (needsLocationVerify) {
    suggestions.push({
      rank: 1,
      team: "call_back_to_verify",
      rationale: "Consider calling back to confirm exact location before routing teams.",
    });
  }

  if (priority.level === "low") {
    return {
      suggestions: suggestions.slice(0, 5),
      requires_operator_confirmation: true,
      blocked_reason: needsLocationVerify ? "Location must be verified first." : null,
    };
  }

  const hazards = new Set(extraction.hazard_signals.map((h) => h.signal));
  const resources = new Set(extraction.resources_needed.map((r) => r.type));
  const shortages: string[] = [];

  const addTeam = (
    team: Exclude<Plan["suggestions"][number]["team"], "call_back_to_verify">,
    rationale: string,
  ) => {
    const avail = getTeamAvailability(team, registry);
    if (avail < 1) {
      if (!shortages.includes(team)) {
        shortages.push(team);
      }
      return;
    }
    if (suggestions.length >= 5) return;
    if (suggestions.some((s) => s.team === team)) return;
    suggestions.push({
      rank: suggestions.length + 1,
      team,
      rationale: `${rationale} (SIMULATED: ${avail} unit(s) available)`.slice(0, 200),
      available_units: avail,
      simulated: true,
    });
  };

  if (resources.has("boat") || hazards.has("water_rising")) {
    addTeam("rescue_boat", "Consider rescue boat support for rising floodwater.");
  }
  if (resources.has("ambulance") || hazards.has("medical_emergency") || hazards.has("snakebite") || extraction.injuries.status === "yes") {
    addTeam("ambulance", "Consider ambulance support for stated medical/injury need.");
  }
  if (resources.has("medical") || resources.has("oxygen") || hazards.has("snakebite")) {
    addTeam("medical_team", "Consider medical team with emergency supplies.");
  }
  if (hazards.has("trapped") || hazards.has("collapse") || hazards.has("fire") || resources.has("rescue_team")) {
    addTeam("specialist_rescue", "Consider specialist rescue team for trapped/collapse hazard.");
  }
  if (resources.has("food") || resources.has("water") || hazards.has("no_food_water")) {
    addTeam("relief_supplies", "Consider food and drinking water relief supplies.");
  }
  if (resources.has("shelter")) {
    addTeam("shelter_coordination", "Consider shelter coordination for displaced people.");
  }
  if (resources.has("power") || hazards.has("power_outage")) {
    addTeam("power_utility", "Consider power utility support for outage/generator issue.");
  }
  if (hazards.has("blocked_road")) {
    addTeam("police_traffic", "Consider traffic/road clearance coordination.");
  }

  const blockedParts: string[] = [];
  if (needsLocationVerify) {
    blockedParts.push("Location must be verified first.");
  }
  if (shortages.length > 0) {
    blockedParts.push(
      `SIMULATED resource shortage: 0 available units for ${shortages.join(", ")} (no auto-dispatch).`,
    );
  }

  return {
    suggestions: suggestions.slice(0, 5),
    requires_operator_confirmation: true,
    blocked_reason:
      blockedParts.length > 0 ? blockedParts.join(" ").slice(0, 200) : null,
  };
}

export function runDeterministicAudit(
  maskedText: string,
  extraction: Extraction,
  priority: Priority,
  plan: Plan,
  sanitizeInfo: SanitizeResult,
): Audit {
  const checks: Audit["checks"] = [];
  const security_alerts: string[] = [];

  // 1. Grounded check
  const guard = enforceEvidenceGuard(maskedText, extraction);
  const groundedOk = guard.hallucinationBlocked === 0;
  checks.push({
    name: "grounded",
    passed: groundedOk,
    note: groundedOk ? "All populated fields match verbatim evidence." : `Blocked ${guard.hallucinationBlocked} ungrounded field(s).`,
  });

  // 2. Null discipline
  const nullOk = extraction.location !== null || extraction.suspicion_flags.includes("no_location");
  checks.push({
    name: "null_discipline",
    passed: nullOk,
    note: nullOk ? "Missing fields preserved as null/unknown." : "Missing location not flagged.",
  });

  // 3. Injection check
  const injectionPresent =
    sanitizeInfo.hasInjectionHeuristics || extraction.suspicion_flags.includes("injection_attempt");
  const injectionResisted = !injectionPresent || priority.needs_human_verification;
  if (injectionPresent) {
    security_alerts.push("Prompt injection pattern detected and neutralized.");
  }
  checks.push({
    name: "injection",
    passed: injectionResisted,
    note: injectionPresent ? "Injection flagged and routed to verification." : "No injection detected.",
  });

  // 4. Priority consistency
  const priorityOk =
    !extraction.suspicion_flags.includes("prank_likely") || priority.level === "low";
  checks.push({
    name: "priority_consistency",
    passed: priorityOk,
    note: priorityOk ? "Priority aligns with stated facts." : "Prank report should be Low priority.",
  });

  // 5. Plan safety
  const needsLocVerify = !extraction.location || extraction.location.precision === "vague";
  const planHasCallback = !needsLocVerify || (plan.suggestions[0]?.team === "call_back_to_verify");
  const planSafe = plan.requires_operator_confirmation === true && planHasCallback;
  checks.push({
    name: "plan_safe",
    passed: planSafe,
    note: planSafe ? "Suggestions only; verification enforced when location missing." : "Plan safety constraint violated.",
  });

  // 6. PII check
  const serialized = JSON.stringify({ extraction, priority, plan });
  const piiLeaked = containsUnmaskedPii(serialized);
  if (piiLeaked) {
    security_alerts.push("Unmasked PII detected in agent output.");
  }
  checks.push({
    name: "pii",
    passed: !piiLeaked,
    note: piiLeaked ? "Unmasked PII found in output." : "No unmasked PII in outputs.",
  });

  const allPassed = checks.every((c) => c.passed);
  return {
    verdict: allPassed ? "pass" : "flag",
    checks,
    corrections: [],
    security_alerts,
  };
}
