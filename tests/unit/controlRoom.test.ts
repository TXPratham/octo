import { afterEach, describe, expect, it } from "vitest";
import { runPlannerAgent, sanitizePlanLanguage } from "@/agents/planner";
import { runTriagePipeline } from "@/agents/pipeline";
import {
  evaluateSlaStatus,
  formatDurationCompact,
  getOldestUnverifiedCriticalAgeMs,
  getOldestUnverifiedCriticalSummary,
  SLA_THRESHOLDS_MINUTES,
  type SlaReportLike,
} from "@/config/sla";
import {
  buildDraftPublicAlert,
  findCorroboratingSensors,
  generateDeterministicSitRep,
  getSensorTimestampIso,
  isSensorStale,
  SIMULATED_AGENCY_DIRECTORY,
  SIMULATED_COMMS_CHANNELS,
  SIMULATED_RESOURCE_REGISTRY,
  SIMULATED_SENSORS,
  stampDraftAlertSupervisorApproval,
} from "@/lib/controlRoom";
import { setGeminiRunnerForTest } from "@/lib/gemini";
import { containsUnmaskedPii } from "@/lib/pii";
import {
  runDeterministicPlan,
  runDeterministicPriority,
  runRuleBasedExtraction,
} from "@/lib/rules";
import { sanitizeMessage } from "@/lib/sanitize";
import { PlanSchema } from "@/lib/schema";
import {
  appendDiagnosticLog,
  getDiagnosticsSnapshot,
  getRecentDiagnosticLogs,
  getRecentTraces,
  MAX_DIAGNOSTIC_LOGS,
  MAX_TRACES,
  recordPipelineTrace,
  resetTraceStore,
} from "@/lib/traceStore";

afterEach(() => {
  setGeminiRunnerForTest(null);
  delete process.env.GEMINI_API_KEY;
  resetTraceStore();
});

describe("SLA escalation timers & oldest unverified Critical timer", () => {
  const anchorMs = Date.parse("2026-12-05T18:00:00.000Z");

  it("defines expected per-priority thresholds", () => {
    expect(SLA_THRESHOLDS_MINUTES.critical).toEqual({
      verifyMinutes: 5,
      actionMinutes: 15,
      resolveMinutes: 60,
    });
    expect(SLA_THRESHOLDS_MINUTES.high).toEqual({
      verifyMinutes: 15,
      actionMinutes: 30,
      resolveMinutes: 120,
    });
    expect(SLA_THRESHOLDS_MINUTES.medium).toEqual({
      verifyMinutes: 45,
      actionMinutes: 90,
      resolveMinutes: 240,
    });
    expect(SLA_THRESHOLDS_MINUTES.low).toEqual({
      verifyMinutes: 120,
      actionMinutes: 240,
      resolveMinutes: 480,
    });
  });

  it("evaluates ok -> warning -> breached and closed SLA states accurately", () => {
    const mkReport = (
      minutesAgo: number,
      lifecycleState: SlaReportLike["lifecycleState"],
      operatorStatus: SlaReportLike["operatorStatus"] = "pending",
    ): SlaReportLike => ({
      id: "r1",
      receivedAt: new Date(anchorMs - minutesAgo * 60_000).toISOString(),
      operatorStatus,
      lifecycleState,
      priority: { level: "critical", needs_human_verification: true },
    });

    expect(evaluateSlaStatus(mkReport(2, "needs_verification"), anchorMs).level).toBe("ok");
    expect(evaluateSlaStatus(mkReport(4, "needs_verification"), anchorMs).level).toBe("warning");
    expect(evaluateSlaStatus(mkReport(6, "needs_verification"), anchorMs).level).toBe("breached");
    expect(evaluateSlaStatus(mkReport(10, "verified", "confirmed"), anchorMs).level).toBe("ok");
    expect(evaluateSlaStatus(mkReport(20, "verified", "confirmed"), anchorMs).level).toBe("breached");
    expect(evaluateSlaStatus(mkReport(120, "resolved", "confirmed"), anchorMs).level).toBe("closed");
    expect(evaluateSlaStatus(mkReport(120, "rejected", "rejected"), anchorMs).level).toBe("closed");
  });

  it("computes oldest unverified Critical age ignoring merged children and clamping negative skew", () => {
    expect(getOldestUnverifiedCriticalAgeMs([], anchorMs)).toBeNull();

    const onlyHigh: SlaReportLike[] = [
      {
        id: "h1",
        receivedAt: new Date(anchorMs - 20 * 60_000).toISOString(),
        operatorStatus: "pending",
        lifecycleState: "needs_verification",
        priority: { level: "high", needs_human_verification: true },
      },
    ];
    expect(getOldestUnverifiedCriticalAgeMs(onlyHigh, anchorMs)).toBeNull();

    const reports: SlaReportLike[] = [
      {
        id: "c_verified",
        receivedAt: new Date(anchorMs - 40 * 60_000).toISOString(),
        operatorStatus: "confirmed",
        lifecycleState: "verified",
        priority: { level: "critical", needs_human_verification: false },
      },
      {
        id: "c_child",
        receivedAt: new Date(anchorMs - 35 * 60_000).toISOString(),
        mergedIntoId: "c_primary",
        operatorStatus: "pending",
        lifecycleState: "needs_verification",
        priority: { level: "critical", needs_human_verification: true },
      },
      {
        id: "c_primary",
        receivedAt: new Date(anchorMs - 12 * 60_000).toISOString(),
        operatorStatus: "pending",
        lifecycleState: "needs_verification",
        priority: { level: "critical", needs_human_verification: true },
      },
      {
        id: "c_newer",
        receivedAt: new Date(anchorMs - 3 * 60_000).toISOString(),
        operatorStatus: "pending",
        lifecycleState: "triaged",
        priority: { level: "critical", needs_human_verification: false },
      },
    ];

    expect(getOldestUnverifiedCriticalAgeMs(reports, anchorMs)).toBe(12 * 60_000);

    // Negative clock skew clamp
    const futureReport: SlaReportLike[] = [
      {
        id: "c_future",
        receivedAt: new Date(anchorMs + 10_000).toISOString(),
        operatorStatus: "pending",
        lifecycleState: "needs_verification",
        priority: { level: "critical", needs_human_verification: true },
      },
    ];
    expect(getOldestUnverifiedCriticalAgeMs(futureReport, anchorMs)).toBe(0);
    expect(formatDurationCompact(4 * 60_000 + 5_000)).toBe("04m 05s");

    // Empty-string mergedIntoId is treated consistently as unmerged, and invalid dates are excluded from count
    const emptyMergedAndInvalidDate: SlaReportLike[] = [
      {
        id: "c_empty_merged",
        receivedAt: new Date(anchorMs - 10 * 60_000).toISOString(),
        mergedIntoId: "",
        operatorStatus: "pending",
        lifecycleState: "needs_verification",
        priority: { level: "critical", needs_human_verification: true },
      },
      {
        id: "c_bad_date",
        receivedAt: "not-a-valid-date",
        operatorStatus: "pending",
        lifecycleState: "needs_verification",
        priority: { level: "critical", needs_human_verification: true },
      },
    ];
    expect(getOldestUnverifiedCriticalAgeMs(emptyMergedAndInvalidDate, anchorMs)).toBe(10 * 60_000);
    expect(getOldestUnverifiedCriticalSummary(emptyMergedAndInvalidDate, anchorMs)).toEqual({
      ageMs: 10 * 60_000,
      reportId: "c_empty_merged",
      count: 1,
    });
    expect(
      getOldestUnverifiedCriticalSummary(
        [
          {
            id: "only_bad",
            receivedAt: "not-a-valid-date",
            operatorStatus: "pending",
            lifecycleState: "needs_verification",
            priority: { level: "critical", needs_human_verification: true },
          },
        ],
        anchorMs,
      ),
    ).toEqual({
      ageMs: null,
      reportId: null,
      count: 0,
    });

    // Non-finite nowMs (e.g., NaN) returns null rather than NaN
    expect(getOldestUnverifiedCriticalAgeMs(reports, Number.NaN)).toBeNull();
    expect(getOldestUnverifiedCriticalSummary(reports, Number.NaN).ageMs).toBeNull();
  });
});

describe("Simulated resource registry & Planner grounding", () => {
  it("covers all 8 physical teams with SIMULATED labels, >=1 units, and valid map categories", () => {
    expect(SIMULATED_RESOURCE_REGISTRY).toHaveLength(8);
    for (const r of SIMULATED_RESOURCE_REGISTRY) {
      expect(r.simulated).toBe(true);
      expect(r.simulatedLabel).toBe("SIMULATED");
      expect(r.label).toContain("SIMULATED");
      expect(r.availableUnits).toBeGreaterThanOrEqual(1);
      expect(r.totalUnits).toBeGreaterThanOrEqual(r.availableUnits);
      expect(["rescuer", "ambulance", "vehicle"]).toContain(r.mapCategory);
    }
  });

  it("excludes 0-unit teams and records an explicit SIMULATED shortage notice", async () => {
    const san = sanitizeMessage(
      "Pregnant wife, labour pain started, road blocked by water near Ganga Nagar bridge, need boat + ambulance",
    );
    const extraction = runRuleBasedExtraction(san.cleanText, san);
    const priority = runDeterministicPriority(extraction, true);

    const depletedRegistry = SIMULATED_RESOURCE_REGISTRY.map((item) =>
      item.kind === "rescue_boat" || item.kind === "ambulance"
        ? { ...item, availableUnits: 0, status: "depleted" as const }
        : item,
    );

    const plan = runDeterministicPlan(extraction, priority, depletedRegistry);
    expect(plan.requires_operator_confirmation).toBe(true);
    expect(plan.suggestions.some((s) => s.team === "rescue_boat")).toBe(false);
    expect(plan.suggestions.some((s) => s.team === "ambulance")).toBe(false);
    expect(plan.blocked_reason).toContain("SIMULATED");
    expect(plan.blocked_reason).toContain("rescue_boat");

    // Also test Gemini Planner grounding & language sanitization with mocked AI
    process.env.GEMINI_API_KEY = "test-fake-key-only-for-mocked-unit-test";
    setGeminiRunnerForTest(async ({ schema }) => {
      const s: unknown = schema;
      if (s === PlanSchema) {
        return {
          suggestions: [
            {
              rank: 1,
              team: "rescue_boat",
              rationale: "Dispatching boat immediately, sent unit on the way.",
            },
            {
              rank: 2,
              team: "police_traffic",
              rationale: "Sending traffic patrol on the way to clear road.",
            },
          ],
          requires_operator_confirmation: true,
          blocked_reason: null,
        } as never;
      }
      throw new Error("Unexpected schema");
    });

    const aiGrounded = await runPlannerAgent(
      extraction,
      priority,
      false,
      "nonce123",
      true,
      depletedRegistry,
    );
    expect(aiGrounded.fallbackUsed).toBe(false);
    expect(aiGrounded.plan.requires_operator_confirmation).toBe(true);
    expect(aiGrounded.plan.suggestions.some((s) => s.team === "rescue_boat")).toBe(false);
    expect(aiGrounded.plan.suggestions[0]?.team).toBe("police_traffic");
    expect(aiGrounded.plan.suggestions[0]?.rationale.toLowerCase()).not.toContain("sending");
    expect(aiGrounded.plan.suggestions[0]?.rationale.toLowerCase()).not.toContain("on the way");
    expect(aiGrounded.plan.suggestions[0]?.rationale.toLowerCase()).toContain("consider");
    expect(aiGrounded.plan.blocked_reason).toContain("SIMULATED");
  });

  it("keeps call_back_to_verify at rank 1 when location is missing even if all field units are 0", () => {
    const san = sanitizeMessage("bhai paani ghar me ghus gaya, 3 log phase hain, bachao");
    const extraction = runRuleBasedExtraction(san.cleanText, san);
    const priority = runDeterministicPriority(extraction, true);
    const allZero = SIMULATED_RESOURCE_REGISTRY.map((r) => ({
      ...r,
      availableUnits: 0,
      status: "depleted" as const,
    }));

    const plan = runDeterministicPlan(extraction, priority, allZero);
    expect(plan.suggestions[0]?.team).toBe("call_back_to_verify");
    expect(plan.requires_operator_confirmation).toBe(true);
    expect(plan.blocked_reason).toContain("Location must be verified first.");
  });

  it("preserves mandatory location/shortage blockers ahead of AI blocked_reason and sanitizes base-verb dispatch/send while keeping no auto-dispatch", async () => {
    process.env.GEMINI_API_KEY = "test-fake-key-only-for-mocked-unit-test";

    const locSan = sanitizeMessage("Water rising at Ganga Nagar bridge, need boat");
    const locExt = runRuleBasedExtraction(locSan.cleanText, locSan);
    const locPri = runDeterministicPriority(locExt, false);

    const noLocSan = sanitizeMessage("bhai paani ghar me ghus gaya, 3 log phase hain, bachao");
    const noLocExt = runRuleBasedExtraction(noLocSan.cleanText, noLocSan);
    const noLocPri = runDeterministicPriority(noLocExt, false);

    const depletedBoat = SIMULATED_RESOURCE_REGISTRY.map((item) =>
      item.kind === "rescue_boat"
        ? { ...item, availableUnits: 0, status: "depleted" as const }
        : item,
    );

    // Case 1: 200-char AI blocked_reason + 0-unit shortage + base-verb Dispatch/Send
    setGeminiRunnerForTest(async ({ schema }) => {
      const s: unknown = schema;
      if (s === PlanSchema) {
        return {
          suggestions: [
            { rank: 1, team: "rescue_boat", rationale: "Dispatch boat now." },
            { rank: 2, team: "ambulance", rationale: "Dispatch ambulance and send crew (no auto-dispatch)." },
          ],
          requires_operator_confirmation: true,
          blocked_reason: "X".repeat(200),
        } as never;
      }
      throw new Error("Unexpected schema");
    });

    const resShortage = await runPlannerAgent(locExt, locPri, false, "nonce_s", true, depletedBoat);
    expect(resShortage.plan.blocked_reason).toBeTruthy();
    expect(resShortage.plan.blocked_reason!.length).toBeLessThanOrEqual(200);
    expect(resShortage.plan.blocked_reason).toContain(
      "SIMULATED resource shortage: 0 available units for rescue_boat (no auto-dispatch).",
    );
    const ambRationale = resShortage.plan.suggestions[0]?.rationale ?? "";
    expect(ambRationale).toContain("no auto-dispatch");
    expect(ambRationale).not.toMatch(/(?<!auto-)\bDispatch\b/i);
    expect(ambRationale).not.toMatch(/\bsend\b/i);
    expect(ambRationale.toLowerCase()).toContain("consider");

    // Case 2: missing location + non-location AI blocked_reason
    setGeminiRunnerForTest(async ({ schema }) => {
      const s: unknown = schema;
      if (s === PlanSchema) {
        return {
          suggestions: [],
          requires_operator_confirmation: true,
          blocked_reason: "Waiting for weather clearance.",
        } as never;
      }
      throw new Error("Unexpected schema");
    });

    const resMissingLoc = await runPlannerAgent(noLocExt, noLocPri, false, "nonce_l", true, depletedBoat);
    expect(resMissingLoc.plan.suggestions[0]?.team).toBe("call_back_to_verify");
    expect(resMissingLoc.plan.blocked_reason).toContain("Location must be verified first.");
    expect(resMissingLoc.plan.blocked_reason).toContain("Waiting for weather clearance.");
  });

  it("sanitizes Auto-dispatch, dispatches/sends/deploy verbs, suppresses physical teams on low priority, and emits SIMULATED shortage when AI returns empty suggestions", async () => {
    expect(sanitizePlanLanguage("Auto-dispatch boat now").toLowerCase()).not.toContain("dispatch");
    expect(sanitizePlanLanguage("Auto-dispatch boat now").toLowerCase()).toContain("consider");
    expect(sanitizePlanLanguage("Consider boat (no auto-dispatch).")).toContain("no auto-dispatch");
    expect(sanitizePlanLanguage("No auto-dispatching boat.")).toContain("No auto-dispatching");
    expect(sanitizePlanLanguage("Control dispatches and sends team; deploy and deploying now, deployed unit.")).not.toMatch(
      /\b(dispatches|sends|deploy|deploying|deployed)\b/i,
    );

    process.env.GEMINI_API_KEY = "test-fake-key-only-for-mocked-unit-test";
    const locSan = sanitizeMessage("Water rising at Ganga Nagar bridge, need boat");
    const locExt = runRuleBasedExtraction(locSan.cleanText, locSan);
    const locPri = runDeterministicPriority(locExt, false);
    const lowPri = { ...locPri, level: "low" as const };

    const depletedBoat = SIMULATED_RESOURCE_REGISTRY.map((item) =>
      item.kind === "rescue_boat"
        ? { ...item, availableUnits: 0, status: "depleted" as const }
        : item,
    );

    // 1. Low priority suppresses AI physical teams
    setGeminiRunnerForTest(async ({ schema }) => {
      const s: unknown = schema;
      if (s === PlanSchema) {
        return {
          suggestions: [
            { rank: 1, team: "relief_supplies", rationale: "Auto-dispatch and send food immediately." },
          ],
          requires_operator_confirmation: true,
          blocked_reason: null,
        } as never;
      }
      throw new Error("Unexpected schema");
    });

    const lowPlan = await runPlannerAgent(locExt, lowPri, false, "nonce_low", true, depletedBoat);
    expect(lowPlan.fallbackUsed).toBe(false);
    expect(lowPlan.plan.suggestions).toEqual([]);

    // 2. Empty AI suggestions + blocked_reason: null still emits SIMULATED shortage when matching unit is 0
    setGeminiRunnerForTest(async ({ schema }) => {
      const s: unknown = schema;
      if (s === PlanSchema) {
        return {
          suggestions: [],
          requires_operator_confirmation: true,
          blocked_reason: null,
        } as never;
      }
      throw new Error("Unexpected schema");
    });

    const emptyShortage = await runPlannerAgent(locExt, locPri, false, "nonce_empty", true, depletedBoat);
    expect(emptyShortage.fallbackUsed).toBe(false);
    expect(emptyShortage.plan.blocked_reason).toContain("SIMULATED resource shortage");
    expect(emptyShortage.plan.blocked_reason).toContain("rescue_boat");

    // 3. Out-of-order AI suggestion ranks are sorted ascending by item.rank (P3)
    setGeminiRunnerForTest(async ({ schema }) => {
      const s: unknown = schema;
      if (s === PlanSchema) {
        return {
          suggestions: [
            { rank: 2, team: "relief_supplies", rationale: "Consider relief supplies." },
            { rank: 1, team: "rescue_boat", rationale: "Consider rescue boat first." },
          ],
          requires_operator_confirmation: true,
          blocked_reason: null,
        } as never;
      }
      throw new Error("Unexpected schema");
    });

    const sortedPlan = await runPlannerAgent(
      locExt,
      locPri,
      false,
      "nonce_sort",
      true,
      SIMULATED_RESOURCE_REGISTRY,
    );
    expect(sortedPlan.fallbackUsed).toBe(false);
    expect(sortedPlan.plan.suggestions.map((s) => s.team)).toEqual([
      "rescue_boat",
      "relief_supplies",
    ]);
    expect(sortedPlan.plan.suggestions.map((s) => s.rank)).toEqual([1, 2]);
  });
});

describe("Simulated sensors, comms, agencies, SitRep & draft alerts", () => {
  it("covers all 5 sensor types, staleness detection, and corroboration hints", () => {
    const types = new Set(SIMULATED_SENSORS.map((s) => s.type));
    expect(types).toEqual(
      new Set(["flood_gauge", "rainfall", "power_substation", "road_status", "seismic_alarm"]),
    );
    for (const s of SIMULATED_SENSORS) {
      expect(s.simulated).toBe(true);
      expect(s.simulatedLabel).toBe("SIMULATED");
    }

    const nowMs = Date.parse("2026-12-05T18:00:00.000Z");
    const staleSensors = SIMULATED_SENSORS.filter((s) =>
      isSensorStale(getSensorTimestampIso(s, nowMs), nowMs, s.staleAfterMinutes),
    );
    expect(staleSensors.length).toBeGreaterThanOrEqual(1);

    const gangaHits = findCorroboratingSensors(
      { locationText: "Ganga Nagar bridge", hazardSignals: ["water_rising"] },
      SIMULATED_SENSORS,
      nowMs,
      nowMs,
    );
    expect(gangaHits.some((h) => h.corroborates && !h.stale)).toBe(true);

    const staleSubhashHits = findCorroboratingSensors(
      { locationText: "Subhash Colony", hazardSignals: ["water_rising"] },
      SIMULATED_SENSORS,
      nowMs,
      nowMs,
    );
    const subhashSensorHit = staleSubhashHits.find(
      (h) => h.sensor.sector === "Subhash Colony",
    );
    expect(subhashSensorHit?.stale).toBe(true);
    expect(subhashSensorHit?.corroborates).toBe(false);

    // Normal-severity sensor must not duplicate "SIMULATED" or claim corroboration
    const rampurHits = findCorroboratingSensors(
      { locationText: "Rampur Chowk", hazardSignals: ["collapse"] },
      SIMULATED_SENSORS,
      nowMs,
      nowMs,
    );
    const seismicHit = rampurHits.find((h) => h.sensor.id === "sim_sns_seismic_1");
    expect(seismicHit?.corroborates).toBe(false);
    expect(seismicHit?.reason).not.toContain("SIMULATED SIMULATED");
    expect(seismicHit?.reason).toContain("normal telemetry");
    expect(seismicHit?.reason).not.toMatch(/\bcorroborates\b/);
  });

  it("marks all comms channels & agencies SIMULATED with zero PII and builds draft-only alerts", () => {
    expect(SIMULATED_COMMS_CHANNELS.map((c) => c.channel)).toEqual([
      "Radio",
      "Satellite",
      "Landline",
      "VoIP",
      "Mobile Data",
    ]);
    for (const c of SIMULATED_COMMS_CHANNELS) {
      expect(c.simulated).toBe(true);
      expect(c.simulatedLabel).toBe("SIMULATED");
    }

    for (const ag of SIMULATED_AGENCY_DIRECTORY) {
      expect(ag.simulated).toBe(true);
      expect(ag.simulatedLabel).toBe("SIMULATED");
    }
    expect(containsUnmaskedPii(JSON.stringify(SIMULATED_AGENCY_DIRECTORY))).toBe(false);

    const unverified = buildDraftPublicAlert({
      area: "Rampur Chowk",
      incidentType: "flood",
      language: "hi",
      isVerifiedArea: false,
    });
    expect(unverified.ok).toBe(false);

    const enDraft = buildDraftPublicAlert({
      area: "Ganga Nagar bridge",
      incidentType: "flood",
      language: "en",
      isVerifiedArea: true,
    });
    expect(enDraft.ok).toBe(true);
    if (enDraft.ok) {
      expect(enDraft.draft.draftNotice).toBe("DRAFT — NOT SENT (SIMULATED)");
      expect(enDraft.draft.requiresHumanLanguageReview).toBe(false);
    }

    const hiDraft = buildDraftPublicAlert({
      area: "Ganga Nagar bridge",
      incidentType: "flood",
      language: "hi",
      isVerifiedArea: true,
    });
    expect(hiDraft.ok).toBe(true);
    if (hiDraft.ok) {
      expect(hiDraft.draft.requiresHumanLanguageReview).toBe(true);
      expect(hiDraft.draft.languageReviewNotice).toBe(
        "Machine-translated, needs human language review",
      );

      const nonSupApprove = stampDraftAlertSupervisorApproval(hiDraft.draft, "pio");
      expect(nonSupApprove.ok).toBe(false);

      const supApprove = stampDraftAlertSupervisorApproval(hiDraft.draft, "supervisor");
      expect(supApprove.ok).toBe(true);
      if (supApprove.ok) {
        expect(supApprove.draft.approvalStamp).toBe("APPROVED (NOT SENT, prototype)");
      }
    }

    // Prototype language keys must safely fall back to English without throwing TypeError
    for (const protoLang of ["constructor", "__proto__", "toString"]) {
      const protoDraft = buildDraftPublicAlert({
        area: "Ganga Nagar bridge",
        incidentType: "flood",
        language: protoLang,
        isVerifiedArea: true,
      });
      expect(protoDraft.ok).toBe(true);
      if (protoDraft.ok) {
        expect(protoDraft.draft.body).toContain("Ganga Nagar bridge");
      }
    }
  });

  it("generates a PII-safe deterministic SitRep including STD landlines and +91 variants", async () => {
    const batch = await runTriagePipeline(
      [
        {
          id: "sit_1",
          text: "Water rising at Rampur Chowk, call 9876543210, 022-2412-1234, +91 98765 43210, 9876 543 210 or email foo@example.com",
        },
      ],
      [],
      { allowAi: false, recordTrace: false },
    );

    const sitrep = generateDeterministicSitRep({ reports: batch.reports });
    expect(sitrep).toContain("SIMULATED");
    expect(sitrep).not.toContain("9876543210");
    expect(sitrep).not.toContain("022-2412-1234");
    expect(sitrep).not.toContain("98765 43210");
    expect(sitrep).not.toContain("9876 543 210");
    expect(sitrep).not.toContain("foo@example.com");
    expect(sitrep).not.toContain("originalText");
    expect(containsUnmaskedPii(sitrep)).toBe(false);
  });
});

describe("Pipeline trace capture & bounded PII-safe traceStore", () => {
  it("records all 5 agent steps and scrubs raw PII and originalText", async () => {
    const batch = await runTriagePipeline([
      {
        id: "tr_pii_1",
        text: "Help phone 9876543210 email test@example.com id 1234 5678 9012 at Rampur Chowk, 3 trapped",
      },
    ]);

    expect(batch.traceId).toMatch(/^trc_/);
    expect(batch.reports[0].traceId).toMatch(/^trc_/);
    expect(batch.reports[0].lifecycleState).toBe("needs_verification");

    const traces = getRecentTraces(10);
    const logs = getRecentDiagnosticLogs(10);
    expect(traces).toHaveLength(1);
    expect(traces[0].steps.map((s) => s.agent)).toEqual([
      "extractor",
      "prioritizer",
      "planner",
      "auditor",
      "deduper",
    ]);
    expect(traces[0].steps.find((s) => s.agent === "deduper")?.promptVersion).toBe(
      "1.0.0 (deduper.v1.md)",
    );
    expect(traces[0].promptVersions).toBeTruthy();
    expect(traces[0].totalDurationMs).toBeGreaterThanOrEqual(0);

    const serialized = JSON.stringify({ traces, logs });
    expect(serialized).not.toContain("9876543210");
    expect(serialized).not.toContain("test@example.com");
    expect(serialized).not.toContain("1234 5678 9012");
    expect(serialized).not.toContain("5678");
    expect(serialized).not.toContain("originalText");
    expect(containsUnmaskedPii(serialized)).toBe(false);

    // Verify snake_case / variant secret keys and landline/4-3-3 phones are stripped/masked in diagnostic logs
    appendDiagnosticLog({
      category: "security",
      level: "warn",
      message: "Caller 022-2412-1234 alt +91-98765-43210 grp 9876 543 210",
      metadata: {
        api_key: "fake-secret-value-1",
        original_text: "raw citizen text",
        raw_text: "another raw text",
        client_secret: "secret-abc",
        access_token: "tok-xyz",
        safeField: "ok-9876 543 210",
      },
    });
    const latestSnap = JSON.stringify(getDiagnosticsSnapshot({ traceLimit: 5, logLimit: 5 }));
    expect(latestSnap).not.toContain("api_key");
    expect(latestSnap).not.toContain("original_text");
    expect(latestSnap).not.toContain("raw_text");
    expect(latestSnap).not.toContain("client_secret");
    expect(latestSnap).not.toContain("access_token");
    expect(latestSnap).not.toContain("fake-secret-value-1");
    expect(latestSnap).not.toContain("022-2412-1234");
    expect(latestSnap).not.toContain("98765-43210");
    expect(latestSnap).not.toContain("9876 543 210");
    expect(containsUnmaskedPii(latestSnap)).toBe(false);

    // Verify 4-4-2 and 3-4-3 phones are scrubbed in PipelineTrace maskedPreview & steps
    const traceWithPhones = recordPipelineTrace({
      traceId: "t_phones",
      batchTraceId: "b_phones",
      reportId: "r_phones",
      timestamp: "2026-12-05T18:00:00.000Z",
      model: "gemini-4-hydrogen",
      promptVersions: { planner: "1.1.0 (planner.v1.md)" },
      fallbackUsed: false,
      totalDurationMs: 1,
      inputMeta: {
        length: 25,
        sha256_prefix: "abcdef123456",
        hasPii: true,
        piiTypes: ["phone"],
        truncated: false,
        maskedPreview: "Call 9876 5432 10 or 987-6543-210",
      },
      steps: [
        {
          agent: "extractor",
          promptVersion: "1.0.0",
          status: "ok",
          fallbackUsed: false,
          durationMs: 1,
          output: { note: "9876 5432 10 and 987-6543-210" },
        },
      ],
    });
    const traceJson = JSON.stringify(traceWithPhones);
    expect(traceJson).not.toContain("9876 5432 10");
    expect(traceJson).not.toContain("987-6543-210");
    expect(containsUnmaskedPii(traceJson)).toBe(false);
  });

  it("caps stored traces and diagnostic logs at configured ring-buffer bounds", () => {
    for (let i = 0; i < MAX_TRACES + 15; i++) {
      recordPipelineTrace({
        traceId: `t_${i}`,
        batchTraceId: "b_1",
        reportId: `r_${i}`,
        timestamp: "2026-12-05T18:00:00.000Z",
        model: "gemini-4-hydrogen",
        promptVersions: { planner: "1.1.0 (planner.v1.md)" },
        fallbackUsed: true,
        totalDurationMs: 1,
        inputMeta: {
          length: 10,
          sha256_prefix: "abcdef123456",
          hasPii: false,
          piiTypes: [],
          truncated: false,
          maskedPreview: "test",
        },
        steps: [],
      });
    }
    for (let i = 0; i < MAX_DIAGNOSTIC_LOGS + 20; i++) {
      appendDiagnosticLog({
        category: "api",
        level: "info",
        message: `log_${i}`,
      });
    }

    const snap = getDiagnosticsSnapshot({ traceLimit: 100, logLimit: 200 });
    expect(snap.bufferStats.traceCount).toBe(MAX_TRACES);
    expect(snap.bufferStats.logCount).toBe(MAX_DIAGNOSTIC_LOGS);
  });
});
