import AxeBuilder from "@axe-core/playwright";
import { expect, type APIRequestContext, type APIResponse, type Page, type TestInfo } from "@playwright/test";

export type UiLang = "en" | "hi" | "bn" | "ta" | "te" | "mr";

export type OperatorRole =
  | "intake"
  | "operations"
  | "planning"
  | "logistics"
  | "pio"
  | "supervisor";

export type AppRoute =
  | "/"
  | "/wall"
  | "/sensors"
  | "/audit"
  | "/comms"
  | "/alerts"
  | "/terminal";

export const ALL_ROUTES: readonly AppRoute[] = [
  "/",
  "/wall",
  "/sensors",
  "/audit",
  "/comms",
  "/alerts",
  "/terminal",
] as const;

export const ALL_LANGUAGES: readonly UiLang[] = [
  "en",
  "hi",
  "bn",
  "ta",
  "te",
  "mr",
] as const;

export const ALL_ROLES: readonly OperatorRole[] = [
  "intake",
  "operations",
  "planning",
  "logistics",
  "pio",
  "supervisor",
] as const;

export interface RuntimeErrorCollector {
  pageErrors: string[];
  cspErrors: string[];
  assertZeroErrors: () => void;
}

export function isMobileProject(testInfo: TestInfo): boolean {
  return testInfo.project.name.includes("mobile");
}

/**
 * Generates a unique synthetic IPv4 address for direct APIRequestContext calls
 * so parallel Playwright tests do not collide on shared 127.0.0.1 rate-limit buckets.
 */
export function uniqueIpHeaders(seed: string | number): Record<string, string> {
  const str = String(seed);
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const b = ((hash >>> 16) & 0xfe) || 1;
  const c = ((hash >>> 8) & 0xfe) || 2;
  const d = (hash & 0xfe) || 3;
  return {
    "x-forwarded-for": `10.${b}.${c}.${d}`,
  };
}

export function attachRuntimeErrorCollectors(page: Page): RuntimeErrorCollector {
  const pageErrors: string[] = [];
  const cspErrors: string[] = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (
        text.toLowerCase().includes("content security policy") ||
        text.toLowerCase().includes("csp")
      ) {
        cspErrors.push(text);
      }
    }
  });

  return {
    pageErrors,
    cspErrors,
    assertZeroErrors: () => {
      expect(pageErrors, `Unexpected pageerror(s): ${pageErrors.join("; ")}`).toEqual([]);
      expect(cspErrors, `Unexpected CSP console error(s): ${cspErrors.join("; ")}`).toEqual([]);
    },
  };
}

export async function selectLanguage(page: Page, lang: UiLang): Promise<void> {
  const select = page.getByTestId("language-select");
  await expect(select).toBeVisible();
  await select.selectOption(lang);
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
}

export async function selectRole(page: Page, role: OperatorRole): Promise<void> {
  const select = page.getByTestId("role-select");
  await expect(select).toBeVisible();
  await select.selectOption(role);
  await expect(select).toHaveValue(role);
}

export async function completeTwoPersonCoSign(
  page: Page,
  confirmButtonName: RegExp,
  coSignerValue: string = "operations",
): Promise<void> {
  const coSignField = page.getByLabel(/Co-signer|Requested by/i);
  await expect(coSignField).toBeVisible();
  const tagName = await coSignField.evaluate((el) => el.tagName.toLowerCase());
  if (tagName === "select") {
    await coSignField.selectOption(coSignerValue);
  } else {
    await coSignField.fill(coSignerValue);
  }
  const confirmBtn = page.getByRole("button", { name: confirmButtonName });
  await expect(confirmBtn).toBeVisible();
  await confirmBtn.click();
}

export async function openMobileSection(
  page: Page,
  tabName: "Add" | "Queue" | "Verify" | "Map" | "Trust",
): Promise<void> {
  const mobileNav = page.getByRole("navigation", { name: /Mobile navigation/i });
  await mobileNav.getByRole("button", { name: tabName, exact: true }).click();
}

export async function openDesktopRightTab(
  page: Page,
  tabName: "Map" | "Trust",
): Promise<void> {
  await page.getByRole("tab", { name: tabName, exact: true }).click();
}

export async function openMapPanel(page: Page, isMobile: boolean): Promise<void> {
  if (isMobile) {
    await openMobileSection(page, "Map");
  } else {
    await openDesktopRightTab(page, "Map");
  }
}

export async function openTrustPanel(page: Page, isMobile: boolean): Promise<void> {
  if (isMobile) {
    await openMobileSection(page, "Trust");
  } else {
    await openDesktopRightTab(page, "Trust");
  }
}

export async function openQueuePanel(page: Page, isMobile: boolean): Promise<void> {
  if (isMobile) {
    await openMobileSection(page, "Queue");
  }
}

export async function submitSingleMessage(
  page: Page,
  text: string,
  isMobile: boolean,
): Promise<void> {
  if (isMobile) {
    await openMobileSection(page, "Add");
  }
  const singleInput = page.getByLabel(/Single message/i);
  await expect(singleInput).toBeVisible();
  await singleInput.fill(text);
  await page.getByRole("button", { name: /Triage Message/i }).click();
  await expect(singleInput).toHaveValue("", { timeout: 15_000 });
  if (isMobile) {
    await openMobileSection(page, "Queue");
  }
}

export async function submitBulkMessages(
  page: Page,
  text: string,
  isMobile: boolean,
): Promise<void> {
  if (isMobile) {
    await openMobileSection(page, "Add");
  }
  const bulkInput = page.getByLabel(/Bulk messages/i);
  await expect(bulkInput).toBeVisible();
  await bulkInput.fill(text);
  await page.getByRole("button", { name: /Triage Batch/i }).click();
  await expect(bulkInput).toHaveValue("", { timeout: 20_000 });
  if (isMobile) {
    await openMobileSection(page, "Queue");
  }
}

export async function assertLightThemeAndDisclaimer(page: Page): Promise<void> {
  const disclaimer = page.getByRole("region", { name: "Safety disclaimer" });
  await expect(disclaimer).toBeVisible();
  await expect(disclaimer.getByRole("button")).toHaveCount(0);

  const colors = await page.evaluate(() => {
    const root = document.querySelector(".min-h-screen") ?? document.body;
    const header = document.querySelector("header");
    const main = document.querySelector("main");
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const rootBg = getComputedStyle(root).backgroundColor;
    const headerBg = header ? getComputedStyle(header).backgroundColor : "";
    const mainBg = main ? getComputedStyle(main).backgroundColor : "";
    return { bodyBg, rootBg, headerBg, mainBg };
  });

  const validLightCanvas =
    colors.rootBg === "rgb(248, 250, 252)" ||
    colors.bodyBg === "rgb(248, 250, 252)" ||
    colors.rootBg === "rgb(255, 255, 255)";
  expect(
    validLightCanvas,
    `Expected light canvas (#F8FAFC / #FFFFFF), got rootBg=${colors.rootBg}, bodyBg=${colors.bodyBg}`,
  ).toBe(true);

  if (colors.headerBg) {
    expect(
      colors.headerBg === "rgb(255, 255, 255)" ||
        colors.headerBg === "rgb(248, 250, 252)",
      `Expected white/light header surface, got ${colors.headerBg}`,
    ).toBe(true);
  }

  if (colors.mainBg) {
    expect(
      colors.mainBg === "rgba(0, 0, 0, 0)" ||
        colors.mainBg === "transparent" ||
        colors.mainBg === "rgb(248, 250, 252)" ||
        colors.mainBg === "rgb(255, 255, 255)",
      `Expected transparent or light <main> surface (#F8FAFC / #FFFFFF), got ${colors.mainBg}`,
    ).toBe(true);
  }
}

export async function runAxeAudit(page: Page, label: string): Promise<void> {
  const axeResults = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const seriousOrCritical = axeResults.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  const summary = seriousOrCritical
    .map((v) => `${v.id} (${v.impact ?? "unknown"}): ${v.help}`)
    .join(" | ");
  expect(
    seriousOrCritical,
    `Axe serious/critical violations on ${label}: ${summary}`,
  ).toEqual([]);
}

export async function postApiJson(
  request: APIRequestContext,
  path: string,
  payload: unknown,
  seed: string,
  extraHeaders?: Record<string, string>,
): Promise<APIResponse> {
  return request.post(path, {
    headers: {
      "content-type": "application/json",
      ...uniqueIpHeaders(seed),
      ...extraHeaders,
    },
    data: payload,
  });
}

export async function getApiJson(
  request: APIRequestContext,
  path: string,
  seed: string,
  extraHeaders?: Record<string, string>,
): Promise<APIResponse> {
  return request.get(path, {
    headers: {
      ...uniqueIpHeaders(seed),
      ...extraHeaders,
    },
  });
}

export function assertApiSecurityHeaders(response: APIResponse): void {
  const headers = response.headers();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(["no-referrer", "strict-origin-when-cross-origin"]).toContain(
    headers["referrer-policy"],
  );
  expect(headers["cache-control"]).toContain("no-store");
}

export const SAMPLE_PII_RAW = {
  phone: "9876543210",
  altPhone: "9123456789",
  aadhaar: "1234 5678 9012",
  email: "help@example.org",
} as const;

export function assertNoRawPiiInText(text: string, contextLabel: string): void {
  expect(text, `Unmasked phone 9876543210 leaked in ${contextLabel}`).not.toContain(
    SAMPLE_PII_RAW.phone,
  );
  expect(text, `Unmasked phone 9123456789 leaked in ${contextLabel}`).not.toContain(
    SAMPLE_PII_RAW.altPhone,
  );
  expect(text, `Unmasked 12-digit ID (spaced) leaked in ${contextLabel}`).not.toContain(
    SAMPLE_PII_RAW.aadhaar,
  );
  expect(text, `Unmasked 12-digit ID (hyphenated) leaked in ${contextLabel}`).not.toContain(
    "1234-5678-9012",
  );
  expect(text, `Unmasked 12-digit ID (compact) leaked in ${contextLabel}`).not.toContain(
    "123456789012",
  );
  expect(text, `Unmasked email leaked in ${contextLabel}`).not.toContain(
    SAMPLE_PII_RAW.email,
  );
}
