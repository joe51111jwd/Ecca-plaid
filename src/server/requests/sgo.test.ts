/**
 * The SGO side of purchase requests on the embedded database: queue, detail, approval rules, duplicates, tenant
 * isolation. Every organization, family, vendor, amount and file is SYNTHETIC.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { offerAward } from "@/server/awards";
import { listEvents } from "@/server/events";
import { makePlatformAdmin } from "@/server/households/test-support";
import { setVendorApproval, setVendorStatus } from "@/server/vendors";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf, userByEmail } from "../verifications/test-support";
import { cancelRequest, createDraft } from "./family";
import { approveRequest, declineRequest, evaluateRoutes, getRequestDetail, getRequestDocument, listRequests, requestMoreInfo } from "./sgo";
import { sendVendorPayLink, vendorAccept } from "@/server/disbursements";
import { acceptForm, payLinkToken, VENDOR_CLIENT } from "@/server/disbursements/test-support";
import { baseDraft, fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, reviewer, setVerificationStatus, staff, uniquePdf } from "./test-support";

async function requestRow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, id));
  return row;
}

describe("SGO purchase requests", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  describe("queue and detail", () => {
    it("lists sent requests by queue with counts; drafts never appear; viewers may look but not decide", async () => {
      const sgo = await makeAcceptingSgo("Queue Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const a = await inReview(family, sgo);
      // Submitted a minute later: the queue is oldest submission first (ids only break exact ties).
      setTestNow(new Date(Date.parse(REQ_TEST_NOW) + 60_000));
      const b = await inReview(family, sgo, { vendorReference: "INV-B", amountCents: 50_000, servicePeriodStart: null, servicePeriodEnd: null }, uniquePdf("b"));
      await createDraft(baseDraft(family, sgo), family.actor);
      const viewer = await staff(sgo, "viewer", "queue-viewer@example.org");

      const page = await listRequests(sgo.orgId, { queue: "to_review" }, viewer);
      expect(page.items.map((i) => i.id)).toEqual([a.id, b.id]);
      expect(page.counts).toEqual({ in_review: 2 });
      expect(page.items[0]).toMatchObject({ studentName: "Riley Sample", vendorName: "Synthetic Tutoring Co", amountCents: 125_000 });
      const first = await listRequests(sgo.orgId, { queue: "to_review", limit: 1 }, viewer);
      expect(first.nextCursor).toBe(a.id);
      expect((await listRequests(sgo.orgId, { queue: "to_review", limit: 1, before: first.nextCursor }, viewer)).items.map((i) => i.id)).toEqual([b.id]);
      expect((await listRequests(sgo.orgId, { queue: "all" }, viewer)).items).toHaveLength(2);
      expect((await listRequests(sgo.orgId, { queue: "all" }, { ...viewer, mode: "live" })).items).toHaveLength(0);
      expect((await errorOf(listRequests(sgo.orgId, { queue: "nope" as never }, viewer))).code).toBe("validation_failed");

      expect((await errorOf(requestMoreInfo(sgo.orgId, a.id, { message: "Question?" }, viewer))).code).toBe("forbidden");
      expect((await errorOf(approveRequest(sgo.orgId, a.id, { amountCents: 1, route: "wallet_card" }, viewer))).code).toBe("forbidden");
      expect((await errorOf(declineRequest(sgo.orgId, a.id, { reason: "No thanks." }, viewer))).code).toBe("forbidden");
    });

    it("the detail shows the vendor card, rule note, documents, routes, reminders and timeline, and the read is audited", async () => {
      const sgo = await makeAcceptingSgo("Detail Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const req = await inReview(family, sgo, { category: "other", vendor: { name: "Synthetic Robotics Camp", kind: "program", contactEmail: "dana@example.com" } });
      const viewer = await staff(sgo, "viewer", "detail-viewer@example.org");
      const d = await getRequestDetail(sgo.orgId, req.id, viewer);
      expect(d.request).toMatchObject({ status: "in_review", amountCents: 125_000, category: "other" });
      expect(d.family).toMatchObject({ householdId: family.householdId, ownerName: "Dana Sample", ownerEmail: "dana@example.com" });
      expect(d.student).toMatchObject({ firstName: "Riley", lastName: "Sample" });
      expect(d.verification).toMatchObject({ status: "eligible", usable: true });
      expect(d.vendor).toMatchObject({ name: "Synthetic Robotics Camp", kind: "program", platformStatus: "new", familySupplied: true, approval: null });
      expect(d.vendor.relatedPartySignals.map((s) => s.code)).toEqual(["contact_email_matches_household_adult"]);
      expect(d.category).toMatchObject({ key: "other", clause: null, namedInStatute: false, allowedByPolicy: true });
      expect(d.reminders.map((r) => r.code)).toEqual(expect.arrayContaining(["expense_not_settled", "no_markup_excess_returns", "duplicate_check_before_paying", "payment_routes_proposed", "vendor_direct_payment_conditions", "no_payment_to_family"]));
      const proposed = d.reminders.find((r) => r.code === "payment_routes_proposed")!;
      expect(proposed.text).toContain("not final");
      expect(proposed.text).not.toMatch(/is a qualified digital wallet/i);
      expect(d.documents).toHaveLength(1);
      expect(d.routes.find((r) => r.route === "family_reimbursement")?.allowed).toBe(false);
      expect(d.routes.find((r) => r.route === "vendor_direct")?.allowed).toBe(false);
      expect(d.routes.find((r) => r.route === "wallet_card")?.allowed).toBe(true);
      expect(d.statement).toMatchObject({ copyVersion: "purchase_request_statement.v1", signedByUserId: family.userId });
      expect(d.timeline.map((t) => t.type)).toEqual(expect.arrayContaining(["created", "status.submitted", "status.in_review"]));
      const db = await getDb();
      expect(await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "request.read"), eq(schema.auditLogs.targetId, req.id)))).toHaveLength(1);

      const response = await getRequestDocument(sgo.orgId, req.id, d.documents[0]!.id, viewer);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/pdf");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, "request_document.read"))).toHaveLength(1);
      expect((await errorOf(getRequestDocument(sgo.orgId, req.id, "rqd_missing", viewer))).code).toBe("not_found");
    });
  });

  describe("tenant isolation", () => {
    it("SGO A never sees B's request; another mode and a draft are not found; outsiders are forbidden", async () => {
      const a = await makeAcceptingSgo("Isolation A Synthetic Fund");
      const b = await makeAcceptingSgo("Isolation B Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(b.orgId, family);
      const req = await inReview(family, b);
      const draft = await createDraft(baseDraft(family, b), family.actor);
      const revA = await reviewer(a);
      const revB = await reviewer(b);
      const [docB] = (await getRequestDetail(b.orgId, req.id, revB)).documents;

      // A member of A asking about B's organization is forbidden; asking A for B's request is not found.
      expect((await errorOf(getRequestDetail(b.orgId, req.id, revA))).code).toBe("forbidden");
      expect((await errorOf(getRequestDetail(a.orgId, req.id, revA))).code).toBe("not_found");
      expect((await errorOf(getRequestDocument(a.orgId, req.id, docB!.id, revA))).code).toBe("not_found");
      expect((await errorOf(approveRequest(a.orgId, req.id, { amountCents: 100, route: "wallet_card" }, revA))).code).toBe("not_found");
      expect((await errorOf(declineRequest(a.orgId, req.id, { reason: "Not ours." }, revA))).code).toBe("not_found");
      expect((await listRequests(a.orgId, { queue: "all" }, revA)).items).toEqual([]);
      expect((await errorOf(getRequestDetail(b.orgId, req.id, { ...revB, mode: "live" }))).code).toBe("not_found");
      expect((await errorOf(getRequestDetail(b.orgId, draft.id, revB))).code).toBe("not_found");
      const familyUser = await userByEmail("dana@example.com");
      expect((await errorOf(getRequestDetail(b.orgId, req.id, { userId: familyUser.id, mode: "test" }))).code).toBe("forbidden");
    });

    it("the cross-SGO duplicate signal leaks nothing beyond existence, a coarse status and the approved or paid amount", async () => {
      const a = await makeAcceptingSgo("Dup A Synthetic Fund");
      const b = await makeAcceptingSgo("Dup B Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(a.orgId, family);
      await fakeVerification(b.orgId, family);
      const atA = await inReview(family, a, { vendorReference: "SECRET-REF-123", description: "SYNTHETIC secret description at A" });
      const revA = await reviewer(a);
      await approveRequest(a.orgId, atA.id, { amountCents: 120_000, route: "wallet_card", notes: "A-INTERNAL-NOTE" }, revA);
      const atB = await inReview(family, b, { vendorReference: "secret ref 123" }, uniquePdf("b"));
      const revB = await reviewer(b);
      const detail = await getRequestDetail(b.orgId, atB.id, revB);
      expect(detail.duplicates.withinSgo).toEqual([]);
      expect(detail.duplicates.otherSgos).toEqual([{ status: "approved", amountCents: 120_000 }]);
      expect(detail.duplicates.codes).toEqual(["duplicate_other_sgo"]);
      const leaked = JSON.stringify(detail);
      for (const secret of [a.orgId, atA.id, "Dup A Synthetic Fund", "A-INTERNAL-NOTE", "SYNTHETIC secret description at A", "SECRET-REF-123", revA.userId]) expect(leaked, secret).not.toContain(secret);
      // A's own view is the full match once B's request exists.
      const fromA = await getRequestDetail(a.orgId, atA.id, revA);
      expect(fromA.duplicates.otherSgos).toEqual([{ status: "under_review", amountCents: null }]);
    });
  });

  describe("approval", () => {
    it("approves within the requested amount, offers the award in the same transaction and emits request.approved", async () => {
      const sgo = await makeAcceptingSgo("Approve Synthetic Fund");
      const family = await makeTestFamily();
      const v = await fakeVerification(sgo.orgId, family);
      const req = await inReview(family, sgo);
      const rev = await reviewer(sgo);
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 125_001, route: "wallet_card" }, rev))).code).toBe("validation_failed");
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 0, route: "wallet_card" }, rev))).code).toBe("validation_failed");
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 100, route: "bank_wire" as never }, rev))).code).toBe("validation_failed");
      const approved = await approveRequest(sgo.orgId, req.id, { amountCents: 110_000, route: "wallet_card", notes: "Rate sheet checked." }, rev);
      expect(approved).toMatchObject({ status: "approved", approvedAmountCents: 110_000, route: "wallet_card", decidedBy: rev.userId, approvalNotes: "Rate sheet checked." });
      const db = await getDb();
      const [award] = await db.select().from(schema.awards).where(eq(schema.awards.id, approved.awardId!));
      expect(award).toMatchObject({ requestId: req.id, verificationId: v.id, studentMemberId: family.studentId, amountCents: 110_000, paymentMethod: "qualified_digital_wallet", status: "offered", orgId: sgo.orgId });
      expect(await listEvents({ orgId: sgo.orgId, type: "award.offered" })).toHaveLength(1);
      const [evt] = await listEvents({ orgId: sgo.orgId, type: "request.approved" });
      expect(evt!.payload).toMatchObject({ id: req.id, status: "approved", approved_amount_usd: "1100.00", route: "wallet_card", award_id: award.id });
      expect(await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "request.approve"), eq(schema.auditLogs.targetId, req.id)))).toHaveLength(1);
      const [mail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_approved"));
      expect(mail?.text).toContain("$1,100.00");
      expect(mail?.text).not.toContain("Rate sheet checked");
      // Approving twice, or offering another award for the request, is refused.
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 100, route: "wallet_card" }, rev))).details).toMatchObject({ reason: "not_in_review" });
      expect((await errorOf(offerAward(sgo.orgId, { verificationId: v.id, requestId: req.id, amountCents: 100, paymentMethod: "qualified_digital_wallet" }, { type: "user", userId: rev.userId, mode: "test" }))).code).toBe("conflict");
      expect((await errorOf(cancelRequest(req.id, family.actor))).code).toBe("conflict");
    });

    it("a failed award rolls the approval back", async () => {
      const sgo = await makeAcceptingSgo("Rollback Synthetic Fund");
      const family = await makeTestFamily();
      const v = await fakeVerification(sgo.orgId, family, { studentIds: [family.studentId] });
      const req = await inReview(family, sgo);
      // The household changes after review started: the student is no longer on the verification, so offerAward refuses.
      const db = await getDb();
      await db.update(schema.verifications).set({ studentMemberIds: ["hm_someone_else"] }).where(eq(schema.verifications.id, v.id));
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 100_000, route: "wallet_card" }, await reviewer(sgo)))).code).toBe("validation_failed");
      expect(await requestRow(req.id)).toMatchObject({ status: "in_review", approvedAmountCents: null, awardId: null });
      expect(await db.select().from(schema.awards)).toEqual([]);
    });

    it("charges by the student's school must go school_direct, and school_direct is only for them (F7)", async () => {
      const sgo = await makeAcceptingSgo("School Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const rev = await reviewer(sgo);
      const tuition = await inReview(family, sgo, { category: "tuition", chargedByStudentSchool: true, alreadyPaid: true, vendor: { name: "Synthetic Day School", kind: "school" } });
      for (const route of ["wallet_card", "vendor_direct", "family_reimbursement"] as const) {
        expect((await errorOf(approveRequest(sgo.orgId, tuition.id, { amountCents: 100_000, route }, rev))).details, route).toMatchObject({ reason: "route_not_allowed" });
      }
      expect((await approveRequest(sgo.orgId, tuition.id, { amountCents: 100_000, route: "school_direct" }, rev)).route).toBe("school_direct");

      const notSchool = await inReview(family, sgo, { vendorReference: "INV-NS", amountCents: 40_000, servicePeriodStart: null, servicePeriodEnd: null }, uniquePdf("ns"));
      expect((await errorOf(approveRequest(sgo.orgId, notSchool.id, { amountCents: 40_000, route: "school_direct" }, rev))).details).toMatchObject({ reason: "route_not_allowed" });
      // The SGO's own determination overrides the family's answer, and is recorded.
      const overridden = await approveRequest(sgo.orgId, notSchool.id, { amountCents: 40_000, route: "school_direct", chargedByStudentSchool: true }, rev);
      expect(overridden).toMatchObject({ route: "school_direct", chargedByStudentSchoolDecided: true });
    });

    it("vendor_direct needs this SGO's pre-approval or the vendor's own refund terms (F8); reimbursement needs the family to have paid (F6)", async () => {
      const sgo = await makeAcceptingSgo("Vendor Direct Synthetic Fund");
      const other = await makeAcceptingSgo("Other Vendor Direct Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const rev = await reviewer(sgo);
      const req = await inReview(family, sgo);
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 100_000, route: "vendor_direct" }, rev))).details).toMatchObject({ reason: "route_not_allowed" });
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 100_000, route: "family_reimbursement" }, rev))).details).toMatchObject({ reason: "route_not_allowed" });
      // Another SGO's pre-approval does not count.
      await setVendorApproval(other.orgId, req.vendor.id, "pre_approved", "Other SGO checked it.", await reviewer(other));
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 100_000, route: "vendor_direct" }, rev))).details).toMatchObject({ reason: "route_not_allowed" });
      // The vendor's own acceptance of the refund terms is enough, but only one made to THIS organization: an
      // acceptance made to another SGO (even flagged on the vendor platform-wide) names that SGO.
      const db = await getDb();
      await fakeVerification(other.orgId, family);
      const atOther = await inReview(family, other, { vendor: { vendorId: req.vendor.id }, vendorReference: "INV-OTHER", amountCents: 77_000, servicePeriodStart: null, servicePeriodEnd: null }, uniquePdf("other-terms"));
      const otherRev = await reviewer(other);
      await approveRequest(other.orgId, atOther.id, { amountCents: 77_000, route: "vendor_direct" }, otherRev);
      await sendVendorPayLink(other.orgId, atOther.id, { sendTo: "billing@synthetic-tutoring.example.com" }, otherRev);
      await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
      const [flagged] = await db.select().from(schema.vendors).where(eq(schema.vendors.id, req.vendor.id));
      expect(flagged!.refundTermsAcceptedAt).not.toBeNull();
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 100_000, route: "vendor_direct" }, rev))).details).toMatchObject({ reason: "route_not_allowed" });
      // Made to this SGO: pre-approve once, pay through a link the vendor accepts, withdraw the pre-approval.
      const first = await inReview(family, sgo, { vendor: { vendorId: req.vendor.id }, vendorReference: "INV-FIRST", amountCents: 40_000, servicePeriodStart: null, servicePeriodEnd: null }, uniquePdf("first-terms"));
      await setVendorApproval(sgo.orgId, req.vendor.id, "pre_approved", "Checked once.", rev);
      await approveRequest(sgo.orgId, first.id, { amountCents: 40_000, route: "vendor_direct" }, rev);
      await sendVendorPayLink(sgo.orgId, first.id, { sendTo: "billing@synthetic-tutoring.example.com" }, rev);
      await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
      await setVendorApproval(sgo.orgId, req.vendor.id, "none", "Withdrawn; the vendor's own terms now apply.", rev);
      const detail = await getRequestDetail(sgo.orgId, req.id, rev);
      expect(detail.vendor.refundTermsAcceptedByVendorForYou).toMatchObject({ copyVersion: "vendor_payment_terms.v1" });
      expect(detail.routes.find((x) => x.route === "vendor_direct")?.allowed).toBe(true);
      expect((await approveRequest(sgo.orgId, req.id, { amountCents: 100_000, route: "vendor_direct" }, rev)).route).toBe("vendor_direct");
      const [award] = await db.select().from(schema.awards).where(eq(schema.awards.requestId, req.id));
      expect(award.paymentMethod).toBe("direct_to_vendor");

      const paid = await inReview(family, sgo, { alreadyPaid: true, vendorReference: "INV-PAID", amountCents: 30_000, servicePeriodStart: null, servicePeriodEnd: null, vendor: { name: "Synthetic Bookshop", kind: "retailer" } }, uniquePdf("paid"));
      await setVendorApproval(sgo.orgId, paid.vendor.id, "pre_approved", "Checked its synthetic storefront.", rev);
      expect((await approveRequest(sgo.orgId, paid.id, { amountCents: 30_000, route: "family_reimbursement" }, rev)).route).toBe("family_reimbursement");
      const [reimb] = await db.select().from(schema.awards).where(eq(schema.awards.requestId, paid.id));
      expect(reimb.paymentMethod).toBe("reimbursement");
    });

    it("a vendor blocked by the platform or by this SGO is refused", async () => {
      const sgo = await makeAcceptingSgo("Blocked Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const rev = await reviewer(sgo);
      const one = await inReview(family, sgo);
      await setVendorApproval(sgo.orgId, one.vendor.id, "blocked", "Synthetic complaint on file.", rev);
      expect((await errorOf(approveRequest(sgo.orgId, one.id, { amountCents: 1000, route: "wallet_card" }, rev))).details).toMatchObject({ reason: "vendor_blocked" });
      expect((await getRequestDetail(sgo.orgId, one.id, rev)).routes.every((r) => !r.allowed)).toBe(true);
      await setVendorApproval(sgo.orgId, one.vendor.id, "none", "Complaint resolved.", rev);
      const admin = await makePlatformAdmin();
      await setVendorStatus(one.vendor.id, "blocked", "Synthetic platform block.", { userId: admin.id });
      expect((await errorOf(approveRequest(sgo.orgId, one.id, { amountCents: 1000, route: "wallet_card" }, rev))).details).toMatchObject({ reason: "vendor_blocked" });
      // A blocked vendor cannot be named on a new request either.
      expect((await errorOf(createDraft(baseDraft(family, sgo), family.actor))).details).toMatchObject({ reason: "vendor_blocked" });
    });

    it("an income check that expired or changed since review is refused", async () => {
      const sgo = await makeAcceptingSgo("Expired Check Synthetic Fund");
      const family = await makeTestFamily();
      const v = await fakeVerification(sgo.orgId, family);
      const req = await inReview(family, sgo);
      await setVerificationStatus(v.id, "eligible", { expiresAt: new Date("2026-11-30T15:00:00Z") });
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 1000, route: "wallet_card" }, await reviewer(sgo)))).details).toMatchObject({ reason: "verification_not_eligible" });
    });

    it("duplicate signals inside the SGO are shown in full, re-checked at approval, and need an acknowledgement that is recorded", async () => {
      const sgo = await makeAcceptingSgo("Within Dup Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const rev = await reviewer(sgo);
      const first = await inReview(family, sgo);
      const second = await inReview(family, sgo, {}, uniquePdf("second"));
      const d = await getRequestDetail(sgo.orgId, second.id, rev);
      expect(d.duplicates.withinSgo).toEqual([expect.objectContaining({ requestId: first.id, reasons: ["same_reference", "overlapping_period", "same_amount_in_window"], vendorReference: "INV-2027-0042" })]);
      expect(await errorOf(approveRequest(sgo.orgId, second.id, { amountCents: 1000, route: "wallet_card" }, rev))).toMatchObject({ code: "conflict", details: { reason: "duplicates_unacknowledged", codes: ["duplicate_within_sgo"] } });
      expect((await errorOf(approveRequest(sgo.orgId, second.id, { amountCents: 1000, route: "wallet_card", acknowledgeDuplicates: { note: "" } }, rev))).code).toBe("validation_failed");
      const ok = await approveRequest(sgo.orgId, second.id, { amountCents: 1000, route: "wallet_card", acknowledgeDuplicates: { note: "Second term of the same program; separate invoice." } }, rev);
      expect(ok.duplicateAcknowledgement).toEqual({ codes: ["duplicate_within_sgo"], matches: { withinSgoRequestIds: [first.id], otherSgoCount: 0 }, note: "Second term of the same program; separate invoice.", by: rev.userId, at: REQ_TEST_NOW });
      // A canceled duplicate no longer counts.
      await cancelRequest(first.id, family.actor);
      const third = await inReview(family, sgo, {}, uniquePdf("third"));
      expect((await getRequestDetail(sgo.orgId, third.id, rev)).duplicates.withinSgo.map((x) => x.requestId)).toEqual([second.id]);
    });

    it("related-party signals need an acknowledgement", async () => {
      const sgo = await makeAcceptingSgo("Related Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const rev = await reviewer(sgo);
      const req = await inReview(family, sgo, { vendor: { name: "Aunt Synthetic Tutoring", contactEmail: "Dana@Example.com" } });
      expect(await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 1000, route: "wallet_card" }, rev))).toMatchObject({ code: "conflict", details: { reason: "related_party_unacknowledged" } });
      const ok = await approveRequest(sgo.orgId, req.id, { amountCents: 1000, route: "wallet_card", acknowledgeRelatedParty: { note: "The family typed its own email as the vendor's contact; confirmed by phone." } }, rev);
      expect(ok.relatedPartyAcknowledgement).toMatchObject({ codes: ["contact_email_matches_household_adult"], by: rev.userId });
    });

    it("offerAward refuses a reimbursement that answers no request, and an award above the request's approved amount", async () => {
      const sgo = await makeAcceptingSgo("Award Guard Synthetic Fund");
      const family = await makeTestFamily();
      const v = await fakeVerification(sgo.orgId, family);
      const rev = await reviewer(sgo);
      const actor = { type: "user" as const, userId: rev.userId, mode: "test" as const };
      expect((await errorOf(offerAward(sgo.orgId, { verificationId: v.id, amountCents: 1000, paymentMethod: "reimbursement" }, actor))).code).toBe("validation_failed");
      const req = await inReview(family, sgo);
      // In review (not approved): no award may answer it yet.
      expect((await errorOf(offerAward(sgo.orgId, { verificationId: v.id, requestId: req.id, amountCents: 1000, paymentMethod: "qualified_digital_wallet" }, actor))).code).toBe("conflict");
      const db = await getDb();
      await db.update(schema.purchaseRequests).set({ status: "approved", approvedAmountCents: 5000 }).where(eq(schema.purchaseRequests.id, req.id));
      expect((await errorOf(offerAward(sgo.orgId, { verificationId: v.id, requestId: req.id, amountCents: 5001, paymentMethod: "qualified_digital_wallet" }, actor))).code).toBe("validation_failed");
      expect((await errorOf(offerAward(sgo.orgId, { verificationId: v.id, requestId: req.id, amountCents: 5000, paymentMethod: "other" }, actor))).code).toBe("validation_failed");
      expect((await errorOf(offerAward(sgo.orgId, { verificationId: v.id, requestId: req.id, amountCents: 5000, paymentMethod: "qualified_digital_wallet" }, { ...actor, mode: "live" }))).code).toBe("not_found");
    });
  });

  describe("more info and decline", () => {
    it("asks the family, declines with a reason shown to the family, and refuses decisions out of order", async () => {
      const sgo = await makeAcceptingSgo("Decline Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const rev = await reviewer(sgo);
      const req = await inReview(family, sgo);
      expect((await errorOf(requestMoreInfo(sgo.orgId, req.id, { message: "" }, rev))).code).toBe("validation_failed");
      await requestMoreInfo(sgo.orgId, req.id, { message: "Which weeks does the invoice cover?" }, rev);
      expect((await errorOf(approveRequest(sgo.orgId, req.id, { amountCents: 1000, route: "wallet_card" }, rev))).details).toMatchObject({ reason: "not_in_review" });
      expect((await errorOf(requestMoreInfo(sgo.orgId, req.id, { message: "Again?" }, rev))).details).toMatchObject({ reason: "illegal_transition" });
      expect((await errorOf(declineRequest(sgo.orgId, req.id, { reason: "x" }, rev))).code).toBe("validation_failed");
      const declined = await declineRequest(sgo.orgId, req.id, { reason: "This organization funds school-year tutoring only." }, rev);
      expect(declined).toMatchObject({ status: "declined", declineCode: "sgo_declined", declineReason: "This organization funds school-year tutoring only." });
      expect(await listEvents({ orgId: sgo.orgId, type: "request.declined" })).toHaveLength(1);
      expect((await errorOf(declineRequest(sgo.orgId, req.id, { reason: "Again." }, rev))).details).toMatchObject({ reason: "not_decidable" });
      const db = await getDb();
      const [mail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_declined"));
      expect(mail?.text).toContain("school-year tutoring only");
      const [moreInfoMail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_more_info"));
      expect(moreInfoMail?.toEmail).toBe("dana@example.com");
    });
  });

  it("evaluateRoutes is a pure statement of the route rules", () => {
    const base = { chargedByStudentSchool: false, alreadyPaid: false, vendorBlocked: false, vendorPreApproved: false, vendorAcceptedRefundTerms: false, cardAvailable: true };
    const allowed = (ctx: typeof base) => evaluateRoutes(ctx).filter((r) => r.allowed).map((r) => r.route);
    expect(allowed(base)).toEqual(["wallet_card"]);
    expect(allowed({ ...base, alreadyPaid: true, vendorPreApproved: true })).toEqual(["family_reimbursement", "vendor_direct", "wallet_card"]);
    expect(allowed({ ...base, chargedByStudentSchool: true, alreadyPaid: true, vendorPreApproved: true })).toEqual(["school_direct"]);
    expect(allowed({ ...base, chargedByStudentSchool: true, vendorBlocked: true })).toEqual([]);
    // No card partner (live mode, production): the wallet route fails closed and says why.
    expect(allowed({ ...base, cardAvailable: false })).toEqual([]);
    expect(evaluateRoutes({ ...base, cardAvailable: false }).find((r) => r.route === "wallet_card")?.note).toMatch(/contracted card or payout partner/);
    for (const r of evaluateRoutes(base)) expect(r.source).toMatch(/01-rules\.md F\d/);
  });
});
