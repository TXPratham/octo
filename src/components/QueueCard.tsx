"use client";

import {
  Check,
  Edit3,
  Layers,
  MapPin,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { TriageReport } from "@/lib/schema";
import { NeedsVerificationBadge, PriorityBadge } from "./PriorityBadge";

interface QueueCardProps {
  report: TriageReport;
  dict: Dictionary;
  selected: boolean;
  channel?: string;
  onSelect: () => void;
  onConfirm: () => void;
  onEdit: () => void;
  onReject: () => void;
  onUnmerge: () => void;
}

export function QueueCard({
  report,
  dict,
  selected,
  channel,
  onSelect,
  onConfirm,
  onEdit,
  onReject,
  onUnmerge,
}: QueueCardProps) {
  const { extraction, priority, plan, securityEvents } = report;

  const peopleDisplay = report.mergedPeopleRange
    ? report.mergedPeopleRange.min === report.mergedPeopleRange.max
      ? `${report.mergedPeopleRange.min}`
      : `${report.mergedPeopleRange.min}–${report.mergedPeopleRange.max}`
    : extraction.people_count
      ? `${extraction.people_count.value}`
      : dict.queue.peopleUnknown;

  const hasInjectionOrScript = securityEvents.some(
    (e) => e.type === "injection_attempt" || e.type === "html_or_script",
  );

  const visibleAlerts = securityEvents.filter(
    (e) => e.type !== "ai_unavailable",
  );

  return (
    <article
      data-testid={`queue-card-${report.id}`}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`cursor-pointer rounded-xl border bg-[#FFFFFF] p-4 transition-shadow ${
        selected
          ? "border-[#2563EB] ring-2 ring-[#BFDBFE]"
          : "border-[#E2E8F0] hover:border-[#CBD5E1]"
      }`}
    >
      {/* Top row: Priority + Verification/Status + Merged count */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <PriorityBadge level={priority.level} dict={dict} />

          {report.operatorStatus === "confirmed" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#86EFAC] bg-[#DCFCE7] px-2.5 py-1 text-xs font-semibold text-[#166534]">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{dict.status.confirmed}</span>
            </span>
          )}

          {report.operatorStatus === "rejected" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD5E1] bg-[#F1F5F9] px-2.5 py-1 text-xs font-semibold text-[#475569]">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{dict.status.rejected}</span>
            </span>
          )}

          {report.operatorStatus === "pending" &&
            priority.needs_human_verification && (
              <NeedsVerificationBadge label={dict.status.needs_verification} />
            )}

          {report.fallbackUsed && (
            <span className="rounded-full border border-[#FDBA74] bg-[#FFEDD5] px-2 py-0.5 text-[11px] font-medium text-[#9A3412]">
              {dict.status.rule_fallback}
            </span>
          )}

          {channel && (
            <span className="rounded-full border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
              {channel}
            </span>
          )}
        </div>

        {report.mergedIds.length > 1 && (
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-1 text-xs font-semibold text-[#1E293B]">
              <Layers className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>
                {report.mergedIds.length} {dict.queue.reportsCount}
              </span>
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUnmerge();
              }}
              className="min-h-[44px] rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1 text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
            >
              {dict.actions.unmerge}
            </button>
          </div>
        )}
      </div>

      {/* Security alerts strip (rose alert with #E11D48 left border) */}
      {visibleAlerts.length > 0 && (
        <div
          role="alert"
          className="mt-2.5 space-y-1 border-l-4 border-[#E11D48] bg-[#FFE4E6] px-3 py-2 text-xs font-medium text-[#9F1239]"
        >
          {visibleAlerts.map((ev, i) => (
            <div key={i} className="flex items-start gap-1.5">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{ev.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* One-line reason */}
      <p className="mt-2.5 text-sm font-semibold text-[#1E293B]">
        {priority.reason}
      </p>

      {/* Escaped message preview (boxed plain text for injection/XSS) */}
      <div
        className={`mt-2 rounded-lg p-2.5 text-xs ${
          hasInjectionOrScript
            ? "border border-[#FDA4AF] bg-[#FFF1F2] font-mono text-[#881337]"
            : "border border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]"
        }`}
      >
        {report.maskedText}
      </div>

      {/* Key metadata row: Location + People count + Suggested teams */}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {extraction.location ? (
          <span className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-1 font-medium text-[#1E293B]">
            <MapPin className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
            <span>{extraction.location.text}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-md border border-[#C7D2FE] bg-[#E0E7FF] px-2 py-1 font-semibold text-[#3730A3]">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{dict.queue.locationMissing}</span>
          </span>
        )}

        <span className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-1 font-medium text-[#1E293B]">
          <Users className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
          <span>
            {dict.queue.peopleLabel}: {peopleDisplay}
          </span>
        </span>

        {report.operatorStatus === "confirmed" &&
          extraction.location &&
          !report.verifiedCoordinates && (
            <span className="rounded-md border border-[#FDBA74] bg-[#FFEDD5] px-2 py-1 font-medium text-[#9A3412]">
              {dict.queue.coordsMissingBadge}
            </span>
          )}

        {plan.suggestions.slice(0, 3).map((s) => (
          <span
            key={s.team}
            className="rounded-md border border-[#DBEAFE] bg-[#EFF6FF] px-2 py-1 font-medium text-[#1D4ED8]"
          >
            {s.team.replace(/_/g, " ")}
          </span>
        ))}
      </div>

      {/* Operator action buttons (44px touch targets) */}
      <div
        className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#F1F5F9] pt-3"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onConfirm}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          <span>{dict.actions.confirm}</span>
        </button>

        <button
          type="button"
          onClick={onEdit}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#F1F5F9]"
        >
          <Edit3 className="h-4 w-4" aria-hidden="true" />
          <span>{dict.actions.edit}</span>
        </button>

        <button
          type="button"
          onClick={onReject}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#991B1B] hover:bg-[#FEE2E2]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
          <span>{dict.actions.reject}</span>
        </button>
      </div>
    </article>
  );
}
