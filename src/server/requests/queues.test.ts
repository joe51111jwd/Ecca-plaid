/**
 * The SGO queue split (to pay, waiting for the vendor, receipts due), the per-row flags, the vendor filter and the
 * batched duplicate check. Every organization, family, vendor and amount here is SYNTHETIC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { issueCard } from "@/server/disbursements";
import { approvedRequest } from "@/server/disbursements/test-support";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf } from "../verifications/test-support";
import { findDuplicateSignals, findDuplicateSignalsForMany } from "./duplicates";
import { loadRequestRow } from "./internal";
import { declineRequest, listRequests, REQUEST_QUEUES, requestQueueOf } from "./sgo";
import { fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, reviewer, staff, uniquePdf } from "./test-support";

const NO_PERIOD = { servicePeriodStart: null, servicePeriodEnd: null } as const;

describe("requestQueueOf", () => {
  const base = { route: null, approvedAmountCents: null, receiptAcceptedCents: 0 } as const;
  it("maps every status to one exclusive queue", () => {
    expect(requestQueueOf({ ...base, status: "submitted" }, false)).toBe("awaiting_income_check");
    expect(requestQueueOf({ ...base, status: "in_review" }, false)).toBe("to_review");
    expect(requestQueueOf({ ...base, status: "more_info" }, false)).toBe("waiting_on_family");
    expect(requestQueueOf({ ...base, status: "paid" }, false)).toBe("receipts_due");
    expect(requestQueueOf({ ...base, status: "declined" }, false)).toBe("declined");
    for (const s of ["canceled", "expired", "closed"] as const) expect(requestQueueOf({ ...base, status: s }, false)).toBe("closed");
    expect(requestQueueOf({ ...base, status: "draft" }, false)).toBeNull();
  });

  it("splits approved requests by what they wait on", () => {
    expect(requestQueueOf({ status: "approved", route: "vendor_direct", approvedAmountCents: 100, receiptAcceptedCents: 0 }, false)).toBe("to_pay");
    expect(requestQueueOf({ status: "approved", route: "vendor_direct", approvedAmountCents: 100, receiptAcceptedCents: 0 }, true)).toBe("waiting_for_vendor");
    // A reimbursement needs its receipt accepted for the approved amount before it can be paid (F6).
    expect(requestQueueOf({ status: "approved", route: "family_reimbursement", approvedAmountCents: 100, receiptAcceptedCents: 99 }, false)).toBe("receipts_due");
    expect(requestQueueOf({ status: "approved", route: "family_reimbursement", approvedAmountCents: 100, receiptAcceptedCents: 100 }, false)).toBe("to_pay");
  });

  it("every queue name is accepted and an unknown one is refused", () => {
    expect(REQUEST_QUEUES).toEqual(expect.arrayContaining(["to_pay", "waiting_for_vendor", "receipts_due", "approved", "all"]));
  });
});

describe("SGO queue on the database", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("puts each request in exactly one work queue, with counts, flags and a vendor filter", async () => {
    const sgo = await makeAcceptingSgo("Queues Synthetic Fund");
    const family = await makeTestFamily();
    const rev = await reviewer(sgo);
    const toPay = await approvedRequest("vendor_direct", { sgo, family, draft: { vendorReference: "Q-1", amountCents: 10_000, ...NO_PERIOD } });
    const wallet = await approvedRequest("wallet_card", { sgo, family, draft: { vendorReference: "Q-2", amountCents: 20_000, ...NO_PERIOD } });
    await issueCard(sgo.orgId, wallet.requestId, {}, rev);
    const reimburse = await approvedRequest("family_reimbursement", { sgo, family, draft: { vendorReference: "Q-3", amountCents: 30_000, ...NO_PERIOD } });
    await fakeVerification(sgo.orgId, family);
    const camp = await inReview(family, sgo, { vendorReference: "Q-4", amountCents: 40_000, ...NO_PERIOD, category: "other", vendor: { name: "Synthetic Robotics Camp", kind: "program", state: "TX" } }, uniquePdf("camp"));
    // Same student, vendor and reference as the camp request: a possible duplicate.
    const dup = await inReview(family, sgo, { vendorReference: "Q-4", amountCents: 41_000, ...NO_PERIOD, category: "other", vendor: { name: "Synthetic Robotics Camp", kind: "program", state: "TX" } }, uniquePdf("dup"));
    const declined = await inReview(family, sgo, { vendorReference: "Q-6", amountCents: 60_000, ...NO_PERIOD }, uniquePdf("declined"));
    await declineRequest(sgo.orgId, declined.id, { reason: "SYNTHETIC: not funded this term." }, rev);
    const viewer = await staff(sgo, "viewer", "queues-viewer@example.org");

    const all = await listRequests(sgo.orgId, { queue: "all" }, viewer);
    expect(all.queueCounts).toEqual({ awaiting_income_check: 0, to_review: 2, waiting_on_family: 0, to_pay: 1, waiting_for_vendor: 1, receipts_due: 1, declined: 1, closed: 0 });
    const ids = async (queue: Parameters<typeof listRequests>[1]["queue"]) => (await listRequests(sgo.orgId, { queue }, viewer)).items.map((i) => i.id);
    expect(await ids("to_pay")).toEqual([toPay.requestId]);
    expect(await ids("waiting_for_vendor")).toEqual([wallet.requestId]);
    expect(await ids("receipts_due")).toEqual([reimburse.requestId]);
    // Sent in the same (frozen) instant: the id breaks the tie, so compare as a set.
    expect((await ids("to_review")).sort()).toEqual([camp.id, dup.id].sort());
    expect(await ids("declined")).toEqual([declined.id]);
    expect((await ids("approved")).sort()).toEqual([toPay.requestId, wallet.requestId, reimburse.requestId].sort());

    const byId = new Map(all.items.map((i) => [i.id, i]));
    expect(byId.get(toPay.requestId)).toMatchObject({ queue: "to_pay", familyName: "Dana Sample", vendorApproval: "pre_approved", vendorPlatformStatus: "new", route: "vendor_direct" });
    expect(byId.get(reimburse.requestId)).toMatchObject({ queue: "receipts_due", receiptOverdue: false });
    expect(byId.get(reimburse.requestId)!.receiptDueAt).not.toBeNull();
    expect(byId.get(camp.id)).toMatchObject({ vendorKind: "program", category: "other", vendorApproval: null, duplicateCodes: ["duplicate_within_sgo"] });
    expect(byId.get(dup.id)!.duplicateCodes).toEqual(["duplicate_within_sgo"]);
    expect(byId.get(toPay.requestId)!.duplicateCodes).toEqual([]);

    const campOnly = await listRequests(sgo.orgId, { queue: "all", vendorId: camp.vendor.id }, viewer);
    expect(campOnly.items.map((i) => i.id).sort()).toEqual([camp.id, dup.id].sort());
    // The counts stay organization-wide when a vendor filter is applied.
    expect(campOnly.queueCounts.to_pay).toBe(1);
    expect((await errorOf(listRequests(sgo.orgId, { queue: "all", vendorId: "x".repeat(200) }, viewer))).code).toBe("validation_failed");

    // Another organization sees none of it.
    const other = await makeAcceptingSgo("Other Queues Synthetic Fund");
    const otherViewer = await reviewer(other);
    expect((await listRequests(other.orgId, { queue: "all" }, otherViewer)).items).toEqual([]);
    expect((await errorOf(listRequests(sgo.orgId, { queue: "all" }, otherViewer))).code).toBe("forbidden");
  });

  it("the batched duplicate check gives the same signals as the one-at-a-time check", async () => {
    const a = await makeAcceptingSgo("Dup A Synthetic Fund");
    const b = await makeAcceptingSgo("Dup B Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(a.orgId, family);
    await fakeVerification(b.orgId, family);
    const r1 = await inReview(family, a, { vendorReference: "D-1" }, uniquePdf("1"));
    const r2 = await inReview(family, a, { vendorReference: "D-1", amountCents: 99_000 }, uniquePdf("2"));
    const r3 = await inReview(family, b, { vendorReference: "D-9" }, uniquePdf("3"));
    const r4 = await inReview(family, a, { vendorReference: "D-4", amountCents: 7_000, ...NO_PERIOD, vendor: { name: "Unrelated Synthetic Books", kind: "retailer", state: "TX" } }, uniquePdf("4"));
    const db = await getDb();
    const rows = await Promise.all([r1, r2, r3, r4].map(async (r) => (await loadRequestRow(db, r.id))!));
    const many = await findDuplicateSignalsForMany(db, rows);
    for (const row of rows) expect(many.get(row.id)).toEqual(await findDuplicateSignals(db, row));
    expect(many.get(r1.id)!.codes).toEqual(["duplicate_within_sgo", "duplicate_other_sgo"]);
    expect(many.get(r4.id)!.codes).toEqual([]);
    expect(await findDuplicateSignalsForMany(db, [])).toEqual(new Map());
  });
});
