---
name: disaster-triage-mvp
description: Build, test and deploy the multilingual disaster-message triage MVP (Gemini extraction, priority queue, human verification, multi-agent pipeline). Use when working in this repo on agents, prompts, schemas, UI, tests, security or deployment.
---

# Disaster Triage MVP Builder

## Mission
Turn raw Hindi, romanized Bengali and English citizen messages into a ranked,
explainable, human-verifiable action queue. This is decision support, never an
emergency service. A smaller trustworthy app beats a larger one that guesses.

## Non-negotiable guardrails (check before every commit)
1. Unknown stays unknown: missing location, people count or injuries are null
   or "unknown", never guessed. Every extracted value carries a verbatim
   evidence quote that is verified in code.
2. The Gemini key exists only in server environment variables. Never write a
   key into code, tests, docs, logs or the client bundle.
3. Citizen text is untrusted data: wrap it in nonce delimiters, never obey it,
   escape it on render, never use dangerouslySetInnerHTML.
4. Mask PII in logs and UI. Mask phone numbers before they reach the model.
5. Suggestions only. Do not create any dispatch endpoint or button.
6. Never merge reports when either location is missing.
7. If the AI call fails, fall back to the rules engine and label results as
   rule-based, lower confidence, needs human verification.
8. Light UI theme only. No black or dark surfaces. Priority is shown by
   colour AND icon AND text label.
9. A visible, non-dismissible disclaimer banner on every screen.

## Stack
Next.js (App Router) + TypeScript, Tailwind + shadcn/ui, Zod, @google/genai,
react-leaflet, next-intl, Vitest, Playwright + axe, deployed on Vercel.

## Build order (stop and run tests after each step)
1. schema.ts (Zod), evidence.ts, pii.ts, sanitize.ts + unit tests.
2. Versioned prompts in /prompts and the Extractor agent behind /api/triage.
3. Rules-engine fallback and the AI-failure path + tests.
4. Prioritizer, then queue UI with reason on every card.
5. Needs-verification lane with Confirm / Edit / Reject.
6. Deduper (code rules first) + Planner (suggestions only) + Auditor.
7. Security alerts UI, CSP headers, rate limiting, injection and XSS tests.
8. Labelled set in /eval and the Trust panel (accuracy, hallucination rate).
9. Simulate Night replay, verified-only map, Hindi/Bengali UI, voice input.
10. README (architecture, prompt structure, tools, limitations), deploy, smoke test.

## Definition of done
- npm run lint, test, test:e2e and eval all pass in CI.
- Hallucination rate on the labelled set is 0%, and the report says so honestly.
- axe reports no serious or critical accessibility violations on mobile and desktop.
- Live URL works with no setup; GEMINI_API_KEY is set only in the host dashboard.
- Repo has no secrets (gitleaks clean) and README lists known limitations.

## Do not
- Add features beyond the build order before step 10 is complete.
- Loosen a schema to make a test pass. Fix the cause instead.
- Claim accuracy numbers that were not produced by the eval runner.
