"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Globe, ShieldCheck, Terminal, Trash2 } from "lucide-react";
import { getDictionary, type Dictionary, type UiLanguage } from "@/lib/i18n";
import type { TriageReport } from "@/lib/schema";
import { useTriageStore, type SupportedLanguage } from "@/store/triageStore";

const LANGUAGE_OPTIONS: ReadonlyArray<{
  code: SupportedLanguage;
  fallbackLabel: string;
}> = [
  { code: "en", fallbackLabel: "English (EN)" },
  { code: "hi", fallbackLabel: "हिंदी (HI)" },
  { code: "bn", fallbackLabel: "বাংলা (BN)" },
  { code: "ta", fallbackLabel: "தமிழ் (TA)" },
  { code: "te", fallbackLabel: "తెలుగు (TE)" },
  { code: "mr", fallbackLabel: "मराठी (MR)" },
];

interface HeaderBarProps {
  dict?: Dictionary;
  language?: SupportedLanguage;
  onLanguageChange?: (lang: SupportedLanguage) => void;
  reports?: TriageReport[];
  onClearAll?: () => void;
}

export function HeaderBar({
  dict: dictProp,
  language: languageProp,
  onLanguageChange,
  reports: reportsProp,
  onClearAll,
}: HeaderBarProps) {
  const storeLanguage = useTriageStore((s) => s.language);
  const storeSetLanguage = useTriageStore((s) => s.setLanguage);
  const storeReports = useTriageStore((s) => s.reports);
  const storeClearAll = useTriageStore((s) => s.clearAll);

  const language = languageProp ?? storeLanguage;
  const setLanguage = onLanguageChange ?? storeSetLanguage;
  const reports = reportsProp ?? storeReports;
  const clearAll = onClearAll ?? storeClearAll;
  const dict = dictProp ?? getDictionary(language as UiLanguage);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = language;
    }
  }, [language]);

  const injectionCount = reports.filter((r) =>
    r.securityEvents.some((e) => e.type === "injection_attempt"),
  ).length;
  const xssCount = reports.filter((r) =>
    r.securityEvents.some((e) => e.type === "html_or_script"),
  ).length;
  const piiCount = reports.filter((r) => r.hasPii).length;
  const hallucinationBlocked = reports.reduce(
    (sum, r) => sum + r.hallucinationBlockedCount,
    0,
  );

  const langDict = dict.languages as Record<string, string>;

  return (
    <header className="border-b border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-[#1E293B] sm:text-xl">
            {dict.appTitle}
          </h1>
          <p className="text-xs text-[#475569]">{dict.appSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Security event counters in header */}
          <div
            aria-label="Security event counters"
            className="flex flex-wrap items-center gap-1.5 text-xs"
          >
            <span className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 font-medium text-[#1E293B]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>
                {dict.alerts.headerInjection}: {injectionCount}
              </span>
            </span>
            <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 font-medium text-[#1E293B]">
              {dict.alerts.headerXss}: {xssCount}
            </span>
            <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 font-medium text-[#1E293B]">
              {dict.alerts.headerPii}: {piiCount}
            </span>
            <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 font-medium text-[#1E293B]">
              {dict.alerts.headerBlocked}: {hallucinationBlocked}
            </span>
          </div>

          {/* Judge Backend Terminal one-click link */}
          <Link
            href="/terminal"
            data-testid="judge-terminal-button"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            <Terminal className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
            <span>Judge Backend Terminal</span>
          </Link>

          {/* Accessible <select> Language Dropdown */}
          <div className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1">
            <Globe className="h-3.5 w-3.5 shrink-0 text-[#475569]" aria-hidden="true" />
            <label htmlFor="header-language-select" className="sr-only">
              Language
            </label>
            <select
              id="header-language-select"
              data-testid="language-select"
              aria-label="Language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
              className="min-h-[36px] bg-transparent pr-1 text-xs font-semibold text-[#1E293B] focus:outline-none"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {langDict[opt.code] ?? opt.fallbackLabel}
                </option>
              ))}
            </select>
          </div>

          {/* Clear all session data */}
          <button
            type="button"
            onClick={clearAll}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#1E293B] hover:bg-[#F1F5F9]"
          >
            <Trash2 className="h-3.5 w-3.5 text-[#991B1B]" aria-hidden="true" />
            <span>{dict.actions.clearAll}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
