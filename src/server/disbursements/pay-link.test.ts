/**
 * Vendor payment links end to end on the sandbox provider with the job queue: sending, the vendor page's data
 * minimisation, token expiry, reuse and tampering, acceptance with the exact words, payouts settled by a job (once),
 * the instant-payout fee, disputes, and failing closed in live mode and production. Everything is SYNTHETIC.
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { hashToken } from "@/lib/crypto";
import { renderConsent } from "@/server/consents";
import { listFeesForDisbursements } from "@/server/fees";
import { makePlatformAdmin } from "@/server/households/test-support";
import { getRequestDetail } from "@/server/requests";
import { REQ_TEST_NOW, staff } from "@/server/requests/test-support";
import { setSetting } from "@/server/settings";
import { useTestDb } from "../../../tests/helpers/db";
import { drainJobs, errorOf } from "../verifications/test-support";
import { cancelDisbursement, withdrawApproval } from "./manage";
import { getVendorPayView, sendVendorPayLink, vendorAccept, vendorDispute } from "./pay-link";
import { setDisbursementProviderForTests, sandboxProvider } from "./provider";
import { sweepDisbursements, syncDisbursement } from "./sync";
import { acceptForm, approvedRequest, auditActions, awardOf, disbursementRow, eventCount, makeAcceptingSgo, makeTestFamily, payLinkToken, requestRow, VENDOR_BILLING_EMAIL, VENDOR_CLIENT } from "./test-support";

async function linkRow(disbursementId: string) {
  const db = await getDb();
  return db.select().from(schema.vendorPayLinks).where(eq(schema.vendorPayLinks.disbursementId, disbursementId));
}

describe("vendor payment links", () => {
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

  it("sends a single-use link by email, stores only the token's hash, and never returns or logs the token", async () => {
    const f = await approvedRequest("vendor_direct");
    const sent = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    expect(sent.disbursement).toMatchObject({ status: "awaiting_vendor", method: "vendor_payout", provider: "sandbox", simulated: true, amountCents: 125_000 });
    expect(sent.link.sentTo).toBe(VENDOR_BILLING_EMAIL);
    expect(sent.link.expiresAt.toISOString()).toBe(addMs(new Date(REQ_TEST_NOW), 14 * MS.day).toISOString());
    const token = await payLinkToken();
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const [link] = await linkRow(sent.disbursement.id);
    expect(link!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(sent)).not.toContain(token);
    const db = await getDb();
    const audits = await db.select().from(schema.auditLogs);
    expect(JSON.stringify(audits)).not.toContain(token);
    const events = await db.select().from(schema.requestEvents);
    expect(JSON.stringify(events)).not.toContain(token);
    const [mail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "vendor_pay_link"));
    // The email names no student or family.
    expect(mail!.text).not.toMatch(/Riley|Dana|Sample/);
    expect(mail!.text).toContain("sandbox test: no money will move");
    expect(await auditActions("disbursement.pay_link_send")).toHaveLength(1);
  });

  it("the vendor page shows the minimum: SGO, amount, student's name, reference, expiry; nothing else about the family", async () => {
    const f = await approvedRequest("vendor_direct");
    await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const view = await getVendorPayView(await payLinkToken(), VENDOR_CLIENT);
    expect(view).toMatchObject({ sgoName: "Payments Synthetic Fund", amountCents: 125_000, studentName: "Riley Sample", vendorReference: "INV-2027-0042", vendorName: "Synthetic Tutoring Co", simulated: true });
    expect(view.payoutOptions).toEqual({ standard: { feeCents: 0, payoutCents: 125_000 }, instant: null });
    expect(view.statements.text).toContain("Synthetic Tutoring Co is not related, directly or indirectly, to Riley Sample");
    const blob = JSON.stringify(view);
    for (const leak of ["dana@example.com", "Dana", "100 FIXTURE LANE", "HOUSTON", "77002", f.family.householdId, f.requestId, "weekly math tutoring", "Harris"]) expect(blob).not.toContain(leak);
    expect(Object.keys(view).sort()).toEqual(["amountCents", "expiresAt", "label", "payoutOptions", "sgoName", "simulated", "statements", "studentName", "vendorName", "vendorReference"]);
  });

  it("unknown, tampered, used, expired and revoked links are indistinguishable", async () => {
    const f = await approvedRequest("vendor_direct");
    await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const token = await payLinkToken();
    const notFound = async (t: unknown) => {
      const e = await errorOf(getVendorPayView(t as string, VENDOR_CLIENT));
      return `${e.code}:${e.message}`;
    };
    const expected = "not_found:Payment link not found";
    expect(await notFound(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`)).toBe(expected);
    expect(await notFound("A".repeat(43))).toBe(expected);
    expect(await notFound("short")).toBe(expected);
    expect(await notFound("../../etc/passwd" + "x".repeat(40))).toBe(expected);
    expect(await notFound(null)).toBe(expected);

    // Resending revokes the first link.
    await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const second = await payLinkToken();
    expect(second).not.toBe(token);
    expect(await notFound(token)).toBe(expected);

    // Used.
    await vendorAccept(second, acceptForm(), VENDOR_CLIENT);
    expect(await notFound(second)).toBe(expected);
    expect((await errorOf(vendorAccept(second, acceptForm(), VENDOR_CLIENT))).message).toBe("Payment link not found");
    expect((await errorOf(vendorDispute(second, { code: "not_ours" }, VENDOR_CLIENT))).message).toBe("Payment link not found");

    // Expired.
    const g = await approvedRequest("vendor_direct", { family: await makeTestFamily("expiry-family@example.com"), sgo: f.sgo, draft: { vendorReference: "INV-EXP", amountCents: 90_000 } });
    // Family g reused the vendor family f created: the email on file is f's, so the SGO must confirm one itself.
    expect(await errorOf(sendVendorPayLink(g.sgo.orgId, g.requestId, {}, g.reviewer))).toMatchObject({ code: "validation_failed", details: { fields: { sendTo: expect.any(String) } } });
    await sendVendorPayLink(g.sgo.orgId, g.requestId, { sendTo: VENDOR_BILLING_EMAIL }, g.reviewer);
    const expiring = await payLinkToken();
    setTestNow(addMs(new Date(REQ_TEST_NOW), 14 * MS.day + 1));
    expect(await notFound(expiring)).toBe(expected);
  });

  it("rate-limits the vendor page per client address, counting invalid tokens too", async () => {
    vi.stubEnv("ECCA_DISABLE_RATE_LIMITS", "false");
    const client = { request: { ip: "198.51.100.77", userAgent: "vitest" } };
    for (let i = 0; i < 30; i++) expect((await errorOf(getVendorPayView("A".repeat(43), client))).code).toBe("not_found");
    expect((await errorOf(getVendorPayView("A".repeat(43), client))).code).toBe("rate_limited");
    expect((await errorOf(getVendorPayView("A".repeat(43), { request: { ip: "198.51.100.78" } }))).code).toBe("not_found");
  });

  it("acceptance stores the exact words, verifies the vendor platform-wide, and a job settles the payout once (retries change nothing)", async () => {
    const f = await approvedRequest("vendor_direct");
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const token = await payLinkToken();
    const view = await getVendorPayView(token, VENDOR_CLIENT);
    const accepted = await vendorAccept(token, acceptForm({ shownSha256: view.statements.sha256 }), VENDOR_CLIENT);
    expect(accepted).toMatchObject({ status: "accepted", amountCents: 125_000, feeCents: 0, payoutCents: 125_000, payoutSpeed: "standard", simulated: true });
    expect(accepted.businessInvitation).toMatchObject({ optional: true, signupPath: "/partner/signup", vendorId: f.vendorId, prefill: { businessName: "Synthetic Tutoring Company LLC", email: "sam@synthetic-tutoring.example.com" } });

    const db = await getDb();
    const [acc] = await db.select().from(schema.vendorAcceptances).where(eq(schema.vendorAcceptances.disbursementId, disbursement.id));
    const rerendered = renderConsent("vendor_payment_terms", "en", acc!.vars as never, { version: acc!.copyVersion });
    expect(rerendered.sha256).toBe(acc!.copySha256);
    expect(acc!.copySha256).toBe(view.statements.sha256);
    expect(rerendered.text).toContain("will return to Payments Synthetic Fund any amount it receives that is more than the student's cost, or that Payments Synthetic Fund paid in error");
    expect(acc).toMatchObject({ legalName: "Synthetic Tutoring Company LLC", contactPhone: "7135550100", payoutSpeed: "standard", ip: "192.0.2.44" });
    const [vendor] = await db.select().from(schema.vendors).where(eq(schema.vendors.id, f.vendorId));
    expect(vendor).toMatchObject({ status: "verified", refundTermsCopyVersion: "vendor_payment_terms.v1", refundTermsSha256: acc!.copySha256 });
    expect(vendor!.refundTermsAcceptedAt).not.toBeNull();

    expect(await disbursementRow(disbursement.id)).toMatchObject({ status: "processing", payoutSpeed: "standard" });
    expect((await requestRow(f.requestId)).status).toBe("approved");
    const ref = (await disbursementRow(disbursement.id)).providerRef!;
    expect(ref).toMatch(/^sbx_po_/);

    await drainJobs();
    expect(await disbursementRow(disbursement.id)).toMatchObject({ status: "settled", settledAmountCents: 125_000 });
    expect(await requestRow(f.requestId)).toMatchObject({ status: "closed", paidAmountCents: 125_000 });
    expect((await awardOf(f.requestId)).status).toBe("paid");

    // The job retried twice more: one transition, one event, one ledger-free settlement.
    expect(await syncDisbursement(disbursement.id)).toBe("already_settled");
    expect(await syncDisbursement(disbursement.id)).toBe("already_settled");
    expect(await eventCount(f.sgo.orgId, "request.paid")).toBe(1);
    expect(await eventCount(f.sgo.orgId, "request.closed")).toBe(1);
    const statusEvents = await db.select().from(schema.requestEvents).where(eq(schema.requestEvents.requestId, f.requestId));
    expect(statusEvents.filter((e) => e.type === "status.paid")).toHaveLength(1);
    expect(statusEvents.find((e) => e.type === "vendor.accepted")).toMatchObject({ actorType: "vendor" });
    expect(await auditActions("vendor.accept_payment")).toHaveLength(1);

    const detail = await getRequestDetail(f.sgo.orgId, f.requestId, f.reviewer);
    expect(detail.payment.disbursements).toHaveLength(1);
    expect(detail.payment.disbursements[0]).toMatchObject({ simulated: true, provider: "sandbox", vendorFeeCents: 0 });
  });

  it("school_direct: the school accepts its duty to return any excess (F7) the same way", async () => {
    const f = await approvedRequest("school_direct");
    await sendVendorPayLink(f.sgo.orgId, f.requestId, { sendTo: "Bursar@Synthetic-School.example.org" }, f.reviewer);
    const token = await payLinkToken("bursar@synthetic-school.example.org");
    await vendorAccept(token, acceptForm(), VENDOR_CLIENT);
    await drainJobs();
    expect((await requestRow(f.requestId)).status).toBe("closed");
  });

  it("refuses bad acceptances: a statement not ticked, changed words, an instant payout not offered", async () => {
    const f = await approvedRequest("vendor_direct");
    await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const token = await payLinkToken();
    expect((await errorOf(vendorAccept(token, acceptForm({ statements: { notRelated: true, amountIsStudentCost: true, returnsExcess: false } }), VENDOR_CLIENT))).code).toBe("validation_failed");
    expect((await errorOf(vendorAccept(token, acceptForm({ statements: { notRelated: true, amountIsStudentCost: true } }), VENDOR_CLIENT))).code).toBe("validation_failed");
    expect((await errorOf(vendorAccept(token, acceptForm({ legalName: "‮evil" }), VENDOR_CLIENT))).code).toBe("validation_failed");
    expect((await errorOf(vendorAccept(token, acceptForm({ contactEmail: "not-an-email" }), VENDOR_CLIENT))).code).toBe("validation_failed");
    expect((await errorOf(vendorAccept(token, acceptForm({ shownSha256: "0".repeat(64) }), VENDOR_CLIENT))).details).toMatchObject({ reason: "copy_changed" });
    expect((await errorOf(vendorAccept(token, acceptForm({ payout: { speed: "instant", instantFeeCents: 0 } }), VENDOR_CLIENT))).details).toMatchObject({ reason: "instant_not_offered" });
    // Nothing was used up by the refusals.
    expect((await getVendorPayView(token, VENDOR_CLIENT)).amountCents).toBe(125_000);
  });

  it("vendor_instant_payout: offered only when active, shown as a dollar figure, charged only when ticked; standard stays free", async () => {
    const admin = await makePlatformAdmin();
    await setSetting("requests.fees", { active: "vendor_instant_payout", sgoFeeBps: 0, vendorInstantPayoutBps: 100, counselMemoRef: "SYNTHETIC memo", approvedAt: "2026-11-20T00:00:00Z" }, { actorUserId: admin.id });
    const f = await approvedRequest("vendor_direct");
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const token = await payLinkToken();
    const view = await getVendorPayView(token, VENDOR_CLIENT);
    expect(view.payoutOptions.standard).toEqual({ feeCents: 0, payoutCents: 125_000 });
    expect(view.payoutOptions.instant).toMatchObject({ feeCents: 1_250, payoutCents: 123_750, feeBps: 100 });
    expect(view.payoutOptions.instant!.statement.text).toContain("a fee of $12.50 is taken from this payment, so you receive $1,237.50 of the $1,250.00");
    expect(view.payoutOptions.instant!.statement.text).toContain("never charged to the student's family");
    // The fee figure must be the one shown.
    expect((await errorOf(vendorAccept(token, acceptForm({ payout: { speed: "instant", instantFeeCents: 1_000 } }), VENDOR_CLIENT))).details).toMatchObject({ reason: "fee_changed", feeCents: 1_250 });
    expect((await errorOf(vendorAccept(token, acceptForm({ payout: { speed: "instant" } }), VENDOR_CLIENT))).details).toMatchObject({ reason: "fee_changed" });
    const accepted = await vendorAccept(token, acceptForm({ payout: { speed: "instant", instantFeeCents: 1_250, instantShownSha256: view.payoutOptions.instant!.statement.sha256 } }), VENDOR_CLIENT);
    expect(accepted).toMatchObject({ feeCents: 1_250, payoutCents: 123_750, payoutSpeed: "instant" });
    await drainJobs();
    const settled = await disbursementRow(disbursement.id);
    // The SGO paid the approved amount; the vendor chose to receive less.
    expect(settled).toMatchObject({ status: "settled", settledAmountCents: 125_000, vendorFeeCents: 1_250, vendorFeeBps: 100 });
    const fees = await listFeesForDisbursements([disbursement.id]);
    expect(fees.map((x) => [x.kind, x.amountCents])).toEqual([["vendor_instant_payout_fee", 1_250]]);
    expect((await awardOf(f.requestId)).amountCents).toBe(125_000);
    // Retrying the settlement job writes no second fee row.
    await syncDisbursement(disbursement.id);
    expect(await listFeesForDisbursements([disbursement.id])).toHaveLength(1);
    const detail = await getRequestDetail(f.sgo.orgId, f.requestId, f.reviewer);
    expect(detail.payment.disbursements[0]).toMatchObject({ vendorFeeCents: 1_250, feeStructure: "vendor_instant_payout" });
  });

  it("a standard payout under an active instant-payout setting costs the vendor nothing", async () => {
    const admin = await makePlatformAdmin();
    await setSetting("requests.fees", { active: "vendor_instant_payout", sgoFeeBps: 0, vendorInstantPayoutBps: 125, counselMemoRef: "SYNTHETIC memo", approvedAt: "2026-11-20T00:00:00Z" }, { actorUserId: admin.id });
    const f = await approvedRequest("vendor_direct");
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
    await drainJobs();
    expect(await disbursementRow(disbursement.id)).toMatchObject({ status: "settled", vendorFeeCents: 0 });
    expect(await listFeesForDisbursements([disbursement.id])).toEqual([]);
  });

  it("a dispute cancels the payment, flags the request for the SGO and emails its reviewers; the SGO can then withdraw", async () => {
    const f = await approvedRequest("vendor_direct");
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    expect((await errorOf(vendorDispute(await payLinkToken(), { code: "nope" as "not_ours" }, VENDOR_CLIENT))).code).toBe("validation_failed");
    expect(await vendorDispute(await payLinkToken(), { code: "amount_wrong", note: "SYNTHETIC: our price is $1,200" }, VENDOR_CLIENT)).toEqual({ status: "disputed" });
    expect(await disbursementRow(disbursement.id)).toMatchObject({ status: "canceled", cancelReason: "vendor_dispute", vendorDisputeCode: "amount_wrong" });
    expect(await requestRow(f.requestId)).toMatchObject({ status: "approved", vendorDisputeCode: "amount_wrong" });
    const db = await getDb();
    const mails = await db.select().from(schema.emails).where(eq(schema.emails.template, "vendor_payment_disputed"));
    expect(mails.map((m) => m.toEmail).sort()).toEqual(["owner-payments-synthetic-fund@example.org", "reviewer-payments-synthetic-fund@example.org"]);
    expect(mails[0]!.text).not.toMatch(/Riley|Dana/);
    expect((await linkRow(disbursement.id))[0]).toMatchObject({ status: "disputed" });

    const closed = await withdrawApproval(f.sgo.orgId, f.requestId, { reason: "SYNTHETIC: vendor says the amount is wrong; family to resubmit" }, f.reviewer);
    expect(closed).toMatchObject({ status: "closed", closeReason: "approval_withdrawn" });
    expect((await awardOf(f.requestId)).status).toBe("revoked");
    expect(await eventCount(f.sgo.orgId, "request.closed")).toBe(1);
    const [mail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_approval_withdrawn"));
    expect(mail!.text).toContain("withdrew its approval");
  });

  it("the sweep expires an unanswered link, and withdrawing an approval revokes a live link", async () => {
    const f = await approvedRequest("vendor_direct");
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    setTestNow(addMs(new Date(REQ_TEST_NOW), 14 * MS.day + MS.minute));
    expect(await sweepDisbursements()).toMatchObject({ linksExpired: 1 });
    expect(await sweepDisbursements()).toMatchObject({ linksExpired: 0 });
    expect(await disbursementRow(disbursement.id)).toMatchObject({ status: "canceled", cancelReason: "pay_link_expired" });
    expect((await linkRow(disbursement.id))[0]).toMatchObject({ status: "expired" });
    // A new attempt is possible.
    const again = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    expect(again.disbursement.id).not.toBe(disbursement.id);
    const token = await payLinkToken();
    await withdrawApproval(f.sgo.orgId, f.requestId, { reason: "SYNTHETIC: family withdrew" }, f.reviewer);
    expect((await errorOf(getVendorPayView(token, VENDOR_CLIENT))).code).toBe("not_found");
    expect(await disbursementRow(again.disbursement.id)).toMatchObject({ status: "canceled" });
  });

  it("cancelDisbursement stops a link; a payout already on its way cannot be canceled or withdrawn", async () => {
    const f = await approvedRequest("vendor_direct");
    const first = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const token = await payLinkToken();
    expect((await errorOf(cancelDisbursement(f.sgo.orgId, first.disbursement.id, { reason: "" }, f.reviewer))).code).toBe("validation_failed");
    await cancelDisbursement(f.sgo.orgId, first.disbursement.id, { reason: "SYNTHETIC: wrong contact" }, f.reviewer);
    expect((await errorOf(getVendorPayView(token, VENDOR_CLIENT))).code).toBe("not_found");
    const second = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
    expect((await errorOf(cancelDisbursement(f.sgo.orgId, second.disbursement.id, { reason: "SYNTHETIC: too late" }, f.reviewer))).details).toMatchObject({ reason: "not_cancelable" });
    expect((await errorOf(withdrawApproval(f.sgo.orgId, f.requestId, { reason: "SYNTHETIC: too late" }, f.reviewer))).details).toMatchObject({ reason: "not_cancelable" });
  });

  it("a payout the vendor accepted cannot be canceled while the provider is creating it", async () => {
    const f = await approvedRequest("vendor_direct");
    const attempts: unknown[] = [];
    setDisbursementProviderForTests({
      ...sandboxProvider,
      createVendorPayout: async (input) => {
        // The SGO clicks "cancel" (or "withdraw") at the moment the payout is being created.
        attempts.push(await errorOf(cancelDisbursement(f.sgo.orgId, input.disbursementId, { reason: "SYNTHETIC: racing cancel" }, f.reviewer)));
        attempts.push(await errorOf(withdrawApproval(f.sgo.orgId, f.requestId, { reason: "SYNTHETIC: racing withdraw" }, f.reviewer)));
        return sandboxProvider.createVendorPayout(input);
      },
    });
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
    expect(attempts).toEqual([expect.objectContaining({ details: expect.objectContaining({ reason: "not_cancelable" }) }), expect.objectContaining({ details: expect.objectContaining({ reason: "not_cancelable" }) })]);
    expect(await disbursementRow(disbursement.id)).toMatchObject({ status: "processing" });
    expect((await requestRow(f.requestId)).status).toBe("approved");
  });

  it("a provider error fails the payout (nothing paid) and the SGO may try again", async () => {
    const f = await approvedRequest("vendor_direct");
    setDisbursementProviderForTests({ ...sandboxProvider, createVendorPayout: async () => Promise.reject(new Error("SYNTHETIC outage")) });
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
    expect(await disbursementRow(disbursement.id)).toMatchObject({ status: "failed", failureReason: "provider_error" });
    expect((await requestRow(f.requestId)).status).toBe("approved");
    setDisbursementProviderForTests(null);
    expect((await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer)).disbursement.status).toBe("awaiting_vendor");
  });

  it("refuses: a reimbursement or card approval, a missing vendor email, more than approved, a viewer, other tenants", async () => {
    const f = await approvedRequest("vendor_direct", { draft: { vendor: { name: "No Email Synthetic Tutors", state: "TX", website: "https://no-email.example.com" } } });
    expect((await errorOf(sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer))).details).toMatchObject({ fields: { sendTo: expect.any(String) } });
    expect((await errorOf(sendVendorPayLink(f.sgo.orgId, f.requestId, { sendTo: "ok@example.com", amountCents: 125_001 }, f.reviewer))).code).toBe("validation_failed");
    expect((await errorOf(sendVendorPayLink(f.sgo.orgId, f.requestId, { sendTo: "not an email" }, f.reviewer))).code).toBe("validation_failed");
    const viewer = await staff(f.sgo, "viewer", "link-viewer@example.org");
    expect((await errorOf(sendVendorPayLink(f.sgo.orgId, f.requestId, { sendTo: "ok@example.com" }, viewer))).code).toBe("forbidden");
    const other = await makeAcceptingSgo("Other Link Synthetic Fund");
    expect((await errorOf(sendVendorPayLink(other.orgId, f.requestId, { sendTo: "ok@example.com" }, await staff(other, "reviewer", "other-link@example.org")))).code).toBe("not_found");
    const r = await approvedRequest("family_reimbursement", { sgo: f.sgo, family: await makeTestFamily("reimb-link@example.com") });
    expect((await errorOf(sendVendorPayLink(f.sgo.orgId, r.requestId, { sendTo: "ok@example.com" }, f.reviewer))).details).toMatchObject({ reason: "route_mismatch" });
  });

  describe("fails closed without a contracted partner", () => {
    it("live mode: no link can be sent (recorded payments still work)", async () => {
      const f = await approvedRequest("vendor_direct", { mode: "live" });
      const res = await errorOf(sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer));
      expect(res.code).toBe("not_available");
      expect(res.message).toMatch(/contracted card or payout partner/);
      expect(res.details).toMatchObject({ reason: "live_mode" });
    });

    it("production with the sandbox provider: refused even for test requests, and an existing link cannot be accepted", async () => {
      const f = await approvedRequest("vendor_direct");
      await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
      const token = await payLinkToken();
      vi.stubEnv("NODE_ENV", "production");
      expect((await errorOf(sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer))).details).toMatchObject({ reason: "production_sandbox" });
      expect((await errorOf(vendorAccept(token, acceptForm(), VENDOR_CLIENT))).details).toMatchObject({ reason: "production_sandbox" });
      vi.unstubAllEnvs();
      expect((await getVendorPayView(token, VENDOR_CLIENT)).amountCents).toBe(125_000);
    });

    it("DISBURSEMENTS_PROVIDER=disabled turns the simulation off", async () => {
      const f = await approvedRequest("vendor_direct");
      vi.stubEnv("DISBURSEMENTS_PROVIDER", "disabled");
      expect((await errorOf(sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer))).details).toMatchObject({ reason: "provider_disabled" });
    });
  });
});
