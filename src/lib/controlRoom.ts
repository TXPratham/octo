import {
  canTransitionLifecycle,
  formatDurationCompact,
  getEffectiveLifecycleState,
  getOldestUnverifiedCriticalAgeMs,
  INCIDENT_LIFECYCLE_STATES,
  lifecycleToOperatorStatus,
  type IncidentLifecycleState,
  type PriorityLevel,
} from "@/config/sla";
import { VERIFIED_SECTOR_PRESETS } from "./demoData";
import { containsUnmaskedPiiCore, maskPiiCore } from "./piiCore";
import type {
  Coordinates,
  OperatorRole,
  Plan,
  TriageReport,
} from "./schema";

export const OPERATOR_ROLES: readonly OperatorRole[] = [
  "intake",
  "operations",
  "planning",
  "logistics",
  "pio",
  "supervisor",
] as const;

export type ControlRoomAction =
  | "ingest_report"
  | "flag_needs_verification"
  | "enqueue_offline_comms"
  | "confirm_report"
  | "edit_report"
  | "transition_lifecycle"
  | "suggest_plan"
  | "generate_sitrep"
  | "allocate_simulated_resource"
  | "inspect_sensors"
  | "compose_public_alert"
  | "approve_alert"
  | "reject_report"
  | "unmerge_incident"
  | "verify_audit_chain"
  | "reveal_pii"
  | "export_handover";

export const ROLE_PERMISSIONS: Record<OperatorRole, readonly ControlRoomAction[]> = {
  intake: [
    "ingest_report",
    "flag_needs_verification",
    "enqueue_offline_comms",
    "inspect_sensors",
    "reveal_pii",
  ],
  operations: [
    "ingest_report",
    "flag_needs_verification",
    "enqueue_offline_comms",
    "confirm_report",
    "edit_report",
    "transition_lifecycle",
    "suggest_plan",
    "generate_sitrep",
    "allocate_simulated_resource",
    "inspect_sensors",
    "reject_report",
    "unmerge_incident",
    "reveal_pii",
    "export_handover",
  ],
  planning: [
    "edit_report",
    "transition_lifecycle",
    "suggest_plan",
    "generate_sitrep",
    "inspect_sensors",
    "export_handover",
  ],
  logistics: [
    "enqueue_offline_comms",
    "allocate_simulated_resource",
    "inspect_sensors",
  ],
  pio: [
    "enqueue_offline_comms",
    "generate_sitrep",
    "inspect_sensors",
    "compose_public_alert",
  ],
  supervisor: [
    "ingest_report",
    "flag_needs_verification",
    "enqueue_offline_comms",
    "confirm_report",
    "edit_report",
    "transition_lifecycle",
    "suggest_plan",
    "generate_sitrep",
    "allocate_simulated_resource",
    "inspect_sensors",
    "compose_public_alert",
    "approve_alert",
    "reject_report",
    "unmerge_incident",
    "verify_audit_chain",
    "reveal_pii",
    "export_handover",
  ],
};

export function canPerformAction(
  role: OperatorRole,
  action: ControlRoomAction,
): boolean {
  if (typeof role !== "string" || !Object.hasOwn(ROLE_PERMISSIONS, role)) {
    return false;
  }
  return ROLE_PERMISSIONS[role].includes(action);
}

export function requiresTwoPersonApproval(
  action: ControlRoomAction,
  priorityLevel?: PriorityLevel,
  targetState?: IncidentLifecycleState,
): boolean {
  if (action === "unmerge_incident") return true;
  if (action === "reject_report") {
    return priorityLevel === "critical" || priorityLevel === undefined;
  }
  if (
    action === "transition_lifecycle" &&
    (targetState === "rejected" || targetState === undefined)
  ) {
    return priorityLevel === "critical" || priorityLevel === undefined;
  }
  return false;
}

export interface AuthorizationRequest {
  actorRole: OperatorRole;
  action: ControlRoomAction;
  priorityLevel?: PriorityLevel;
  fromState?: IncidentLifecycleState;
  targetState?: IncidentLifecycleState;
  coSignerRole?: OperatorRole;
  requestedBy?: string;
  approvedBy?: string;
  coSignConfirmed?: boolean;
}

export type ControlRoomAuthRequest = AuthorizationRequest;

function normalizeOperatorId(id?: string): string {
  return (id ?? "")
    .normalize("NFKC")
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export interface AuthorizationDecision {
  allowed: boolean;
  statusCode: 200 | 403;
  requiresTwoPersonApproval: boolean;
  reason: string;
}

export function authorizeControlRoomAction(
  req: AuthorizationRequest,
): AuthorizationDecision {
  if (!canPerformAction(req.actorRole, req.action)) {
    return {
      allowed: false,
      statusCode: 403,
      requiresTwoPersonApproval: false,
      reason: `Role '${req.actorRole}' is not permitted to perform '${req.action}'.`,
    };
  }

  const twoPerson = requiresTwoPersonApproval(
    req.action,
    req.priorityLevel,
    req.targetState,
  );

  if (req.action === "transition_lifecycle") {
    if (!req.fromState || !req.targetState) {
      return {
        allowed: false,
        statusCode: 403,
        requiresTwoPersonApproval: twoPerson,
        reason: !req.fromState
          ? "Lifecycle transition requires an explicit fromState."
          : "Lifecycle transition requires an explicit targetState.",
      };
    }
    if (!canTransitionLifecycle(req.fromState, req.targetState)) {
      return {
        allowed: false,
        statusCode: 403,
        requiresTwoPersonApproval: twoPerson,
        reason: `Lifecycle transition '${req.fromState}' -> '${req.targetState}' is not permitted.`,
      };
    }
    if (
      lifecycleToOperatorStatus(req.fromState) === "pending" &&
      lifecycleToOperatorStatus(req.targetState) === "confirmed" &&
      !canPerformAction(req.actorRole, "confirm_report")
    ) {
      return {
        allowed: false,
        statusCode: 403,
        requiresTwoPersonApproval: false,
        reason: `Role '${req.actorRole}' is not permitted to confirm an unverified '${req.fromState}' report via '${req.targetState}' (requires 'confirm_report').`,
      };
    }
    if (
      req.targetState === "needs_verification" &&
      !canPerformAction(req.actorRole, "flag_needs_verification")
    ) {
      return {
        allowed: false,
        statusCode: 403,
        requiresTwoPersonApproval: false,
        reason: `Role '${req.actorRole}' is not permitted to transition lifecycle to 'needs_verification' (requires 'flag_needs_verification').`,
      };
    }
    if (
      req.targetState === "rejected" &&
      !canPerformAction(req.actorRole, "reject_report")
    ) {
      return {
        allowed: false,
        statusCode: 403,
        requiresTwoPersonApproval: twoPerson,
        reason: `Role '${req.actorRole}' is not permitted to transition lifecycle to 'rejected' (requires 'reject_report').`,
      };
    }
    if (
      (req.targetState === "verified" ||
        req.targetState === "in_progress" ||
        req.targetState === "resolved") &&
      !canPerformAction(req.actorRole, "confirm_report")
    ) {
      return {
        allowed: false,
        statusCode: 403,
        requiresTwoPersonApproval: false,
        reason: `Role '${req.actorRole}' is not permitted to transition lifecycle to '${req.targetState}' (requires 'confirm_report').`,
      };
    }
  }

  if (!twoPerson) {
    return {
      allowed: true,
      statusCode: 200,
      requiresTwoPersonApproval: false,
      reason: "Action authorized for role.",
    };
  }

  if (req.coSignerRole !== "supervisor") {
    return {
      allowed: false,
      statusCode: 403,
      requiresTwoPersonApproval: true,
      reason:
        "Two-person approval required: supervisor co-sign is mandatory to reject a critical report or unmerge incidents.",
    };
  }

  if (req.coSignConfirmed !== true) {
    return {
      allowed: false,
      statusCode: 403,
      requiresTwoPersonApproval: true,
      reason:
        req.coSignConfirmed === false
          ? "Supervisor co-sign confirmation was explicitly declined."
          : "Two-person approval requires explicit coSignConfirmed: true.",
    };
  }

  const requester = normalizeOperatorId(req.requestedBy);
  const approver = normalizeOperatorId(req.approvedBy);

  if (!requester || !approver) {
    return {
      allowed: false,
      statusCode: 403,
      requiresTwoPersonApproval: true,
      reason:
        "Two-person approval requires distinct requestedBy and approvedBy operator identifiers.",
    };
  }

  if (requester === approver) {
    return {
      allowed: false,
      statusCode: 403,
      requiresTwoPersonApproval: true,
      reason:
        "Single-person bypass blocked: requestedBy and approvedBy must be distinct operators.",
    };
  }

  return {
    allowed: true,
    statusCode: 200,
    requiresTwoPersonApproval: true,
    reason: "Two-person supervisor approval verified.",
  };
}

export type PhysicalTeamKind = Exclude<
  Plan["suggestions"][number]["team"],
  "call_back_to_verify"
>;

export type ResourceMapCategory = "rescuer" | "ambulance" | "vehicle";

export interface SimulatedResource {
  id: string;
  kind: PhysicalTeamKind;
  mapCategory: ResourceMapCategory;
  label: string;
  teamName: string;
  baseLocation: string;
  lat: number;
  lng: number;
  availableUnits: number;
  totalUnits: number;
  status: "standby" | "active" | "depleted";
  simulated: true;
  simulatedLabel: "SIMULATED";
}

function presetCoords(label: string, fallback: Coordinates): Coordinates {
  const hit = VERIFIED_SECTOR_PRESETS.find(
    (p) => p.label.toLowerCase() === label.toLowerCase(),
  );
  return hit ? hit.coords : fallback;
}

export const SIMULATED_RESOURCE_REGISTRY: readonly SimulatedResource[] = [
  {
    id: "sim_res_boat_1",
    kind: "rescue_boat",
    mapCategory: "vehicle",
    label: "SIMULATED NDRF Flood Boat Unit-1",
    teamName: "Riverine Rescue Boats (SIMULATED)",
    baseLocation: "Ganga Nagar bridge",
    ...presetCoords("Ganga Nagar bridge", { lat: 22.6814, lng: 88.4472 }),
    availableUnits: 3,
    totalUnits: 4,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_res_amb_1",
    kind: "ambulance",
    mapCategory: "ambulance",
    label: "SIMULATED ALS Ambulance Squad-A",
    teamName: "Emergency Ambulance Fleet (SIMULATED)",
    baseLocation: "Hospital Road",
    ...presetCoords("Hospital Road", { lat: 22.5701, lng: 88.3612 }),
    availableUnits: 2,
    totalUnits: 4,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_res_med_1",
    kind: "medical_team",
    mapCategory: "rescuer",
    label: "SIMULATED Rapid Medical Team-2",
    teamName: "Mobile Medical & Oxygen Team (SIMULATED)",
    baseLocation: "Sector 5 Kalitala",
    ...presetCoords("Sector 5 Kalitala", { lat: 22.5726, lng: 88.4339 }),
    availableUnits: 2,
    totalUnits: 3,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_res_spec_1",
    kind: "specialist_rescue",
    mapCategory: "rescuer",
    label: "SIMULATED Urban Search & Rescue-1",
    teamName: "Collapse & Fire Specialist Rescue (SIMULATED)",
    baseLocation: "Rampur Chowk",
    ...presetCoords("Rampur Chowk", { lat: 22.5924, lng: 88.3688 }),
    availableUnits: 2,
    totalUnits: 2,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_res_relief_1",
    kind: "relief_supplies",
    mapCategory: "vehicle",
    label: "SIMULATED Relief Ration Convoy-1",
    teamName: "Food & Drinking Water Logistics (SIMULATED)",
    baseLocation: "Hill View Colony",
    ...presetCoords("Hill View Colony", { lat: 22.6251, lng: 88.4122 }),
    availableUnits: 4,
    totalUnits: 5,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_res_shelter_1",
    kind: "shelter_coordination",
    mapCategory: "rescuer",
    label: "SIMULATED Relief Camp Liaison-1",
    teamName: "Shelter Coordination Officers (SIMULATED)",
    baseLocation: "Subhash Colony",
    ...presetCoords("Subhash Colony", { lat: 22.6402, lng: 88.4215 }),
    availableUnits: 2,
    totalUnits: 2,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_res_power_1",
    kind: "power_utility",
    mapCategory: "vehicle",
    label: "SIMULATED Grid & Generator Crew-1",
    teamName: "Power Utility Emergency Crew (SIMULATED)",
    baseLocation: "Ward 7",
    ...presetCoords("Ward 7", { lat: 22.5811, lng: 88.3792 }),
    availableUnits: 1,
    totalUnits: 2,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_res_traffic_1",
    kind: "police_traffic",
    mapCategory: "vehicle",
    label: "SIMULATED Corridor & Road Clearance Unit-1",
    teamName: "Traffic & Route Clearance Patrol (SIMULATED)",
    baseLocation: "Koyna Road",
    ...presetCoords("Koyna Road", { lat: 22.6012, lng: 88.3951 }),
    availableUnits: 2,
    totalUnits: 3,
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
];

export function getTeamAvailability(
  team: Plan["suggestions"][number]["team"],
  registry: readonly SimulatedResource[] = SIMULATED_RESOURCE_REGISTRY,
): number {
  if (team === "call_back_to_verify") return 1;
  let sum = 0;
  for (const item of registry) {
    if (item.kind === team) {
      sum += Math.max(0, item.availableUnits);
    }
  }
  return sum;
}

export function getAvailableResourceKinds(
  registry: readonly SimulatedResource[] = SIMULATED_RESOURCE_REGISTRY,
): Set<PhysicalTeamKind> {
  const kinds = new Set<PhysicalTeamKind>();
  for (const item of registry) {
    if (item.availableUnits >= 1) {
      kinds.add(item.kind);
    }
  }
  return kinds;
}

export type SensorType =
  | "flood_gauge"
  | "rainfall"
  | "power_substation"
  | "road_status"
  | "seismic_alarm";

export interface SimulatedSensor {
  id: string;
  type: SensorType;
  label: string;
  sector: string;
  lat: number;
  lng: number;
  reading: string;
  unit: string;
  severity: "normal" | "warning" | "critical";
  hazardSignals: readonly string[];
  staleAfterMinutes: number;
  updatedOffsetMinutes: number;
  simulated: true;
  simulatedLabel: "SIMULATED";
}

export const SIMULATED_SENSORS: readonly SimulatedSensor[] = [
  {
    id: "sim_sns_flood_1",
    type: "flood_gauge",
    label: "SIMULATED River Level Gauge #04",
    sector: "Ganga Nagar bridge",
    ...presetCoords("Ganga Nagar bridge", { lat: 22.6814, lng: 88.4472 }),
    reading: "4.85",
    unit: "m (danger 4.20m)",
    severity: "critical",
    hazardSignals: ["water_rising", "trapped"],
    staleAfterMinutes: 15,
    updatedOffsetMinutes: -3,
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_sns_rain_1",
    type: "rainfall",
    label: "SIMULATED Automatic Rain Gauge #11",
    sector: "Hill View Colony",
    ...presetCoords("Hill View Colony", { lat: 22.6251, lng: 88.4122 }),
    reading: "72",
    unit: "mm/hr",
    severity: "warning",
    hazardSignals: ["water_rising", "no_food_water"],
    staleAfterMinutes: 15,
    updatedOffsetMinutes: -4,
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_sns_power_1",
    type: "power_substation",
    label: "SIMULATED 33kV Substation Telemetry",
    sector: "Hospital Road",
    ...presetCoords("Hospital Road", { lat: 22.5701, lng: 88.3612 }),
    reading: "FEEDER TRIPPED",
    unit: "backup 28% fuel",
    severity: "critical",
    hazardSignals: ["power_outage", "medical_emergency"],
    staleAfterMinutes: 15,
    updatedOffsetMinutes: -2,
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_sns_road_1",
    type: "road_status",
    label: "SIMULATED Arterial Corridor Loop Sensor",
    sector: "Koyna Road",
    ...presetCoords("Koyna Road", { lat: 22.6012, lng: 88.3951 }),
    reading: "OBSTRUCTED",
    unit: "0 km/h flow",
    severity: "warning",
    hazardSignals: ["blocked_road"],
    staleAfterMinutes: 15,
    updatedOffsetMinutes: -5,
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_sns_seismic_1",
    type: "seismic_alarm",
    label: "SIMULATED Structural Tremor Node #02",
    sector: "Rampur Chowk",
    ...presetCoords("Rampur Chowk", { lat: 22.5924, lng: 88.3688 }),
    reading: "0.02",
    unit: "g-peak",
    severity: "normal",
    hazardSignals: ["collapse", "trapped"],
    staleAfterMinutes: 20,
    updatedOffsetMinutes: -6,
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_sns_flood_stale",
    type: "flood_gauge",
    label: "SIMULATED Telemetry Buoy #09 (Stale Link)",
    sector: "Subhash Colony",
    ...presetCoords("Subhash Colony", { lat: 22.6402, lng: 88.4215 }),
    reading: "3.90",
    unit: "m (last packet)",
    severity: "warning",
    hazardSignals: ["water_rising"],
    staleAfterMinutes: 15,
    updatedOffsetMinutes: -32,
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
];

export function getSensorTimestampIso(
  sensor: Pick<SimulatedSensor, "updatedOffsetMinutes">,
  anchorMs: number = Date.now(),
): string {
  return new Date(anchorMs + sensor.updatedOffsetMinutes * 60_000).toISOString();
}

export function isSensorStale(
  updatedAtIso: string,
  nowMs: number = Date.now(),
  staleAfterMinutes: number = 15,
): boolean {
  const updatedMs = Date.parse(updatedAtIso);
  if (!Number.isFinite(updatedMs)) return true;
  return nowMs - updatedMs > staleAfterMinutes * 60_000;
}

export interface CorroborationHit {
  sensor: SimulatedSensor;
  updatedAtIso: string;
  stale: boolean;
  corroborates: boolean;
  reason: string;
}

function approxDistanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = (a.lat - b.lat) * 111;
  const dLng = (a.lng - b.lng) * 102;
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

export function findCorroboratingSensors(
  input: {
    locationText?: string | null;
    hazardSignals?: readonly string[];
    coords?: Coordinates | null;
  },
  sensors: readonly SimulatedSensor[] = SIMULATED_SENSORS,
  nowMs: number = Date.now(),
  anchorMs: number = nowMs,
): CorroborationHit[] {
  const locLower = input.locationText?.trim().toLowerCase() ?? "";
  const signals = new Set(input.hazardSignals ?? []);
  const hits: CorroborationHit[] = [];

  for (const sensor of sensors) {
    const updatedAtIso = getSensorTimestampIso(sensor, anchorMs);
    const stale = isSensorStale(updatedAtIso, nowMs, sensor.staleAfterMinutes);
    const sectorLower = sensor.sector.toLowerCase();

    const locationMatch =
      Boolean(locLower) &&
      (locLower.includes(sectorLower) || sectorLower.includes(locLower));
    const coordMatch =
      Boolean(input.coords) &&
      approxDistanceKm(input.coords as Coordinates, {
        lat: sensor.lat,
        lng: sensor.lng,
      }) <= 2.5;
    const hazardMatch = sensor.hazardSignals.some((sig) => signals.has(sig));

    if (!locationMatch && !coordMatch && !hazardMatch) continue;
    if ((locationMatch || coordMatch) || (hazardMatch && sensor.severity !== "normal")) {
      const matchReasons: string[] = [];
      if (locationMatch || coordMatch) matchReasons.push(`sector ${sensor.sector}`);
      if (hazardMatch) matchReasons.push("matching hazard telemetry");

      const displayLabel = sensor.label.startsWith("SIMULATED")
        ? sensor.label
        : `SIMULATED ${sensor.label}`;
      const corroborates = !stale && sensor.severity !== "normal";

      hits.push({
        sensor,
        updatedAtIso,
        stale,
        corroborates,
        reason: stale
          ? `STALE ${displayLabel} near ${matchReasons.join(" & ")} — do not rely as fresh corroboration`
          : sensor.severity === "normal"
            ? `${displayLabel} (${sensor.reading} ${sensor.unit}) reports normal telemetry near ${matchReasons.join(" & ")} (non-corroborating)`
            : `${displayLabel} (${sensor.reading} ${sensor.unit}) corroborates ${matchReasons.join(" & ")}`,
      });
    }
  }

  return hits;
}

export type CommsChannelType =
  | "Radio"
  | "Satellite"
  | "Landline"
  | "VoIP"
  | "Mobile Data";

export interface SimulatedCommsChannel {
  id: string;
  channel: CommsChannelType;
  label: string;
  status: "online" | "degraded" | "offline";
  latencyMs: number | null;
  lastHeartbeatNote: string;
  simulated: true;
  simulatedLabel: "SIMULATED";
}

export const SIMULATED_COMMS_CHANNELS: readonly SimulatedCommsChannel[] = [
  {
    id: "sim_comm_radio",
    channel: "Radio",
    label: "VHF/UHF Repeater Net CH-16 (SIMULATED)",
    status: "online",
    latencyMs: 45,
    lastHeartbeatNote: "Primary field repeater active (SIMULATED)",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_comm_sat",
    channel: "Satellite",
    label: "Ka-Band Backup Terminal (SIMULATED)",
    status: "online",
    latencyMs: 620,
    lastHeartbeatNote: "Standby satellite uplink locked (SIMULATED)",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_comm_landline",
    channel: "Landline",
    label: "District EOC Trunk Line (SIMULATED)",
    status: "degraded",
    latencyMs: 180,
    lastHeartbeatNote: "Intermittent exchange congestion (SIMULATED)",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_comm_voip",
    channel: "VoIP",
    label: "Control Room SIP Bridge (SIMULATED)",
    status: "online",
    latencyMs: 65,
    lastHeartbeatNote: "Local bridge healthy (SIMULATED)",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_comm_mobile",
    channel: "Mobile Data",
    label: "4G/LTE Citizen Intake Gateway (SIMULATED)",
    status: "degraded",
    latencyMs: 410,
    lastHeartbeatNote: "Sector 5 tower congestion; offline queue ready (SIMULATED)",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
];

export interface SimulatedAgency {
  id: string;
  name: string;
  domain: string;
  callsign: string;
  extension: string;
  status: "on_net" | "standby";
  simulated: true;
  simulatedLabel: "SIMULATED";
}

export const SIMULATED_AGENCY_DIRECTORY: readonly SimulatedAgency[] = [
  {
    id: "sim_ag_ndrf",
    name: "State Disaster Response Battalion (SIMULATED)",
    domain: "Water & Structural Rescue",
    callsign: "VHF-CH16 / ALPHA-RESCUE (SIMULATED)",
    extension: "EXT-4101",
    status: "on_net",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_ag_health",
    name: "District Emergency Medical Desk (SIMULATED)",
    domain: "Ambulance & Hospital Triage",
    callsign: "VHF-CH08 / MED-CONTROL (SIMULATED)",
    extension: "EXT-4204",
    status: "on_net",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_ag_power",
    name: "Metropolitan Grid Operations (SIMULATED)",
    domain: "Substation Isolation & Generators",
    callsign: "UHF-CH04 / GRID-OPS (SIMULATED)",
    extension: "EXT-4310",
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_ag_traffic",
    name: "Municipal Traffic & Corridor Control (SIMULATED)",
    domain: "Road Clearance & Escort",
    callsign: "VHF-CH12 / CORRIDOR-1 (SIMULATED)",
    extension: "EXT-4402",
    status: "on_net",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
  {
    id: "sim_ag_shelter",
    name: "Civil Supplies & Relief Shelter Desk (SIMULATED)",
    domain: "Rations, Water & Relief Camps",
    callsign: "SAT-TALKGROUP-7 / RELIEF-HQ (SIMULATED)",
    extension: "EXT-4509",
    status: "standby",
    simulated: true,
    simulatedLabel: "SIMULATED",
  },
];

export interface ShiftChecklistItem {
  id: string;
  category: "ai" | "comms" | "sensors" | "audit" | "sla";
  label: string;
  defaultChecked: boolean;
}

export const SHIFT_START_CHECKLIST: readonly ShiftChecklistItem[] = [
  {
    id: "chk_ai_health",
    category: "ai",
    label: "Verify AI pipeline / rule-based fallback status in Top Health Strip",
    defaultChecked: false,
  },
  {
    id: "chk_comms_links",
    category: "comms",
    label: "Confirm SIMULATED Radio, Satellite, and VoIP backup link readiness",
    defaultChecked: false,
  },
  {
    id: "chk_sensor_staleness",
    category: "sensors",
    label: "Inspect SIMULATED sensor feeds and note any stale telemetry links",
    defaultChecked: false,
  },
  {
    id: "chk_audit_chain",
    category: "audit",
    label: "Run Supervisor SHA-256 Audit Chain verification before shift handover",
    defaultChecked: false,
  },
  {
    id: "chk_critical_sla",
    category: "sla",
    label: "Review oldest unverified Critical timer and clear overdue verification queue",
    defaultChecked: false,
  },
];

function scrubPiiInline(text: string): string {
  const masked = maskPiiCore(text).maskedText.replace(
    /original_?text|raw_?text/gi,
    "[REDACTED_KEY]",
  );
  if (containsUnmaskedPiiCore(masked)) {
    return "[REDACTED_PII]";
  }
  return masked;
}

export function generateDeterministicSitRep(input: {
  reports: readonly TriageReport[];
  resources?: readonly SimulatedResource[];
  sensors?: readonly SimulatedSensor[];
  nowMs?: number;
}): string {
  const nowMs = input.nowMs ?? Date.now();
  const resources = input.resources ?? SIMULATED_RESOURCE_REGISTRY;
  const sensors = input.sensors ?? SIMULATED_SENSORS;
  const primaryReports = input.reports.filter((r) => !r.mergedIntoId);

  const priorityCounts: Record<PriorityLevel, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const stateCounts: Record<IncidentLifecycleState, number> = {
    new: 0,
    triaged: 0,
    needs_verification: 0,
    verified: 0,
    plan_suggested: 0,
    decision_recorded: 0,
    in_progress: 0,
    resolved: 0,
    rejected: 0,
  };

  for (const rep of primaryReports) {
    priorityCounts[rep.priority.level]++;
    const state = getEffectiveLifecycleState(rep);
    stateCounts[state]++;
  }

  const oldestCriticalMs = getOldestUnverifiedCriticalAgeMs(primaryReports, nowMs);
  const totalAvailableUnits = resources.reduce(
    (sum, item) => sum + Math.max(0, item.availableUnits),
    0,
  );
  const freshCriticalSensors = sensors.filter((s) => {
    const ts = getSensorTimestampIso(s, nowMs);
    return !isSensorStale(ts, nowMs, s.staleAfterMinutes) && s.severity !== "normal";
  });

  const lines: string[] = [
    "=== SIMULATED SITUATION REPORT (DRAFT — NO EXTERNAL DISPATCH) ===",
    `Generated At: ${new Date(nowMs).toISOString()}`,
    `Active Primary Incidents: ${primaryReports.length} (Total Intake Rows: ${input.reports.length})`,
    `Priority Breakdown: Critical=${priorityCounts.critical}, High=${priorityCounts.high}, Medium=${priorityCounts.medium}, Low=${priorityCounts.low}`,
    `Lifecycle States: ${INCIDENT_LIFECYCLE_STATES.map((s) => `${s}=${stateCounts[s]}`).join(", ")}`,
    `Oldest Unverified Critical Age: ${oldestCriticalMs === null ? "None pending" : formatDurationCompact(oldestCriticalMs)}`,
    `SIMULATED Resource Pool Available Units: ${totalAvailableUnits} across ${resources.length} teams`,
    `SIMULATED Active Non-Normal Fresh Sensors: ${freshCriticalSensors.length}`,
  ];

  const topIncidents = primaryReports.slice(0, 5);
  if (topIncidents.length > 0) {
    lines.push("Top Active Incident Summaries (PII-Masked):");
    for (const rep of topIncidents) {
      const loc = rep.extraction.location?.text ?? "Location unverified";
      const st = getEffectiveLifecycleState(rep);
      lines.push(
        `- [${rep.priority.level.toUpperCase()} | ${st}] ${rep.id} @ ${loc}: ${rep.maskedText.slice(0, 100)}`,
      );
    }
  }

  return scrubPiiInline(lines.join("\n"));
}

export type AlertIncidentType =
  | "flood"
  | "medical"
  | "power_outage"
  | "road_blockage"
  | "shelter";

export interface DraftAlertTemplate {
  type: AlertIncidentType;
  title: string;
  enBody: string;
  localizedBodies: Record<string, string>;
}

export const DRAFT_ALERT_TEMPLATES: readonly DraftAlertTemplate[] = [
  {
    type: "flood",
    title: "Flood & Rising Water Advisory",
    enBody:
      "Verified floodwater rise reported in {AREA}. Move to higher ground, avoid submerged roads, and await official rescue guidance.",
    localizedBodies: {
      hi: "{AREA} में जलभराव की पुष्टि हुई है। सुरक्षित ऊंचे स्थान पर जाएं, डूबी सड़कों से बचें और आधिकारिक निर्देशों की प्रतीक्षा करें।",
      bn: "{AREA} এলাকায় জল বৃদ্ধির তথ্য যাচাই হয়েছে। উঁচু নিরাপদ স্থানে যান এবং প্লাবিত রাস্তা এড়িয়ে চলুন।",
      ta: "{AREA} பகுதியில் வெள்ள நீர் உயர்வு உறுதி செய்யப்பட்டுள்ளது. பாதுகாப்பான உயரமான இடத்திற்கு செல்லவும்.",
      te: "{AREA} ప్రాంతంలో వరద నీరు పెరిగినట్లు నిర్ధారించబడింది. సురక్షిత ఎత్తైన ప్రదేశానికి వెళ్లండి.",
      mr: "{AREA} परिसरात पाणी वाढल्याची पुष्टी झाली आहे. सुरक्षित उंच ठिकाणी जा आणि पाण्यात जाणे टाळा.",
    },
  },
  {
    type: "medical",
    title: "Emergency Medical Corridor Notice",
    enBody:
      "Verified medical emergency operations underway near {AREA}. Keep access lanes clear for emergency vehicles.",
    localizedBodies: {
      hi: "{AREA} के पास आपातकालीन चिकित्सा सहायता जारी है। कृपया एम्बुलेंस मार्ग खाली रखें।",
      bn: "{AREA} সংলগ্ন এলাকায় জরুরি চিকিৎসা সহায়তা চলছে। অ্যাম্বুলেন্স চলাচলের পথ পরিষ্কার রাখুন।",
      ta: "{AREA} அருகே அவசர மருத்துவ உதவி நடைபெறுகிறது. ஆம்புலன்ஸ் பாதையை காலியாக வைக்கவும்.",
      te: "{AREA} వద్ద అత్యవసర వైద్య సహాయం కొనసాగుతోంది. అంబులెన్స్ మార్గాలను ఖాళీగా ఉంచండి.",
      mr: "{AREA} जवळ आपत्कालीन वैद्यकीय मदत सुरू आहे. रुग्णवाहिकांसाठी मार्ग मोकळा ठेवा.",
    },
  },
  {
    type: "power_outage",
    title: "Power Line & Substation Hazard Warning",
    enBody:
      "Verified electrical outage and downed line hazard in {AREA}. Stay clear of flooded poles and report sparks.",
    localizedBodies: {
      hi: "{AREA} में बिजली आपूर्ति बाधित होने की पुष्टि हुई है। गिरे हुए तारों और जलभराव वाले खंभों से दूर रहें।",
      bn: "{AREA} এলাকায় বিদ্যুৎ বিভ্রাটের তথ্য যাচাই হয়েছে। ছেঁড়া তার ও জলে ডোবা খুঁটি থেকে দূরে থাকুন।",
      ta: "{AREA} பகுதியில் மின் தடை மற்றும் மின்கம்பி ஆபத்து உறுதி செய்யப்பட்டுள்ளது. ஈரமான கம்பங்களிலிருந்து விலகி இருங்கள்.",
      te: "{AREA} లో విద్యుత్ అంతరాయం నిర్ధారించబడింది. తడి స్తంభాలు మరియు తెగిన తీగల నుండి దూరంగా ఉండండి.",
      mr: "{AREA} मध्ये वीज पुरवठा खंडित झाल्याची पुष्टी झाली आहे. तुटलेल्या तारांपासून दूर राहा.",
    },
  },
  {
    type: "road_blockage",
    title: "Road Obstruction & Route Diversion",
    enBody:
      "Verified road blockage reported at {AREA}. Avoid this corridor until clearance crews complete inspection.",
    localizedBodies: {
      hi: "{AREA} पर सड़क अवरोध की पुष्टि हुई है। सफाई कार्य पूरा होने तक वैकल्पिक मार्ग का उपयोग करें।",
      bn: "{AREA} সড়কে প্রতিবন্ধকতা যাচাই হয়েছে। রাস্তা পরিষ্কার না হওয়া পর্যন্ত বিকল্প পথ ব্যবহার করুন।",
      ta: "{AREA} பகுதியில் சாலை தடை உறுதி செய்யப்பட்டுள்ளது. மாற்று வழியை பயன்படுத்தவும்.",
      te: "{AREA} వద్ద రహదారి అడ్డంకి నిర్ధారించబడింది. ప్రత్యామ్నాయ మార్గాలను ఉపయోగించండి.",
      mr: "{AREA} येथे रस्ता बंद असल्याची पुष्टी झाली आहे. पर्यायी मार्गाचा वापर करा.",
    },
  },
  {
    type: "shelter",
    title: "Relief Shelter Availability Notice",
    enBody:
      "Verified community shelter coordination active for {AREA}. Carry essential medicines and follow volunteer guidance.",
    localizedBodies: {
      hi: "{AREA} के लिए राहत शिविर समन्वय सक्रिय है। आवश्यक दवाइयां साथ रखें और स्वयंसेवकों के निर्देशों का पालन करें।",
      bn: "{AREA} এলাকার জন্য আশ্রয়কেন্দ্র সমন্বয় চালু হয়েছে। প্রয়োজনীয় ওষুধ সঙ্গে রাখুন।",
      ta: "{AREA} பகுதிக்கான நிவாரண முகாம் ஒருங்கிணைப்பு செயல்படுகிறது. அத்தியாவசிய மருந்துகளை எடுத்துச் செல்லவும்.",
      te: "{AREA} ప్రాంతానికి సహాయ శిబిర సమన్వయం ప్రారంభమైంది. అవసరమైన మందులు వెంట ఉంచుకోండి.",
      mr: "{AREA} साठी निवारा केंद्र समन्वय सुरू आहे. आवश्यक औषधे सोबत ठेवा.",
    },
  },
];

export interface DraftPublicAlert {
  id: string;
  area: string;
  incidentType: AlertIncidentType;
  language: string;
  title: string;
  body: string;
  draftNotice: "DRAFT — NOT SENT (SIMULATED)";
  requiresHumanLanguageReview: boolean;
  languageReviewNotice: string | null;
  status: "draft" | "approved_draft";
  approvalStamp: "APPROVED (NOT SENT, prototype)" | null;
  approvedByRole: OperatorRole | null;
  simulated: true;
  createdAt: string;
}

export function buildDraftPublicAlert(input: {
  area: string;
  incidentType: AlertIncidentType;
  language: string;
  isVerifiedArea: boolean;
  nowIso?: string;
}):
  | { ok: true; draft: DraftPublicAlert }
  | { ok: false; error: string } {
  const cleanArea = scrubPiiInline(input.area.trim());
  if (!input.isVerifiedArea || !cleanArea) {
    return {
      ok: false,
      error: "Draft public alerts may only be composed for verified incident areas.",
    };
  }

  const template =
    DRAFT_ALERT_TEMPLATES.find((t) => t.type === input.incidentType) ??
    DRAFT_ALERT_TEMPLATES[0];
  const lang = input.language.trim().toLowerCase() || "en";
  const rawBody =
    lang === "en"
      ? template.enBody
      : Object.hasOwn(template.localizedBodies, lang)
        ? template.localizedBodies[lang]
        : template.enBody;
  const body = rawBody.replace(/\{AREA\}/g, cleanArea);
  const translated = lang !== "en";

  return {
    ok: true,
    draft: {
      id: `draft_alert_${Date.now().toString(36)}`,
      area: cleanArea,
      incidentType: template.type,
      language: lang,
      title: template.title,
      body,
      draftNotice: "DRAFT — NOT SENT (SIMULATED)",
      requiresHumanLanguageReview: translated,
      languageReviewNotice: translated
        ? "Machine-translated, needs human language review"
        : null,
      status: "draft",
      approvalStamp: null,
      approvedByRole: null,
      simulated: true,
      createdAt: input.nowIso ?? new Date().toISOString(),
    },
  };
}

export function stampDraftAlertSupervisorApproval(
  draft: DraftPublicAlert,
  actorRole: OperatorRole,
):
  | { ok: true; draft: DraftPublicAlert }
  | { ok: false; statusCode: 403; error: string } {
  if (actorRole !== "supervisor") {
    return {
      ok: false,
      statusCode: 403,
      error: "Only a Supervisor may stamp a draft public alert as approved.",
    };
  }
  return {
    ok: true,
    draft: {
      ...draft,
      status: "approved_draft",
      approvalStamp: "APPROVED (NOT SENT, prototype)",
      approvedByRole: "supervisor",
    },
  };
}
