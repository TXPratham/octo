import { NextRequest, NextResponse } from "next/server";
import {
  checkApiRequestSecurity,
  getClientIp,
  withApiSecurityHeaders,
} from "@/lib/apiSecurity";
import { runEvaluation } from "@/lib/evalRunner";
import { checkRateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const securityBlock = checkApiRequestSecurity(req);
  if (securityBlock) return securityBlock;

  const ip = getClientIp(req);
  const rate = await checkRateLimit(`eval:${ip}`, 10);
  if (!rate.allowed) {
    return withApiSecurityHeaders(
      NextResponse.json(
        { error: "Rate limit reached for eval endpoint." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
      ),
    );
  }

  try {
    // Run deterministic pipeline eval (uses Gemini only when explicitly opted-in via CLI)
    const report = await runEvaluation({ useAi: false });
    return withApiSecurityHeaders(NextResponse.json(report, { status: 200 }));
  } catch (err) {
    console.error("Eval API error:", err instanceof Error ? err.name : "UnknownError");
    return withApiSecurityHeaders(
      NextResponse.json(
        { error: "Unable to run evaluation report." },
        { status: 500 },
      ),
    );
  }
}
