"use client";

import { useEffect, useMemo } from "react";
import L from "leaflet";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import type { ResourceMapCategory, SimulatedResource } from "@/lib/controlRoom";
import type { TriageReport } from "@/lib/schema";

export type CitizenPinKind = "disaster" | "rescue-needed";

export function classifyVerifiedReportPin(report: TriageReport): CitizenPinKind {
  const { extraction } = report;
  const hasPeople =
    extraction.people_count !== null && extraction.people_count.value > 0;
  const hasInjuries = extraction.injuries.status === "yes";
  const hasVulnerable = extraction.vulnerable_groups.length > 0;
  const hasRescueSignal = extraction.hazard_signals.some(
    (h) =>
      h.signal === "trapped" ||
      h.signal === "medical_emergency" ||
      h.signal === "no_food_water",
  );

  if (hasPeople || hasInjuries || hasVulnerable || hasRescueSignal) {
    return "rescue-needed";
  }
  return "disaster";
}

const DISASTER_ICON = L.divIcon({
  className: "custom-disaster-pin",
  html: '<div data-marker-type="disaster" title="Disaster Point" style="width:20px;height:20px;border-radius:9999px;background:#DC2626;border:3px solid #FFFFFF;box-shadow:0 2px 6px rgba(153,27,27,0.6);"></div>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

const RESCUE_NEEDED_ICON = L.divIcon({
  className: "custom-rescue-needed-pin",
  html: '<div data-marker-type="rescue-needed" title="Rescue-Needed Pinpoint" style="width:20px;height:20px;border-radius:9999px 9999px 9999px 0;transform:rotate(-45deg);background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 2px 6px rgba(30,64,175,0.6);"></div>',
  iconSize: [20, 20],
  iconAnchor: [10, 18],
});

function makeResourceIcon(category: ResourceMapCategory): L.DivIcon {
  const colorMap: Record<ResourceMapCategory, { bg: string; letter: string }> = {
    rescuer: { bg: "#059669", letter: "R" },
    ambulance: { bg: "#0284C7", letter: "A" },
    vehicle: { bg: "#D97706", letter: "V" },
  };
  const cfg = colorMap[category] ?? colorMap.vehicle;
  return L.divIcon({
    className: `custom-resource-pin-${category}`,
    html: `<div data-marker-type="resource" data-resource-category="${category}" title="SIMULATED ${category}" style="width:20px;height:20px;border-radius:5px;background:${cfg.bg};color:#FFFFFF;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #FFFFFF;box-shadow:0 1px 4px rgba(15,23,42,0.5);">${cfg.letter}</div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

const RESOURCE_ICONS: Record<ResourceMapCategory, L.DivIcon> = {
  rescuer: makeResourceIcon("rescuer"),
  ambulance: makeResourceIcon("ambulance"),
  vehicle: makeResourceIcon("vehicle"),
};

function FitBoundsController({
  reports,
  resources,
}: {
  reports: TriageReport[];
  resources: SimulatedResource[];
}) {
  const map = useMap();

  useEffect(() => {
    const reportCoords = reports
      .map((r) => r.verifiedCoordinates)
      .filter(
        (c): c is NonNullable<typeof c> =>
          Boolean(c) && Number.isFinite(c?.lat) && Number.isFinite(c?.lng),
      );

    const coords =
      reportCoords.length > 0
        ? reportCoords
        : resources
            .filter((res) => Number.isFinite(res.lat) && Number.isFinite(res.lng))
            .map((res) => ({ lat: res.lat, lng: res.lng }));

    if (coords.length === 0) return;

    if (coords.length === 1) {
      map.setView([coords[0].lat, coords[0].lng], 13, { animate: false });
      return;
    }

    const bounds = L.latLngBounds(
      coords.map((c) => [c.lat, c.lng] as [number, number]),
    );
    if (!bounds.isValid()) return;

    if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
      map.setView(bounds.getCenter(), 13, { animate: false });
    } else {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: false });
    }
  }, [map, reports, resources]);

  return null;
}

export default function LeafletInner({
  reports,
  resources = [],
}: {
  reports: TriageReport[];
  resources?: SimulatedResource[];
}) {
  const center: [number, number] = useMemo(() => {
    const firstRep = reports[0]?.verifiedCoordinates;
    if (firstRep) return [firstRep.lat, firstRep.lng];
    const firstRes = resources[0];
    if (firstRes) return [firstRes.lat, firstRes.lng];
    return [22.61, 88.41];
  }, [reports, resources]);

  return (
    <div className="relative isolate z-0 [&_.leaflet-container_.leaflet-control-attribution]:!bg-white/95 [&_.leaflet-container_.leaflet-control-attribution]:!text-[#1E293B] [&_.leaflet-container_.leaflet-control-attribution_a]:!text-[#1D4ED8] [&_.leaflet-container_.leaflet-control-attribution_a]:!underline">
      <MapContainer
        center={center}
        zoom={12}
        scrollWheelZoom={false}
        className="h-72 w-full rounded-lg border border-[#E2E8F0]"
      >
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBoundsController reports={reports} resources={resources} />

      {/* Layer 1 & 2: Confirmed Disaster Points & Rescue-Needed Pinpoints */}
      {reports.map((rep) => {
        if (!rep.verifiedCoordinates) return null;
        const kind = classifyVerifiedReportPin(rep);
        const icon = kind === "disaster" ? DISASTER_ICON : RESCUE_NEEDED_ICON;
        const kindLabel =
          kind === "disaster" ? "Disaster Point" : "Rescue-Needed Pinpoint";

        return (
          <Marker
            key={`rep_${rep.id}`}
            position={[rep.verifiedCoordinates.lat, rep.verifiedCoordinates.lng]}
            icon={icon}
          >
            <Popup>
              <div className="text-xs text-[#1E293B]">
                <div className="font-bold text-[#0F172A]">
                  {kindLabel} • {rep.priority.level.toUpperCase()}
                </div>
                <div className="font-semibold">{rep.extraction.location?.text}</div>
                <div className="mt-0.5">{rep.priority.reason}</div>
                {rep.mergedIds.length > 1 && (
                  <div className="mt-1 font-medium text-[#2563EB]">
                    ({rep.mergedIds.length} reports)
                  </div>
                )}
              </div>
            </Popup>
          </Marker>
        );
      })}

      {/* Layer 3: Simulated Rescue Resources */}
      {resources.map((res) => (
        <Marker
          key={`res_${res.id}`}
          position={[res.lat, res.lng]}
          icon={RESOURCE_ICONS[res.mapCategory]}
        >
          <Popup>
            <div className="text-xs text-[#1E293B]">
              <div className="inline-block rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-bold text-[#92400E]">
                {res.simulatedLabel}
              </div>
              <div className="mt-1 font-bold">{res.label}</div>
              <div className="text-[#475569]">{res.teamName}</div>
              <div className="mt-1">
                Base: <strong>{res.baseLocation}</strong>
              </div>
              <div>
                Units: <strong>{res.availableUnits}</strong> / {res.totalUnits} ({res.status})
              </div>
            </div>
          </Popup>
        </Marker>
      ))}
      </MapContainer>
    </div>
  );
}
