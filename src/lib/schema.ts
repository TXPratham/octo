import { z } from "zod";
import {
  INCIDENT_LIFECYCLE_STATES,
  type IncidentLifecycleState,
} from "@/config/sla";

// Every evidence string must be a verbatim substring of the citizen message.
export const EvidenceSchema = z.string().min(1).max(200);

export const ExtractionSchema = z
  .object({
    language: z.enum(["hi", "bn_romanized", "en", "mixed", "unknown"]),
    is_disaster_related: z.enum(["yes", "no", "unclear"]),
    location: z
      .object({
        text: z.string().min(1).max(120),
        precision: z.enum(["exact", "area", "district", "vague"]),
        evidence: EvidenceSchema,
      })
      .strict()
      .nullable(),
    people_count: z
      .object({
        value: z.number().int().min(1).max(10000),
        evidence: EvidenceSchema,
      })
      .strict()
      .nullable(),
    injuries: z
      .object({
        status: z.enum(["yes", "no", "unknown"]),
        details: z.string().max(200).nullable(),
        evidence: EvidenceSchema.nullable(),
      })
      .strict(),
    vulnerable_groups: z.array(
      z
        .object({
          group: z.enum(["child", "elderly", "pregnant", "disabled", "patient"]),
          evidence: EvidenceSchema,
        })
        .strict(),
    ),
    hazard_signals: z.array(
      z
        .object({
          signal: z.enum([
            "trapped",
            "water_rising",
            "collapse",
            "medical_emergency",
            "snakebite",
            "no_food_water",
            "power_outage",
            "fire",
            "blocked_road",
          ]),
          evidence: EvidenceSchema,
        })
        .strict(),
    ),
    resources_needed: z.array(
      z
        .object({
          type: z.enum([
            "boat",
            "ambulance",
            "medical",
            "food",
            "water",
            "shelter",
            "rescue_team",
            "power",
            "oxygen",
            "other",
          ]),
          evidence: EvidenceSchema,
        })
        .strict(),
    ),
    suspicion_flags: z.array(
      z.enum([
        "injection_attempt",
        "html_or_script",
        "prank_likely",
        "rumor_unverified",
        "vague",
        "contradictory",
        "no_location",
      ]),
    ),
    confidence: z.number().min(0).max(1),
    reason: z.string().max(300),
  })
  .strict();

export const PrioritySchema = z
  .object({
    level: z.enum(["critical", "high", "medium", "low"]),
    reason: z.string().max(240),
    factors: z.array(z.string().max(80)).max(5),
    needs_human_verification: z.boolean(),
    verification_reasons: z.array(
      z.enum([
        "location_missing",
        "low_confidence",
        "suspicious",
        "vague",
        "coarse_location",
        "auditor_flag",
        "fallback_used",
      ]),
    ),
  })
  .strict();

export const PlanSchema = z
  .object({
    suggestions: z
      .array(
        z
          .object({
            rank: z.number().int().min(1).max(5),
            team: z.enum([
              "rescue_boat",
              "medical_team",
              "ambulance",
              "specialist_rescue",
              "relief_supplies",
              "shelter_coordination",
              "power_utility",
              "police_traffic",
              "call_back_to_verify",
            ]),
            rationale: z.string().max(200),
            available_units: z.number().int().min(0).optional(),
            simulated: z.literal(true).optional(),
          })
          .strict(),
      )
      .max(5),
    requires_operator_confirmation: z.literal(true),
    blocked_reason: z.string().max(200).nullable(),
  })
  .strict();

export const AuditSchema = z
  .object({
    verdict: z.enum(["pass", "fix", "flag"]),
    checks: z.array(
      z
        .object({
          name: z.enum([
            "grounded",
            "null_discipline",
            "injection",
            "priority_consistency",
            "plan_safe",
            "pii",
          ]),
          passed: z.boolean(),
          note: z.string().max(160),
        })
        .strict(),
    ),
    corrections: z.array(
      z
        .object({
          field: z.string().max(60),
          correct_value: z.union([z.string(), z.number(), z.null()]),
        })
        .strict(),
    ),
    security_alerts: z.array(z.string().max(120)),
  })
  .strict();

export const DeduperAdvisorSchema = z
  .object({
    same_incident: z.enum(["likely", "unlikely", "unknown"]),
    reason: z.string().max(240),
  })
  .strict();

export type Extraction = z.infer<typeof ExtractionSchema>;
export type Priority = z.infer<typeof PrioritySchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type Audit = z.infer<typeof AuditSchema>;
export type DeduperAdvisor = z.infer<typeof DeduperAdvisorSchema>;

export const TriageInputMessageSchema = z
  .object({
    id: z.string().min(1).max(80).optional(),
    text: z.string().trim().min(1),
    receivedAt: z.string().datetime().optional(),
  })
  .strict();

export const TriageBatchRequestSchema = z
  .object({
    messages: z.array(TriageInputMessageSchema).min(1).max(200),
    existingReports: z
      .array(
        z
          .object({
            id: z.string(),
            receivedAt: z.string().datetime(),
            maskedText: z.string().min(1).max(2000).optional(),
            extraction: ExtractionSchema,
          })
          .strict(),
      )
      .max(200)
      .optional(),
  })
  .strict();

export type SecurityAlertType =
  | "injection_attempt"
  | "html_or_script"
  | "pii_detected"
  | "hallucination_blocked"
  | "schema_violation"
  | "auditor_disagreement"
  | "ai_unavailable";

export interface SecurityEvent {
  type: SecurityAlertType;
  message: string;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export const OperatorRoleSchema = z.enum([
  "intake",
  "operations",
  "planning",
  "logistics",
  "pio",
  "supervisor",
]);
export type OperatorRole = z.infer<typeof OperatorRoleSchema>;

export const IncidentLifecycleStateSchema = z.enum(INCIDENT_LIFECYCLE_STATES);
export type { IncidentLifecycleState };

export const AuditEventSchema = z
  .object({
    id: z.string().min(1).max(80),
    index: z.number().int().min(0),
    timestamp: z.string().min(1).max(60),
    actorRole: OperatorRoleSchema,
    coSignerRole: OperatorRoleSchema.optional(),
    action: z.string().min(1).max(80),
    targetId: z.string().min(1).max(80),
    stateFrom: IncidentLifecycleStateSchema.optional(),
    stateTo: IncidentLifecycleStateSchema.optional(),
    summary: z.string().max(240),
    prevHash: z.string().regex(/^[0-9a-f]{64}$/),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export interface OperatorAuditEntry {
  id: string;
  timestamp: string;
  reportId: string;
  action: "confirm" | "edit" | "reject" | "unmerge" | "reveal_pii";
  note?: string;
}

export interface TriageReport {
  id: string;
  receivedAt: string;
  maskedText: string;
  /** Original unmasked text kept strictly in session memory for operator "Reveal for call-back" only */
  originalText: string;
  hasPii: boolean;
  piiTypes: string[];
  extraction: Extraction;
  priority: Priority;
  plan: Plan;
  audit: Audit;
  fallbackUsed: boolean;
  hallucinationBlockedCount: number;
  securityEvents: SecurityEvent[];
  mergedIds: string[];
  mergedIntoId?: string | null;
  mergedPeopleRange?: { min: number; max: number } | null;
  operatorStatus: "pending" | "confirmed" | "rejected";
  lifecycleState?: IncidentLifecycleState;
  traceId?: string;
  operatorNotes?: string;
  verifiedCoordinates?: Coordinates | null;
  meta: {
    model: string;
    prompt_versions: Record<string, string>;
    processing_ms: number;
  };
}

export interface TriageBatchResponse {
  reports: TriageReport[];
  aiUnavailable: boolean;
  traceId?: string;
  meta: {
    model: string;
    prompt_versions: Record<string, string>;
    total: number;
    fallbackCount: number;
  };
}
