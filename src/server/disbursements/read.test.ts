/**
 * Read models over purchase-request payments: ledger, per-student totals, the auditor export by route, home-page
 * counts, the fee statement and the platform overview, with tenant isolation. Everything is SYNTHETIC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MS, setTestNow } from "@/lib/clock";
import { parseCsvRecords } from "@/lib/csv";
import { makePlatformAdmin } from "@/server/households/test-support";
import { acceptReceipt, recordRefund, requireReceipt, submitReceipt } from "@/server/requests";
import { REQ_TEST_NOW, staff, uniquePdf } from "@/server/requests/test-support";
import { setSetting } from "@/server/settings";
import { allJobHandlers, allRecurringJobs } from "@/server/jobs/registry";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf } from "../verifications/test-support";
import { issueCard, simulateCapture } from "./card";
import { getDisbursement, listRequestDisbursements } from "./manage";
import { sendVendorPayLink } from "./pay-link";
import { adminPaymentsOverview, exportPaymentsCsv, listPayments, PAYMENTS_EXPORT_COLUMNS, requestFeeStatement, sgoRequestCounts, studentTotals } from "./read";
import { recordExternalPayment } from "./recorded";
import { approvedRequest, makeAcceptingSgo, makeTestFamily, VENDOR_BILLING_EMAIL } from "./test-support";

const CHECK = { method: "check" as const, reference: "SYN-CHK-3001", paidOn: "2026-11-30" };

describe("payment read models", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  async function scenario() {
    const admin = await makePlatformAdmin();
    await setSetting("requests.fees", { active: "sgo_invoiced", sgoFeeBps: 50, vendorInstantPayoutBps: 0, counselMemoRef: "SYNTHETIC memo", approvedAt: "2026-11-20T00:00:00Z" }, { actorUserId: admin.id });
    const sgo = await makeAcceptingSgo("Ledger Synthetic Fund");
    // A school payment recorded from the SGO's bank.
    const school = await approvedRequest("school_direct", { sgo, draft: { vendor: { name: "=HYPERLINK(\"http://evil.example\")", kind: "school", state: "TX", website: "https://evil-school.example.com", contactEmail: "bursar@evil-school.example.com" }, vendorReference: "+SUM(A1)" } });
    await recordExternalPayment(sgo.orgId, school.requestId, { ...CHECK, amountCents: 125_000 }, school.reviewer);
    // A card payment with a short receipt and a partial return.
    const card = await approvedRequest("wallet_card", { sgo, family: await makeTestFamily("ledger-card@example.com") });
    await simulateCapture(sgo.orgId, (await issueCard(sgo.orgId, card.requestId, {}, card.reviewer)).id, {}, card.reviewer);
    const receipt = await submitReceipt(card.requestId, { bytes: uniquePdf("ledger"), filename: "r.pdf", contentType: "application/pdf", amountCents: 100_000 }, card.family.actor);
    await acceptReceipt(sgo.orgId, card.requestId, receipt.id, { receiptAmountCents: 100_000 }, card.reviewer);
    await recordRefund(sgo.orgId, card.requestId, { amountCents: 10_000, reference: "@SYN-DEP", receivedOn: "2026-11-30" }, card.reviewer);
    // A vendor link waiting for the vendor.
    const link = await approvedRequest("vendor_direct", { sgo, family: await makeTestFamily("ledger-link@example.com") });
    await sendVendorPayLink(sgo.orgId, link.requestId, { sendTo: VENDOR_BILLING_EMAIL }, link.reviewer);
    // An approved request with nothing started.
    const idle = await approvedRequest("vendor_direct", { sgo, family: await makeTestFamily("ledger-idle@example.com") });
    await requireReceipt(sgo.orgId, idle.requestId, idle.reviewer);
    return { sgo, school, card, link, idle, viewer: await staff(sgo, "viewer", "ledger-viewer@example.org") };
  }

  it("ledger: every payment with its provider label and every fee; filters, paging and tenant isolation", async () => {
    const s = await scenario();
    const page = await listPayments(s.sgo.orgId, {}, s.viewer);
    expect(page.items).toHaveLength(3);
    const byRoute = Object.fromEntries(page.items.map((i) => [i.route, i]));
    expect(byRoute.school_direct).toMatchObject({ status: "settled", provider: "recorded", simulated: false, fees: { structure: "sgo_invoiced", sgoFeeCents: 625, familyFeeCents: 0 }, feeRows: [{ kind: "request_sgo_fee", amountCents: 625 }], studentName: "Riley Sample" });
    expect(byRoute.wallet_card).toMatchObject({ status: "settled", simulated: true, label: expect.stringMatching(/Sandbox/), card: { cardholder: "sgo" } });
    expect(byRoute.vendor_direct).toMatchObject({ status: "awaiting_vendor", feeRows: [] });
    expect((await listPayments(s.sgo.orgId, { route: "wallet_card" }, s.viewer)).items).toHaveLength(1);
    expect((await listPayments(s.sgo.orgId, { status: "settled" }, s.viewer)).items).toHaveLength(2);
    const first = await listPayments(s.sgo.orgId, { limit: 2 }, s.viewer);
    expect(first.nextCursor).not.toBeNull();
    expect((await listPayments(s.sgo.orgId, { limit: 2, cursor: first.nextCursor }, s.viewer)).items).toHaveLength(1);
    expect((await errorOf(listPayments(s.sgo.orgId, { cursor: "dsb_nope" }, s.viewer))).code).toBe("bad_request");
    expect((await listPayments(s.sgo.orgId, {}, { ...s.viewer, mode: "live" })).items).toHaveLength(0);
    const other = await makeAcceptingSgo("Other Ledger Synthetic Fund");
    const otherViewer = await staff(other, "viewer", "other-ledger@example.org");
    expect((await listPayments(other.orgId, {}, otherViewer)).items).toHaveLength(0);
    expect((await errorOf(listPayments(s.sgo.orgId, {}, otherViewer))).code).toBe("forbidden");
    expect((await errorOf(getDisbursement(other.orgId, page.items[0]!.id, otherViewer))).code).toBe("not_found");
    expect((await errorOf(listRequestDisbursements(other.orgId, s.card.requestId, otherViewer))).code).toBe("not_found");
    expect(await listRequestDisbursements(s.sgo.orgId, s.card.requestId, s.viewer)).toHaveLength(1);
  });

  it("per-student totals: requested, approved, paid, receipted, refund due, refunded", async () => {
    const s = await scenario();
    const totals = await studentTotals(s.sgo.orgId, s.viewer);
    // Four households, each with its own student "Riley Sample".
    expect(totals).toHaveLength(4);
    const card = totals.find((t) => t.paidCents === 125_000 && t.receiptedCents === 100_000)!;
    expect(card).toMatchObject({ requestCount: 1, requestedCents: 125_000, approvedCents: 125_000, receiptedCents: 100_000, refundDueCents: 15_000, refundedCents: 10_000 });
    const sum = (k: "requestedCents" | "approvedCents" | "paidCents" | "refundDueCents") => totals.reduce((a, t) => a + t[k], 0);
    expect(sum("requestedCents")).toBe(500_000);
    expect(sum("approvedCents")).toBe(500_000);
    expect(sum("paidCents")).toBe(250_000);
    expect(sum("refundDueCents")).toBe(15_000);
  });

  it("auditor export: grouped by route, the rule for each, returns with the income-in-year-of-return note, formula-safe, audited", async () => {
    const s = await scenario();
    const out = await exportPaymentsCsv(s.sgo.orgId, { from: "2026-11-01", to: "2026-11-30" }, s.viewer);
    expect(out.filename).toBe(`sandbox-request-payments-by-route-${s.sgo.orgId}-2026-11-01-to-2026-11-30.csv`);
    const rows = parseCsvRecords(out.csv);
    expect(Object.keys(rows[0]!)).toEqual([...PAYMENTS_EXPORT_COLUMNS]);
    expect(rows.map((r) => `${r.route}:${r.row_type}`)).toEqual(["school_direct:payment", "wallet_card:payment", "wallet_card:refund_received"]);
    const school = rows[0]!;
    expect(school).toMatchObject({ method: "recorded_check", provider: "recorded", simulated: "no", amount_cents: "125000", sgo_fee_cents: "625", family_fee_cents: "0", route_rule: expect.stringContaining("1.25F-3(c)(5)(iii)") });
    // Untrusted text cannot become a spreadsheet formula.
    expect(school.vendor_name!.startsWith("'=")).toBe(true);
    const refund = rows[2]!;
    expect(refund).toMatchObject({ amount_cents: "10000", year: "2026", external_reference: "'@SYN-DEP", refund_due_cents: "15000" });
    expect(refund.note).toContain("income in the year of the return");
    expect(out.totalsByRoute).toMatchObject({ school_direct: { payments: 1, paidCents: 125_000 }, wallet_card: { payments: 1, paidCents: 125_000, refunds: 1, refundedCents: 10_000 }, vendor_direct: { payments: 0 }, family_reimbursement: { payments: 0 } });
    expect(out.notes.join(" ")).toMatch(/proposed regulations/);
    expect((await exportPaymentsCsv(s.sgo.orgId, { from: "2026-12-01", to: "2026-12-31" }, s.viewer)).rowCount).toBe(0);
    expect((await errorOf(exportPaymentsCsv(s.sgo.orgId, { from: "2026-12-31", to: "2026-12-01" }, s.viewer))).code).toBe("validation_failed");
    expect((await errorOf(exportPaymentsCsv(s.sgo.orgId, { from: "2026-13-01", to: "2026-12-01" }, s.viewer))).code).toBe("validation_failed");
    const other = await makeAcceptingSgo("Other Export Synthetic Fund");
    expect((await exportPaymentsCsv(other.orgId, { from: "2026-11-01", to: "2026-11-30" }, await staff(other, "viewer", "other-export@example.org"))).rowCount).toBe(0);
    const { listAuditLogs } = await import("@/server/audit");
    expect((await listAuditLogs({ action: "request_payments.export" })).items.length).toBeGreaterThanOrEqual(2);
  });

  it("home counts: decisions, vendors, receipts due and overdue, refunds due", async () => {
    const s = await scenario();
    const counts = await sgoRequestCounts(s.sgo.orgId, s.viewer);
    expect(counts).toMatchObject({ waitingForDecision: 0, waitingForVendor: 1, approvedNotPaid: 1, receiptsDue: 0, receiptsOverdue: 0, refundsDue: 1, refundsDueCents: 15_000, receiptsToReview: 0, vendorDisputes: 0 });
    // The idle request's receipt has no due date until it is paid; pay it, then let the window pass.
    await recordExternalPayment(s.sgo.orgId, s.idle.requestId, { ...CHECK, amountCents: 125_000 }, s.idle.reviewer);
    expect((await sgoRequestCounts(s.sgo.orgId, s.viewer)).receiptsDue).toBe(1);
    setTestNow(new Date(Date.parse(REQ_TEST_NOW) + 31 * MS.day));
    expect(await sgoRequestCounts(s.sgo.orgId, s.viewer)).toMatchObject({ receiptsDue: 0, receiptsOverdue: 1 });
  });

  it("fee statement: what the SGO owes from administrative funds, vendor-chosen fees disclosed; admin overview needs a platform admin", async () => {
    const s = await scenario();
    const statement = await requestFeeStatement(s.sgo.orgId, { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-01T06:00:00Z") }, s.viewer);
    expect(statement.owed.totalCents).toBe(625 + 625);
    expect(statement.owed.rows.every((r) => r.kind === "request_sgo_fee")).toBe(true);
    expect(statement.vendorPaid.totalCents).toBe(0);
    expect(statement.note).toMatch(/never reduce an award/);
    expect(statement.csv.split("\r\n")[0]).toContain("payer");
    expect((await errorOf(requestFeeStatement(s.sgo.orgId, { from: new Date("2026-12-01"), to: new Date("2026-11-01") }, s.viewer))).code).toBe("validation_failed");

    const admin = await makePlatformAdmin("overview-admin@example.com");
    const overview = await adminPaymentsOverview({ userId: admin.id }, { mode: "test" });
    expect(overview.requestsByStatus).toMatchObject({ closed: 1, paid: 1, approved: 2 });
    expect(overview.disbursements.find((d) => d.provider === "sandbox" && d.status === "settled")).toMatchObject({ count: 1, amountCents: 125_000 });
    expect(overview.fees.find((f) => f.kind === "request_sgo_fee")).toMatchObject({ count: 2, amountCents: 1_250 });
    expect(overview.payLinks).toMatchObject({ sent: 1 });
    expect((await errorOf(adminPaymentsOverview({ userId: s.viewer.userId }, { mode: "test" }))).code).toBe("forbidden");
    expect((await adminPaymentsOverview({ userId: admin.id }, { mode: "live" })).disbursements).toEqual([]);
  });

  it("registers its jobs: disbursement.sync, the hourly sweep and the hourly receipt reminders", () => {
    const handlers = allJobHandlers();
    for (const type of ["disbursement.sync", "disbursement.sweep", "request.receipt_reminders"]) expect(handlers[type]).toBeTypeOf("function");
    const recurring = allRecurringJobs().map((j) => j.type);
    expect(recurring).toEqual(expect.arrayContaining(["disbursement.sweep", "request.receipt_reminders"]));
  });
});
