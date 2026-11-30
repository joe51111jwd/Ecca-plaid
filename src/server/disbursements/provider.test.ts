/**
 * The sandbox provider and the fail-closed gate, without a database.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { paymentPartnerAvailability } from "@/server/requests";
import { instantPayoutFee } from "./internal";
import { luhnValid, providerFor, requireDisbursementProvider, sandboxCardNumber, sandboxPayoutSettlesAt, sandboxProvider } from "./provider";

const NOW = new Date("2026-11-30T16:00:00.000Z");

describe("sandbox provider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setTestNow(null);
  });

  it("luhnValid matches the published algorithm", () => {
    // Synthetic test numbers from the card networks' public documentation pass; a changed digit fails.
    expect(luhnValid("4111111111111111")).toBe(true);
    expect(luhnValid("4111111111111112")).toBe(false);
    expect(luhnValid("79927398713")).toBe(true);
    expect(luhnValid("")).toBe(false);
    expect(luhnValid("4111-1111")).toBe(false);
  });

  it("display numbers start with zeros, end in the card's last four and never pass the Luhn check", () => {
    for (let i = 0; i < 500; i++) {
      const ref = `sbx_card_SYNTHETIC${String(i).padStart(10, "0")}`;
      const n = sandboxCardNumber(ref);
      expect(n).toMatch(/^0000\d{12}$/);
      expect(luhnValid(n)).toBe(false);
      expect(sandboxCardNumber(ref)).toBe(n);
    }
  });

  it("issues a card with brand, last four and expiry only; the number comes back only on reveal", async () => {
    const card = await sandboxProvider.issueCard({ disbursementId: "dsb_SYNTHETIC", amountCents: 5_000, merchantLock: { name: "Synthetic Co", host: null }, expiresAt: new Date("2027-03-15T00:00:00Z"), cardholder: { sgoOrgId: "org_SYNTHETIC", name: "Synthetic Fund" } });
    expect(Object.keys(card).sort()).toEqual(["brand", "expMonth", "expYear", "last4", "providerRef"]);
    expect(card).toMatchObject({ brand: "Sandbox", expMonth: 3, expYear: 2027 });
    const secret = await sandboxProvider.revealCard(card.providerRef);
    expect(secret.number.slice(-4)).toBe(card.last4);
    expect(await sandboxProvider.status(card.providerRef)).toEqual({ status: "issued" });
    await expect(sandboxProvider.revealCard("not-a-card")).rejects.toThrow();
    await expect(sandboxProvider.issueCard({ disbursementId: "x", amountCents: 0, merchantLock: { name: "x", host: null }, expiresAt: NOW, cardholder: { sgoOrgId: "o", name: "n" } })).rejects.toThrow();
  });

  it("payouts settle by time: instant in a minute, standard in two days", async () => {
    setTestNow(NOW);
    const instant = await sandboxProvider.createVendorPayout({ disbursementId: "dsb_A", payoutCents: 1_000, speed: "instant", payee: { legalName: "Synthetic" } });
    const standard = await sandboxProvider.createVendorPayout({ disbursementId: "dsb_B", payoutCents: 1_000, speed: "standard", payee: { legalName: "Synthetic" } });
    expect(instant.settlesAt.toISOString()).toBe(addMs(NOW, MS.minute).toISOString());
    expect(standard.settlesAt.toISOString()).toBe(addMs(NOW, 2 * MS.day).toISOString());
    expect(sandboxPayoutSettlesAt(standard.providerRef)?.toISOString()).toBe(standard.settlesAt.toISOString());
    expect(await sandboxProvider.status(standard.providerRef)).toEqual({ status: "processing" });
    setTestNow(standard.settlesAt);
    expect(await sandboxProvider.status(standard.providerRef)).toEqual({ status: "settled" });
    await expect(sandboxProvider.status("sbx_po_x")).rejects.toThrow();
    expect(() => providerFor("stripe_issuing")).toThrow();
  });

  it("instant payout fee rounds half up to the cent", () => {
    expect(instantPayoutFee(125_000, 100)).toBe(1_250);
    expect(instantPayoutFee(10_050, 125)).toBe(126); // 125.625
    expect(instantPayoutFee(1, 125)).toBe(0);
  });

  describe("fails closed", () => {
    it("live mode is never available", () => {
      expect(paymentPartnerAvailability("live")).toMatchObject({ available: false, reason: "live_mode" });
      expect(() => requireDisbursementProvider("live")).toThrow(/contracted card or payout partner/);
    });
    it("production with the sandbox is never available, even for test data", () => {
      vi.stubEnv("NODE_ENV", "production");
      expect(paymentPartnerAvailability("test")).toMatchObject({ available: false, reason: "production_sandbox" });
      try {
        requireDisbursementProvider("test");
        expect.unreachable();
      } catch (e) {
        expect(e).toMatchObject({ code: "not_available", details: { reason: "production_sandbox" } });
      }
    });
    it("a disabled provider is never available", () => {
      vi.stubEnv("DISBURSEMENTS_PROVIDER", "disabled");
      expect(paymentPartnerAvailability("test")).toMatchObject({ available: false, reason: "provider_disabled" });
    });
    it("test mode outside production with the sandbox is available", () => {
      expect(paymentPartnerAvailability("test")).toEqual({ available: true });
      expect(requireDisbursementProvider("test").simulated).toBe(true);
    });
  });
});
