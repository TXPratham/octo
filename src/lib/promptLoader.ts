import fs from "fs";
import path from "path";

export interface LoadedPrompt {
  agent: string;
  version: string;
  file: string;
  body: string;
}

const promptCache = new Map<string, LoadedPrompt>();

const PROMPTS_DIR = path.join(process.cwd(), "prompts");

const PROMPT_LOADERS = {
  shared: {
    file: "shared.security.v1.md",
    read: () => fs.readFileSync(path.join(PROMPTS_DIR, "shared.security.v1.md"), "utf8"),
  },
  extractor: {
    file: "extractor.v1.md",
    read: () => fs.readFileSync(path.join(PROMPTS_DIR, "extractor.v1.md"), "utf8"),
  },
  prioritizer: {
    file: "prioritizer.v1.md",
    read: () => fs.readFileSync(path.join(PROMPTS_DIR, "prioritizer.v1.md"), "utf8"),
  },
  deduper: {
    file: "deduper.v1.md",
    read: () => fs.readFileSync(path.join(PROMPTS_DIR, "deduper.v1.md"), "utf8"),
  },
  planner: {
    file: "planner.v1.md",
    read: () => fs.readFileSync(path.join(PROMPTS_DIR, "planner.v1.md"), "utf8"),
  },
  auditor: {
    file: "auditor.v1.md",
    read: () => fs.readFileSync(path.join(PROMPTS_DIR, "auditor.v1.md"), "utf8"),
  },
} as const;

export type PromptKey = keyof typeof PROMPT_LOADERS;

function parseFrontMatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: raw.trim() };
  }
  const meta: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      meta[k] = v;
    }
  }
  return { meta, body: match[2].trim() };
}

export function loadPrompt(key: PromptKey): LoadedPrompt {
  const cached = promptCache.get(key);
  if (cached) return cached;

  const entry = PROMPT_LOADERS[key];
  const raw = entry.read();
  const { meta, body } = parseFrontMatter(raw);

  const loaded: LoadedPrompt = {
    agent: meta.agent || key,
    version: meta.version || "1.0.0",
    file: entry.file,
    body,
  };
  promptCache.set(key, loaded);
  return loaded;
}

export function getPromptVersions(): Record<string, string> {
  const versions: Record<string, string> = {};
  for (const key of Object.keys(PROMPT_LOADERS) as PromptKey[]) {
    const loaded = loadPrompt(key);
    versions[loaded.agent] = `${loaded.version} (${loaded.file})`;
  }
  return versions;
}

export function buildSystemInstruction(agentKey: PromptKey, nonce: string): string {
  const security = loadPrompt("shared").body.replace(/NONCE/g, nonce);
  const agentPrompt = loadPrompt(agentKey).body;
  return `${security}\n\n---\n\n${agentPrompt}`;
}
