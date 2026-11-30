import type { MemberRole } from "@/db/schema";
import { MS } from "@/lib/clock";

/**
 * Policy constants for paying purchase requests. Each one the sources are silent on is marked POLICY and listed in the
 * module's known gaps. The rules these rest on: docs/reference/money-movement/01-rules.md (F6-F10, F16) and
 * 02-card-issuing.md ("What it means for Passport": the cardholder is the SGO, one card per payment, exact amount,
 * merchant check, cancelled after capture).
 */

/** POLICY: a vendor payment link works for this many days, then the payment is canceled and the SGO may send another. */
export const VENDOR_PAY_LINK_DAYS = 14;
/** POLICY: a single-use card can be charged for this many days after it is issued, then it is canceled. */
export const WALLET_CARD_VALID_DAYS = 14;
/** POLICY: requests to a vendor payment page per client address per window (unknown, used and expired links all count). */
export const VENDOR_LINK_RATE_LIMIT = { limit: 30, windowMs: 15 * MS.minute } as const;

/** Sandbox only: when a simulated payout settles after the vendor accepts. */
export const SANDBOX_PAYOUT_SETTLE_MS = { standard: 2 * MS.day, instant: MS.minute } as const;

/** POLICY: the least SGO role that may pay, cancel, send links and record payments; viewers may look. */
export const PAYMENT_ROLE: MemberRole = "reviewer";
/** POLICY: only an owner or admin may see a card's full (display) details; every reveal is audited. */
export const CARD_REVEAL_ROLE: MemberRole = "admin";
export const PAYMENT_VIEW_ROLE: MemberRole = "viewer";

/** POLICY: lengths of what staff and vendors type. */
export const DISBURSEMENT_TEXT_LIMITS = {
  externalReference: { min: 1, max: 200 },
  cancelReason: { min: 3, max: 1000 },
  duplicateNote: { max: 1000 },
  vendorName: { min: 2, max: 200 },
  vendorContactName: { min: 2, max: 200 },
  licenceNote: { max: 500 },
  disputeNote: { max: 1000 },
  declineReason: { min: 1, max: 200 },
} as const;

/** Where the vendor's payment page lives (the token is the only credential). */
export const VENDOR_PAY_PATH = (token: string): string => `/pay/${encodeURIComponent(token)}`;
/** Where a business account is opened; linking it to the vendor (claimVendor) is a separate step by a platform admin. */
export const BUSINESS_SIGNUP_PATH = "/partner/signup";

/** Shown wherever a sandbox payment appears. */
export const SANDBOX_LABEL = "Sandbox: simulated. No money moves.";

/**
 * The SGO's statement before a reimbursement (01-rules.md F6: "before making the reimbursement, the SGO satisfies its
 * procedures to prevent a single expense from being reimbursed for more than the total cost by more than one
 * source"). Recorded with who, when, the version and the SHA-256 of these exact words. Never edit: add a version.
 */
export const DUPLICATE_CHECK_STATEMENT = Object.freeze({
  version: "duplicate_check.v1",
  text: "Before recording this reimbursement, I followed our organization's procedures to prevent a single expense from being reimbursed for more than its total cost by more than one source, and I reviewed the duplicate signals shown for this request.",
});
