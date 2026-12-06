"use client";

import { useEffect, useState } from "react";
import { Activity, Clock, Cpu, Radio, ShieldAlert, UserCheck } from "lucide-react";
import { OPERATOR_ROLES, getSensorTimestampIso, isSensorStale } from "@/lib/controlRoom";
import type { Dictionary } from "@/lib/i18n";
import type { OperatorRole } from "@/lib/schema";
import { useTriageStore } from "@/store/triageStore";

interface HealthStripProps {
  dict?: Dictionary;
  className?: string;
}

const ROLE_LABELS: Record<OperatorRole, string> = {
  intake: "Intake",
  operations: "Operations",
  planning: "Planning",
  logistics: "Logistics",
  pio: "PIO",
  supervisor: "Supervisor",
};

export function HealthStrip({ className = "" }: HealthStripProps) {
  const role = useTriageStore((s) => s.role);
  const setRole = useTriageStore((s) => s.setRole);
  const aiUnavailable = useTriageStore((s) => s.aiUnavailable);
  const reports = useTriageStore((s) => s.reports);
  const sensors = useTriageStore((s) => s.sensors);
  const commsLinks = useTriageStore((s) => s.commsLinks);

  const [clockText, setClockText] = useState<string>("--:--:--");
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setNowMs(now.getTime());
      setClockText(
        now.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  const securityAlertCount = reports.reduce(
    (sum, r) =>
      sum + r.securityEvents.filter((e) => e.type !== "ai_unavailable").length,
    0,
  );

  const onlineCommsCount = commsLinks.filter((c) => c.status === "online").length;
  const criticalSensors = sensors.filter((s) => s.severity === "critical").length;
  const staleSensors =
    nowMs === null
      ? sensors.filter((s) => Math.abs(s.updatedOffsetMinutes) > s.staleAfterMinutes).length
      : sensors.filter((s) =>
          isSensorStale(getSensorTimestampIso(s, nowMs), nowMs, s.staleAfterMinutes),
        ).length;

  return (
    <div
      data-testid="top-health-strip"
      role="region"
      aria-label="Control room health and role strip"
      className={`border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1.5 text-xs text-[#1E293B] ${className}`}
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Demo Role Switcher */}
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-0.5">
            <UserCheck className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
            <label htmlFor="demo-role-select" className="font-semibold text-[#334155]">
              Demo Role:
            </label>
            <select
              id="demo-role-select"
              data-testid="role-select"
              aria-label="Demo Operator Role"
              value={role}
              onChange={(e) => setRole(e.target.value as OperatorRole)}
              className="min-h-[36px] bg-transparent pr-1 font-semibold text-[#1E293B] focus:outline-none"
            >
              {OPERATOR_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>

          {/* AI Status */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold ${
              aiUnavailable
                ? "border-[#FDBA74] bg-[#FFEDD5] text-[#9A3412]"
                : "border-[#86EFAC] bg-[#DCFCE7] text-[#166534]"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{aiUnavailable ? "AI: Rule Fallback" : "AI: Ready"}</span>
          </span>

          {/* Simulated Comms */}
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 font-medium text-[#334155]">
            <Radio className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
            <span>
              Comms: {onlineCommsCount}/{commsLinks.length} Online (SIMULATED)
            </span>
          </span>

          {/* Simulated Sensors */}
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 font-medium text-[#334155]">
            <Activity className="h-3.5 w-3.5 text-[#DC2626]" aria-hidden="true" />
            <span>
              Sensors: {criticalSensors} Critical / {staleSensors} Stale (SIMULATED)
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Security alerts count */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold ${
              securityAlertCount > 0
                ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                : "border-[#E2E8F0] bg-[#FFFFFF] text-[#334155]"
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Security Alerts: {securityAlertCount}</span>
          </span>

          {/* Shift clock */}
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 font-mono font-semibold text-[#1E293B]">
            <Clock className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
            <span>Shift {clockText}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
