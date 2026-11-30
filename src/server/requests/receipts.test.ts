/**
 * Receipts, refunds, reminders and the family's "what is needed next", on the embedded database. Every organization,
 * family, vendor, amount and file is SYNTHETIC.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { recordExternalPayment } from "@/server/disbursements";
import { approvedRequest, requestRow } from "@/server/disbursements/test-support";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf } from "../verifications/test-support";
import { familyNextStep } from "./copy";
import { getFamilyRequest } from "./family";
import { acceptReceipt, receiptReminderStageDue, recordRefund, rejectReceipt, requireReceipt, sendReceiptReminders, submitReceipt, submitReceiptForSgo } from "./receipts";
import { toApiRequest } from "./serialize";
import { draftWithInvoice, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, staff, uniquePdf } from "./test-support";

const CHECK = { method: "check" as const, reference: "SYN-CHK-2001", paidOn: "2026-11-30" };
const T0 = Date.parse(REQ_TEST_NOW);
const at = (days: number, extraMs = 0) => new Date(T0 + days * MS.day + extraMs);

function receiptFile(label: string, amountCents: number) {
  return { bytes: uniquePdf(label), filename: "receipt.pdf", contentType: "application/pdf", amountCents };
}

async function mailCount(template: string): Promise<number> {
  const db = await getDb();
  return (await db.select({ id: schema.emails.id }).from(schema.emails).where(eq(schema.emails.template, template))).length;
}

describe("receipts, refunds and reminders", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("receiptReminderStageDue: first 7 days before, final 1 day before, overdue at the end of the window", () => {
    const due = at(30);
    expect(receiptReminderStageDue(due, at(0))).toBe(0);
    expect(receiptReminderStageDue(due, at(23, -1))).toBe(0);
    expect(receiptReminderStageDue(due, at(23))).toBe(1);
    expect(receiptReminderStageDue(due, at(29, -1))).toBe(1);
    expect(receiptReminderStageDue(due, at(29))).toBe(2);
    expect(receiptReminderStageDue(due, at(30, -1))).toBe(2);
    expect(receiptReminderStageDue(due, at(30))).toBe(3);
    expect(receiptReminderStageDue(due, at(400))).toBe(3);
  });

  it("the SGO may ask for a receipt on a direct route; reminders go out once per stage, then overdue, retries send nothing twice", async () => {
    const f = await approvedRequest("vendor_direct");
    expect((await requireReceipt(f.sgo.orgId, f.requestId, f.reviewer)).receiptRequired).toBe(true);
    expect((await requireReceipt(f.sgo.orgId, f.requestId, f.reviewer)).receiptRequired).toBe(true);
    expect((await errorOf(requireReceipt(f.sgo.orgId, f.requestId, await staff(f.sgo, "viewer", "rr-viewer@example.org")))).code).toBe("forbidden");
    await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000 }, f.reviewer);
    const paid = await requestRow(f.requestId);
    // Not closed: the SGO asked for a receipt. The window (default 30 days) starts at payment.
    expect(paid).toMatchObject({ status: "paid", receiptRequired: true });
    expect(paid.receiptDueAt!.toISOString()).toBe(at(30).toISOString());

    expect(await sendReceiptReminders()).toEqual({ reminders: 0, overdue: 0 });
    setTestNow(at(23));
    expect(await sendReceiptReminders()).toEqual({ reminders: 1, overdue: 0 });
    expect(await sendReceiptReminders()).toEqual({ reminders: 0, overdue: 0 });
    setTestNow(at(29, MS.hour));
    const [a, b] = await Promise.all([sendReceiptReminders(), sendReceiptReminders()]);
    expect(a.reminders + b.reminders).toBe(1);
    setTestNow(at(30, MS.minute));
    expect(await sendReceiptReminders()).toEqual({ reminders: 0, overdue: 1 });
    expect(await sendReceiptReminders()).toEqual({ reminders: 0, overdue: 0 });
    setTestNow(at(60));
    expect(await sendReceiptReminders()).toEqual({ reminders: 0, overdue: 0 });

    expect(await mailCount("request_receipt_reminder")).toBe(2);
    expect(await mailCount("request_receipt_overdue")).toBe(1);
    const overdue = await requestRow(f.requestId);
    expect(overdue).toMatchObject({ receiptReminderStage: 3 });
    expect(overdue.receiptOverdueAt!.toISOString()).toBe(at(30, MS.minute).toISOString());
    expect((await getFamilyRequest(f.requestId, f.family.actor)).nextStep).toMatchObject({ code: "receipt_overdue" });
    const db = await getDb();
    const [mail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_receipt_overdue"));
    expect(mail!.text).toContain("ended on December 30, 2026");

    // A late receipt is still accepted and closes the request.
    const receipt = await submitReceipt(f.requestId, receiptFile("late", 125_000), f.family.actor);
    expect((await acceptReceipt(f.sgo.orgId, f.requestId, receipt.id, { receiptAmountCents: 125_000 }, f.reviewer)).status).toBe("closed");
  });

  it("a late run sends only the latest stage; a receipt under review stops reminders; the SGO's own window applies", async () => {
    const sgo = await makeAcceptingSgo("Window Synthetic Fund", { receiptWindowDays: 10 });
    const f = await approvedRequest("wallet_card", { sgo });
    const { issueCard, simulateCapture } = await import("@/server/disbursements");
    const card = await issueCard(sgo.orgId, f.requestId, {}, f.reviewer);
    await simulateCapture(sgo.orgId, card.id, {}, f.reviewer);
    expect((await requestRow(f.requestId)).receiptDueAt!.toISOString()).toBe(at(10).toISOString());

    const g = await approvedRequest("family_reimbursement", { sgo, family: await makeTestFamily("late-run@example.com") });
    await submitReceipt(g.requestId, receiptFile("pending", 125_000), g.family.actor);

    setTestNow(at(40));
    expect(await sendReceiptReminders()).toEqual({ reminders: 0, overdue: 1 });
    expect(await mailCount("request_receipt_reminder")).toBe(0);
    expect(await mailCount("request_receipt_overdue")).toBe(1);
    // The reimbursement with a receipt under review got nothing.
    expect((await requestRow(g.requestId)).receiptReminderStage).toBe(0);
  });

  it("submit and decide: who may, when, the arithmetic, a rejected receipt and duplicates", async () => {
    const f = await approvedRequest("wallet_card");
    // Before payment on a card route: not yet.
    expect((await errorOf(submitReceipt(f.requestId, receiptFile("early", 1_000), f.family.actor))).details).toMatchObject({ reason: "receipt_before_payment" });
    const { issueCard, simulateCapture } = await import("@/server/disbursements");
    await simulateCapture(f.sgo.orgId, (await issueCard(f.sgo.orgId, f.requestId, {}, f.reviewer)).id, {}, f.reviewer);

    expect((await errorOf(submitReceipt(f.requestId, receiptFile("zero", 0), f.family.actor))).code).toBe("validation_failed");
    expect((await errorOf(submitReceipt(f.requestId, { ...receiptFile("exe", 1_000), bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), filename: "x.exe", contentType: "application/octet-stream" }, f.family.actor))).code).not.toBe("ok");
    const stranger = await makeTestFamily("stranger@example.com");
    expect((await errorOf(submitReceipt(f.requestId, receiptFile("stranger", 1_000), stranger.actor))).code).toBe("not_found");

    const first = await submitReceipt(f.requestId, receiptFile("r1", 125_000), f.family.actor);
    expect((await errorOf(submitReceipt(f.requestId, receiptFile("r1", 125_000), f.family.actor))).details).toMatchObject({ reason: "duplicate_receipt" });
    const rejected = await rejectReceipt(f.sgo.orgId, f.requestId, first.id, { reason: "SYNTHETIC: the receipt does not show what was bought" }, f.reviewer);
    expect(rejected.status).toBe("paid");
    expect((await errorOf(rejectReceipt(f.sgo.orgId, f.requestId, first.id, { reason: "again" }, f.reviewer))).details).toMatchObject({ reason: "receipt_decided" });
    expect((await errorOf(acceptReceipt(f.sgo.orgId, f.requestId, first.id, { receiptAmountCents: 1 }, f.reviewer))).details).toMatchObject({ reason: "receipt_decided" });
    expect(await mailCount("request_receipt_rejected")).toBe(1);
    const familyView = await getFamilyRequest(f.requestId, f.family.actor);
    expect(familyView.receipts).toEqual([expect.objectContaining({ status: "rejected", rejectReason: "SYNTHETIC: the receipt does not show what was bought" })]);
    expect(familyView.nextStep.code).toBe("upload_receipt");
    expect(familyView.canUploadReceipt).toBe(true);

    // The same file may come back after a rejection; staff can add one too.
    const second = await submitReceipt(f.requestId, receiptFile("r1", 125_000), f.family.actor);
    const viewer = await staff(f.sgo, "viewer", "receipt-viewer@example.org");
    expect((await errorOf(submitReceiptForSgo(f.sgo.orgId, f.requestId, receiptFile("staff", 5_000), viewer))).code).toBe("forbidden");
    const fromStaff = await submitReceiptForSgo(f.sgo.orgId, f.requestId, receiptFile("staff", 20_000), f.reviewer);
    expect(fromStaff.submittedBy).toBe("sgo");
    expect((await errorOf(acceptReceipt(f.sgo.orgId, f.requestId, second.id, { receiptAmountCents: 0 }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(acceptReceipt(f.sgo.orgId, f.requestId, "rcp_missing", { receiptAmountCents: 10 }, f.reviewer))).code).toBe("not_found");
    expect((await errorOf(acceptReceipt(f.sgo.orgId, f.requestId, second.id, { receiptAmountCents: 10 }, viewer))).code).toBe("forbidden");

    // Never accepted for more than the receipt shows: that would hide money due back.
    expect(await errorOf(acceptReceipt(f.sgo.orgId, f.requestId, fromStaff.id, { receiptAmountCents: 20_001 }, f.reviewer))).toMatchObject({ code: "validation_failed", details: { fields: { receiptAmountCents: expect.any(String) } } });
    expect((await requestRow(f.requestId)).receiptAcceptedCents).toBe(0);

    // 100,000 + 20,000 accepted against 125,000 paid → 5,000 due back; then nothing.
    const afterFirst = await acceptReceipt(f.sgo.orgId, f.requestId, second.id, { receiptAmountCents: 100_000 }, f.reviewer);
    expect(afterFirst).toMatchObject({ status: "paid", receiptAcceptedCents: 100_000, excessCents: 25_000 });
    const afterSecond = await acceptReceipt(f.sgo.orgId, f.requestId, fromStaff.id, { receiptAmountCents: 20_000 }, f.reviewer);
    expect(afterSecond).toMatchObject({ status: "paid", receiptAcceptedCents: 120_000, excessCents: 5_000 });
    const api = toApiRequest(afterSecond, { name: "Synthetic Tutoring Co", websiteHost: "synthetic-tutoring.example.com" }, new Date(REQ_TEST_NOW));
    expect(api).toMatchObject({ status: "paid", paid_amount_usd: "1250.00", refund_due_usd: "50.00", receipt: { required: true, accepted_usd: "1200.00", overdue: false } });
    expect(JSON.stringify(api)).not.toMatch(/weekly math tutoring|Riley|Dana|income|document/i);
    const closed = await recordRefund(f.sgo.orgId, f.requestId, { amountCents: 5_000, reference: "=HYPERLINK(\"x\")", receivedOn: "2026-11-30" }, f.reviewer);
    expect(closed).toMatchObject({ status: "closed", excessReturnedCents: 5_000 });
    expect((await errorOf(submitReceipt(f.requestId, receiptFile("after-close", 1_000), f.family.actor))).details).toMatchObject({ reason: "receipt_not_allowed" });
  });

  it("refund guards and tenant isolation", async () => {
    const f = await approvedRequest("vendor_direct");
    expect((await errorOf(recordRefund(f.sgo.orgId, f.requestId, { amountCents: 1, reference: "SYN", receivedOn: "2026-11-30" }, f.reviewer))).details).toMatchObject({ reason: "not_paid" });
    await requireReceipt(f.sgo.orgId, f.requestId, f.reviewer);
    await recordExternalPayment(f.sgo.orgId, f.requestId, { ...CHECK, amountCents: 125_000 }, f.reviewer);
    expect((await errorOf(recordRefund(f.sgo.orgId, f.requestId, { amountCents: 1, reference: "SYN", receivedOn: "2026-11-30" }, f.reviewer))).details).toMatchObject({ reason: "nothing_due" });
    expect((await errorOf(recordRefund(f.sgo.orgId, f.requestId, { amountCents: 1, reference: "SYN", receivedOn: "30/11/2026" }, f.reviewer))).code).toBe("validation_failed");
    const other = await makeAcceptingSgo("Other Refund Synthetic Fund");
    const otherReviewer = await staff(other, "reviewer", "other-refund@example.org");
    expect((await errorOf(recordRefund(other.orgId, f.requestId, { amountCents: 1, reference: "SYN", receivedOn: "2026-11-30" }, otherReviewer))).code).toBe("not_found");
    expect((await errorOf(submitReceiptForSgo(other.orgId, f.requestId, receiptFile("x", 1), otherReviewer))).code).toBe("not_found");
    expect((await errorOf(requireReceipt(f.sgo.orgId, f.requestId, { ...f.reviewer, mode: "live" }))).code).toBe("not_found");
  });

  it("drafts and other households cannot take receipts", async () => {
    const sgo = await makeAcceptingSgo("Draft Receipt Synthetic Fund");
    const family = await makeTestFamily();
    const draft = await draftWithInvoice(family, sgo);
    expect((await errorOf(submitReceipt(draft.id, receiptFile("draft", 1_000), family.actor))).details).toMatchObject({ reason: "receipt_not_allowed" });
    const db = await getDb();
    expect(await db.select().from(schema.requestReceipts).where(and(eq(schema.requestReceipts.requestId, draft.id)))).toHaveLength(0);
  });

  describe("familyNextStep", () => {
    const base = { orgName: "Synthetic Fund", needsIncomeCheck: false, receiptNeeded: false, receiptUnderReview: false, receiptDueAt: null, at: new Date(REQ_TEST_NOW) };
    it("one clear step per status, in both languages, never asking the family to pay", () => {
      const statuses = ["draft", "submitted", "in_review", "more_info", "approved", "paid", "declined", "canceled", "expired", "closed"] as const;
      for (const status of statuses) {
        const step = familyNextStep({ ...base, status });
        expect(step.text.en.length).toBeGreaterThan(5);
        expect(step.text.es.length).toBeGreaterThan(5);
        expect(`${step.text.en} ${step.text.es}`).not.toMatch(/\bpay (us|back)|refund|owe|devolver|deber/i);
      }
      expect(familyNextStep({ ...base, status: "submitted", needsIncomeCheck: true }).code).toBe("finish_income_check");
      expect(familyNextStep({ ...base, status: "paid", receiptNeeded: true, receiptDueAt: addMs(base.at, MS.day) })).toMatchObject({ code: "upload_receipt", dueAt: addMs(base.at, MS.day) });
      expect(familyNextStep({ ...base, status: "paid", receiptNeeded: true, receiptDueAt: base.at }).code).toBe("receipt_overdue");
      expect(familyNextStep({ ...base, status: "paid", receiptNeeded: true, receiptUnderReview: true, receiptDueAt: base.at }).code).toBe("receipt_under_review");
      expect(familyNextStep({ ...base, status: "approved" }).text.en).toMatch(/arranges any payment/);
    });
  });
});
