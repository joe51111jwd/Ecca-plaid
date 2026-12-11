/**
 * End-to-end verification of Passport's instant architecture and all connected flows:
 *  1. Public eligibility preview API across nationwide HUD FY26 counties & 31 participating states.
 *  2. EdTech founder landing page (/edtech) with 1-line <passport-button> snippet & pricing.
 *  3. Full <passport-button> drop-in modal checkout on /demo/edtech:
 *     click button -> modal opens in-place -> Step 1 live ZIP preview -> Step 2 instant payroll
 *     verification -> synchronous verification + Ed25519 evidence pack + SGO standing auto-approval ->
 *     Step 3 "$0.00 due today" -> parent EdTech checkout immediately unlocks enrollment & logs
 *     `passport:checkout:approved`.
 *  4. Community Giving Circles (/circles and /circles/austin-stem-circle) with non-earmarking notice.
 *  5. Unified Connections Diagnostics Hub (/admin/connections) and gated /api/health?detail=1.
 */
import { expect, test } from "@playwright/test";
import { ADMIN_EMAIL, signIn } from "./helpers";

test("eligibility preview API resolves TX county, FL participating state, and CA non-participating state", async ({ request }) => {
  const tx = await request.get("/api/embed/eligibility-preview?zip=78701&size=4");
  expect(tx.ok()).toBeTruthy();
  const txBody = await tx.json();
  expect(txBody).toMatchObject({
    state: "TX",
    countyName: "Travis County",
    participating2027: true,
    provisional: true,
    familySize: 4,
  });
  expect(txBody.limitCents).toBeGreaterThan(20_000_000);

  const fl = await request.get("/api/embed/eligibility-preview?state=FL&size=4");
  expect(fl.ok()).toBeTruthy();
  const flBody = await fl.json();
  expect(flBody).toMatchObject({ state: "FL", participating2027: true, provisional: true });
  expect(flBody.limitRangeCents.min).toBeGreaterThan(10_000_000);
  expect(flBody.limitRangeCents.max).toBeGreaterThanOrEqual(flBody.limitRangeCents.min);

  const ca = await request.get("/api/embed/eligibility-preview?state=CA&size=4");
  expect(ca.ok()).toBeTruthy();
  const caBody = await ca.json();
  expect(caBody).toMatchObject({ state: "CA", participating2027: false, provisional: true });
  expect(caBody.limitCents).toBeGreaterThan(15_000_000);
});

test("/edtech renders 1-line <passport-button> snippet, $500/mo + 10% pricing, and 31 states", async ({ page }) => {
  await page.goto("/edtech");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(/<passport-button/).first()).toBeVisible();
  await expect(page.getByText(/\$500/).first()).toBeVisible();
  await expect(page.getByText(/10%/).first()).toBeVisible();
  await expect(page.getByText(/31 advance-election states/i).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /demo/i }).first()).toBeVisible();
});

test("instant <passport-button> EdTech checkout approves in-modal and unlocks $0.00 enrollment, plus Giving Circles & /admin/connections", async ({ page, request, browser }) => {
  test.setTimeout(3 * 60_000);

  // 1. Open NovaMath EdTech checkout demo (self-setup if running on fresh throwaway E2E DB)
  await page.goto("/demo/edtech");
  const setupBtn = page.getByRole("button", { name: "Set up the EdTech demo" });
  if (await setupBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await setupBtn.click();
    await expect(page.getByTestId("novamath-due-today")).toBeVisible({ timeout: 30_000 });
  }

  await expect(page.getByTestId("novamath-due-today")).toHaveText("$399.00");

  // Wait for custom element shadow button inside <passport-button> and click it
  const passportBtn = page.locator("passport-button button.pb-btn");
  await expect(passportBtn).toBeVisible({ timeout: 15_000 });
  await passportBtn.click();

  // Modal opens in-place over /demo/edtech without navigating away
  const modalFrame = page.frameLocator('iframe[title="Passport Scholarship Checkout"]');
  await expect(modalFrame.getByTestId("checkout-step-1")).toBeVisible({ timeout: 20_000 });
  expect(page.url()).toContain("/demo/edtech");

  // Step 1: live ZIP preview resolves Travis County + 2027 participating state
  await expect(modalFrame.getByTestId("eligibility-preview-card")).toContainText("Travis County, TX");
  await expect(modalFrame.getByTestId("eligibility-preview-card")).toContainText("2027 participating state");
  await modalFrame.getByTestId("checkout-continue-step2").click();

  // Step 2: instant payroll verification -> Ed25519 evidence pack -> standing auto-approval
  await expect(modalFrame.getByTestId("checkout-step-2")).toBeVisible();
  await modalFrame.getByTestId("checkout-verify-instant").click();

  // Step 3: instant approval rendered inside modal with $0.00 due today & Ed25519 evidence hash
  await expect(modalFrame.getByTestId("checkout-approved-banner")).toBeVisible({ timeout: 30_000 });
  await expect(modalFrame.getByTestId("checkout-approved-banner")).toContainText("Scholarship approved — $0.00 due today");
  await expect(modalFrame.getByTestId("checkout-approved-banner")).toContainText("Ed25519 signed evidence pack created");
  await expect(modalFrame.getByTestId("checkout-due-today")).toHaveText("$0.00");

  // Return to NovaMath checkout page
  await modalFrame.getByTestId("checkout-done-btn").click();
  await expect(page.locator('[data-passport-modal="true"]')).toHaveCount(0);

  // Parent EdTech page updated immediately via postMessage -> $0.00 due + enrollment unlocked + event logged
  await expect(page.getByTestId("novamath-due-today")).toHaveText("$0.00");
  await expect(page.getByTestId("novamath-enrollment-unlocked")).toContainText("Enrollment unlocked — $0.00 due today!");
  await expect(page.getByTestId("novamath-event-log")).toContainText("passport:checkout:approved");

  // 2. Giving Circles directory & detail page with non-earmarking notice
  await page.goto("/circles");
  await expect(page.getByText("Austin K-12 STEM Giving Circle")).toBeVisible();
  await expect(page.getByText(/earmark/i).first()).toBeVisible();
  await page.getByRole("link", { name: /Austin K-12 STEM Giving Circle|View circle/i }).first().click();
  await page.waitForURL(/\/circles\/austin-stem-circle/);
  await expect(page.getByRole("heading", { level: 1, name: "Austin K-12 STEM Giving Circle" })).toBeVisible();
  await expect(page.getByText(/segregated IRC §25F account/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /Contribute|Give/i }).first()).toBeVisible();

  // 3. Health endpoint gating + /admin/connections live 12-probe control center (fresh context so family cookie does not collide)
  const basicHealth = await request.get("/api/health");
  expect(basicHealth.ok()).toBeTruthy();
  expect(await basicHealth.json()).toEqual({ ok: true });

  const unauthDetail = await request.get("/api/health?detail=1");
  expect(unauthDetail.status()).toBe(401);

  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await signIn(adminPage, ADMIN_EMAIL, "/admin/connections");
  await expect(adminPage.getByRole("heading", { level: 1, name: /Connections/i })).toBeVisible();
  await expect(adminPage.getByRole("heading", { name: "Multi-Rail Income Verification", exact: true })).toBeVisible();
  await expect(adminPage.getByRole("heading", { name: "SGO Standing Auto-Approval Pools", exact: true })).toBeVisible();
  await expect(adminPage.getByRole("heading", { name: "External SGO Platform Bridges", exact: true })).toBeVisible();
  await expect(adminPage.getByRole("heading", { name: "Nationwide HUD FY26 & 2027 States", exact: true })).toBeVisible();

  // Authenticated admin can also fetch /api/health?detail=1
  const adminDetail = await adminPage.request.get("/api/health?detail=1");
  expect(adminDetail.ok()).toBeTruthy();
  const detailJson = await adminDetail.json();
  expect(detailJson.ok).toBe(true);
  expect(detailJson.summary.total).toBe(12);
  expect(detailJson.summary.degraded).toBe(0);
  await adminContext.close();
});
