"use client";

import { useEffect, useMemo } from "react";
import { ControlRoomNav } from "@/components/ControlRoomNav";
import { DisclaimerBanner } from "@/components/DisclaimerBanner";
import { HeaderBar } from "@/components/HeaderBar";
import { HealthStrip } from "@/components/HealthStrip";
import { getDictionary } from "@/lib/i18n";
import { useTriageStore } from "@/store/triageStore";

interface ControlRoomPageShellProps {
  title: string;
  subtitle: string;
  badge?: string;
  children: React.ReactNode;
}

export function ControlRoomPageShell({
  title,
  subtitle,
  badge,
  children,
}: ControlRoomPageShellProps) {
  const {
    reports,
    language,
    aiUnavailable,
    rateLimitError,
    apiError,
    setLanguage,
    setRateLimitError,
    setApiError,
    clearAll,
  } = useTriageStore();

  const dict = useMemo(() => getDictionary(language), [language]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#1E293B]">
      <DisclaimerBanner
        dict={dict}
        aiUnavailable={aiUnavailable}
        rateLimitError={rateLimitError}
        onDismissRateLimit={() => setRateLimitError(null)}
        apiError={apiError}
        onDismissApiError={() => setApiError(null)}
      />

      <HeaderBar
        dict={dict}
        language={language}
        onLanguageChange={setLanguage}
        reports={reports}
        onClearAll={clearAll}
      />

      <ControlRoomNav dict={dict} />
      <HealthStrip dict={dict} />

      <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight text-[#1E293B]">
                {title}
              </h2>
              {badge && (
                <span className="rounded-full border border-[#C7D2FE] bg-[#E0E7FF] px-2.5 py-0.5 text-xs font-bold text-[#3730A3]">
                  {badge}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-[#475569]">{subtitle}</p>
          </div>
        </div>

        {children}
      </main>
    </div>
  );
}
