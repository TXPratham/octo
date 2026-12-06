"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Building2,
  Copy,
  FileText,
  PhoneCall,
  PlusCircle,
  Radio,
  RefreshCw,
  Send,
  Trash2,
  WifiOff,
} from "lucide-react";
import {
  generateDeterministicSitRep,
  SIMULATED_AGENCY_DIRECTORY,
  type SimulatedCommsChannel,
} from "@/lib/controlRoom";
import { maskPiiCore } from "@/lib/piiCore";
import type { TriageBatchResponse } from "@/lib/schema";
import { useTriageStore } from "@/store/triageStore";
import { ControlRoomPageShell } from "./ControlRoomPageShell";

const OFFLINE_QUEUE_STORAGE_KEY = "disaster_triage_offline_queue_v1";

interface OfflineQueuedReport {
  id: string;
  text: string;
  channel: string;
  queuedAt: string;
}

function readOfflineQueue(): OfflineQueuedReport[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineQueuedReport[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: OfflineQueuedReport[]): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      OFFLINE_QUEUE_STORAGE_KEY,
      JSON.stringify(items),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function CommsAgencyPage() {
  const {
    reports,
    addReports,
    commsLinks: commsChannels,
    setCommsLinkStatus,
    resources,
    sensors,
  } = useTriageStore();

  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedReport[]>([]);
  const [offlineHydrated, setOfflineHydrated] = useState(false);
  const [offlineText, setOfflineText] = useState("");
  const [offlineChannel, setOfflineChannel] = useState("Radio");
  const [isFlushing, setIsFlushing] = useState(false);
  const [flushStatus, setFlushStatus] = useState<string | null>(null);
  const [sitRepAnchorMs, setSitRepAnchorMs] = useState<number | null>(null);
  const [copiedSitRep, setCopiedSitRep] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setOfflineQueue(readOfflineQueue());
      setOfflineHydrated(true);
      setSitRepAnchorMs(Date.now());
    }, 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!offlineHydrated) return;
    writeOfflineQueue(offlineQueue);
  }, [offlineQueue, offlineHydrated]);

  const cycleChannelStatus = useCallback(
    (id: string) => {
      const ch = commsChannels.find((c) => c.id === id);
      if (!ch) return;
      const nextStatus: SimulatedCommsChannel["status"] =
        ch.status === "online"
          ? "degraded"
          : ch.status === "degraded"
            ? "offline"
            : "online";
      setCommsLinkStatus(id, nextStatus);
    },
    [commsChannels, setCommsLinkStatus],
  );

  const handleEnqueueOffline = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = offlineText.trim();
    if (!trimmed) return;
    const nextItem: OfflineQueuedReport = {
      id: `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      text: trimmed,
      channel: offlineChannel,
      queuedAt: new Date().toISOString(),
    };
    setOfflineQueue((prev) => [...prev, nextItem]);
    setOfflineText("");
    setFlushStatus(null);
  };

  const handleRemoveOffline = (id: string) => {
    setOfflineQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handleFlushQueue = async () => {
    if (offlineQueue.length === 0 || isFlushing) return;
    setIsFlushing(true);
    setFlushStatus(null);

    try {
      const res = await fetch("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: offlineQueue.map((item) => ({
            id: item.id,
            text: item.text,
            receivedAt: item.queuedAt,
          })),
        }),
      });

      if (!res.ok) {
        setFlushStatus(
          `Flush failed (HTTP ${res.status}). Reports remain safely in sessionStorage offline queue.`,
        );
        return;
      }

      const data = (await res.json()) as TriageBatchResponse;
      const channelMap: Record<string, string> = {};
      for (const item of offlineQueue) {
        channelMap[item.id] = item.channel;
      }
      addReports(data.reports, data.aiUnavailable, channelMap);
      const flushedCount = offlineQueue.length;
      setOfflineQueue([]);
      setFlushStatus(
        `Flushed ${flushedCount} offline report(s) into Triage Workspace.`,
      );
    } catch {
      setFlushStatus(
        "Network error while flushing. Reports remain in sessionStorage offline queue.",
      );
    } finally {
      setIsFlushing(false);
    }
  };

  const sitRepText = useMemo(
    () =>
      sitRepAnchorMs === null
        ? "Generating simulated Situation Report..."
        : generateDeterministicSitRep({
            reports,
            resources,
            sensors,
            nowMs: sitRepAnchorMs,
          }),
    [reports, resources, sensors, sitRepAnchorMs],
  );

  const handleCopySitRep = async () => {
    try {
      await navigator.clipboard.writeText(sitRepText);
      setCopiedSitRep(true);
      setTimeout(() => setCopiedSitRep(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <ControlRoomPageShell
      title="Redundant Comms, Offline Queue & Inter-Agency ICS"
      subtitle="Simulated backup communications, sessionStorage offline intake buffer, fictional ICS directory, and deterministic SitRep generator."
      badge="COMMS & ICS SIMULATED"
    >
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Redundant Comms Channels */}
        <section
          aria-label="Redundant communications status"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-6"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radio className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[#1E293B]">
                Redundant Comms Links
              </h3>
            </div>
            <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
              SIMULATED
            </span>
          </div>

          <ul className="space-y-2.5">
            {commsChannels.map((ch) => (
              <li
                key={ch.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#1E293B]">
                      {ch.channel}
                    </span>
                    <span className="rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-bold text-[#92400E]">
                      SIMULATED
                    </span>
                  </div>
                  <p className="mt-0.5 text-[#475569]">{ch.label}</p>
                  <p className="text-[11px] text-[#475569]">
                    {ch.lastHeartbeatNote} • Latency:{" "}
                    {ch.latencyMs !== null ? `${ch.latencyMs}ms` : "N/A"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => cycleChannelStatus(ch.id)}
                  title="Click to simulate link state change"
                  className={`min-h-[44px] rounded-lg px-3 py-1.5 text-xs font-bold uppercase ${
                    ch.status === "online"
                      ? "border border-[#86EFAC] bg-[#DCFCE7] text-[#166534]"
                      : ch.status === "degraded"
                        ? "border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]"
                        : "border border-[#FECDD3] bg-[#FFE4E6] text-[#9F1239]"
                  }`}
                >
                  {ch.status}
                </button>
              </li>
            ))}
          </ul>
        </section>

        {/* sessionStorage Offline Queue */}
        <section
          aria-label="SessionStorage offline report queue"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <WifiOff className="h-5 w-5 text-[#9A3412]" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[#1E293B]">
                Offline Intake Queue (sessionStorage)
              </h3>
            </div>
            <span
              data-testid="offline-queue-count"
              className="rounded-full border border-[#FDBA74] bg-[#FFEDD5] px-3 py-1 text-xs font-extrabold text-[#9A3412]"
            >
              Offline: {offlineQueue.length} reports waiting
            </span>
          </div>

          <form onSubmit={handleEnqueueOffline} className="space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <label htmlFor="offline-channel" className="sr-only">
                Source comms channel
              </label>
              <select
                id="offline-channel"
                value={offlineChannel}
                onChange={(e) => setOfflineChannel(e.target.value)}
                className="min-h-[44px] rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
              >
                <option value="Radio">Radio (VHF/UHF)</option>
                <option value="Satellite">Satellite</option>
                <option value="Landline">Landline</option>
                <option value="VoIP">VoIP</option>
                <option value="SMS">SMS</option>
              </select>

              <input
                type="text"
                value={offlineText}
                onChange={(e) => setOfflineText(e.target.value)}
                placeholder="Enter field message while link is degraded..."
                aria-label="Offline field report text"
                className="min-h-[44px] flex-1 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#1E293B]"
              />

              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1D4ED8]"
              >
                <PlusCircle className="h-4 w-4" aria-hidden="true" />
                <span>Queue Offline</span>
              </button>
            </div>
          </form>

          {flushStatus && (
            <p
              role="status"
              className="rounded-lg border border-[#C7D2FE] bg-[#E0E7FF] px-3 py-2 text-xs font-semibold text-[#3730A3]"
            >
              {flushStatus}
            </p>
          )}

          {offlineQueue.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-5 text-center text-xs text-[#475569]">
              No reports waiting in sessionStorage offline buffer.
            </div>
          ) : (
            <ul
              tabIndex={0}
              aria-label="Offline queued reports"
              className="max-h-48 space-y-2 overflow-y-auto pr-1"
            >
              {offlineQueue.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#1E293B]">
                      [{item.channel}] {maskPiiCore(item.text).maskedText}
                    </p>
                    <p className="text-[11px] text-[#475569]">
                      Queued: {item.queuedAt.slice(11, 19)} UTC
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveOffline(item.id)}
                    aria-label={`Remove offline report ${item.id}`}
                    className="min-h-[44px] min-w-[44px] rounded p-2 text-[#9F1239] hover:bg-[#FFE4E6]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={offlineQueue.length === 0 || isFlushing}
              onClick={() => void handleFlushQueue()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#1E293B] px-4 py-2 text-xs font-bold text-white hover:bg-[#334155] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isFlushing
                  ? "Flushing..."
                  : `Flush ${offlineQueue.length} Queued Report(s) to Triage`}
              </span>
            </button>
          </div>
        </section>
      </div>

      {/* Inter-Agency ICS Directory + Deterministic SitRep */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section
          aria-label="Fictional inter-agency ICS directory"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-6"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Building2
                className="h-5 w-5 text-[#2563EB]"
                aria-hidden="true"
              />
              <h3 className="text-sm font-bold text-[#1E293B]">
                Inter-Agency ICS Directory (Fictional)
              </h3>
            </div>
            <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
              SIMULATED
            </span>
          </div>

          <ul className="space-y-2">
            {SIMULATED_AGENCY_DIRECTORY.map((ag) => (
              <li
                key={ag.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs"
              >
                <div>
                  <p className="font-bold text-[#1E293B]">{ag.name}</p>
                  <p className="text-[#475569]">
                    {ag.domain} • {ag.callsign}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2 py-0.5 font-mono font-semibold text-[#1E293B]">
                    <PhoneCall className="h-3 w-3" aria-hidden="true" />
                    {ag.extension}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      ag.status === "on_net"
                        ? "bg-[#DCFCE7] text-[#166534]"
                        : "bg-[#E0E7FF] text-[#3730A3]"
                    }`}
                  >
                    {ag.status.replace("_", " ")}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section
          aria-label="Deterministic situation report generator"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText
                className="h-5 w-5 text-[#2563EB]"
                aria-hidden="true"
              />
              <h3 className="text-sm font-bold text-[#1E293B]">
                Deterministic Situation Report (SitRep)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSitRepAnchorMs(Date.now())}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Regenerate</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopySitRep()}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#1E293B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#334155]"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copiedSitRep ? "Copied!" : "Copy SitRep"}</span>
              </button>
            </div>
          </div>

          <pre
            tabIndex={0}
            aria-label="Deterministic situation report"
            className="max-h-80 overflow-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[11px] whitespace-pre-wrap text-[#1E293B]"
          >
            {sitRepText}
          </pre>
        </section>
      </div>
    </ControlRoomPageShell>
  );
}
