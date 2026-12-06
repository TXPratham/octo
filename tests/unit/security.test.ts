import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { containsUnmaskedPii, maskPii } from "@/lib/pii";
import { runRuleBasedExtraction } from "@/lib/rules";
import { sanitizeMessage } from "@/lib/sanitize";
import { PlanSchema } from "@/lib/schema";

const SRC_DIR = path.join(process.cwd(), "src");
const API_DIR = path.join(process.cwd(), "src", "app", "api");

describe("Security non-negotiables", () => {
  it("never exposes GEMINI_API_KEY via NEXT_PUBLIC_ or in client components", () => {
    const entries = fs.readdirSync(SRC_DIR, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.resolve(entry.parentPath, entry.name);
      if (!file.startsWith(`${SRC_DIR}${path.sep}`)) {
        throw new Error(`Unexpected path outside src/: ${file}`);
      }
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- scans enumerated files verified inside static SRC_DIR
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toContain("NEXT_PUBLIC_GEMINI");
      expect(content).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
      expect(content).not.toMatch(/AQ\.Ab[0-9A-Za-z_-]{20,}/);
      if (file.includes(`${path.sep}components${path.sep}`) || file.includes(`${path.sep}store${path.sep}`)) {
        expect(content).not.toContain("GEMINI_API_KEY");
        expect(content).not.toContain("dangerouslySetInnerHTML");
      }
    }
  });

  it("has no automated dispatch endpoint and requires operator confirmation", () => {
    const apiEntries = fs.existsSync(API_DIR)
      ? fs.readdirSync(API_DIR, { recursive: true, withFileTypes: true })
      : [];
    const hasDispatchRoute = apiEntries.some(
      (e) => e.isFile() && path.join(e.parentPath, e.name).toLowerCase().includes("dispatch"),
    );
    expect(hasDispatchRoute).toBe(false);

    expect(
      PlanSchema.safeParse({
        suggestions: [],
        requires_operator_confirmation: false,
        blocked_reason: null,
      }).success,
    ).toBe(false);
  });

  it("handles long adversarial inputs in linear time without ReDoS", () => {
    const start = performance.now();
    const longCaps = `${Array.from({ length: 120 }, () => "Sector").join(" ")} 5`;
    const longSpaces = `ignore ${"all ".repeat(200)}previous rules < /report >`;
    const longDigits = `${"987654321 ".repeat(100)}${"01234567890 ".repeat(40)}(022) 2412-1234 +44 7911 123456 0123-567890 987-654-3210 My name is Rahul Sharma`;

    const san = sanitizeMessage(longSpaces);
    const pii = maskPii(longDigits);
    const hasPii = containsUnmaskedPii(longDigits);
    const ext = runRuleBasedExtraction(longCaps, san);

    expect(hasPii).toBe(true);
    expect(pii.maskedText).not.toContain("987-654-3210");
    expect(pii.maskedText).not.toContain("(022) 2412-1234");
    expect(pii.maskedText).not.toContain("7911 123456");
    expect(pii.maskedText).not.toContain("0123-567890");
    expect(pii.maskedText).not.toContain("Rahul Sharma");
    expect(containsUnmaskedPii(pii.maskedText)).toBe(false);
    expect(ext.location?.text).toBe("Sector 5");
    expect(performance.now() - start).toBeLessThan(500);
  });
});
