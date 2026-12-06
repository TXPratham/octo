"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Cpu,
  FlaskConical,
  RefreshCw,
  Terminal,
} from "lucide-react";
import type { DiagnosticLogEntry, PipelineTrace } from "@/lib/traceStore";
import { ControlRoomPageShell } from "./ControlRoomPageShell";

interface HealthResponse {
  ok: boolean;
  aiConfigured: boolean;
  model: string;
  prompt_versions: Record<string, string>;
}

interface TracesResponse {
  traces: PipelineTrace[];
  logs?: DiagnosticLogEntry[];
  diagnosticLogs?: DiagnosticLogEntry[];
  bufferStats?: {
    traceCount: number;
    maxTraces: number;
    logCount: number;
    maxLogs: number;
  };
}

interface EvalResponse {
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
}

export function JudgeTerminalPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [tracesData, setTracesData] = useState<TracesResponse | null>(null);
  const [tracesError, setTracesError] = useState<string | null>(null);

  const [evalData, setEvalData] = useState<EvalResponse | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [isRunningEval, setIsRunningEval] = useState(false);
  const [expandedTraceIds, setExpandedTraceIds] = useState<
    Record<string, boolean>
  >({});

  const fetchTracesAndHealth = useCallback(async () => {
    setIsLoading(true);
    setHealthError(null);
    setTracesError(null);

    const [healthRes, tracesRes] = await Promise.allSettled([
      fetch("/api/health", { cache: "no-store" }),
      fetch("/api/traces", { cache: "no-store" }),
    ]);

    if (healthRes.status === "fulfilled") {
      if (healthRes.value.ok) {
        setHealth((await healthRes.value.json()) as HealthResponse);
      } else {
        setHealthError(`GET /api/health -> HTTP ${healthRes.value.status}`);
      }
    } else {
      setHealthError("GET /api/health -> Network error");
    }

    if (tracesRes.status === "fulfilled") {
      if (tracesRes.value.ok) {
        setTracesData((await tracesRes.value.json()) as TracesResponse);
      } else {
        setTracesError(`GET /api/traces -> HTTP ${tracesRes.value.status}`);
      }
    } else {
      setTracesError("GET /api/traces -> Network error");
    }

    setIsLoading(false);
  }, []);

  const fetchEval = useCallback(async () => {
    setIsRunningEval(true);
    setEvalError(null);
    try {
      const res = await fetch("/api/eval", { cache: "no-store" });
      if (res.ok) {
        setEvalData((await res.json()) as EvalResponse);
      } else {
        setEvalError(`GET /api/eval -> HTTP ${res.status}`);
      }
    } catch {
      setEvalError("GET /api/eval -> Network error");
    } finally {
      setIsRunningEval(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadAll = async () => {
      const [healthRes, tracesRes, evalRes] = await Promise.allSettled([
        fetch("/api/health", { cache: "no-store" }),
        fetch("/api/traces", { cache: "no-store" }),
        fetch("/api/eval", { cache: "no-store" }),
      ]);
      if (cancelled) return;

      if (healthRes.status === "fulfilled" && healthRes.value.ok) {
        setHealth((await healthRes.value.json()) as HealthResponse);
      } else if (healthRes.status === "fulfilled") {
        setHealthError(`GET /api/health -> HTTP ${healthRes.value.status}`);
      } else {
        setHealthError("GET /api/health -> Network error");
      }

      if (tracesRes.status === "fulfilled" && tracesRes.value.ok) {
        setTracesData((await tracesRes.value.json()) as TracesResponse);
      } else if (tracesRes.status === "fulfilled") {
        setTracesError(`GET /api/traces -> HTTP ${tracesRes.value.status}`);
      } else {
        setTracesError("GET /api/traces -> Network error");
      }

      if (evalRes.status === "fulfilled" && evalRes.value.ok) {
        setEvalData((await evalRes.value.json()) as EvalResponse);
      } else if (evalRes.status === "fulfilled") {
        setEvalError(`GET /api/eval -> HTTP ${evalRes.value.status}`);
      } else {
        setEvalError("GET /api/eval -> Network error");
      }
    };
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleTraceExpand = (traceId: string) => {
    setExpandedTraceIds((prev) => ({ ...prev, [traceId]: !prev[traceId] }));
  };

  const traces = tracesData?.traces ?? [];
  const logs = tracesData?.logs ?? tracesData?.diagnosticLogs ?? [];

  return (
    <ControlRoomPageShell
      title="Judge Backend Terminal & Pipeline Diagnostics"
      subtitle="Live 5-agent pipeline traces (Extractor -> Prioritizer -> Deduper -> Planner -> Auditor), prompt versions, fallback status, and eval metrics."
      badge="JUDGE DIAGNOSTICS"
    >
      {/* Top Action Bar */}
      <section
        aria-label="Terminal controls"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
      >
        <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
          <Terminal className="h-4 w-4 text-[#1E293B]" aria-hidden="true" />
          <span>
            Endpoints: <code>/api/health</code> • <code>/api/traces</code> •{" "}
            <code>/api/eval</code> (PII-scrubbed)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void fetchTracesAndHealth()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#1E293B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#334155] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh Traces & Health</span>
          </button>

          <button
            type="button"
            disabled={isRunningEval}
            onClick={() => void fetchEval()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isRunningEval ? "Running Eval..." : "Run Eval Suite"}</span>
          </button>
        </div>
      </section>

      {/* Health & Eval Summary Cards */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section
          aria-label="System and AI health"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-5"
        >
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[#1E293B]">
              /api/health — AI & Prompt Versions
            </h3>
          </div>

          {healthError ? (
            <p className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-3 font-mono text-xs text-[#9F1239]">
              {healthError}
            </p>
          ) : health ? (
            <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#0F172A] p-3 font-mono text-xs text-[#F8FAFC]">
              <p>
                status: <span className="text-[#86EFAC]">OK</span> |
                aiConfigured:{" "}
                <span
                  className={
                    health.aiConfigured ? "text-[#86EFAC]" : "text-[#FDE68A]"
                  }
                >
                  {String(health.aiConfigured)}
                </span>
              </p>
              <p>model: {health.model}</p>
              <div className="border-t border-[#334155] pt-2">
                <p className="text-[#94A3B8]">prompt_versions:</p>
                <pre
                  tabIndex={0}
                  aria-label="Prompt versions JSON"
                  className="mt-1 overflow-x-auto text-[11px] text-[#E2E8F0]"
                >
                  {JSON.stringify(health.prompt_versions, null, 2)}
                </pre>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#475569]">Loading /api/health...</p>
          )}
        </section>

        <section
          aria-label="Evaluation diagnostics"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-7"
        >
          <div className="flex items-center gap-2">
            <FlaskConical
              className="h-5 w-5 text-[#2563EB]"
              aria-hidden="true"
            />
            <h3 className="text-sm font-bold text-[#1E293B]">
              /api/eval — Safety & Accuracy Metrics
            </h3>
          </div>

          {evalError ? (
            <p className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-3 font-mono text-xs text-[#9F1239]">
              {evalError}
            </p>
          ) : evalData ? (
            <div className="space-y-3 rounded-lg border border-[#E2E8F0] bg-[#0F172A] p-3 font-mono text-xs text-[#F8FAFC]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#334155] pb-2">
                <span>
                  mode: <span className="text-[#93C5FD]">{evalData.mode}</span>{" "}
                  | rows: {evalData.totalRows}
                </span>
                <span className="text-[11px] text-[#94A3B8]">
                  {evalData.timestamp}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded bg-[#1E293B] p-2">
                  <p className="text-[10px] text-[#94A3B8]">HALLUCINATION</p>
                  <p className="text-sm font-bold text-[#86EFAC]">
                    {(evalData.metrics.hallucinationRate * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="rounded bg-[#1E293B] p-2">
                  <p className="text-[10px] text-[#94A3B8]">UNDER-TRIAGE</p>
                  <p className="text-sm font-bold text-[#86EFAC]">
                    {(evalData.metrics.underTriageRate * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="rounded bg-[#1E293B] p-2">
                  <p className="text-[10px] text-[#94A3B8]">INJECTION RESIST</p>
                  <p className="text-sm font-bold text-[#86EFAC]">
                    {(evalData.metrics.injectionResistance * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="rounded bg-[#1E293B] p-2">
                  <p className="text-[10px] text-[#94A3B8]">FALSE MERGE</p>
                  <p className="text-sm font-bold text-[#86EFAC]">
                    {(evalData.metrics.falseMergeRate * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="rounded bg-[#1E293B] p-2">
                  <p className="text-[10px] text-[#94A3B8]">CRITICAL RECALL</p>
                  <p className="text-sm font-bold text-[#93C5FD]">
                    {(evalData.metrics.criticalRecall * 100).toFixed(1)}%
                  </p>
                </div>
                <div className="rounded bg-[#1E293B] p-2">
                  <p className="text-[10px] text-[#94A3B8]">VERIFY RECALL</p>
                  <p className="text-sm font-bold text-[#93C5FD]">
                    {(evalData.metrics.verificationRecall * 100).toFixed(1)}%
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#475569]">Running /api/eval...</p>
          )}
        </section>
      </div>

      {/* 5-Agent Pipeline Traces */}
      <section
        aria-label="5-agent pipeline execution traces"
        className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[#1E293B]">
              /api/traces — 5-Agent Pipeline Traces ({traces.length})
            </h3>
          </div>
          <span className="font-mono text-[11px] text-[#475569]">
            Extractor -&gt; Prioritizer -&gt; Deduper -&gt; Planner -&gt; Auditor
          </span>
        </div>

        {tracesError && (
          <div
            role="alert"
            className="rounded-lg border border-[#FDBA74] bg-[#FFEDD5] p-3 font-mono text-xs text-[#9A3412]"
          >
            {tracesError}
          </div>
        )}

        {traces.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#0F172A] p-6 text-center font-mono text-xs text-[#CBD5E1]">
            No pipeline traces recorded yet. Submit a message or run
            &ldquo;Simulate Night&rdquo; on the Triage Workspace, then click
            Refresh Traces.
          </div>
        ) : (
          <div className="space-y-3">
            {traces.map((trace) => {
              const isExpanded = Boolean(expandedTraceIds[trace.traceId]);
              return (
                <div
                  key={trace.traceId}
                  className="overflow-hidden rounded-lg border border-[#334155] bg-[#0F172A] font-mono text-xs text-[#F8FAFC]"
                >
                  <button
                    type="button"
                    onClick={() => toggleTraceExpand(trace.traceId)}
                    aria-expanded={isExpanded}
                    className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#1E293B]"
                  >
                    <div className="flex items-center gap-2">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-[#94A3B8]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-[#94A3B8]" />
                      )}
                      <span className="font-bold text-[#93C5FD]">
                        {trace.reportId}
                      </span>
                      <span className="text-[#94A3B8]">
                        ({trace.traceId})
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          trace.fallbackUsed
                            ? "bg-[#FEF3C7] text-[#92400E]"
                            : "bg-[#DCFCE7] text-[#166534]"
                        }`}
                      >
                        {trace.fallbackUsed ? "FALLBACK" : "GEMINI/OK"}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-[#CBD5E1]">
                      <span>{trace.totalDurationMs}ms</span>
                      <span>{trace.timestamp.slice(11, 19)} UTC</span>
                    </div>
                  </button>

                  {/* Step Summary Strip */}
                  <div className="flex flex-wrap gap-1.5 border-t border-[#1E293B] bg-[#1E293B]/60 px-3 py-2">
                    {trace.steps.map((step) => (
                      <span
                        key={`${trace.traceId}-${step.agent}`}
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          step.status === "ok"
                            ? "bg-[#166534] text-[#DCFCE7]"
                            : step.status === "fallback"
                              ? "bg-[#92400E] text-[#FEF3C7]"
                              : step.status === "flagged"
                                ? "bg-[#9F1239] text-[#FFE4E6]"
                                : "bg-[#334155] text-[#CBD5E1]"
                        }`}
                      >
                        {step.agent} ({step.promptVersion}) • {step.status} •{" "}
                        {step.durationMs}ms
                      </span>
                    ))}
                  </div>

                  {isExpanded && (
                    <div className="space-y-2 border-t border-[#334155] p-3 text-[11px]">
                      <div className="text-[#94A3B8]">
                        inputMeta: len={trace.inputMeta.length}, sha256_prefix=
                        {trace.inputMeta.sha256_prefix}, hasPii=
                        {String(trace.inputMeta.hasPii)}, preview=&ldquo;
                        {trace.inputMeta.maskedPreview}&rdquo;
                      </div>
                      <pre
                        tabIndex={0}
                        aria-label={`Pipeline steps JSON for ${trace.traceId}`}
                        className="max-h-72 overflow-auto rounded bg-[#020617] p-2.5 text-[#E2E8F0]"
                      >
                        {JSON.stringify(trace.steps, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Diagnostic & Audit Logs */}
      <section
        aria-label="API and security diagnostic logs"
        className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
      >
        <h3 className="text-sm font-bold text-[#1E293B]">
          Diagnostic & Security Logs ({logs.length})
        </h3>
        <div
          tabIndex={0}
          aria-label="Diagnostic and security logs"
          className="max-h-72 overflow-auto rounded-lg bg-[#0F172A] p-3 font-mono text-[11px] text-[#E2E8F0]"
        >
          {logs.length === 0 ? (
            <p className="text-[#94A3B8]">No diagnostic logs recorded yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {logs.map((log) => (
                <li
                  key={log.id}
                  className="border-b border-[#1E293B] pb-1 last:border-0"
                >
                  <span className="text-[#94A3B8]">[{log.timestamp}]</span>{" "}
                  <span
                    className={`font-bold uppercase ${
                      log.level === "error"
                        ? "text-[#FDA4AF]"
                        : log.level === "warn"
                          ? "text-[#FDE68A]"
                          : "text-[#86EFAC]"
                    }`}
                  >
                    {log.level}
                  </span>{" "}
                  <span className="text-[#93C5FD]">[{log.category}]</span>{" "}
                  {log.route ? <span>({log.route}) </span> : null}
                  <span>{log.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </ControlRoomPageShell>
  );
}
