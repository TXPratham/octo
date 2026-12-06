"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  getEffectiveLifecycleState,
  lifecycleToOperatorStatus,
  type IncidentLifecycleState,
} from "@/config/sla";
import {
  appendAuditEvent,
  tamperAuditEventForTest,
  verifyAuditChain as verifyAuditChainLib,
  type AppendAuditEventInput,
  type AuditChainVerificationResult,
} from "@/lib/auditChain";
import {
  SIMULATED_COMMS_CHANNELS,
  SIMULATED_RESOURCE_REGISTRY,
  SIMULATED_SENSORS,
  authorizeControlRoomAction,
  stampDraftAlertSupervisorApproval,
  type DraftPublicAlert,
  type SimulatedCommsChannel,
  type SimulatedResource,
  type SimulatedSensor,
} from "@/lib/controlRoom";
import { matchPresetCoordinates } from "@/lib/demoData";
import type { UiLanguage } from "@/lib/i18n";
import type {
  AuditEvent,
  Coordinates,
  OperatorAuditEntry,
  OperatorRole,
  Priority,
  TriageReport,
} from "@/lib/schema";

export type SupportedLanguage = UiLanguage | "en" | "hi" | "bn" | "ta" | "te" | "mr";

export function getInitialSimulatedResources(): SimulatedResource[] {
  return SIMULATED_RESOURCE_REGISTRY.map((r) => ({ ...r }));
}

export function getInitialSimulatedSensors(): SimulatedSensor[] {
  return SIMULATED_SENSORS.map((s) => ({ ...s }));
}

export function getInitialSimulatedComms(): SimulatedCommsChannel[] {
  return SIMULATED_COMMS_CHANNELS.map((c) => ({ ...c }));
}

interface EditReportPatch {
  level: Priority["level"];
  locationText: string;
  peopleCount: number | null;
  coordinates: Coordinates | null;
  notes: string;
}

export interface TriageState {
  reports: TriageReport[];
  selectedReportId: string | null;
  revealedPiiIds: Record<string, boolean>;
  channelByReportId: Record<string, string>;
  auditLog: OperatorAuditEntry[];
  auditEvents: AuditEvent[];
  language: SupportedLanguage;
  role: OperatorRole;
  resources: SimulatedResource[];
  sensors: SimulatedSensor[];
  commsLinks: SimulatedCommsChannel[];
  alertDrafts: DraftPublicAlert[];
  shiftStartedAt: string;
  aiUnavailable: boolean;
  rateLimitError: string | null;
  apiError: string | null;

  setLanguage: (lang: SupportedLanguage) => void;
  setRole: (role: OperatorRole) => void;
  setSelectedReportId: (id: string | null) => void;
  setRateLimitError: (msg: string | null) => void;
  setApiError: (msg: string | null) => void;

  addReports: (
    incoming: TriageReport[],
    aiUnavailable: boolean,
    channels?: Record<string, string>,
  ) => void;
  confirmReport: (id: string, explicitCoords?: Coordinates | null) => void;
  editReport: (id: string, patch: EditReportPatch) => void;
  rejectReport: (id: string, note?: string) => void;
  unmergeReport: (primaryId: string) => void;
  toggleRevealPii: (id: string) => void;
  transitionReportLifecycle: (
    id: string,
    targetState: IncidentLifecycleState,
    coSignerRole?: OperatorRole,
  ) => { ok: boolean; error?: string };

  allocateResource: (resourceId: string) => void;
  releaseResource: (resourceId: string) => void;
  setCommsLinkStatus: (
    id: string,
    status: SimulatedCommsChannel["status"],
  ) => void;
  addAlertDraft: (draft: DraftPublicAlert) => void;
  approveAlertDraft: (draftId: string) => { ok: boolean; error?: string };

  appendAudit: (
    input: Omit<AppendAuditEventInput, "actorRole"> & { actorRole?: OperatorRole },
  ) => void;
  verifyAuditChain: () => AuditChainVerificationResult;
  tamperAuditForDemo: (index?: number) => void;
  resetAuditChain: () => void;
  clearAll: () => void;
}

function makeAuditEntry(
  reportId: string,
  action: OperatorAuditEntry["action"],
  note?: string,
): OperatorAuditEntry {
  return {
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    reportId,
    action,
    note,
  };
}

export const useTriageStore = create<TriageState>()(
  persist(
    (set, get) => ({
      reports: [],
      selectedReportId: null,
      revealedPiiIds: {},
      channelByReportId: {},
      auditLog: [],
      auditEvents: [],
      language: "en",
      role: "operations",
      resources: getInitialSimulatedResources(),
      sensors: getInitialSimulatedSensors(),
      commsLinks: getInitialSimulatedComms(),
      alertDrafts: [],
      shiftStartedAt: new Date().toISOString(),
      aiUnavailable: false,
      rateLimitError: null,
      apiError: null,

      setLanguage: (lang) => set({ language: lang }),
      setRole: (role) =>
        set((state) => ({
          role,
          auditEvents: appendAuditEvent(state.auditEvents, {
            actorRole: role,
            action: "switch_role",
            targetId: role,
            summary: `Operator role switched to ${role}`,
          }),
        })),
      setSelectedReportId: (id) => set({ selectedReportId: id }),
      setRateLimitError: (msg) => set({ rateLimitError: msg }),
      setApiError: (msg) => set({ apiError: msg }),

      addReports: (incoming, aiUnavailable, channels) =>
        set((state) => {
          const byId = new Map(state.reports.map((r) => [r.id, r]));
          const touchedParents = new Set<string>();

          for (const rep of incoming) {
            byId.set(rep.id, rep);
            if (rep.mergedIntoId) {
              touchedParents.add(rep.mergedIntoId);
            }
          }

          for (const parentId of touchedParents) {
            const parent = byId.get(parentId);
            if (!parent) continue;
            const groupMembers = Array.from(byId.values()).filter(
              (r) =>
                r.id === parentId ||
                r.mergedIntoId === parentId ||
                parent.mergedIds.includes(r.id),
            );
            const updatedMerged = Array.from(
              new Set([parentId, ...groupMembers.map((m) => m.id)]),
            );
            const allCounts = groupMembers
              .map((x) => x.extraction.people_count?.value)
              .filter((v): v is number => typeof v === "number");

            byId.set(parentId, {
              ...parent,
              mergedIds: updatedMerged,
              mergedPeopleRange:
                allCounts.length > 0
                  ? { min: Math.min(...allCounts), max: Math.max(...allCounts) }
                  : null,
            });
          }

          const nextReports = Array.from(byId.values());
          const firstPrimary = nextReports.find((r) => !r.mergedIntoId)?.id ?? null;
          const currentSelectedValid =
            state.selectedReportId !== null &&
            nextReports.some((r) => r.id === state.selectedReportId && !r.mergedIntoId);

          let nextAuditEvents = state.auditEvents;
          if (incoming.length > 0) {
            nextAuditEvents = appendAuditEvent(nextAuditEvents, {
              actorRole: state.role,
              action: "ingest_report",
              targetId: incoming[0].id,
              stateTo: incoming[0].priority.needs_human_verification
                ? "needs_verification"
                : "triaged",
              summary: `Triaged ${incoming.length} report(s)${aiUnavailable ? " via rule fallback" : ""}`,
            });
          }

          return {
            reports: nextReports,
            aiUnavailable,
            channelByReportId: channels
              ? { ...state.channelByReportId, ...channels }
              : state.channelByReportId,
            selectedReportId: currentSelectedValid ? state.selectedReportId : firstPrimary,
            auditEvents: nextAuditEvents,
          };
        }),

      confirmReport: (id, explicitCoords) =>
        set((state) => {
          const target = state.reports.find((r) => r.id === id);
          if (!target) return state;
          const locText = target.extraction.location?.text ?? null;
          const resolvedCoords =
            explicitCoords ?? target.verifiedCoordinates ?? matchPresetCoordinates(locText);
          const fromState = getEffectiveLifecycleState(target);

          return {
            reports: state.reports.map((r) =>
              r.id === id
                ? {
                    ...r,
                    operatorStatus: "confirmed",
                    lifecycleState: "verified",
                    priority: { ...r.priority, needs_human_verification: false },
                    verifiedCoordinates: locText ? resolvedCoords : null,
                  }
                : r,
            ),
            auditLog: [
              makeAuditEntry(
                id,
                "confirm",
                locText
                  ? `Confirmed report (${locText})`
                  : "Confirmed report (no verified map location)",
              ),
              ...state.auditLog,
            ].slice(0, 100),
            auditEvents: appendAuditEvent(state.auditEvents, {
              actorRole: state.role,
              action: "confirm_report",
              targetId: id,
              stateFrom: fromState,
              stateTo: "verified",
              summary: locText
                ? `Confirmed report (${locText})`
                : "Confirmed report (no verified map location)",
            }),
          };
        }),

      editReport: (id, patch) =>
        set((state) => {
          const target = state.reports.find((r) => r.id === id);
          const fromState = target ? getEffectiveLifecycleState(target) : undefined;
          const trimmedLoc = patch.locationText.trim();
          const coords = trimmedLoc
            ? patch.coordinates ?? matchPresetCoordinates(trimmedLoc)
            : null;
          return {
            reports: state.reports.map((r) => {
              if (r.id !== id) return r;
              const nextExtraction = {
                ...r.extraction,
                location: trimmedLoc
                  ? {
                      text: trimmedLoc,
                      precision: r.extraction.location?.precision ?? ("area" as const),
                      evidence: r.extraction.location?.evidence ?? trimmedLoc,
                    }
                  : null,
                people_count:
                  patch.peopleCount !== null && patch.peopleCount > 0
                    ? {
                        value: patch.peopleCount,
                        evidence:
                          r.extraction.people_count?.evidence ?? String(patch.peopleCount),
                      }
                    : null,
              };
              return {
                ...r,
                extraction: nextExtraction,
                priority: {
                  ...r.priority,
                  level: patch.level,
                  needs_human_verification: false,
                  reason: patch.notes.trim() || r.priority.reason,
                },
                operatorStatus: "confirmed",
                lifecycleState: "verified",
                operatorNotes: patch.notes.trim() || undefined,
                verifiedCoordinates: coords,
              };
            }),
            auditLog: [
              makeAuditEntry(
                id,
                "edit",
                `Edited & confirmed: level=${patch.level}, location=${trimmedLoc || "none"}`,
              ),
              ...state.auditLog,
            ].slice(0, 100),
            auditEvents: appendAuditEvent(state.auditEvents, {
              actorRole: state.role,
              action: "edit_report",
              targetId: id,
              stateFrom: fromState,
              stateTo: "verified",
              summary: `Edited & confirmed: level=${patch.level}, location=${trimmedLoc || "none"}`,
            }),
          };
        }),

      rejectReport: (id, note) =>
        set((state) => {
          const target = state.reports.find((r) => r.id === id);
          const fromState = target ? getEffectiveLifecycleState(target) : undefined;
          return {
            reports: state.reports.map((r) =>
              r.id === id
                ? {
                    ...r,
                    operatorStatus: "rejected",
                    lifecycleState: "rejected",
                    verifiedCoordinates: null,
                    operatorNotes: note || r.operatorNotes,
                  }
                : r,
            ),
            auditLog: [
              makeAuditEntry(id, "reject", note || "Rejected by operator"),
              ...state.auditLog,
            ].slice(0, 100),
            auditEvents: appendAuditEvent(state.auditEvents, {
              actorRole: state.role,
              action: "reject_report",
              targetId: id,
              stateFrom: fromState,
              stateTo: "rejected",
              summary: note || "Rejected by operator",
            }),
          };
        }),

      unmergeReport: (primaryId) =>
        set((state) => {
          const primary = state.reports.find((r) => r.id === primaryId);
          if (!primary) return state;

          const childIdSet = new Set(
            primary.mergedIds.filter((id) => id !== primaryId),
          );
          let restoredCount = 0;

          const nextReports = state.reports.map((r) => {
            const isChild = r.mergedIntoId === primaryId || childIdSet.has(r.id);
            if (r.id === primaryId || isChild) {
              if (isChild) restoredCount++;
              return {
                ...r,
                mergedIntoId: null,
                mergedIds: [r.id],
                mergedPeopleRange: r.extraction.people_count
                  ? {
                      min: r.extraction.people_count.value,
                      max: r.extraction.people_count.value,
                    }
                  : null,
              };
            }
            return r;
          });

          return {
            reports: nextReports,
            selectedReportId: primaryId,
            auditLog: [
              makeAuditEntry(
                primaryId,
                "unmerge",
                `Unmerged ${restoredCount + 1} grouped reports`,
              ),
              ...state.auditLog,
            ].slice(0, 100),
            auditEvents: appendAuditEvent(state.auditEvents, {
              actorRole: state.role,
              action: "unmerge_incident",
              targetId: primaryId,
              summary: `Unmerged ${restoredCount + 1} grouped reports`,
            }),
          };
        }),

      toggleRevealPii: (id) => {
        const currentlyRevealed = Boolean(get().revealedPiiIds[id]);
        set((state) => ({
          revealedPiiIds: {
            ...state.revealedPiiIds,
            [id]: !currentlyRevealed,
          },
          auditLog: !currentlyRevealed
            ? [
                makeAuditEntry(id, "reveal_pii", "Operator unmasked PII for call-back"),
                ...state.auditLog,
              ].slice(0, 100)
            : state.auditLog,
          auditEvents: !currentlyRevealed
            ? appendAuditEvent(state.auditEvents, {
                actorRole: state.role,
                action: "reveal_pii",
                targetId: id,
                summary: "Operator unmasked PII for call-back",
              })
            : state.auditEvents,
        }));
      },

      transitionReportLifecycle: (id, targetState, coSignerRole) => {
        const state = get();
        const target = state.reports.find((r) => r.id === id);
        if (!target) return { ok: false, error: "Report not found." };
        const fromState = getEffectiveLifecycleState(target);
        const auth = authorizeControlRoomAction({
          actorRole: state.role,
          action: "transition_lifecycle",
          priorityLevel: target.priority.level,
          fromState,
          targetState,
          coSignerRole,
          coSignConfirmed: Boolean(coSignerRole),
          requestedBy: state.role,
          approvedBy: coSignerRole,
        });
        if (!auth.allowed) {
          return { ok: false, error: auth.reason };
        }
        const nextOpStatus = lifecycleToOperatorStatus(targetState);
        set((s) => ({
          reports: s.reports.map((r) =>
            r.id === id
              ? {
                  ...r,
                  lifecycleState: targetState,
                  operatorStatus: nextOpStatus,
                  priority:
                    targetState === "verified"
                      ? { ...r.priority, needs_human_verification: false }
                      : r.priority,
                  verifiedCoordinates:
                    targetState === "rejected" ? null : r.verifiedCoordinates,
                }
              : r,
          ),
          auditEvents: appendAuditEvent(s.auditEvents, {
            actorRole: s.role,
            coSignerRole,
            action: "transition_lifecycle",
            targetId: id,
            stateFrom: fromState,
            stateTo: targetState,
            summary: `Lifecycle ${fromState} -> ${targetState}`,
          }),
        }));
        return { ok: true };
      },

      allocateResource: (resourceId) =>
        set((state) => ({
          resources: state.resources.map((res) => {
            if (res.id !== resourceId || res.availableUnits <= 0) return res;
            const nextAvail = res.availableUnits - 1;
            return {
              ...res,
              availableUnits: nextAvail,
              status: nextAvail === 0 ? "depleted" : "active",
            };
          }),
          auditEvents: appendAuditEvent(state.auditEvents, {
            actorRole: state.role,
            action: "allocate_simulated_resource",
            targetId: resourceId,
            summary: `Allocated 1 SIMULATED unit from ${resourceId}`,
          }),
        })),

      releaseResource: (resourceId) =>
        set((state) => ({
          resources: state.resources.map((res) => {
            if (res.id !== resourceId || res.availableUnits >= res.totalUnits) return res;
            const nextAvail = res.availableUnits + 1;
            return {
              ...res,
              availableUnits: nextAvail,
              status: nextAvail === res.totalUnits ? "standby" : "active",
            };
          }),
          auditEvents: appendAuditEvent(state.auditEvents, {
            actorRole: state.role,
            action: "release_simulated_resource",
            targetId: resourceId,
            summary: `Released 1 SIMULATED unit back to ${resourceId}`,
          }),
        })),

      setCommsLinkStatus: (id, status) =>
        set((state) => ({
          commsLinks: state.commsLinks.map((c) =>
            c.id === id ? { ...c, status } : c,
          ),
        })),

      addAlertDraft: (draft) =>
        set((state) => ({
          alertDrafts: [draft, ...state.alertDrafts],
          auditEvents: appendAuditEvent(state.auditEvents, {
            actorRole: state.role,
            action: "compose_public_alert",
            targetId: draft.id,
            summary: `Drafted ${draft.incidentType} alert for ${draft.area} (${draft.language})`,
          }),
        })),

      approveAlertDraft: (draftId) => {
        const state = get();
        const draft = state.alertDrafts.find((d) => d.id === draftId);
        if (!draft) return { ok: false, error: "Alert draft not found." };
        const res = stampDraftAlertSupervisorApproval(draft, state.role);
        if (!res.ok) return { ok: false, error: res.error };
        set((s) => ({
          alertDrafts: s.alertDrafts.map((d) => (d.id === draftId ? res.draft : d)),
          auditEvents: appendAuditEvent(s.auditEvents, {
            actorRole: s.role,
            action: "approve_alert",
            targetId: draftId,
            summary: `Stamped APPROVED (NOT SENT, prototype) for ${draft.area}`,
          }),
        }));
        return { ok: true };
      },

      appendAudit: (input) =>
        set((state) => ({
          auditEvents: appendAuditEvent(state.auditEvents, {
            ...input,
            actorRole: input.actorRole ?? state.role,
          }),
        })),

      verifyAuditChain: () => verifyAuditChainLib(get().auditEvents),

      tamperAuditForDemo: (index = 0) =>
        set((state) => {
          if (state.auditEvents.length === 0) return state;
          const safeIndex = Math.min(Math.max(0, index), state.auditEvents.length - 1);
          return {
            auditEvents: tamperAuditEventForTest(
              state.auditEvents,
              safeIndex,
              "TAMPERED_DEMO_RECORD",
            ),
          };
        }),

      resetAuditChain: () => set({ auditEvents: [], auditLog: [] }),

      clearAll: () => {
        if (typeof window !== "undefined") {
          window.sessionStorage.removeItem("disaster-triage-session");
        }
        set({
          reports: [],
          selectedReportId: null,
          revealedPiiIds: {},
          channelByReportId: {},
          auditLog: [],
          auditEvents: [],
          resources: getInitialSimulatedResources(),
          alertDrafts: [],
          aiUnavailable: false,
          rateLimitError: null,
          apiError: null,
        });
      },
    }),
    {
      name: "disaster-triage-session",
      storage: createJSONStorage(() => {
        if (typeof window === "undefined") {
          return {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
          };
        }
        return window.sessionStorage;
      }),
    },
  ),
);
