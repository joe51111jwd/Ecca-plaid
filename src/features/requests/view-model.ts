import { formatDateTime } from "@/components/ui/date-format";
import type { MemberRole, Mode, PaymentRoute } from "@/db/schema";
import { formatUsd } from "@/lib/money";
import { roleAtLeast } from "@/server/auth";
import { CARD_REVEAL_ROLE, PAYMENT_ROLE, type DisbursementView } from "@/server/disbursements";
import { REQUEST_DECIDER_ROLE, type RequestDetail, type RouteCheck } from "@/server/requests";
import { VENDOR_APPROVAL_ROLE } from "@/server/vendors";
import { ROUTE_LABEL } from "./labels";

/**
 * What the request screen shows, derived from the service's read model. Pure, so every branch can be tested: the
 * stage (which action panel appears), the one-line outcome at the top, and what the signed-in role may do. The
 * services enforce every rule again; this only decides what is offered.
 */

export const money = (cents: number): string => formatUsd(cents, { cents: true });
const day = (d: Date | string | null): string => (d ? formatDateTime(d, "date") : "");

/** The disbursement statuses of a payment that is under way but not made. */
const IN_FLIGHT = new Set(["pending", "awaiting_vendor", "issued", "processing"]);

/** The payment under way (not made, not ended), or null. */
export function paymentInFlight(disbursements: readonly DisbursementView[]): DisbursementView | null {
  return disbursements.find((d) => IN_FLIGHT.has(d.status)) ?? null;
}

/** The payment that was made, or null. */
export function settledPayment(disbursements: readonly DisbursementView[]): DisbursementView | null {
  return disbursements.find((d) => d.status === "settled") ?? null;
}

export type RequestStage =
  /** Sent; the household's income check is not finished. Nothing to decide. */
  | "income_check"
  /** In review: approve, ask for more, or decline. */
  | "decide"
  /** The family was asked a question. The SGO may still decline. */
  | "waiting_on_family"
  /** A reimbursement waiting for its receipt to be accepted before paying (F6). */
  | "reimbursement_receipt"
  /** Approved and nothing under way: choose how to pay. */
  | "pay"
  /** A payment link, card or payout is under way. */
  | "in_flight"
  /** Paid, with a receipt or a return of excess outstanding. */
  | "after_payment"
  /** Declined, canceled, expired or closed. */
  | "final";

type DetailFacts = { request: Pick<RequestDetail["request"], "status" | "decision">; payment: Pick<RequestDetail["payment"], "receipt"> };

export function stageOf(detail: DetailFacts, disbursements: readonly DisbursementView[]): RequestStage {
  const r = detail.request;
  switch (r.status) {
    case "submitted":
      return "income_check";
    case "in_review":
      return "decide";
    case "more_info":
      return "waiting_on_family";
    case "approved": {
      if (paymentInFlight(disbursements)) return "in_flight";
      const approved = r.decision.approvedAmountCents ?? 0;
      if (r.decision.route === "family_reimbursement" && detail.payment.receipt.acceptedCents < approved) return "reimbursement_receipt";
      return "pay";
    }
    case "paid":
      return "after_payment";
    default:
      return "final";
  }
}

export interface OutcomeLine {
  tone: "info" | "success" | "warning" | "danger" | "neutral";
  text: string;
}

type OutcomeFacts = DetailFacts & {
  request: Pick<RequestDetail["request"], "status" | "decision" | "amountCents" | "moreInfo">;
  payment: Pick<RequestDetail["payment"], "receipt" | "paidAmountCents" | "paidAt" | "closeReason" | "vendorDispute">;
  student: { firstName: string; lastName: string };
  vendor: { name: string };
};

const routeWords = (route: PaymentRoute | null) => (route ? ROUTE_LABEL[route].toLowerCase() : "a route not yet chosen");

/**
 * The one line at the top of the request screen: where it stands and what happens next. Never promises a
 * scholarship, never says a payment happened when it did not. Pure.
 */
export function outcomeLine(detail: OutcomeFacts, disbursements: readonly DisbursementView[]): OutcomeLine {
  const r = detail.request;
  const p = detail.payment;
  const approved = r.decision.approvedAmountCents;
  const who = `${detail.student.firstName} ${detail.student.lastName}`;
  switch (stageOf(detail, disbursements)) {
    case "income_check":
      return { tone: "info", text: "Waiting for the household's income check. Nothing to decide yet." };
    case "decide":
      return { tone: "warning", text: `Needs your decision: ${money(r.amountCents)} requested for ${who} at ${detail.vendor.name}.` };
    case "waiting_on_family":
      return { tone: "info", text: `Waiting for the family's answer to your question${r.moreInfo ? ` of ${day(r.moreInfo.requestedAt)}` : ""}.` };
    case "reimbursement_receipt":
      return { tone: "info", text: `Approved for ${money(approved ?? 0)} as a reimbursement. Pay only after a receipt is accepted for that amount.` };
    case "pay":
      return p.vendorDispute
        ? { tone: "danger", text: `Approved for ${money(approved ?? 0)}. The vendor disputed the last payment link: look before paying again.` }
        : { tone: "warning", text: `Approved for ${money(approved ?? 0)}, to ${routeWords(r.decision.route)}. Not paid yet.` };
    case "in_flight": {
      const d = paymentInFlight(disbursements)!;
      const what =
        d.status === "awaiting_vendor"
          ? "A payment link was sent; waiting for the vendor to accept it."
          : d.status === "issued"
            ? "A single-use card was issued; waiting for the vendor to charge it."
            : d.status === "processing"
              ? "The payout is on its way."
              : "The payment is starting.";
      return { tone: "info", text: `Approved for ${money(approved ?? 0)}. ${what}${d.simulated ? " Simulated: no money moves." : ""}` };
    }
    case "after_payment": {
      const paid = `Paid ${money(p.paidAmountCents ?? 0)}${p.paidAt ? ` on ${day(p.paidAt)}` : ""}.`;
      if (p.receipt.refundDueCents > 0) return { tone: "warning", text: `${paid} ${money(p.receipt.refundDueCents)} was paid above the receipted cost and must come back to your organization.` };
      if (p.receipt.overdue) return { tone: "danger", text: `${paid} The receipt is overdue${p.receipt.dueAt ? ` (due ${day(p.receipt.dueAt)})` : ""}.` };
      if (p.receipt.required && p.receipt.acceptedCents === 0) return { tone: "info", text: `${paid} Receipt due${p.receipt.dueAt ? ` by ${day(p.receipt.dueAt)}` : ""}.` };
      return { tone: "info", text: `${paid} Waiting to close.` };
    }
    case "final":
      switch (r.status) {
        case "declined":
          return r.decision.declineCode === "not_eligible"
            ? { tone: "neutral", text: "Declined: the household's income check was not eligible." }
            : { tone: "neutral", text: `Declined by your organization${r.decision.decidedAt ? ` on ${day(r.decision.decidedAt)}` : ""}.` };
        case "canceled":
          return { tone: "neutral", text: "Canceled before a decision." };
        case "expired":
          return { tone: "neutral", text: "Expired without an answer from the family." };
        default:
          return p.closeReason === "approval_withdrawn"
            ? { tone: "neutral", text: "Closed: your organization withdrew its approval before any payment." }
            : { tone: "success", text: `Closed: paid ${money(p.paidAmountCents ?? 0)}, receipted as required, nothing left to return.` };
      }
  }
}

export interface RequestPermissions {
  /** Approve, ask for more, decline; accept or reject receipts; record returns. */
  canDecide: boolean;
  /** Send links, issue cards, record payments, cancel and withdraw. */
  canPay: boolean;
  /** See a single-use card's number (owners and admins only; every reveal is audited). */
  canRevealCard: boolean;
  /** Pre-approve, block or clear a vendor for this organization. */
  canManageVendor: boolean;
  /** The sandbox controls (simulate a charge). Test mode only. */
  canSimulate: boolean;
}

export function requestPermissions(role: MemberRole, mode: Mode): RequestPermissions {
  const canPay = roleAtLeast(role, PAYMENT_ROLE);
  return {
    canDecide: roleAtLeast(role, REQUEST_DECIDER_ROLE),
    canPay,
    canRevealCard: roleAtLeast(role, CARD_REVEAL_ROLE),
    canManageVendor: roleAtLeast(role, VENDOR_APPROVAL_ROLE),
    canSimulate: canPay && mode === "test",
  };
}

/** The routes to offer at approval: allowed ones first (in the rules' order), then the others with why not. Pure. */
export function splitRoutes(routes: readonly RouteCheck[]): { allowed: RouteCheck[]; notAllowed: RouteCheck[] } {
  return { allowed: routes.filter((r) => r.allowed), notAllowed: routes.filter((r) => !r.allowed) };
}

/** Which payment actions the "pay" stage offers for the approved route. Pure. */
export function payOptions(route: PaymentRoute | null, cardsAvailable: boolean): Array<"pay_link" | "card" | "record" | "reimburse"> {
  switch (route) {
    case "school_direct":
    case "vendor_direct":
      return cardsAvailable ? ["pay_link", "record"] : ["record"];
    case "wallet_card":
      return cardsAvailable ? ["card"] : [];
    case "family_reimbursement":
      return ["reimburse"];
    default:
      return [];
  }
}
