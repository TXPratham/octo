import crypto from "crypto";
import {
  containsUnmaskedPiiCore,
  maskPiiCore,
  type PiiCoreMaskResult,
} from "./piiCore";

export type PiiMaskResult = PiiCoreMaskResult;

/**
 * Masks Indian & international phone numbers, STD landlines, emails, 12-digit ID-like numbers,
 * and explicitly introduced person names BEFORE sending to Gemini, in server logs, and in default UI display.
 * Example: 9876543210 -> 98XXXXXX10
 */
export function maskPii(text: string): PiiMaskResult {
  return maskPiiCore(text);
}

/**
 * Produces a privacy-safe log metadata record containing only lengths and SHA-256 hashes,
 * never raw citizen message text or unmasked PII.
 */
export function safeLogMetadata(text: string): { length: number; sha256_prefix: string } {
  const hash = crypto.createHash("sha256").update(text).digest("hex").slice(0, 12);
  return {
    length: text.length,
    sha256_prefix: hash,
  };
}

/**
 * Scans any output text/JSON for leaked unmasked phone numbers, emails, 12-digit IDs,
 * or explicitly introduced person names.
 */
export function containsUnmaskedPii(text: string): boolean {
  return containsUnmaskedPiiCore(text);
}
