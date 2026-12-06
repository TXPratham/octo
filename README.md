# Disaster Control-Room AI Triage MVP

> **Disclaimer:** Decision-support prototype. Not a real emergency service. Call your local emergency number for real emergencies.

A calm, light-theme, multilingual (Hindi, Hinglish, Romanized Bengali, English) disaster control-room triage tool. It transforms noisy citizen messages into a ranked, grounded, human-verifiable queue using a **5-agent Gemini pipeline** with strict **Zod schema validation**, **code-level verbatim evidence checks**, **deterministic deduplication**, **suggestions-only planning**, and an automatic **rule-based fallback** when AI is unavailable.

**The AI suggests; the human operator confirms, edits, or rejects every decision.**

---

## Architecture (5-Agent Pipeline)

```mermaid
flowchart TD
    A["Browser Intake (Text / Bulk / Voice / Simulate Night)"] -->|"POST /api/triage (<=200 msgs, <=1000 chars)"| B["1. Sanitize & PII Mask (strip control chars, mask phone/email/ID, nonce wrap)"]
    B --> C["2. Extractor Agent (Gemini schema mode) -> Zod + Verbatim Evidence Guard"]
    C --> D["3. Prioritizer Agent (validated extraction JSON only) -> Zod"]
    D --> E["4. Deduper Agent (4 deterministic code rules + Gemini advisor hint)"]
    E --> F["5. Planner Agent (suggestions only, requires_operator_confirmation: true)"]
    F --> G["6. Auditor Agent (code checks + Gemini second opinion)"]
    G --> H["Validated Priority Queue + Needs-Verification Lane + Trust Panel"]

    C -.->|"AI down / timeout / Zod failure"| FB["Rule-Based Fallback Engine"]
    FB -->|"Labelled lower confidence + Needs Human Verification"| H
```

### Design Rules
- **Pure, isolated steps:** Every agent takes validated input and returns validated output; a failure in one message never crashes a batch.
- **No auto-dispatch:** There is no dispatch endpoint or button. `Plan.requires_operator_confirmation` is a strict Zod literal `true`.
- **Zero hallucination ("unknown stays unknown"):** `src/lib/evidence.ts` verifies every non-null extraction value against the citizen message using NFKC-normalized verbatim substring matching and number-word/digit grounding. Any ungrounded value is nulled and counted in the Trust panel.
- **Never merge without location evidence:** `src/lib/dedupe.ts` blocks merging unless both reports have verified non-null, non-district, non-vague locations with token Jaccard similarity ≥ 0.80, compatible incidents within 90 minutes, and no `"unlikely"` verdict from the advisor.

---

## Prompt Structure & Versioning

Prompts live in [`prompts/`](prompts/) as standalone Markdown files with YAML front-matter (`agent`, `version`, `date`, `changelog`). Prompts are updated by adding a new version file (`<agent>.v<N>.md`), never by editing a shipped version silently. Every API response and the Trust panel record `meta.prompt_versions`:

- [`prompts/shared.security.v1.md`](prompts/shared.security.v1.md) — Shared security preamble prepended to every agent (`<report id="NONCE">` untrusted-data rules, anti-hallucination, no location guessing).
- [`prompts/extractor.v1.md`](prompts/extractor.v1.md) — Multilingual extraction rules + verbatim evidence requirements.
- [`prompts/prioritizer.v1.md`](prompts/prioritizer.v1.md) — Priority rubric operating **only** on validated extraction JSON (never raw citizen text).
- [`prompts/deduper.v1.md`](prompts/deduper.v1.md) — Secondary advisor (`likely` / `unlikely` / `unknown`); deterministic code rules decide.
- [`prompts/planner.v1.md`](prompts/planner.v1.md) — Suggestions-only response guidance (`call_back_to_verify` rank 1 when location is missing/vague).
- [`prompts/auditor.v1.md`](prompts/auditor.v1.md) — Independent audit checks (`grounded`, `null_discipline`, `injection`, `priority_consistency`, `plan_safe`, `pii`).

---

## Tools & Tech Stack

- **Framework:** Next.js 16 (App Router) + TypeScript
- **AI SDK:** `@google/genai` (`GEMINI_MODEL` env var, temperature `0`, `responseJsonSchema`)
- **Validation:** Zod (single source of truth for Gemini JSON Schema + server validation)
- **UI & Accessibility:** Tailwind CSS (light theme only, WCAG AA contrast, colour + icon + text labels, keyboard shortcuts `J`/`K`/`C`/`E`/`R`, `aria-live="polite"`)
- **State:** Zustand + `sessionStorage` (no database; includes "Clear all data")
- **Map:** `react-leaflet` + OpenStreetMap tiles (plots **only** operator-confirmed locations)
- **i18n & Voice:** English / Hindi / Bengali JSON dictionaries (`src/i18n/`) + Web Speech API (`en-IN`, `hi-IN`, `bn-IN`)
- **Rate Limiting:** `@upstash/ratelimit` with in-memory sliding-window fallback
- **Testing & CI:** Vitest, Playwright + `@axe-core/playwright`, ESLint (`react/no-danger`, `eslint-plugin-security`), GitHub Actions, gitleaks

---

## Safety, Security & Testing

- **Secrets isolation:** `GEMINI_API_KEY` is read strictly on the server (`src/lib/gemini.ts`). No `NEXT_PUBLIC_` key prefix exists.
- **Prompt injection defense:** Cryptographic per-request nonce delimiters (`wrapUntrustedReport`), heuristic detection, schema-constrained output, zero tool access for models, and Auditor verification.
- **XSS & CSP protection:** React escaping only, `dangerouslySetInnerHTML` banned via ESLint, per-request nonce-based CSP in `src/proxy.ts` (`script-src 'self' 'nonce-...' 'strict-dynamic'; object-src 'none'; frame-ancestors 'none'`).
- **PII masking:** Phone numbers, emails, and 12-digit ID numbers are masked before reaching Gemini, in logs (only length + SHA-256 prefix logged), and in the UI (`98XXXXXX10`). Operators can unmask one report at a time via **"Reveal for call-back"** (audit-logged).
- **Labelled Evaluation Set:** 70 synthetic multilingual messages in [`eval/labelled.jsonl`](eval/labelled.jsonl), evaluated via `npm run eval` and displayed honestly in the Trust panel.

### Local Setup & Commands

```bash
cp .env.example .env.local
# Add your GEMINI_API_KEY in .env.local (optional: app runs in rule-based fallback without it)

npm install
npm run dev          # Start local dev server
npm test             # Run Vitest unit & security tests
npm run eval         # Run 70-row labelled benchmark
npm run lint         # Run ESLint + security rules
npm run typecheck    # Run TypeScript check
npm run build        # Production build
npm run test:e2e     # Run Playwright desktop + mobile e2e & axe-core accessibility tests
```

---

## Known Limitations

- Gemini can still misread slang or heavy typos, which is why low-confidence and flagged reports always route to human verification.
- The rule-based fallback relies on keyword/pattern matching and can miss unusual phrasing.
- The Web Speech API works best in Chrome and Edge, and Hindi/Bengali speech recognition quality varies by device.
- The map displays only locations an operator has explicitly confirmed and does not geocode arbitrary place names automatically.
- The evaluation dataset (70 rows) is small and synthetic; production deployments require larger locally validated datasets and review by disaster-response professionals.
- This is a decision-support prototype, not a real emergency service.
