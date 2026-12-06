import {
  getTeamAvailability,
  type PhysicalTeamKind,
  SIMULATED_RESOURCE_REGISTRY,
  type SimulatedResource,
} from "@/lib/controlRoom";
import { callGeminiStructured, isGeminiConfigured } from "@/lib/gemini";
import { containsUnmaskedPii, maskPii } from "@/lib/pii";
import { buildSystemInstruction } from "@/lib/promptLoader";
import { runDeterministicPlan } from "@/lib/rules";
import { type Extraction, type Plan, PlanSchema, type Priority } from "@/lib/schema";

export function sanitizePlanLanguage(text: string): string {
  const masked = containsUnmaskedPii(text) ? maskPii(text).maskedText : text;
  return masked
    .replace(
      /\b(no\s+auto-dispatch(?:ing|ed)?|(?:auto-)?dispatch(?:es|ing|ed)?|send(?:s|ing)?|sent|deploy(?:s|ing|ed)?|on\s+the\s+way)\b/gi,
      (match) => (/^no\s+auto-dispatch(?:ing)?$/i.test(match) ? match : "consider"),
    )
    .slice(0, 200);
}

function getExpectedTeamsForExtraction(extraction: Extraction): PhysicalTeamKind[] {
  const hazards = new Set(extraction.hazard_signals.map((h) => h.signal));
  const resources = new Set(extraction.resources_needed.map((r) => r.type));
  const expected: PhysicalTeamKind[] = [];

  if (resources.has("boat") || hazards.has("water_rising")) {
    expected.push("rescue_boat");
  }
  if (
    resources.has("ambulance") ||
    hazards.has("medical_emergency") ||
    hazards.has("snakebite") ||
    extraction.injuries.status === "yes"
  ) {
    expected.push("ambulance");
  }
  if (resources.has("medical") || resources.has("oxygen") || hazards.has("snakebite")) {
    expected.push("medical_team");
  }
  if (
    hazards.has("trapped") ||
    hazards.has("collapse") ||
    hazards.has("fire") ||
    resources.has("rescue_team")
  ) {
    expected.push("specialist_rescue");
  }
  if (resources.has("food") || resources.has("water") || hazards.has("no_food_water")) {
    expected.push("relief_supplies");
  }
  if (resources.has("shelter")) {
    expected.push("shelter_coordination");
  }
  if (resources.has("power") || hazards.has("power_outage")) {
    expected.push("power_utility");
  }
  if (hazards.has("blocked_road")) {
    expected.push("police_traffic");
  }
  return expected;
}

export async function runPlannerAgent(
  extraction: Extraction,
  priority: Priority,
  fallbackUsed: boolean,
  nonce: string,
  allowAi: boolean = true,
  registry: readonly SimulatedResource[] = SIMULATED_RESOURCE_REGISTRY,
): Promise<{ plan: Plan; fallbackUsed: boolean }> {
  const deterministic = runDeterministicPlan(extraction, priority, registry);

  if (fallbackUsed || !allowAi || !isGeminiConfigured()) {
    return { plan: deterministic, fallbackUsed };
  }

  try {
    const systemInstruction = buildSystemInstruction("planner", nonce);
    const simulatedSummary = registry.map((r) => ({
      team: r.kind,
      availableUnits: r.availableUnits,
      totalUnits: r.totalUnits,
      status: r.status,
      simulated: true,
    }));

    const aiPlan = await callGeminiStructured({
      systemInstruction,
      userContent: JSON.stringify({
        extraction,
        priority,
        simulated_resources: simulatedSummary,
      }),
      schema: PlanSchema,
    });

    const needsLocationVerify =
      !extraction.location || extraction.location.precision === "vague";
    const shortages: string[] = [];
    const grounded: Plan["suggestions"] = [];
    const seenTeams = new Set<string>();

    if (priority.level === "low") {
      if (needsLocationVerify) {
        const aiCallback = aiPlan.suggestions.find((s) => s.team === "call_back_to_verify");
        grounded.push({
          rank: 1,
          team: "call_back_to_verify",
          rationale: aiCallback
            ? sanitizePlanLanguage(aiCallback.rationale)
            : "Consider calling back to confirm exact location before routing teams.",
        });
      }
    } else {
      for (const expectedTeam of getExpectedTeamsForExtraction(extraction)) {
        if (getTeamAvailability(expectedTeam, registry) < 1) {
          if (!shortages.includes(expectedTeam)) {
            shortages.push(expectedTeam);
          }
        }
      }

      const sortedSuggestions = [...aiPlan.suggestions].sort((a, b) => a.rank - b.rank);
      for (const item of sortedSuggestions) {
        if (seenTeams.has(item.team)) continue;
        if (item.team === "call_back_to_verify") {
          seenTeams.add(item.team);
          grounded.push({
            rank: grounded.length + 1,
            team: "call_back_to_verify",
            rationale: sanitizePlanLanguage(item.rationale),
          });
          continue;
        }

        const avail = getTeamAvailability(item.team, registry);
        if (avail < 1) {
          if (!shortages.includes(item.team)) {
            shortages.push(item.team);
          }
          continue;
        }

        seenTeams.add(item.team);
        grounded.push({
          rank: grounded.length + 1,
          team: item.team,
          rationale: sanitizePlanLanguage(item.rationale),
          available_units: avail,
          simulated: true,
        });
      }
    }

    let finalSuggestions = grounded;
    if (needsLocationVerify && finalSuggestions[0]?.team !== "call_back_to_verify") {
      const withoutCallback = finalSuggestions
        .filter((s) => s.team !== "call_back_to_verify")
        .slice(0, 4);
      finalSuggestions = [
        {
          rank: 1,
          team: "call_back_to_verify",
          rationale: "Consider calling back to verify exact location first.",
        },
        ...withoutCallback,
      ];
    }

    const renumbered = finalSuggestions.slice(0, 5).map((s, idx) => ({
      ...s,
      rank: idx + 1,
    }));

    const blockedParts: string[] = [];
    if (needsLocationVerify) {
      blockedParts.push("Location must be verified first.");
    }
    if (shortages.length > 0) {
      blockedParts.push(
        `SIMULATED resource shortage: 0 available units for ${shortages.join(", ")} (no auto-dispatch).`,
      );
    }

    let finalBlockedReason: string | null =
      blockedParts.length > 0 ? blockedParts.join(" ").slice(0, 200) : null;

    if (aiPlan.blocked_reason) {
      const sanitizedAiReason = sanitizePlanLanguage(aiPlan.blocked_reason).trim();
      const extraAiReason = needsLocationVerify
        ? sanitizedAiReason.replace(/^location must be verified first\.?\s*/i, "").trim()
        : sanitizedAiReason;
      const alreadyHasShortage =
        shortages.length > 0 && /shortage/i.test(extraAiReason);
      if (extraAiReason && !alreadyHasShortage) {
        if (!finalBlockedReason) {
          finalBlockedReason = extraAiReason.slice(0, 200);
        } else {
          const remaining = 200 - finalBlockedReason.length - 1;
          if (remaining > 0) {
            finalBlockedReason = `${finalBlockedReason} ${extraAiReason.slice(0, remaining)}`;
          }
        }
      }
    }

    return {
      plan: {
        suggestions: renumbered,
        requires_operator_confirmation: true,
        blocked_reason: finalBlockedReason,
      },
      fallbackUsed: false,
    };
  } catch {
    return { plan: deterministic, fallbackUsed: true };
  }
}
