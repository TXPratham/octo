"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Clock,
  Cpu,
  Radio,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Truck,
} from "lucide-react";
import { MapView } from "@/components/MapView";
import {
  formatDurationCompact,
  getEffectiveLifecycleState,
  getOldestUnverifiedCriticalSummary,
} from "@/config/sla";
import {
  getSensorTimestampIso,
  isSensorStale,
  SIMULATED_COMMS_CHANNELS,
  SIMULATED_RESOURCE_REGISTRY,
  SIMULATED_SENSORS,
} from "@/lib/controlRoom";
import { getDictionary } from "@/lib/i18n";
import { useTriageStore } from "@/store/triageStore";
import { ControlRoomPageShell } from "./ControlRoomPageShell";

interface HealthPayload {
  ok: boolean;
  aiConfigured: boolean;
  model: string;
}

export function WallDashboardPage() {
  const { reports, language, aiUnavailable } = useTriageStore();
  const dict = useMemo(() => getDictionary(language), [language]);

  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [lastRefreshedIso, setLastRefreshedIso] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthPayload | null>(null);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as HealthPayload;
        setHealth(data);
      }
    } catch {
      // Non-fatal on wall display
    }
    setLastRefreshedIso(new Date().toISOString());
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (!cancelled && res.ok) {
          const data = (await res.json()) as HealthPayload;
          setHealth(data);
        }
      } catch {
        // Non-fatal on wall display
      }
      if (!cancelled) {
        setLastRefreshedIso(new Date().toISOString());
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // 1-second timer for oldest unverified Critical SLA countdown (client-only to avoid SSR hydration mismatch)
  useEffect(() => {
    const t0 = setTimeout(() => setNowMs(Date.now()), 0);
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearTimeout(t0);
      clearInterval(id);
    };
  }, []);

  // 10-second auto-refresh indicator for wall telemetry & health
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      void fetchHealth();
    }, 10_000);
    return () => clearInterval(id);
  }, [autoRefresh, fetchHealth]);

  const primaryReports = useMemo(
    () => reports.filter((r) => !r.mergedIntoId),
    [reports],
  );

  const counts = useMemo(() => {
    const out = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      needsVerification: 0,
      confirmed: 0,
    };
    for (const r of primaryReports) {
      out[r.priority.level]++;
      const state = getEffectiveLifecycleState(r);
      if (state === "needs_verification" || r.operatorStatus === "pending") {
        out.needsVerification++;
      }
      if (r.operatorStatus === "confirmed") {
        out.confirmed++;
      }
    }
    return out;
  }, [primaryReports]);

  const oldestCritical = useMemo(
    () =>
      nowMs === null
        ? { ageMs: null, reportId: null, count: 0 }
        : getOldestUnverifiedCriticalSummary(primaryReports, nowMs),
    [primaryReports, nowMs],
  );

  const confirmedSummaryRows = useMemo(
    () =>
      primaryReports
        .filter((r) => r.operatorStatus === "confirmed")
        .slice(0, 8),
    [primaryReports],
  );

  return (
    <ControlRoomPageShell
      title="Control Room Video Wall"
      subtitle="Read-only situational awareness display — zero raw citizen message text or unmasked PII."
      badge="READ-ONLY WALL"
    >
      {/* Top Wall Controls: Auto-Refresh + Brightness/Contrast */}
      <section
        aria-label="Wall display controls"
        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span
            role="status"
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
              autoRefresh
                ? "border border-[#86EFAC] bg-[#DCFCE7] text-[#166534]"
                : "border border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]"
            }`}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${autoRefresh ? "animate-spin" : ""}`}
              style={autoRefresh ? { animationDuration: "6s" } : undefined}
              aria-hidden="true"
            />
            <span>
              {autoRefresh ? "Auto-Refresh ON (10s)" : "Auto-Refresh PAUSED"}
            </span>
          </span>
          <span className="text-xs text-[#475569]">
            Last sync:{" "}
            {lastRefreshedIso
              ? `${lastRefreshedIso.slice(11, 19)} UTC`
              : "Syncing..."}
          </span>
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className="min-h-[44px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0]"
          >
            {autoRefresh ? "Pause Auto-Refresh" : "Resume Auto-Refresh"}
          </button>
          <button
            type="button"
            onClick={() => void fetchHealth()}
            className="min-h-[44px] rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
          >
            Refresh Now
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal
              className="h-4 w-4 text-[#475569]"
              aria-hidden="true"
            />
            <label
              htmlFor="wall-brightness"
              className="text-xs font-semibold text-[#1E293B]"
            >
              Brightness ({brightness}%)
            </label>
            <input
              id="wall-brightness"
              type="range"
              min={75}
              max={125}
              value={brightness}
              onChange={(e) => setBrightness(Number(e.target.value))}
              className="h-2 w-24 accent-[#2563EB]"
            />
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="wall-contrast"
              className="text-xs font-semibold text-[#1E293B]"
            >
              Contrast ({contrast}%)
            </label>
            <input
              id="wall-contrast"
              type="range"
              min={85}
              max={130}
              value={contrast}
              onChange={(e) => setContrast(Number(e.target.value))}
              className="h-2 w-24 accent-[#2563EB]"
            />
          </div>

          {(brightness !== 100 || contrast !== 100) && (
            <button
              type="button"
              onClick={() => {
                setBrightness(100);
                setContrast(100);
              }}
              className="min-h-[44px] rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-xs font-semibold text-[#475569] hover:bg-[#F1F5F9]"
            >
              Reset
            </button>
          )}
        </div>
      </section>

      {/* Wall Content Area with Brightness/Contrast filter */}
      <div
        style={{ filter: `brightness(${brightness}%) contrast(${contrast}%)` }}
        className="space-y-6"
      >
        {/* Priority Counts + Oldest Unverified Critical SLA Timer */}
        <section
          aria-label="Priority counts and critical SLA timer"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
        >
          <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#9F1239]">
              Critical
            </p>
            <p className="mt-1 text-3xl font-extrabold text-[#9F1239]">
              {counts.critical}
            </p>
          </div>
          <div className="rounded-xl border border-[#FED7AA] bg-[#FFF7ED] p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#9A3412]">
              High
            </p>
            <p className="mt-1 text-3xl font-extrabold text-[#9A3412]">
              {counts.high}
            </p>
          </div>
          <div className="rounded-xl border border-[#FDE68A] bg-[#FEFCE8] p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#854D0E]">
              Medium
            </p>
            <p className="mt-1 text-3xl font-extrabold text-[#854D0E]">
              {counts.medium}
            </p>
          </div>
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#475569]">
              Low / Confirmed
            </p>
            <p className="mt-1 text-3xl font-extrabold text-[#1E293B]">
              {counts.low}{" "}
              <span className="text-sm font-semibold text-[#166534]">
                ({counts.confirmed} verified)
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#3730A3]">
              Needs Verification
            </p>
            <p className="mt-1 text-3xl font-extrabold text-[#3730A3]">
              {counts.needsVerification}
            </p>
          </div>
          <div
            className={`rounded-xl border p-4 ${
              oldestCritical.ageMs !== null && oldestCritical.ageMs >= 10 * 60_000
                ? "border-[#E11D48] bg-[#FFE4E6]"
                : "border-[#E2E8F0] bg-[#FFFFFF]"
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#1E293B]">
              <Clock className="h-3.5 w-3.5 text-[#9F1239]" aria-hidden="true" />
              <span>Oldest Unverified Critical</span>
            </div>
            <p className="mt-1 text-2xl font-extrabold text-[#1E293B]">
              {oldestCritical.ageMs !== null
                ? formatDurationCompact(oldestCritical.ageMs)
                : "0m"}
            </p>
            <p className="text-[11px] font-medium text-[#475569]">
              {oldestCritical.ageMs !== null
                ? `${oldestCritical.count} pending (${oldestCritical.ageMs >= 10 * 60_000 ? "BREACHED" : "ACTIVE"})`
                : "No unverified critical"}
            </p>
          </div>
        </section>

        {/* Verified-Only Map + Confirmed Incident Summary (NO raw citizen text) */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <MapView dict={dict} reports={reports} />
          </div>

          <section
            aria-label="Verified incident status summary"
            className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className="h-5 w-5 text-[#2563EB]"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-bold text-[#1E293B]">
                  Verified Incident Sectors (PII-Free)
                </h3>
              </div>
              <span className="rounded bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
                NO RAW TEXT
              </span>
            </div>

            {confirmedSummaryRows.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#475569]">
                No operator-confirmed incidents yet. Confirm incidents in the
                Triage Workspace to display verified sectors here.
              </div>
            ) : (
              <ul className="divide-y divide-[#E2E8F0]">
                {confirmedSummaryRows.map((rep) => (
                  <li
                    key={rep.id}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#1E293B]">
                        {rep.extraction.location?.text ?? "Verified Sector"}
                      </p>
                      <p className="text-[#475569]">
                        ID: {rep.id} • State:{" "}
                        {getEffectiveLifecycleState(rep).replace(/_/g, " ")}
                      </p>
                    </div>
                    <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 font-bold uppercase text-[#1E293B]">
                      {rep.priority.level}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Simulated Weather/Flood/Power/Utility Gauges */}
        <section
          aria-label="Simulated environmental and utility gauges"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity
                className="h-5 w-5 text-[#2563EB]"
                aria-hidden="true"
              />
              <h3 className="text-sm font-bold text-[#1E293B]">
                Weather, Flood, Power & Utility Telemetry
              </h3>
            </div>
            <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
              SIMULATED
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SIMULATED_SENSORS.map((sensor) => {
              const effectiveMs = nowMs ?? 0;
              const ts =
                nowMs === null
                  ? ""
                  : getSensorTimestampIso(sensor, effectiveMs);
              const stale =
                nowMs === null
                  ? sensor.updatedOffsetMinutes < -sensor.staleAfterMinutes
                  : isSensorStale(ts, effectiveMs, sensor.staleAfterMinutes);
              return (
                <div
                  key={sensor.id}
                  className={`rounded-lg border p-3 ${
                    stale
                      ? "border-[#94A3B8] bg-[#F1F5F9]"
                      : sensor.severity === "critical"
                        ? "border-[#FECDD3] bg-[#FFF1F2]"
                        : sensor.severity === "warning"
                          ? "border-[#FDE68A] bg-[#FEFCE8]"
                          : "border-[#E2E8F0] bg-[#F8FAFC]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#1E293B]">
                      {sensor.label}
                    </span>
                    <span className="rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-bold text-[#92400E]">
                      SIMULATED
                    </span>
                  </div>
                  <p className="mt-1 text-lg font-extrabold text-[#1E293B]">
                    {sensor.reading}{" "}
                    <span className="text-xs font-medium text-[#475569]">
                      {sensor.unit}
                    </span>
                  </p>
                  <p className="mt-1 text-[11px] text-[#475569]">
                    Sector: {sensor.sector} •{" "}
                    {stale ? "STALE LINK" : sensor.severity.toUpperCase()}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Simulated Resource Board + Comms & AI Health */}
        <div className="grid gap-6 lg:grid-cols-12">
          <section
            aria-label="Simulated resource board"
            className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-7"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Truck
                  className="h-5 w-5 text-[#2563EB]"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-bold text-[#1E293B]">
                  Simulated Resource Board
                </h3>
              </div>
              <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
                SIMULATED
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {SIMULATED_RESOURCE_REGISTRY.map((res) => (
                <div
                  key={res.id}
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#1E293B]">{res.label}</span>
                    <span className="rounded bg-[#DCFCE7] px-1.5 py-0.5 text-[10px] font-bold text-[#166534]">
                      {res.availableUnits}/{res.totalUnits} avail
                    </span>
                  </div>
                  <p className="mt-1 text-[#475569]">
                    {res.teamName} • Base: {res.baseLocation}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section
            aria-label="Comms and AI pipeline health"
            className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[#1E293B]">
                  AI Pipeline & Comms Health
                </h3>
              </div>
              <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
                COMMS SIMULATED
              </span>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
              <p className="font-bold text-[#1E293B]">
                AI Triage Engine:{" "}
                <span
                  className={
                    aiUnavailable || !health?.aiConfigured
                      ? "text-[#9A3412]"
                      : "text-[#166534]"
                  }
                >
                  {aiUnavailable
                    ? "Deterministic Rule Fallback Active"
                    : health?.aiConfigured
                      ? `Online (${health.model})`
                      : "Rule-Based Fallback (No API Key)"}
                </span>
              </p>
            </div>

            <ul className="space-y-2">
              {SIMULATED_COMMS_CHANNELS.map((ch) => (
                <li
                  key={ch.id}
                  className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Radio
                      className="h-3.5 w-3.5 text-[#475569]"
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-[#1E293B]">
                      {ch.channel}
                    </span>
                    <span className="rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-bold text-[#92400E]">
                      SIMULATED
                    </span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${
                      ch.status === "online"
                        ? "bg-[#DCFCE7] text-[#166534]"
                        : ch.status === "degraded"
                          ? "bg-[#FEF3C7] text-[#92400E]"
                          : "bg-[#FFE4E6] text-[#9F1239]"
                    }`}
                  >
                    {ch.status}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </ControlRoomPageShell>
  );
}
