"use client";

import { CheckCircle2, Eye, EyeOff, Layers, ShieldCheck, XCircle } from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { Extraction, OperatorAuditEntry, TriageReport } from "@/lib/schema";

interface DetailPanelProps {
  report: TriageReport | null;
  groupedReports: TriageReport[];
  dict: Dictionary;
  revealedPiiIds: Record<string, boolean>;
  onToggleRevealPii: (id: string) => void;
  onUnmerge?: (primaryId: string) => void;
  channelByReportId?: Record<string, string>;
  auditLog: OperatorAuditEntry[];
}

function EvidenceList({
  extraction,
  dict,
}: {
  extraction: Extraction;
  dict: Dictionary;
}) {
  return (
    <ul className="mt-2 space-y-1.5 text-xs text-[#334155]">
      <li>
        <strong>{dict.detail.locationLabel}:</strong>{" "}
        {extraction.location
          ? `${extraction.location.text} (${extraction.location.precision}) — "${extraction.location.evidence}"`
          : dict.detail.notNamed}
      </li>
      <li>
        <strong>{dict.detail.peopleLabel}:</strong>{" "}
        {extraction.people_count
          ? `${extraction.people_count.value} — "${extraction.people_count.evidence}"`
          : dict.detail.notStated}
      </li>
      <li>
        <strong>{dict.detail.injuriesLabel}:</strong> {extraction.injuries.status}{" "}
        {extraction.injuries.evidence ? `— "${extraction.injuries.evidence}"` : ""}
      </li>
      {extraction.vulnerable_groups.map((v, i) => (
        <li key={i}>
          <strong>Vulnerable ({v.group}):</strong> &ldquo;{v.evidence}&rdquo;
        </li>
      ))}
      {extraction.hazard_signals.map((h, i) => (
        <li key={i}>
          <strong>Hazard ({h.signal}):</strong> &ldquo;{h.evidence}&rdquo;
        </li>
      ))}
    </ul>
  );
}

function PiiRevealButton({
  isRevealed,
  dict,
  onClick,
}: {
  isRevealed: boolean;
  dict: Dictionary;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0]"
    >
      {isRevealed ? (
        <>
          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{dict.actions.hidePii}</span>
        </>
      ) : (
        <>
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{dict.actions.revealPii}</span>
        </>
      )}
    </button>
  );
}

export function DetailPanel({
  report,
  groupedReports,
  dict,
  revealedPiiIds,
  onToggleRevealPii,
  onUnmerge,
  channelByReportId,
  auditLog,
}: DetailPanelProps) {
  if (!report) {
    return (
      <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 text-sm text-[#475569]">
        {dict.detail.selectPrompt}
      </div>
    );
  }

  const { extraction, plan, audit } = report;
  const isPrimaryPiiRevealed = Boolean(revealedPiiIds[report.id]);
  const shownText = isPrimaryPiiRevealed ? report.originalText : report.maskedText;
  const isMergedGroup = groupedReports.length > 1;

  return (
    <div className="space-y-4">
      {/* Escaped message & PII reveal control */}
      <section className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#1E293B]">{dict.detail.rawMessage}</h3>
          {report.hasPii && (
            <PiiRevealButton
              isRevealed={isPrimaryPiiRevealed}
              dict={dict}
              onClick={() => onToggleRevealPii(report.id)}
            />
          )}
        </div>
        <div className="mt-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-xs whitespace-pre-wrap break-words text-[#1E293B]">
          {shownText}
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-xs text-[#475569]">
          <span>
            {dict.detail.langLabel}: {extraction.language}
          </span>
          <span>
            {dict.detail.confidenceLabel}: {(extraction.confidence * 100).toFixed(0)}%
          </span>
          <span>
            {dict.detail.injuriesLabel}: {extraction.injuries.status}
          </span>
        </div>
      </section>

      {/* Grouped child reports when merged */}
      {isMergedGroup && (
        <section
          aria-label={dict.detail.mergedGroupTitle.replace(
            "{count}",
            String(groupedReports.length),
          )}
          data-testid="detail-merged-reports"
          className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Layers className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[#1E293B]">
                {dict.detail.mergedGroupTitle.replace(
                  "{count}",
                  String(groupedReports.length),
                )}
              </h3>
            </div>
            {onUnmerge && (
              <button
                type="button"
                onClick={() => onUnmerge(report.id)}
                className="min-h-[44px] rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1 text-xs font-semibold text-[#2563EB] hover:bg-[#DBEAFE]"
              >
                {dict.actions.unmerge}
              </button>
            )}
          </div>

          <div className="mt-3 space-y-3">
            {groupedReports.map((child, idx) => {
              const childRevealed = Boolean(revealedPiiIds[child.id]);
              const childText = childRevealed ? child.originalText : child.maskedText;
              const childChannel = channelByReportId?.[child.id];
              return (
                <div
                  key={child.id}
                  data-testid={`grouped-report-${child.id}`}
                  className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-bold text-[#1E293B]">
                        {dict.detail.mergedReportIndex.replace("{index}", String(idx + 1))}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          idx === 0
                            ? "bg-[#DBEAFE] text-[#1D4ED8]"
                            : "bg-[#F1F5F9] text-[#475569]"
                        }`}
                      >
                        {idx === 0 ? dict.detail.primaryTag : dict.detail.mergedChildTag}
                      </span>
                      {childChannel && (
                        <span className="rounded-full border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#334155]">
                          {childChannel}
                        </span>
                      )}
                    </div>
                    {child.hasPii && (
                      <PiiRevealButton
                        isRevealed={childRevealed}
                        dict={dict}
                        onClick={() => onToggleRevealPii(child.id)}
                      />
                    )}
                  </div>

                  <div className="mt-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 font-mono text-xs whitespace-pre-wrap break-words text-[#1E293B]">
                    {childText}
                  </div>

                  <EvidenceList extraction={child.extraction} dict={dict} />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Verbatim Evidence Quotes */}
      <section className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4">
        <h3 className="text-sm font-bold text-[#1E293B]">{dict.detail.evidenceTitle}</h3>
        <EvidenceList extraction={extraction} dict={dict} />
      </section>

      {/* Suggestions-Only Response Plan (NO dispatch button) */}
      <section className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4">
        <h3 className="text-sm font-bold text-[#1E293B]">{dict.detail.planTitle}</h3>
        <p className="mt-1 text-xs font-medium text-[#475569]">{dict.detail.planNotice}</p>

        {plan.blocked_reason && (
          <div className="mt-2 rounded-lg border border-[#C7D2FE] bg-[#E0E7FF] px-3 py-2 text-xs font-semibold text-[#3730A3]">
            {dict.detail.blockedLocation}
          </div>
        )}

        <ol className="mt-2 space-y-2">
          {plan.suggestions.map((s) => (
            <li
              key={s.rank}
              className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-xs"
            >
              <div className="font-semibold text-[#1D4ED8]">
                #{s.rank} {dict.detail.considerLabel}: {s.team.replace(/_/g, " ")}
              </div>
              <div className="mt-0.5 text-[#334155]">{s.rationale}</div>
            </li>
          ))}
        </ol>
      </section>

      {/* Auditor Checks */}
      <section className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#1E293B]">{dict.detail.auditTitle}</h3>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#F1F5F9] px-2 py-0.5 text-xs font-semibold text-[#1E293B]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
            <span>{audit.verdict}</span>
          </span>
        </div>
        <ul className="mt-2 space-y-1 text-xs">
          {audit.checks.map((c) => (
            <li key={c.name} className="flex items-start gap-1.5 text-[#334155]">
              {c.passed ? (
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#166534]"
                  aria-hidden="true"
                />
              ) : (
                <XCircle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#991B1B]"
                  aria-hidden="true"
                />
              )}
              <span>
                <strong>{c.name}:</strong> {c.note}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Operator & PII Audit Log */}
      {auditLog.length > 0 && (
        <section className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4">
          <h3 className="text-sm font-bold text-[#1E293B]">
            {dict.detail.auditLogTitle}
          </h3>
          <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto text-[11px] text-[#475569]">
            {auditLog.slice(0, 15).map((entry) => (
              <li key={entry.id} className="border-b border-[#F1F5F9] pb-1">
                <span className="font-semibold text-[#1E293B]">{entry.action}</span>{" "}
                ({entry.reportId}): {entry.note}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
