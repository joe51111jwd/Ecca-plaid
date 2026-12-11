import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { newId } from "@/lib/ids";
import { startStripeConnectOnboarding, syncStripeConnectStatus } from "@/server/payments";
import { useTestDb } from "../../../tests/helpers/db";
import { accrueMonthlyPlatformFees, generateMonthlyInvoices, generateSgoFeeInvoices, listSgoFeeInvoices, markSgoFeeInvoicePaid } from "./index";

describe("Stripe Connect onboarding, $500/mo + 10% business billing, and SGO fee invoicing", () => {
  useTestDb();

  beforeEach(() => {
    setTestNow(new Date("2026-12-10T18:00:00.000Z"));
  });

  afterEach(() => {
    setTestNow(null);
    delete process.env.PAYMENTS_PROVIDER;
    delete process.env.STRIPE_SECRET_KEY;
  });

  it("completes sandbox and real Stripe Connect onboarding for SGOs and businesses", async () => {
    const db = await getDb();
    const sgoOrgId = newId("org");
    const bizOrgId = newId("org");
    await db.insert(schema.organizations).values([
      { id: sgoOrgId, type: "sgo", name: "Connect SGO", slug: "connect-sgo", status: "active" },
      { id: bizOrgId, type: "business", name: "NovaMath AI", slug: "novamath-connect", status: "active" },
    ]);
    await db.insert(schema.sgoProfiles).values({ orgId: sgoOrgId, displayName: "Connect SGO", state: "TX", supportEmail: "ops@connect-sgo.org" });
    await db.insert(schema.businessProfiles).values({
      orgId: bizOrgId,
      displayName: "NovaMath AI",
      vendorType: "tutoring",
      billingEmail: "billing@novamath.edu",
      publishableKey: "pk_test_connect_1",
      monthlyPlatformFeeCents: 50_000,
      successFeeBps: 1000,
    });

    // Sandbox instant link
    const sbx = await startStripeConnectOnboarding({
      orgId: sgoOrgId,
      orgKind: "sgo",
      actor: { type: "system" },
    });
    expect(sbx.simulated).toBe(true);
    expect(sbx.connected).toBe(true);
    expect(sbx.accountId).toMatch(/^acct_sbx_/);

    // Real Stripe Express link via mocked fetch
    process.env.PAYMENTS_PROVIDER = "stripe";
    process.env.STRIPE_SECRET_KEY = "sk_test_connect_real";
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url);
      if (u.endsWith("/accounts") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "acct_real_123" }), { status: 200 });
      }
      if (u.endsWith("/account_links") && init?.method === "POST") {
        return new Response(JSON.stringify({ url: "https://connect.stripe.com/setup/e/acct_real_123" }), { status: 200 });
      }
      if (u.endsWith("/accounts/acct_real_123")) {
        return new Response(JSON.stringify({ id: "acct_real_123", charges_enabled: true, payouts_enabled: true, details_submitted: true }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });

    const liveLink = await startStripeConnectOnboarding({
      orgId: bizOrgId,
      orgKind: "business",
      actor: { type: "system" },
      fetch: fetchMock,
    });
    expect(liveLink.accountId).toBe("acct_real_123");
    expect(liveLink.onboardingUrl).toBe("https://connect.stripe.com/setup/e/acct_real_123");

    const synced = await syncStripeConnectStatus({ orgId: bizOrgId, orgKind: "business", fetch: fetchMock });
    expect(synced.connected).toBe(true);
    expect(synced.payoutsEnabled).toBe(true);
  });

  it("bills $500/mo platform fee + 10% success fee on the business monthly invoice", async () => {
    const db = await getDb();
    const bizOrgId = newId("org");
    await db.insert(schema.organizations).values({ id: bizOrgId, type: "business", name: "NovaMath", slug: "novamath-billing", status: "active" });
    await db.insert(schema.businessProfiles).values({
      orgId: bizOrgId,
      displayName: "NovaMath",
      vendorType: "tutoring",
      billingEmail: "billing@novamath.edu",
      publishableKey: "pk_test_novamath_bill",
      monthlyPlatformFeeCents: 50_000, // $500/mo
      successFeeBps: 1000, // 10%
    });
    // Prior-month 10% success fee on $399 booking = $39.90 (3990 cents)
    await db.insert(schema.feeLedger).values({
      id: newId("fee"),
      payerOrgId: bizOrgId,
      kind: "business_success_fee",
      mode: "test",
      amountCents: 3_990,
      status: "accrued",
      description: "10% success fee for NovaMath annual plan ($399.00)",
      createdAt: new Date("2026-11-15T12:00:00.000Z"),
    });

    const run = await generateMonthlyInvoices();
    const testInv = run.created.find((c) => c.businessOrgId === bizOrgId && c.mode === "test");
    expect(testInv).toBeDefined();
    expect(testInv!.totalCents).toBe(53_990); // $500.00 + $39.90
    expect(testInv!.lineCount).toBe(2);

    // Idempotent second run does not duplicate monthly platform fee
    const dupes = await accrueMonthlyPlatformFees("2026-11", "test");
    expect(dupes).toBe(0);
  });

  it("generates and settles SGO administrative fee invoices from accrued request_sgo_fee rows", async () => {
    const db = await getDb();
    const sgoOrgId = newId("org");
    await db.insert(schema.organizations).values({ id: sgoOrgId, type: "sgo", name: "Lone Star SGO", slug: "ls-sgo-inv", status: "active" });
    await db.insert(schema.sgoProfiles).values({ orgId: sgoOrgId, displayName: "Lone Star SGO", state: "TX" });
    await db.insert(schema.feeLedger).values([
      {
        id: newId("fee"),
        payerOrgId: sgoOrgId,
        kind: "request_sgo_fee",
        mode: "test",
        amountCents: 1_250,
        status: "accrued",
        description: "Purchase request fee (operating funds)",
        createdAt: new Date("2026-11-20T12:00:00.000Z"),
      },
      {
        id: newId("fee"),
        payerOrgId: sgoOrgId,
        kind: "sgo_platform_fee",
        mode: "test",
        amountCents: 2_500,
        status: "accrued",
        description: "Donor-side platform fee (operating funds)",
        createdAt: new Date("2026-11-21T12:00:00.000Z"),
      },
    ]);

    const res = await generateSgoFeeInvoices();
    expect(res.created).toHaveLength(1);
    expect(res.created[0].totalCents).toBe(3_750);
    expect(res.created[0].lineCount).toBe(2);

    const list = await listSgoFeeInvoices(sgoOrgId, "test");
    expect(list).toHaveLength(1);
    expect(list[0].invoice.status).toBe("open");

    const paid = await markSgoFeeInvoicePaid(list[0].invoice.id, { type: "system" });
    expect(paid.status).toBe("paid");
    expect(paid.paidAt).not.toBeNull();
  });
});
