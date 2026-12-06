import crypto from "crypto";
import { runAuditorAgent } from "@/agents/auditor";
import { runDeduperAgent } from "@/agents/deduper";
import { runExtractorAgent } from "@/agents/extractor";
import { runPlannerAgent } from "@/agents/planner";
import { runPrioritizerAgent } from "@/agents/prioritizer";
import { deriveInitialLifecycleState } from "@/config/sla";
import { computePeopleRange, type DedupCandidate } from "@/lib/dedupe";
import { getGeminiModelName } from "@/lib/gemini";
import { maskPii, safeLogMetadata } from "@/lib/pii";
import { getPromptVersions } from "@/lib/promptLoader";
import { runDeterministicPriority } from "@/lib/rules";
import { sanitizeMessage } from "@/lib/sanitize";
import type {
  SecurityEvent,
  TriageBatchResponse,
  TriageReport,
} from "@/lib/schema";
import {
  appendDiagnosticLog,
  type PipelineTraceInputMeta,
  type PipelineTraceStep,
  recordPipelineTrace,
} from "@/lib/traceStore";

export interface TriageInputItem {
  id?: string;
  text: string;
  receivedAt?: string;
}

export interface PipelineExistingCandidate extends DedupCandidate {
  mergedIds?: string[];
  mergedIntoId?: string | null;
  mergedPeopleRange?: { min: number; max: number } | null;
}

interface DedupAnchor {
  report?: TriageReport;
  candidate: DedupCandidate;
  childrenExtractions: TriageReport["extraction"][];
  childrenReports: TriageReport[];
  existingMergedIds: string[];
  existingRange: { min: number; max: number } | null;
}

interface PendingTraceContext {
  traceId: string;
  startPerf: number;
  inputMeta: PipelineTraceInputMeta;
  steps: PipelineTraceStep[];
}

function combinePeopleRange(
  existingRange: { min: number; max: number } | null,
  extractions: TriageReport["extraction"][],
): { min: number; max: number } | null {
  const computed = computePeopleRange(extractions);
  if (!existingRange) return computed;
  if (!computed) return existingRange;
  return {
    min: Math.min(existingRange.min, computed.min),
    max: Math.max(existingRange.max, computed.max),
  };
}

function roundMs(duration: number): number {
  return Math.max(0, Math.round(duration * 100) / 100);
}

export async function runTriagePipeline(
  inputs: TriageInputItem[],
  existingCandidates: PipelineExistingCandidate[] = [],
  options: { allowAi?: boolean; runDedup?: boolean; recordTrace?: boolean } = {},
): Promise<TriageBatchResponse> {
  const allowAi = options.allowAi ?? true;
  const runDedup = options.runDedup ?? true;
  const recordTrace = options.recordTrace ?? true;
  const promptVersions = getPromptVersions();
  const modelName = getGeminiModelName();
  const batchTraceId = `trc_${crypto.randomUUID().slice(0, 8)}`;

  const traceByReportId = new Map<string, PendingTraceContext>();

  // Process each message independently so a failure in one never crashes the batch
  const processed = await Promise.all(
    inputs.map(async (item): Promise<TriageReport> => {
      const start = Date.now();
      const startPerf = performance.now();
      const id = item.id ?? `rep_${crypto.randomUUID().slice(0, 8)}`;
      const reportTraceId = `trc_${crypto.randomUUID().slice(0, 8)}`;
      const receivedAt = item.receivedAt ?? new Date().toISOString();
      const nonce = crypto.randomBytes(12).toString("hex");

      // 1. Sanitize & PII mask BEFORE sending to AI or logging
      const sanitizeInfo = sanitizeMessage(item.text);
      const pii = maskPii(sanitizeInfo.cleanText);

      // Safe server log metadata only (length + hash, never message text)
      const logMeta = safeLogMetadata(item.text);

      // 2. Extractor
      const extStart = performance.now();
      const extRes = await runExtractorAgent(
        pii.maskedText,
        sanitizeInfo,
        nonce,
        allowAi,
      );
      const extMs = roundMs(performance.now() - extStart);

      let fallbackUsed = extRes.fallbackUsed;

      // 3. Prioritizer
      const priStart = performance.now();
      const priRes = await runPrioritizerAgent(
        extRes.extraction,
        fallbackUsed,
        nonce,
        allowAi,
      );
      const priMs = roundMs(performance.now() - priStart);
      fallbackUsed = fallbackUsed || priRes.fallbackUsed;

      // 4. Planner (suggestions only)
      const planStart = performance.now();
      const planRes = await runPlannerAgent(
        extRes.extraction,
        priRes.priority,
        fallbackUsed,
        nonce,
        allowAi,
      );
      const planMs = roundMs(performance.now() - planStart);
      fallbackUsed = fallbackUsed || planRes.fallbackUsed;

      // 5. Auditor
      const audStart = performance.now();
      const audit = await runAuditorAgent(
        pii.maskedText,
        extRes.extraction,
        priRes.priority,
        planRes.plan,
        sanitizeInfo,
        fallbackUsed,
        nonce,
        allowAi,
      );
      const audMs = roundMs(performance.now() - audStart);

      const finalPriority = { ...priRes.priority };
      if (fallbackUsed) {
        finalPriority.needs_human_verification = true;
        if (!finalPriority.verification_reasons.includes("fallback_used")) {
          finalPriority.verification_reasons = [
            ...finalPriority.verification_reasons,
            "fallback_used",
          ];
        }
      }
      if (audit.verdict !== "pass") {
        finalPriority.needs_human_verification = true;
        if (!finalPriority.verification_reasons.includes("auditor_flag")) {
          finalPriority.verification_reasons = [
            ...finalPriority.verification_reasons,
            "auditor_flag",
          ];
        }
      }

      const lifecycleState = deriveInitialLifecycleState(
        finalPriority.needs_human_verification,
      );

      // Collect visible security events
      const securityEvents: SecurityEvent[] = [];
      if (
        sanitizeInfo.hasInjectionHeuristics ||
        extRes.extraction.suspicion_flags.includes("injection_attempt")
      ) {
        securityEvents.push({
          type: "injection_attempt",
          message: "Prompt injection attempt neutralized and forced to human verification.",
        });
      }
      if (
        sanitizeInfo.hasHtmlOrScript ||
        extRes.extraction.suspicion_flags.includes("html_or_script")
      ) {
        securityEvents.push({
          type: "html_or_script",
          message: "HTML/script payload detected and rendered strictly as escaped plain text.",
        });
      }
      if (pii.hasPii) {
        securityEvents.push({
          type: "pii_detected",
          message: `Masked ${pii.piiTypes.join(", ")} before AI processing and in UI.`,
        });
      }
      if (extRes.hallucinationBlocked > 0) {
        securityEvents.push({
          type: "hallucination_blocked",
          message: `Blocked ${extRes.hallucinationBlocked} ungrounded field(s): ${extRes.blockedFields.join(", ")}.`,
        });
      }
      if (extRes.schemaViolation) {
        securityEvents.push({
          type: "schema_violation",
          message: "AI output failed strict Zod schema validation; fell back to rules engine.",
        });
      }
      if (audit.verdict !== "pass") {
        securityEvents.push({
          type: "auditor_disagreement",
          message: audit.security_alerts[0] || `Auditor verdict: ${audit.verdict}.`,
        });
      }
      if (fallbackUsed) {
        securityEvents.push({
          type: "ai_unavailable",
          message: "Rule-based fallback used (lower confidence).",
        });
      }

      traceByReportId.set(id, {
        traceId: reportTraceId,
        startPerf,
        inputMeta: {
          length: logMeta.length,
          sha256_prefix: logMeta.sha256_prefix,
          hasPii: pii.hasPii,
          piiTypes: pii.piiTypes,
          truncated: sanitizeInfo.truncated,
          maskedPreview: pii.maskedText.slice(0, 120),
        },
        steps: [
          {
            agent: "extractor",
            promptVersion: promptVersions.extractor ?? "1.0.0",
            status: extRes.fallbackUsed ? "fallback" : "ok",
            fallbackUsed: extRes.fallbackUsed,
            durationMs: extMs,
            output: {
              language: extRes.extraction.language,
              location: extRes.extraction.location,
              people_count: extRes.extraction.people_count,
              injuries: extRes.extraction.injuries,
              hazard_signals: extRes.extraction.hazard_signals,
              resources_needed: extRes.extraction.resources_needed,
              suspicion_flags: extRes.extraction.suspicion_flags,
              hallucinationBlocked: extRes.hallucinationBlocked,
            },
          },
          {
            agent: "prioritizer",
            promptVersion: promptVersions.prioritizer ?? "1.0.0",
            status: priRes.fallbackUsed ? "fallback" : "ok",
            fallbackUsed: priRes.fallbackUsed,
            durationMs: priMs,
            output: finalPriority,
          },
          {
            agent: "planner",
            promptVersion: promptVersions.planner ?? "1.1.0",
            status: planRes.fallbackUsed ? "fallback" : "ok",
            fallbackUsed: planRes.fallbackUsed,
            durationMs: planMs,
            output: planRes.plan,
          },
          {
            agent: "auditor",
            promptVersion: promptVersions.auditor ?? "1.0.0",
            status: audit.verdict === "pass" ? (fallbackUsed ? "fallback" : "ok") : "flagged",
            fallbackUsed,
            durationMs: audMs,
            output: audit,
          },
        ],
      });

      return {
        id,
        receivedAt,
        maskedText: pii.maskedText,
        originalText: sanitizeInfo.cleanText,
        hasPii: pii.hasPii,
        piiTypes: pii.piiTypes,
        extraction: extRes.extraction,
        priority: finalPriority,
        plan: planRes.plan,
        audit,
        fallbackUsed,
        hallucinationBlockedCount: extRes.hallucinationBlocked,
        securityEvents,
        mergedIds: [id],
        mergedPeopleRange: extRes.extraction.people_count
          ? {
              min: extRes.extraction.people_count.value,
              max: extRes.extraction.people_count.value,
            }
          : null,
        operatorStatus: "pending",
        lifecycleState,
        traceId: reportTraceId,
        verifiedCoordinates: null,
        meta: {
          model: fallbackUsed ? `${modelName} (rules-fallback)` : modelName,
          prompt_versions: promptVersions,
          processing_ms: Date.now() - start,
        },
      };
    }),
  );

  // 6. Deduper across existing reports + newly processed reports
  let finalReports = processed;
  const dedupInfoById = new Map<
    string,
    {
      durationMs: number;
      advisorUsed: boolean;
      shouldMerge: boolean;
      mergedIntoId: string | null;
      reason: string;
    }
  >();

  if (runDedup) {
    const anchors: DedupAnchor[] = [];
    const anchorById = new Map<string, DedupAnchor>();

    for (const c of existingCandidates) {
      if (c.mergedIntoId) continue;
      const candidate: DedupCandidate = {
        id: c.id,
        receivedAt: c.receivedAt,
        maskedText: c.maskedText,
        extraction: c.extraction,
        priority: c.priority ?? runDeterministicPriority(c.extraction, false),
      };
      const anchor: DedupAnchor = {
        candidate,
        childrenExtractions: [c.extraction],
        childrenReports: [],
        existingMergedIds: Array.from(new Set([c.id, ...(c.mergedIds ?? [])])),
        existingRange: c.mergedPeopleRange ?? null,
      };
      anchors.push(anchor);
      anchorById.set(c.id, anchor);
    }

    // Fold any already-merged child candidates into their primary anchor so counts stay accurate
    for (const c of existingCandidates) {
      if (!c.mergedIntoId) continue;
      const parentAnchor = anchorById.get(c.mergedIntoId);
      if (parentAnchor) {
        parentAnchor.childrenExtractions.push(c.extraction);
        if (!parentAnchor.existingMergedIds.includes(c.id)) {
          parentAnchor.existingMergedIds.push(c.id);
        }
      }
    }

    const dedupedReports: TriageReport[] = [];

    for (const report of processed) {
      const dedupStart = performance.now();
      const candidate: DedupCandidate = {
        id: report.id,
        receivedAt: report.receivedAt,
        maskedText: report.maskedText,
        extraction: report.extraction,
        priority: report.priority,
      };

      let mergedIntoExisting = false;
      let lastReason = "No matching primary incident within location/time window.";
      let anyAdvisorUsed = false;

      for (const anchor of anchors) {
        if (anchor.candidate.id === candidate.id) continue;
        const decision = await runDeduperAgent(
          anchor.candidate,
          candidate,
          crypto.randomBytes(8).toString("hex"),
          allowAi && !report.fallbackUsed,
        );
        anyAdvisorUsed = anyAdvisorUsed || decision.advisorUsed;
        lastReason = decision.reason;

        if (decision.shouldMerge) {
          mergedIntoExisting = true;
          anchor.childrenExtractions.push(report.extraction);
          anchor.childrenReports.push(report);

          const range = combinePeopleRange(anchor.existingRange, anchor.childrenExtractions);
          const mergedIds = Array.from(
            new Set([
              ...anchor.existingMergedIds,
              ...(anchor.report?.mergedIds ?? []),
              report.id,
            ]),
          );
          anchor.existingMergedIds = mergedIds;

          if (anchor.report) {
            anchor.report.mergedIds = mergedIds;
            anchor.report.mergedPeopleRange = range;
          }

          for (const child of anchor.childrenReports) {
            child.mergedIntoId = anchor.candidate.id;
            child.mergedIds = mergedIds;
            child.mergedPeopleRange = range;
          }
          break;
        }
      }

      if (!mergedIntoExisting) {
        const anchor: DedupAnchor = {
          report,
          candidate,
          childrenExtractions: [report.extraction],
          childrenReports: [],
          existingMergedIds: [report.id],
          existingRange: null,
        };
        anchors.push(anchor);
        anchorById.set(report.id, anchor);
      }

      dedupInfoById.set(report.id, {
        durationMs: roundMs(performance.now() - dedupStart),
        advisorUsed: anyAdvisorUsed,
        shouldMerge: mergedIntoExisting,
        mergedIntoId: report.mergedIntoId ?? null,
        reason: lastReason,
      });

      dedupedReports.push(report);
    }

    finalReports = dedupedReports;
  }

  if (recordTrace) {
    for (const report of finalReports) {
      const ctx = traceByReportId.get(report.id);
      if (!ctx) continue;

      const dedupMeta = dedupInfoById.get(report.id);
      const deduperVersion =
        promptVersions["deduper-advisor"] ?? promptVersions.deduper ?? "1.0.0";
      const deduperStep: PipelineTraceStep = runDedup
        ? {
            agent: "deduper",
            promptVersion: deduperVersion,
            status: dedupMeta?.advisorUsed ? "ok" : "fallback",
            fallbackUsed: !dedupMeta?.advisorUsed,
            durationMs: dedupMeta?.durationMs ?? 0,
            output: {
              mergedIntoId: report.mergedIntoId ?? null,
              mergedIds: report.mergedIds,
              shouldMerge: dedupMeta?.shouldMerge ?? false,
              advisorUsed: dedupMeta?.advisorUsed ?? false,
              reason: dedupMeta?.reason ?? "No duplicate found.",
            },
          }
        : {
            agent: "deduper",
            promptVersion: deduperVersion,
            status: "skipped",
            fallbackUsed: false,
            durationMs: 0,
            output: { skipped: true },
          };

      const totalDurationMs = roundMs(performance.now() - ctx.startPerf);
      recordPipelineTrace({
        traceId: ctx.traceId,
        batchTraceId,
        reportId: report.id,
        timestamp: report.receivedAt,
        model: report.meta.model,
        promptVersions,
        fallbackUsed: report.fallbackUsed,
        totalDurationMs,
        inputMeta: ctx.inputMeta,
        steps: [...ctx.steps, deduperStep],
      });

      appendDiagnosticLog({
        category: "triage",
        level: report.fallbackUsed ? "warn" : "info",
        route: "/api/triage",
        message: `Processed ${report.id} (${report.priority.level}, ${report.lifecycleState ?? "triaged"}${report.fallbackUsed ? ", fallback" : ""})`,
        metadata: {
          traceId: ctx.traceId,
          batchTraceId,
          reportId: report.id,
          priority: report.priority.level,
          lifecycleState: report.lifecycleState,
          fallbackUsed: report.fallbackUsed,
          totalDurationMs,
        },
      });
    }
  }

  const fallbackCount = finalReports.filter((r) => r.fallbackUsed).length;
  return {
    reports: finalReports,
    aiUnavailable: fallbackCount === finalReports.length && finalReports.length > 0,
    traceId: batchTraceId,
    meta: {
      model: modelName,
      prompt_versions: promptVersions,
      total: finalReports.length,
      fallbackCount,
    },
  };
}
