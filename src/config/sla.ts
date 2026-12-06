export const INCIDENT_LIFECYCLE_STATES = [
  "new",
  "triaged",
  "needs_verification",
  "verified",
  "plan_suggested",
  "decision_recorded",
  "in_progress",
  "resolved",
  "rejected",
] as const;

export type IncidentLifecycleState = (typeof INCIDENT_LIFECYCLE_STATES)[number];

export type PriorityLevel = "critical" | "high" | "medium" | "low";

export type OperatorStatus = "pending" | "confirmed" | "rejected";

export type SlaEscalationLevel = "ok" | "warning" | "breached" | "closed";

export type SlaPhase = "verify" | "action" | "resolve" | "closed";

export const ALLOWED_LIFECYCLE_TRANSITIONS: Record<
  IncidentLifecycleState,
  readonly IncidentLifecycleState[]
> = {
  new: ["triaged", "needs_verification", "verified", "rejected"],
  triaged: ["needs_verification", "verified", "rejected"],
  needs_verification: ["verified", "rejected"],
  verified: ["plan_suggested", "decision_recorded", "in_progress", "resolved", "rejected"],
  plan_suggested: ["decision_recorded", "in_progress", "verified", "rejected"],
  decision_recorded: ["in_progress", "resolved", "plan_suggested", "rejected"],
  in_progress: ["resolved", "decision_recorded", "rejected"],
  resolved: [],
  rejected: [],
};

export function canTransitionLifecycle(
  from: IncidentLifecycleState,
  to: IncidentLifecycleState,
): boolean {
  if (from === to) return false;
  if (!Object.hasOwn(ALLOWED_LIFECYCLE_TRANSITIONS, from)) return false;
  return ALLOWED_LIFECYCLE_TRANSITIONS[from].includes(to);
}

export function getAllowedNextStates(
  from: IncidentLifecycleState,
): readonly IncidentLifecycleState[] {
  if (!Object.hasOwn(ALLOWED_LIFECYCLE_TRANSITIONS, from)) return [];
  return ALLOWED_LIFECYCLE_TRANSITIONS[from];
}

export function lifecycleToOperatorStatus(state: IncidentLifecycleState): OperatorStatus {
  if (state === "new" || state === "triaged" || state === "needs_verification") {
    return "pending";
  }
  if (state === "rejected") {
    return "rejected";
  }
  return "confirmed";
}

export function operatorStatusToLifecycle(
  status: OperatorStatus,
  needsVerification: boolean = false,
): IncidentLifecycleState {
  if (status === "pending") {
    return needsVerification ? "needs_verification" : "triaged";
  }
  if (status === "rejected") {
    return "rejected";
  }
  return "verified";
}

export function deriveInitialLifecycleState(
  needsHumanVerification: boolean,
): IncidentLifecycleState {
  return needsHumanVerification ? "needs_verification" : "triaged";
}

export interface SlaReportLike {
  id?: string;
  receivedAt: string;
  mergedIntoId?: string | null;
  operatorStatus: OperatorStatus;
  lifecycleState?: IncidentLifecycleState;
  priority: {
    level: PriorityLevel;
    needs_human_verification: boolean;
  };
}

export function getEffectiveLifecycleState(report: {
  lifecycleState?: IncidentLifecycleState;
  operatorStatus: OperatorStatus;
  priority: { needs_human_verification: boolean };
}): IncidentLifecycleState {
  return (
    report.lifecycleState ??
    operatorStatusToLifecycle(
      report.operatorStatus,
      report.priority.needs_human_verification,
    )
  );
}

export interface SlaThresholdConfig {
  verifyMinutes: number;
  actionMinutes: number;
  resolveMinutes: number;
}

export const SLA_THRESHOLDS_MINUTES: Record<PriorityLevel, SlaThresholdConfig> = {
  critical: { verifyMinutes: 5, actionMinutes: 15, resolveMinutes: 60 },
  high: { verifyMinutes: 15, actionMinutes: 30, resolveMinutes: 120 },
  medium: { verifyMinutes: 45, actionMinutes: 90, resolveMinutes: 240 },
  low: { verifyMinutes: 120, actionMinutes: 240, resolveMinutes: 480 },
};

export function getSlaPhase(state: IncidentLifecycleState): SlaPhase {
  if (state === "new" || state === "triaged" || state === "needs_verification") {
    return "verify";
  }
  if (state === "verified" || state === "plan_suggested" || state === "decision_recorded") {
    return "action";
  }
  if (state === "in_progress") {
    return "resolve";
  }
  return "closed";
}

export function getSlaThresholdMinutes(
  priority: PriorityLevel,
  state: IncidentLifecycleState,
): number | null {
  if (!Object.hasOwn(SLA_THRESHOLDS_MINUTES, priority)) return null;
  const cfg = SLA_THRESHOLDS_MINUTES[priority];
  const phase = getSlaPhase(state);
  if (phase === "verify") return cfg.verifyMinutes;
  if (phase === "action") return cfg.actionMinutes;
  if (phase === "resolve") return cfg.resolveMinutes;
  return null;
}

export interface SlaEvaluation {
  state: IncidentLifecycleState;
  phase: SlaPhase;
  ageMs: number;
  thresholdMs: number | null;
  remainingMs: number | null;
  percentUsed: number;
  level: SlaEscalationLevel;
  isOverdue: boolean;
}

export function evaluateSlaStatus(
  report: SlaReportLike,
  nowMs: number = Date.now(),
): SlaEvaluation {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const state = getEffectiveLifecycleState(report);
  const phase = getSlaPhase(state);
  const parsedReceived = Date.parse(report.receivedAt);
  const receivedMs = Number.isFinite(parsedReceived) ? parsedReceived : safeNowMs;
  const ageMs = Math.max(0, safeNowMs - receivedMs);

  const thresholdMinutes = getSlaThresholdMinutes(report.priority.level, state);
  if (thresholdMinutes === null) {
    return {
      state,
      phase: "closed",
      ageMs,
      thresholdMs: null,
      remainingMs: null,
      percentUsed: 0,
      level: "closed",
      isOverdue: false,
    };
  }

  const thresholdMs = thresholdMinutes * 60_000;
  const remainingMs = thresholdMs - ageMs;
  const percentUsed = Math.round((ageMs / thresholdMs) * 100);
  const isOverdue = ageMs > thresholdMs;
  const level: SlaEscalationLevel = isOverdue
    ? "breached"
    : percentUsed >= 75
      ? "warning"
      : "ok";

  return {
    state,
    phase,
    ageMs,
    thresholdMs,
    remainingMs,
    percentUsed,
    level,
    isOverdue,
  };
}

export function getOldestUnverifiedCriticalAgeMs(
  reports: readonly SlaReportLike[],
  nowMs: number = Date.now(),
): number | null {
  if (!Number.isFinite(nowMs)) return null;
  let oldestMs: number | null = null;
  for (const report of reports) {
    if (Boolean(report.mergedIntoId)) continue;
    if (report.priority.level !== "critical") continue;
    const state = getEffectiveLifecycleState(report);
    if (lifecycleToOperatorStatus(state) !== "pending") continue;
    const parsed = Date.parse(report.receivedAt);
    if (!Number.isFinite(parsed)) continue;
    if (oldestMs === null || parsed < oldestMs) {
      oldestMs = parsed;
    }
  }
  if (oldestMs === null) return null;
  return Math.max(0, nowMs - oldestMs);
}

export function getOldestUnverifiedCriticalSummary(
  reports: readonly SlaReportLike[],
  nowMs: number = Date.now(),
): { ageMs: number | null; reportId: string | null; count: number } {
  let oldestMs: number | null = null;
  let oldestId: string | null = null;
  let count = 0;

  for (const report of reports) {
    if (Boolean(report.mergedIntoId)) continue;
    if (report.priority.level !== "critical") continue;
    const state = getEffectiveLifecycleState(report);
    if (lifecycleToOperatorStatus(state) !== "pending") continue;
    const parsed = Date.parse(report.receivedAt);
    if (!Number.isFinite(parsed)) continue;
    count++;
    if (oldestMs === null || parsed < oldestMs) {
      oldestMs = parsed;
      oldestId = report.id ?? null;
    }
  }

  return {
    ageMs: oldestMs === null || !Number.isFinite(nowMs) ? null : Math.max(0, nowMs - oldestMs),
    reportId: oldestId,
    count,
  };
}

export function formatDurationCompact(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalSeconds = Math.floor(safeMs / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return `${String(totalMinutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}
