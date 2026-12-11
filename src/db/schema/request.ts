import { bigint, boolean, index, integer, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createdAt, pk, ts, updatedAt, type Mode } from "./_shared";
import { objects, organizations, users } from "./core";
import { awards, consents, householdMembers, households, verifications } from "./verification";

/*
 * Family-initiated purchase requests ("any vendor"): a family names a school, tutor or other provider (which may
 * never have heard of the platform), describes the expense, attaches the invoice or quote and sends the request to an
 * SGO. The SGO decides (an award is always its explicit decision) and pays by one of the routes the proposed rules
 * allow (docs/reference/money-movement/01-rules.md F5-F9). The platform holds no money: a disbursement is either a
 * payment the SGO made from its own bank and recorded here, or a simulated (sandbox) card or payout.
 */

/* Vendors ------------------------------------------------------------------------------------------- */

/** What kind of provider the family says it is. Display and triage only: it never decides whether an expense qualifies. */
export type VendorKind = "school" | "tutoring" | "special_needs_services" | "retailer" | "program" | "other";
export const VENDOR_KINDS: readonly VendorKind[] = ["school", "tutoring", "special_needs_services", "retailer", "program", "other"];

/**
 * Platform-wide state of a vendor. `new`: named by a family, nobody has looked at it. `verified`: a platform admin
 * confirmed it exists as named, or the vendor itself accepted the refund terms through a payment link (refundTerms*
 * say which). Neither is an SGO's "verified as an appropriate provider", which is per SGO in sgo_vendor_approvals.
 * `blocked`: a platform admin stopped new requests to it.
 */
export type VendorStatus = "new" | "verified" | "blocked";

/**
 * The directory of vendors families name. Every text field is untrusted display text typed by a family (lengths are
 * limited by src/server/vendors). The website is stored as text and NEVER fetched by the platform.
 */
export const vendors = pgTable(
  "vendors",
  {
    id: pk(),
    /** Sandbox vendors never appear in live requests and vice versa. */
    mode: text("mode").$type<Mode>().notNull().default("test"),
    name: text("name").notNull(),
    /** Lower-case, punctuation-free, single-spaced name with common company suffixes removed; the dedupe key with `state`. */
    normalizedName: text("normalized_name").notNull(),
    kind: text("kind").$type<VendorKind>().notNull().default("other"),
    /** Normalized http(s) URL as typed (never fetched). */
    websiteUrl: text("website_url"),
    /** Lower-case host without a leading "www."; the primary dedupe key. */
    websiteHost: text("website_host"),
    contactEmail: text("contact_email"),
    /** Digits only (US numbers keep 10 digits). */
    contactPhone: text("contact_phone"),
    city: text("city"),
    /** Two-letter US state. */
    state: text("state"),
    status: text("status").$type<VendorStatus>().notNull().default("new"),
    statusNote: text("status_note"),
    statusChangedBy: text("status_changed_by").references(() => users.id),
    statusChangedAt: ts("status_changed_at"),
    /** Set when a platform admin merged this duplicate into another vendor; requests and approvals were moved there. */
    mergedIntoId: text("merged_into_id"),
    mergedAt: ts("merged_at"),
    /** The business organization that claimed this vendor after signing up. */
    claimedByOrgId: text("claimed_by_org_id").references(() => organizations.id),
    claimedAt: ts("claimed_at"),
    claimedBy: text("claimed_by").references(() => users.id),
    /**
     * The vendor's own acceptance of the duty to return any payment above the student's cost (proposed Reg.
     * 1.25F-3(c)(5)(iv)(C)). Recorded with when and the exact words (version and SHA-256); the full record, with who
     * typed it, is in vendor_acceptances. `refundTermsAcceptedBy` stays null for an acceptance through a payment link
     * (the vendor has no account). Read by approval to allow the vendor_direct route.
     */
    refundTermsAcceptedAt: ts("refund_terms_accepted_at"),
    refundTermsAcceptedBy: text("refund_terms_accepted_by").references(() => users.id),
    refundTermsCopyVersion: text("refund_terms_copy_version"),
    refundTermsSha256: text("refund_terms_sha256"),
    createdByUserId: text("created_by_user_id").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("vendors_mode_host_uq")
      .on(t.mode, t.websiteHost)
      .where(sql`${t.websiteHost} is not null and ${t.mergedIntoId} is null`),
    index("vendors_mode_name_state_idx").on(t.mode, t.normalizedName, t.state),
    index("vendors_claimed_idx").on(t.claimedByOrgId),
    index("vendors_status_idx").on(t.mode, t.status),
  ],
);

/** An SGO's own record about one vendor. `none` withdraws an earlier decision (the row and its history stay). */
export type SgoVendorApprovalStatus = "pre_approved" | "blocked" | "none";

/**
 * Per SGO: "we verified this vendor as an appropriate provider" (pre_approved, proposed Reg. 1.25F-3(c)(5)(iv)(A)) or
 * "we will not pay this vendor" (blocked), with the SGO's basis in its own words, who and when.
 */
export const sgoVendorApprovals = pgTable(
  "sgo_vendor_approvals",
  {
    id: pk(),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id),
    status: text("status").$type<SgoVendorApprovalStatus>().notNull(),
    basis: text("basis").notNull(),
    decidedBy: text("decided_by").references(() => users.id),
    decidedAt: ts("decided_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("sgo_vendor_approvals_uq").on(t.sgoOrgId, t.vendorId), index("sgo_vendor_approvals_vendor_idx").on(t.vendorId)],
);

/* Purchase requests ---------------------------------------------------------------------------------- */

/**
 * Lifecycle (src/server/requests/state.ts is the one transition function):
 *   draft → submitted → in_review ⇄ more_info → approved → paid → closed
 *   draft/more_info → expired (stale)        submitted → declined (household not income-eligible)
 *   in_review/more_info → declined (SGO)     draft/submitted/in_review/more_info → canceled (family, or deletion)
 * A submitted request reaches the SGO's queue (in_review) only when its verification is eligible.
 */
export type PurchaseRequestStatus = "draft" | "submitted" | "in_review" | "more_info" | "approved" | "declined" | "canceled" | "expired" | "paid" | "closed";

/**
 * Expense categories, taken only from the words of 26 U.S.C. 530(b)(3)(A) (docs/reference/sgo-verification-rules.md
 * F75). `other` is anything else: the organization decides, and whether it qualifies is not settled in the proposed
 * rules. src/server/requests/categories.ts holds the rule text for each.
 */
export type RequestCategory =
  | "tuition"
  | "fees"
  | "academic_tutoring"
  | "special_needs_services"
  | "books"
  | "supplies"
  | "other_equipment"
  | "room_and_board"
  | "uniforms"
  | "transportation"
  | "supplementary_items_services"
  | "computer_technology"
  | "other";

export const REQUEST_CATEGORIES: readonly RequestCategory[] = [
  "tuition",
  "fees",
  "academic_tutoring",
  "special_needs_services",
  "books",
  "supplies",
  "other_equipment",
  "room_and_board",
  "uniforms",
  "transportation",
  "supplementary_items_services",
  "computer_technology",
  "other",
];

/**
 * The four payment routes of the proposed rules, named exactly (01-rules.md): F6 family_reimbursement, F7
 * school_direct, F8 vendor_direct, F9 wallet_card (a single-use card whose cardholder is the SGO, receipt branch).
 */
export type PaymentRoute = "family_reimbursement" | "school_direct" | "vendor_direct" | "wallet_card";
export const PAYMENT_ROUTES: readonly PaymentRoute[] = ["family_reimbursement", "school_direct", "vendor_direct", "wallet_card"];

/** `not_eligible`: the household did not meet the income requirement. `sgo_declined`: the organization declined the expense. */
export type RequestDeclineCode = "not_eligible" | "sgo_declined";
export type RequestCancelReason = "family" | "household_deleted";
export type RequestExpiredReason = "stale_draft" | "more_info_unanswered";
/** `completed`: paid, receipted as required and nothing left to return. `approval_withdrawn`: the SGO withdrew its approval before any payment. */
export type RequestCloseReason = "completed" | "approval_withdrawn";
/** What a vendor said through its payment link: the request is not theirs, or the amount is wrong. */
export type VendorDisputeCode = "not_ours" | "amount_wrong";

/** What the SGO asked the family (requestMoreInfo). Written by staff for the family. */
export interface RequestMoreInfo {
  message: string;
  /** ISO 8601 UTC. */
  requestedAt: string;
  requestedBy: string;
}

/** An SGO staff member's explicit acknowledgement of a signal at approval, with their words. */
export interface RequestAcknowledgement {
  /** Signal codes acknowledged. */
  codes: string[];
  /**
   * For duplicate signals: exactly which matches were acknowledged (this SGO's request ids; how many matches at other
   * SGOs), so a new match that appears later with an already-acknowledged code is still unresolved.
   */
  matches?: { withinSgoRequestIds: string[]; otherSgoCount: number };
  note: string;
  by: string;
  /** ISO 8601 UTC. */
  at: string;
}

export const purchaseRequests = pgTable(
  "purchase_requests",
  {
    id: pk(),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    studentMemberId: text("student_member_id")
      .notNull()
      .references(() => householdMembers.id),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id),
    verificationId: text("verification_id").references(() => verifications.id),
    awardId: text("award_id").references(() => awards.id),
    status: text("status").$type<PurchaseRequestStatus>().notNull().default("draft"),
    category: text("category").$type<RequestCategory>().notNull(),
    /** The family's description of the expense (untrusted display text). */
    description: text("description").notNull(),
    /** The vendor's actual price for this student, in cents. No markup, ever. */
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    /** YYYY-MM-DD, inclusive. */
    servicePeriodStart: text("service_period_start"),
    servicePeriodEnd: text("service_period_end"),
    /** The vendor's own reference (invoice or quote number) as typed, and its matching key (upper-case letters and digits). */
    vendorReference: text("vendor_reference"),
    vendorReferenceKey: text("vendor_reference_key"),
    /** The vendor's public price page, as typed (http(s); never fetched). */
    vendorPriceUrl: text("vendor_price_url"),
    /** The family already paid the vendor (only then can the SGO reimburse the family, F6). */
    alreadyPaid: boolean("already_paid").notNull().default(false),
    /** The family says the charge is made by the student's own school (then it must be paid directly to the school, F7). */
    chargedByStudentSchool: boolean("charged_by_student_school").notNull().default(false),
    /** The family's signed statement (consents row, exact words and hash). */
    statementConsentId: text("statement_consent_id").references(() => consents.id),
    /** The verification of the request did not list this student as a student (the family must fix it). */
    studentNotCovered: boolean("student_not_covered").notNull().default(false),

    submittedAt: ts("submitted_at"),
    reviewStartedAt: ts("review_started_at"),
    moreInfo: jsonb("more_info").$type<RequestMoreInfo>(),
    moreInfoRequestedAt: ts("more_info_requested_at"),
    moreInfoAnswer: text("more_info_answer"),
    moreInfoAnsweredAt: ts("more_info_answered_at"),

    /* Decision */
    decidedAt: ts("decided_at"),
    decidedBy: text("decided_by"),
    declineCode: text("decline_code").$type<RequestDeclineCode>(),
    /** The SGO's reason, shown to the family as written. */
    declineReason: text("decline_reason"),
    approvedAmountCents: bigint("approved_amount_cents", { mode: "number" }),
    route: text("route").$type<PaymentRoute>(),
    /** The SGO's internal notes on the approval (never shown to the family or the vendor). */
    approvalNotes: text("approval_notes"),
    /** True when approved automatically under the SGO's pre-authorized standing policy. */
    autoApproved: boolean("auto_approved").notNull().default(false),
    /** Standing policy version active at auto-approval. */
    autoPolicyVersion: integer("auto_policy_version"),
    /** The SGO's override of the family's chargedByStudentSchool answer at approval, when it made one. */
    chargedByStudentSchoolDecided: boolean("charged_by_student_school_decided"),
    duplicateAcknowledgement: jsonb("duplicate_acknowledgement").$type<RequestAcknowledgement>(),
    relatedPartyAcknowledgement: jsonb("related_party_acknowledgement").$type<RequestAcknowledgement>(),

    canceledAt: ts("canceled_at"),
    canceledBy: text("canceled_by"),
    cancelReason: text("cancel_reason").$type<RequestCancelReason>(),
    expiredAt: ts("expired_at"),
    expiredReason: text("expired_reason").$type<RequestExpiredReason>(),

    /* Payment, receipts and returns (src/server/disbursements, src/server/requests/receipts.ts) */
    /** A receipt must be accepted before the request can close (always for family_reimbursement and wallet_card; for the direct routes only when the SGO asks). */
    receiptRequired: boolean("receipt_required").notNull().default(false),
    /** End of the receipt window (the SGO's receiptWindowDays; what "timely" means is a policy, not a rule). */
    receiptDueAt: ts("receipt_due_at"),
    /** First receipt submitted. */
    receiptReceivedAt: ts("receipt_received_at"),
    /** Sum of the amounts the SGO accepted from receipts. */
    receiptAcceptedCents: bigint("receipt_accepted_cents", { mode: "number" }).notNull().default(0),
    receiptAcceptedAt: ts("receipt_accepted_at"),
    /** Set once by the reminder job when the window passed with no accepted receipt. */
    receiptOverdueAt: ts("receipt_overdue_at"),
    /** Last receipt reminder stage emailed (0 none, 1 first, 2 final, 3 overdue); moves forward only. */
    receiptReminderStage: integer("receipt_reminder_stage").notNull().default(0),
    receiptReminderSentAt: ts("receipt_reminder_sent_at"),
    paidAmountCents: bigint("paid_amount_cents", { mode: "number" }),
    paidAt: ts("paid_at"),
    /** Paid above the student's cost (paid minus the accepted receipts); must come back to the SGO. */
    excessCents: bigint("excess_cents", { mode: "number" }).notNull().default(0),
    excessReturnedCents: bigint("excess_returned_cents", { mode: "number" }).notNull().default(0),
    /** The vendor disputed the payment through its link; the SGO must look. */
    vendorDisputeAt: ts("vendor_dispute_at"),
    vendorDisputeCode: text("vendor_dispute_code").$type<VendorDisputeCode>(),
    closedAt: ts("closed_at"),
    closeReason: text("close_reason").$type<RequestCloseReason>(),

    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("purchase_requests_queue_idx").on(t.sgoOrgId, t.mode, t.status, t.submittedAt),
    index("purchase_requests_household_idx").on(t.householdId, t.createdAt),
    index("purchase_requests_duplicate_idx").on(t.studentMemberId, t.vendorId),
    index("purchase_requests_status_updated_idx").on(t.status, t.updatedAt),
    index("purchase_requests_verification_idx").on(t.verificationId),
    index("purchase_requests_vendor_idx").on(t.vendorId),
    index("purchase_requests_receipts_idx").on(t.status, t.receiptRequired, t.receiptDueAt),
  ],
);

/** `payment_proof`: the SGO's own proof of a payment it recorded (a check image, a bank confirmation). */
export type RequestDocumentKind = "invoice" | "quote" | "receipt" | "other" | "payment_proof";
/** The kinds a family may attach. */
export const REQUEST_DOCUMENT_KINDS: readonly RequestDocumentKind[] = ["invoice", "quote", "receipt", "other"];

/** Files attached to a request (PDFs and images, stored encrypted with purpose "request_document"). */
export const requestDocuments = pgTable(
  "request_documents",
  {
    id: pk(),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    kind: text("kind").$type<RequestDocumentKind>().notNull(),
    objectId: text("object_id")
      .notNull()
      .references(() => objects.id),
    sha256: text("sha256").notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    uploadedByType: text("uploaded_by_type").$type<"family" | "sgo">().notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => users.id),
    createdAt: createdAt(),
    removedAt: ts("removed_at"),
    removedBy: text("removed_by").references(() => users.id),
  },
  (t) => [index("request_documents_request_idx").on(t.requestId, t.createdAt)],
);

/** Append-only timeline of a request. Never updated or deleted. */
export const requestEvents = pgTable(
  "request_events",
  {
    id: pk(),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    type: text("type").notNull(),
    /** `vendor`: someone acting through a vendor payment link (no account; the link id is in `actorId`). */
    actorType: text("actor_type").$type<"family" | "user" | "system" | "vendor">().notNull(),
    actorId: text("actor_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("request_events_request_idx").on(t.requestId, t.createdAt)],
);

/* Receipts and returned excess ------------------------------------------------------------------------ */

export type RequestReceiptStatus = "submitted" | "accepted" | "rejected";

/**
 * A receipt for a request: the file (a request_documents row of kind "receipt") and the amount it shows. The SGO
 * accepts it for the amount it verifies as paid for this student, or rejects it with a reason.
 */
export const requestReceipts = pgTable(
  "request_receipts",
  {
    id: pk(),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    documentId: text("document_id")
      .notNull()
      .references(() => requestDocuments.id),
    /** The amount the person submitting says the receipt shows. */
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    status: text("status").$type<RequestReceiptStatus>().notNull().default("submitted"),
    /** The amount the SGO accepted (may be less than claimed). */
    acceptedAmountCents: bigint("accepted_amount_cents", { mode: "number" }),
    rejectReason: text("reject_reason"),
    submittedByType: text("submitted_by_type").$type<"family" | "sgo">().notNull(),
    submittedByUserId: text("submitted_by_user_id").references(() => users.id),
    decidedBy: text("decided_by").references(() => users.id),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("request_receipts_request_idx").on(t.requestId, t.createdAt)],
);

/**
 * Money the vendor (or school) returned to the SGO because it was paid above the student's cost. Under the proposed
 * rules the SGO treats a return as income in the year of the return (01-rules.md F10, Prop. Reg. 1.25F-3(c)(4)(iii)(D)).
 */
export const requestRefunds = pgTable(
  "request_refunds",
  {
    id: pk(),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    /** The SGO's own reference (deposit, check number). */
    reference: text("reference").notNull(),
    /** YYYY-MM-DD the SGO received it; its year is the year of the return. */
    receivedOn: text("received_on").notNull(),
    recordedBy: text("recorded_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("request_refunds_request_idx").on(t.requestId), index("request_refunds_org_idx").on(t.sgoOrgId, t.mode, t.receivedOn)],
);

/* Disbursements --------------------------------------------------------------------------------------- */

/**
 * pending:         created; the provider has not answered yet
 * awaiting_vendor: a payment link was emailed to the vendor; nothing moves until it accepts
 * issued:          a single-use card exists (cardholder: the SGO) and has not been charged
 * processing:      a payout is on its way
 * settled:         paid (recorded by the SGO, or a simulated capture or payout)
 * failed:          the provider refused or the payout failed; nothing was paid
 * canceled:        stopped before payment (by the SGO, an expired link or card, or a vendor dispute)
 * returned:        a payout came back before it settled; nothing was paid
 */
export type DisbursementStatus = "pending" | "awaiting_vendor" | "issued" | "processing" | "settled" | "failed" | "canceled" | "returned";
export const DISBURSEMENT_STATUSES: readonly DisbursementStatus[] = ["pending", "awaiting_vendor", "issued", "processing", "settled", "failed", "canceled", "returned"];

/**
 * How the money moves. recorded_*: the SGO paid from its own bank and records it here (works in every mode).
 * vendor_payout: through the payment provider after the vendor accepted its link. wallet_card: a single-use card.
 */
export type DisbursementMethod = "recorded_check" | "recorded_ach" | "recorded_other" | "vendor_payout" | "wallet_card";
export const DISBURSEMENT_METHODS: readonly DisbursementMethod[] = ["recorded_check", "recorded_ach", "recorded_other", "vendor_payout", "wallet_card"];

/** `recorded`: SGO's own bank. `sandbox`: simulated. `stripe_issuing`/`stripe_connect`/`ap_payout`: connected real providers. */
export type DisbursementProviderName = "recorded" | "sandbox" | "stripe_issuing" | "stripe_connect" | "ap_payout";
export type VendorPayoutSpeed = "standard" | "instant";

/** The SGO's recorded confirmation that it ran its duplicate check before a reimbursement (01-rules.md F6). */
export interface DuplicateCheckConfirmation {
  statement: string;
  version: string;
  sha256: string;
  /** Signals present when confirmed, all acknowledged. */
  codes: string[];
  note: string | null;
  by: string;
  /** ISO 8601 UTC. */
  at: string;
}

/** Where a single-use card may be used: the vendor's name and website host as the family named them. */
export interface CardMerchantLock {
  name: string;
  host: string | null;
}

/** One payment attempt for an approved request. Card numbers are never stored: brand, last four and expiry only. */
export const disbursements = pgTable(
  "disbursements",
  {
    id: pk(),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    awardId: text("award_id").references(() => awards.id),
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id),
    route: text("route").$type<PaymentRoute>().notNull(),
    method: text("method").$type<DisbursementMethod>().notNull(),
    status: text("status").$type<DisbursementStatus>().notNull().default("pending"),
    /** No more than the approved amount, ever. */
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    /** What was actually paid (a card can be captured for less than its limit). */
    settledAmountCents: bigint("settled_amount_cents", { mode: "number" }),
    provider: text("provider").$type<DisbursementProviderName>().notNull(),
    providerRef: text("provider_ref"),
    /** The provider's last reported state, as text. */
    providerStatus: text("provider_status"),
    /** A card's or payment link's end. */
    expiresAt: ts("expires_at"),
    cardBrand: text("card_brand"),
    cardLast4: text("card_last4"),
    cardExpMonth: integer("card_exp_month"),
    cardExpYear: integer("card_exp_year"),
    cardMerchantLock: jsonb("card_merchant_lock").$type<CardMerchantLock>(),
    cardDeclines: integer("card_declines").notNull().default(0),
    /** Recorded payments: the SGO's check number, ACH trace or other reference, and the day it paid. */
    externalReference: text("external_reference"),
    paidOn: text("paid_on"),
    proofDocumentId: text("proof_document_id").references(() => requestDocuments.id),
    /** Vendor payouts: the vendor's choice, and a fee only when it chose (and was shown) the instant payout. */
    payoutSpeed: text("payout_speed").$type<VendorPayoutSpeed>(),
    vendorFeeBps: integer("vendor_fee_bps").notNull().default(0),
    vendorFeeCents: bigint("vendor_fee_cents", { mode: "number" }).notNull().default(0),
    /** The platform fee terms in force when the payment was created (setting "requests.fees"); always disclosed to the SGO. */
    feeStructure: text("fee_structure").$type<"none" | "sgo_invoiced" | "vendor_instant_payout">().notNull().default("none"),
    sgoFeeBps: integer("sgo_fee_bps").notNull().default(0),
    duplicateCheck: jsonb("duplicate_check").$type<DuplicateCheckConfirmation>(),
    failureReason: text("failure_reason"),
    vendorDisputeCode: text("vendor_dispute_code").$type<VendorDisputeCode>(),
    vendorDisputeNote: text("vendor_dispute_note"),
    settledAt: ts("settled_at"),
    canceledAt: ts("canceled_at"),
    cancelReason: text("cancel_reason"),
    createdBy: text("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("disbursements_org_idx").on(t.sgoOrgId, t.mode, t.status, t.createdAt),
    index("disbursements_request_idx").on(t.requestId),
    index("disbursements_expiry_idx").on(t.status, t.expiresAt),
    // One live attempt per request: a new attempt only after the last one failed, was canceled or came back.
    uniqueIndex("disbursements_one_active_uq")
      .on(t.requestId)
      .where(sql`${t.status} in ('pending', 'awaiting_vendor', 'issued', 'processing', 'settled')`),
  ],
);

export type VendorPayLinkStatus = "sent" | "accepted" | "disputed" | "expired" | "revoked";

/**
 * A single-use link emailed to the vendor's contact for a vendor payout. Only the SHA-256 of the 256-bit token is
 * stored. Unknown, used and expired links look the same to whoever holds them.
 */
export const vendorPayLinks = pgTable(
  "vendor_pay_links",
  {
    id: pk(),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    disbursementId: text("disbursement_id")
      .notNull()
      .references(() => disbursements.id),
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id),
    tokenHash: text("token_hash").notNull(),
    sentTo: text("sent_to").notNull(),
    status: text("status").$type<VendorPayLinkStatus>().notNull().default("sent"),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    createdBy: text("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("vendor_pay_links_token_uq").on(t.tokenHash), index("vendor_pay_links_disbursement_idx").on(t.disbursementId), index("vendor_pay_links_status_idx").on(t.status, t.expiresAt)],
);

/**
 * What a vendor accepted through its link, with the exact words (copy version and SHA-256 of the rendered text, plus
 * the variables to re-render it): not related to the student, the amount is this student's cost, any excess or
 * erroneous payment goes back to the SGO; and, only if it chose it, the instant-payout fee shown as a dollar figure.
 */
export const vendorAcceptances = pgTable(
  "vendor_acceptances",
  {
    id: pk(),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id),
    payLinkId: text("pay_link_id")
      .notNull()
      .references(() => vendorPayLinks.id),
    disbursementId: text("disbursement_id")
      .notNull()
      .references(() => disbursements.id),
    requestId: text("request_id")
      .notNull()
      .references(() => purchaseRequests.id),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    /** As the vendor typed them (untrusted display text). */
    legalName: text("legal_name").notNull(),
    contactName: text("contact_name").notNull(),
    contactEmail: text("contact_email").notNull(),
    contactPhone: text("contact_phone"),
    licenceNote: text("licence_note"),
    locale: text("locale").$type<"en" | "es">().notNull(),
    copyVersion: text("copy_version").notNull(),
    copySha256: text("copy_sha256").notNull(),
    vars: jsonb("vars").$type<Record<string, string | number>>().notNull(),
    payoutSpeed: text("payout_speed").$type<VendorPayoutSpeed>().notNull(),
    instantCopyVersion: text("instant_copy_version"),
    instantCopySha256: text("instant_copy_sha256"),
    instantVars: jsonb("instant_vars").$type<Record<string, string | number>>(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    acceptedAt: ts("accepted_at").notNull(),
  },
  (t) => [uniqueIndex("vendor_acceptances_link_uq").on(t.payLinkId), index("vendor_acceptances_vendor_idx").on(t.vendorId)],
);
