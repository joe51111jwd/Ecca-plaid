/**
 * The SGO side of purchase requests: the queue, the detail screen, more information, approval (with the payment
 * route rules) and decline. Every function checks the signed-in staff member's role itself (reviewers decide, viewers
 * look) and filters by organization AND mode; another organization's request, a request in the other mode, and a
 * request the family never sent are all not found.
 */
import { and, asc, count, desc, eq, exists, gt, inArray, isNotNull, isNull, lt, not, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { PAYMENT_ROUTES, type PaymentRoute, type PurchaseRequestStatus, type RequestAcknowledgement, type RequestCategory, type RequestDeclineCode, type SgoVendorApprovalStatus, type VendorKind, type VendorStatus, type VerificationStatus } from "@/db/schema";
import { addMs, MS, now } from "@/lib/clock";
import { badRequest, conflict, invalid, notFound } from "@/lib/errors";
import { audit, type AuditActor } from "@/server/audit";
import { awardComplianceReminders, offerAward, type ComplianceReminder } from "@/server/awards";
import { emitEvent } from "@/server/events";
import { getSgoRequestPolicy } from "@/server/sgos";
import { objectResponse } from "@/server/storage";
import { charLength, getSgoVendorApproval, hasUnsafeChars, relatedPartySignals, resolveVendor, toSgoVendorCard, type RelatedPartySignal, type SgoVendorCard } from "@/server/vendors";
import { CATEGORY_INFO, EXPENSE_NOT_SETTLED, needsNotSettledCaution, REASONABLY_NECESSARY, type CategoryInfo } from "./categories";
import { findDuplicateSignals, findDuplicateSignalsForMany, unacknowledgedDuplicates, type DuplicateSignals } from "./duplicates";
import { applyTransition, emailFamily, isSafeId, loadSgoRequest, requireSgoStaff, vendorTermsAcceptedFor, type RequestDocumentRow, type RequestEventRow, type RequestRow, type RequestSgoActor } from "./internal";
import { listReceipts, listRefunds, receiptStateOf, toReceiptView, type ReceiptView } from "./receipts";
import { PAYMENT_PARTNER_REQUIRED_MESSAGE, paymentPartnerAvailability, RECEIPT_ALWAYS_ROUTES, REQUEST_DECIDER_ROLE, REQUEST_LIMITS, REQUEST_VIEWER_ROLE, ROUTE_AWARD_METHOD } from "./policy";
import { toRequestWebhookPayload } from "./serialize";
import { verificationUsable } from "./state";

function staffAuditActor(actor: RequestSgoActor): AuditActor {
  return { type: "user", id: actor.userId };
}

function validationError(error: z.ZodError, message: string, prefix = ""): never {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[`${prefix}${issue.path.join(".")}` || "input"] ??= issue.message;
  throw invalid(message, { fields });
}

function staffText(label: string, min: number, max: number, multiline = true) {
  return z
    .string({ error: `Write the ${label}.` })
    .refine((v) => !hasUnsafeChars(multiline ? v : v.replace(/[\t\r\n]/g, " ")), `The ${label} contains characters that are not allowed.`)
    .transform((v) => (multiline ? v.replace(/\r\n?/g, "\n").trim() : v.replace(/\s+/g, " ").trim()))
    .refine((v) => charLength(v) >= min, `Write the ${label}.`)
    .refine((v) => charLength(v) <= max, `Keep the ${label} to ${max} characters.`);
}

/* ------------------------------------------------------------------------------------------- queue */

/**
 * Queue filters for the dashboard. The work queues split approved and paid requests by what they wait on:
 *  - to_pay: approved, no payment under way, and nothing needed before paying;
 *  - waiting_for_vendor: approved with a payment under way that the vendor has not completed (a payment link not yet
 *    accepted, a card not yet charged, a payout on its way);
 *  - receipts_due: paid but not closed (a receipt or a return of excess is outstanding), or approved for a
 *    reimbursement whose receipt has not been accepted for the approved amount (F6: the receipt comes before paying).
 * `approved` (approved and paid together) is kept for callers that want both.
 */
export type RequestQueue = "awaiting_income_check" | "to_review" | "waiting_on_family" | "to_pay" | "waiting_for_vendor" | "receipts_due" | "approved" | "declined" | "closed" | "all";

export const REQUEST_QUEUES: readonly RequestQueue[] = ["awaiting_income_check", "to_review", "waiting_on_family", "to_pay", "waiting_for_vendor", "receipts_due", "approved", "declined", "closed", "all"];

/** The queues a sent request belongs to exactly one of (`approved` and `all` overlap them). */
export type ExclusiveRequestQueue = Exclude<RequestQueue, "approved" | "all">;

const STATUS_QUEUES: Readonly<Partial<Record<PurchaseRequestStatus, ExclusiveRequestQueue>>> = Object.freeze({
  submitted: "awaiting_income_check",
  in_review: "to_review",
  more_info: "waiting_on_family",
  paid: "receipts_due",
  declined: "declined",
  canceled: "closed",
  expired: "closed",
  closed: "closed",
});

/** Disbursement statuses of a payment that is under way but not made. */
const IN_FLIGHT_PAYMENT_STATUSES = ["pending", "awaiting_vendor", "issued", "processing"] as const;

/** Which exclusive queue a sent request is in. Pure; the SQL filters in listRequests implement the same rule. */
export function requestQueueOf(r: Pick<RequestRow, "status" | "route" | "approvedAmountCents" | "receiptAcceptedCents">, paymentInFlight: boolean): ExclusiveRequestQueue | null {
  if (r.status === "approved") {
    if (paymentInFlight) return "waiting_for_vendor";
    if (r.route === "family_reimbursement" && r.receiptAcceptedCents < (r.approvedAmountCents ?? 0)) return "receipts_due";
    return "to_pay";
  }
  return STATUS_QUEUES[r.status] ?? null;
}

export interface RequestQueueItem {
  id: string;
  status: PurchaseRequestStatus;
  householdId: string;
  /** The household owner's name as the family entered it (null when the household has none on file). */
  familyName: string | null;
  studentName: string;
  vendorId: string;
  vendorName: string;
  vendorKind: VendorKind;
  vendorPlatformStatus: VendorStatus;
  /** This organization's own decision about the vendor, or null when it made none. */
  vendorApproval: SgoVendorApprovalStatus | null;
  category: RequestCategory;
  amountCents: number;
  approvedAmountCents: number | null;
  route: PaymentRoute | null;
  /** The exclusive queue the request is in now. */
  queue: ExclusiveRequestQueue | null;
  /** Possible duplicates not covered by an acknowledgement made at approval (none before approval are covered). */
  duplicateCodes: string[];
  receiptDueAt: Date | null;
  receiptOverdue: boolean;
  /** Receipts submitted and not yet accepted or rejected. */
  receiptsToReview: number;
  refundDueCents: number;
  vendorDisputed: boolean;
  submittedAt: Date | null;
  updatedAt: Date;
}

export interface RequestQueuePage {
  items: RequestQueueItem[];
  /** Requests per status in this organization and mode (sent by the family only; all vendors). */
  counts: Partial<Record<PurchaseRequestStatus, number>>;
  /** Requests per exclusive queue in this organization and mode (all vendors). */
  queueCounts: Record<ExclusiveRequestQueue, number>;
  nextCursor: string | null;
}

function queueFilter(db: DbOrTx, queue: Exclude<RequestQueue, "all">): SQL {
  const r = schema.purchaseRequests;
  const d = schema.disbursements;
  const inFlight = exists(
    db
      .select({ one: sql`1` })
      .from(d)
      .where(and(eq(d.requestId, r.id), inArray(d.status, [...IN_FLIGHT_PAYMENT_STATUSES]))),
  );
  const reimbursementAwaitingReceipt = and(eq(r.route, "family_reimbursement"), lt(r.receiptAcceptedCents, sql`coalesce(${r.approvedAmountCents}, 0)`));
  switch (queue) {
    case "approved":
      return inArray(r.status, ["approved", "paid"]);
    case "to_pay":
      return and(eq(r.status, "approved"), not(inFlight), or(isNull(r.route), not(reimbursementAwaitingReceipt!)))!;
    case "waiting_for_vendor":
      return and(eq(r.status, "approved"), inFlight)!;
    case "receipts_due":
      return or(eq(r.status, "paid"), and(eq(r.status, "approved"), not(inFlight), reimbursementAwaitingReceipt))!;
    default: {
      const statuses = Object.entries(STATUS_QUEUES)
        .filter(([, q]) => q === queue)
        .map(([status]) => status as PurchaseRequestStatus);
      return inArray(r.status, statuses);
    }
  }
}

async function ownerNames(db: DbOrTx, householdIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (householdIds.length === 0) return out;
  const rows = await db
    .select({ householdId: schema.households.id, userName: schema.users.name, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(schema.households)
    .innerJoin(schema.users, eq(schema.users.id, schema.households.ownerUserId))
    .leftJoin(schema.householdMembers, and(eq(schema.householdMembers.householdId, schema.households.id), eq(schema.householdMembers.isOwner, true)))
    .where(inArray(schema.households.id, [...householdIds]));
  for (const row of rows) {
    const name = row.firstName ? `${row.firstName} ${row.lastName ?? ""}`.trim() : row.userName?.trim() || null;
    if (name && !out.has(row.householdId)) out.set(row.householdId, name);
  }
  return out;
}

/**
 * The SGO's requests in one mode, filtered by queue (and optionally one vendor), oldest submission first for work
 * queues and newest first for "all". Drafts never appear. Each row carries what the queue shows at a glance: the
 * family, this SGO's decision about the vendor, unacknowledged duplicate signals, the receipt and refund state.
 * Any staff member.
 */
export async function listRequests(
  sgoOrgId: string,
  params: { queue?: RequestQueue; vendorId?: string | null; limit?: number; before?: string | null },
  actor: RequestSgoActor,
  dbOrTx?: DbOrTx,
): Promise<RequestQueuePage> {
  const queue = params.queue ?? "to_review";
  if (!REQUEST_QUEUES.includes(queue)) throw invalid("Unknown queue.", { fields: { queue: "Unknown." } });
  const limit = params.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalid("limit must be between 1 and 200");
  if (params.vendorId !== undefined && params.vendorId !== null && !isSafeId(params.vendorId)) throw invalid("Unknown vendor.", { fields: { vendorId: "Unknown." } });
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, REQUEST_VIEWER_ROLE);
  const r = schema.purchaseRequests;
  const scope = and(eq(r.sgoOrgId, sgoOrgId), eq(r.mode, actor.mode), isNotNull(r.submittedAt));
  const vendorFilter = params.vendorId ? eq(r.vendorId, params.vendorId) : undefined;
  const statusFilter = queue === "all" ? undefined : queueFilter(db, queue);
  const newestFirst = queue === "all";
  let cursor: SQL | undefined;
  if (params.before) {
    const [c] = isSafeId(params.before) ? await db.select({ id: r.id, submittedAt: r.submittedAt }).from(r).where(and(scope, eq(r.id, params.before))).limit(1) : [];
    if (!c || !c.submittedAt) throw badRequest("Unknown cursor.");
    cursor = newestFirst
      ? or(lt(r.submittedAt, c.submittedAt), and(eq(r.submittedAt, c.submittedAt), lt(r.id, c.id)))
      : or(gt(r.submittedAt, c.submittedAt), and(eq(r.submittedAt, c.submittedAt), gt(r.id, c.id)));
  }
  const rows = await db
    .select({ r, vendor: { name: schema.vendors.name, kind: schema.vendors.kind, status: schema.vendors.status }, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(r)
    .innerJoin(schema.vendors, eq(schema.vendors.id, r.vendorId))
    .innerJoin(schema.householdMembers, eq(schema.householdMembers.id, r.studentMemberId))
    .where(and(scope, vendorFilter, statusFilter, cursor))
    .orderBy(...(newestFirst ? [desc(r.submittedAt), desc(r.id)] : [asc(r.submittedAt), asc(r.id)]))
    .limit(limit + 1);
  const page = rows.slice(0, limit);

  const countRows = await db.select({ status: r.status, n: count() }).from(r).where(scope).groupBy(r.status);
  const counts: Partial<Record<PurchaseRequestStatus, number>> = {};
  for (const c of countRows) counts[c.status] = Number(c.n);
  const queueCounts = Object.fromEntries(REQUEST_QUEUES.filter((q): q is ExclusiveRequestQueue => q !== "approved" && q !== "all").map((q) => [q, 0])) as Record<ExclusiveRequestQueue, number>;
  for (const c of countRows) {
    const q = STATUS_QUEUES[c.status];
    if (q) queueCounts[q] += Number(c.n);
  }
  const approvedRows = await db
    .select({ id: r.id, status: r.status, route: r.route, approvedAmountCents: r.approvedAmountCents, receiptAcceptedCents: r.receiptAcceptedCents })
    .from(r)
    .where(and(scope, eq(r.status, "approved")));
  const inFlightIds = await requestsWithPaymentInFlight(db, approvedRows.map((x) => x.id));
  for (const a of approvedRows) queueCounts[requestQueueOf(a, inFlightIds.has(a.id))!]++;

  const approvals = new Map<string, SgoVendorApprovalStatus>();
  const vendorIds = [...new Set(page.map((x) => x.r.vendorId))];
  if (vendorIds.length > 0) {
    const a = schema.sgoVendorApprovals;
    for (const row of await db.select({ vendorId: a.vendorId, status: a.status }).from(a).where(and(eq(a.sgoOrgId, sgoOrgId), inArray(a.vendorId, vendorIds)))) {
      if (row.status !== "none") approvals.set(row.vendorId, row.status);
    }
  }
  const families = await ownerNames(db, [...new Set(page.map((x) => x.r.householdId))]);
  const duplicates = await findDuplicateSignalsForMany(db, page.map((x) => x.r));
  const toReview = new Map<string, number>();
  if (page.length > 0) {
    const rr = schema.requestReceipts;
    const rows = await db
      .select({ requestId: rr.requestId, n: count() })
      .from(rr)
      .where(and(inArray(rr.requestId, page.map((x) => x.r.id)), eq(rr.status, "submitted")))
      .groupBy(rr.requestId);
    for (const row of rows) toReview.set(row.requestId, Number(row.n));
  }
  const at = now();
  const items = page.map(({ r: row, vendor, firstName, lastName }): RequestQueueItem => {
    const signals = duplicates.get(row.id);
    const receipt = receiptStateOf(row, at);
    return {
      id: row.id,
      status: row.status,
      householdId: row.householdId,
      familyName: families.get(row.householdId) ?? null,
      studentName: `${firstName} ${lastName}`,
      vendorId: row.vendorId,
      vendorName: vendor.name,
      vendorKind: vendor.kind,
      vendorPlatformStatus: vendor.status,
      vendorApproval: approvals.get(row.vendorId) ?? null,
      category: row.category,
      amountCents: row.amountCents,
      approvedAmountCents: row.approvedAmountCents,
      route: row.route,
      queue: requestQueueOf(row, inFlightIds.has(row.id)),
      duplicateCodes: signals ? unacknowledgedDuplicates(signals, row.duplicateAcknowledgement) : [],
      receiptDueAt: receipt.required && receipt.acceptedCents === 0 ? row.receiptDueAt : null,
      receiptOverdue: receipt.overdue,
      receiptsToReview: toReview.get(row.id) ?? 0,
      refundDueCents: receipt.refundDueCents,
      vendorDisputed: row.vendorDisputeAt !== null && row.status === "approved",
      submittedAt: row.submittedAt,
      updatedAt: row.updatedAt,
    };
  });
  return { items, counts, queueCounts, nextCursor: rows.length > limit ? items[items.length - 1]!.id : null };
}

async function requestsWithPaymentInFlight(db: DbOrTx, requestIds: readonly string[]): Promise<Set<string>> {
  if (requestIds.length === 0) return new Set();
  const d = schema.disbursements;
  const rows = await db
    .select({ requestId: d.requestId })
    .from(d)
    .where(and(inArray(d.requestId, [...new Set(requestIds)]), inArray(d.status, [...IN_FLIGHT_PAYMENT_STATUSES])));
  return new Set(rows.map((x) => x.requestId));
}

/* ------------------------------------------------------------------------------------------ detail */

export interface RouteCheck {
  route: PaymentRoute;
  allowed: boolean;
  /** Why it is not allowed, or what it requires, in one sentence for staff. */
  note: string;
  /** Where the rule comes from. */
  source: string;
}

export interface RequestDetail {
  request: {
    id: string;
    mode: "test" | "live";
    status: PurchaseRequestStatus;
    category: RequestCategory;
    description: string;
    amountCents: number;
    servicePeriodStart: string | null;
    servicePeriodEnd: string | null;
    vendorReference: string | null;
    vendorPriceUrl: string | null;
    alreadyPaid: boolean;
    chargedByStudentSchool: boolean;
    submittedAt: Date | null;
    moreInfo: { message: string; requestedAt: string; requestedBy: string } | null;
    moreInfoAnswer: string | null;
    moreInfoAnsweredAt: Date | null;
    decision: {
      decidedAt: Date | null;
      decidedBy: string | null;
      declineCode: RequestDeclineCode | null;
      declineReason: string | null;
      approvedAmountCents: number | null;
      route: PaymentRoute | null;
      approvalNotes: string | null;
      awardId: string | null;
      duplicateAcknowledgement: RequestAcknowledgement | null;
      relatedPartyAcknowledgement: RequestAcknowledgement | null;
    };
  };
  family: { householdId: string; ownerName: string | null; ownerEmail: string | null };
  student: { id: string; firstName: string; lastName: string };
  verification: { id: string; status: VerificationStatus; expiresAt: Date | null; provisional: boolean; thresholdSource: string | null; usable: boolean } | null;
  /**
   * `refundTermsAcceptedByVendorForYou`: the vendor's own statement, made to this organization through a payment link,
   * that it will return any excess (F8(C)); an acceptance made to another SGO does not count here.
   */
  vendor: SgoVendorCard & { relatedPartySignals: RelatedPartySignal[]; refundTermsAcceptedByVendorForYou: { acceptanceId: string; at: Date; copyVersion: string; copySha256: string } | null };
  category: CategoryInfo & { allowedByPolicy: boolean };
  documents: Array<{ id: string; kind: string; filename: string; contentType: string; size: number; sha256: string; uploadedBy: "family" | "sgo"; createdAt: Date; removed: boolean }>;
  duplicates: DuplicateSignals;
  routes: RouteCheck[];
  /** Payments, receipts and returns. The SGO sees every payment, its provider (sandbox payments are labelled simulated) and every fee. */
  payment: {
    paidAmountCents: number | null;
    paidAt: Date | null;
    receipt: { required: boolean; acceptedCents: number; dueAt: Date | null; overdue: boolean; refundDueCents: number };
    receiptReminderStage: number;
    excessCents: number;
    excessReturnedCents: number;
    vendorDispute: { code: string | null; at: Date } | null;
    closedAt: Date | null;
    closeReason: string | null;
    disbursements: Array<{
      id: string;
      method: string;
      status: string;
      provider: string;
      simulated: boolean;
      amountCents: number;
      settledAmountCents: number | null;
      cardLast4: string | null;
      payoutSpeed: string | null;
      vendorFeeCents: number;
      feeStructure: string;
      sgoFeeBps: number;
      externalReference: string | null;
      paidOn: string | null;
      vendorDisputeCode: string | null;
      createdAt: Date;
      settledAt: Date | null;
    }>;
    receipts: ReceiptView[];
    refunds: Array<{ id: string; amountCents: number; reference: string; receivedOn: string; createdAt: Date }>;
  };
  reminders: ComplianceReminder[];
  statement: { consentId: string; copyVersion: string; copySha256: string; locale: string; grantedAt: Date; signedByUserId: string | null } | null;
  timeline: Array<{ type: string; actorType: string; actorId: string | null; data: Record<string, unknown>; at: Date }>;
}

const SCHOOL_DIRECT_SOURCE = "docs/reference/money-movement/01-rules.md F7 (Prop. Reg. 1.25F-3(c)(5)(iii))";
const VENDOR_DIRECT_SOURCE = "docs/reference/money-movement/01-rules.md F8 (Prop. Reg. 1.25F-3(c)(5)(iv))";
const REIMBURSEMENT_SOURCE = "docs/reference/money-movement/01-rules.md F6 (Prop. Reg. 1.25F-3(c)(5)(ii))";
const WALLET_SOURCE = "docs/reference/money-movement/01-rules.md F1, F9 (Prop. Reg. 1.25F-1(a)(13), 1.25F-3(c)(5)(v))";

/** Which routes the approval rules allow for this request, and why not. Pure given its inputs. */
export function evaluateRoutes(ctx: {
  chargedByStudentSchool: boolean;
  alreadyPaid: boolean;
  vendorBlocked: boolean;
  vendorPreApproved: boolean;
  vendorAcceptedRefundTerms: boolean;
  /** Single-use cards can be issued in this mode (paymentPartnerAvailability); false fails the wallet route closed. */
  cardAvailable: boolean;
}): RouteCheck[] {
  const blocked = ctx.vendorBlocked ? "This vendor is blocked; no route can pay it." : null;
  return PAYMENT_ROUTES.map((route): RouteCheck => {
    switch (route) {
      case "school_direct":
        return {
          route,
          allowed: !blocked && ctx.chargedByStudentSchool,
          note: blocked ?? (ctx.chargedByStudentSchool ? "Charges by the student's school must be paid directly to the school; the school must return any excess." : "Only for charges made by the student's own school."),
          source: SCHOOL_DIRECT_SOURCE,
        };
      case "vendor_direct":
        return {
          route,
          allowed: !blocked && !ctx.chargedByStudentSchool && (ctx.vendorPreApproved || ctx.vendorAcceptedRefundTerms),
          note:
            blocked ??
            (ctx.chargedByStudentSchool
              ? "Charges by the student's school must be paid with school_direct."
              : ctx.vendorPreApproved || ctx.vendorAcceptedRefundTerms
                ? "The vendor must be an appropriate provider, unrelated to the recipient, and required to reimburse any excess."
                : "Record your organization's pre-approval of this vendor, or the vendor must have accepted the refund terms itself in a payment link from your organization, before paying it directly."),
          source: VENDOR_DIRECT_SOURCE,
        };
      case "family_reimbursement":
        return {
          route,
          allowed: !blocked && !ctx.chargedByStudentSchool && ctx.alreadyPaid,
          note:
            blocked ??
            (ctx.chargedByStudentSchool
              ? "Charges by the student's school must be paid with school_direct."
              : ctx.alreadyPaid
                ? "Before reimbursing: a receipt that shows both the payment and that the expense qualifies, and the duplicate check."
                : "Only when the family has already paid the vendor."),
          source: REIMBURSEMENT_SOURCE,
        };
      case "wallet_card":
        return {
          route,
          allowed: !blocked && !ctx.chargedByStudentSchool && ctx.cardAvailable,
          note:
            blocked ??
            (ctx.chargedByStudentSchool
              ? "Charges by the student's school must be paid with school_direct."
              : !ctx.cardAvailable
                ? PAYMENT_PARTNER_REQUIRED_MESSAGE
                : "A single-use card held by your organization (never the family); a timely receipt is required. Designed to the proposed definition of a qualified digital wallet, which is not final."),
          source: WALLET_SOURCE,
        };
    }
  });
}

/** Reminders specific to purchase requests, added to the award reminders. */
const REQUEST_REMINDERS = {
  proposed: {
    code: "payment_routes_proposed",
    severity: "info",
    text: "The payment routes and the qualified digital wallet are in the proposed rules (REG-117199-25), which are not final. This service is designed to the proposed definition; using it does not by itself satisfy any rule.",
    source: "docs/reference/money-movement/01-rules.md F1, F17",
  },
  noMarkup: {
    code: "no_markup_excess_returns",
    severity: "caution",
    text: "Pay no more than the vendor's actual price for this student. Anything paid above the student's cost must come back to your organization.",
    source: "docs/reference/money-movement/01-rules.md F7, F8, F10",
  },
  duplicates: {
    code: "duplicate_check_before_paying",
    severity: "caution",
    text: "Your organization must have systems to prevent and detect awards to the same student for the same expense that together exceed its cost. Review the duplicate signals before approving and before paying.",
    source: "docs/reference/sgo-verification-rules.md F71; docs/reference/money-movement/01-rules.md F5, F6",
  },
  vendorUnaware: {
    code: "vendor_may_be_unaware",
    severity: "info",
    text: "The vendor was named by the family and may not know this service exists. Its details are as the family typed them unless the platform verified it.",
    source: "docs/reference/money-movement/01-rules.md, What it means for Passport, item 2",
  },
} as const satisfies Record<string, ComplianceReminder>;

function remindersFor(r: RequestRow, vendorKind: Parameters<typeof needsNotSettledCaution>[1]): ComplianceReminder[] {
  const out: ComplianceReminder[] = [];
  if (needsNotSettledCaution(r.category, vendorKind)) out.push(EXPENSE_NOT_SETTLED);
  out.push(REQUEST_REMINDERS.noMarkup, REQUEST_REMINDERS.duplicates);
  out.push(...awardComplianceReminders({ vendorType: null, paymentMethod: r.route ? ROUTE_AWARD_METHOD[r.route] : null }).filter((x) => x.code !== "award_is_not_a_payment"));
  out.push(REASONABLY_NECESSARY, REQUEST_REMINDERS.vendorUnaware, REQUEST_REMINDERS.proposed);
  return out;
}

async function documentsOf(db: DbOrTx, requestId: string): Promise<RequestDocumentRow[]> {
  return db.select().from(schema.requestDocuments).where(eq(schema.requestDocuments.requestId, requestId)).orderBy(asc(schema.requestDocuments.createdAt), asc(schema.requestDocuments.id));
}

/**
 * Everything the SGO's request screen shows: family and student, the income check, the vendor card (with this SGO's
 * approval and related-party signals), the category with its rule note, documents, duplicate signals (another SGO's
 * request appears only as status and amount), which payment routes are allowed, compliance reminders and the
 * timeline. Any staff member. Audited as "request.read".
 */
export async function getRequestDetail(sgoOrgId: string, requestId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestDetail> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, REQUEST_VIEWER_ROLE);
  const r = await loadSgoRequest(db, sgoOrgId, actor.mode, requestId);
  const at = now();

  const [owner] = await db
    .select({ email: schema.users.email, userName: schema.users.name, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(schema.households)
    .innerJoin(schema.users, eq(schema.users.id, schema.households.ownerUserId))
    .leftJoin(schema.householdMembers, and(eq(schema.householdMembers.householdId, schema.households.id), eq(schema.householdMembers.isOwner, true)))
    .where(eq(schema.households.id, r.householdId))
    .limit(1);
  const [student] = await db
    .select({ id: schema.householdMembers.id, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(schema.householdMembers)
    .where(eq(schema.householdMembers.id, r.studentMemberId))
    .limit(1);
  const [v] = r.verificationId ? await db.select().from(schema.verifications).where(eq(schema.verifications.id, r.verificationId)).limit(1) : [];
  const vendor = await resolveVendor(db, r.vendorId);
  if (!vendor || !student) throw notFound("Request");
  const approval = await getSgoVendorApproval(db, sgoOrgId, vendor.id);
  const termsAccepted = await vendorTermsAcceptedFor(db, vendor.id, sgoOrgId, r.mode);
  const signals = await relatedPartySignals(db, vendor, r.householdId);
  const policy = await getSgoRequestPolicy(sgoOrgId, db);
  const duplicates = await findDuplicateSignals(db, r);
  const docs = await documentsOf(db, r.id);
  const events: RequestEventRow[] = await db.select().from(schema.requestEvents).where(eq(schema.requestEvents.requestId, r.id)).orderBy(asc(schema.requestEvents.createdAt), asc(schema.requestEvents.id));
  const [consent] = r.statementConsentId ? await db.select().from(schema.consents).where(eq(schema.consents.id, r.statementConsentId)).limit(1) : [];
  const chargedBySchool = r.chargedByStudentSchoolDecided ?? r.chargedByStudentSchool;
  const disbursementRows = await db.select().from(schema.disbursements).where(eq(schema.disbursements.requestId, r.id)).orderBy(asc(schema.disbursements.createdAt), asc(schema.disbursements.id));
  const receipts = await listReceipts(db, r.id);
  const refunds = await listRefunds(db, r.id);

  await audit({ actor: staffAuditActor(actor), orgId: sgoOrgId, action: "request.read", target: { type: "purchase_request", id: r.id }, metadata: { mode: actor.mode }, request: actor.request ?? null }, db);

  return {
    request: {
      id: r.id,
      mode: r.mode,
      status: r.status,
      category: r.category,
      description: r.description,
      amountCents: r.amountCents,
      servicePeriodStart: r.servicePeriodStart,
      servicePeriodEnd: r.servicePeriodEnd,
      vendorReference: r.vendorReference,
      vendorPriceUrl: r.vendorPriceUrl,
      alreadyPaid: r.alreadyPaid,
      chargedByStudentSchool: r.chargedByStudentSchool,
      submittedAt: r.submittedAt,
      moreInfo: r.moreInfo,
      moreInfoAnswer: r.moreInfoAnswer,
      moreInfoAnsweredAt: r.moreInfoAnsweredAt,
      decision: {
        decidedAt: r.decidedAt,
        decidedBy: r.decidedBy,
        declineCode: r.declineCode,
        declineReason: r.declineReason,
        approvedAmountCents: r.approvedAmountCents,
        route: r.route,
        approvalNotes: r.approvalNotes,
        awardId: r.awardId,
        duplicateAcknowledgement: r.duplicateAcknowledgement,
        relatedPartyAcknowledgement: r.relatedPartyAcknowledgement,
      },
    },
    family: { householdId: r.householdId, ownerName: owner ? (owner.firstName ? `${owner.firstName} ${owner.lastName ?? ""}`.trim() : owner.userName) : null, ownerEmail: owner?.email ?? null },
    student: { id: student.id, firstName: student.firstName, lastName: student.lastName },
    verification: v ? { id: v.id, status: v.status, expiresAt: v.expiresAt, provisional: v.provisional, thresholdSource: v.thresholdSource, usable: verificationUsable(v, at) } : null,
    vendor: { ...toSgoVendorCard(vendor, approval), relatedPartySignals: signals, refundTermsAcceptedByVendorForYou: termsAccepted },
    category: { ...CATEGORY_INFO[r.category], allowedByPolicy: policy.allowedCategories === null || policy.allowedCategories.includes(r.category) },
    documents: docs.map((d) => ({ id: d.id, kind: d.kind, filename: d.filename, contentType: d.contentType, size: d.size, sha256: d.sha256, uploadedBy: d.uploadedByType, createdAt: d.createdAt, removed: d.removedAt !== null })),
    duplicates,
    routes: evaluateRoutes({
      chargedByStudentSchool: chargedBySchool,
      alreadyPaid: r.alreadyPaid,
      vendorBlocked: vendor.status === "blocked" || approval?.status === "blocked",
      vendorPreApproved: approval?.status === "pre_approved",
      vendorAcceptedRefundTerms: termsAccepted !== null,
      cardAvailable: paymentPartnerAvailability(r.mode).available,
    }),
    payment: {
      paidAmountCents: r.paidAmountCents,
      paidAt: r.paidAt,
      receipt: receiptStateOf(r, at),
      receiptReminderStage: r.receiptReminderStage,
      excessCents: r.excessCents,
      excessReturnedCents: r.excessReturnedCents,
      vendorDispute: r.vendorDisputeAt ? { code: r.vendorDisputeCode, at: r.vendorDisputeAt } : null,
      closedAt: r.closedAt,
      closeReason: r.closeReason,
      disbursements: disbursementRows.map((d) => ({
        id: d.id,
        method: d.method,
        status: d.status,
        provider: d.provider,
        simulated: d.provider === "sandbox",
        amountCents: d.amountCents,
        settledAmountCents: d.settledAmountCents,
        cardLast4: d.cardLast4,
        payoutSpeed: d.payoutSpeed,
        vendorFeeCents: d.vendorFeeCents,
        feeStructure: d.feeStructure,
        sgoFeeBps: d.sgoFeeBps,
        externalReference: d.externalReference,
        paidOn: d.paidOn,
        vendorDisputeCode: d.vendorDisputeCode,
        createdAt: d.createdAt,
        settledAt: d.settledAt,
      })),
      receipts: receipts.map(toReceiptView),
      refunds: refunds.map((x) => ({ id: x.id, amountCents: x.amountCents, reference: x.reference, receivedOn: x.receivedOn, createdAt: x.createdAt })),
    },
    reminders: remindersFor(r, vendor.kind),
    statement: consent ? { consentId: consent.id, copyVersion: consent.copyVersion, copySha256: consent.copySha256, locale: consent.locale, grantedAt: consent.grantedAt, signedByUserId: consent.userId } : null,
    timeline: events.map((e) => ({ type: e.type, actorType: e.actorType, actorId: e.actorId, data: e.data, at: e.createdAt })),
  };
}

/**
 * One file of a request as an HTTP response, for the SGO's reviewers. Any staff member; a removed file is not
 * served. Audited as "request_document.read".
 */
export async function getRequestDocument(sgoOrgId: string, requestId: string, documentId: string, actor: RequestSgoActor, opts: { disposition?: "inline" | "attachment" } = {}, dbOrTx?: DbOrTx): Promise<Response> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, REQUEST_VIEWER_ROLE);
  const r = await loadSgoRequest(db, sgoOrgId, actor.mode, requestId);
  const d = schema.requestDocuments;
  const [doc] = isSafeId(documentId) ? await db.select().from(d).where(and(eq(d.id, documentId), eq(d.requestId, r.id))).limit(1) : [];
  if (!doc || doc.removedAt) throw notFound("Document");
  return objectResponse(
    doc.objectId,
    {
      disposition: opts.disposition ?? "inline",
      filename: doc.filename,
      scope: { orgId: sgoOrgId, householdId: r.householdId },
      audit: { actor: staffAuditActor(actor), action: "request_document.read", request: actor.request ?? null, metadata: { requestId: r.id, documentId: doc.id, kind: doc.kind } },
    },
    db,
  );
}

/* ---------------------------------------------------------------------------------------- actions */

/** A reviewer asks the family a question; the request waits on the family (and expires if unanswered). */
export async function requestMoreInfo(sgoOrgId: string, requestId: string, input: { message: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const message = staffText("question", REQUEST_LIMITS.moreInfoMessage.min, REQUEST_LIMITS.moreInfoMessage.max).safeParse(input?.message);
  if (!message.success) validationError(message.error, "Write what you need from the family.", "message");
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    const at = now();
    const updated = await applyTransition(tx, r, "more_info", {
      actor: { type: "user", id: user.id },
      patch: { moreInfo: { message: message.data, requestedAt: at.toISOString(), requestedBy: user.id }, moreInfoRequestedAt: at, moreInfoAnswer: null, moreInfoAnsweredAt: null },
    });
    await emailFamily(tx, updated, "more_info", { message: message.data });
    await audit({ actor: staffAuditActor(actor), orgId: sgoOrgId, action: "request.more_info", target: { type: "purchase_request", id: r.id }, metadata: { mode: actor.mode }, request: actor.request ?? null }, tx);
    return updated;
  });
}

const ackSchema = z.strictObject({ note: staffText("acknowledgement", REQUEST_LIMITS.acknowledgementNote.min, REQUEST_LIMITS.acknowledgementNote.max) });

const approveSchema = z.strictObject({
  amountCents: z.number({ error: "Enter the amount in whole cents." }).int("Enter the amount in whole cents.").positive("The amount must be more than zero."),
  route: z.enum(PAYMENT_ROUTES as [PaymentRoute, ...PaymentRoute[]], { error: "Choose how the expense will be paid." }),
  notes: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), staffText("notes", 1, REQUEST_LIMITS.approvalNotes).nullish()),
  /** Your organization's own determination that the charge is (or is not) made by the student's school; overrides the family's answer. */
  chargedByStudentSchool: z.boolean().optional(),
  /** Required when duplicate signals exist: your note on why approving is still right. */
  acknowledgeDuplicates: ackSchema.optional(),
  /** Required when related-party signals exist. */
  acknowledgeRelatedParty: ackSchema.optional(),
});

export type ApproveRequestInput = z.input<typeof approveSchema>;

/**
 * A reviewer approves the request and, in the same transaction, offers the award that answers it
 * (awards.offerAward, award.offered), then emits request.approved and tells the family. Enforced:
 *  - the request is in review, and its income check is still eligible and unexpired;
 *  - the amount is more than zero and no more than requested (never a markup);
 *  - the vendor is not blocked by the platform or by this SGO;
 *  - charges by the student's school (the family's answer, or this SGO's override) must use school_direct, and
 *    school_direct is only for them (F7);
 *  - vendor_direct needs this SGO's pre-approval of the vendor or the vendor's own acceptance of the refund terms made
 *    to this SGO (F8; an acceptance made to another SGO names that SGO and does not count);
 *  - family_reimbursement only when the family already paid (F6); its receipt window starts at approval;
 *  - wallet_card only where single-use cards can be issued (paymentPartnerAvailability: never live, never production);
 *  - duplicate signals (re-checked now) and related-party signals each need an explicit acknowledgement, recorded with
 *    who, when and the words.
 * Audited as "request.approve".
 */
export async function approveRequest(sgoOrgId: string, requestId: string, input: ApproveRequestInput, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const parsed = approveSchema.safeParse(input);
  if (!parsed.success) validationError(parsed.error, "Check the approval.");
  const data = parsed.data;
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "in_review") throw conflict("Only a request in review can be approved.", { reason: "not_in_review" });
    if (data.amountCents > r.amountCents) throw invalid("The approved amount cannot be more than the amount requested.", { fields: { amountCents: "More than requested." } });

    const at = now();
    const [v] = r.verificationId ? await tx.select().from(schema.verifications).where(eq(schema.verifications.id, r.verificationId)).limit(1) : [];
    if (!v || v.status !== "eligible" || (v.expiresAt !== null && v.expiresAt.getTime() <= at.getTime())) {
      throw conflict("The household's income check is no longer eligible. Ask the family to verify again.", { reason: "verification_not_eligible" });
    }
    const policy = await getSgoRequestPolicy(sgoOrgId, tx);
    if (policy.allowedCategories !== null && !policy.allowedCategories.includes(r.category)) throw conflict("Your organization does not take requests for this kind of expense.", { reason: "category_not_allowed" });

    const vendor = await resolveVendor(tx, r.vendorId);
    if (!vendor) throw notFound("Vendor");
    const approval = await getSgoVendorApproval(tx, sgoOrgId, vendor.id);
    if (vendor.status === "blocked" || approval?.status === "blocked") throw conflict("This vendor is blocked. It cannot be paid.", { reason: "vendor_blocked" });

    const chargedBySchool = data.chargedByStudentSchool ?? r.chargedByStudentSchool;
    const routes = evaluateRoutes({
      chargedByStudentSchool: chargedBySchool,
      alreadyPaid: r.alreadyPaid,
      vendorBlocked: false,
      vendorPreApproved: approval?.status === "pre_approved",
      vendorAcceptedRefundTerms: (await vendorTermsAcceptedFor(tx, vendor.id, sgoOrgId, r.mode)) !== null,
      cardAvailable: paymentPartnerAvailability(r.mode).available,
    });
    const check = routes.find((x) => x.route === data.route)!;
    if (!check.allowed) throw conflict(check.note, { reason: `route_not_allowed`, route: data.route });

    const duplicates = await findDuplicateSignals(tx, r);
    let duplicateAck: RequestAcknowledgement | null = null;
    if (duplicates.codes.length > 0) {
      if (!data.acknowledgeDuplicates) throw conflict("This request may duplicate another one. Review the signals and acknowledge them to approve.", { reason: "duplicates_unacknowledged", codes: duplicates.codes });
      duplicateAck = {
        codes: duplicates.codes,
        matches: { withinSgoRequestIds: duplicates.withinSgo.map((d) => d.requestId).sort(), otherSgoCount: duplicates.otherSgos.length },
        note: data.acknowledgeDuplicates.note,
        by: user.id,
        at: at.toISOString(),
      };
    }
    const signals = await relatedPartySignals(tx, vendor, r.householdId);
    let relatedAck: RequestAcknowledgement | null = null;
    if (signals.length > 0) {
      if (!data.acknowledgeRelatedParty) throw conflict("The vendor may be related to the family. Review the signals and acknowledge them to approve.", { reason: "related_party_unacknowledged", codes: signals.map((s) => s.code) });
      relatedAck = { codes: signals.map((s) => s.code), note: data.acknowledgeRelatedParty.note, by: user.id, at: at.toISOString() };
    }

    await applyTransition(tx, r, "approved", {
      actor: { type: "user", id: user.id },
      patch: {
        vendorId: vendor.id,
        approvedAmountCents: data.amountCents,
        route: data.route,
        approvalNotes: data.notes ?? null,
        decidedAt: at,
        decidedBy: user.id,
        chargedByStudentSchoolDecided: data.chargedByStudentSchool ?? null,
        duplicateAcknowledgement: duplicateAck,
        relatedPartyAcknowledgement: relatedAck,
        receiptRequired: RECEIPT_ALWAYS_ROUTES.includes(data.route),
        // A reimbursement needs the receipt before payment (the family already paid), so its window starts now.
        receiptDueAt: data.route === "family_reimbursement" ? addMs(at, policy.effectiveReceiptWindowDays * MS.day) : null,
      },
      data: { approvedAmountCents: data.amountCents, route: data.route, duplicateCodes: duplicates.codes, relatedPartyCodes: signals.map((s) => s.code) },
    });
    const { award } = await offerAward(
      sgoOrgId,
      { verificationId: v.id, requestId: r.id, studentMemberId: r.studentMemberId, amountCents: data.amountCents, paymentMethod: ROUTE_AWARD_METHOD[data.route], notes: data.notes ?? null },
      { type: "user", userId: user.id, mode: actor.mode, request: actor.request ?? null },
      tx,
    );
    const [withAward] = await tx.update(schema.purchaseRequests).set({ awardId: award.id, updatedAt: now() }).where(eq(schema.purchaseRequests.id, r.id)).returning();
    await emitEvent({ orgId: sgoOrgId, type: "request.approved", payload: toRequestWebhookPayload(withAward) as unknown as Record<string, unknown>, mode: r.mode }, tx);
    await emailFamily(tx, withAward, "approved");
    await audit(
      {
        actor: staffAuditActor(actor),
        orgId: sgoOrgId,
        action: "request.approve",
        target: { type: "purchase_request", id: r.id },
        metadata: {
          amountCents: data.amountCents,
          requestedCents: r.amountCents,
          route: data.route,
          awardId: award.id,
          chargedByStudentSchool: chargedBySchool,
          chargedByStudentSchoolOverride: data.chargedByStudentSchool ?? null,
          duplicateCodes: duplicates.codes,
          relatedPartyCodes: signals.map((s) => s.code),
          mode: actor.mode,
        },
        request: actor.request ?? null,
      },
      tx,
    );
    return withAward;
  });
}

/**
 * A reviewer declines the request (in review, or waiting on the family). The reason is shown to the family as
 * written. Emits request.declined. Audited as "request.decline".
 */
export async function declineRequest(sgoOrgId: string, requestId: string, input: { reason: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const reason = staffText("reason", REQUEST_LIMITS.declineReason.min, REQUEST_LIMITS.declineReason.max).safeParse(input?.reason);
  if (!reason.success) validationError(reason.error, "Give a reason for declining.", "reason");
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "in_review" && r.status !== "more_info") throw conflict("Only a request in review or waiting on the family can be declined.", { reason: "not_decidable" });
    const at = now();
    const updated = await applyTransition(tx, r, "declined", { actor: { type: "user", id: user.id }, patch: { declineCode: "sgo_declined", declineReason: reason.data, decidedAt: at, decidedBy: user.id }, data: { declineCode: "sgo_declined" } });
    await emitEvent({ orgId: sgoOrgId, type: "request.declined", payload: toRequestWebhookPayload(updated) as unknown as Record<string, unknown>, mode: r.mode }, tx);
    await emailFamily(tx, updated, "declined", { message: reason.data });
    await audit({ actor: staffAuditActor(actor), orgId: sgoOrgId, action: "request.decline", target: { type: "purchase_request", id: r.id }, metadata: { declineCode: "sgo_declined", reason: reason.data, mode: actor.mode }, request: actor.request ?? null }, tx);
    return updated;
  });
}
