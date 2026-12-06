import crypto from "crypto";
import { describe, expect, it } from "vitest";
import {
  appendAuditEvent,
  computeAuditEventHash,
  GENESIS_AUDIT_HASH,
  sha256Hex,
  tamperAuditEventForTest,
  verifyAuditChain,
} from "@/lib/auditChain";
import { containsUnmaskedPii } from "@/lib/pii";
import { AuditEventSchema } from "@/lib/schema";

describe("Pure-TS SHA-256 parity with node:crypto", () => {
  it("matches node:crypto sha256 across ASCII, empty, boundary, and Unicode inputs", () => {
    const samples = [
      "",
      "abc",
      "a".repeat(55),
      "a".repeat(56),
      "a".repeat(64),
      "a".repeat(128),
      "Sector 5 Kalitala — पानी घर में घुस गया 🚑",
      "আমার বাড়িতে জল ঢুকছে",
    ];
    for (const s of samples) {
      const expected = crypto.createHash("sha256").update(s, "utf8").digest("hex");
      expect(sha256Hex(s)).toBe(expected);
    }
  });
});

describe("SHA-256 hash-chained AuditEvent log", () => {
  it("produces deterministic 64-char hex hashes invariant to key order", () => {
    const a = {
      id: "aud_1",
      index: 0,
      timestamp: "2026-12-05T12:00:00.000Z",
      actorRole: "operations" as const,
      action: "confirm_report",
      targetId: "rep_01",
      stateFrom: "needs_verification" as const,
      stateTo: "verified" as const,
      summary: "Verified incident location at Rampur Chowk.",
      prevHash: GENESIS_AUDIT_HASH,
    };

    const b = {
      prevHash: GENESIS_AUDIT_HASH,
      summary: "Verified incident location at Rampur Chowk.",
      targetId: "rep_01",
      stateTo: "verified" as const,
      stateFrom: "needs_verification" as const,
      action: "confirm_report",
      actorRole: "operations" as const,
      timestamp: "2026-12-05T12:00:00.000Z",
      index: 0,
      id: "aud_1",
    };

    const hashA = computeAuditEventHash(a);
    const hashB = computeAuditEventHash(b);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);
  });

  it("links genesis prevHash and sequential indices cleanly without mutating prior array", () => {
    let chain = appendAuditEvent([], {
      actorRole: "intake",
      action: "ingest_report",
      targetId: "rep_01",
      stateTo: "needs_verification",
      summary: "Ingested report rep_01",
      timestamp: "2026-12-05T12:00:00.000Z",
    });
    const snapshot = [...chain];

    chain = appendAuditEvent(chain, {
      actorRole: "operations",
      action: "confirm_report",
      targetId: "rep_01",
      stateFrom: "needs_verification",
      stateTo: "verified",
      summary: "Operator confirmed location",
      timestamp: "2026-12-05T12:01:00.000Z",
    });

    chain = appendAuditEvent(chain, {
      actorRole: "operations",
      coSignerRole: "supervisor",
      action: "reject_report",
      targetId: "rep_02",
      stateFrom: "triaged",
      stateTo: "rejected",
      summary: "Two-person rejection of duplicate prank",
      timestamp: "2026-12-05T12:02:00.000Z",
    });

    expect(snapshot).toHaveLength(1);
    expect(chain).toHaveLength(3);
    expect(chain[0].index).toBe(0);
    expect(chain[0].prevHash).toBe(GENESIS_AUDIT_HASH);
    expect(chain[1].index).toBe(1);
    expect(chain[1].prevHash).toBe(chain[0].hash);
    expect(chain[2].index).toBe(2);
    expect(chain[2].prevHash).toBe(chain[1].hash);

    for (const ev of chain) {
      expect(AuditEventSchema.safeParse(ev).success).toBe(true);
    }
  });

  it("verifies empty and valid multi-event chains", () => {
    expect(verifyAuditChain([])).toEqual({
      valid: true,
      checkedCount: 0,
      brokenIndex: null,
      reason: null,
    });

    let chain = appendAuditEvent([], {
      actorRole: "intake",
      action: "ingest",
      targetId: "r1",
      summary: "Step 0",
    });
    for (let i = 1; i < 5; i++) {
      chain = appendAuditEvent(chain, {
        actorRole: i === 3 ? "supervisor" : "operations",
        ...(i === 3 ? { coSignerRole: "supervisor" as const } : {}),
        action: `step_${i}`,
        targetId: `r${i}`,
        summary: `Audit step ${i}`,
      });
    }

    expect(verifyAuditChain(chain)).toEqual({
      valid: true,
      checkedCount: 5,
      brokenIndex: null,
      reason: null,
    });
  });

  it("detects payload tampering, hash tampering, prevHash tampering, reordering, and deletion", () => {
    let chain = appendAuditEvent([], {
      actorRole: "intake",
      action: "ingest",
      targetId: "r0",
      summary: "Event 0",
    });
    for (let i = 1; i <= 3; i++) {
      chain = appendAuditEvent(chain, {
        actorRole: "operations",
        action: `action_${i}`,
        targetId: `r${i}`,
        summary: `Event ${i}`,
      });
    }

    // 1. Payload summary tamper at index 2
    const summaryTampered = tamperAuditEventForTest(chain, 2, "Tampered summary!");
    const res1 = verifyAuditChain(summaryTampered);
    expect(res1.valid).toBe(false);
    expect(res1.brokenIndex).toBe(2);
    expect(res1.reason).toBeTruthy();

    // 2. Hash tamper at index 1
    const hashTampered = chain.map((ev, i) =>
      i === 1 ? { ...ev, hash: "f".repeat(64) } : ev,
    );
    const res2 = verifyAuditChain(hashTampered);
    expect(res2.valid).toBe(false);
    expect(res2.brokenIndex).toBe(1);

    // 3. prevHash tamper at index 2
    const prevTampered = chain.map((ev, i) =>
      i === 2 ? { ...ev, prevHash: "a".repeat(64) } : ev,
    );
    const res3 = verifyAuditChain(prevTampered);
    expect(res3.valid).toBe(false);
    expect(res3.brokenIndex).toBe(2);

    // 4. Reordering events (swap index 1 & 2)
    const reordered = [chain[0], chain[2], chain[1], chain[3]];
    const res4 = verifyAuditChain(reordered);
    expect(res4.valid).toBe(false);
    expect(res4.brokenIndex).toBe(1);

    // 5. Deleting middle event (index 1)
    const deleted = [chain[0], chain[2], chain[3]];
    const res5 = verifyAuditChain(deleted);
    expect(res5.valid).toBe(false);
    expect(res5.brokenIndex).toBe(1);
  });

  it("scrubs PII (including STD landlines, +91 variants, 4-3-3, 4-4-2, 3-4-3 phones) and never retains originalText/original-text/raw-text in audit events", () => {
    const chain = appendAuditEvent([], {
      actorRole: "operations",
      action: "edit_report",
      targetId: "rep_pii",
      summary:
        "Caller 9876543210 landline 022-2412-1234 alt +91 98765 43210 grp 9876 543 210 f442 9876 5432 10 f343 987-6543-210 email citizen@example.com id 1234 5678 9012 originalText original_text original-text raw-text",
    });

    const serialized = JSON.stringify(chain);
    expect(containsUnmaskedPii(serialized)).toBe(false);
    expect(serialized).not.toContain("9876543210");
    expect(serialized).not.toContain("022-2412-1234");
    expect(serialized).not.toContain("98765 43210");
    expect(serialized).not.toContain("9876 543 210");
    expect(serialized).not.toContain("9876 5432 10");
    expect(serialized).not.toContain("987-6543-210");
    expect(serialized).not.toContain("citizen@example.com");
    expect(serialized).not.toContain("5678");
    expect(serialized).not.toContain("originalText");
    expect(serialized).not.toContain("original_text");
    expect(serialized).not.toContain("original-text");
    expect(serialized).not.toContain("raw-text");
    expect(verifyAuditChain(chain).valid).toBe(true);
  });

  it("scrubs unmasked PII from action and targetId in appendAuditEvent without altering canonical non-PII IDs", () => {
    const chain = appendAuditEvent([], {
      actorRole: "operations",
      action: "confirm_report",
      targetId: "rpt_123",
      summary: "Canonical action and report ID preserved.",
    });
    expect(chain[0].action).toBe("confirm_report");
    expect(chain[0].targetId).toBe("rpt_123");

    const dirty = appendAuditEvent(chain, {
      actorRole: "intake",
      action: "ingest_9876543210",
      targetId: "victim@example.com",
      summary: "Caller (022) 2412-1234 alt +44 7911 123456 std 0123-567890",
    });

    const serialized = JSON.stringify(dirty[1]);
    expect(serialized).not.toContain("9876543210");
    expect(serialized).not.toContain("victim@example.com");
    expect(serialized).not.toContain("(022) 2412-1234");
    expect(serialized).not.toContain("7911 123456");
    expect(serialized).not.toContain("0123-567890");
    expect(containsUnmaskedPii(serialized)).toBe(false);
    expect(verifyAuditChain(dirty).valid).toBe(true);
  });

  it("scrubs caller-supplied id, truncates overlong identifiers to 80 chars, and rejects non-string hashes or extra unhashed keys", () => {
    const chain = appendAuditEvent([], {
      id: "aud_9876543210",
      actorRole: "operations",
      action: "a".repeat(120),
      targetId: "t".repeat(120),
      summary: "Overlong non-PII identifiers and PII-bearing ID.",
    });

    expect(chain[0].id).not.toContain("9876543210");
    expect(chain[0].action.length).toBe(80);
    expect(chain[0].targetId.length).toBe(80);
    expect(AuditEventSchema.safeParse(chain[0]).success).toBe(true);
    expect(containsUnmaskedPii(JSON.stringify(chain[0]))).toBe(false);
    expect(verifyAuditChain(chain).valid).toBe(true);

    // Non-string hash / prevHash must return valid: false without throwing TypeError
    const undefinedHash = [{ ...chain[0], hash: undefined as never }];
    expect(verifyAuditChain(undefinedHash).valid).toBe(false);
    expect(verifyAuditChain(undefinedHash).brokenIndex).toBe(0);

    const undefinedPrevHash = [{ ...chain[0], prevHash: 123 as never }];
    expect(verifyAuditChain(undefinedPrevHash).valid).toBe(false);
    expect(verifyAuditChain(undefinedPrevHash).brokenIndex).toBe(0);

    // Extra unhashed property must be rejected by verifyAuditChain
    const withExtraKey = [{ ...chain[0], extraUnhashed: "tampered" } as never];
    const extraRes = verifyAuditChain(withExtraKey);
    expect(extraRes.valid).toBe(false);
    expect(extraRes.brokenIndex).toBe(0);

    // Schema-invalid event (unknown actorRole / empty required fields) must be rejected even if hashes are self-consistent
    const badSchemaBase = {
      id: "",
      index: 0,
      timestamp: "2026-12-05T12:00:00.000Z",
      actorRole: "attacker_admin" as never,
      action: "",
      targetId: "",
      summary: "Forged",
      prevHash: GENESIS_AUDIT_HASH,
    };
    const forgedEvent = {
      ...badSchemaBase,
      hash: computeAuditEventHash(badSchemaBase),
    };
    const badSchemaRes = verifyAuditChain([forgedEvent as never]);
    expect(badSchemaRes.valid).toBe(false);
    expect(badSchemaRes.brokenIndex).toBe(0);
  });
});
