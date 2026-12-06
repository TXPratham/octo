import { containsUnmaskedPii, maskPii } from "@/lib/pii";
import type { OperatorRole } from "@/lib/schema";

export const MAX_TRACES = 100;
export const MAX_DIAGNOSTIC_LOGS = 200;

export type TraceAgentName =
  | "extractor"
  | "prioritizer"
  | "deduper"
  | "planner"
  | "auditor";

export interface PipelineTraceStep {
  agent: TraceAgentName;
  promptVersion: string;
  status: "ok" | "fallback" | "flagged" | "skipped";
  fallbackUsed: boolean;
  durationMs: number;
  output: unknown;
}

export interface PipelineTraceInputMeta {
  length: number;
  sha256_prefix: string;
  hasPii: boolean;
  piiTypes: string[];
  truncated: boolean;
  maskedPreview: string;
}

export interface PipelineTrace {
  traceId: string;
  batchTraceId: string;
  reportId: string;
  timestamp: string;
  model: string;
  promptVersions: Record<string, string>;
  fallbackUsed: boolean;
  totalDurationMs: number;
  inputMeta: PipelineTraceInputMeta;
  steps: PipelineTraceStep[];
}

export interface DiagnosticLogEntry {
  id: string;
  timestamp: string;
  category: "triage" | "api" | "audit" | "security" | "system";
  level: "info" | "warn" | "error";
  route?: string;
  actorRole?: OperatorRole;
  message: string;
  metadata?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN =
  /^(original[-_]?text|raw[-_]?text|.*api[-_]?key.*|.*secret.*|.*token.*|.*password.*|authorization|.*cookie.*)$/i;

function scrubString(value: string): string {
  const masked = maskPii(value).maskedText;
  const noSensitiveWord = masked.replace(
    /original[-_]?text|raw[-_]?text|GEMINI_API_KEY/gi,
    "[REDACTED_KEY]",
  );
  if (containsUnmaskedPii(noSensitiveWord)) {
    return "[REDACTED_PII]";
  }
  return noSensitiveWord;
}

export function scrubTraceValue(value: unknown, depth: number = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubTraceValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        continue;
      }
      out[k] = scrubTraceValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

interface TraceStoreState {
  traces: PipelineTrace[];
  diagnosticLogs: DiagnosticLogEntry[];
  seq: number;
}

const GLOBAL_STORE_KEY = "__disasterTriageTraceStore";

function getStore(): TraceStoreState {
  const g = globalThis as Record<string, unknown>;
  const existing = g[GLOBAL_STORE_KEY] as TraceStoreState | undefined;
  if (existing && Array.isArray(existing.traces) && Array.isArray(existing.diagnosticLogs)) {
    return existing;
  }
  const fresh: TraceStoreState = {
    traces: [],
    diagnosticLogs: [],
    seq: 0,
  };
  g[GLOBAL_STORE_KEY] = fresh;
  return fresh;
}

export function recordPipelineTrace(trace: PipelineTrace): PipelineTrace {
  const store = getStore();
  const sanitizedTrace = scrubTraceValue({
    ...trace,
    inputMeta: {
      ...trace.inputMeta,
      maskedPreview: scrubString(trace.inputMeta.maskedPreview).slice(0, 140),
    },
  }) as PipelineTrace;

  store.traces.unshift(sanitizedTrace);
  if (store.traces.length > MAX_TRACES) {
    store.traces.length = MAX_TRACES;
  }
  return sanitizedTrace;
}

export function getRecentTraces(limit: number = 50): PipelineTrace[] {
  const store = getStore();
  const safeLimit = Math.max(1, Math.min(MAX_TRACES, Math.floor(limit)));
  return store.traces.slice(0, safeLimit);
}

export function appendDiagnosticLog(
  entry: Omit<DiagnosticLogEntry, "id" | "timestamp"> & {
    id?: string;
    timestamp?: string;
  },
): DiagnosticLogEntry {
  const store = getStore();
  store.seq += 1;
  const record: DiagnosticLogEntry = {
    id: entry.id ?? `diag_${Date.now().toString(36)}_${store.seq}`,
    timestamp: entry.timestamp ?? new Date().toISOString(),
    category: entry.category,
    level: entry.level,
    ...(entry.route ? { route: scrubString(entry.route) } : {}),
    ...(entry.actorRole ? { actorRole: entry.actorRole } : {}),
    message: scrubString(entry.message).slice(0, 240),
    ...(entry.metadata
      ? {
          metadata: scrubTraceValue(entry.metadata) as Record<string, unknown>,
        }
      : {}),
  };

  store.diagnosticLogs.unshift(record);
  if (store.diagnosticLogs.length > MAX_DIAGNOSTIC_LOGS) {
    store.diagnosticLogs.length = MAX_DIAGNOSTIC_LOGS;
  }
  return record;
}

export function getRecentDiagnosticLogs(limit: number = 80): DiagnosticLogEntry[] {
  const store = getStore();
  const safeLimit = Math.max(1, Math.min(MAX_DIAGNOSTIC_LOGS, Math.floor(limit)));
  return store.diagnosticLogs.slice(0, safeLimit);
}

export function getDiagnosticsSnapshot(options?: {
  traceLimit?: number;
  logLimit?: number;
}): {
  traces: PipelineTrace[];
  logs: DiagnosticLogEntry[];
  bufferStats: {
    traceCount: number;
    maxTraces: number;
    logCount: number;
    maxLogs: number;
  };
} {
  const store = getStore();
  return {
    traces: getRecentTraces(options?.traceLimit ?? 25),
    logs: getRecentDiagnosticLogs(options?.logLimit ?? 50),
    bufferStats: {
      traceCount: store.traces.length,
      maxTraces: MAX_TRACES,
      logCount: store.diagnosticLogs.length,
      maxLogs: MAX_DIAGNOSTIC_LOGS,
    },
  };
}

export function resetTraceStore(): void {
  const store = getStore();
  store.traces = [];
  store.diagnosticLogs = [];
  store.seq = 0;
}
