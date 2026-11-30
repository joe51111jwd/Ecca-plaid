/**
 * The purchase-request dashboard operations and reads on the embedded database: role guards (a viewer cannot decide,
 * a reviewer cannot reveal a card, another SGO gets not-found), the full flow through the forms, and the admin
 * operations. Every organization, person, vendor, amount and file here is SYNTHETIC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberRole, Mode } from "@/db/schema";
import { setTestNow } from "@/lib/clock";
import { getSetting } from "@/server/settings";
import { makePlatformAdmin } from "@/server/households/test-support";
import { getRequestDetail } from "@/server/requests";
import { fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, SYNTHETIC_PDF, uniquePdf, type TestFamily, type TestSgo } from "@/server/requests/test-support";
import { getSgoRequestPolicy } from "@/server/sgos";
import { listSgoVendors } from "@/server/vendors";
import { makeStaff, userByEmail } from "@/server/verifications/test-support";
import type { SgoActor } from "@/features/sgo/types";
import { useTestDb } from "../../../../tests/helpers/db";
import * as admin from "./admin-operations";
import * as ops from "./operations";
import { loadQueue, loadRequestCounts, loadRequestScreen } from "./queries";

function fd(entries: Record<string, string | string[] | File>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    if (v instanceof File) f.append(k, v);
    else for (const item of Array.isArray(v) ? v : [v]) f.append(k, item);
  }
  return f;
}

async function actorOf(sgo: TestSgo, role: MemberRole, email?: string, mode: Mode = "test"): Promise<SgoActor> {
  if (role === "owner") return { userId: (await userByEmail(sgo.ownerEmail)).id, orgId: sgo.orgId, role, mode, request: { ip: "198.51.100.30", userAgent: "vitest-requests-ui" } };
  if (role === "reviewer" && !email) return { userId: (await userByEmail(sgo.reviewerEmail)).id, orgId: sgo.orgId, role, mode, request: null };
  const s = await makeStaff(sgo.orgId, role, email ?? `${role}-${sgo.orgId}@example.org`, mode);
  return { userId: s.id, orgId: sgo.orgId, role, mode, request: null };
}

/** A browser-style upload of SYNTHETIC bytes. */
function upload(bytes: Uint8Array, name: string): File {
  return new File([new Uint8Array(bytes)], name, { type: "application/pdf" });
}

function errorCode(result: { ok: boolean; error?: { code: string } } | { ok: true; data: unknown }): string {
  return result.ok ? "ok" : (result as { error: { code: string } }).error.code;
}

async function readyRequest(name: string, overrides: Parameters<typeof inReview>[2] = {}): Promise<{ sgo: TestSgo; family: TestFamily; requestId: string; vendorId: string }> {
  const sgo = await makeAcceptingSgo(name);
  const family = await makeTestFamily();
  await fakeVerification(sgo.orgId, family);
  const view = await inReview(family, sgo, overrides);
  return { sgo, family, requestId: view.id, vendorId: view.vendor.id };
}

describe("purchase-request operations", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    for (const level of ["error", "warn"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("guards every action by role, and another organization gets not-found", async () => {
    const { sgo, requestId } = await readyRequest("Guards Synthetic Fund");
    const viewer = await actorOf(sgo, "viewer", "guards-viewer@example.org");
    const reviewer = await actorOf(sgo, "reviewer");
    const approve = fd({ requestId, amount: "1,250", route: "wallet_card", remindersRead: "on" });

    // A viewer cannot decide, ask, decline, pay or record a vendor decision.
    expect(errorCode(await ops.approveOp(viewer, approve))).toBe("forbidden");
    expect(errorCode(await ops.moreInfoOp(viewer, fd({ requestId, message: "SYNTHETIC: which term?" })))).toBe("forbidden");
    expect(errorCode(await ops.declineOp(viewer, fd({ requestId, reason: "SYNTHETIC: no" })))).toBe("forbidden");
    expect(errorCode(await ops.vendorApprovalOp(viewer, fd({ vendorId: "vnd_x", status: "blocked", basis: "SYNTHETIC basis" })))).toBe("forbidden");
    // Only admins and owners change the request settings.
    expect(errorCode(await ops.requestPolicyOp(reviewer, fd({ categoryScope: "all", acceptsRequests: "on" })))).toBe("forbidden");

    // Another SGO's reviewer acting for its own organization cannot reach this request.
    const other = await makeAcceptingSgo("Other Guards Synthetic Fund");
    const outsider = await actorOf(other, "reviewer");
    expect(errorCode(await ops.approveOp(outsider, approve))).toBe("not_found");
    await expect(loadRequestScreen(outsider, requestId)).rejects.toMatchObject({ code: "not_found" });
    // ...nor by claiming this organization: it is not a member.
    expect(errorCode(await ops.approveOp({ ...outsider, orgId: sgo.orgId }, approve))).toBe("forbidden");
    // The other mode does not see it either.
    expect(errorCode(await ops.approveOp({ ...reviewer, mode: "live" }, approve))).toBe("not_found");

    const ok = await ops.approveOp(reviewer, approve);
    expect(ok).toMatchObject({ ok: true, data: { message: expect.stringContaining("nothing is paid yet") } });

    const issued = await ops.issueCardOp(reviewer, fd({ requestId }));
    expect(issued.ok).toBe(true);
    const screen = await loadRequestScreen(reviewer, requestId);
    const card = screen.disbursements.find((d) => d.method === "wallet_card")!;
    expect(card.status).toBe("issued");

    // A reviewer cannot see the card number; an owner can, once, with the number marked secret.
    expect(errorCode(await ops.revealCardOp(reviewer, fd({ disbursementId: card.id })))).toBe("forbidden");
    expect(errorCode(await ops.revealCardOp(viewer, fd({ disbursementId: card.id })))).toBe("forbidden");
    const owner = await actorOf(sgo, "owner");
    const revealed = await ops.revealCardOp(owner, fd({ disbursementId: card.id }));
    expect(revealed.ok).toBe(true);
    if (revealed.ok) {
      expect(revealed.data.shownOnce).toMatchObject({ label: "Card number", secret: true });
      expect(revealed.data.shownOnce!.value).toMatch(/^\d{16}$/);
      expect(revealed.data.details?.map((d) => d.label)).toEqual(["Expires", "Security code", "Limit", "Only at"]);
    }
    expect(errorCode(await ops.revealCardOp(await actorOf(other, "owner"), fd({ disbursementId: card.id })))).toBe("not_found");
  });

  it("runs the wallet card through charge, receipt, refund and close from the forms", async () => {
    const { sgo, requestId } = await readyRequest("Card Flow Synthetic Fund");
    const reviewer = await actorOf(sgo, "reviewer");
    expect((await ops.approveOp(reviewer, fd({ requestId, amount: "1250", route: "wallet_card", remindersRead: "on" }))).ok).toBe(true);
    expect((await ops.issueCardOp(reviewer, fd({ requestId, amount: "1,250" }))).ok).toBe(true);
    const cardId = (await loadRequestScreen(reviewer, requestId)).disbursements[0]!.id;

    const tooMuch = await ops.simulateChargeOp(reviewer, fd({ disbursementId: cardId, amount: "1,300" }));
    expect(tooMuch).toMatchObject({ ok: true, data: { message: expect.stringContaining("over the card's limit") } });
    const wrongShop = await ops.simulateChargeOp(reviewer, fd({ disbursementId: cardId, merchantName: "Some Other Synthetic Store" }));
    expect(wrongShop).toMatchObject({ ok: true, data: { message: expect.stringContaining("not the vendor") } });
    expect((await ops.simulateChargeOp(reviewer, fd({ disbursementId: cardId, amount: "1,250" }))).ok).toBe(true);

    let screen = await loadRequestScreen(reviewer, requestId);
    expect(screen.detail.request.status).toBe("paid");
    expect(screen.detail.payment.receipt.required).toBe(true);

    const receipt = upload(uniquePdf("card-receipt"), "receipt.pdf");
    expect((await ops.addReceiptOp(reviewer, fd({ requestId, amount: "1,250", file: receipt }))).ok).toBe(true);
    screen = await loadRequestScreen(reviewer, requestId);
    const r = screen.detail.payment.receipts[0]!;
    // Accepting more than the receipt shows is refused with the error next to the amount field.
    const over = await ops.acceptReceiptOp(reviewer, fd({ requestId, receiptId: r.id, amount: "1,300" }));
    expect(over).toMatchObject({ ok: false, error: { code: "validation_failed", fields: { amount: expect.any(String) } } });
    const accepted = await ops.acceptReceiptOp(reviewer, fd({ requestId, receiptId: r.id, amount: "1,200" }));
    expect(accepted).toMatchObject({ ok: true, data: { notes: ["$50.00 was paid above the receipted cost and must come back to your organization."] } });

    const refund = await ops.recordRefundOp(reviewer, fd({ requestId, amount: "50", reference: "SYN-DEP-1", receivedOn: "2026-11-30" }));
    expect(refund).toMatchObject({ ok: true, data: { message: expect.stringContaining("the request is closed") } });
    expect((await getRequestDetail(sgo.orgId, requestId, { userId: reviewer.userId, mode: "test" })).request.status).toBe("closed");
  });

  it("pre-approves a vendor, records a payment from the organization's bank, and puts it in the ledger counts", async () => {
    const { sgo, requestId, vendorId } = await readyRequest("Recorded Synthetic Fund");
    const reviewer = await actorOf(sgo, "reviewer");
    // vendor_direct is refused until the organization pre-approves the vendor (F8).
    const early = await ops.approveOp(reviewer, fd({ requestId, amount: "1000", route: "vendor_direct", remindersRead: "on" }));
    expect(errorCode(early)).toBe("conflict");
    expect(errorCode(await ops.vendorApprovalOp(reviewer, fd({ vendorId, status: "pre_approved", basis: "" })))).toBe("validation_failed");
    expect((await ops.vendorApprovalOp(reviewer, fd({ vendorId, status: "pre_approved", basis: "SYNTHETIC: state registry checked" }))).ok).toBe(true);
    expect((await listSgoVendors(sgo.orgId, { vendorId }, ops.serviceActor(reviewer)))[0]!.approval?.status).toBe("pre_approved");
    expect((await ops.approveOp(reviewer, fd({ requestId, amount: "1000", route: "vendor_direct", remindersRead: "on" }))).ok).toBe(true);

    expect((await loadQueue(reviewer, "to_pay", null)).items.map((i) => i.id)).toEqual([requestId]);
    expect((await loadRequestCounts(reviewer)).approvedNotPaid).toBe(1);

    const future = await ops.recordPaymentOp(reviewer, fd({ requestId, method: "check", reference: "1001", paidOn: "2026-12-31", amount: "1000" }));
    expect(future).toMatchObject({ ok: false, error: { fields: { paidOn: expect.any(String) } } });
    const tooMuch = await ops.recordPaymentOp(reviewer, fd({ requestId, method: "check", reference: "1001", paidOn: "2026-11-30", amount: "1000.01" }));
    expect(tooMuch).toMatchObject({ ok: false, error: { fields: { amount: expect.any(String) } } });
    const proof = upload(SYNTHETIC_PDF, "check-1001.pdf");
    const paid = await ops.recordPaymentOp(reviewer, fd({ requestId, method: "check", reference: "1001", paidOn: "2026-11-30", amount: "1000", proof }));
    expect(paid).toMatchObject({ ok: true, data: { message: expect.stringContaining("from its own bank") } });

    const screen = await loadRequestScreen(reviewer, requestId);
    expect(screen.disbursements[0]).toMatchObject({ method: "recorded_check", status: "settled", simulated: false, fees: { familyFeeCents: 0 } });
    expect(screen.detail.documents.some((d) => d.kind === "payment_proof")).toBe(true);
    expect(screen.fees.active).toBe("none");
  });

  it("a reimbursement waits for its receipt and needs the duplicate check", async () => {
    const { sgo, requestId } = await readyRequest("Reimburse Synthetic Fund", { alreadyPaid: true });
    const reviewer = await actorOf(sgo, "reviewer");
    expect((await ops.approveOp(reviewer, fd({ requestId, amount: "1250", route: "family_reimbursement", remindersRead: "on" }))).ok).toBe(true);
    expect((await loadQueue(reviewer, "receipts_due", null)).items.map((i) => i.id)).toEqual([requestId]);
    const early = await ops.recordPaymentOp(reviewer, fd({ requestId, method: "ach", reference: "T-1", paidOn: "2026-11-30", amount: "1250", duplicateCheck: "on" }));
    expect(early).toMatchObject({ ok: false, error: { code: "conflict" } });

    expect((await ops.addReceiptOp(reviewer, fd({ requestId, amount: "1250", file: upload(uniquePdf("reimb"), "paid.pdf") }))).ok).toBe(true);
    const receiptId = (await loadRequestScreen(reviewer, requestId)).detail.payment.receipts[0]!.id;
    expect((await ops.acceptReceiptOp(reviewer, fd({ requestId, receiptId, amount: "1250" }))).ok).toBe(true);
    expect((await loadQueue(reviewer, "to_pay", null)).items.map((i) => i.id)).toEqual([requestId]);

    const noCheck = await ops.recordPaymentOp(reviewer, fd({ requestId, method: "ach", reference: "T-1", paidOn: "2026-11-30", amount: "1250" }));
    expect(noCheck).toMatchObject({ ok: false, error: { code: "conflict", message: expect.stringContaining("duplicate check") } });
    const paid = await ops.recordPaymentOp(reviewer, fd({ requestId, method: "ach", reference: "T-1", paidOn: "2026-11-30", amount: "1250", duplicateCheck: "on" }));
    expect(paid.ok).toBe(true);
    const screen = await loadRequestScreen(reviewer, requestId);
    expect(screen.disbursements[0]!.duplicateCheck).toMatchObject({ version: "duplicate_check.v1" });
  });

  it("asks for more and declines; withdrawing an approval stops an unaccepted payment link", async () => {
    const a = await readyRequest("Decline Synthetic Fund");
    const reviewer = await actorOf(a.sgo, "reviewer");
    expect((await ops.moreInfoOp(reviewer, fd({ requestId: a.requestId, message: "SYNTHETIC: Which term is this for?" }))).ok).toBe(true);
    expect((await loadQueue(reviewer, "waiting_on_family", null)).items.map((i) => i.id)).toEqual([a.requestId]);
    expect(errorCode(await ops.declineOp(reviewer, fd({ requestId: a.requestId, reason: "" })))).toBe("validation_failed");
    expect((await ops.declineOp(reviewer, fd({ requestId: a.requestId, reason: "SYNTHETIC: Outside our funding this term." }))).ok).toBe(true);
    expect((await loadQueue(reviewer, "declined", null)).items.map((i) => i.id)).toEqual([a.requestId]);

    const b = await readyRequest("Withdraw Synthetic Fund", { chargedByStudentSchool: true, vendor: { name: "Synthetic Day School", kind: "school", state: "TX", contactEmail: "billing@synthetic-day-school.example.org" } });
    const rev = await actorOf(b.sgo, "reviewer");
    expect((await ops.approveOp(rev, fd({ requestId: b.requestId, amount: "1250", route: "school_direct", remindersRead: "on" }))).ok).toBe(true);
    const link = await ops.sendPayLinkOp(rev, fd({ requestId: b.requestId }));
    expect(link).toMatchObject({ ok: true, data: { message: expect.stringContaining("billing@synthetic-day-school.example.org") } });
    expect((await loadQueue(rev, "waiting_for_vendor", null)).items.map((i) => i.id)).toEqual([b.requestId]);
    expect((await ops.withdrawApprovalOp(rev, fd({ requestId: b.requestId, reason: "SYNTHETIC: the family withdrew the student." }))).ok).toBe(true);
    const screen = await loadRequestScreen(rev, b.requestId);
    expect(screen.detail.request.status).toBe("closed");
    expect(screen.disbursements[0]!.status).toBe("canceled");
    expect(screen.payLinks.get(screen.disbursements[0]!.id)?.status).toBe("revoked");
  });

  it("in the sandbox, a payout the vendor accepted can be made to arrive now; a viewer cannot", async () => {
    const { getVendorPayView, vendorAccept } = await import("@/server/disbursements");
    const { getDb, schema } = await import("@/db/client");
    const { and, desc, eq } = await import("drizzle-orm");
    const c = await readyRequest("Payout Arrival Synthetic Fund", { chargedByStudentSchool: true, vendor: { name: "Synthetic Prep School", kind: "school", state: "TX", contactEmail: "billing@synthetic-prep.example.org" } });
    const rev = await actorOf(c.sgo, "reviewer");
    expect((await ops.approveOp(rev, fd({ requestId: c.requestId, amount: "1250", route: "school_direct", remindersRead: "on" }))).ok).toBe(true);
    expect((await ops.sendPayLinkOp(rev, fd({ requestId: c.requestId }))).ok).toBe(true);
    const db = await getDb();
    const [mail] = await db.select().from(schema.emails).where(and(eq(schema.emails.template, "vendor_pay_link"), eq(schema.emails.toEmail, "billing@synthetic-prep.example.org"))).orderBy(desc(schema.emails.createdAt)).limit(1);
    const token = /\/pay\/([A-Za-z0-9_-]{32,})/.exec(mail!.text)![1]!;
    const view = await getVendorPayView(token, {});
    await vendorAccept(
      token,
      {
        legalName: "Synthetic Prep School LLC",
        contactName: "Sam Synthetic",
        contactEmail: "sam@synthetic-prep.example.org",
        locale: "en",
        shownSha256: view.statements.sha256,
        statements: { notRelated: true, amountIsStudentCost: true, returnsExcess: true },
        payout: { speed: "standard" },
      },
      {},
    );
    const payoutId = (await loadRequestScreen(rev, c.requestId)).disbursements[0]!.id;
    const viewer = await actorOf(c.sgo, "viewer", "payout-viewer@example.org");
    expect(errorCode(await ops.simulatePayoutSettleOp(viewer, fd({ disbursementId: payoutId })))).toBe("forbidden");
    const arrived = await ops.simulatePayoutSettleOp(rev, fd({ disbursementId: payoutId }));
    expect(arrived).toMatchObject({ ok: true, data: { message: "Simulated payout of $1,250.00 arrived. The request is paid; no money moved." } });
    const screen = await loadRequestScreen(rev, c.requestId);
    expect(screen.detail.payment.paidAmountCents).toBe(125_000);
    expect(["paid", "closed"]).toContain(screen.detail.request.status);
    expect(errorCode(await ops.simulatePayoutSettleOp(rev, fd({ disbursementId: payoutId })))).toBe("conflict");
  });

  it("an admin saves the request settings", async () => {
    const sgo = await makeAcceptingSgo("Settings Synthetic Fund");
    const owner = await actorOf(sgo, "owner");
    const saved = await ops.requestPolicyOp(owner, fd({ acceptsRequests: "on", requestNote: "SYNTHETIC: tutoring only", receiptWindowDays: "21", categoryScope: "some", categories: ["academic_tutoring", "books"] }));
    expect(saved).toMatchObject({ ok: true, data: { message: expect.stringContaining("21 days") } });
    expect(await getSgoRequestPolicy(sgo.orgId)).toMatchObject({ acceptsRequests: true, requestNote: "SYNTHETIC: tutoring only", receiptWindowDays: 21, allowedCategories: ["academic_tutoring", "books"] });
    const tooLong = await ops.requestPolicyOp(owner, fd({ categoryScope: "all", receiptWindowDays: "400" }));
    expect(tooLong).toMatchObject({ ok: false, error: { code: "validation_failed" } });
    expect((await ops.requestPolicyOp(owner, fd({ categoryScope: "all" }))).ok).toBe(true);
    expect(await getSgoRequestPolicy(sgo.orgId)).toMatchObject({ acceptsRequests: false, allowedCategories: null, receiptWindowDays: null });
  });
});

describe("platform admin operations", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("only a platform admin can block, merge or set the request fee, and the fee stays gated by the counsel memo", async () => {
    const { sgo, requestId, vendorId } = await readyRequest("Admin Synthetic Fund");
    const family2 = await makeTestFamily("second-family@example.com");
    await fakeVerification(sgo.orgId, family2);
    const dup = await inReview(family2, sgo, { vendor: { name: "Synthetic Tutors of Houston", kind: "tutoring", state: "TX" }, vendorReference: "OTHER-1" }, uniquePdf("dup-vendor"));
    expect(dup.vendor.id).not.toBe(vendorId);
    const notAdmin = { userId: (await userByEmail(sgo.ownerEmail)).id, request: null };
    expect(errorCode(await admin.setVendorStatusOp(notAdmin, fd({ vendorId, status: "blocked", note: "SYNTHETIC reason" })))).toBe("forbidden");
    expect(errorCode(await admin.saveRequestFeesOp(notAdmin, fd({ active: "none" })))).toBe("forbidden");

    const platform = { userId: (await makePlatformAdmin("platform-admin@example.com")).id, request: { ip: "198.51.100.1", userAgent: "vitest-admin" } };
    expect(errorCode(await admin.setVendorStatusOp(platform, fd({ vendorId, status: "blocked", note: "" })))).toBe("validation_failed");
    expect(await admin.setVendorStatusOp(platform, fd({ vendorId, status: "blocked", note: "SYNTHETIC: reported" }))).toMatchObject({ ok: true, data: { message: expect.stringContaining("blocked on the platform") } });
    const reviewer = await actorOf(sgo, "reviewer");
    // A blocked vendor cannot be approved by any route.
    expect(errorCode(await ops.approveOp(reviewer, fd({ requestId, amount: "1250", route: "wallet_card", remindersRead: "on" })))).toBe("conflict");
    expect((await admin.setVendorStatusOp(platform, fd({ vendorId, status: "new", note: "SYNTHETIC: cleared" }))).ok).toBe(true);

    const merged = await admin.mergeVendorsOp(platform, fd({ duplicateId: dup.vendor.id, survivorId: vendorId, note: "SYNTHETIC: same business" }));
    expect(merged).toMatchObject({ ok: true, data: { details: [{ label: "Requests moved", value: "1" }, expect.anything(), expect.anything()] } });

    const gated = await admin.saveRequestFeesOp(platform, fd({ active: "sgo_invoiced", sgoFeePercent: "1", vendorInstantPercent: "", counselMemoRef: "", approvedOn: "" }));
    expect(gated).toMatchObject({ ok: false, error: { code: "validation_failed", fields: { counselMemoRef: expect.any(String), approvedOn: expect.any(String) } } });
    expect((await getSetting("requests.fees")).active).toBe("none");
    const saved = await admin.saveRequestFeesOp(platform, fd({ active: "sgo_invoiced", sgoFeePercent: "1", vendorInstantPercent: "", counselMemoRef: "SYN-MEMO-7", approvedOn: "2026-11-20" }));
    expect(saved).toMatchObject({ ok: true, data: { message: expect.stringContaining("Families never pay it") } });
    expect(await getSetting("requests.fees")).toMatchObject({ active: "sgo_invoiced", sgoFeeBps: 100, counselMemoRef: "SYN-MEMO-7" });
  });

  it("reports a refused admin action as a result instead of throwing", async () => {
    expect(await admin.mergeVendorsOp({ userId: "", request: null }, fd({}))).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await admin.setVendorStatusOp({ userId: "usr_missing", request: null }, fd({ vendorId: "vnd_x", status: "blocked", note: "x" }))).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });
});
