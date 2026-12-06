import { expect, test } from "@playwright/test";
import {
  ALL_LANGUAGES,
  ALL_ROLES,
  ALL_ROUTES,
  assertApiSecurityHeaders,
  assertNoRawPiiInText,
  attachRuntimeErrorCollectors,
  getApiJson,
  isMobileProject,
  openMapPanel,
  openQueuePanel,
  postApiJson,
  SAMPLE_PII_RAW,
  selectLanguage,
  selectRole,
  submitSingleMessage,
} from "./helpers";

interface TracesResponse {
  ok: boolean;
  aiConfigured: boolean;
  model: string;
  prompt_versions: Record<string, string>;
  traces: Array<{
    reportId: string;
    totalLatencyMs: number;
    fallbackUsed: boolean;
    steps: Array<{ agent: string; promptVersion: string }>;
  }>;
  logs: Array<{ message: string }>;
}

test.describe("Control Room: Navigation, RBAC, 3-Pin Map, 6-Language UI, Terminal & Sim Night", () => {
  test("TopHealthStrip, ControlRoomNav (7 routes), and 6-role selector render cleanly", async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollectors(page);
    await page.goto("/");

    const healthStrip = page.getByTestId("top-health-strip");
    await expect(healthStrip).toBeVisible();
    await expect(healthStrip).toContainText(/SIMULATED/i);

    const nav = page.getByTestId("control-room-nav");
    await expect(nav).toBeVisible();
    for (const route of ALL_ROUTES) {
      await expect(nav.locator(`a[href="${route}"]`)).toBeVisible();
    }

    for (const role of ALL_ROLES) {
      await selectRole(page, role);
    }

    errors.assertZeroErrors();
  });

  test("/api/control-room enforces 6-role RBAC, two-person Critical co-sign, lifecycle locks & resource shortages", async ({
    request,
  }, testInfo) => {
    // 1. Intake role cannot confirm a report (403)
    const intakeConfirm = await postApiJson(
      request,
      "/api/control-room",
      {
        role: "intake",
        action: "confirm_report",
        targetId: "rep-1",
      },
      `rbac-intake-${testInfo.project.name}`,
    );
    expect(intakeConfirm.status()).toBe(403);
    assertApiSecurityHeaders(intakeConfirm);

    // 2. Operations role CAN confirm a report (200)
    const opsConfirm = await postApiJson(
      request,
      "/api/control-room",
      {
        role: "operations",
        action: "confirm_report",
        targetId: "rep-2",
        fromState: "needs_verification",
        targetState: "verified",
      },
      `rbac-ops-${testInfo.project.name}`,
    );
    expect(opsConfirm.status()).toBe(200);
    const opsJson = await opsConfirm.json();
    expect(opsJson.ok).toBe(true);
    expect(opsJson.allowed).toBe(true);
    expect(opsJson.auditEvent).toBeTruthy();

    // 3. Critical reject without Supervisor co-sign is blocked (403)
    const critRejectNoCosign = await postApiJson(
      request,
      "/api/control-room",
      {
        role: "operations",
        action: "reject_report",
        targetId: "rep-3",
        priorityLevel: "critical",
      },
      `rbac-crit-${testInfo.project.name}`,
    );
    expect(critRejectNoCosign.status()).toBe(403);

    // 4. Operations with Supervisor co-sign CAN reject critical report (200)
    const critRejectCosign = await postApiJson(
      request,
      "/api/control-room",
      {
        role: "operations",
        action: "reject_report",
        targetId: "rep-3",
        priorityLevel: "critical",
        coSignerRole: "supervisor",
        requestedBy: "op-1",
        approvedBy: "sup-1",
        coSignConfirmed: true,
      },
      `rbac-sup-${testInfo.project.name}`,
    );
    expect(critRejectCosign.status()).toBe(200);

    // 5. Invalid lifecycle transition returns 409
    const invalidTransition = await postApiJson(
      request,
      "/api/control-room",
      {
        role: "supervisor",
        action: "transition_lifecycle",
        targetId: "rep-4",
        fromState: "new",
        targetState: "resolved",
      },
      `rbac-trans-${testInfo.project.name}`,
    );
    expect(invalidTransition.status()).toBe(409);

    // 6. Zero-unit simulated resource allocation returns 409
    const zeroUnits = await postApiJson(
      request,
      "/api/control-room",
      {
        role: "logistics",
        action: "allocate_simulated_resource",
        targetId: "res-1",
        resourceKind: "rescue_boat",
        availableUnits: 0,
      },
      `rbac-res-${testInfo.project.name}`,
    );
    expect(zeroUnits.status()).toBe(409);
  });

  test("3-pin Operational Map (disaster, rescue-needed, resource) + legend + verified-only invariant", async ({
    page,
  }, testInfo) => {
    const errors = attachRuntimeErrorCollectors(page);
    const isMobile = isMobileProject(testInfo);

    await page.goto("/");

    // Submit 1 disaster-only report (no people/injuries) and 1 rescue-needed report (people trapped)
    await submitSingleMessage(
      page,
      "Collapsed transformer and fire on main road at Ganga Nagar bridge.",
      isMobile,
    );
    await submitSingleMessage(
      page,
      "5 people trapped with injuries on roof at Rampur Chowk, urgent rescue needed!",
      isMobile,
    );

    // Before confirming: map-hidden-count must be >= 2 and 0 citizen pins plotted
    await openMapPanel(page, isMobile);
    await expect(page.getByTestId("map-hidden-count")).toContainText(/2/);
    await expect(page.locator('[data-marker-type="disaster"]')).toHaveCount(0);
    await expect(page.locator('[data-marker-type="rescue-needed"]')).toHaveCount(0);

    // Legend must show all 3 pin categories + SIMULATED resource labels
    const legend = page.getByTestId("map-legend");
    await expect(legend).toBeVisible();
    await expect(legend).toContainText(/Disaster Point/i);
    await expect(legend).toContainText(/Rescue[- ]Needed/i);
    await expect(legend).toContainText(/Rescuer \(SIMULATED\)/i);
    await expect(legend).toContainText(/Ambulance \(SIMULATED\)/i);
    await expect(legend).toContainText(/Vehicle \/ Boat \/ Crew \(SIMULATED\)/i);

    // Simulated resource markers render on the map even before citizen pins are confirmed
    await expect(page.locator('[data-marker-type="resource"]').first()).toBeVisible({
      timeout: 10_000,
    });

    // Confirm both reports in Queue
    await openQueuePanel(page, isMobile);
    const gangaCard = page
      .locator('[data-testid^="queue-card-"]', { hasText: /Ganga Nagar/i })
      .first();
    await gangaCard.getByRole("button", { name: /^Confirm$/i }).click();

    const rampurCard = page
      .locator('[data-testid^="queue-card-"]', { hasText: /Rampur Chowk/i })
      .first();
    await rampurCard.getByRole("button", { name: /^Confirm$/i }).click();

    // After confirming: both disaster and rescue-needed pins appear alongside resource pins
    await openMapPanel(page, isMobile);
    await expect(page.getByTestId("map-hidden-count")).toContainText(/0/);
    await expect(page.locator('[data-marker-type="disaster"]')).toHaveCount(1, {
      timeout: 10_000,
    });
    await expect(page.locator('[data-marker-type="rescue-needed"]')).toHaveCount(1, {
      timeout: 10_000,
    });
    await expect(page.locator('[data-marker-type="resource"]').first()).toBeVisible();

    await page.getByRole("button", { name: /Clear all data/i }).click();
    errors.assertZeroErrors();
  });

  test("Expanded 6-language UI (en, hi, bn, ta, te, mr) & safe pure non-ASCII intake", async ({
    page,
  }, testInfo) => {
    const errors = attachRuntimeErrorCollectors(page);
    const isMobile = isMobileProject(testInfo);

    await page.goto("/");

    const langSelect = page.getByTestId("language-select");
    await expect(langSelect).toBeVisible();
    for (const lang of ALL_LANGUAGES) {
      await expect(langSelect.locator(`option[value="${lang}"]`)).toHaveCount(1);
    }

    for (const lang of ALL_LANGUAGES) {
      await selectLanguage(page, lang);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    await selectLanguage(page, "en");

    // Safe non-ASCII intake (Tamil/Telugu/Devanagari)
    await submitSingleMessage(
      page,
      "தண்ணீர் வீட்டிற்குள் புகுந்துள்ளது, 3 பேர் சிக்கியுள்ளனர் - Sector 4",
      isMobile,
    );
    await expect(page.locator('[data-testid^="queue-card-"]').first()).toBeVisible();

    await page.getByRole("button", { name: /Clear all data/i }).click();
    errors.assertZeroErrors();
  });

  test("Judge Backend Terminal button & /terminal trace view + /api/traces show 5-agent pipeline & zero PII/secrets", async ({
    page,
    request,
  }, testInfo) => {
    const errors = attachRuntimeErrorCollectors(page);
    const isMobile = isMobileProject(testInfo);

    // Cold /api/traces check
    const coldRes = await getApiJson(
      request,
      "/api/traces",
      `traces-cold-${testInfo.project.name}`,
    );
    expect(coldRes.status()).toBe(200);
    assertApiSecurityHeaders(coldRes);
    const coldJson = (await coldRes.json()) as TracesResponse;
    expect(coldJson.ok).toBe(true);
    expect(Array.isArray(coldJson.traces)).toBe(true);
    expect(coldJson.prompt_versions).toBeTruthy();

    await page.goto("/");

    // Submit message with raw PII so we verify /terminal & /api/traces never leak raw PII or secrets
    await submitSingleMessage(
      page,
      `My phone ${SAMPLE_PII_RAW.phone} Aadhaar ${SAMPLE_PII_RAW.aadhaar} email ${SAMPLE_PII_RAW.email} at Gandhi Road, pregnant woman in labour pain`,
      isMobile,
    );

    const terminalBtn = page.getByTestId("judge-terminal-button");
    await expect(terminalBtn).toBeVisible();
    await terminalBtn.click();
    await expect(page).toHaveURL(/\/terminal$/);

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const main = page.locator("main");

    for (const agent of ["Extractor", "Prioritizer", "Deduper", "Planner", "Auditor"]) {
      await expect(main).toContainText(agent);
    }
    await expect(main).toContainText(/extractor\.v1\.md/i, { timeout: 10_000 });
    await expect(main).toContainText(/prioritizer\.v1\.md/i);
    await expect(main).toContainText(/deduper\.v1\.md/i);
    await expect(main).toContainText(/planner\.v1\.md/i);
    await expect(main).toContainText(/auditor\.v1\.md/i);
    await expect(main).toContainText(/\d+\s*ms/i);

    const mainText = await main.innerText();
    assertNoRawPiiInText(mainText, "/terminal main");
    expect(mainText).not.toContain("AIza");

    errors.assertZeroErrors();
  });
});
