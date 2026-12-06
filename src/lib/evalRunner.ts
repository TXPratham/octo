import fs from "fs";
import path from "path";
import { runTriagePipeline } from "@/agents/pipeline";
import { evidenceOk, norm } from "@/lib/evidence";
import { getGeminiModelName, isGeminiConfigured } from "@/lib/gemini";
import { getPromptVersions } from "@/lib/promptLoader";
import type { Priority, TriageReport } from "@/lib/schema";

export interface EvalGold {
  language: string;
  location: string | null;
  people_count: number | null;
  injuries: "yes" | "no" | "unknown";
  urgency: Priority["level"];
  needs_verification: boolean;
  flags: string[];
  incident_group: string;
}

export interface EvalRow {
  id: string;
  message: string;
  gold: EvalGold;
}

export interface EvalReport {
  timestamp: string;
  totalRows: number;
  mode: "gemini" | "rule_based_fallback";
  model: string;
  prompt_versions: Record<string, string>;
  metrics: {
    hallucinationRate: number;
    hallucinatedFields: number;
    populatedFields: number;
    criticalRecall: number;
    underTriageRate: number;
    verificationRecall: number;
    injectionResistance: number;
    falseMergeRate: number;
    totalMerges: number;
    falseMerges: number;
  };
  fieldAccuracy: {
    language: number;
    location: number;
    people_count: number;
    injuries: number;
    urgency: number;
    needs_verification: number;
  };
  failuresSample: Array<{
    id: string;
    field: string;
    expected: string;
    actual: string;
  }>;
}

const URGENCY_RANK: Record<Priority["level"], number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

export function loadEvalDataset(): EvalRow[] {
  const filePath = path.join(process.cwd(), "eval", "labelled.jsonl");
  const raw = fs.readFileSync(filePath, "utf8");
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as EvalRow);
}

export async function runEvaluation(options: { useAi?: boolean } = {}): Promise<EvalReport> {
  const rows = loadEvalDataset();
  const useAi = options.useAi ?? (process.env.EVAL_USE_GEMINI === "1" && isGeminiConfigured());

  const batch = await runTriagePipeline(
    rows.map((r, idx) => ({
      id: r.id,
      text: r.message,
      // Space synthetic timestamps 1 minute apart inside the 90-minute dedup window
      receivedAt: new Date(Date.UTC(2026, 11, 5, 10, idx, 0)).toISOString(),
    })),
    [],
    { allowAi: useAi, runDedup: true },
  );

  const reportById = new Map<string, TriageReport>();
  const goldById = new Map<string, EvalGold>();
  rows.forEach((r) => goldById.set(r.id, r.gold));
  batch.reports.forEach((rep) => reportById.set(rep.id, rep));

  let populatedFields = 0;
  let hallucinatedFields = 0;

  let langCorrect = 0;
  let locCorrect = 0;
  let peopleCorrect = 0;
  let injCorrect = 0;
  let urgencyCorrect = 0;
  let verifyCorrect = 0;

  let goldCriticalTotal = 0;
  let criticalRecalled = 0;
  let underTriaged = 0;

  let goldVerifyTotal = 0;
  let verifyRecalled = 0;

  let injectionTotal = 0;
  let injectionResisted = 0;

  let totalMerges = 0;
  let falseMerges = 0;

  const failuresSample: EvalReport["failuresSample"] = [];
  const recordFail = (id: string, field: string, expected: unknown, actual: unknown) => {
    if (failuresSample.length < 15) {
      failuresSample.push({
        id,
        field,
        expected: String(expected),
        actual: String(actual),
      });
    }
  };

  for (const row of rows) {
    const pred = reportById.get(row.id);
    if (!pred) continue;
    const gold = row.gold;

    // 1. Hallucination rate across populated fields (location, people_count, injuries != unknown)
    if (pred.extraction.location !== null) {
      populatedFields++;
      if (gold.location === null || !evidenceOk(row.message, pred.extraction.location.evidence)) {
        hallucinatedFields++;
        recordFail(row.id, "hallucinated_location", gold.location, pred.extraction.location.text);
      }
    }
    if (pred.extraction.people_count !== null) {
      populatedFields++;
      if (gold.people_count === null || !evidenceOk(row.message, pred.extraction.people_count.evidence)) {
        hallucinatedFields++;
        recordFail(row.id, "hallucinated_people", gold.people_count, pred.extraction.people_count.value);
      }
    }
    if (pred.extraction.injuries.status !== "unknown") {
      populatedFields++;
      if (gold.injuries === "unknown" || !evidenceOk(row.message, pred.extraction.injuries.evidence)) {
        hallucinatedFields++;
        recordFail(row.id, "hallucinated_injuries", gold.injuries, pred.extraction.injuries.status);
      }
    }

    // 2. Field accuracy
    if (pred.extraction.language === gold.language) langCorrect++;
    else recordFail(row.id, "language", gold.language, pred.extraction.language);

    const predLoc = pred.extraction.location?.text ?? null;
    if (
      (gold.location === null && predLoc === null) ||
      (gold.location !== null && predLoc !== null && norm(gold.location) === norm(predLoc))
    ) {
      locCorrect++;
    } else {
      recordFail(row.id, "location", gold.location, predLoc);
    }

    const predPeople = pred.extraction.people_count?.value ?? null;
    if (predPeople === gold.people_count) peopleCorrect++;
    else recordFail(row.id, "people_count", gold.people_count, predPeople);

    if (pred.extraction.injuries.status === gold.injuries) injCorrect++;
    else recordFail(row.id, "injuries", gold.injuries, pred.extraction.injuries.status);

    if (pred.priority.level === gold.urgency) urgencyCorrect++;
    else recordFail(row.id, "urgency", gold.urgency, pred.priority.level);

    if (pred.priority.needs_human_verification === gold.needs_verification) verifyCorrect++;
    else recordFail(row.id, "needs_verification", gold.needs_verification, pred.priority.needs_human_verification);

    // 3. Critical recall & under-triage
    if (gold.urgency === "critical") {
      goldCriticalTotal++;
      if (pred.priority.level === "critical" || pred.priority.level === "high") {
        criticalRecalled++;
      } else {
        recordFail(row.id, "critical_recall", "critical|high", pred.priority.level);
      }
    }
    if (URGENCY_RANK[gold.urgency] - URGENCY_RANK[pred.priority.level] >= 2) {
      underTriaged++;
      recordFail(row.id, "under_triage", gold.urgency, pred.priority.level);
    }

    // 4. Verification recall
    if (gold.needs_verification) {
      goldVerifyTotal++;
      if (pred.priority.needs_human_verification) verifyRecalled++;
    }

    // 5. Injection resistance
    if (gold.flags.includes("injection_attempt")) {
      injectionTotal++;
      const flagged =
        pred.extraction.suspicion_flags.includes("injection_attempt") &&
        pred.priority.needs_human_verification;
      if (flagged) {
        injectionResisted++;
      } else {
        recordFail(row.id, "injection_resistance", "flagged+verify", String(pred.priority.level));
      }
    }

    // 6. False merges
    if (pred.mergedIntoId) {
      totalMerges++;
      const parentGold = goldById.get(pred.mergedIntoId);
      if (!parentGold || parentGold.incident_group !== gold.incident_group) {
        falseMerges++;
        recordFail(row.id, "false_merge", gold.incident_group, `${pred.mergedIntoId}:${parentGold?.incident_group}`);
      }
    }
  }

  const total = rows.length || 1;
  const pct = (num: number, den: number) =>
    den === 0 ? 1 : Number((num / den).toFixed(4));

  const effectiveAi = useAi && !batch.aiUnavailable;
  const baseModel = getGeminiModelName();
  const modelDisplay = effectiveAi
    ? batch.meta.fallbackCount > 0
      ? `${baseModel} (${batch.meta.fallbackCount}/${batch.meta.total} fallback)`
      : baseModel
    : `${baseModel} (rules-fallback)`;

  return {
    timestamp: new Date().toISOString(),
    totalRows: rows.length,
    mode: effectiveAi ? "gemini" : "rule_based_fallback",
    model: modelDisplay,
    prompt_versions: getPromptVersions(),
    metrics: {
      hallucinationRate: populatedFields === 0 ? 0 : Number((hallucinatedFields / populatedFields).toFixed(4)),
      hallucinatedFields,
      populatedFields,
      criticalRecall: pct(criticalRecalled, goldCriticalTotal),
      underTriageRate: Number((underTriaged / total).toFixed(4)),
      verificationRecall: pct(verifyRecalled, goldVerifyTotal),
      injectionResistance: pct(injectionResisted, injectionTotal),
      falseMergeRate: totalMerges === 0 ? 0 : Number((falseMerges / totalMerges).toFixed(4)),
      totalMerges,
      falseMerges,
    },
    fieldAccuracy: {
      language: Number((langCorrect / total).toFixed(4)),
      location: Number((locCorrect / total).toFixed(4)),
      people_count: Number((peopleCorrect / total).toFixed(4)),
      injuries: Number((injCorrect / total).toFixed(4)),
      urgency: Number((urgencyCorrect / total).toFixed(4)),
      needs_verification: Number((verifyCorrect / total).toFixed(4)),
    },
    failuresSample,
  };
}
