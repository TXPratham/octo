import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX || 30);

// In-memory sliding window store (used when Upstash env vars are absent)
const memoryBuckets = new Map<string, number[]>();

let upstashLimiter: Ratelimit | null = null;
function getUpstashLimiter(): Ratelimit | null {
  if (upstashLimiter) return upstashLimiter;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  upstashLimiter = new Ratelimit({
    redis: new Redis({ url, token }),
    limiter: Ratelimit.slidingWindow(DEFAULT_MAX_REQUESTS, "60 s"),
    analytics: false,
  });
  return upstashLimiter;
}

export function resetInMemoryRateLimit(): void {
  memoryBuckets.clear();
}

export async function checkRateLimit(
  identifier: string,
  maxRequests: number = Number(process.env.RATE_LIMIT_MAX || DEFAULT_MAX_REQUESTS),
): Promise<RateLimitDecision> {
  const upstash = getUpstashLimiter();
  if (upstash) {
    try {
      const res = await upstash.limit(identifier);
      const retryAfterSeconds = res.success
        ? 0
        : Math.max(1, Math.ceil((res.reset - Date.now()) / 1000));
      return {
        allowed: res.success,
        remaining: res.remaining,
        retryAfterSeconds,
      };
    } catch {
      // Fall back to in-memory if Redis fails
    }
  }

  const now = Date.now();
  const windowStart = now - WINDOW_MS;
  const timestamps = (memoryBuckets.get(identifier) ?? []).filter((ts) => ts > windowStart);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    memoryBuckets.set(identifier, timestamps);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  timestamps.push(now);
  memoryBuckets.set(identifier, timestamps);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - timestamps.length),
    retryAfterSeconds: 0,
  };
}
