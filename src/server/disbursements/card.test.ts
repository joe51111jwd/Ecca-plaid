/**
 * The wallet card on the sandbox provider: issuing (no number stored), reveal authorization and its audit, capture
 * within the exact-amount limit and the merchant lock, declines, cancel and expiry, then the mandatory receipt, refund
 * arithmetic and closing. Fails closed in live mode and production. Everything is SYNTHETIC.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { acceptReceipt, approveRequest, getFamilyRequest, recordRefund, submitReceipt } from "@/server/requests";
import { fakeVerification, inReview, REQ_TEST_NOW, staff, uniquePdf, userByEmail } from "@/server/requests/test-support";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf } from "../verifications/test-support";
import { issueCard, merchantMatches, revealCard, simulateCapture, simulateDecline } from "./card";
import { cancelCard } from "./manage";
import { luhnValid, setDisbursementProviderForTests, sandboxProvider } from "./provider";
import { sweepDisbursements } from "./sync";
import { approvedRequest, auditActions, awardOf, disbursementRow, eventCount, makeAcceptingSgo, makeTestFamily, requestRow } from "./test-support";

async function ownerOf(sgo: { ownerEmail: string }) {
  return { userId: (await userByEmail(sgo.ownerEmail)).id, mode: "test" as const, request: { ip: "198.51.100.20", userAgent: "vitest-owner" } };
}

describe("wallet card", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    setTestNow(null);
    setDisbursementProviderForTests(null);
    vi.restoreAllMocks();
  });

  it("issues one card held by the SGO with an exact-amount limit and a merchant lock; never stores the number", async () => {
    const f = await approvedRequest("wallet_card");
    const card = await issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer);
    expect(card).toMatchObject({ status: "issued", method: "wallet_card", route: "wallet_card", simulated: true, amountCents: 125_000 });
    expect(card.card).toMatchObject({ brand: "Sandbox", cardholder: "sgo", merchantLock: { name: "Synthetic Tutoring Co", host: "synthetic-tutoring.example.com" }, declines: 0 });
    expect(card.card!.last4).toMatch(/^\d{4}$/);
    expect(card.expiresAt!.toISOString()).toBe(addMs(new Date(REQ_TEST_NOW), 14 * MS.day).toISOString());
    const owner = await ownerOf(f.sgo);
    const revealed = await revealCard(f.sgo.orgId, card.id, owner);
    expect(revealed.number).toMatch(/^0000\d{12}$/);
    expect(luhnValid(revealed.number)).toBe(false);
    expect(revealed.number.endsWith(card.card!.last4!)).toBe(true);
    const db = await getDb();
    const rows = await db.select().from(schema.disbursements);
    const everything = JSON.stringify([rows, await db.select().from(schema.auditLogs), await db.select().from(schema.requestEvents)]);
    expect(everything).not.toContain(revealed.number);
    expect(everything).not.toContain(revealed.number.slice(0, 12));
    // One live card per request.
    expect((await errorOf(issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer))).details).toMatchObject({ reason: "payment_exists" });
  });

  it("a card issued while its payment was canceled is canceled at the provider, never left usable", async () => {
    const f = await approvedRequest("wallet_card");
    const canceled: string[] = [];
    let issuedRef: string | null = null;
    setDisbursementProviderForTests({
      ...sandboxProvider,
      issueCard: async (input) => {
        // The SGO cancels the pending payment while the provider is still issuing the card.
        await cancelCard(f.sgo.orgId, input.disbursementId, { reason: "SYNTHETIC: racing cancel" }, f.reviewer);
        const issued = await sandboxProvider.issueCard(input);
        issuedRef = issued.providerRef;
        return issued;
      },
      cancelCard: async (ref) => void canceled.push(ref),
    });
    expect(await errorOf(issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer))).toMatchObject({ code: "conflict", details: { reason: "concurrent_change" } });
    expect(issuedRef).not.toBeNull();
    expect(canceled).toEqual([issuedRef]);
    const db = await getDb();
    const rows = await db.select().from(schema.disbursements).where(eq(schema.disbursements.requestId, f.requestId));
    expect(rows).toEqual([expect.objectContaining({ status: "canceled", providerRef: null })]);
    expect((await requestRow(f.requestId)).status).toBe("approved");
  });

  it("reveal: owner and admin only, audited every time; reviewers, viewers and other organizations refused", async () => {
    const f = await approvedRequest("wallet_card");
    const card = await issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const owner = await ownerOf(f.sgo);
    const admin = await staff(f.sgo, "admin", "card-admin@example.org");
    const viewer = await staff(f.sgo, "viewer", "card-viewer@example.org");
    expect((await errorOf(revealCard(f.sgo.orgId, card.id, f.reviewer))).code).toBe("forbidden");
    expect((await errorOf(revealCard(f.sgo.orgId, card.id, viewer))).code).toBe("forbidden");
    await revealCard(f.sgo.orgId, card.id, owner);
    await revealCard(f.sgo.orgId, card.id, admin);
    await revealCard(f.sgo.orgId, card.id, admin);
    const db = await getDb();
    const reveals = (await db.select().from(schema.auditLogs)).filter((a) => a.action === "disbursement.card_reveal");
    expect(reveals).toHaveLength(3);
    expect(reveals.map((a) => a.actorId).sort()).toEqual([owner.userId, admin.userId, admin.userId].sort());
    expect(reveals.every((a) => a.ip !== null)).toBe(true);
    const other = await makeAcceptingSgo("Other Card Synthetic Fund");
    const otherOwner = await ownerOf(other);
    expect((await errorOf(revealCard(other.orgId, card.id, otherOwner))).code).toBe("not_found");
    expect((await errorOf(revealCard(f.sgo.orgId, card.id, { ...owner, mode: "live" }))).code).toBe("not_found");
    // Not after it was used.
    await simulateCapture(f.sgo.orgId, card.id, {}, f.reviewer);
    expect((await errorOf(revealCard(f.sgo.orgId, card.id, owner))).details).toMatchObject({ reason: "card_not_issued" });
  });

  it("capture: declines over the limit and at another merchant; settles within them; the receipt is then mandatory", async () => {
    const f = await approvedRequest("wallet_card");
    const card = await issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer);
    expect(await simulateCapture(f.sgo.orgId, card.id, { amountCents: 125_001 }, f.reviewer)).toMatchObject({ outcome: "declined", reason: "over_limit" });
    expect(await simulateCapture(f.sgo.orgId, card.id, { merchantName: "Other Synthetic Store" }, f.reviewer)).toMatchObject({ outcome: "declined", reason: "merchant_mismatch" });
    expect(await simulateDecline(f.sgo.orgId, card.id, { reason: "SYNTHETIC issuer decline" }, f.reviewer)).toMatchObject({ status: "issued" });
    expect((await disbursementRow(card.id)).cardDeclines).toBe(3);
    expect((await requestRow(f.requestId)).status).toBe("approved");

    const captured = await simulateCapture(f.sgo.orgId, card.id, { amountCents: 120_000, merchantName: "Synthetic Tutoring Co, LLC" }, f.reviewer);
    expect(captured).toMatchObject({ outcome: "captured", requestStatus: "paid", disbursement: { status: "settled", settledAmountCents: 120_000 } });
    const paid = await requestRow(f.requestId);
    expect(paid).toMatchObject({ status: "paid", paidAmountCents: 120_000, receiptRequired: true, receiptAcceptedCents: 0 });
    expect(paid.receiptDueAt!.toISOString()).toBe("2026-12-30T16:00:00.000Z");
    expect((await awardOf(f.requestId)).status).toBe("paid");
    expect(await simulateCapture(f.sgo.orgId, card.id, {}, f.reviewer)).toMatchObject({ outcome: "declined", reason: "card_not_active" });
    expect((await getFamilyRequest(f.requestId, f.family.actor)).nextStep).toMatchObject({ code: "upload_receipt" });

    // The receipt shows less than was charged: the difference is due back to the SGO (from the vendor, never the family).
    const receipt = await submitReceipt(f.requestId, { bytes: uniquePdf("card-receipt"), filename: "receipt.pdf", contentType: "application/pdf", amountCents: 110_000 }, f.family.actor);
    expect(await eventCount(f.sgo.orgId, "request.receipt_submitted")).toBe(1);
    expect((await getFamilyRequest(f.requestId, f.family.actor)).nextStep.code).toBe("receipt_under_review");
    const afterAccept = await acceptReceipt(f.sgo.orgId, f.requestId, receipt.id, { receiptAmountCents: 110_000 }, f.reviewer);
    expect(afterAccept).toMatchObject({ status: "paid", receiptAcceptedCents: 110_000, excessCents: 10_000, excessReturnedCents: 0 });
    const familyView = await getFamilyRequest(f.requestId, f.family.actor);
    expect(familyView.nextStep.code).toBe("nothing_needed");
    expect(JSON.stringify(familyView)).not.toMatch(/refund|owe/i);

    expect((await errorOf(recordRefund(f.sgo.orgId, f.requestId, { amountCents: 10_001, reference: "SYN-DEP-1", receivedOn: "2026-11-30" }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(recordRefund(f.sgo.orgId, f.requestId, { amountCents: 100, reference: "SYN-DEP-1", receivedOn: "2026-12-01" }, f.reviewer))).code).toBe("validation_failed");
    const partly = await recordRefund(f.sgo.orgId, f.requestId, { amountCents: 4_000, reference: "SYN-DEP-1", receivedOn: "2026-11-30" }, f.reviewer);
    expect(partly).toMatchObject({ status: "paid", excessReturnedCents: 4_000 });
    const done = await recordRefund(f.sgo.orgId, f.requestId, { amountCents: 6_000, reference: "SYN-DEP-2", receivedOn: "2026-11-30" }, f.reviewer);
    expect(done).toMatchObject({ status: "closed", closeReason: "completed", excessReturnedCents: 10_000 });
    expect(await eventCount(f.sgo.orgId, "request.closed")).toBe(1);
    expect((await errorOf(recordRefund(f.sgo.orgId, f.requestId, { amountCents: 1, reference: "SYN-DEP-3", receivedOn: "2026-11-30" }, f.reviewer))).details).toMatchObject({ reason: "not_paid" });
    expect(await auditActions("request.refund_received")).toHaveLength(2);
  });

  it("cancel and expiry: an unused card is canceled (at the provider too) and the SGO may issue another", async () => {
    const f = await approvedRequest("wallet_card");
    const canceled: string[] = [];
    setDisbursementProviderForTests({ ...sandboxProvider, cancelCard: async (ref) => void canceled.push(ref) });
    const first = await issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer);
    await cancelCard(f.sgo.orgId, first.id, { reason: "SYNTHETIC: wrong amount" }, f.reviewer);
    expect(await disbursementRow(first.id)).toMatchObject({ status: "canceled", cancelReason: "SYNTHETIC: wrong amount" });
    expect(canceled).toHaveLength(1);
    const second = await issueCard(f.sgo.orgId, f.requestId, { amountCents: 100_000 }, f.reviewer);
    expect(second.amountCents).toBe(100_000);
    setTestNow(addMs(new Date(REQ_TEST_NOW), 14 * MS.day + MS.minute));
    expect(await simulateCapture(f.sgo.orgId, second.id, {}, f.reviewer)).toMatchObject({ outcome: "declined", reason: "card_expired" });
    expect(await sweepDisbursements()).toMatchObject({ cardsExpired: 1 });
    expect(await disbursementRow(second.id)).toMatchObject({ status: "canceled", cancelReason: "card_expired" });
    expect(canceled).toHaveLength(2);
    expect((await requestRow(f.requestId)).status).toBe("approved");
  });

  it("a provider failure while issuing records a failed payment and charges nothing", async () => {
    const f = await approvedRequest("wallet_card");
    setDisbursementProviderForTests({ ...sandboxProvider, issueCard: async () => Promise.reject(new Error("SYNTHETIC outage")) });
    const res = await errorOf(issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer));
    expect(res.code).toBe("not_available");
    const db = await getDb();
    const [row] = await db.select().from(schema.disbursements).where(eq(schema.disbursements.requestId, f.requestId));
    expect(row).toMatchObject({ status: "failed", failureReason: "provider_error", cardLast4: null });
  });

  it("refuses: another route, more than approved, a viewer; simulations only for sandbox test cards", async () => {
    const f = await approvedRequest("vendor_direct");
    expect((await errorOf(issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer))).details).toMatchObject({ reason: "route_mismatch" });
    const g = await approvedRequest("wallet_card", { sgo: f.sgo, family: await makeTestFamily("card-two@example.com") });
    expect((await errorOf(issueCard(f.sgo.orgId, g.requestId, { amountCents: 125_001 }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(issueCard(f.sgo.orgId, g.requestId, { amountCents: 0 }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(issueCard(f.sgo.orgId, g.requestId, {}, await staff(f.sgo, "viewer", "v2@example.org")))).code).toBe("forbidden");
    expect(merchantMatches({ name: "Synthetic Tutoring Co", host: "synthetic-tutoring.example.com" }, "https://www.synthetic-tutoring.example.com/checkout")).toBe(true);
    expect(merchantMatches({ name: "Synthetic Tutoring Co", host: null }, "")).toBe(false);
    // Company suffixes and punctuation do not matter; a different name does.
    expect(merchantMatches({ name: "Synthetic Tutoring Co", host: null }, "SYNTHETIC TUTORING, LLC")).toBe(true);
    expect(merchantMatches({ name: "Synthetic Tutoring Co", host: null }, "Synthetic Tutors")).toBe(false);
    expect(merchantMatches({ name: "Synthetic Tutoring Co", host: "synthetic-tutoring.example.com" }, "synthetic-tutoring.example.com.evil.example")).toBe(false);
  });

  describe("fails closed", () => {
    it("live mode: the wallet route cannot even be approved, and no card can be issued", async () => {
      const sgo = await makeAcceptingSgo("Live Card Synthetic Fund");
      const family = await makeTestFamily("live-card@example.com");
      await fakeVerification(sgo.orgId, family, { mode: "live" });
      const view = await inReview(family, sgo, { mode: "live" });
      const rev = { userId: (await userByEmail(sgo.reviewerEmail)).id, mode: "live" as const };
      const res = await errorOf(approveRequest(sgo.orgId, view.id, { amountCents: 1_000, route: "wallet_card" }, rev));
      expect(res.details).toMatchObject({ reason: "route_not_allowed", route: "wallet_card" });
      expect(res.message).toMatch(/contracted card or payout partner/);
    });

    it("production: a sandbox card cannot be captured, and the wallet route cannot be approved", async () => {
      const f = await approvedRequest("wallet_card");
      const card = await issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer);
      const family = await makeTestFamily("prod-card@example.com");
      await fakeVerification(f.sgo.orgId, family);
      const view = await inReview(family, f.sgo, { vendorReference: "INV-PROD", amountCents: 70_000 });
      vi.stubEnv("NODE_ENV", "production");
      try {
        expect((await errorOf(simulateCapture(f.sgo.orgId, card.id, {}, f.reviewer))).details).toMatchObject({ reason: "production_sandbox" });
        expect((await errorOf(issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer))).details).toMatchObject({ reason: "production_sandbox" });
        expect((await errorOf(approveRequest(f.sgo.orgId, view.id, { amountCents: 70_000, route: "wallet_card" }, f.reviewer))).details).toMatchObject({ reason: "route_not_allowed" });
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });
});
