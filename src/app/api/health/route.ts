import { NextRequest, NextResponse } from "next/server";
import {
  checkApiRequestSecurity,
  getClientIp,
  withApiSecurityHeaders,
} from "@/lib/apiSecurity";
import { getGeminiModelName, isGeminiConfigured } from "@/lib/gemini";
import { getPromptVersions } from "@/lib/promptLoader";
import { checkRateLimit } from "@/lib/ratelimit";

export async function GET(req: NextRequest) {
  const securityBlock = checkApiRequestSecurity(req);
  if (securityBlock) return securityBlock;

  const ip = getClientIp(req);
  const rate = await checkRateLimit(`health:${ip}`, 60);
  if (!rate.allowed) {
    return withApiSecurityHeaders(
      NextResponse.json(
        { error: "Rate limit reached." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
      ),
    );
  }

  return withApiSecurityHeaders(
    NextResponse.json({
      ok: true,
      aiConfigured: isGeminiConfigured(),
      model: getGeminiModelName(),
      prompt_versions: getPromptVersions(),
    }),
  );
}
