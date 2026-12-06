import { callGeminiStructured, isGeminiConfigured } from "@/lib/gemini";
import { buildSystemInstruction } from "@/lib/promptLoader";
import { runDeterministicPriority } from "@/lib/rules";
import { type Extraction, type Priority, PrioritySchema } from "@/lib/schema";

export async function runPrioritizerAgent(
  extraction: Extraction,
  fallbackUsed: boolean,
  nonce: string,
  allowAi: boolean = true,
): Promise<{ priority: Priority; fallbackUsed: boolean }> {
  const deterministic = runDeterministicPriority(extraction, fallbackUsed);

  if (fallbackUsed || !allowAi || !isGeminiConfigured()) {
    return { priority: deterministic, fallbackUsed };
  }

  try {
    const systemInstruction = buildSystemInstruction("prioritizer", nonce);
    // Prioritizer receives ONLY the validated extraction JSON, never the raw message
    const aiPriority = await callGeminiStructured({
      systemInstruction,
      userContent: `Validated extraction JSON:\n${JSON.stringify(extraction)}`,
      schema: PrioritySchema,
    });

    // Enforce hard safety & verification invariants on top of model output
    const verificationReasons = new Set(aiPriority.verification_reasons);
    if (!extraction.location) verificationReasons.add("location_missing");
    if (extraction.location?.precision === "district") verificationReasons.add("coarse_location");
    if (extraction.confidence < 0.6) verificationReasons.add("low_confidence");
    if (extraction.suspicion_flags.includes("vague")) verificationReasons.add("vague");
    if (
      extraction.suspicion_flags.some((f) =>
        ["injection_attempt", "html_or_script", "prank_likely", "rumor_unverified"].includes(f),
      )
    ) {
      verificationReasons.add("suspicious");
    }

    const needsVerification =
      aiPriority.needs_human_verification ||
      verificationReasons.size > 0 ||
      extraction.is_disaster_related !== "yes";

    // Rule: A flagged/suspicious report may be critical ONLY if hazard evidence is explicit AND a location is named.
    let level = aiPriority.level;
    const suspiciousFlag = extraction.suspicion_flags.some((f) =>
      ["injection_attempt", "prank_likely", "rumor_unverified"].includes(f),
    );
    if (
      level === "critical" &&
      suspiciousFlag &&
      (!extraction.location || extraction.hazard_signals.length === 0)
    ) {
      level = "medium";
    }
    if (extraction.suspicion_flags.includes("prank_likely")) {
      level = "low";
    }

    return {
      priority: {
        ...aiPriority,
        level,
        needs_human_verification: needsVerification,
        verification_reasons: Array.from(verificationReasons),
      },
      fallbackUsed: false,
    };
  } catch {
    return { priority: deterministic, fallbackUsed: true };
  }
}
