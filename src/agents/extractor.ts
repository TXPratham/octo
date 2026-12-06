import { enforceEvidenceGuard } from "@/lib/evidence";
import {
  callGeminiStructured,
  isGeminiConfigured,
  SchemaViolationError,
} from "@/lib/gemini";
import { buildSystemInstruction } from "@/lib/promptLoader";
import { runRuleBasedExtraction } from "@/lib/rules";
import { type SanitizeResult, wrapUntrustedReport } from "@/lib/sanitize";
import { type Extraction, ExtractionSchema } from "@/lib/schema";

export interface ExtractorOutput {
  extraction: Extraction;
  fallbackUsed: boolean;
  schemaViolation: boolean;
  hallucinationBlocked: number;
  blockedFields: string[];
}

export async function runExtractorAgent(
  maskedText: string,
  sanitizeInfo: SanitizeResult,
  nonce: string,
  allowAi: boolean = true,
): Promise<ExtractorOutput> {
  if (!allowAi || !isGeminiConfigured()) {
    const extraction = runRuleBasedExtraction(maskedText, sanitizeInfo);
    return {
      extraction,
      fallbackUsed: true,
      schemaViolation: false,
      hallucinationBlocked: 0,
      blockedFields: [],
    };
  }

  try {
    const systemInstruction = buildSystemInstruction("extractor", nonce);
    const { wrapped } = wrapUntrustedReport(maskedText, nonce);

    const rawExtraction = await callGeminiStructured({
      systemInstruction,
      userContent: `Extract disaster triage fields from this untrusted citizen report:\n${wrapped}`,
      schema: ExtractionSchema,
    });

    // Merge deterministic injection & HTML/XSS heuristics so attacks are never missed
    const mergedFlags = new Set(rawExtraction.suspicion_flags);
    if (sanitizeInfo.hasInjectionHeuristics) mergedFlags.add("injection_attempt");
    if (sanitizeInfo.hasHtmlOrScript) mergedFlags.add("html_or_script");

    const guarded = enforceEvidenceGuard(maskedText, {
      ...rawExtraction,
      suspicion_flags: Array.from(mergedFlags),
    });

    return {
      extraction: guarded.extraction,
      fallbackUsed: false,
      schemaViolation: false,
      hallucinationBlocked: guarded.hallucinationBlocked,
      blockedFields: guarded.blockedFields,
    };
  } catch (err) {
    const isSchemaErr = err instanceof SchemaViolationError;
    const extraction = runRuleBasedExtraction(maskedText, sanitizeInfo);
    return {
      extraction,
      fallbackUsed: true,
      schemaViolation: isSchemaErr,
      hallucinationBlocked: 0,
      blockedFields: [],
    };
  }
}
