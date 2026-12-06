"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  FastForward,
  Mic,
  MicOff,
  Pause,
  Play,
  Send,
  Square,
  Upload,
} from "lucide-react";
import {
  SIMULATE_NIGHT_STREAM,
  getSimulateEventReceivedAt,
  type SimulateChannel,
} from "@/lib/demoData";
import type { Dictionary } from "@/lib/i18n";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface TriageSubmitItem {
  id?: string;
  text: string;
  receivedAt?: string;
  channel?: SimulateChannel;
}

interface IntakePanelProps {
  dict: Dictionary;
  isSubmitting: boolean;
  onSubmitMessages: (messages: TriageSubmitItem[]) => Promise<boolean>;
}

function isValidIsoUtc(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 20 || value.length > 35) {
    return false;
  }
  return value.includes("T") && value.endsWith("Z") && Number.isFinite(Date.parse(value));
}

const CHANNEL_BADGE_STYLES: Record<SimulateChannel, string> = {
  WhatsApp: "border-[#86EFAC] bg-[#DCFCE7] text-[#166534]",
  SMS: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
  Helpline: "border-[#FDBA74] bg-[#FFEDD5] text-[#9A3412]",
  Social: "border-[#C7D2FE] bg-[#E0E7FF] text-[#3730A3]",
};

export function IntakePanel({
  dict,
  isSubmitting,
  onSubmitMessages,
}: IntakePanelProps) {
  const [singleText, setSingleText] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);
  const [voiceLang, setVoiceLang] = useState<"en-IN" | "hi-IN" | "bn-IN">("hi-IN");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  // Simulation controls
  const [simulating, setSimulating] = useState(false);
  const [simPaused, setSimPaused] = useState(false);
  const [simSpeed, setSimSpeed] = useState<"1x" | "fast">("1x");
  const [simProgress, setSimProgress] = useState(0);
  const [simClock, setSimClock] = useState<string | null>(null);
  const [simChannel, setSimChannel] = useState<SimulateChannel | null>(null);

  const speechSupported = useSyncExternalStore(
    () => () => {},
    () => {
      const win = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
    },
    () => false,
  );

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const simTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const simActiveRef = useRef(false);
  const simPausedRef = useRef(false);
  const simSpeedRef = useRef<"1x" | "fast">("1x");
  const simIdxRef = useRef(0);
  const simAnchorMsRef = useRef(0);

  useEffect(() => {
    simSpeedRef.current = simSpeed;
  }, [simSpeed]);

  useEffect(() => {
    return () => {
      simActiveRef.current = false;
      simPausedRef.current = false;
      if (simTimerRef.current) clearTimeout(simTimerRef.current);
      recognitionRef.current?.stop();
    };
  }, []);

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = singleText.trim();
    if (!trimmed) return;
    const ok = await onSubmitMessages([{ text: trimmed }]);
    if (ok) {
      setSingleText("");
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkNotice(null);
    const rawLines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (rawLines.length === 0) return;

    if (rawLines.length > 200) {
      setBulkNotice(
        dict.intake.bulkTruncated
          .replace("{shown}", "200")
          .replace("{total}", String(rawLines.length)),
      );
    }

    const lines = rawLines.slice(0, 200);
    const messages: TriageSubmitItem[] = [];

    for (const line of lines) {
      if (line.startsWith("{")) {
        try {
          const obj = JSON.parse(line) as {
            id?: unknown;
            message?: unknown;
            text?: unknown;
            receivedAt?: unknown;
          };
          const rawText =
            typeof obj.message === "string"
              ? obj.message
              : typeof obj.text === "string"
                ? obj.text
                : "";
          const trimmedText = rawText.trim();
          if (trimmedText) {
            const validId =
              typeof obj.id === "string" && obj.id.trim().length > 0 && obj.id.trim().length <= 80
                ? obj.id.trim()
                : undefined;
            const validReceivedAt = isValidIsoUtc(obj.receivedAt)
              ? obj.receivedAt
              : undefined;
            messages.push({
              id: validId,
              text: trimmedText,
              receivedAt: validReceivedAt,
            });
            continue;
          }
        } catch {
          // treat invalid JSON line as plain text
        }
      }
      messages.push({ text: line });
    }

    if (messages.length === 0) {
      setBulkNotice(dict.intake.bulkEmptyFile);
      return;
    }

    const ok = await onSubmitMessages(messages);
    if (ok) {
      setBulkText("");
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBulkNotice(null);
    const content = await file.text();
    e.target.value = "";

    const nonEmptyLines = content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (nonEmptyLines.length === 0) {
      setBulkNotice(dict.intake.bulkEmptyFile);
      setBulkText("");
      return;
    }

    if (nonEmptyLines.length > 200) {
      setBulkNotice(
        dict.intake.bulkTruncated
          .replace("{shown}", "200")
          .replace("{total}", String(nonEmptyLines.length)),
      );
    }

    setBulkText(content);
  };

  const toggleVoice = () => {
    setVoiceError(null);
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceError(dict.intake.voiceError);
      return;
    }

    const rec = new Ctor();
    rec.lang = voiceLang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? "";
      if (transcript) {
        setSingleText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => {
      setListening(false);
      setVoiceError(dict.intake.voiceError);
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    try {
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceError(dict.intake.voiceError);
    }
  };

  const stopSimulation = () => {
    simActiveRef.current = false;
    simPausedRef.current = false;
    if (simTimerRef.current) {
      clearTimeout(simTimerRef.current);
      simTimerRef.current = null;
    }
    setSimulating(false);
    setSimPaused(false);
  };

  const runSimulationStep = async () => {
    if (!simActiveRef.current || simPausedRef.current) return;
    if (simIdxRef.current >= SIMULATE_NIGHT_STREAM.length) {
      stopSimulation();
      return;
    }

    const ev = SIMULATE_NIGHT_STREAM[simIdxRef.current];
    simIdxRef.current += 1;
    setSimProgress(simIdxRef.current);
    setSimClock(ev.offsetLabel);
    setSimChannel(ev.channel);

    const ok = await onSubmitMessages([
      {
        id: ev.id,
        text: ev.text,
        receivedAt: getSimulateEventReceivedAt(ev, simAnchorMsRef.current),
        channel: ev.channel,
      },
    ]);

    if (!ok) {
      // Pause on API error or rate limit so user can inspect the alert banner and resume/stop
      simPausedRef.current = true;
      setSimPaused(true);
      return;
    }

    if (
      simActiveRef.current &&
      !simPausedRef.current &&
      simIdxRef.current < SIMULATE_NIGHT_STREAM.length
    ) {
      const delay =
        simSpeedRef.current === "fast"
          ? Math.max(120, Math.round(ev.delayMs / 4))
          : ev.delayMs;
      simTimerRef.current = setTimeout(() => {
        void runSimulationStep();
      }, delay);
    } else if (simIdxRef.current >= SIMULATE_NIGHT_STREAM.length) {
      stopSimulation();
    }
  };

  const startSimulateNight = async () => {
    if (simulating) {
      stopSimulation();
      return;
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    simAnchorMsRef.current = Date.now() - 120 * 60_000;
    simIdxRef.current = 0;
    simPausedRef.current = false;
    simActiveRef.current = true;
    setSimulating(true);
    setSimPaused(false);
    setSimProgress(0);
    setSimClock(SIMULATE_NIGHT_STREAM[0]?.offsetLabel ?? null);
    setSimChannel(SIMULATE_NIGHT_STREAM[0]?.channel ?? null);

    if (reducedMotion) {
      // Under prefers-reduced-motion, process batch at once without staggered animation
      const ok = await onSubmitMessages(
        SIMULATE_NIGHT_STREAM.map((ev) => ({
          id: ev.id,
          text: ev.text,
          receivedAt: getSimulateEventReceivedAt(ev, simAnchorMsRef.current),
          channel: ev.channel,
        })),
      );
      if (ok) {
        const lastEv = SIMULATE_NIGHT_STREAM[SIMULATE_NIGHT_STREAM.length - 1];
        setSimProgress(SIMULATE_NIGHT_STREAM.length);
        setSimClock(lastEv?.offsetLabel ?? null);
        setSimChannel(lastEv?.channel ?? null);
      }
      stopSimulation();
      return;
    }

    await runSimulationStep();
  };

  const togglePauseSimulation = () => {
    if (!simulating) return;
    if (simPaused) {
      simPausedRef.current = false;
      setSimPaused(false);
      void runSimulationStep();
    } else {
      simPausedRef.current = true;
      setSimPaused(true);
      if (simTimerRef.current) {
        clearTimeout(simTimerRef.current);
        simTimerRef.current = null;
      }
    }
  };

  return (
    <section
      aria-label={dict.intake.title}
      className="flex flex-col gap-4 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 shadow-xs"
    >
      <h2 className="text-base font-bold text-[#1E293B]">{dict.intake.title}</h2>

      {/* Single message form */}
      <form onSubmit={handleSingleSubmit} className="flex flex-col gap-2">
        <label
          htmlFor="single-message-input"
          className="text-xs font-semibold text-[#334155]"
        >
          {dict.intake.singleLabel}
        </label>
        <textarea
          id="single-message-input"
          rows={3}
          maxLength={1000}
          value={singleText}
          onChange={(e) => setSingleText(e.target.value)}
          placeholder={dict.intake.singlePlaceholder}
          className="w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] p-2.5 text-sm text-[#1E293B] placeholder:text-[#64748B]"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={isSubmitting || !singleText.trim()}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{dict.actions.submit}</span>
          </button>

          {speechSupported && (
            <div className="flex items-center gap-1">
              <label htmlFor="voice-lang-select" className="sr-only">
                {dict.intake.voiceLang}
              </label>
              <select
                id="voice-lang-select"
                value={voiceLang}
                disabled={listening}
                onChange={(e) =>
                  setVoiceLang(e.target.value as "en-IN" | "hi-IN" | "bn-IN")
                }
                className="min-h-[44px] rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2 text-xs font-medium text-[#1E293B] disabled:opacity-60"
              >
                <option value="hi-IN">HI</option>
                <option value="bn-IN">BN</option>
                <option value="en-IN">EN</option>
              </select>
              <button
                type="button"
                onClick={toggleVoice}
                aria-pressed={listening}
                aria-label={listening ? dict.actions.stopVoice : dict.actions.startVoice}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border px-2.5 text-xs font-semibold ${
                  listening
                    ? "border-[#E11D48] bg-[#FFE4E6] text-[#9F1239]"
                    : "border-[#CBD5E1] bg-[#F8FAFC] text-[#1E293B] hover:bg-[#E2E8F0]"
                }`}
              >
                {listening ? (
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Mic className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          )}
        </div>

        {voiceError && (
          <p role="alert" className="text-xs font-medium text-[#9F1239]">
            {voiceError}
          </p>
        )}
      </form>

      {/* Simulate Night Replay */}
      <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#334155]">
            {dict.intake.simSpeed}
          </span>
          <div
            role="group"
            aria-label={dict.intake.simSpeed}
            className="inline-flex rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] p-0.5"
          >
            <button
              type="button"
              onClick={() => setSimSpeed("1x")}
              aria-pressed={simSpeed === "1x"}
              className={`min-h-[44px] rounded-md px-3 text-xs font-semibold ${
                simSpeed === "1x"
                  ? "bg-[#2563EB] text-white"
                  : "text-[#1E293B] hover:bg-[#F1F5F9]"
              }`}
            >
              {dict.intake.simSpeedNormal}
            </button>
            <button
              type="button"
              onClick={() => setSimSpeed("fast")}
              aria-pressed={simSpeed === "fast"}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-md px-3 text-xs font-semibold ${
                simSpeed === "fast"
                  ? "bg-[#2563EB] text-white"
                  : "text-[#1E293B] hover:bg-[#F1F5F9]"
              }`}
            >
              <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{dict.intake.simSpeedFast}</span>
            </button>
          </div>
        </div>

        {!simulating ? (
          <button
            type="button"
            onClick={startSimulateNight}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#2563EB] bg-[#EFF6FF] px-3 py-2 text-sm font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>{dict.actions.simulateNight}</span>
          </button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={togglePauseSimulation}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0]"
            >
              {simPaused ? (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{dict.actions.resumeSimulation}</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{dict.actions.pauseSimulation}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={stopSimulation}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#991B1B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#7F1D1D]"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{dict.actions.stopSimulation}</span>
            </button>
          </div>
        )}

        {(simulating || simProgress > 0) && (
          <div
            data-testid="sim-status-bar"
            className="space-y-1.5 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] p-2 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-semibold text-[#1E293B]">
                {dict.intake.simClock}: {simClock ?? "--:--"}
                {simPaused ? ` (${dict.intake.simPaused})` : ""}
              </span>
              <span className="font-semibold text-[#475569]">
                {simProgress}/{SIMULATE_NIGHT_STREAM.length}
              </span>
            </div>
            {simChannel && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-[#475569]">
                  {dict.intake.simChannel}:
                </span>
                <span
                  data-testid="sim-channel-badge"
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${CHANNEL_BADGE_STYLES[simChannel]}`}
                >
                  {simChannel}
                </span>
              </div>
            )}
            <div
              role="progressbar"
              aria-label={dict.actions.simulateNight}
              aria-valuenow={simProgress}
              aria-valuemin={0}
              aria-valuemax={SIMULATE_NIGHT_STREAM.length}
              className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]"
            >
              <div
                className="h-full bg-[#2563EB]"
                style={{
                  width: `${Math.round(
                    (simProgress / SIMULATE_NIGHT_STREAM.length) * 100,
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        <p className="text-xs text-[#475569]">{dict.intake.simulateHint}</p>
      </div>

      {/* Bulk intake */}
      <form
        onSubmit={handleBulkSubmit}
        className="flex flex-col gap-2 border-t border-[#E2E8F0] pt-3"
      >
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="bulk-message-input"
            className="text-xs font-semibold text-[#334155]"
          >
            {dict.intake.bulkLabel}
          </label>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0]">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{dict.intake.uploadFile}</span>
            <input
              type="file"
              accept=".txt,.jsonl"
              onChange={handleFileUpload}
              className="sr-only"
            />
          </label>
        </div>

        <textarea
          id="bulk-message-input"
          rows={3}
          value={bulkText}
          onChange={(e) => {
            setBulkText(e.target.value);
            if (bulkNotice) setBulkNotice(null);
          }}
          placeholder={dict.intake.bulkPlaceholder}
          className="w-full rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] p-2.5 text-xs text-[#1E293B] placeholder:text-[#64748B]"
        />

        {bulkNotice && (
          <p role="status" className="text-xs font-medium text-[#9A3412]">
            {bulkNotice}
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting || !bulkText.trim()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#E2E8F0] disabled:opacity-50"
        >
          {dict.actions.bulkSubmit}
        </button>
      </form>
    </section>
  );
}
