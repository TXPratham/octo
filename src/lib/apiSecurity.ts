import { NextRequest, NextResponse } from "next/server";

/**
 * Applies strict non-caching and security headers to every API response so
 * citizen reports, masked PII, and health metadata are never cached by proxies/browsers.
 */
export function withApiSecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.headers.set("Pragma", "no-cache");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

/**
 * Enforces same-origin on browser POST requests (blocks cross-origin CSRF calls)
 * and optionally enforces a bearer/API secret if TRIAGE_API_SECRET is configured.
 */
export function checkApiRequestSecurity(req: NextRequest): NextResponse | null {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");

  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        return withApiSecurityHeaders(
          NextResponse.json(
            { error: "Cross-origin API requests are forbidden." },
            { status: 403 },
          ),
        );
      }
    } catch {
      return withApiSecurityHeaders(
        NextResponse.json({ error: "Invalid Origin header." }, { status: 403 }),
      );
    }
  }

  const requiredSecret = process.env.TRIAGE_API_SECRET?.trim();
  if (requiredSecret) {
    const provided = req.headers.get("x-api-secret") || "";
    if (provided !== requiredSecret) {
      return withApiSecurityHeaders(
        NextResponse.json({ error: "Unauthorized." }, { status: 401 }),
      );
    }
  }

  if (req.method === "POST") {
    const ct = req.headers.get("content-type") || "";
    if (!ct.toLowerCase().includes("application/json")) {
      return withApiSecurityHeaders(
        NextResponse.json(
          { error: "Content-Type must be application/json." },
          { status: 415 },
        ),
      );
    }
  }

  return null;
}

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip") || "127.0.0.1";
}
