import { type AuditEvent, AuditEventSchema, type OperatorRole } from "./schema";
import type { IncidentLifecycleState } from "@/config/sla";
import { containsUnmaskedPiiCore, maskPiiCore } from "./piiCore";

export const GENESIS_AUDIT_HASH = "0".repeat(64);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Synchronous, pure-TypeScript FIPS 180-4 SHA-256 hex digest.
 * Safe for both browser/client bundles and Node server routes without node:crypto.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hiBits, false);
  view.setUint32(paddedLen - 4, loBits, false);

  const h = new Uint32Array(SHA256_INIT);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += h[i].toString(16).padStart(8, "0");
  }
  return hex;
}

export function scrubAuditSummary(text: string): string {
  const scrubbed = maskPiiCore(text)
    .maskedText.replace(/original[-_]?text|raw[-_]?text/gi, "[REDACTED_KEY]")
    .trim();

  if (containsUnmaskedPiiCore(scrubbed)) {
    return "[REDACTED_PII]";
  }
  return scrubbed.slice(0, 240);
}

function scrubIdentifierField(value: string, maxLen: number): string {
  const hasSensitiveKey = /original[-_]?text|raw[-_]?text/i.test(value);
  if (!containsUnmaskedPiiCore(value) && !hasSensitiveKey) {
    return value.slice(0, maxLen);
  }
  const masked = maskPiiCore(value)
    .maskedText.replace(/original[-_]?text|raw[-_]?text/gi, "[REDACTED_KEY]")
    .trim();
  if (containsUnmaskedPiiCore(masked)) {
    return "[REDACTED_PII]";
  }
  return masked.slice(0, maxLen);
}

function canonicalizeRecord(obj: Record<string, unknown>): string {
  const sortedKeys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const normalized: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    normalized[key] = obj[key];
  }
  return JSON.stringify(normalized);
}

export type AuditEventInputWithoutHash = Omit<AuditEvent, "hash">;

export function computeAuditEventHash(
  eventWithoutHash: AuditEventInputWithoutHash,
): string {
  const canonical = canonicalizeRecord({
    id: eventWithoutHash.id,
    index: eventWithoutHash.index,
    timestamp: eventWithoutHash.timestamp,
    actorRole: eventWithoutHash.actorRole,
    coSignerRole: eventWithoutHash.coSignerRole,
    action: eventWithoutHash.action,
    targetId: eventWithoutHash.targetId,
    stateFrom: eventWithoutHash.stateFrom,
    stateTo: eventWithoutHash.stateTo,
    summary: eventWithoutHash.summary,
    prevHash: eventWithoutHash.prevHash,
  });
  return sha256Hex(canonical);
}

export interface AppendAuditEventInput {
  id?: string;
  timestamp?: string;
  actorRole: OperatorRole;
  coSignerRole?: OperatorRole;
  action: string;
  targetId: string;
  stateFrom?: IncidentLifecycleState;
  stateTo?: IncidentLifecycleState;
  summary: string;
}

export function appendAuditEvent(
  chain: readonly AuditEvent[],
  input: AppendAuditEventInput,
): AuditEvent[] {
  const index = chain.length;
  const prevHash = index === 0 ? GENESIS_AUDIT_HASH : chain[index - 1].hash;
  const timestamp = input.timestamp ?? new Date().toISOString();
  const cleanAction = scrubIdentifierField(input.action, 80);
  const cleanTargetId = scrubIdentifierField(input.targetId, 80);
  const rawId =
    input.id !== undefined
      ? scrubIdentifierField(input.id, 80)
      : `aud_${index}_${sha256Hex(`${timestamp}:${cleanTargetId}:${index}`).slice(0, 8)}`;
  const id = rawId.length > 0 ? rawId : `aud_${index}`;
  const cleanSummary = scrubAuditSummary(input.summary);

  const withoutHash: AuditEventInputWithoutHash = {
    id,
    index,
    timestamp,
    actorRole: input.actorRole,
    ...(input.coSignerRole ? { coSignerRole: input.coSignerRole } : {}),
    action: cleanAction,
    targetId: cleanTargetId,
    ...(input.stateFrom ? { stateFrom: input.stateFrom } : {}),
    ...(input.stateTo ? { stateTo: input.stateTo } : {}),
    summary: cleanSummary,
    prevHash,
  };

  const hash = computeAuditEventHash(withoutHash);
  const nextEvent: AuditEvent = { ...withoutHash, hash };
  return [...chain, nextEvent];
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenIndex: number | null;
  reason: string | null;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const ALLOWED_AUDIT_EVENT_KEYS = new Set([
  "id",
  "index",
  "timestamp",
  "actorRole",
  "coSignerRole",
  "action",
  "targetId",
  "stateFrom",
  "stateTo",
  "summary",
  "prevHash",
  "hash",
]);

export function verifyAuditChain(
  chain: readonly AuditEvent[],
): AuditChainVerificationResult {
  if (!Array.isArray(chain)) {
    return {
      valid: false,
      checkedCount: 0,
      brokenIndex: 0,
      reason: "Audit chain must be an array.",
    };
  }
  if (chain.length === 0) {
    return {
      valid: true,
      checkedCount: 0,
      brokenIndex: null,
      reason: null,
    };
  }

  for (let i = 0; i < chain.length; i++) {
    const event = chain[i];
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenIndex: i,
        reason: `Malformed non-object audit event at index ${i}.`,
      };
    }

    const extraKeys = Object.keys(event).filter((k) => !ALLOWED_AUDIT_EVENT_KEYS.has(k));
    if (extraKeys.length > 0) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenIndex: i,
        reason: `Unexpected unhashed field(s) at index ${i}: ${extraKeys.join(", ")}.`,
      };
    }

    if (event.index !== i) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenIndex: i,
        reason: `Event sequence mismatch at position ${i}: expected index ${i}, found ${event.index}.`,
      };
    }

    if (typeof event.prevHash !== "string" || typeof event.hash !== "string") {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenIndex: i,
        reason: `Malformed non-string hash or prevHash at index ${i}.`,
      };
    }

    const schemaCheck = AuditEventSchema.safeParse(event);
    if (!schemaCheck.success) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenIndex: i,
        reason: `Schema validation failed at index ${i}: ${schemaCheck.error.issues[0]?.message ?? "invalid AuditEvent"}.`,
      };
    }

    const expectedPrev = i === 0 ? GENESIS_AUDIT_HASH : chain[i - 1].hash;
    if (!constantTimeEqual(event.prevHash, expectedPrev)) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenIndex: i,
        reason: `Broken prevHash link at index ${i}.`,
      };
    }

    const { hash, ...rest } = event;
    const expectedHash = computeAuditEventHash(rest);
    if (!constantTimeEqual(hash, expectedHash)) {
      return {
        valid: false,
        checkedCount: i + 1,
        brokenIndex: i,
        reason: `SHA-256 digest mismatch at index ${i} (payload tampered).`,
      };
    }
  }

  return {
    valid: true,
    checkedCount: chain.length,
    brokenIndex: null,
    reason: null,
  };
}

export function tamperAuditEventForTest(
  chain: readonly AuditEvent[],
  index: number,
  mutatedSummary: string,
): AuditEvent[] {
  return chain.map((ev, i) =>
    i === index ? { ...ev, summary: mutatedSummary } : { ...ev },
  );
}
