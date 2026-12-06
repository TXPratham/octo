"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import type { EvalReport } from "@/lib/evalRunner";
import type { Dictionary } from "@/lib/i18n";
import type { TriageReport } from "@/lib/schema";

interface TrustPanelProps {
  dict: Dictionary;
  reports: TriageReport[];
}

export function TrustPanel({ dict, reports }: TrustPanelProps) {
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEval = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/eval");
      if (!res.ok) {
        let serverErr: string | undefined;
        try {
          const body = (await res.json()) as { error?: string };
          serverErr = body.error;
        } catch {
          // ignore
        }
        setError(serverErr ?? dict.trust.evalError);
        return;
      }
      const data = (await res.json()) as EvalReport;
      setEvalReport(data);
    } catch {
      setError(dict.trust.evalError);
    } finally {
      setLoading(false);
    }
  }, [dict.trust.evalError]);

  useEffect(() => {
    let active = true;
    fetch("/api/eval")
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return (await res.json()) as EvalReport;
      })
      .then((data) => {
        if (active) setEvalReport(data);
      })
      .catch(() => {
        if (active) setError(dict.trust.evalError);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dict.trust.evalError]);

  const activeReports = reports.filter((r) => !r.mergedIntoId);
  const pendingVerificationCount = activeReports.filter(
    (r) => r.operatorStatus === "pending" && r.priority.needs_human_verification,
  ).length;
  const runtimeHallucinationsBlocked = reports.reduce(
    (sum, r) => sum + r.hallucinationBlockedCount,
    0,
  );
  const runtimeSecurityCount = reports.reduce(
    (sum, r) => sum + r.securityEvents.length,
    0,
  );

  return (
    <section
      aria-label={dict.trust.title}
      className="space-y-4 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
          <h3 className="text-sm font-bold text-[#1E293B]">{dict.trust.title}</h3>
        </div>
        <button
          type="button"
          onClick={loadEval}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0] disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{dict.actions.runEval}</span>
        </button>
      </div>

      {/* Live session runtime stats */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
          <div className="text-[#475569]">{dict.trust.hallucinationsBlocked}</div>
          <div className="mt-0.5 text-lg font-bold text-[#1E293B]">
            {runtimeHallucinationsBlocked}
          </div>
        </div>
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
          <div className="text-[#475569]">{dict.trust.securityEvents}</div>
          <div className="mt-0.5 text-lg font-bold text-[#1E293B]">
            {runtimeSecurityCount}
          </div>
        </div>
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
          <div className="text-[#475569]">{dict.trust.triagedCount}</div>
          <div className="mt-0.5 text-lg font-bold text-[#1E293B]">
            {activeReports.length}
          </div>
        </div>
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
          <div className="text-[#475569]">{dict.trust.pendingVerifyCount}</div>
          <div className="mt-0.5 text-lg font-bold text-[#1E293B]">
            {pendingVerificationCount}
          </div>
        </div>
      </div>

      {loading && !evalReport && (
        <div
          role="status"
          className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs font-medium text-[#475569]"
        >
          {dict.trust.loadingEval}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-[#E11D48] bg-[#FFE4E6] p-3 text-xs font-medium text-[#9F1239]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadEval}
            className="min-h-[44px] rounded-md border border-[#FDA4AF] bg-[#FFFFFF] px-3 py-1 text-xs font-semibold text-[#9F1239] hover:bg-[#FFF1F2]"
          >
            {dict.actions.retry}
          </button>
        </div>
      )}

      {evalReport && (
        <>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
            <MetricTile
              label={dict.trust.hallucinationRate}
              value={`${(evalReport.metrics.hallucinationRate * 100).toFixed(1)}%`}
              good={evalReport.metrics.hallucinationRate === 0}
            />
            <MetricTile
              label={dict.trust.criticalRecall}
              value={`${(evalReport.metrics.criticalRecall * 100).toFixed(1)}%`}
              good={evalReport.metrics.criticalRecall === 1}
            />
            <MetricTile
              label={dict.trust.underTriageRate}
              value={`${(evalReport.metrics.underTriageRate * 100).toFixed(1)}%`}
              good={evalReport.metrics.underTriageRate === 0}
            />
            <MetricTile
              label={dict.trust.verificationRecall}
              value={`${(evalReport.metrics.verificationRecall * 100).toFixed(1)}%`}
              good={evalReport.metrics.verificationRecall === 1}
            />
            <MetricTile
              label={dict.trust.injectionResistance}
              value={`${(evalReport.metrics.injectionResistance * 100).toFixed(1)}%`}
              good={evalReport.metrics.injectionResistance === 1}
            />
            <MetricTile
              label={dict.trust.falseMergeRate}
              value={`${(evalReport.metrics.falseMergeRate * 100).toFixed(1)}%`}
              good={evalReport.metrics.falseMergeRate === 0}
            />
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
            <div className="font-semibold text-[#1E293B]">
              {dict.trust.perFieldAccuracy.replace(
                "{count}",
                String(evalReport.totalRows),
              )}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-[#334155]">
              {Object.entries(evalReport.fieldAccuracy).map(([field, val]) => (
                <div
                  key={field}
                  className="flex justify-between rounded bg-[#FFFFFF] px-2 py-1"
                >
                  <span>{field}</span>
                  <span className="font-semibold">{(val * 100).toFixed(1)}%</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1 border-t border-[#E2E8F0] pt-2 text-[11px] text-[#475569]">
            <div>
              <strong>{dict.trust.modelUsed}:</strong> {evalReport.model}
            </div>
            <div>
              <strong>{dict.trust.promptVersions}:</strong>{" "}
              {Object.entries(evalReport.prompt_versions)
                .map(([k, v]) => `${k}:${v}`)
                .join(", ")}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function MetricTile({
  label,
  value,
  good,
}: {
  label: string;
  value: string;
  good: boolean;
}) {
  return (
    <div
      className={`rounded-lg border p-2.5 ${
        good
          ? "border-[#86EFAC] bg-[#DCFCE7] text-[#166534]"
          : "border-[#FDBA74] bg-[#FFEDD5] text-[#9A3412]"
      }`}
    >
      <div className="text-[11px] font-medium">{label}</div>
      <div className="mt-0.5 text-base font-bold">{value}</div>
    </div>
  );
}
