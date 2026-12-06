"use client";

import dynamic from "next/dynamic";
import { MapPin } from "lucide-react";
import type { SimulatedResource } from "@/lib/controlRoom";
import type { Dictionary } from "@/lib/i18n";
import type { TriageReport } from "@/lib/schema";
import { useTriageStore } from "@/store/triageStore";

const LeafletInner = dynamic(() => import("./LeafletInner"), {
  ssr: false,
  loading: () => (
    <div className="flex h-72 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#475569]">
      Loading map...
    </div>
  ),
});

interface MapViewProps {
  dict: Dictionary;
  reports: TriageReport[];
  resources?: SimulatedResource[];
}

export function MapView({ dict, reports, resources: resourcesProp }: MapViewProps) {
  const storeResources = useTriageStore((s) => s.resources);
  const resources = resourcesProp ?? storeResources;

  // STRICT INVARIANT: plot citizen/disaster pins ONLY after a human confirmed the location AND coordinates
  const activeReports = reports.filter((r) => !r.mergedIntoId);
  const verifiedReports = activeReports.filter(
    (r) =>
      r.operatorStatus === "confirmed" &&
      r.extraction.location !== null &&
      r.verifiedCoordinates !== null &&
      r.verifiedCoordinates !== undefined &&
      Number.isFinite(r.verifiedCoordinates.lat) &&
      Number.isFinite(r.verifiedCoordinates.lng),
  );
  const hiddenCount = Math.max(0, activeReports.length - verifiedReports.length);

  const mapDict = dict.map as Record<string, string>;

  return (
    <section
      aria-label={dict.map.title}
      className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
          <h3 className="text-sm font-bold text-[#1E293B]">{dict.map.title}</h3>
        </div>
        <span className="rounded bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
          Resources SIMULATED
        </span>
      </div>

      {/* Explicit line required above the map */}
      <p
        data-testid="map-hidden-count"
        className="rounded-lg border border-[#C7D2FE] bg-[#E0E7FF] px-3 py-2 text-xs font-semibold text-[#3730A3]"
      >
        {dict.map.hiddenBanner.replace("{count}", String(hiddenCount))}
      </p>

      {/* 3-Layer Operational Map Legend */}
      <div
        data-testid="map-legend"
        className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] font-medium text-[#1E293B]"
      >
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full border border-white bg-[#DC2626] shadow-xs"
          />
          <span>{mapDict.disasterPoint ?? "Disaster Point (Confirmed)"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full border border-white bg-[#2563EB] shadow-xs"
          />
          <span>{mapDict.rescueNeeded ?? "Rescue-Needed Pinpoint"}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-flex h-4 w-4 items-center justify-center rounded bg-[#059669] text-[9px] font-bold text-white"
          >
            R
          </span>
          <span>Rescuer (SIMULATED)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-flex h-4 w-4 items-center justify-center rounded bg-[#0284C7] text-[9px] font-bold text-white"
          >
            A
          </span>
          <span>Ambulance (SIMULATED)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-flex h-4 w-4 items-center justify-center rounded bg-[#D97706] text-[9px] font-bold text-white"
          >
            V
          </span>
          <span>Vehicle / Boat / Crew (SIMULATED)</span>
        </span>
      </div>

      {verifiedReports.length === 0 && (
        <p className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569]">
          {dict.map.empty}
        </p>
      )}

      <LeafletInner reports={verifiedReports} resources={resources} />
    </section>
  );
}
