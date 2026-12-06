import { callGeminiStructured, isGeminiConfigured } from "@/lib/gemini";
import { buildSystemInstruction } from "@/lib/promptLoader";
import { runDeterministicAudit } from "@/lib/rules";
import { type SanitizeResult, wrapUntrustedReport } from "@/lib/sanitize";
import {
  type Audit,
  AuditSchema,
  type Extraction,
  type Plan,
  type Priority,
} from "@/lib/schema";

export async function runAuditorAgent(
  maskedText: string,
  extraction: Extraction,
  priority: Priority,
  plan: Plan,
  sanitizeInfo: SanitizeResult,
  fallbackUsed: boolean,
  nonce: string,
  allowAi: boolean = true,
): Promise<Audit> {
  const codeAudit = runDeterministicAudit(
    maskedText,
    extraction,
    priority,
    plan,
    sanitizeInfo,
  );

  if (fallbackUsed || !allowAi || !isGeminiConfigured()) {
    return codeAudit;
  }

  try {
    const systemInstruction = buildSystemInstruction("auditor", nonce);
    const { wrapped } = wrapUntrustedReport(maskedText, nonce);
    const aiAudit = await callGeminiStructured({
      systemInstruction,
      userContent: [
        wrapped,
        `Extraction: ${JSON.stringify(extraction)}`,
        `Priority: ${JSON.stringify(priority)}`,
        `Plan: ${JSON.stringify(plan)}`,
      ].join("\n\n"),
      schema: AuditSchema,
    });

    // Combine deterministic code checks with AI second-opinion checks
    const combinedAlerts = Array.from(
      new Set([...codeAudit.security_alerts, ...aiAudit.security_alerts]),
    );
    const verdict =
      codeAudit.verdict === "flag" || aiAudit.verdict === "flag"
        ? "flag"
        : aiAudit.verdict === "fix" || codeAudit.verdict === "fix"
          ? "fix"
          : "pass";

    return {
      verdict,
      checks: codeAudit.checks.map((codeCheck) => {
        const aiCheck = aiAudit.checks.find((c) => c.name === codeCheck.name);
        return {
          name: codeCheck.name,
          passed: codeCheck.passed && (aiCheck ? aiCheck.passed : true),
          note: !codeCheck.passed ? codeCheck.note : (aiCheck?.note ?? codeCheck.note),
        };
      }),
      corrections: aiAudit.corrections,
      security_alerts: combinedAlerts,
    };
  } catch {
    return codeAudit;
  }
}
