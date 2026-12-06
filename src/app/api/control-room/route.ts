import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  canTransitionLifecycle,
  lifecycleToOperatorStatus,
  type IncidentLifecycleState,
  type OperatorStatus,
  type PriorityLevel,
} from "@/config/sla";
import {
  checkApiRequestSecurity,
  getClientIp,
  withApiSecurityHeaders,
} from "@/lib/apiSecurity";
import { appendAuditEvent } from "@/lib/auditChain";
import {
  authorizeControlRoomAction,
  canPerformAction,
  getTeamAvailability,
  type ControlRoomAction,
  type PhysicalTeamKind,
} from "@/lib/controlRoom";
import { checkRateLimit } from "@/lib/ratelimit";
import { IncidentLifecycleStateSchema, OperatorRoleSchema } from "@/lib/schema";
import { appendDiagnosticLog } from "@/lib/traceStore";

const MAX_BODY_BYTES = 128 * 1024;

const ControlRoomActionSchema = z.enum([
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
]);

const PriorityLevelSchema = z.enum(["critical", "high", "medium", "low"]);

const ControlRoomReportRefSchema = z
  .object({
    id: z.string().min(1).max(80).optional(),
    priorityLevel: PriorityLevelSchema.optional(),
    priority: z
      .object({
        level: PriorityLevelSchema.optional(),
      })
      .optional(),
    lifecycleState: IncidentLifecycleStateSchema.optional(),
  })
  .strict();

const ControlRoomRequestSchema = z
  .object({
    role: OperatorRoleSchema,
    action: ControlRoomActionSchema,
    targetId: z.string().min(1).max(80).optional(),
    report: ControlRoomReportRefSchema.optional(),
    priorityLevel: PriorityLevelSchema.optional(),
    fromState: IncidentLifecycleStateSchema.optional(),
    targetState: IncidentLifecycleStateSchema.optional(),
    coSignerRole: OperatorRoleSchema.optional(),
    requestedBy: z.string().max(80).optional(),
    approvedBy: z.string().max(80).optional(),
    coSignConfirmed: z.boolean().optional(),
    resourceKind: z.string().min(1).max(60).optional(),
    availableUnits: z.number().int().min(0).optional(),
    note: z.string().max(240).optional(),
  })
  .strict();

const PHYSICAL_TEAMS = new Set<string>([
  "rescue_boat",
  "medical_team",
  "ambulance",
  "specialist_rescue",
  "relief_supplies",
  "shelter_coordination",
  "power_utility",
  "police_traffic",
]);

export async function POST(req: NextRequest) {
  try {
    const securityBlock = checkApiRequestSecurity(req);
    if (securityBlock) return securityBlock;

    const contentLength = req.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
      return withApiSecurityHeaders(
        NextResponse.json(
          { error: "Request body exceeds 128KB limit." },
          { status: 413 },
        ),
      );
    }

    const ip = getClientIp(req);
    const rate = await checkRateLimit(`control-room:${ip}`, 60);
    if (!rate.allowed) {
      return withApiSecurityHeaders(
        NextResponse.json(
          {
            error: `Rate limit reached. Please retry in ${rate.retryAfterSeconds} seconds.`,
            retryAfterSeconds: rate.retryAfterSeconds,
          },
          {
            status: 429,
            headers: { "Retry-After": String(rate.retryAfterSeconds) },
          },
        ),
      );
    }

    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return withApiSecurityHeaders(
        NextResponse.json(
          { error: "Request body exceeds 128KB limit." },
          { status: 413 },
        ),
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return withApiSecurityHeaders(
        NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 }),
      );
    }

    const parsed = ControlRoomRequestSchema.safeParse(json);
    if (!parsed.success) {
      return withApiSecurityHeaders(
        NextResponse.json(
          {
            error: "Invalid control-room request payload.",
            details: parsed.error.issues[0]?.message ?? "Validation failed",
          },
          { status: 400 },
        ),
      );
    }

    const data = parsed.data;
    const effectiveTargetId = data.targetId ?? data.report?.id ?? "control_room";
    const effectivePriority: PriorityLevel | undefined =
      data.priorityLevel ?? data.report?.priorityLevel ?? data.report?.priority?.level;
    const effectiveFromState: IncidentLifecycleState | undefined =
      data.fromState ?? data.report?.lifecycleState;

    const auth = authorizeControlRoomAction({
      actorRole: data.role,
      action: data.action as ControlRoomAction,
      priorityLevel: effectivePriority,
      fromState: effectiveFromState,
      targetState: data.targetState,
      coSignerRole: data.coSignerRole,
      requestedBy: data.requestedBy,
      approvedBy: data.approvedBy,
      coSignConfirmed: data.coSignConfirmed,
    });

    if (!auth.allowed) {
      const isInvalidTransition =
        data.action === "transition_lifecycle" &&
        canPerformAction(data.role, "transition_lifecycle") &&
        Boolean(effectiveFromState) &&
        Boolean(data.targetState) &&
        !canTransitionLifecycle(effectiveFromState!, data.targetState!);

      const status = isInvalidTransition ? 409 : auth.statusCode;

      appendDiagnosticLog({
        category: "security",
        level: "warn",
        route: "/api/control-room",
        actorRole: data.role,
        message: `Blocked ${data.action} on ${effectiveTargetId}: ${auth.reason}`,
        metadata: {
          status,
          action: data.action,
          targetId: effectiveTargetId,
          requiresTwoPersonApproval: auth.requiresTwoPersonApproval,
        },
      });

      return withApiSecurityHeaders(
        NextResponse.json(
          {
            ok: false,
            allowed: false,
            error: auth.reason,
            requiresTwoPersonApproval: auth.requiresTwoPersonApproval,
          },
          { status },
        ),
      );
    }

    if (data.action === "allocate_simulated_resource") {
      const knownTeam =
        data.resourceKind && PHYSICAL_TEAMS.has(data.resourceKind)
          ? getTeamAvailability(data.resourceKind as PhysicalTeamKind)
          : null;
      const unitsAvailable = data.availableUnits ?? knownTeam ?? 1;

      if (unitsAvailable <= 0) {
        appendDiagnosticLog({
          category: "api",
          level: "warn",
          route: "/api/control-room",
          actorRole: data.role,
          message: `Simulated resource shortage for ${data.resourceKind ?? "resource"} on ${effectiveTargetId}`,
          metadata: {
            action: data.action,
            resourceKind: data.resourceKind,
            availableUnits: 0,
            simulated: true,
          },
        });

        return withApiSecurityHeaders(
          NextResponse.json(
            {
              ok: false,
              allowed: true,
              shortage: true,
              simulated: true,
              error: `Resource shortage: 0 available units for ${data.resourceKind ?? "requested resource"} (simulated).`,
            },
            { status: 409 },
          ),
        );
      }
    }

    let nextLifecycleState: IncidentLifecycleState | undefined;
    let nextOperatorStatus: OperatorStatus | undefined;

    if (data.action === "transition_lifecycle" && data.targetState) {
      nextLifecycleState = data.targetState;
      nextOperatorStatus = lifecycleToOperatorStatus(data.targetState);
    } else if (data.action === "confirm_report") {
      nextLifecycleState = "verified";
      nextOperatorStatus = "confirmed";
    } else if (data.action === "reject_report") {
      nextLifecycleState = "rejected";
      nextOperatorStatus = "rejected";
    }

    const summary = data.note
      ? `${data.action} on ${effectiveTargetId}: ${data.note}`
      : data.targetState
        ? `${data.action} (${effectiveFromState ?? "unknown"} -> ${data.targetState}) on ${effectiveTargetId}`
        : `${data.action} on ${effectiveTargetId}`;

    const [auditEvent] = appendAuditEvent([], {
      actorRole: data.role,
      coSignerRole: data.coSignerRole,
      action: data.action,
      targetId: effectiveTargetId,
      stateFrom: effectiveFromState,
      stateTo: nextLifecycleState,
      summary,
    });

    appendDiagnosticLog({
      category: "audit",
      level: "info",
      route: "/api/control-room",
      actorRole: data.role,
      message: `Authorized ${data.action} on ${effectiveTargetId}`,
      metadata: {
        action: data.action,
        targetId: effectiveTargetId,
        lifecycleState: nextLifecycleState,
        operatorStatus: nextOperatorStatus,
        requiresTwoPersonApproval: auth.requiresTwoPersonApproval,
      },
    });

    return withApiSecurityHeaders(
      NextResponse.json(
        {
          ok: true,
          allowed: true,
          simulated: true,
          role: data.role,
          action: data.action,
          targetId: effectiveTargetId,
          requiresTwoPersonApproval: auth.requiresTwoPersonApproval,
          ...(nextLifecycleState ? { lifecycleState: nextLifecycleState } : {}),
          ...(nextOperatorStatus ? { operatorStatus: nextOperatorStatus } : {}),
          auditEvent,
        },
        { status: 200 },
      ),
    );
  } catch (err) {
    console.error("Control-room API error:", err instanceof Error ? err.name : "UnknownError");
    return withApiSecurityHeaders(
      NextResponse.json(
        { error: "Unable to process control-room action right now." },
        { status: 500 },
      ),
    );
  }
}
