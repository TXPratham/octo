"use client";

import { AlertCircle, ShieldAlert } from "lucide-react";
import type { Dictionary } from "@/lib/i18n";

interface DisclaimerBannerProps {
  dict: Dictionary;
  aiUnavailable: boolean;
  rateLimitError: string | null;
  onDismissRateLimit: () => void;
  apiError: string | null;
  onDismissApiError: () => void;
}

export function DisclaimerBanner({
  dict,
  aiUnavailable,
  rateLimitError,
  onDismissRateLimit,
  apiError,
  onDismissApiError,
}: DisclaimerBannerProps) {
  return (
    <div className="w-full">
      {/* Non-dismissible safety disclaimer required on every screen */}
      <div
        role="region"
        aria-label="Safety disclaimer"
        className="w-full border-b border-[#FCD34D] bg-[#FEF3C7] px-4 py-2 text-sm font-medium text-[#92400E]"
      >
        <div className="mx-auto flex max-w-[1440px] items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{dict.disclaimer}</p>
        </div>
      </div>

      {aiUnavailable && (
        <div
          role="status"
          className="w-full border-b border-[#FDBA74] bg-[#FFEDD5] px-4 py-2 text-sm font-medium text-[#9A3412]"
        >
          <div className="mx-auto flex max-w-[1440px] items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{dict.alerts.aiUnavailable}</p>
          </div>
        </div>
      )}

      {rateLimitError && (
        <div
          role="alert"
          className="w-full border-b border-[#E11D48] bg-[#FFE4E6] px-4 py-2 text-sm font-medium text-[#9F1239]"
        >
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
            <p>{rateLimitError}</p>
            <button
              type="button"
              onClick={onDismissRateLimit}
              className="min-h-[44px] rounded px-3 py-1 text-xs font-semibold underline hover:bg-[#FECDD3]"
            >
              {dict.actions.dismiss}
            </button>
          </div>
        </div>
      )}

      {apiError && (
        <div
          role="alert"
          data-testid="api-error-banner"
          className="w-full border-b border-[#E11D48] bg-[#FFE4E6] px-4 py-2 text-sm font-medium text-[#9F1239]"
        >
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <p>{apiError}</p>
            </div>
            <button
              type="button"
              onClick={onDismissApiError}
              className="min-h-[44px] rounded px-3 py-1 text-xs font-semibold underline hover:bg-[#FECDD3]"
            >
              {dict.actions.dismiss}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
