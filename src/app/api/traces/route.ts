import { NextRequest, NextResponse } from "next/server";
import {
  checkApiRequestSecurity,
  getClientIp,
  withApiSecurityHeaders,
} from "@/lib/apiSecurity";
import { getGeminiModelName, isGeminiConfigured } from "@/lib/gemini";
import { getPromptVersions } from "@/lib/promptLoader";
import { checkRateLimit } from "@/lib/ratelimit";
import { getDiagnosticsSnapshot } from "@/lib/traceStore";

function parseBoundedInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export async function GET(req: NextRequest) {
  try {
    const securityBlock = checkApiRequestSecurity(req);
    if (securityBlock) return securityBlock;

    const ip = getClientIp(req);
    const rate = await checkRateLimit(`traces:${ip}`, 60);
    if (!rate.allowed) {
      return withApiSecurityHeaders(
        NextResponse.json(
          { error: "Rate limit reached." },
          { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
        ),
      );
    }

    const searchParams = req.nextUrl.searchParams;
    const traceLimit = parseBoundedInt(
      searchParams.get("traceLimit") ?? searchParams.get("limit"),
      25,
      1,
      100,
    );
    const logLimit = parseBoundedInt(searchParams.get("logLimit"), 50, 1, 200);

    const snapshot = getDiagnosticsSnapshot({ traceLimit, logLimit });

    return withApiSecurityHeaders(
      NextResponse.json(
        {
          ok: true,
          aiConfigured: isGeminiConfigured(),
          model: getGeminiModelName(),
          prompt_versions: getPromptVersions(),
          traces: snapshot.traces,
          logs: snapshot.logs,
          bufferStats: snapshot.bufferStats,
        },
        { status: 200 },
      ),
    );
  } catch (err) {
    console.error("Traces API error:", err instanceof Error ? err.name : "UnknownError");
    return withApiSecurityHeaders(
      NextResponse.json(
        { error: "Unable to load pipeline traces right now." },
        { status: 500 },
      ),
    );
  }
}
