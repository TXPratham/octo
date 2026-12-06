import { describe, expect, it } from "vitest";
import {
  canTransitionLifecycle,
  deriveInitialLifecycleState,
  getAllowedNextStates,
  getEffectiveLifecycleState,
  INCIDENT_LIFECYCLE_STATES,
  lifecycleToOperatorStatus,
  operatorStatusToLifecycle,
} from "@/config/sla";
import {
  authorizeControlRoomAction,
  canPerformAction,
  OPERATOR_ROLES,
  requiresTwoPersonApproval,
} from "@/lib/controlRoom";

describe("6-role RBAC capability matrix", () => {
  it("defines all 6 required operator roles", () => {
    expect(OPERATOR_ROLES).toEqual([
      "intake",
      "operations",
      "planning",
      "logistics",
      "pio",
      "supervisor",
    ]);
  });

  it("enforces role permissions across intake, operations, planning, logistics, pio, and supervisor", () => {
    // intake
    expect(canPerformAction("intake", "ingest_report")).toBe(true);
    expect(canPerformAction("intake", "flag_needs_verification")).toBe(true);
    expect(canPerformAction("intake", "enqueue_offline_comms")).toBe(true);
    expect(canPerformAction("intake", "confirm_report")).toBe(false);
    expect(canPerformAction("intake", "reject_report")).toBe(false);
    expect(canPerformAction("intake", "unmerge_incident")).toBe(false);
    expect(canPerformAction("intake", "approve_alert")).toBe(false);
    expect(canPerformAction("intake", "verify_audit_chain")).toBe(false);

    // operations
    expect(canPerformAction("operations", "confirm_report")).toBe(true);
    expect(canPerformAction("operations", "edit_report")).toBe(true);
    expect(canPerformAction("operations", "transition_lifecycle")).toBe(true);
    expect(canPerformAction("operations", "reject_report")).toBe(true);
    expect(canPerformAction("operations", "approve_alert")).toBe(false);
    expect(canPerformAction("operations", "verify_audit_chain")).toBe(false);

    // planning
    expect(canPerformAction("planning", "suggest_plan")).toBe(true);
    expect(canPerformAction("planning", "generate_sitrep")).toBe(true);
    expect(canPerformAction("planning", "confirm_report")).toBe(false);
    expect(canPerformAction("planning", "reject_report")).toBe(false);
    expect(canPerformAction("planning", "approve_alert")).toBe(false);

    // logistics
    expect(canPerformAction("logistics", "allocate_simulated_resource")).toBe(true);
    expect(canPerformAction("logistics", "inspect_sensors")).toBe(true);
    expect(canPerformAction("logistics", "confirm_report")).toBe(false);
    expect(canPerformAction("logistics", "verify_audit_chain")).toBe(false);

    // pio
    expect(canPerformAction("pio", "compose_public_alert")).toBe(true);
    expect(canPerformAction("pio", "approve_alert")).toBe(false);
    expect(canPerformAction("pio", "verify_audit_chain")).toBe(false);
    expect(canPerformAction("pio", "reject_report")).toBe(false);

    // supervisor
    expect(canPerformAction("supervisor", "approve_alert")).toBe(true);
    expect(canPerformAction("supervisor", "verify_audit_chain")).toBe(true);
    expect(canPerformAction("supervisor", "reject_report")).toBe(true);
    expect(canPerformAction("supervisor", "unmerge_incident")).toBe(true);
  });

  it("blocks unauthorized roles with 403", () => {
    const pioApprove = authorizeControlRoomAction({
      actorRole: "pio",
      action: "approve_alert",
    });
    expect(pioApprove.allowed).toBe(false);
    expect(pioApprove.statusCode).toBe(403);

    const opsVerifyChain = authorizeControlRoomAction({
      actorRole: "operations",
      action: "verify_audit_chain",
    });
    expect(opsVerifyChain.allowed).toBe(false);
    expect(opsVerifyChain.statusCode).toBe(403);

    const supVerifyChain = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "verify_audit_chain",
    });
    expect(supVerifyChain.allowed).toBe(true);
    expect(supVerifyChain.statusCode).toBe(200);
  });

  it("prevents planning from bypassing reject_report or confirm_report via transition_lifecycle and fails closed when targetState is omitted", () => {
    for (const forbiddenState of ["rejected", "verified", "in_progress", "resolved"] as const) {
      const res = authorizeControlRoomAction({
        actorRole: "planning",
        action: "transition_lifecycle",
        targetState: forbiddenState,
        priorityLevel: "high",
      });
      expect(res.allowed).toBe(false);
      expect(res.statusCode).toBe(403);
    }

    const planningCriticalRejectWithCoSign = authorizeControlRoomAction({
      actorRole: "planning",
      action: "transition_lifecycle",
      targetState: "rejected",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      requestedBy: "plan-1",
      approvedBy: "sup-1",
      coSignConfirmed: true,
    });
    expect(planningCriticalRejectWithCoSign.allowed).toBe(false);
    expect(planningCriticalRejectWithCoSign.statusCode).toBe(403);

    // planning IS allowed to transition an already-verified report to plan_suggested and decision_recorded
    for (const allowedState of ["plan_suggested", "decision_recorded"] as const) {
      const res = authorizeControlRoomAction({
        actorRole: "planning",
        action: "transition_lifecycle",
        fromState: "verified",
        targetState: allowedState,
        priorityLevel: "high",
      });
      expect(res.allowed).toBe(true);
      expect(res.statusCode).toBe(200);

      // Omitting fromState must fail closed (403) so terminal-state and confirm_report guards are never skipped
      const noFromRes = authorizeControlRoomAction({
        actorRole: "planning",
        action: "transition_lifecycle",
        targetState: allowedState,
        priorityLevel: "high",
      });
      expect(noFromRes.allowed).toBe(false);
      expect(noFromRes.statusCode).toBe(403);
    }

    // Omitting fromState also fails closed for operations/supervisor and terminal-state transitions are blocked
    const opsNoFrom = authorizeControlRoomAction({
      actorRole: "operations",
      action: "transition_lifecycle",
      targetState: "verified",
      priorityLevel: "high",
    });
    expect(opsNoFrom.allowed).toBe(false);
    expect(opsNoFrom.statusCode).toBe(403);

    const terminalBypassAttempt = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "transition_lifecycle",
      fromState: "resolved",
      targetState: "in_progress",
      priorityLevel: "high",
    });
    expect(terminalBypassAttempt.allowed).toBe(false);
    expect(terminalBypassAttempt.statusCode).toBe(403);

    // planning CANNOT confirm an unverified triaged critical report via plan_suggested or jump to needs_verification
    expect(canTransitionLifecycle("triaged", "plan_suggested")).toBe(false);
    const planningBypassAttempt = authorizeControlRoomAction({
      actorRole: "planning",
      action: "transition_lifecycle",
      fromState: "triaged",
      targetState: "plan_suggested",
      priorityLevel: "critical",
    });
    expect(planningBypassAttempt.allowed).toBe(false);
    expect(planningBypassAttempt.statusCode).toBe(403);

    const planningNeedsVerify = authorizeControlRoomAction({
      actorRole: "planning",
      action: "transition_lifecycle",
      fromState: "triaged",
      targetState: "needs_verification",
      priorityLevel: "high",
    });
    expect(planningNeedsVerify.allowed).toBe(false);
    expect(planningNeedsVerify.statusCode).toBe(403);

    // Prototype keys & unknown roles must fail closed (false / 403) without throwing TypeError
    for (const badRole of ["constructor", "__proto__", "toString", "admin"] as const) {
      expect(canPerformAction(badRole as never, "ingest_report")).toBe(false);
      const badDecision = authorizeControlRoomAction({
        actorRole: badRole as never,
        action: "ingest_report",
      });
      expect(badDecision.allowed).toBe(false);
      expect(badDecision.statusCode).toBe(403);
    }

    // Omitting targetState fails closed even for operations/supervisor
    const missingTargetOps = authorizeControlRoomAction({
      actorRole: "operations",
      action: "transition_lifecycle",
      priorityLevel: "critical",
    });
    expect(missingTargetOps.allowed).toBe(false);
    expect(missingTargetOps.statusCode).toBe(403);
    expect(missingTargetOps.requiresTwoPersonApproval).toBe(true);

    expect(requiresTwoPersonApproval("transition_lifecycle", "critical", undefined)).toBe(true);
  });
});

describe("Two-person supervisor approval rule", () => {
  it("requires two-person approval for critical rejection, omitted-priority rejection, rejected lifecycle transition, and unmerge", () => {
    expect(requiresTwoPersonApproval("reject_report", "critical")).toBe(true);
    expect(requiresTwoPersonApproval("reject_report", undefined)).toBe(true);
    expect(requiresTwoPersonApproval("transition_lifecycle", "critical", "rejected")).toBe(true);
    expect(requiresTwoPersonApproval("transition_lifecycle", undefined, "rejected")).toBe(true);
    expect(requiresTwoPersonApproval("unmerge_incident")).toBe(true);
    expect(requiresTwoPersonApproval("reject_report", "high")).toBe(false);
    expect(requiresTwoPersonApproval("reject_report", "medium")).toBe(false);
    expect(requiresTwoPersonApproval("reject_report", "low")).toBe(false);
    expect(requiresTwoPersonApproval("transition_lifecycle", "high", "rejected")).toBe(false);
    expect(requiresTwoPersonApproval("transition_lifecycle", "critical", "verified")).toBe(false);
  });

  it("allows non-critical rejection by operations without supervisor co-sign", () => {
    const decision = authorizeControlRoomAction({
      actorRole: "operations",
      action: "reject_report",
      priorityLevel: "high",
    });
    expect(decision.allowed).toBe(true);
    expect(decision.statusCode).toBe(200);
    expect(decision.requiresTwoPersonApproval).toBe(false);
  });

  it("blocks critical rejection without supervisor co-sign or with non-supervisor co-signer", () => {
    const noCoSign = authorizeControlRoomAction({
      actorRole: "operations",
      action: "reject_report",
      priorityLevel: "critical",
      requestedBy: "ops-1",
    });
    expect(noCoSign.allowed).toBe(false);
    expect(noCoSign.statusCode).toBe(403);

    const wrongRoleCoSign = authorizeControlRoomAction({
      actorRole: "operations",
      action: "reject_report",
      priorityLevel: "critical",
      coSignerRole: "planning",
      requestedBy: "ops-1",
      approvedBy: "plan-1",
    });
    expect(wrongRoleCoSign.allowed).toBe(false);
    expect(wrongRoleCoSign.statusCode).toBe(403);
  });

  it("blocks single-supervisor unilateral bypass when requestedBy is missing or matches approvedBy", () => {
    const missingRequester = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "reject_report",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      approvedBy: "sup-1",
      coSignConfirmed: true,
    });
    expect(missingRequester.allowed).toBe(false);
    expect(missingRequester.statusCode).toBe(403);

    const sameOperator = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "unmerge_incident",
      coSignerRole: "supervisor",
      requestedBy: "sup-1",
      approvedBy: "SUP-1",
      coSignConfirmed: true,
    });
    expect(sameOperator.allowed).toBe(false);
    expect(sameOperator.statusCode).toBe(403);
  });

  it("allows critical rejection and unmerge with distinct supervisor co-sign", () => {
    const rejectCritical = authorizeControlRoomAction({
      actorRole: "operations",
      action: "reject_report",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      requestedBy: "ops-operator-1",
      approvedBy: "sup-lead-2",
      coSignConfirmed: true,
    });
    expect(rejectCritical.allowed).toBe(true);
    expect(rejectCritical.statusCode).toBe(200);

    const unmerge = authorizeControlRoomAction({
      actorRole: "operations",
      action: "unmerge_incident",
      coSignerRole: "supervisor",
      requestedBy: "ops-operator-1",
      approvedBy: "sup-lead-2",
      coSignConfirmed: true,
    });
    expect(unmerge.allowed).toBe(true);
    expect(unmerge.statusCode).toBe(200);
  });

  it("fails closed when coSignConfirmed is omitted, priorityLevel is omitted, targetState is rejected, or operator IDs differ only by internal whitespace", () => {
    // 1. Omitted coSignConfirmed (undefined) must return 403
    const omittedConfirm = authorizeControlRoomAction({
      actorRole: "operations",
      action: "reject_report",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      requestedBy: "Alice",
      approvedBy: "Bob",
    });
    expect(omittedConfirm.allowed).toBe(false);
    expect(omittedConfirm.statusCode).toBe(403);
    expect(omittedConfirm.requiresTwoPersonApproval).toBe(true);

    // 2. Omitted priorityLevel on reject_report fails closed (403)
    const omittedPriorityReject = authorizeControlRoomAction({
      actorRole: "operations",
      action: "reject_report",
    });
    expect(omittedPriorityReject.allowed).toBe(false);
    expect(omittedPriorityReject.statusCode).toBe(403);
    expect(omittedPriorityReject.requiresTwoPersonApproval).toBe(true);

    // 3. transition_lifecycle with targetState: "rejected" on critical or omitted priority fails closed (403)
    const transitionCriticalReject = authorizeControlRoomAction({
      actorRole: "operations",
      action: "transition_lifecycle",
      fromState: "needs_verification",
      targetState: "rejected",
      priorityLevel: "critical",
    });
    expect(transitionCriticalReject.allowed).toBe(false);
    expect(transitionCriticalReject.statusCode).toBe(403);

    const transitionOmittedPriorityReject = authorizeControlRoomAction({
      actorRole: "operations",
      action: "transition_lifecycle",
      fromState: "needs_verification",
      targetState: "rejected",
    });
    expect(transitionOmittedPriorityReject.allowed).toBe(false);
    expect(transitionOmittedPriorityReject.statusCode).toBe(403);

    // With valid supervisor co-sign, transition_lifecycle -> rejected succeeds
    const transitionCriticalApproved = authorizeControlRoomAction({
      actorRole: "operations",
      action: "transition_lifecycle",
      fromState: "needs_verification",
      targetState: "rejected",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      requestedBy: "ops-1",
      approvedBy: "sup-1",
      coSignConfirmed: true,
    });
    expect(transitionCriticalApproved.allowed).toBe(true);
    expect(transitionCriticalApproved.statusCode).toBe(200);

    // Explicitly non-critical transition_lifecycle -> rejected follows standard RBAC
    const transitionHighReject = authorizeControlRoomAction({
      actorRole: "operations",
      action: "transition_lifecycle",
      fromState: "needs_verification",
      targetState: "rejected",
      priorityLevel: "high",
    });
    expect(transitionHighReject.allowed).toBe(true);
    expect(transitionHighReject.statusCode).toBe(200);
    expect(transitionHighReject.requiresTwoPersonApproval).toBe(false);

    // 4. Internal whitespace, NFKC, soft-hyphen (U+00AD), and zero-width format character normalization blocks single-person bypass
    const whitespaceSameOperator = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "reject_report",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      requestedBy: "Alice  Smith",
      approvedBy: "alice smith",
      coSignConfirmed: true,
    });
    expect(whitespaceSameOperator.allowed).toBe(false);
    expect(whitespaceSameOperator.statusCode).toBe(403);

    const zeroWidthSameOperator = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "reject_report",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      requestedBy: "sup-1",
      approvedBy: "sup-1\u200B",
      coSignConfirmed: true,
    });
    expect(zeroWidthSameOperator.allowed).toBe(false);
    expect(zeroWidthSameOperator.statusCode).toBe(403);

    const softHyphenSameOperator = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "reject_report",
      priorityLevel: "critical",
      coSignerRole: "supervisor",
      requestedBy: "sup\u00AD1",
      approvedBy: "sup1",
      coSignConfirmed: true,
    });
    expect(softHyphenSameOperator.allowed).toBe(false);
    expect(softHyphenSameOperator.statusCode).toBe(403);

    const nfkcSameOperator = authorizeControlRoomAction({
      actorRole: "supervisor",
      action: "unmerge_incident",
      coSignerRole: "supervisor",
      requestedBy: "ｓｕｐ\u200E1",
      approvedBy: "sup1",
      coSignConfirmed: true,
    });
    expect(nfkcSameOperator.allowed).toBe(false);
    expect(nfkcSameOperator.statusCode).toBe(403);
  });
});

describe("9-state incident lifecycle & operatorStatus synchronization", () => {
  it("contains all 9 lifecycle states and enforces valid transitions", () => {
    expect(INCIDENT_LIFECYCLE_STATES).toEqual([
      "new",
      "triaged",
      "needs_verification",
      "verified",
      "plan_suggested",
      "decision_recorded",
      "in_progress",
      "resolved",
      "rejected",
    ]);

    expect(canTransitionLifecycle("new", "triaged")).toBe(true);
    expect(canTransitionLifecycle("triaged", "needs_verification")).toBe(true);
    expect(canTransitionLifecycle("needs_verification", "verified")).toBe(true);
    expect(canTransitionLifecycle("verified", "plan_suggested")).toBe(true);
    expect(canTransitionLifecycle("plan_suggested", "decision_recorded")).toBe(true);
    expect(canTransitionLifecycle("decision_recorded", "in_progress")).toBe(true);
    expect(canTransitionLifecycle("in_progress", "resolved")).toBe(true);

    // Terminal & invalid transitions
    expect(getAllowedNextStates("resolved")).toEqual([]);
    expect(getAllowedNextStates("rejected")).toEqual([]);
    expect(canTransitionLifecycle("resolved", "new")).toBe(false);
    expect(canTransitionLifecycle("rejected", "verified")).toBe(false);
    expect(canTransitionLifecycle("verified", "verified")).toBe(false);
  });

  it("synchronizes lifecycle states with legacy operatorStatus", () => {
    expect(lifecycleToOperatorStatus("new")).toBe("pending");
    expect(lifecycleToOperatorStatus("triaged")).toBe("pending");
    expect(lifecycleToOperatorStatus("needs_verification")).toBe("pending");
    expect(lifecycleToOperatorStatus("verified")).toBe("confirmed");
    expect(lifecycleToOperatorStatus("plan_suggested")).toBe("confirmed");
    expect(lifecycleToOperatorStatus("decision_recorded")).toBe("confirmed");
    expect(lifecycleToOperatorStatus("in_progress")).toBe("confirmed");
    expect(lifecycleToOperatorStatus("resolved")).toBe("confirmed");
    expect(lifecycleToOperatorStatus("rejected")).toBe("rejected");

    expect(operatorStatusToLifecycle("pending", true)).toBe("needs_verification");
    expect(operatorStatusToLifecycle("pending", false)).toBe("triaged");
    expect(operatorStatusToLifecycle("confirmed")).toBe("verified");
    expect(operatorStatusToLifecycle("rejected")).toBe("rejected");

    expect(deriveInitialLifecycleState(true)).toBe("needs_verification");
    expect(deriveInitialLifecycleState(false)).toBe("triaged");

    expect(
      getEffectiveLifecycleState({
        operatorStatus: "pending",
        priority: { needs_human_verification: true },
      }),
    ).toBe("needs_verification");
    expect(
      getEffectiveLifecycleState({
        lifecycleState: "in_progress",
        operatorStatus: "confirmed",
        priority: { needs_human_verification: false },
      }),
    ).toBe("in_progress");
  });
});
