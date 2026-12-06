import { evidenceOk, isVagueOrGenericLocation, toAsciiDigits } from "./evidence";
import type { DeduperAdvisor, Extraction, Priority } from "./schema";

export const DEDUP_WINDOW_MINUTES = 90;

export function tokenizeLocation(text: string): string[] {
  return toAsciiDigits(text.normalize("NFKC"))
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\u0980-\u09ff\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function jaccardSimilarity(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

const QUALIFIER_ID_RE =
  /\b(block|wing|phase|gate|sector|ward|zone|unit|tower|plot|lane|stage)(?:\s+([a-z0-9]+)|([0-9]+))\b/gi;

function extractLocationQualifiers(text: string): Map<string, string> {
  const map = new Map<string, string>();
  const normalized = toAsciiDigits(text.normalize("NFKC")).toLowerCase();
  for (const m of normalized.matchAll(QUALIFIER_ID_RE)) {
    const key = m[1];
    const val = m[2] ?? m[3];
    if (key && val) {
      map.set(key, val);
    }
  }
  return map;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) {
    if (!b.has(v)) return false;
  }
  return true;
}

function hasConflictingSubLocationIdentifiers(
  textA: string,
  textB: string,
  tokensA: string[],
  tokensB: string[],
): boolean {
  // 1. Conflicting numbers (e.g. "Gate 1" vs "Gate 2", "Sector 5" vs "Sector 6")
  const numsA = new Set(tokensA.filter((t) => /^\d+$/.test(t)));
  const numsB = new Set(tokensB.filter((t) => /^\d+$/.test(t)));
  if ((numsA.size > 0 || numsB.size > 0) && !setsEqual(numsA, numsB)) {
    return true;
  }

  // 2. Conflicting single-letter unit identifiers (e.g. "Block A" vs "Block B")
  const lettersA = new Set(tokensA.filter((t) => /^[a-z]$/.test(t)));
  const lettersB = new Set(tokensB.filter((t) => /^[a-z]$/.test(t)));
  if ((lettersA.size > 0 || lettersB.size > 0) && !setsEqual(lettersA, lettersB)) {
    return true;
  }

  // 3. Conflicting qualifier -> identifier pairs (including cross-qualifier mismatches like "Sector 5" vs "Ward 5")
  const qualA = extractLocationQualifiers(textA);
  const qualB = extractLocationQualifiers(textB);
  if (qualA.size !== qualB.size) {
    return true;
  }
  for (const [k, vA] of qualA) {
    const vB = qualB.get(k);
    if (vB === undefined || vA !== vB) {
      return true;
    }
  }

  return false;
}

function areIncidentsCompatible(a: Extraction, b: Extraction): boolean {
  // Never merge non-disaster, pranks, rumors, or resolved updates with active disasters
  if (a.is_disaster_related !== "yes" || b.is_disaster_related !== "yes") return false;
  if (
    a.suspicion_flags.includes("prank_likely") ||
    b.suspicion_flags.includes("prank_likely") ||
    a.suspicion_flags.includes("rumor_unverified") ||
    b.suspicion_flags.includes("rumor_unverified")
  ) {
    return false;
  }

  const hazardsA = new Set(a.hazard_signals.map((h) => h.signal));
  const hazardsB = new Set(b.hazard_signals.map((h) => h.signal));

  // Distinct high-specificity hazards (e.g. snakebite vs fainted child, fire vs flood) must not merge
  if (hazardsA.has("snakebite") !== hazardsB.has("snakebite")) return false;
  if (hazardsA.has("fire") !== hazardsB.has("fire")) return false;
  if (hazardsA.size > 0 && hazardsB.size > 0) {
    let hazardOverlap = false;
    for (const h of hazardsA) {
      if (hazardsB.has(h)) {
        hazardOverlap = true;
        break;
      }
    }
    if (hazardOverlap) return true;
    // Allow flood/trapped/blocked_road + boat/rescue overlap for multi-report flood emergencies
    const resA = new Set(a.resources_needed.map((r) => r.type));
    const resB = new Set(b.resources_needed.map((r) => r.type));
    for (const r of resA) {
      if (resB.has(r) && (r === "boat" || r === "oxygen" || r === "rescue_team")) return true;
    }
    return false;
  }

  const resA = new Set(a.resources_needed.map((r) => r.type));
  const resB = new Set(b.resources_needed.map((r) => r.type));
  for (const r of resA) {
    if (resB.has(r)) return true;
  }

  return false;
}

export interface DedupCandidate {
  id: string;
  receivedAt: string;
  maskedText?: string;
  extraction: Extraction;
  priority?: Priority;
}

export interface DedupEligibilityResult {
  eligible: boolean;
  reason: string;
  jaccard: number;
}

/**
 * Deterministic 4-rule code gate for merging.
 * Rule 5 (Gemini advisor !== "unlikely") runs ONLY if this returns eligible = true.
 */
export function checkDeterministicDedup(
  a: DedupCandidate,
  b: DedupCandidate,
  windowMinutes: number = DEDUP_WINDOW_MINUTES,
): DedupEligibilityResult {
  // Rule 1: Both reports must have a non-null location with verified verbatim evidence
  if (!a.extraction.location || !b.extraction.location) {
    return { eligible: false, reason: "Missing location on one or both reports", jaccard: 0 };
  }
  if (
    typeof a.maskedText !== "string" ||
    !evidenceOk(a.maskedText, a.extraction.location.evidence) ||
    !evidenceOk(a.maskedText, a.extraction.location.text)
  ) {
    return { eligible: false, reason: "Location evidence missing or ungrounded on report A", jaccard: 0 };
  }
  if (
    typeof b.maskedText !== "string" ||
    !evidenceOk(b.maskedText, b.extraction.location.evidence) ||
    !evidenceOk(b.maskedText, b.extraction.location.text)
  ) {
    return { eligible: false, reason: "Location evidence missing or ungrounded on report B", jaccard: 0 };
  }

  // Rule 2: Normalised location tokens Jaccard >= 0.8 and match is not district-only or vague
  if (
    a.extraction.location.precision === "district" ||
    b.extraction.location.precision === "district" ||
    a.extraction.location.precision === "vague" ||
    b.extraction.location.precision === "vague" ||
    isVagueOrGenericLocation(a.extraction.location.text) ||
    isVagueOrGenericLocation(b.extraction.location.text)
  ) {
    return { eligible: false, reason: "District-only or vague locations cannot merge", jaccard: 0 };
  }

  const tokensA = tokenizeLocation(a.extraction.location.text);
  const tokensB = tokenizeLocation(b.extraction.location.text);
  const jaccard = jaccardSimilarity(tokensA, tokensB);
  if (jaccard < 0.8) {
    return { eligible: false, reason: `Location similarity ${jaccard.toFixed(2)} < 0.80`, jaccard };
  }
  if (
    hasConflictingSubLocationIdentifiers(
      a.extraction.location.text,
      b.extraction.location.text,
      tokensA,
      tokensB,
    )
  ) {
    return {
      eligible: false,
      reason: "Conflicting sub-location identifiers (gate/block/sector/number)",
      jaccard,
    };
  }

  // Rule 3: Incident types are compatible (also prevents merging resolved updates with active floods)
  if (a.priority?.level === "low" || b.priority?.level === "low") {
    return { eligible: false, reason: "Low-priority/resolved report incompatible for merge", jaccard };
  }
  if (!areIncidentsCompatible(a.extraction, b.extraction)) {
    return { eligible: false, reason: "Incident hazards/resources are incompatible", jaccard };
  }

  // Rule 4: Within 90-minute time window
  const tA = Date.parse(a.receivedAt);
  const tB = Date.parse(b.receivedAt);
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) {
    return { eligible: false, reason: "Invalid or non-finite receivedAt timestamp", jaccard };
  }
  const diffMins = Math.abs(tA - tB) / 60_000;
  if (diffMins > windowMinutes) {
    return { eligible: false, reason: `Outside ${windowMinutes}m time window`, jaccard };
  }

  return { eligible: true, reason: "Deterministic merge criteria satisfied", jaccard };
}

/**
 * Final merge decision combining deterministic rules (1-4) and optional AI advisor (5).
 */
export function shouldMergeReports(
  a: DedupCandidate,
  b: DedupCandidate,
  advisorVerdict?: DeduperAdvisor | null,
): boolean {
  const gate = checkDeterministicDedup(a, b);
  if (!gate.eligible) return false;
  if (advisorVerdict && advisorVerdict.same_incident === "unlikely") {
    return false;
  }
  return true;
}

/**
 * Computes a people count range across merged reports — never sums them.
 */
export function computePeopleRange(
  extractions: Extraction[],
): { min: number; max: number } | null {
  const counts = extractions
    .map((e) => e.people_count?.value)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (counts.length === 0) return null;
  return {
    min: Math.min(...counts),
    max: Math.max(...counts),
  };
}
