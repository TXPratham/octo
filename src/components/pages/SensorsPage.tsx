"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Droplets,
  RadioTower,
  RefreshCw,
  RouteOff,
  Zap,
} from "lucide-react";
import {
  findCorroboratingSensors,
  getSensorTimestampIso,
  isSensorStale,
  SIMULATED_SENSORS,
  type SensorType,
} from "@/lib/controlRoom";
import { useTriageStore } from "@/store/triageStore";
import { ControlRoomPageShell } from "./ControlRoomPageShell";

const SENSOR_TYPE_LABELS: Record<SensorType | "all", string> = {
  all: "All Feeds",
  flood_gauge: "Flood Gauge",
  rainfall: "Rainfall",
  power_substation: "Power Substation",
  road_status: "Road Status",
  seismic_alarm: "Seismic / Building Alarm",
};

function sensorIcon(type: SensorType) {
  switch (type) {
    case "flood_gauge":
      return Droplets;
    case "rainfall":
      return Activity;
    case "power_substation":
      return Zap;
    case "road_status":
      return RouteOff;
    case "seismic_alarm":
      return RadioTower;
  }
}

export function SensorsPage() {
  const { reports } = useTriageStore();
  const [typeFilter, setTypeFilter] = useState<SensorType | "all">("all");
  const [anchorMs, setAnchorMs] = useState<number | null>(null);
  const [simulatedAgeOffsetMin, setSimulatedAgeOffsetMin] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setAnchorMs(Date.now()), 0);
    return () => clearTimeout(t);
  }, []);

  const effectiveNowMs =
    anchorMs === null ? null : anchorMs + simulatedAgeOffsetMin * 60_000;

  const primaryReports = useMemo(
    () => reports.filter((r) => !r.mergedIntoId),
    [reports],
  );

  // Map each sensor ID to any active incident corroboration hits
  const corroborationBySensorId = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        reportId: string;
        locationText: string;
        priority: string;
        corroborates: boolean;
        reason: string;
      }>
    >();
    if (anchorMs === null || effectiveNowMs === null) return map;

    for (const rep of primaryReports) {
      const hits = findCorroboratingSensors(
        {
          locationText: rep.extraction.location?.text ?? null,
          hazardSignals: rep.extraction.hazard_signals.map((h) => h.signal),
          coords: rep.verifiedCoordinates,
        },
        SIMULATED_SENSORS,
        effectiveNowMs,
        anchorMs,
      );

      for (const hit of hits) {
        const list = map.get(hit.sensor.id) ?? [];
        list.push({
          reportId: rep.id,
          locationText:
            rep.operatorStatus === "confirmed"
              ? (rep.extraction.location?.text ?? "Verified Sector")
              : (rep.extraction.location?.text ?? "Unverified location"),
          priority: rep.priority.level,
          corroborates: hit.corroborates,
          reason: hit.reason,
        });
        map.set(hit.sensor.id, list);
      }
    }
    return map;
  }, [primaryReports, effectiveNowMs, anchorMs]);

  const filteredSensors = useMemo(() => {
    if (typeFilter === "all") return SIMULATED_SENSORS;
    return SIMULATED_SENSORS.filter((s) => s.type === typeFilter);
  }, [typeFilter]);

  const staleCount = useMemo(
    () =>
      SIMULATED_SENSORS.filter((s) => {
        if (anchorMs === null || effectiveNowMs === null) {
          return s.updatedOffsetMinutes - simulatedAgeOffsetMin < -s.staleAfterMinutes;
        }
        const ts = getSensorTimestampIso(s, anchorMs);
        return isSensorStale(ts, effectiveNowMs, s.staleAfterMinutes);
      }).length,
    [anchorMs, effectiveNowMs, simulatedAgeOffsetMin],
  );

  return (
    <ControlRoomPageShell
      title="Sensor & Telemetry Feeds"
      subtitle="Simulated environmental, utility, and corridor telemetry with freshness checks and incident corroboration hints."
      badge="ALL FEEDS SIMULATED"
    >
      {/* Controls & Filter Bar */}
      <section
        aria-label="Sensor feed controls"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {(Object.keys(SENSOR_TYPE_LABELS) as Array<SensorType | "all">).map(
            (key) => (
              <button
                key={key}
                type="button"
                onClick={() => setTypeFilter(key)}
                aria-pressed={typeFilter === key}
                className={`min-h-[44px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  typeFilter === key
                    ? "bg-[#2563EB] text-white"
                    : "border border-[#E2E8F0] bg-[#F8FAFC] text-[#1E293B] hover:bg-[#E2E8F0]"
                }`}
              >
                {SENSOR_TYPE_LABELS[key]}
              </button>
            ),
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-[#475569]">
            Stale Links: {staleCount}/{SIMULATED_SENSORS.length}
          </span>
          <button
            type="button"
            onClick={() =>
              setSimulatedAgeOffsetMin((prev) => (prev === 0 ? 20 : 0))
            }
            className="min-h-[44px] rounded-lg border border-[#FDE68A] bg-[#FEF3C7] px-3 py-1.5 text-xs font-semibold text-[#92400E] hover:bg-[#FDE68A]"
          >
            {simulatedAgeOffsetMin === 0
              ? "Simulate +20m (Staleness Check)"
              : "Reset Simulated Clock"}
          </button>
          <button
            type="button"
            onClick={() => {
              setAnchorMs(Date.now());
              setSimulatedAgeOffsetMin(0);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#F1F5F9]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh Telemetry</span>
          </button>
        </div>
      </section>

      {/* Sensor Cards Grid */}
      <section
        aria-label="Simulated sensor telemetry cards"
        className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
      >
        {filteredSensors.map((sensor) => {
          const Icon = sensorIcon(sensor.type);
          const updatedAtIso =
            anchorMs === null ? null : getSensorTimestampIso(sensor, anchorMs);
          const stale =
            updatedAtIso === null || effectiveNowMs === null
              ? sensor.updatedOffsetMinutes - simulatedAgeOffsetMin <
                -sensor.staleAfterMinutes
              : isSensorStale(
                  updatedAtIso,
                  effectiveNowMs,
                  sensor.staleAfterMinutes,
                );
          const ageMinutes =
            updatedAtIso === null || effectiveNowMs === null
              ? Math.max(0, Math.abs(sensor.updatedOffsetMinutes) + simulatedAgeOffsetMin)
              : Math.max(
                  0,
                  Math.round(
                    (effectiveNowMs - Date.parse(updatedAtIso)) / 60_000,
                  ),
                );
          const corroborations = corroborationBySensorId.get(sensor.id) ?? [];

          return (
            <article
              key={sensor.id}
              data-testid={`sensor-card-${sensor.id}`}
              className={`flex flex-col justify-between rounded-xl border p-4 ${
                stale
                  ? "border-[#94A3B8] bg-[#F1F5F9] text-[#334155]"
                  : sensor.severity === "critical"
                    ? "border-[#FECDD3] bg-[#FFFFFF]"
                    : sensor.severity === "warning"
                      ? "border-[#FDE68A] bg-[#FFFFFF]"
                      : "border-[#E2E8F0] bg-[#FFFFFF]"
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon
                      className={`h-5 w-5 shrink-0 ${
                        stale
                          ? "text-[#475569]"
                          : sensor.severity === "critical"
                            ? "text-[#E11D48]"
                            : sensor.severity === "warning"
                              ? "text-[#D97706]"
                              : "text-[#2563EB]"
                      }`}
                      aria-hidden="true"
                    />
                    <div>
                      <h3 className="text-sm font-bold text-[#1E293B]">
                        {sensor.label}
                      </h3>
                      <p className="text-xs text-[#475569]">
                        {SENSOR_TYPE_LABELS[sensor.type]} • Sector:{" "}
                        {sensor.sector}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                    {sensor.simulatedLabel}
                  </span>
                </div>

                <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-2xl font-extrabold text-[#1E293B]">
                      {sensor.reading}
                    </span>
                    <span className="text-xs font-semibold text-[#475569]">
                      {sensor.unit}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-[#475569]">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      Updated {ageMinutes}m ago
                      {updatedAtIso
                        ? ` (${updatedAtIso.slice(11, 19)} UTC)`
                        : ""}
                    </span>
                    {stale ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[#E2E8F0] px-2 py-0.5 font-bold text-[#475569]">
                        <AlertTriangle
                          className="h-3 w-3"
                          aria-hidden="true"
                        />
                        STALE (&gt;{sensor.staleAfterMinutes}m)
                      </span>
                    ) : (
                      <span
                        className={`rounded px-2 py-0.5 font-bold uppercase ${
                          sensor.severity === "critical"
                            ? "bg-[#FFE4E6] text-[#9F1239]"
                            : sensor.severity === "warning"
                              ? "bg-[#FEF3C7] text-[#92400E]"
                              : "bg-[#DCFCE7] text-[#166534]"
                        }`}
                      >
                        FRESH • {sensor.severity}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1">
                  {sensor.hazardSignals.map((sig) => (
                    <span
                      key={sig}
                      className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#475569]"
                    >
                      {sig}
                    </span>
                  ))}
                </div>
              </div>

              {/* Incident Corroboration Hints */}
              <div className="mt-4 border-t border-[#E2E8F0] pt-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                  Incident Corroboration Hints
                </p>
                {corroborations.length === 0 ? (
                  <p className="mt-1 text-xs text-[#475569]">
                    No active intake incidents currently match this sensor
                    sector or hazard signal.
                  </p>
                ) : (
                  <ul className="mt-1.5 space-y-1.5">
                    {corroborations.map((hit) => (
                      <li
                        key={`${sensor.id}-${hit.reportId}`}
                        className={`rounded-md border px-2.5 py-1.5 text-xs ${
                          hit.corroborates
                            ? "border-[#86EFAC] bg-[#F0FDF4] text-[#166534]"
                            : "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          {hit.corroborates ? (
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertTriangle
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            {hit.reportId} ({hit.priority.toUpperCase()} —{" "}
                            {hit.locationText})
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px]">{hit.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </article>
          );
        })}
      </section>
    </ControlRoomPageShell>
  );
}
