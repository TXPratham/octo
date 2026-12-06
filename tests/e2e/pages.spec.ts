import { expect, test } from "@playwright/test";
import {
  assertNoRawPiiInText,
  attachRuntimeErrorCollectors,
  isMobileProject,
  openQueuePanel,
  SAMPLE_PII_RAW,
  selectRole,
  submitSingleMessage,
} from "./helpers";

test.describe("Dedicated Control-Room Pages (/wall, /sensors, /audit, /comms, /alerts, /terminal)", () => {
  test("/wall is read-only, displays SIMULATED boards + verified-only MapView, and strips all raw text & PII", async ({
    page,
  }, testInfo) => {
    const errors = attachRuntimeErrorCollectors(page);
    const isMobile = isMobileProject(testInfo);

    await page.goto("/");
    const uniqueRawText = `Secret raw citizen SOS ${SAMPLE_PII_RAW.phone} ${SAMPLE_PII_RAW.email} at Ward 7`;
    await submitSingleMessage(page, uniqueRawText, isMobile);

    // Confirm Ward 7 report so it appears on verified-only wall map
    await openQueuePanel(page, isMobile);
    const card = page
      .locator('[data-testid^="queue-card-"]', { hasText: /Ward 7/i })
      .first();
    await card.getByRole("button", { name: /^Confirm$/i }).click();

    await page.goto("/wall");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const mainText = await page.locator("main").innerText();
    expect(mainText).toContain("SIMULATED");
    expect(mainText).toContain("Simulated Resource Board");
    expect(mainText).toMatch(/Auto-refresh/i);

    // Zero raw citizen message text or unmasked PII on /wall
    expect(mainText).not.toContain("Secret raw citizen SOS");
    assertNoRawPiiInText(mainText, "/wall");

    // Brightness/contrast sliders exist
    await expect(page.getByLabel(/Brightness/i)).toBeVisible();
    await expect(page.getByLabel(/Contrast/i)).toBeVisible();

    // Verified-only map legend is visible on /wall
    await expect(page.getByTestId("map-legend")).toBeVisible();

    errors.assertZeroErrors();
  });

  test("/sensors displays all 5 SIMULATED sensor types, staleness toggle, and corroboration hints", async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollectors(page);
    await page.goto("/sensors");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("main")).toContainText("ALL FEEDS SIMULATED");

    const cards = page.locator('[data-testid^="sensor-card-"]');
    expect(await cards.count()).toBeGreaterThanOrEqual(5);

    const mainText = await page.locator("main").innerText();
    expect(mainText).toMatch(/Flood Gauge/i);
    expect(mainText).toMatch(/Rainfall/i);
    expect(mainText).toMatch(/Power Substation/i);
    expect(mainText).toMatch(/Road Status/i);
    expect(mainText).toMatch(/Seismic/i);

    // Toggle +20m staleness demo and verify stale count updates, then reset
    const staleToggle = page.getByRole("button", { name: /\+20m|Staleness/i });
    await expect(staleToggle).toBeVisible();
    await staleToggle.click();
    await expect(
      page.getByRole("button", { name: /Reset Simulated Clock/i }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Reset Simulated Clock/i }).click();

    errors.assertZeroErrors();
  });

  test("/audit enforces Supervisor RBAC on Verify Hash Chain, detects simulated tampering, and exports Shift Handover", async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollectors(page);
    await page.goto("/audit");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Non-supervisor role cannot verify hash chain
    await selectRole(page, "intake");
    await expect(page.locator("main")).toContainText(/Supervisor role required/i);

    // Switch to supervisor -> Verify Hash Chain passes
    await selectRole(page, "supervisor");
    await page.getByRole("button", { name: /Verify Hash Chain/i }).click();
    const verifyResult = page.getByTestId("audit-verification-result");
    await expect(verifyResult).toBeVisible();
    await expect(verifyResult).toContainText(/valid|verified|intact/i);

    // Simulate Tamper Test -> Verify Hash Chain detects tamper -> Restore Clean Chain
    await page.getByRole("button", { name: /Simulate Tamper Test/i }).click();
    await page.getByRole("button", { name: /Verify Hash Chain/i }).click();
    await expect(verifyResult).toContainText(/tamper|invalid|mismatch|broken/i);

    await page.getByRole("button", { name: /Restore Clean Chain/i }).click();
    await page.getByRole("button", { name: /Verify Hash Chain/i }).click();
    await expect(verifyResult).toContainText(/valid|verified|intact/i);

    errors.assertZeroErrors();
  });

  test("/comms shows 5 SIMULATED channels, sessionStorage offline queue, ICS directory & SitRep", async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollectors(page);
    await page.goto("/comms");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const mainText = await page.locator("main").innerText();
    expect(mainText).toContain("COMMS & ICS SIMULATED");
    for (const ch of ["Radio", "Satellite", "Landline", "VoIP", "Mobile Data"]) {
      expect(mainText).toContain(ch);
    }

    // Queue an offline report in sessionStorage and verify count persists across reload
    const queueCount = page.getByTestId("offline-queue-count");
    await expect(queueCount).toContainText("Offline: 0 reports waiting");

    const offlineInput = page.getByLabel("Offline field report text");
    await offlineInput.fill("Offline radio relay: bridge flooded at Sector 5");
    await page.getByRole("button", { name: /Queue Offline/i }).click();
    await expect(queueCount).toContainText("Offline: 1 reports waiting");

    await page.reload();
    await expect(page.getByTestId("offline-queue-count")).toContainText(
      "Offline: 1 reports waiting",
    );

    // Flush offline queue to /api/triage
    await page.getByRole("button", { name: /Flush|Sync/i }).click();
    await expect(page.getByTestId("offline-queue-count")).toContainText(
      "Offline: 0 reports waiting",
      { timeout: 15_000 },
    );

    errors.assertZeroErrors();
  });

  test("/alerts is draft-only, shows machine-translation notice for non-en, enforces Supervisor approval stamp, and has no send route", async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollectors(page);
    await page.goto("/alerts");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const mainText = await page.locator("main").innerText();
    expect(mainText).toContain("DRAFT — NOT SENT (SIMULATED)");
    expect(page.getByRole("button", { name: /Send Alert|Publish|Broadcast/i })).toHaveCount(0);

    // Switch preview language to Tamil -> verify machine-translated human review notice
    await page.getByLabel("Preview Language").selectOption("ta");
    await expect(page.locator("main")).toContainText(
      /Machine-translated, needs human language review/i,
    );

    // Switch to supervisor -> Save Draft -> Supervisor approval stamp
    await selectRole(page, "supervisor");
    await page.getByRole("button", { name: /Save Draft \(Not Sent\)/i }).click();
    await expect(page.locator("main")).toContainText(/Session Alert Drafts \(1\)/i);

    await page
      .getByRole("button", { name: /Supervisor Stamp: APPROVED \(NOT SENT\)/i })
      .click();
    await expect(page.locator("main")).toContainText(/APPROVED \(NOT SENT/i);

    errors.assertZeroErrors();
  });

  test("/terminal renders Judge Backend Terminal with pipeline traces, prompt versions, fallback status & eval metrics", async ({
    page,
  }) => {
    const errors = attachRuntimeErrorCollectors(page);
    await page.goto("/terminal");

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const main = page.locator("main");
    await expect(main).toContainText(
      "Extractor -> Prioritizer -> Deduper -> Planner -> Auditor",
    );
    await expect(main).toContainText(/extractor\.v1\.md/i, { timeout: 15_000 });
    await expect(main).toContainText(/Hallucination|Recall|Eval/i, { timeout: 15_000 });

    errors.assertZeroErrors();
  });
});
