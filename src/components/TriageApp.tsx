"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckSquare,
  ListOrdered,
  Map as MapIcon,
  PlusCircle,
  Search,
  ShieldCheck,
} from "lucide-react";
import { getDictionary, type UiLanguage } from "@/lib/i18n";
import type { Priority, TriageBatchResponse, TriageReport } from "@/lib/schema";
import { useTriageStore } from "@/store/triageStore";
import { ControlRoomNav } from "./ControlRoomNav";
import { DetailPanel } from "./DetailPanel";
import { DisclaimerBanner } from "./DisclaimerBanner";
import { EditVerifyModal } from "./EditVerifyModal";
import { HeaderBar } from "./HeaderBar";
import { HealthStrip } from "./HealthStrip";
import { IntakePanel, type TriageSubmitItem } from "./IntakePanel";
import { MapView } from "./MapView";
import { QueueCard } from "./QueueCard";
import { TrustPanel } from "./TrustPanel";

type QueueFilter = "all" | "verify" | "confirmed" | "rejected";
type RightTab = "detail" | "map" | "trust";
type MobileTab = "queue" | "verify" | "map" | "trust" | "add";

const PRIORITY_ORDER: Record<Priority["level"], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function TriageApp() {
  const {
    reports,
    selectedReportId,
    revealedPiiIds,
    channelByReportId,
    auditLog,
    language,
    aiUnavailable,
    rateLimitError,
    apiError,
    setLanguage,
    setSelectedReportId,
    setRateLimitError,
    setApiError,
    addReports,
    confirmReport,
    editReport,
    rejectReport,
    unmergeReport,
    toggleRevealPii,
    clearAll,
  } = useTriageStore();

  const dict = useMemo(() => getDictionary(language as UiLanguage), [language]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [search, setSearch] = useState("");
  const [rightTab, setRightTab] = useState<RightTab>("detail");
  const [mobileTab, setMobileTab] = useState<MobileTab>("queue");
  const [editingReport, setEditingReport] = useState<TriageReport | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  // Sync <html lang="..."> with active UI language
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // Sync mobile verify tab filter cleanly
  const effectiveFilter: QueueFilter = mobileTab === "verify" ? "verify" : filter;

  // Primary queue excludes child reports currently merged under a parent
  const primaryReports = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports
      .filter((r) => !r.mergedIntoId)
      .filter((r) => {
        if (effectiveFilter === "verify") {
          return r.operatorStatus === "pending" && r.priority.needs_human_verification;
        }
        if (effectiveFilter === "confirmed") return r.operatorStatus === "confirmed";
        if (effectiveFilter === "rejected") return r.operatorStatus === "rejected";
        return true;
      })
      .filter((r) => {
        if (!q) return true;
        const selfMatch =
          r.maskedText.toLowerCase().includes(q) ||
          (r.extraction.location?.text.toLowerCase().includes(q) ?? false) ||
          r.priority.reason.toLowerCase().includes(q);
        if (selfMatch) return true;
        if (r.mergedIds.length > 1) {
          return reports.some(
            (child) =>
              child.mergedIntoId === r.id &&
              (child.maskedText.toLowerCase().includes(q) ||
                (child.extraction.location?.text.toLowerCase().includes(q) ?? false)),
          );
        }
        return false;
      })
      .sort((a, b) => {
        const diff = PRIORITY_ORDER[a.priority.level] - PRIORITY_ORDER[b.priority.level];
        if (diff !== 0) return diff;
        return Date.parse(b.receivedAt) - Date.parse(a.receivedAt);
      });
  }, [reports, effectiveFilter, search]);

  const selectedReport = useMemo(() => {
    const direct = reports.find((r) => r.id === selectedReportId && !r.mergedIntoId);
    if (direct) return direct;
    const child = reports.find(
      (r) => r.id === selectedReportId && Boolean(r.mergedIntoId),
    );
    if (child?.mergedIntoId) {
      const parent = reports.find(
        (r) => r.id === child.mergedIntoId && !r.mergedIntoId,
      );
      if (parent) return parent;
    }
    return primaryReports[0] ?? null;
  }, [reports, selectedReportId, primaryReports]);

  const groupedReports = useMemo(() => {
    if (!selectedReport) return [];
    const childIdSet = new Set(selectedReport.mergedIds);
    const children = reports.filter(
      (r) =>
        r.id !== selectedReport.id &&
        (r.mergedIntoId === selectedReport.id || childIdSet.has(r.id)),
    );
    return [selectedReport, ...children];
  }, [reports, selectedReport]);

  const handleSubmitMessages = useCallback(
    async (messages: TriageSubmitItem[]): Promise<boolean> => {
      setIsSubmitting(true);
      setRateLimitError(null);
      setApiError(null);
      try {
        const currentExisting = useTriageStore
          .getState()
          .reports.filter((r) => !r.mergedIntoId)
          .slice(0, 200)
          .map((r) => ({
            id: r.id,
            receivedAt: r.receivedAt,
            ...(r.maskedText ? { maskedText: r.maskedText.slice(0, 2000) } : {}),
            extraction: r.extraction,
          }));

        // Strip UI-only fields (like channel) because TriageInputMessageSchema is .strict()
        const payloadMessages = messages.map((m) => ({
          ...(m.id ? { id: m.id } : {}),
          text: m.text,
          ...(m.receivedAt ? { receivedAt: m.receivedAt } : {}),
        }));

        const channelMap: Record<string, string> = {};
        for (const m of messages) {
          if (m.id && m.channel) {
            channelMap[m.id] = m.channel;
          }
        }

        const res = await fetch("/api/triage", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messages: payloadMessages,
            existingReports: currentExisting,
          }),
        });

        if (res.status === 429) {
          let errMsg = dict.alerts.rateLimited;
          try {
            const body = (await res.json()) as { error?: string };
            if (body?.error) errMsg = body.error;
          } catch {
            // keep default
          }
          setRateLimitError(errMsg);
          return false;
        }

        if (!res.ok) {
          let errMsg = dict.alerts.triageError;
          try {
            const body = (await res.json()) as { error?: string; details?: string };
            if (body?.error && body?.details) {
              errMsg = `${body.error} (${body.details})`;
            } else if (body?.error) {
              errMsg = body.error;
            }
          } catch {
            errMsg = `${dict.alerts.triageError} (HTTP ${res.status})`;
          }
          setApiError(errMsg);
          return false;
        }

        const data = (await res.json()) as TriageBatchResponse;
        addReports(data.reports, data.aiUnavailable, channelMap);

        const newCriticals = data.reports.filter(
          (r) => r.priority.level === "critical",
        );
        if (newCriticals.length > 0) {
          setLiveAnnouncement(
            `${newCriticals.length} new Critical triage report(s): ${newCriticals[0].priority.reason}`,
          );
        }
        return true;
      } catch {
        setApiError(dict.alerts.networkError);
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      addReports,
      dict.alerts.networkError,
      dict.alerts.rateLimited,
      dict.alerts.triageError,
      setApiError,
      setRateLimitError,
    ],
  );

  // Keyboard shortcuts: J/K navigate, C confirm, E edit, R reject
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingReport) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (primaryReports.length === 0) return;

      const currentIdx = primaryReports.findIndex(
        (r) => r.id === selectedReport?.id,
      );
      const activeIdx = currentIdx >= 0 ? currentIdx : 0;
      const active = primaryReports[activeIdx];
      if (!active) return;

      const key = e.key.toLowerCase();
      if (key === "j") {
        e.preventDefault();
        const next = primaryReports[Math.min(primaryReports.length - 1, activeIdx + 1)];
        if (next) setSelectedReportId(next.id);
      } else if (key === "k") {
        e.preventDefault();
        const prev = primaryReports[Math.max(0, activeIdx - 1)];
        if (prev) setSelectedReportId(prev.id);
      } else if (key === "c") {
        e.preventDefault();
        confirmReport(active.id);
      } else if (key === "e") {
        e.preventDefault();
        setEditingReport(active);
      } else if (key === "r") {
        e.preventDefault();
        rejectReport(active.id);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    editingReport,
    primaryReports,
    selectedReport,
    setSelectedReportId,
    confirmReport,
    rejectReport,
  ]);

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-[#1E293B]">
      {/* Accessible polite live region for new Critical alerts */}
      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      <DisclaimerBanner
        dict={dict}
        aiUnavailable={aiUnavailable}
        rateLimitError={rateLimitError}
        onDismissRateLimit={() => setRateLimitError(null)}
        apiError={apiError}
        onDismissApiError={() => setApiError(null)}
      />

      <HeaderBar
        dict={dict}
        language={language}
        onLanguageChange={setLanguage}
        reports={reports}
        onClearAll={clearAll}
      />

      <ControlRoomNav dict={dict} />
      <HealthStrip dict={dict} />

      {/* Main 3-column desktop / tab-switched mobile grid */}
      <main className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-4 p-4 pb-24 lg:grid-cols-[320px_minmax(0,1fr)_390px] lg:pb-6">
        {/* Left column: Intake */}
        <div className={mobileTab === "add" ? "block" : "hidden lg:block"}>
          <IntakePanel
            dict={dict}
            isSubmitting={isSubmitting}
            onSubmitMessages={handleSubmitMessages}
          />
        </div>

        {/* Centre column: Priority Queue */}
        <section
          aria-label={dict.queue.title}
          className={
            mobileTab === "queue" || mobileTab === "verify"
              ? "flex flex-col gap-3"
              : "hidden lg:flex lg:flex-col lg:gap-3"
          }
        >
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#1E293B]">
                {dict.queue.title} ({primaryReports.length})
              </h2>
              <span className="text-[11px] font-medium text-[#475569]">
                {dict.queue.shortcutsHint}
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search
                  className="pointer-events-none absolute top-3.5 left-2.5 h-4 w-4 text-[#64748B]"
                  aria-hidden="true"
                />
                <label htmlFor="queue-search" className="sr-only">
                  {dict.queue.searchPlaceholder}
                </label>
                <input
                  id="queue-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={dict.queue.searchPlaceholder}
                  className="min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] py-1.5 pr-3 pl-8 text-xs text-[#1E293B]"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ["all", dict.queue.filterAll],
                    ["verify", dict.queue.filterNeedsVerify],
                    ["confirmed", dict.queue.filterConfirmed],
                    ["rejected", dict.queue.filterRejected],
                  ] as Array<[QueueFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setFilter(key);
                      if (mobileTab === "verify" && key !== "verify") {
                        setMobileTab("queue");
                      }
                    }}
                    aria-pressed={effectiveFilter === key}
                    className={`min-h-[44px] rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      effectiveFilter === key
                        ? "bg-[#2563EB] text-white"
                        : "border border-[#E2E8F0] bg-[#F8FAFC] text-[#1E293B] hover:bg-[#E2E8F0]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {primaryReports.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#FFFFFF] p-8 text-center text-sm text-[#475569]">
              {dict.queue.empty}
            </div>
          ) : (
            <div className="space-y-3">
              {primaryReports.map((report) => (
                <QueueCard
                  key={report.id}
                  report={report}
                  dict={dict}
                  selected={selectedReport?.id === report.id}
                  channel={channelByReportId[report.id]}
                  onSelect={() => {
                    setSelectedReportId(report.id);
                    setRightTab("detail");
                  }}
                  onConfirm={() => confirmReport(report.id)}
                  onEdit={() => setEditingReport(report)}
                  onReject={() => rejectReport(report.id)}
                  onUnmerge={() => unmergeReport(report.id)}
                />
              ))}
            </div>
          )}
        </section>

        {/* Right column: Detail / Map / Trust */}
        <aside
          aria-label={dict.detail.title}
          className={
            mobileTab === "map" ||
            mobileTab === "trust" ||
            ((mobileTab === "queue" || mobileTab === "verify") && selectedReport !== null)
              ? "flex flex-col gap-3"
              : "hidden lg:flex lg:flex-col lg:gap-3"
          }
        >
          <div
            role="tablist"
            aria-label="Inspector panels"
            className="hidden grid-cols-3 gap-1 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-1 lg:grid"
          >
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "detail"}
              onClick={() => setRightTab("detail")}
              className={`min-h-[44px] rounded-lg text-xs font-semibold ${
                rightTab === "detail"
                  ? "bg-[#2563EB] text-white"
                  : "text-[#1E293B] hover:bg-[#F1F5F9]"
              }`}
            >
              {dict.detail.title.split(" ")[0]}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "map"}
              onClick={() => setRightTab("map")}
              className={`min-h-[44px] rounded-lg text-xs font-semibold ${
                rightTab === "map"
                  ? "bg-[#2563EB] text-white"
                  : "text-[#1E293B] hover:bg-[#F1F5F9]"
              }`}
            >
              {dict.tabs.map}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "trust"}
              onClick={() => setRightTab("trust")}
              className={`min-h-[44px] rounded-lg text-xs font-semibold ${
                rightTab === "trust"
                  ? "bg-[#2563EB] text-white"
                  : "text-[#1E293B] hover:bg-[#F1F5F9]"
              }`}
            >
              {dict.tabs.trust}
            </button>
          </div>

          {(mobileTab === "map" || rightTab === "map") &&
          mobileTab !== "trust" ? (
            <MapView dict={dict} reports={reports} />
          ) : mobileTab === "trust" || rightTab === "trust" ? (
            <TrustPanel dict={dict} reports={reports} />
          ) : (
            <DetailPanel
              report={selectedReport}
              groupedReports={groupedReports}
              dict={dict}
              revealedPiiIds={revealedPiiIds}
              onToggleRevealPii={(id) => toggleRevealPii(id)}
              onUnmerge={(id) => unmergeReport(id)}
              channelByReportId={channelByReportId}
              auditLog={auditLog}
            />
          )}
        </aside>
      </main>

      {/* Mobile bottom tab bar (44px+ touch targets) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed right-0 bottom-0 left-0 z-40 grid grid-cols-5 border-t border-[#E2E8F0] bg-[#FFFFFF] lg:hidden"
      >
        {(
          [
            ["queue", dict.tabs.queue, ListOrdered],
            ["verify", dict.tabs.verify, CheckSquare],
            ["map", dict.tabs.map, MapIcon],
            ["trust", dict.tabs.trust, ShieldCheck],
            ["add", dict.tabs.add, PlusCircle],
          ] as Array<[MobileTab, string, typeof ListOrdered]>
        ).map(([tabId, label, Icon]) => (
          <button
            key={tabId}
            type="button"
            onClick={() => {
              setMobileTab(tabId);
              if (tabId === "map") setRightTab("map");
              else if (tabId === "trust") setRightTab("trust");
              else if (tabId === "queue" || tabId === "verify") setRightTab("detail");
            }}
            aria-current={mobileTab === tabId ? "page" : undefined}
            className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
              mobileTab === tabId ? "text-[#2563EB]" : "text-[#475569]"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {editingReport && (
        <EditVerifyModal
          report={editingReport}
          dict={dict}
          onClose={() => setEditingReport(null)}
          onSave={(patch) => {
            editReport(editingReport.id, patch);
            setEditingReport(null);
          }}
        />
      )}
    </div>
  );
}
