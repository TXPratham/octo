import {
  checkDeterministicDedup,
  type DedupCandidate,
  shouldMergeReports,
} from "@/lib/dedupe";
import { callGeminiStructured, isGeminiConfigured } from "@/lib/gemini";
import { buildSystemInstruction } from "@/lib/promptLoader";
import { type DeduperAdvisor, DeduperAdvisorSchema } from "@/lib/schema";

export interface DedupDecision {
  shouldMerge: boolean;
  reason: string;
  advisorUsed: boolean;
}

export async function runDeduperAgent(
  a: DedupCandidate,
  b: DedupCandidate,
  nonce: string,
  allowAi: boolean = true,
): Promise<DedupDecision> {
  const gate = checkDeterministicDedup(a, b);
  if (!gate.eligible) {
    return { shouldMerge: false, reason: gate.reason, advisorUsed: false };
  }

  let advisorVerdict: DeduperAdvisor | null = null;
  if (allowAi && isGeminiConfigured()) {
    try {
      const systemInstruction = buildSystemInstruction("deduper", nonce);
      advisorVerdict = await callGeminiStructured({
        systemInstruction,
        userContent: JSON.stringify({
          reportA: a.extraction,
          reportB: b.extraction,
        }),
        schema: DeduperAdvisorSchema,
      });
    } catch {
      advisorVerdict = null;
    }
  }

  const merge = shouldMergeReports(a, b, advisorVerdict);
  return {
    shouldMerge: merge,
    reason: advisorVerdict?.reason ?? gate.reason,
    advisorUsed: advisorVerdict !== null,
  };
}
