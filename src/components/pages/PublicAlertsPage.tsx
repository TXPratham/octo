"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  Globe,
  Lock,
  Megaphone,
  ShieldCheck,
} from "lucide-react";
import {
  buildDraftPublicAlert,
  canPerformAction,
  DRAFT_ALERT_TEMPLATES,
  OPERATOR_ROLES,
  stampDraftAlertSupervisorApproval,
  type AlertIncidentType,
  type DraftPublicAlert,
} from "@/lib/controlRoom";
import { VERIFIED_SECTOR_PRESETS } from "@/lib/demoData";
import type { OperatorRole } from "@/lib/schema";
import { useTriageStore } from "@/store/triageStore";
import { ControlRoomPageShell } from "./ControlRoomPageShell";

const ALERT_LANGUAGES = [
  { code: "en", label: "English (Source Template)" },
  { code: "hi", label: "Hindi (हिन्दी)" },
  { code: "bn", label: "Bengali (বাংলা)" },
  { code: "ta", label: "Tamil (தமிழ்)" },
  { code: "te", label: "Telugu (తెలుగు)" },
  { code: "mr", label: "Marathi (मराठी)" },
] as const;

export function PublicAlertsPage() {
  const {
    reports,
    role: actorRole,
    setRole: setActorRole,
    alertDrafts: savedDrafts,
    addAlertDraft,
    approveAlertDraft,
  } = useTriageStore();

  const [incidentType, setIncidentType] = useState<AlertIncidentType>("flood");
  const [alertLang, setAlertLang] = useState<string>("en");
  const [selectedArea, setSelectedArea] = useState<string>("");
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const verifiedAreas = useMemo(() => {
    const confirmedFromReports = reports
      .filter(
        (r) =>
          !r.mergedIntoId &&
          r.operatorStatus === "confirmed" &&
          Boolean(r.extraction.location?.text),
      )
      .map((r) => ({
        label: r.extraction.location!.text,
        source: `Verified Incident (${r.id})`,
      }));

    const seen = new Set<string>();
    const combined: Array<{ label: string; source: string }> = [];

    for (const item of confirmedFromReports) {
      const key = item.label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push(item);
      }
    }

    for (const preset of VERIFIED_SECTOR_PRESETS) {
      const key = preset.label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push({
          label: preset.label,
          source: "SIMULATED Verified Sector Preset",
        });
      }
    }

    return combined;
  }, [reports]);

  const effectiveArea = selectedArea || verifiedAreas[0]?.label || "";
  const isVerifiedArea = verifiedAreas.some(
    (a) => a.label.toLowerCase() === effectiveArea.toLowerCase(),
  );

  const previewResult = useMemo(
    () =>
      buildDraftPublicAlert({
        area: effectiveArea,
        incidentType,
        language: alertLang,
        isVerifiedArea,
      }),
    [effectiveArea, incidentType, alertLang, isVerifiedArea],
  );

  const canCompose = canPerformAction(actorRole, "compose_public_alert");
  const canApprove = canPerformAction(actorRole, "approve_alert");

  const handleSaveDraft = () => {
    if (!canCompose) {
      setActionMessage(
        `Role '${actorRole}' cannot compose public alert drafts. Switch to 'pio' or 'supervisor'.`,
      );
      return;
    }
    if (!previewResult.ok) {
      setActionMessage(previewResult.error);
      return;
    }
    const created: DraftPublicAlert = {
      ...previewResult.draft,
      id: `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    };
    addAlertDraft(created);
    setActionMessage(
      `Saved ${created.draftNotice} for ${created.area}. No external message was sent.`,
    );
  };

  const handleApproveDraft = (draftId: string) => {
    const target = savedDrafts.find((d) => d.id === draftId);
    if (!target) return;
    const result = stampDraftAlertSupervisorApproval(target, actorRole);
    if (!result.ok) {
      setActionMessage(result.error);
      return;
    }
    approveAlertDraft(draftId);
    setActionMessage(
      `Stamped '${result.draft.approvalStamp}' on draft ${draftId}. Still NOT SENT (prototype).`,
    );
  };

  return (
    <ControlRoomPageShell
      title="Public Alert Draft Composer (No Send)"
      subtitle="Draft-only multilingual advisories for verified sectors. No external broadcast or SMS/CAP send route exists in this prototype."
      badge="DRAFT ONLY — NOT SENT"
    >
      {/* Safety Banner & Role Switcher */}
      <section
        aria-label="Draft composer role and safety controls"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FEFCE8] p-4"
      >
        <div className="flex items-center gap-2 text-xs font-semibold text-[#854D0E]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            PROTOTYPE GUARD: Alerts are strictly{" "}
            <strong>DRAFT — NOT SENT (SIMULATED)</strong>. There is no publish
            or broadcast action.
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="alerts-role-select"
            className="text-xs font-bold text-[#1E293B]"
          >
            Operator Role:
          </label>
          <select
            id="alerts-role-select"
            value={actorRole}
            onChange={(e) => {
              setActorRole(e.target.value as OperatorRole);
              setActionMessage(null);
            }}
            className="min-h-[44px] rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
          >
            {OPERATOR_ROLES.map((r) => (
              <option key={r} value={r}>
                {r.toUpperCase()}
              </option>
            ))}
          </select>
        </div>
      </section>

      {actionMessage && (
        <div
          role="status"
          className="rounded-xl border border-[#C7D2FE] bg-[#E0E7FF] px-4 py-3 text-xs font-semibold text-[#3730A3]"
        >
          {actionMessage}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Template Composer */}
        <section
          aria-label="Public alert template composer"
          className="space-y-4 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-6"
        >
          <div className="flex items-center gap-2">
            <Megaphone className="h-5 w-5 text-[#2563EB]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[#1E293B]">
              Compose Verified-Area Draft
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="alert-area-select"
                className="block text-xs font-bold text-[#1E293B]"
              >
                Verified Target Area
              </label>
              <select
                id="alert-area-select"
                value={effectiveArea}
                onChange={(e) => setSelectedArea(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#1E293B]"
              >
                {verifiedAreas.map((area) => (
                  <option key={area.label} value={area.label}>
                    {area.label} ({area.source})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="alert-type-select"
                className="block text-xs font-bold text-[#1E293B]"
              >
                Incident Template
              </label>
              <select
                id="alert-type-select"
                value={incidentType}
                onChange={(e) =>
                  setIncidentType(e.target.value as AlertIncidentType)
                }
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#1E293B]"
              >
                {DRAFT_ALERT_TEMPLATES.map((tpl) => (
                  <option key={tpl.type} value={tpl.type}>
                    {tpl.title} ({tpl.type})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="alert-lang-select"
                className="block text-xs font-bold text-[#1E293B]"
              >
                Preview Language
              </label>
              <div className="mt-1 flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#475569]" aria-hidden="true" />
                <select
                  id="alert-lang-select"
                  value={alertLang}
                  onChange={(e) => setAlertLang(e.target.value)}
                  className="min-h-[44px] flex-1 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#1E293B]"
                >
                  {ALERT_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Live Draft Preview */}
          {previewResult.ok ? (
            <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1E293B]">
                  {previewResult.draft.title}
                </span>
                <span className="rounded bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                  {previewResult.draft.draftNotice}
                </span>
              </div>

              {previewResult.draft.languageReviewNotice && (
                <div
                  role="status"
                  className="rounded border border-[#FDBA74] bg-[#FFEDD5] px-2.5 py-1.5 text-xs font-bold text-[#9A3412]"
                >
                  {previewResult.draft.languageReviewNotice}
                </div>
              )}

              <p className="text-sm leading-relaxed text-[#1E293B]">
                {previewResult.draft.body}
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-3 text-xs font-semibold text-[#9F1239]">
              {previewResult.error}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            {!canCompose && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#9A3412]">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Switch to PIO or Supervisor to save drafts
              </span>
            )}
            <button
              type="button"
              disabled={!canCompose || !previewResult.ok}
              onClick={handleSaveDraft}
              className="ml-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FilePlus2 className="h-4 w-4" aria-hidden="true" />
              <span>Save Draft (Not Sent)</span>
            </button>
          </div>
        </section>

        {/* Right: Saved Drafts & Supervisor Approval Stamp */}
        <section
          aria-label="Saved draft public alerts"
          className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 lg:col-span-6"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#1E293B]">
              Session Alert Drafts ({savedDrafts.length})
            </h3>
            <span className="rounded bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
              NO SEND ROUTE
            </span>
          </div>

          {savedDrafts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#475569]">
              No draft alerts saved yet. Compose a draft on the left to test
              multilingual preview and Supervisor approval stamping.
            </div>
          ) : (
            <ul className="space-y-3">
              {savedDrafts.map((draft) => (
                <li
                  key={draft.id}
                  className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#1E293B]">
                      {draft.title} • {draft.area} ({draft.language.toUpperCase()}
                      )
                    </span>
                    {draft.approvalStamp ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#86EFAC] bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-bold text-[#166534]">
                        <CheckCircle2
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        {draft.approvalStamp}
                      </span>
                    ) : (
                      <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
                        {draft.draftNotice}
                      </span>
                    )}
                  </div>

                  {draft.languageReviewNotice && (
                    <p className="text-[11px] font-bold text-[#9A3412]">
                      {draft.languageReviewNotice}
                    </p>
                  )}

                  <p className="text-[#1E293B]">{draft.body}</p>

                  {!draft.approvalStamp && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={!canApprove}
                        onClick={() => handleApproveDraft(draft.id)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#166534] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#15803D] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {canApprove
                            ? "Supervisor Stamp: APPROVED (NOT SENT)"
                            : "Supervisor Role Required to Stamp"}
                        </span>
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </ControlRoomPageShell>
  );
}
