/** The request screen's view model. Every amount and name here is SYNTHETIC. */
import { describe, expect, it } from "vitest";
import type { DisbursementView } from "@/server/disbursements";
import type { RouteCheck } from "@/server/requests";
import { outcomeLine, payOptions, paymentInFlight, requestPermissions, settledPayment, splitRoutes, stageOf } from "./view-model";

type Facts = Parameters<typeof outcomeLine>[0];

function facts(over: { status?: Facts["request"]["status"]; route?: Facts["request"]["decision"]["route"]; approved?: number | null; accepted?: number; declineCode?: "not_eligible" | "sgo_declined" | null; closeReason?: string | null; receipt?: Partial<Facts["payment"]["receipt"]>; paid?: number | null; dispute?: boolean; moreInfo?: boolean } = {}): Facts {
  return {
    request: {
      status: over.status ?? "in_review",
      amountCents: 125_000,
      moreInfo: over.moreInfo ? { message: "SYNTHETIC question", requestedAt: "2026-11-20T16:00:00.000Z", requestedBy: "usr_x" } : null,
      decision: {
        decidedAt: new Date("2026-11-25T16:00:00Z"),
        decidedBy: "usr_x",
        declineCode: over.declineCode ?? null,
        declineReason: null,
        approvedAmountCents: over.approved === undefined ? null : over.approved,
        route: over.route ?? null,
        approvalNotes: null,
        awardId: null,
        duplicateAcknowledgement: null,
        relatedPartyAcknowledgement: null,
      },
    },
    payment: {
      receipt: { required: false, acceptedCents: over.accepted ?? 0, dueAt: null, overdue: false, refundDueCents: 0, ...over.receipt },
      paidAmountCents: over.paid ?? null,
      paidAt: over.paid ? new Date("2026-11-28T16:00:00Z") : null,
      closeReason: over.closeReason ?? null,
      vendorDispute: over.dispute ? { code: "amount_wrong", at: new Date("2026-11-29T16:00:00Z") } : null,
    },
    student: { firstName: "Riley", lastName: "Sample" },
    vendor: { name: "Synthetic Tutoring Co" },
  } as Facts;
}

function payment(status: DisbursementView["status"], over: Partial<DisbursementView> = {}): DisbursementView {
  return { id: `dsb_${status}`, status, simulated: true, method: "wallet_card", amountCents: 100_000, ...over } as DisbursementView;
}

describe("stageOf", () => {
  it("follows the request status", () => {
    expect(stageOf(facts({ status: "submitted" }), [])).toBe("income_check");
    expect(stageOf(facts({ status: "in_review" }), [])).toBe("decide");
    expect(stageOf(facts({ status: "more_info" }), [])).toBe("waiting_on_family");
    expect(stageOf(facts({ status: "paid" }), [])).toBe("after_payment");
    for (const s of ["declined", "canceled", "expired", "closed", "draft"] as const) expect(stageOf(facts({ status: s }), [])).toBe("final");
  });

  it("splits approved requests by what they wait on", () => {
    expect(stageOf(facts({ status: "approved", route: "vendor_direct", approved: 100_000 }), [])).toBe("pay");
    expect(stageOf(facts({ status: "approved", route: "vendor_direct", approved: 100_000 }), [payment("awaiting_vendor")])).toBe("in_flight");
    // An ended attempt does not count as under way.
    expect(stageOf(facts({ status: "approved", route: "wallet_card", approved: 100_000 }), [payment("canceled"), payment("failed")])).toBe("pay");
    expect(stageOf(facts({ status: "approved", route: "family_reimbursement", approved: 100_000, accepted: 99_999 }), [])).toBe("reimbursement_receipt");
    expect(stageOf(facts({ status: "approved", route: "family_reimbursement", approved: 100_000, accepted: 100_000 }), [])).toBe("pay");
  });
});

describe("outcomeLine", () => {
  const line = (f: Facts, d: DisbursementView[] = []) => outcomeLine(f, d).text;

  it("says what happens next, in one line, for every stage", () => {
    expect(line(facts({ status: "submitted" }))).toBe("Waiting for the household's income check. Nothing to decide yet.");
    expect(line(facts())).toBe("Needs your decision: $1,250.00 requested for Riley Sample at Synthetic Tutoring Co.");
    expect(line(facts({ status: "more_info", moreInfo: true }))).toMatch(/^Waiting for the family's answer to your question of Nov 20, 2026\.$/);
    expect(line(facts({ status: "approved", route: "school_direct", approved: 100_000 }))).toBe("Approved for $1,000.00, to pay the school directly. Not paid yet.");
    expect(line(facts({ status: "approved", route: "family_reimbursement", approved: 100_000 }))).toContain("Pay only after a receipt is accepted");
    expect(line(facts({ status: "approved", route: "wallet_card", approved: 100_000 }), [payment("issued")])).toBe("Approved for $1,000.00. A single-use card was issued; waiting for the vendor to charge it. Simulated: no money moves.");
    expect(line(facts({ status: "approved", route: "vendor_direct", approved: 100_000 }), [payment("awaiting_vendor", { simulated: false, method: "vendor_payout" })])).toBe("Approved for $1,000.00. A payment link was sent; waiting for the vendor to accept it.");
    expect(line(facts({ status: "approved", route: "vendor_direct", approved: 100_000 }), [payment("processing", { simulated: false, method: "vendor_payout" })])).toBe("Approved for $1,000.00. The payout is on its way.");
  });

  it("puts a vendor dispute first when nothing is under way", () => {
    const o = outcomeLine(facts({ status: "approved", route: "vendor_direct", approved: 100_000, dispute: true }), []);
    expect(o.tone).toBe("danger");
    expect(o.text).toContain("disputed");
  });

  it("after payment, a refund due outranks an overdue receipt", () => {
    expect(line(facts({ status: "paid", paid: 100_000, receipt: { refundDueCents: 5_000, overdue: true } }))).toBe("Paid $1,000.00 on Nov 28, 2026. $50.00 was paid above the receipted cost and must come back to your organization.");
    expect(outcomeLine(facts({ status: "paid", paid: 100_000, receipt: { required: true, overdue: true, dueAt: new Date("2026-11-29T16:00:00Z") } }), []).tone).toBe("danger");
    expect(line(facts({ status: "paid", paid: 100_000, receipt: { required: true, dueAt: new Date("2026-12-28T16:00:00Z") } }))).toBe("Paid $1,000.00 on Nov 28, 2026. Receipt due by Dec 28, 2026.");
  });

  it("final states never promise anything", () => {
    expect(line(facts({ status: "declined", declineCode: "not_eligible" }))).toBe("Declined: the household's income check was not eligible.");
    expect(line(facts({ status: "declined", declineCode: "sgo_declined" }))).toBe("Declined by your organization on Nov 25, 2026.");
    expect(line(facts({ status: "closed", closeReason: "approval_withdrawn" }))).toContain("withdrew its approval");
    expect(outcomeLine(facts({ status: "closed", closeReason: "completed", paid: 100_000 }), []).tone).toBe("success");
    for (const s of ["submitted", "in_review", "approved", "declined", "closed"] as const) expect(line(facts({ status: s, approved: 1 }))).not.toMatch(/scholarship|award/i);
  });
});

describe("permissions", () => {
  it("viewers look; reviewers decide and pay; only owners and admins see card numbers; sandbox controls only in test", () => {
    expect(requestPermissions("viewer", "test")).toEqual({ canDecide: false, canPay: false, canRevealCard: false, canManageVendor: false, canSimulate: false });
    expect(requestPermissions("reviewer", "test")).toEqual({ canDecide: true, canPay: true, canRevealCard: false, canManageVendor: true, canSimulate: true });
    expect(requestPermissions("admin", "live")).toEqual({ canDecide: true, canPay: true, canRevealCard: true, canManageVendor: true, canSimulate: false });
    expect(requestPermissions("owner", "test").canRevealCard).toBe(true);
  });
});

describe("routes and payment options", () => {
  it("offers the allowed routes in the rules' order and keeps the others with their reasons", () => {
    const routes: RouteCheck[] = [
      { route: "family_reimbursement", allowed: false, note: "Only when the family has already paid the vendor.", source: "F6" },
      { route: "school_direct", allowed: false, note: "Only for charges made by the student's own school.", source: "F7" },
      { route: "vendor_direct", allowed: true, note: "ok", source: "F8" },
      { route: "wallet_card", allowed: true, note: "ok", source: "F9" },
    ];
    const s = splitRoutes(routes);
    expect(s.allowed.map((r) => r.route)).toEqual(["vendor_direct", "wallet_card"]);
    expect(s.notAllowed.map((r) => r.route)).toEqual(["family_reimbursement", "school_direct"]);
  });

  it("offers only the payment actions the approved route and the mode allow", () => {
    expect(payOptions("vendor_direct", true)).toEqual(["pay_link", "record"]);
    expect(payOptions("school_direct", false)).toEqual(["record"]);
    expect(payOptions("wallet_card", true)).toEqual(["card"]);
    expect(payOptions("wallet_card", false)).toEqual([]);
    expect(payOptions("family_reimbursement", true)).toEqual(["reimburse"]);
    expect(payOptions(null, true)).toEqual([]);
  });

  it("finds the payment under way and the one made", () => {
    expect(paymentInFlight([payment("canceled"), payment("processing")])?.status).toBe("processing");
    expect(paymentInFlight([payment("settled")])).toBeNull();
    expect(settledPayment([payment("failed"), payment("settled")])?.status).toBe("settled");
    expect(settledPayment([])).toBeNull();
  });
});
