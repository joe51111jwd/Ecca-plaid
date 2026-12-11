import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  createApPayoutProvider,
  createStripeConnectDisbursementProvider,
  createStripeIssuingProvider,
  verifyApPayoutWebhook,
} from "./index";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

describe("real disbursement providers (Stripe Issuing, Stripe Connect, AP Payout)", () => {
  it("Stripe Issuing: creates SGO company cardholder, issues single-use virtual card, reveals on demand, cancels, and checks status", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u}`);
      if (u.endsWith("/issuing/cardholders")) return jsonResponse({ id: "ich_sgo_1" });
      if (u.endsWith("/issuing/cards") && init?.method === "POST") {
        expect(String(init.body)).toContain("spending_controls%5Bspending_limits%5D%5B0%5D%5Bamount%5D=39900");
        return jsonResponse({ id: "ic_card_1", brand: "Visa", last4: "4242", exp_month: 12, exp_year: 2027, status: "active" });
      }
      if (u.includes("/issuing/cards/ic_card_1?expand")) {
        return jsonResponse({ id: "ic_card_1", number: "4242424242424242", cvc: "789" });
      }
      if (u.endsWith("/issuing/cards/ic_card_1") && init?.method === "POST") {
        return jsonResponse({ id: "ic_card_1", status: "canceled" });
      }
      if (u.endsWith("/issuing/cards/ic_card_1")) return jsonResponse({ id: "ic_card_1", status: "active" });
      if (u.includes("/issuing/transactions?card=ic_card_1")) return jsonResponse({ data: [{ id: "ipi_1" }] });
      return jsonResponse({}, 404);
    });

    const provider = createStripeIssuingProvider({ secretKey: "sk_test_123", fetch: fetchMock });
    expect(provider.name).toBe("stripe_issuing");
    expect(provider.simulated).toBe(true);

    const card = await provider.issueCard({
      disbursementId: "dsb_1",
      amountCents: 39_900,
      merchantLock: { name: "NovaMath AI Tutor", host: "novamath.edu" },
      expiresAt: new Date("2027-12-31T00:00:00Z"),
      cardholder: { sgoOrgId: "org_sgo_1", name: "Lone Star SGO" },
    });
    expect(card).toMatchObject({ providerRef: "ic_card_1", brand: "Visa", last4: "4242" });

    const secret = await provider.revealCard("ic_card_1");
    expect(secret).toEqual({ number: "4242424242424242", cvc: "789" });

    expect(await provider.status("ic_card_1")).toEqual({ status: "settled" });
    await provider.cancelCard("ic_card_1");
    expect(calls.some((c) => c.includes("POST") && c.includes("/issuing/cards/ic_card_1"))).toBe(true);
  });

  it("Stripe Connect: transfers directly to connected vendor account and checks transfer status", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url);
      if (u.endsWith("/transfers") && init?.method === "POST") {
        expect(String(init.body)).toContain("destination=acct_vendor_1");
        return jsonResponse({ id: "tr_123", reversed: false });
      }
      if (u.endsWith("/transfers/tr_123")) return jsonResponse({ id: "tr_123", reversed: false });
      return jsonResponse({}, 404);
    });

    const provider = createStripeConnectDisbursementProvider({ secretKey: "sk_live_abc", fetch: fetchMock });
    expect(provider.simulated).toBe(false);
    const po = await provider.createVendorPayout({
      disbursementId: "dsb_2",
      payoutCents: 39_900,
      speed: "standard",
      payee: { legalName: "NovaMath Inc." },
      destinationAccountId: "acct_vendor_1",
    });
    expect(po).toMatchObject({ providerRef: "tr_123", status: "settled" });
    expect(await provider.status("tr_123")).toEqual({ status: "settled" });
  });

  it("AP Payout Partner: issues virtual cards, creates payouts, and verifies HMAC-SHA256 webhooks", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url);
      if (u.endsWith("/v1/cards") && init?.method === "POST") {
        return jsonResponse({ id: "ap_card_1", brand: "Mastercard", last4: "8811", exp_month: 11, exp_year: 2027 });
      }
      if (u.endsWith("/v1/payouts") && init?.method === "POST") {
        return jsonResponse({ id: "ap_po_1", status: "processing", account_label: "ACH ****4412" });
      }
      if (u.endsWith("/v1/disbursements/ap_po_1")) return jsonResponse({ id: "ap_po_1", status: "settled" });
      return jsonResponse({}, 404);
    });

    const provider = createApPayoutProvider({
      baseUrl: "https://sandbox.payabli.example",
      apiKey: "ap_key",
      webhookSecret: "ap_wh_sec",
      fetch: fetchMock,
    });
    const card = await provider.issueCard({
      disbursementId: "dsb_3",
      amountCents: 25_000,
      merchantLock: { name: "Math Lab", host: "mathlab.org" },
      expiresAt: new Date("2027-11-30T00:00:00Z"),
      cardholder: { sgoOrgId: "org_1", name: "Lone Star SGO" },
    });
    expect(card.last4).toBe("8811");

    const po = await provider.createVendorPayout({
      disbursementId: "dsb_4",
      payoutCents: 25_000,
      speed: "instant",
      payee: { legalName: "Math Lab LLC" },
    });
    expect(po).toMatchObject({ providerRef: "ap_po_1", status: "processing", accountLabel: "ACH ****4412" });
    expect(await provider.status("ap_po_1")).toEqual({ status: "settled" });

    const rawBody = JSON.stringify({ provider_ref: "ap_po_1", disbursement_id: "dsb_4", status: "paid", settled_amount_cents: 25_000 });
    const sig = `sha256=${createHmac("sha256", "ap_wh_sec").update(rawBody).digest("hex")}`;
    const evt = verifyApPayoutWebhook(rawBody, new Headers({ "x-disbursement-signature": sig }), "ap_wh_sec");
    expect(evt).toMatchObject({ providerRef: "ap_po_1", disbursementId: "dsb_4", status: "settled", settledAmountCents: 25_000 });

    expect(() => verifyApPayoutWebhook(rawBody, new Headers({ "x-disbursement-signature": "sha256=bad" }), "ap_wh_sec")).toThrow();
  });
});
