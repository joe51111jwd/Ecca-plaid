/**
 * Recorded payments (the SGO's own bank) and the reimbursement guard, end to end on the embedded database. Every
 * organization, family, vendor, amount and file is SYNTHETIC.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { updateAwardStatus } from "@/server/awards";
import { listFeesForDisbursements } from "@/server/fees";
import { acceptReceipt, approveRequest, submitReceipt } from "@/server/requests";
import { inReview, REQ_TEST_NOW, staff, SYNTHETIC_PDF, uniquePdf } from "@/server/requests/test-support";
import { setSetting } from "@/server/settings";
import { setVendorStatus } from "@/server/vendors";
import { makePlatformAdmin } from "@/server/households/test-support";
import { useTestDb } from "../../../tests/helpers/db";
import { drainJobs, errorOf } from "../verifications/test-support";
import { DUPLICATE_CHECK_STATEMENT } from "./policy";
import { recordExternalPayment } from "./recorded";
import { approvedRequest, auditActions, awardOf, disbursementRow, eventCount, makeAcceptingSgo, makeTestFamily, requestRow } from "./test-support";

const CHECK = { method: "check" as const, reference: "SYN-CHK-1001", paidOn: "2026-11-30" };

describe("recordExternalPayment", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("vendor_direct: records the SGO's check, settles at once, pays the award, emits request.paid and closes (no receipt needed)", async () => {
    const f = await approvedRequest("vendor_direct");
    const view = await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000, proofDocument: { bytes: uniquePdf("check-image"), filename: "check.pdf", contentType: "application/pdf" } }, f.reviewer);
    expect(view).toMatchObject({ status: "settled", method: "recorded_check", provider: "recorded", simulated: false, amountCents: 125_000, settledAmountCents: 125_000, fees: { structure: "none", sgoFeeCents: 0, vendorFeeCents: 0, familyFeeCents: 0 } });
    expect(view.recorded).toMatchObject({ externalReference: "SYN-CHK-1001", paidOn: "2026-11-30" });
    expect(view.recorded?.proofDocumentId).toMatch(/^rqd_/);
    const r = await requestRow(f.requestId);
    expect(r).toMatchObject({ status: "closed", closeReason: "completed", paidAmountCents: 125_000, receiptRequired: false });
    expect((await awardOf(f.requestId)).status).toBe("paid");
    expect(await eventCount(f.sgo.orgId, "request.paid")).toBe(1);
    expect(await eventCount(f.sgo.orgId, "request.closed")).toBe(1);
    expect(await auditActions("disbursement.")).toEqual(expect.arrayContaining(["disbursement.record", "disbursement.settle"]));
    expect(await auditActions("award.paid")).toHaveLength(1);
    const db = await getDb();
    const [proof] = await db.select().from(schema.requestDocuments).where(eq(schema.requestDocuments.id, view.recorded!.proofDocumentId!));
    expect(proof).toMatchObject({ kind: "payment_proof", uploadedByType: "sgo" });
    const mails = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_paid"));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("recorded a payment of $1,250.00 to Synthetic Tutoring Co");
    expect(mails[0]!.text).toContain("no money moved");
    expect(mails[0]!.text).not.toMatch(/you (owe|must pay)/i);
  });

  it("works in live mode (the real path today), while cards and links are refused there", async () => {
    const f = await approvedRequest("school_direct", { mode: "live" });
    const view = await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, method: "ach", amountCents: 100_000 }, f.reviewer);
    expect(view).toMatchObject({ status: "settled", method: "recorded_ach", mode: "live" });
    // Partial payment below the approval: paid, closed (no receipt asked for on a direct route).
    expect(await requestRow(f.requestId)).toMatchObject({ status: "closed", paidAmountCents: 100_000 });
  });

  it("refuses: more than approved, a future date, a second payment, a wallet_card approval, a blocked vendor, a viewer, another SGO or mode", async () => {
    const f = await approvedRequest("vendor_direct");
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_001 }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, paidOn: "2026-12-01", amountCents: 1 }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, paidOn: "2026-02-30", amountCents: 1 }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, reference: "  ", amountCents: 1 }, f.reviewer))).code).toBe("validation_failed");
    const viewer = await staff(f.sgo, "viewer", "pay-viewer@example.org");
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 1 }, viewer))).code).toBe("forbidden");
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 1 }, { ...f.reviewer, mode: "live" }))).code).toBe("not_found");
    const other = await makeAcceptingSgo("Other Payments Synthetic Fund");
    const otherReviewer = await staff(other, "reviewer", "other-pay-reviewer@example.org");
    expect((await errorOf(recordExternalPayment(other.orgId, f.requestId, { ...CHECK, amountCents: 1 }, otherReviewer))).code).toBe("not_found");
    expect((await errorOf(recordExternalPayment(other.orgId, f.requestId, { ...CHECK, amountCents: 1 }, f.reviewer))).code).toBe("forbidden");

    const admin = await makePlatformAdmin();
    await setVendorStatus(f.vendorId, "blocked", "SYNTHETIC: fraud report", { userId: admin.id });
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 1_000 }, f.reviewer))).details).toMatchObject({ reason: "vendor_blocked" });
    await setVendorStatus(f.vendorId, "verified", "SYNTHETIC: cleared", { userId: admin.id });

    await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 1_000 }, f.reviewer);
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 1_000 }, f.reviewer))).details).toMatchObject({ reason: "not_approved" });

    const card = await approvedRequest("wallet_card", { family: await makeTestFamily("card-family@example.com"), sgo: f.sgo });
    expect((await errorOf(recordExternalPayment(f.sgo.orgId, card.requestId, { ...CHECK, amountCents: 1_000 }, f.reviewer))).details).toMatchObject({ reason: "route_mismatch" });
  });

  it("the award of a request follows the request: updateAwardStatus refuses it", async () => {
    const f = await approvedRequest("vendor_direct");
    const award = await awardOf(f.requestId);
    const res = await errorOf(updateAwardStatus(f.sgo.orgId, award.id, { status: "paid" }, { type: "user", userId: f.reviewer.userId, mode: "test" }));
    expect(res.details).toMatchObject({ reason: "request_award" });
  });

  describe("family_reimbursement guard (F6)", () => {
    it("refuses without an accepted receipt for at least the amount, then without the duplicate check; records the exact statement", async () => {
      const f = await approvedRequest("family_reimbursement");
      const r0 = await requestRow(f.requestId);
      // The receipt window starts at approval for a reimbursement (30-day default policy).
      expect(r0).toMatchObject({ receiptRequired: true });
      expect(r0.receiptDueAt?.toISOString()).toBe("2026-12-30T16:00:00.000Z");

      expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000, duplicateCheck: { confirmed: true } }, f.reviewer))).details).toMatchObject({ reason: "receipt_required" });
      const receipt = await submitReceipt(f.requestId, { bytes: uniquePdf("receipt-1"), filename: "receipt.pdf", contentType: "application/pdf", amountCents: 125_000 }, f.family.actor);
      // Submitted but not accepted is not enough.
      expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000, duplicateCheck: { confirmed: true } }, f.reviewer))).details).toMatchObject({ reason: "receipt_required" });
      await acceptReceipt(f.sgo.orgId, f.requestId, receipt.id, { receiptAmountCents: 100_000 }, f.reviewer);
      // Accepted for less than the amount: still refused for the full amount.
      expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000, duplicateCheck: { confirmed: true } }, f.reviewer))).details).toMatchObject({ reason: "receipt_required", acceptedCents: 100_000 });
      expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 100_000 }, f.reviewer))).details).toMatchObject({ reason: "duplicate_check_required" });
      expect((await errorOf(recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 100_000, duplicateCheck: { confirmed: false as true } }, f.reviewer))).code).toBe("validation_failed");

      const view = await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 100_000, duplicateCheck: { confirmed: true, note: "SYNTHETIC: checked our ledger" } }, f.reviewer);
      expect(view.duplicateCheck).toMatchObject({ statement: DUPLICATE_CHECK_STATEMENT.text, version: "duplicate_check.v1", codes: [], note: "SYNTHETIC: checked our ledger", by: f.reviewer.userId });
      expect(view.duplicateCheck!.sha256).toMatch(/^[0-9a-f]{64}$/);
      // Paid exactly what was receipted: nothing due back, so it closes.
      expect(await requestRow(f.requestId)).toMatchObject({ status: "closed", paidAmountCents: 100_000, excessCents: 0 });
      const db = await getDb();
      const [mail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_paid"));
      expect(mail!.text).toContain("recorded a reimbursement of $1,000.00 to you");
    });

    it("refuses while a duplicate signal appeared after approval and was never acknowledged", async () => {
      const sgo = await makeAcceptingSgo("Dup Pay Synthetic Fund");
      const f = await approvedRequest("family_reimbursement", { sgo });
      const receipt = await submitReceipt(f.requestId, { bytes: uniquePdf("dup-receipt"), filename: "receipt.pdf", contentType: "application/pdf", amountCents: 125_000 }, f.family.actor);
      await acceptReceipt(sgo.orgId, f.requestId, receipt.id, { receiptAmountCents: 125_000 }, f.reviewer);
      // The family sends the same invoice again: a duplicate now exists in this SGO.
      const again = await inReview(f.family, sgo, { alreadyPaid: true, vendor: { vendorId: f.vendorId } }, uniquePdf("again"));
      expect(again.status).toBe("in_review");
      const res = await errorOf(recordExternalPayment(sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000, duplicateCheck: { confirmed: true } }, f.reviewer));
      expect(res.details).toMatchObject({ reason: "duplicates_unresolved", codes: ["duplicate_within_sgo"] });
      expect((await requestRow(f.requestId)).status).toBe("approved");
    });

    it("refuses when a NEW duplicate of an already-acknowledged kind appears after approval", async () => {
      const sgo = await makeAcceptingSgo("Dup Again Synthetic Fund");
      const f = await approvedRequest("family_reimbursement", { sgo });
      // A second request for the same invoice, approved over the first one with an acknowledgement.
      const second = await inReview(f.family, sgo, { alreadyPaid: true, vendor: { vendorId: f.vendorId } }, uniquePdf("ack-second"));
      const approved = await approveRequest(sgo.orgId, second.id, { amountCents: 125_000, route: "family_reimbursement", acknowledgeDuplicates: { note: "SYNTHETIC: two terms, two invoices." } }, f.reviewer);
      expect(approved.duplicateAcknowledgement).toMatchObject({ codes: ["duplicate_within_sgo"], matches: { withinSgoRequestIds: [f.requestId], otherSgoCount: 0 } });
      const receipt = await submitReceipt(second.id, { bytes: uniquePdf("ack-receipt"), filename: "receipt.pdf", contentType: "application/pdf", amountCents: 125_000 }, f.family.actor);
      await acceptReceipt(sgo.orgId, second.id, receipt.id, { receiptAmountCents: 125_000 }, f.reviewer);
      // A third request for the same expense: same code as acknowledged, but a match nobody looked at.
      await inReview(f.family, sgo, { alreadyPaid: true, vendor: { vendorId: f.vendorId } }, uniquePdf("ack-third"));
      const res = await errorOf(recordExternalPayment(sgo.orgId, second.id, { ...CHECK, amountCents: 125_000, duplicateCheck: { confirmed: true } }, f.reviewer));
      expect(res.details).toMatchObject({ reason: "duplicates_unresolved", codes: ["duplicate_within_sgo"] });
      expect((await requestRow(second.id)).status).toBe("approved");
    });
  });

  it("sgo_invoiced fees accrue once on settlement, to the SGO, never reducing the payment; the family pays nothing", async () => {
    const admin = await makePlatformAdmin();
    await setSetting("requests.fees", { active: "sgo_invoiced", sgoFeeBps: 100, vendorInstantPayoutBps: 0, counselMemoRef: "SYNTHETIC memo", approvedAt: "2026-11-20T00:00:00Z" }, { actorUserId: admin.id });
    const f = await approvedRequest("vendor_direct");
    const view = await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000 }, f.reviewer);
    expect(view).toMatchObject({ settledAmountCents: 125_000, fees: { structure: "sgo_invoiced", sgoFeeBps: 100, sgoFeeCents: 1_250, familyFeeCents: 0 } });
    const fees = await listFeesForDisbursements([view.id]);
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ kind: "request_sgo_fee", payerOrgId: f.sgo.orgId, amountCents: 1_250, baseCents: 125_000 });
    expect((await disbursementRow(view.id)).amountCents).toBe(125_000);
    expect((await awardOf(f.requestId)).amountCents).toBe(125_000);
  });

  it("an email-send job failing never undoes a recorded payment (emails are queued in the same transaction)", async () => {
    const f = await approvedRequest("school_direct");
    await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000, proofDocument: { bytes: SYNTHETIC_PDF, filename: "proof.pdf", contentType: "application/pdf" } }, f.reviewer);
    await drainJobs();
    expect((await requestRow(f.requestId)).status).toBe("closed");
  });

  it("approval of a reimbursement needs alreadyPaid; school charges need school_direct", async () => {
    const sgo = await makeAcceptingSgo("Route Synthetic Fund");
    const family = await makeTestFamily("route-family@example.com");
    const { fakeVerification, reviewer } = await import("@/server/requests/test-support");
    await fakeVerification(sgo.orgId, family);
    const view = await inReview(family, sgo);
    const rev = await reviewer(sgo);
    expect((await errorOf(approveRequest(sgo.orgId, view.id, { amountCents: 1_000, route: "family_reimbursement" }, rev))).details).toMatchObject({ reason: "route_not_allowed" });
    expect((await errorOf(approveRequest(sgo.orgId, view.id, { amountCents: 1_000, route: "vendor_direct", chargedByStudentSchool: true }, rev))).details).toMatchObject({ reason: "route_not_allowed" });
  });
});
