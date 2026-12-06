"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  FileCheck2,
  LayoutDashboard,
  Megaphone,
  Monitor,
  Radio,
  Terminal,
} from "lucide-react";
import type { Dictionary } from "@/lib/i18n";

interface ControlRoomNavProps {
  dict?: Dictionary;
  className?: string;
}

interface NavItem {
  href: string;
  key: "main" | "wall" | "sensors" | "audit" | "comms" | "alerts" | "terminal";
  fallbackLabel: string;
  Icon: typeof LayoutDashboard;
}

const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", key: "main", fallbackLabel: "Triage Queue", Icon: LayoutDashboard },
  { href: "/wall", key: "wall", fallbackLabel: "Video Wall", Icon: Monitor },
  { href: "/sensors", key: "sensors", fallbackLabel: "Sensors", Icon: Activity },
  { href: "/audit", key: "audit", fallbackLabel: "Audit Trail", Icon: FileCheck2 },
  { href: "/comms", key: "comms", fallbackLabel: "Comms & Agency", Icon: Radio },
  { href: "/alerts", key: "alerts", fallbackLabel: "Public Alerts", Icon: Megaphone },
  { href: "/terminal", key: "terminal", fallbackLabel: "Judge Terminal", Icon: Terminal },
];

export function ControlRoomNav({ dict, className = "" }: ControlRoomNavProps) {
  const pathname = usePathname() || "/";
  const navDict = (dict as unknown as { nav?: Record<string, string> } | undefined)?.nav;

  return (
    <nav
      aria-label="Control room navigation"
      data-testid="control-room-nav"
      className={`border-b border-[#E2E8F0] bg-[#FFFFFF] px-4 ${className}`}
    >
      <div className="mx-auto flex max-w-[1440px] items-center gap-1 overflow-x-auto py-1.5">
        {NAV_ITEMS.map(({ href, key, fallbackLabel, Icon }) => {
          const isActive = href === "/" ? pathname === "/" : pathname.startsWith(href);
          const label = navDict?.[key] ?? fallbackLabel;
          return (
            <Link
              key={href}
              href={href}
              aria-current={isActive ? "page" : undefined}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                isActive
                  ? "bg-[#2563EB] text-white"
                  : "text-[#1E293B] hover:bg-[#F1F5F9]"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
