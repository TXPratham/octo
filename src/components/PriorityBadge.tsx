"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Diamond,
  HelpCircle,
} from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import type { Priority } from "@/lib/schema";

interface PriorityBadgeProps {
  level: Priority["level"];
  dict: Dictionary;
}

const STYLES: Record<
  Priority["level"],
  { bg: string; text: string; border: string }
> = {
  critical: {
    bg: "bg-[#FEE2E2]",
    text: "text-[#991B1B]",
    border: "border-[#FCA5A5]",
  },
  high: {
    bg: "bg-[#FFEDD5]",
    text: "text-[#9A3412]",
    border: "border-[#FDBA74]",
  },
  medium: {
    bg: "bg-[#FEF9C3]",
    text: "text-[#854D0E]",
    border: "border-[#FDE047]",
  },
  low: {
    bg: "bg-[#DCFCE7]",
    text: "text-[#166534]",
    border: "border-[#86EFAC]",
  },
};

export function PriorityBadge({ level, dict }: PriorityBadgeProps) {
  const style = STYLES[level];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${style.bg} ${style.text} ${style.border}`}
    >
      {level === "critical" && (
        <Circle className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      )}
      {level === "high" && (
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {level === "medium" && (
        <Diamond className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {level === "low" && (
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{dict.priority[level]}</span>
    </span>
  );
}

export function NeedsVerificationBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#C7D2FE] bg-[#E0E7FF] px-2.5 py-1 text-xs font-semibold text-[#3730A3]">
      <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
