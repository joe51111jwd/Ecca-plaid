import type { Tone } from "@/components/ui";
import type { DisbursementMethod, DisbursementStatus, PaymentRoute, PurchaseRequestStatus, RequestCategory, SgoVendorApprovalStatus, VendorKind, VendorStatus } from "@/db/schema";

/**
 * Words for purchase requests on the SGO and admin screens. Pure. Nothing here says an expense qualifies, that a
 * request will be funded, or that the product satisfies a rule: the routes and the wallet definition are in the
 * proposed rules (REG-117199-25), not final.
 */

export const REQUEST_STATUS: Readonly<Record<PurchaseRequestStatus, { label: string; tone: Tone }>> = Object.freeze({
  draft: { label: "Draft", tone: "neutral" },
  submitted: { label: "Income check pending", tone: "info" },
  in_review: { label: "Needs a decision", tone: "warning" },
  more_info: { label: "More info asked", tone: "info" },
  approved: { label: "Approved", tone: "brand" },
  paid: { label: "Paid", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
  canceled: { label: "Canceled by the family", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
  closed: { label: "Closed", tone: "neutral" },
});

/** Route names, exactly the four of the proposed rules (01-rules.md F6 to F9). */
export const ROUTE_LABEL: Readonly<Record<PaymentRoute, string>> = Object.freeze({
  family_reimbursement: "Reimburse the family",
  school_direct: "Pay the school directly",
  vendor_direct: "Pay the vendor directly",
  wallet_card: "Single-use card",
});

/** Short forms for table cells. */
export const ROUTE_SHORT: Readonly<Record<PaymentRoute, string>> = Object.freeze({
  family_reimbursement: "Reimbursement",
  school_direct: "School direct",
  vendor_direct: "Vendor direct",
  wallet_card: "Wallet card",
});

export const DISBURSEMENT_STATUS: Readonly<Record<DisbursementStatus, { label: string; tone: Tone }>> = Object.freeze({
  pending: { label: "Starting", tone: "info" },
  awaiting_vendor: { label: "Waiting for the vendor", tone: "info" },
  issued: { label: "Card issued, not charged", tone: "info" },
  processing: { label: "Payout on its way", tone: "info" },
  settled: { label: "Paid", tone: "success" },
  failed: { label: "Failed: nothing paid", tone: "danger" },
  canceled: { label: "Canceled: nothing paid", tone: "neutral" },
  returned: { label: "Came back: nothing paid", tone: "warning" },
});

export const METHOD_LABEL: Readonly<Record<DisbursementMethod, string>> = Object.freeze({
  recorded_check: "Check from your bank",
  recorded_ach: "ACH from your bank",
  recorded_other: "Other payment from your bank",
  vendor_payout: "Vendor payout",
  wallet_card: "Single-use card",
});

export const VENDOR_KIND_LABEL: Readonly<Record<VendorKind, string>> = Object.freeze({
  school: "School",
  tutoring: "Tutoring",
  special_needs_services: "Special needs services",
  retailer: "Store",
  program: "Camp or program",
  other: "Other provider",
});

export const VENDOR_PLATFORM_STATUS: Readonly<Record<VendorStatus, { label: string; tone: Tone; hint: string }>> = Object.freeze({
  new: { label: "Named by a family", tone: "neutral", hint: "Details are as the family typed them. Nobody has checked them." },
  verified: { label: "Checked by the platform", tone: "info", hint: "The platform confirmed it exists as named. That is not your organization's approval." },
  blocked: { label: "Blocked by the platform", tone: "danger", hint: "No route can pay it." },
});

export const SGO_APPROVAL: Readonly<Record<SgoVendorApprovalStatus | "undecided", { label: string; tone: Tone }>> = Object.freeze({
  pre_approved: { label: "Pre-approved by you", tone: "success" },
  blocked: { label: "Blocked by you", tone: "danger" },
  none: { label: "No decision", tone: "neutral" },
  undecided: { label: "No decision", tone: "neutral" },
});

/** Category names short enough for a table cell; the full statutory label is on the request screen. */
export const CATEGORY_SHORT: Readonly<Record<RequestCategory, string>> = Object.freeze({
  tuition: "Tuition",
  fees: "Fees",
  academic_tutoring: "Tutoring",
  special_needs_services: "Special needs services",
  books: "Books",
  supplies: "Supplies",
  other_equipment: "Equipment",
  room_and_board: "Room and board",
  uniforms: "Uniforms",
  transportation: "Transportation",
  supplementary_items_services: "Supplementary items",
  computer_technology: "Computer technology",
  other: "Other",
});

export const DUPLICATE_REASON_LABEL: Readonly<Record<string, string>> = Object.freeze({
  same_reference: "same invoice or quote number",
  overlapping_period: "overlapping service dates",
  same_amount_in_window: "same amount within a few months",
});

export const RELATED_PARTY_LABEL: Readonly<Record<string, string>> = Object.freeze({
  contact_email_matches_household_adult: "The vendor's email is an adult's sign-in email in this household.",
  claimed_org_member_in_household: "Someone at the business that claimed this vendor is an adult in this household.",
});

/** The queue tabs, in the order the dashboard shows them. `awaiting_income_check` appears only when it has requests. */
export const QUEUE_TABS = [
  { queue: "to_review", label: "Needs a decision" },
  { queue: "waiting_on_family", label: "More info asked" },
  { queue: "to_pay", label: "Approved (to pay)" },
  { queue: "waiting_for_vendor", label: "Waiting for the vendor" },
  { queue: "receipts_due", label: "Receipts due" },
  { queue: "closed", label: "Closed" },
  { queue: "declined", label: "Declined" },
  { queue: "awaiting_income_check", label: "Income check pending" },
] as const;

export type QueueTab = (typeof QUEUE_TABS)[number]["queue"];

export function isQueueTab(v: unknown): v is QueueTab {
  return typeof v === "string" && QUEUE_TABS.some((t) => t.queue === v);
}

/** The one-line empty state of each tab. */
export const QUEUE_EMPTY: Readonly<Record<QueueTab, { title: string; description: string }>> = Object.freeze({
  to_review: { title: "Nothing to decide", description: "A request appears here once the family has sent it and its income check is eligible." },
  waiting_on_family: { title: "No open questions", description: "Requests you asked the family about wait here for their answer." },
  to_pay: { title: "Nothing to pay", description: "Approved requests wait here until you send a payment link, issue a card or record a payment." },
  waiting_for_vendor: { title: "Nothing waiting on a vendor", description: "Payment links not yet accepted and cards not yet charged appear here." },
  receipts_due: { title: "No receipts or returns outstanding", description: "Paid requests still owing a receipt or a return of excess appear here." },
  closed: { title: "Nothing closed yet", description: "Completed, withdrawn, canceled and expired requests end up here." },
  declined: { title: "Nothing declined", description: "Requests you declined, or whose household was not income-eligible, appear here." },
  awaiting_income_check: { title: "No income checks pending", description: "Sent requests wait here while the household's income check is finished." },
});

export interface QueueFlag {
  key: string;
  label: string;
  tone: Tone;
  /** The longer explanation, for a tooltip or title. */
  detail: string;
}

/** The facts of a queue row the flags read. */
export interface QueueFlagFacts {
  vendorKind: VendorKind;
  vendorPlatformStatus: VendorStatus;
  vendorApproval: SgoVendorApprovalStatus | null;
  category: string;
  duplicateCodes: readonly string[];
  receiptOverdue: boolean;
  /** Receipts waiting for the organization's decision. */
  receiptsToReview: number;
  refundDueCents: number;
  vendorDisputed: boolean;
}

/** Short one-line flags for a queue row, most serious first. Pure. */
export function queueFlags(f: QueueFlagFacts, formatMoney: (cents: number) => string): QueueFlag[] {
  const out: QueueFlag[] = [];
  if (f.vendorPlatformStatus === "blocked" || f.vendorApproval === "blocked") {
    out.push({ key: "vendor_blocked", label: "Vendor blocked", tone: "danger", detail: f.vendorApproval === "blocked" ? "Your organization blocked this vendor." : "The platform blocked this vendor." });
  }
  if (f.vendorDisputed) out.push({ key: "vendor_disputed", label: "Vendor disputed", tone: "danger", detail: "The vendor said through its payment link that the request is not theirs or the amount is wrong." });
  if (f.receiptOverdue) out.push({ key: "receipt_overdue", label: "Receipt overdue", tone: "danger", detail: "The receipt window your organization set has passed without an accepted receipt." });
  if (f.receiptsToReview > 0) out.push({ key: "receipt_to_review", label: f.receiptsToReview === 1 ? "Receipt to review" : `${f.receiptsToReview} receipts to review`, tone: "warning", detail: "Accept it for the amount it verifies, or reject it with a reason." });
  if (f.duplicateCodes.length > 0) {
    const where = f.duplicateCodes.includes("duplicate_other_sgo") ? (f.duplicateCodes.includes("duplicate_within_sgo") ? "here and at another organization" : "at another organization") : "in your organization";
    out.push({ key: "duplicate", label: "Possible duplicate", tone: "warning", detail: `A request for the same student and vendor may cover the same expense (${where}).` });
  }
  if (f.refundDueCents > 0) out.push({ key: "refund_due", label: `Return due ${formatMoney(f.refundDueCents)}`, tone: "warning", detail: "Paid above the receipted cost. The excess must come back to your organization." });
  if (f.vendorKind === "program") {
    out.push({ key: "not_settled_program", label: "Camp or program: not settled in the proposed rules", tone: "caution", detail: "The proposed rules do not address camps or other out-of-school programs." });
  } else if (f.category === "other") {
    out.push({ key: "not_settled_other", label: "Other expense: not settled in the proposed rules", tone: "caution", detail: "Not named in the words of section 530(b)(3)(A). Your organization decides." });
  }
  if (f.vendorPlatformStatus === "new" && f.vendorApproval === null) out.push({ key: "new_vendor", label: "New vendor", tone: "info", detail: "Named by a family. Nobody has checked it and your organization has not decided about it." });
  return out;
}

/** "Today", "1 day", "12 days": whole days since `from`, never negative. Pure. */
export function ageLabel(from: Date | null, at: Date): string {
  if (!from) return "—";
  const days = Math.max(0, Math.floor((at.getTime() - from.getTime()) / 86_400_000));
  return days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"}`;
}

export function ageDays(from: Date | null, at: Date): number | null {
  return from ? Math.max(0, Math.floor((at.getTime() - from.getTime()) / 86_400_000)) : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function isoParts(iso: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? { y, m: mo, d } : null;
}

/** A service period as one short line ("Jan 11 – May 21, 2027"; "Jan 11, 2027"; "Dec 1, 2026 – Jan 5, 2027"). Pure. */
export function periodLabel(start: string | null, end: string | null): string | null {
  const a = start ? isoParts(start) : null;
  const b = end ? isoParts(end) : null;
  if (!a && !b) return null;
  const one = (p: { y: number; m: number; d: number }, withYear: boolean) => `${MONTHS[p.m - 1]} ${p.d}${withYear ? `, ${p.y}` : ""}`;
  if (a && (!b || (a.y === b.y && a.m === b.m && a.d === b.d))) return one(a, true);
  if (!a) return `Until ${one(b!, true)}`;
  return a.y === b!.y ? `${one(a, false)} – ${one(b!, true)}` : `${one(a, true)} – ${one(b!, true)}`;
}

/** Event types written by src/server/requests and src/server/disbursements, in words. */
const EVENT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  created: "Family started the request",
  "draft.updated": "Family edited the draft",
  "document.added": "Document added",
  "document.removed": "Document removed",
  "verification.attached": "Income check attached",
  "verification.passport": "Earlier income result reused with a new consent",
  "verification.student_not_listed": "Income check does not list this student",
  "status.submitted": "Family sent the request",
  "status.in_review": "Income check eligible: ready for a decision",
  "status.more_info": "Your organization asked the family for more",
  "status.approved": "Approved",
  "status.declined": "Declined",
  "status.canceled": "Canceled",
  "status.expired": "Expired",
  "status.paid": "Paid",
  "status.closed": "Closed",
  "payment.link_sent": "Payment link emailed to the vendor",
  "payment.card_issued": "Single-use card issued",
  "payment.card_revealed": "Card number shown to a staff member",
  "payment.card_declined": "A charge on the card was declined",
  "payment.canceled": "Payment canceled before it was made",
  "payment.failed": "Payment failed: nothing was paid",
  "payment.expired": "Payment link or card expired unused",
  "payment.processing": "Payout on its way",
  "payment.recorded": "Payment from your bank recorded",
  "payment.returned": "Payout came back: nothing was paid",
  "payment.settled": "Payment made",
  "vendor.accepted": "Vendor accepted the payment terms",
  "vendor.disputed": "Vendor disputed the request",
  "receipt.submitted": "Receipt uploaded",
  "receipt.accepted": "Receipt accepted",
  "receipt.rejected": "Receipt not accepted",
  "receipt.required": "Receipt asked for",
  "refund.received": "Returned excess recorded",
});

/** Words for a timeline entry. An unknown type is shown with its own name made readable, never hidden. Pure. */
export function requestEventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Who did it, for the timeline. Pure. */
export function requestEventActor(actorType: string, actorId: string | null, names: ReadonlyMap<string, string>): string {
  switch (actorType) {
    case "family":
      return "The family";
    case "vendor":
      return "The vendor (payment link)";
    case "system":
      return "Automatic";
    case "user":
      return actorId ? (names.get(actorId) ?? "A staff member") : "A staff member";
    default:
      return "Someone";
  }
}
