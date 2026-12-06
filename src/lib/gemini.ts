import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

export class GeminiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiUnavailableError";
  }
}

export class SchemaViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaViolationError";
  }
}

export function getGeminiModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || "gemini-4-hydrogen";
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key.length > 5);
}

/**
 * Converts a Zod v4 schema into a clean JSON Schema compatible with Gemini's responseJsonSchema.
 */
export function zodToGeminiJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const raw = z.toJSONSchema(schema) as Record<string, unknown>;
  return cleanJsonSchemaNode(raw) as Record<string, unknown>;
}

function cleanJsonSchemaNode(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(cleanJsonSchemaNode);
  }
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === "$schema") continue;
      if (k === "const") {
        out.enum = [v];
        continue;
      }
      out[k] = cleanJsonSchemaNode(v);
    }
    return out;
  }
  return node;
}

export interface GeminiStructuredCallParams<T> {
  systemInstruction: string;
  userContent: string;
  schema: z.ZodType<T>;
  timeoutMs?: number;
}

export type GeminiRunnerOverride = <T>(
  params: GeminiStructuredCallParams<T>,
) => Promise<T>;

let runnerOverride: GeminiRunnerOverride | null = null;

export function setGeminiRunnerForTest(fn: GeminiRunnerOverride | null): void {
  runnerOverride = fn;
}

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiUnavailableError("GEMINI_API_KEY is not configured");
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export async function callGeminiStructured<T>(
  params: GeminiStructuredCallParams<T>,
): Promise<T> {
  if (runnerOverride) {
    return runnerOverride(params);
  }

  const client = getClient();
  const model = getGeminiModelName();
  const timeoutMs = params.timeoutMs ?? 25_000;
  const responseJsonSchema = zodToGeminiJsonSchema(params.schema);

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await client.models.generateContent({
        model,
        contents: params.userContent,
        config: {
          systemInstruction: params.systemInstruction,
          temperature: 0,
          responseMimeType: "application/json",
          responseJsonSchema,
          abortSignal: controller.signal,
        },
      });

      const text = response.text;
      if (!text) {
        throw new GeminiUnavailableError("Empty response from Gemini");
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new SchemaViolationError("Gemini returned non-JSON output");
      }

      const validated = params.schema.safeParse(parsed);
      if (!validated.success) {
        throw new SchemaViolationError(
          `Gemini output failed Zod validation: ${validated.error.issues[0]?.message ?? "invalid"}`,
        );
      }

      return validated.data;
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof SchemaViolationError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : "Gemini request failed";
      const isTransient503 = msg.includes('"code":503') || msg.includes("UNAVAILABLE");
      if (isTransient503 && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      if (err instanceof GeminiUnavailableError) {
        throw err;
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new GeminiUnavailableError("Gemini request timed out");
      }
      throw new GeminiUnavailableError(msg);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new GeminiUnavailableError("Gemini request failed after retry");
}
