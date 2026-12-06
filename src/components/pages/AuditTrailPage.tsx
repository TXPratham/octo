"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  formatDurationCompact,
  getEffectiveLifecycleState,
  getOldestUnverifiedCriticalAgeMs,
} from "@/config/sla";
import {
  appendAuditEvent,
  scrubAuditSummary,
  verifyAuditChain,
  type AuditChainVerificationResult,
} from "@/lib/auditChain";
import { canPerformAction, OPERATOR_ROLES } from "@/lib/controlRoom";
import type { AuditEvent, OperatorRole } from "@/lib/schema";
import { useTriageStore } from "@/store/triageStore";
import { ControlRoomPageShell } from "./ControlRoomPageShell";

export function AuditTrailPage() {
  const {
    reports,
    auditLog,
    role,
    setRole,
    auditEvents,
    tamperAuditForDemo,
    resetAuditChain,
  } = useTriageStore();

  const [verification, setVerification] =
    useState<AuditChainVerificationResult | null>(null);
  const [isTamperSimulated, setIsTamperSimulated] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [handoverNowMs, setHandoverNowMs] = useState<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setHandoverNowMs(Date.now()), 0);
    return () => clearTimeout(t);
  }, []);

  const actorRole = role;
  const setActorRole = setRole;

  const primaryReports = useMemo(
    () => reports.filter((r) => !r.mergedIntoId),
    [reports],
  );

  // Prefer store's hash-chained auditEvents; fall back to deterministic genesis + auditLog
  const displayedChain = useMemo(() => {
    if (auditEvents.length > 0) {
      return auditEvents;
    }
    let chain: AuditEvent[] = [];
    chain = appendAuditEvent(chain, {
      id: "aud_genesis_session",
      timestamp:
        auditLog[0]?.timestamp ??
        reports[0]?.receivedAt ??
        "2026-01-01T00:00:00.000Z",
      actorRole: "supervisor",
      action: "shift_open",
      targetId: "CONTROL_ROOM_SHIFT",
      summary: "Shift audit log initialized with SHA-256 genesis anchor.",
    });

    for (const entry of auditLog) {
      chain = appendAuditEvent(chain, {
        id: entry.id,
        timestamp: entry.timestamp,
        actorRole: "operations",
        action: entry.action,
        targetId: entry.reportId,
        summary: entry.note ?? `Operator action: ${entry.action}`,
      });
    }
    return chain;
  }, [auditEvents, auditLog, reports]);

  const canVerify = canPerformAction(actorRole, "verify_audit_chain");

  const handleVerifyChain = () => {
    if (!canVerify) {
      setRoleError(
        `Role '${actorRole}' is not permitted to verify the hash chain. Switch to 'supervisor' role.`,
      );
      setVerification(null);
      return;
    }
    setRoleError(null);
    const result = verifyAuditChain(displayedChain);
    setVerification(result);
  };

  const handleTamperDemo = () => {
    if (auditEvents.length > 0) {
      tamperAuditForDemo(0);
    }
    setIsTamperSimulated(true);
    setVerification(null);
    setRoleError(null);
  };

  const handleRestoreChain = () => {
    resetAuditChain();
    setIsTamperSimulated(false);
    setVerification(null);
    setRoleError(null);
  };

  const handoverMarkdown = useMemo(() => {
    const oldestCrit =
      handoverNowMs === null
        ? null
        : getOldestUnverifiedCriticalAgeMs(primaryReports, handoverNowMs);
    const verifiedCount = primaryReports.filter(
      (r) => r.operatorStatus === "confirmed",
    ).length;
    const pendingCount = primaryReports.filter(
      (r) => r.operatorStatus === "pending",
    ).length;
    const chainCheck = verifyAuditChain(displayedChain);

    const lines: string[] = [
      "# Disaster Control-Room Shift Handover (SIMULATED)",
      "",
      `- **Generated At**: ${handoverNowMs === null ? "Syncing..." : new Date(handoverNowMs).toISOString()}`,
      `- **Prepared By Role**: ${actorRole}`,
      `- **Primary Incidents**: ${primaryReports.length} (${verifiedCount} verified, ${pendingCount} pending verification)`,
      `- **Oldest Unverified Critical**: ${oldestCrit === null ? "None pending" : formatDurationCompact(oldestCrit)}`,
      `- **SHA-256 Audit Chain Status**: ${chainCheck.valid ? `INTACT (${chainCheck.checkedCount} events)` : `BROKEN at index ${chainCheck.brokenIndex} (${chainCheck.reason})`}`,
      "",
      "## Active Incident Lifecycle Summary (PII-Masked)",
    ];

    if (primaryReports.length === 0) {
      lines.push("- No active incidents recorded in current session.");
    } else {
      for (const rep of primaryReports.slice(0, 15)) {
        const state = getEffectiveLifecycleState(rep);
        const loc =
          rep.operatorStatus === "confirmed"
            ? (rep.extraction.location?.text ?? "Verified Sector")
            : "Unverified location";
        lines.push(
          `- **${rep.id}** [${rep.priority.level.toUpperCase()} | ${state}] @ ${scrubAuditSummary(loc)} — ${scrubAuditSummary(rep.maskedText.slice(0, 100))}`,
        );
      }
    }

    lines.push("", "## Recent Hash-Chained Audit Events");
    for (const ev of displayedChain.slice(-10)) {
      lines.push(
        `- \`#${ev.index}\` ${ev.timestamp} | ${ev.actorRole} | ${ev.action} | \`${ev.targetId}\` | hash: \`${ev.hash.slice(0, 12)}...\``,
      );
    }

    return lines.join("\n");
  }, [primaryReports, displayedChain, actorRole, handoverNowMs]);

  const handleCopyMarkdown = async () => {
    setHandoverNowMs(Date.now());
    try {
      await navigator.clipboard.writeText(handoverMarkdown);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleDownloadMarkdown = () => {
    const blob = new Blob([handoverMarkdown], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `shift-handover-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ControlRoomPageShell
      title="Incident Logging & SHA-256 Audit Trail"
      subtitle="Append-only hash-chained audit log, Supervisor integrity verification, tamper detection demo, and shift handover export."
      badge="SHA-256 HASH CHAIN"
    >
      {/* Supervisor Verification & Tamper Test Controls */}
      <section
        aria-label="Audit chain verification controls"
        className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="audit-role-select"
              className="text-xs font-bold text-[#1E293B]"
            >
              Active Role:
            </label>
            <select
              id="audit-role-select"
              value={actorRole}
              onChange={(e) => {
                setActorRole(e.target.value as OperatorRole);
                setRoleError(null);
              }}
              className="min-h-[44px] rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
            >
              {OPERATOR_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r.toUpperCase()}
                </option>
              ))}
            </select>
            {!canVerify && (
              <span className="inline-flex items-center gap-1 rounded bg-[#FEF3C7] px-2 py-1 text-[11px] font-semibold text-[#92400E]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Supervisor role required to verify
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleVerifyChain}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:bg-[#1D4ED8]"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Verify Hash Chain</span>
            </button>

            {!isTamperSimulated ? (
              <button
                type="button"
                onClick={handleTamperDemo}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs font-bold text-[#9F1239] hover:bg-[#FFE4E6]"
              >
                <AlertOctagon className="h-4 w-4" aria-hidden="true" />
                <span>Simulate Tamper Test</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRestoreChain}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#86EFAC] bg-[#F0FDF4] px-3 py-2 text-xs font-bold text-[#166534] hover:bg-[#DCFCE7]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Restore Clean Chain</span>
              </button>
            )}
          </div>
        </div>

        {roleError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-[#FDBA74] bg-[#FFEDD5] px-3 py-2 text-xs font-semibold text-[#9A3412]"
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{roleError}</span>
          </div>
        )}

        {isTamperSimulated && !verification && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] px-3 py-2 text-xs font-semibold text-[#92400E]"
          >
            <AlertOctagon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Tamper simulation active on event #0. Click &ldquo;Verify Hash
              Chain&rdquo; to test SHA-256 tamper detection.
            </span>
          </div>
        )}

        {verification && (
          <div
            role="status"
            data-testid="audit-verification-result"
            className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-bold ${
              verification.valid
                ? "border-[#86EFAC] bg-[#F0FDF4] text-[#166534]"
                : "border-[#E11D48] bg-[#FFE4E6] text-[#9F1239]"
            }`}
          >
            {verification.valid ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  CHAIN INTACT: Verified {verification.checkedCount} audit
                  event(s) with valid SHA-256 links.
                </span>
              </>
            ) : (
              <>
                <AlertOctagon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  TAMPER DETECTED at index {verification.brokenIndex}:{" "}
                  {verification.reason}
                </span>
              </>
            )}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Append-Only SHA-256 Hash-Chained Audit Log */}
        <section
          aria-label="Hash-chained audit events"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-7"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#1E293B]">
              Append-Only AuditEvent Log ({displayedChain.length})
            </h3>
            <span className="rounded bg-[#F1F5F9] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#475569]">
              FIPS 180-4 SHA-256
            </span>
          </div>

          <div
            tabIndex={0}
            aria-label="Hash-chained audit events list"
            className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1"
          >
            {displayedChain.map((ev) => (
              <div
                key={`${ev.index}-${ev.id}`}
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-[#1E293B] px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      #{ev.index}
                    </span>
                    <span className="font-bold uppercase text-[#2563EB]">
                      {ev.action}
                    </span>
                    <span className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#475569]">
                      {ev.actorRole}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#475569]">
                    {ev.timestamp}
                  </span>
                </div>

                <p className="mt-1.5 font-medium text-[#1E293B]">
                  {ev.summary}
                </p>

                <div className="mt-2 grid gap-1 font-mono text-[11px] text-[#475569] sm:grid-cols-2">
                  <div className="truncate" title={ev.prevHash}>
                    prev: {ev.prevHash.slice(0, 16)}...
                  </div>
                  <div className="truncate" title={ev.hash}>
                    hash: {ev.hash.slice(0, 16)}...
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Right: Incident Lifecycle Timeline + Shift Handover Markdown */}
        <div className="space-y-6 lg:col-span-5">
          <section
            aria-label="Incident lifecycle timeline"
            className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
          >
            <h3 className="text-sm font-bold text-[#1E293B]">
              Incident Lifecycle Timeline ({primaryReports.length})
            </h3>
            {primaryReports.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-4 text-center text-xs text-[#475569]">
                No incidents in workspace yet. Submit or simulate reports on the
                Triage Workspace to populate lifecycle states.
              </p>
            ) : (
              <ul
                tabIndex={0}
                aria-label="Incident lifecycle timeline"
                className="max-h-60 space-y-2 overflow-y-auto pr-1"
              >
                {primaryReports.map((rep) => {
                  const state = getEffectiveLifecycleState(rep);
                  return (
                    <li
                      key={rep.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold text-[#1E293B]">
                          {rep.id} •{" "}
                          {rep.operatorStatus === "confirmed"
                            ? (rep.extraction.location?.text ??
                              "Verified Sector")
                            : "Unverified Sector"}
                        </p>
                        <p className="text-[11px] text-[#475569]">
                          Received: {rep.receivedAt.slice(0, 19).replace("T", " ")} UTC
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-[#C7D2FE] bg-[#E0E7FF] px-2.5 py-0.5 text-[11px] font-bold text-[#3730A3]">
                        {state}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            aria-label="Shift handover markdown export"
            className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText
                  className="h-4 w-4 text-[#2563EB]"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-bold text-[#1E293B]">
                  Shift Handover Markdown Export
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyMarkdown()}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0]"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{copiedMd ? "Copied!" : "Copy MD"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMarkdown}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#1E293B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#334155]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download .md</span>
                </button>
              </div>
            </div>

            <pre
              tabIndex={0}
              aria-label="Shift handover markdown preview"
              className="max-h-56 overflow-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[11px] whitespace-pre-wrap text-[#1E293B]"
            >
              {handoverMarkdown}
            </pre>
          </section>
        </div>
      </div>
    </ControlRoomPageShell>
  );
}
