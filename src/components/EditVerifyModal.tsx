"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { VERIFIED_SECTOR_PRESETS, matchPresetCoordinates } from "@/lib/demoData";
import type { Dictionary } from "@/lib/i18n";
import type { Coordinates, Priority, TriageReport } from "@/lib/schema";

interface EditVerifyModalProps {
  report: TriageReport;
  dict: Dictionary;
  onClose: () => void;
  onSave: (patch: {
    level: Priority["level"];
    locationText: string;
    peopleCount: number | null;
    coordinates: Coordinates | null;
    notes: string;
  }) => void;
}

function parseCoordPair(
  latStr: string,
  lngStr: string,
): { status: "empty" | "valid" | "invalid"; coords: Coordinates | null } {
  const latTrim = latStr.trim();
  const lngTrim = lngStr.trim();
  if (!latTrim && !lngTrim) {
    return { status: "empty", coords: null };
  }
  if (!latTrim || !lngTrim) {
    return { status: "invalid", coords: null };
  }
  const lat = Number(latTrim);
  const lng = Number(lngTrim);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return { status: "invalid", coords: null };
  }
  return { status: "valid", coords: { lat, lng } };
}

export function EditVerifyModal({
  report,
  dict,
  onClose,
  onSave,
}: EditVerifyModalProps) {
  const initialLoc = report.extraction.location?.text ?? "";
  const initialCoords =
    report.verifiedCoordinates ?? matchPresetCoordinates(initialLoc);

  const [level, setLevel] = useState<Priority["level"]>(report.priority.level);
  const [locationText, setLocationText] = useState(initialLoc);
  const [peopleStr, setPeopleStr] = useState(
    report.extraction.people_count ? String(report.extraction.people_count.value) : "",
  );
  const [latStr, setLatStr] = useState(initialCoords ? String(initialCoords.lat) : "");
  const [lngStr, setLngStr] = useState(initialCoords ? String(initialCoords.lng) : "");
  const [notes, setNotes] = useState(report.operatorNotes ?? report.priority.reason);
  const [coordError, setCoordError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const matchedPreset = VERIFIED_SECTOR_PRESETS.find(
    (p) =>
      p.label.toLowerCase() === locationText.trim().toLowerCase() &&
      latStr.trim() === String(p.coords.lat) &&
      lngStr.trim() === String(p.coords.lng),
  );

  const coordCheck = parseCoordPair(latStr, lngStr);
  const presetFallback = locationText.trim()
    ? matchPresetCoordinates(locationText)
    : null;

  const handlePresetChange = (label: string) => {
    const preset = VERIFIED_SECTOR_PRESETS.find((p) => p.label === label);
    if (!preset) return;
    setLocationText(preset.label);
    setLatStr(String(preset.coords.lat));
    setLngStr(String(preset.coords.lng));
    setCoordError(null);
  };

  const handleClearCoords = () => {
    setLatStr("");
    setLngStr("");
    setCoordError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (locationText.trim() && coordCheck.status === "invalid") {
      setCoordError(dict.editModal.coordsInvalid);
      return;
    }

    const parsedPeople = peopleStr.trim() ? Number(peopleStr) : null;
    onSave({
      level,
      locationText,
      peopleCount:
        parsedPeople && Number.isInteger(parsedPeople) && parsedPeople > 0
          ? parsedPeople
          : null,
      coordinates: locationText.trim() ? coordCheck.coords : null,
      notes,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-5 shadow-lg">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
          <h2 id="edit-modal-title" className="text-base font-bold text-[#1E293B]">
            {dict.editModal.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={dict.actions.cancel}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-2 text-[#475569] hover:bg-[#F1F5F9]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="edit-priority"
              className="block text-xs font-semibold text-[#334155]"
            >
              {dict.editModal.priority}
            </label>
            <select
              id="edit-priority"
              value={level}
              onChange={(e) => setLevel(e.target.value as Priority["level"])}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-sm text-[#1E293B]"
            >
              <option value="critical">{dict.priority.critical}</option>
              <option value="high">{dict.priority.high}</option>
              <option value="medium">{dict.priority.medium}</option>
              <option value="low">{dict.priority.low}</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="edit-location"
              className="block text-xs font-semibold text-[#334155]"
            >
              {dict.editModal.location}
            </label>
            <input
              id="edit-location"
              type="text"
              value={locationText}
              onChange={(e) => {
                setLocationText(e.target.value);
                setCoordError(null);
              }}
              placeholder={dict.editModal.locationHelp}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-sm text-[#1E293B]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="edit-preset-coords"
                className="block text-xs font-semibold text-[#334155]"
              >
                {dict.editModal.presetArea}
              </label>
              {(latStr || lngStr) && (
                <button
                  type="button"
                  onClick={handleClearCoords}
                  className="min-h-[32px] text-xs font-semibold text-[#2563EB] hover:underline"
                >
                  {dict.actions.clearCoords}
                </button>
              )}
            </div>
            <select
              id="edit-preset-coords"
              value={matchedPreset?.label ?? ""}
              onChange={(e) => handlePresetChange(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs text-[#1E293B]"
            >
              <option value="">-- {dict.editModal.presetArea} --</option>
              {VERIFIED_SECTOR_PRESETS.map((p) => (
                <option key={p.label} value={p.label}>
                  {p.label} ({p.coords.lat.toFixed(4)}, {p.coords.lng.toFixed(4)})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label
                htmlFor="edit-people"
                className="block text-xs font-semibold text-[#334155]"
              >
                {dict.editModal.peopleCount}
              </label>
              <input
                id="edit-people"
                type="number"
                min={1}
                max={10000}
                value={peopleStr}
                onChange={(e) => setPeopleStr(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-sm text-[#1E293B]"
              />
            </div>
            <div>
              <label
                htmlFor="edit-lat"
                className="block text-xs font-semibold text-[#334155]"
              >
                {dict.editModal.lat}
              </label>
              <input
                id="edit-lat"
                type="text"
                inputMode="decimal"
                placeholder="22.5726"
                value={latStr}
                onChange={(e) => {
                  setLatStr(e.target.value);
                  setCoordError(null);
                }}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-sm text-[#1E293B]"
              />
            </div>
            <div>
              <label
                htmlFor="edit-lng"
                className="block text-xs font-semibold text-[#334155]"
              >
                {dict.editModal.lng}
              </label>
              <input
                id="edit-lng"
                type="text"
                inputMode="decimal"
                placeholder="88.4339"
                value={lngStr}
                onChange={(e) => {
                  setLngStr(e.target.value);
                  setCoordError(null);
                }}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-sm text-[#1E293B]"
              />
            </div>
          </div>

          {/* Live coordinate readiness feedback */}
          <div
            data-testid="edit-coords-feedback"
            role={coordError ? "alert" : "status"}
            className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
              !locationText.trim()
                ? "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]"
                : coordCheck.status === "valid"
                  ? "border-[#86EFAC] bg-[#DCFCE7] text-[#166534]"
                  : coordCheck.status === "invalid" || coordError
                    ? "border-[#E11D48] bg-[#FFE4E6] text-[#9F1239]"
                    : presetFallback
                      ? "border-[#86EFAC] bg-[#DCFCE7] text-[#166534]"
                      : "border-[#FDBA74] bg-[#FFEDD5] text-[#9A3412]"
            }`}
          >
            {!locationText.trim() ? (
              <>
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{dict.editModal.coordsNoLocation}</span>
              </>
            ) : coordCheck.status === "valid" && coordCheck.coords ? (
              <>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {dict.editModal.coordsReady
                    .replace("{lat}", coordCheck.coords.lat.toFixed(4))
                    .replace("{lng}", coordCheck.coords.lng.toFixed(4))}
                </span>
              </>
            ) : coordCheck.status === "invalid" || coordError ? (
              <>
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{coordError ?? dict.editModal.coordsInvalid}</span>
              </>
            ) : presetFallback ? (
              <>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {dict.editModal.coordsPresetMatch
                    .replace("{lat}", presetFallback.lat.toFixed(4))
                    .replace("{lng}", presetFallback.lng.toFixed(4))}
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{dict.editModal.coordsMissing}</span>
              </>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-notes"
              className="block text-xs font-semibold text-[#334155]"
            >
              {dict.editModal.notes}
            </label>
            <textarea
              id="edit-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] p-2.5 text-sm text-[#1E293B]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-4 py-2 text-sm font-semibold text-[#1E293B] hover:bg-[#F1F5F9]"
            >
              {dict.actions.cancel}
            </button>
            <button
              type="submit"
              className="min-h-[44px] rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
            >
              {dict.actions.saveChanges}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
