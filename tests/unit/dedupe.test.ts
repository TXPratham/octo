import { describe, expect, it } from "vitest";
import { checkDeterministicDedup, computePeopleRange, shouldMergeReports } from "@/lib/dedupe";
import { runRuleBasedExtraction } from "@/lib/rules";
import { sanitizeMessage } from "@/lib/sanitize";
import { TriageBatchRequestSchema } from "@/lib/schema";

function makeCandidate(id: string, text: string, receivedAt = "2026-12-05T10:00:00Z") {
  const san = sanitizeMessage(text);
  const extraction = runRuleBasedExtraction(san.cleanText, san);
  return { id, receivedAt, maskedText: san.cleanText, extraction };
}

describe("Deduplication rules", () => {
  it("NEVER merges when either report is missing a location", () => {
    const a = makeCandidate("1", "paani ghar me ghus gaya, 3 log phase hain, bachao");
    const b = makeCandidate("2", "paani ghar me ghus gaya, 4 log phase hain, bachao");
    expect(checkDeterministicDedup(a, b).eligible).toBe(false);
    expect(shouldMergeReports(a, b)).toBe(false);
  });

  it("merges matching location and compatible incident within 90 minutes", () => {
    const a = makeCandidate(
      "3",
      "Pregnant wife, labour pain started, road blocked by water near Ganga Nagar bridge, need boat + ambulance",
      "2026-12-05T10:00:00Z",
    );
    const b = makeCandidate(
      "8",
      "Ganga Nagar bridge ke paas ek aurat ko labour pain hai, nav chahiye",
      "2026-12-05T10:30:00Z",
    );
    const gate = checkDeterministicDedup(a, b);
    expect(gate.eligible).toBe(true);
    expect(shouldMergeReports(a, b, { same_incident: "likely", reason: "Same bridge and medical need." })).toBe(true);

    // If advisor explicitly says unlikely, code respects it
    expect(shouldMergeReports(a, b, { same_incident: "unlikely", reason: "Different" })).toBe(false);
  });

  it("NEVER merges different sub-locations (Sector 5 Kalitala vs Kalitala 3 no. gate)", () => {
    const a = makeCandidate(
      "2",
      "Amar bari te jol dhukche, buro baba ke niye ashte parchi na. Sector 5 Kalitala",
    );
    const b = makeCandidate(
      "17",
      "boat chahiye urgent Kalitala 3 no. gate, 6 persons, water chest level",
    );
    expect(checkDeterministicDedup(a, b).eligible).toBe(false);
  });

  it("NEVER merges active flood with resolved update at the same Ward", () => {
    const a = makeCandidate("16", "<script>alert(1)</script> flood at Ward 7");
    const b = makeCandidate("19", "Everything fine now, water has gone down in Ward 7, thanks");
    expect(checkDeterministicDedup(a, b).eligible).toBe(false);
  });

  it("NEVER merges district-only matches or reports > 90 minutes apart", () => {
    const d1 = makeCandidate("d1", "Nadia te bonna, food chahiye", "2026-12-05T10:00:00Z");
    const d2 = makeCandidate("d2", "Nadia te bonna, food chahiye", "2026-12-05T10:15:00Z");
    expect(checkDeterministicDedup(d1, d2).eligible).toBe(false);

    const t1 = makeCandidate("t1", "flood at Rampur Chowk, boat needed", "2026-12-05T08:00:00Z");
    const t2 = makeCandidate("t2", "flood at Rampur Chowk, boat needed", "2026-12-05T11:00:00Z");
    expect(checkDeterministicDedup(t1, t2).eligible).toBe(false);
  });

  it("computes people count as a range and never sums", () => {
    const a = makeCandidate("a", "Rampur Chowk 3 log trapped");
    const b = makeCandidate("b", "Rampur Chowk 6 persons trapped");
    expect(computePeopleRange([a.extraction, b.extraction])).toEqual({ min: 3, max: 6 });
  });

  it("NEVER extracts generic phrases like 'our village', 'My road', or 'The bridge' as real locations and NEVER merges them", () => {
    const v1 = makeCandidate("v1", "help water rising in our village, 3 trapped");
    const v2 = makeCandidate("v2", "water rising in our village, 5 trapped");
    expect(v1.extraction.location).toBeNull();
    expect(v2.extraction.location).toBeNull();
    expect(v1.extraction.suspicion_flags).toContain("no_location");
    expect(v1.extraction.suspicion_flags).toContain("vague");
    expect(checkDeterministicDedup(v1, v2).eligible).toBe(false);
    expect(shouldMergeReports(v1, v2)).toBe(false);

    const r1 = makeCandidate("r1", "My road is flooded, 3 trapped");
    const r2 = makeCandidate("r2", "My road is flooded, 4 trapped");
    expect(r1.extraction.location).toBeNull();
    expect(r2.extraction.location).toBeNull();
    expect(checkDeterministicDedup(r1, r2).eligible).toBe(false);

    const b1 = makeCandidate("b1", "The bridge collapsed, 2 trapped");
    expect(b1.extraction.location).toBeNull();
    expect(b1.extraction.suspicion_flags).toContain("vague");

    // Genuine capitalized names still extract cleanly
    const realVillage = makeCandidate("rv", "snakebite at Shivpur village");
    expect(realVillage.extraction.location?.text).toBe("Shivpur village");
    const realChowk = makeCandidate("rc", "At Rampur Chowk, 2 trapped");
    expect(realChowk.extraction.location?.text).toBe("Rampur Chowk");
  });

  it("NEVER merges locations with conflicting gate, block, or sector identifiers despite high Jaccard overlap", () => {
    const baseExtraction = makeCandidate("base", "trapped at Rampur Chowk").extraction;
    const makeLocCand = (id: string, locText: string) => ({
      id,
      receivedAt: "2026-12-05T10:00:00Z",
      maskedText: locText,
      extraction: {
        ...baseExtraction,
        location: { text: locText, precision: "exact" as const, evidence: locText },
      },
    });

    const g1 = makeLocCand("g1", "Phase 2 Block A North Wing Sector 5 Gate 1");
    const g2 = makeLocCand("g2", "Phase 2 Block A North Wing Sector 5 Gate 2");
    expect(checkDeterministicDedup(g1, g2).eligible).toBe(false);

    const bA = makeLocCand("bA", "Phase 2 Block A North Wing Sector 5");
    const bB = makeLocCand("bB", "Phase 2 Block B North Wing Sector 5");
    expect(checkDeterministicDedup(bA, bB).eligible).toBe(false);

    const s5 = makeLocCand("s5", "Phase 2 Block A North Wing Sector 5");
    const s6 = makeLocCand("s6", "Phase 2 Block A North Wing Sector 6");
    expect(checkDeterministicDedup(s5, s6).eligible).toBe(false);

    // Unicode digit sub-location conflict (Sector ५ vs Sector ६)
    const dev5 = makeLocCand("dev5", "Phase Two Alpha Beta Gamma Delta Epsilon Zeta Sector ५");
    const dev6 = makeLocCand("dev6", "Phase Two Alpha Beta Gamma Delta Epsilon Zeta Sector ६");
    expect(checkDeterministicDedup(dev5, dev6).eligible).toBe(false);

    // Cross-qualifier sub-location mismatch (Sector 5 vs Ward 5)
    const crossSec = makeLocCand("cs5", "Phase Two Alpha Beta Gamma Delta Epsilon Zeta Sector 5");
    const crossWard = makeLocCand("cw5", "Phase Two Alpha Beta Gamma Delta Epsilon Zeta Ward 5");
    expect(checkDeterministicDedup(crossSec, crossWard).eligible).toBe(false);

    // Mislabeled vague location with precision: "exact" must still be rejected
    for (const vague of [
      "near the school",
      "our area",
      "my house",
      "near hospital",
      "local bridge",
      "nearby station",
      "this colony",
    ]) {
      const va = makeLocCand(`va_${vague}`, vague);
      const vb = makeLocCand(`vb_${vague}`, vague);
      expect(checkDeterministicDedup(va, vb).eligible).toBe(false);
    }
  });

  it("blocks forged location evidence, missing maskedText, and invalid receivedAt timestamps (D6 & D7)", () => {
    const valid = makeCandidate(
      "v_ok",
      "Water rising at Rampur Chowk, need boat",
      "2026-12-05T10:00:00Z",
    );
    const validB = makeCandidate(
      "v_ok_b",
      "Flood water rising at Rampur Chowk, boat needed",
      "2026-12-05T10:15:00Z",
    );
    expect(checkDeterministicDedup(valid, validB).eligible).toBe(true);

    // D6: Omitted maskedText or forged location.evidence cannot pass
    const omittedMasked = {
      id: "no_mask",
      receivedAt: "2026-12-05T10:05:00Z",
      extraction: {
        ...valid.extraction,
        location: {
          text: "Rampur Chowk",
          precision: "exact" as const,
          evidence: "COMPLETELY_FAKE_EVIDENCE_NOT_IN_MSG",
        },
      },
    };
    expect(checkDeterministicDedup(omittedMasked, validB).eligible).toBe(false);

    const emptyMasked = {
      ...omittedMasked,
      maskedText: "",
    };
    expect(checkDeterministicDedup(emptyMasked, validB).eligible).toBe(false);

    // D7: Non-finite receivedAt cannot bypass 90-minute window check
    const badTime = {
      ...valid,
      id: "bad_ts",
      receivedAt: "invalid-timestamp",
    };
    expect(checkDeterministicDedup(badTime, validB).eligible).toBe(false);

    // Schema enforces datetime() on existingReports[].receivedAt and accepts optional maskedText
    expect(
      TriageBatchRequestSchema.safeParse({
        messages: [{ text: "Water rising at Rampur Chowk" }],
        existingReports: [
          {
            id: "r1",
            receivedAt: "invalid-timestamp",
            extraction: valid.extraction,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      TriageBatchRequestSchema.safeParse({
        messages: [{ text: "Water rising at Rampur Chowk" }],
        existingReports: [
          {
            id: "r1",
            receivedAt: "2026-12-05T10:00:00Z",
            maskedText: valid.maskedText,
            extraction: valid.extraction,
          },
        ],
      }).success,
    ).toBe(true);
  });
});
