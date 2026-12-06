import { NextRequest, NextResponse } from "next/server";
import { runTriagePipeline } from "@/agents/pipeline";
import {
  checkApiRequestSecurity,
  getClientIp,
  withApiSecurityHeaders,
} from "@/lib/apiSecurity";
import { checkRateLimit } from "@/lib/ratelimit";
import { TriageBatchRequestSchema } from "@/lib/schema";

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(req: NextRequest) {
  try {
    const securityBlock = checkApiRequestSecurity(req);
    if (securityBlock) return securityBlock;

    const contentLength = req.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
      return withApiSecurityHeaders(
        NextResponse.json(
          { error: "Request body exceeds 256KB limit." },
          { status: 413 },
        ),
      );
    }

    const ip = getClientIp(req);
    const rate = await checkRateLimit(ip);
    if (!rate.allowed) {
      return withApiSecurityHeaders(
        NextResponse.json(
          {
            error: `Rate limit reached. Please retry in ${rate.retryAfterSeconds} seconds.`,
            retryAfterSeconds: rate.retryAfterSeconds,
          },
          {
            status: 429,
            headers: { "Retry-After": String(rate.retryAfterSeconds) },
          },
        ),
      );
    }

    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return withApiSecurityHeaders(
        NextResponse.json(
          { error: "Request body exceeds 256KB limit." },
          { status: 413 },
        ),
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      return withApiSecurityHeaders(
        NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 }),
      );
    }

    const parsed = TriageBatchRequestSchema.safeParse(json);
    if (!parsed.success) {
      return withApiSecurityHeaders(
        NextResponse.json(
          {
            error: "Invalid triage request payload.",
            details: parsed.error.issues[0]?.message ?? "Validation failed",
          },
          { status: 400 },
        ),
      );
    }

    const result = await runTriagePipeline(
      parsed.data.messages,
      parsed.data.existingReports ?? [],
    );

    return withApiSecurityHeaders(NextResponse.json(result, { status: 200 }));
  } catch (err) {
    // Log only non-PII generic error category
    console.error("Triage API error:", err instanceof Error ? err.name : "UnknownError");
    return withApiSecurityHeaders(
      NextResponse.json(
        { error: "Unable to process triage request right now." },
        { status: 500 },
      ),
    );
  }
}
