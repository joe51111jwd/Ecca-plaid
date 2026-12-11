import type { MemberRole, Mode, PaymentRoute, PurchaseRequestStatus } from "@/db/schema";
import { env, isProd } from "@/lib/env";
import type { AwardPaymentMethod } from "@/server/awards";

/**
 * Policy constants for family purchase requests. Each one the sources are silent on is marked POLICY and listed in
 * the module's known gaps; the rules it rests on are cited where they exist (docs/reference/money-movement/01-rules.md,
 * docs/reference/sgo-verification-rules.md).
 */

/** POLICY: a draft untouched for this many days expires (the family can start again). */
export const DRAFT_EXPIRY_DAYS = 60;
/** POLICY: a request waiting on the family's answer to the SGO's question expires after this many days. */
export const MORE_INFO_RESPONSE_DAYS = 30;
/**
 * POLICY: two requests for the same student and vendor with the same amount within this many days of each other are
 * a duplicate signal (proposed Reg. 1.25F-3(c)(5)(i): systems "to prevent and detect the duplication of scholarship
 * awards to the same student for the same ... expense"; the rules give no window).
 */
export const DUPLICATE_AMOUNT_WINDOW_DAYS = 120;

/** POLICY: largest single request ($100,000), the same unit-mistake guard as awards (MAX_AWARD_CENTS). */
export const MAX_REQUEST_CENTS = 10_000_000;
/** POLICY: lengths and counts a family may enter. */
export const REQUEST_LIMITS = {
  description: { min: 3, max: 1000 },
  vendorReference: 100,
  moreInfoMessage: { min: 3, max: 2000 },
  moreInfoAnswer: { min: 1, max: 2000 },
  declineReason: { min: 3, max: 1000 },
  approvalNotes: 2000,
  acknowledgementNote: { min: 3, max: 1000 },
  documentsPerRequest: 10,
  /** Longest service period a request may cover. */
  servicePeriodDays: 731,
} as const;

/** POLICY: drafts a person may create per day (bounds vendor-directory spam through request creation). */
export const DRAFT_RATE_LIMIT = { limit: 30, windowMs: 24 * 60 * 60 * 1000 } as const;

/** POLICY: the least SGO role that may decide (more info, approve, decline); viewers may only look. */
export const REQUEST_DECIDER_ROLE: MemberRole = "reviewer";
export const REQUEST_VIEWER_ROLE: MemberRole = "viewer";

/** Statuses in which a request still counts toward duplicate detection (it may be, or has been, paid). */
export const DUPLICATE_COUNTED_STATUSES: readonly PurchaseRequestStatus[] = ["submitted", "in_review", "more_info", "approved", "paid", "closed"];
/** Statuses the family may still cancel from (before approval). */
export const FAMILY_CANCELABLE_STATUSES: readonly PurchaseRequestStatus[] = ["draft", "submitted", "in_review", "more_info"];
/** Open statuses closed by a household deletion request. */
export const OPEN_REQUEST_STATUSES: readonly PurchaseRequestStatus[] = ["draft", "submitted", "in_review", "more_info"];
/** Statuses in which the family may add or remove documents. */
export const FAMILY_DOCUMENT_STATUSES: readonly PurchaseRequestStatus[] = ["draft", "more_info"];

/**
 * How an approval's route is recorded on the award (src/server/awards). School and vendor payments are both "paid
 * directly"; the wallet card is the qualified digital wallet's receipt branch; reimbursement is to the family.
 */
export const ROUTE_AWARD_METHOD: Readonly<Record<PaymentRoute, AwardPaymentMethod>> = Object.freeze({
  school_direct: "direct_to_vendor",
  vendor_direct: "direct_to_vendor",
  wallet_card: "qualified_digital_wallet",
  family_reimbursement: "reimbursement",
});

/** Mode of a request a family starts: real (live) in production, sandbox elsewhere. Pages pass it explicitly. */
export function defaultRequestMode(): "test" | "live" {
  return isProd() ? "live" : "test";
}

export const FAMILY_REQUEST_PATH = (id: string): string => `/family/requests/${encodeURIComponent(id)}`;
export const SGO_REQUEST_PATH = (id: string): string => `/sgo/requests/${encodeURIComponent(id)}`;
export const SGO_REQUEST_QUEUE_PATH = "/sgo/requests";

/* ------------------------------------------------------------------------------- payment and receipts */

/** Routes on which a receipt is always required before the request can close (01-rules.md F6 and F1/F9). */
export const RECEIPT_ALWAYS_ROUTES: readonly PaymentRoute[] = ["family_reimbursement", "wallet_card"];

/**
 * POLICY: when the receipt reminder emails go out, in days before the end of the receipt window (the window itself is
 * the SGO's receiptWindowDays; the sources do not define "timely"). Stage 1 at `firstDaysBefore`, stage 2 at
 * `finalDaysBefore`, stage 3 (overdue) when the window ends. A run that is late sends only the latest stage due.
 */
export const RECEIPT_REMINDER_SCHEDULE = { firstDaysBefore: 7, finalDaysBefore: 1 } as const;
export const RECEIPT_REMINDER_STAGES = { none: 0, first: 1, final: 2, overdue: 3 } as const;
/** POLICY: most requests one reminder run handles; the next hourly run takes the rest. */
export const RECEIPT_REMINDER_BATCH = 200;

/** POLICY: receipts per request (each is a file plus an amount). */
export const MAX_RECEIPTS_PER_REQUEST = 10;
/** POLICY: lengths of what staff type about receipts, refunds and withdrawals. */
export const PAYMENT_TEXT_LIMITS = {
  receiptRejectReason: { min: 3, max: 1000 },
  refundReference: { min: 1, max: 200 },
  withdrawReason: { min: 3, max: 1000 },
} as const;

/** Statuses in which a receipt may be submitted: approved only for a reimbursement (the family already paid), else after payment. */
export const RECEIPT_STATUSES: readonly PurchaseRequestStatus[] = ["approved", "paid"];

export type PaymentPartnerAvailability = { available: true } | { available: false; reason: "live_mode" | "production_sandbox" | "provider_disabled"; message: string };

export const PAYMENT_PARTNER_REQUIRED_MESSAGE =
  "Cards and vendor payouts need a contracted card or payout partner that brings a bank, and none is set up. Record a payment your organization made from its own bank instead.";

/**
 * Whether single-use cards and vendor payouts can be used in `mode`.
 *  - "disabled": always refused (recorded payments from the SGO's own bank always work).
 *  - "sandbox": allowed only in test mode outside production (strict fail-closed).
 *  - "stripe_issuing" / "stripe_connect": requires STRIPE_SECRET_KEY matching mode (sk_live_ for live, sk_test_ for test).
 *  - "ap_payout": requires AP_PAYOUT_BASE_URL and AP_PAYOUT_API_KEY.
 */
export function paymentPartnerAvailability(mode: Mode): PaymentPartnerAvailability {
  const e = env();
  const provider = e.DISBURSEMENTS_PROVIDER;
  if (provider === "disabled") return { available: false, reason: "provider_disabled", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
  if (provider === "sandbox") {
    if (mode !== "test") return { available: false, reason: "live_mode", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
    // Read straight from process.env (like src/server/settings) so a cached env() can never unlock production.
    if (process.env.NODE_ENV === "production" || isProd()) return { available: false, reason: "production_sandbox", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
    return { available: true };
  }
  if (provider === "stripe_issuing" || provider === "stripe_connect") {
    const key = e.STRIPE_SECRET_KEY ?? "";
    if (!key) return { available: false, reason: "provider_disabled", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
    if (mode === "live" && !key.startsWith("sk_live_")) return { available: false, reason: "live_mode", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
    if (mode === "test" && key.startsWith("sk_live_")) return { available: false, reason: "provider_disabled", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
    return { available: true };
  }
  if (provider === "ap_payout") {
    if (!e.AP_PAYOUT_BASE_URL || !e.AP_PAYOUT_API_KEY) {
      return { available: false, reason: "provider_disabled", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
    }
    return { available: true };
  }
  return { available: false, reason: "provider_disabled", message: PAYMENT_PARTNER_REQUIRED_MESSAGE };
}
