/**
 * Read models over purchase-request payments: the SGO's payments ledger and per-student totals, the auditor export by
 * payment route (01-rules.md F16: the annual audit covers how scholarship money is paid), the counts for the SGO's
 * home page, the SGO's fee statement, and a platform-admin overview. Everything an SGO reads is filtered by its
 * organization AND the actor's mode. Sandbox payments are labelled simulated wherever they appear.
 */
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lt, lte, or, sum, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { DisbursementStatus, Mode, PaymentRoute, PurchaseRequestStatus } from "@/db/schema";
import { DISBURSEMENT_STATUSES, PAYMENT_ROUTES } from "@/db/schema";
import { centralDateString, now } from "@/lib/clock";
import { toCsv } from "@/lib/csv";
import { badRequest, forbidden, invalid } from "@/lib/errors";
import { formatUsd } from "@/lib/money";
import { audit } from "@/server/audit";
import { assertPlatformAdmin, type User } from "@/server/auth";
import { endOfCentralDay } from "@/server/consents";
import { listFeesForDisbursements, type FeeLedgerRow } from "@/server/fees";
import { refundDueCents, requireSgoStaff, type RequestSgoActor } from "@/server/requests";
import { isSafeId, toDisbursementView, type DisbursementView } from "./internal";
import { PAYMENT_VIEW_ROLE, SANDBOX_LABEL } from "./policy";

const ROUTE_RULE: Readonly<Record<PaymentRoute, string>> = Object.freeze({
  family_reimbursement: "Prop. Reg. 1.25F-3(c)(5)(ii): qualified reimbursement to the family",
  school_direct: "Prop. Reg. 1.25F-3(c)(5)(iii): paid directly to the school",
  vendor_direct: "Prop. Reg. 1.25F-3(c)(5)(iv): paid directly to a verified, unrelated vendor",
  wallet_card: "Prop. Reg. 1.25F-1(a)(13), 1.25F-3(c)(5)(v): single-use card, receipt branch of the proposed qualified digital wallet",
});

export const RETURN_INCOME_NOTE =
  "Under the proposed rules, an SGO that receives back a payment in excess of the student's costs or made in error treats the return as income in the year of the return (Prop. Reg. 1.25F-3(c)(4)(iii)(D)).";
export const PROPOSED_RULES_NOTE = "The payment routes are in the proposed regulations (REG-117199-25), which are not final.";

/* ------------------------------------------------------------------------------------------ ledger */

export interface PaymentLedgerItem extends DisbursementView {
  requestStatus: PurchaseRequestStatus;
  studentName: string;
  vendorName: string;
  category: string;
  feeRows: Array<{ kind: FeeLedgerRow["kind"]; amountCents: number; status: FeeLedgerRow["status"] }>;
}

export interface PaymentLedgerPage {
  items: PaymentLedgerItem[];
  nextCursor: string | null;
}

const ledgerSchema = z.strictObject({
  status: z.enum(DISBURSEMENT_STATUSES as [DisbursementStatus, ...DisbursementStatus[]]).optional(),
  route: z.enum(PAYMENT_ROUTES as [PaymentRoute, ...PaymentRoute[]]).optional(),
  from: z.date().optional(),
  to: z.date().optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).nullish(),
});

/**
 * The SGO's payments, newest first: every attempt with its route, method, provider (sandbox ones labelled simulated),
 * amounts, every fee and the request's status. Any staff member.
 */
export async function listPayments(sgoOrgId: string, params: z.input<typeof ledgerSchema>, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<PaymentLedgerPage> {
  const parsed = ledgerSchema.safeParse(params ?? {});
  if (!parsed.success) throw invalid("Check the payment filters.", { fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join(".") || "params", i.message])) });
  const p = parsed.data;
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, PAYMENT_VIEW_ROLE);
  const d = schema.disbursements;
  const where: SQL[] = [eq(d.sgoOrgId, sgoOrgId), eq(d.mode, actor.mode)];
  if (p.status) where.push(eq(d.status, p.status));
  if (p.route) where.push(eq(d.route, p.route));
  if (p.from) where.push(gte(d.createdAt, p.from));
  if (p.to) where.push(lt(d.createdAt, p.to));
  if (p.cursor) {
    if (!isSafeId(p.cursor)) throw badRequest("Unknown cursor.");
    const [c] = await db.select({ id: d.id, createdAt: d.createdAt }).from(d).where(and(eq(d.id, p.cursor), eq(d.sgoOrgId, sgoOrgId), eq(d.mode, actor.mode))).limit(1);
    if (!c) throw badRequest("Unknown cursor.");
    where.push(or(lt(d.createdAt, c.createdAt), and(eq(d.createdAt, c.createdAt), lt(d.id, c.id))) as SQL);
  }
  const rows = await db
    .select({ d, requestStatus: schema.purchaseRequests.status, category: schema.purchaseRequests.category, vendorName: schema.vendors.name, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(d)
    .innerJoin(schema.purchaseRequests, eq(schema.purchaseRequests.id, d.requestId))
    .innerJoin(schema.vendors, eq(schema.vendors.id, d.vendorId))
    .innerJoin(schema.householdMembers, eq(schema.householdMembers.id, schema.purchaseRequests.studentMemberId))
    .where(and(...where))
    .orderBy(desc(d.createdAt), desc(d.id))
    .limit(p.limit + 1);
  const page = rows.slice(0, p.limit);
  const fees = await listFeesForDisbursements(page.map((x) => x.d.id), db);
  const items = page.map((x) => ({
    ...toDisbursementView(x.d),
    requestStatus: x.requestStatus,
    studentName: `${x.firstName} ${x.lastName}`,
    vendorName: x.vendorName,
    category: x.category,
    feeRows: fees.filter((f) => f.disbursementId === x.d.id).map((f) => ({ kind: f.kind, amountCents: f.amountCents, status: f.status })),
  }));
  return { items, nextCursor: rows.length > p.limit ? page[page.length - 1]!.d.id : null };
}

/* ---------------------------------------------------------------------------------- student totals */

export interface StudentTotals {
  studentMemberId: string;
  studentName: string;
  requestCount: number;
  /** Everything families sent to this SGO for the student (not drafts). */
  requestedCents: number;
  /** Approvals that stand (approved, paid, or closed after payment). */
  approvedCents: number;
  paidCents: number;
  receiptedCents: number;
  refundDueCents: number;
  refundedCents: number;
}

/** Per student: requested, approved, paid, receipted, refund due and refunded, in this organization and mode. Any staff member. */
export async function studentTotals(sgoOrgId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<StudentTotals[]> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, PAYMENT_VIEW_ROLE);
  const r = schema.purchaseRequests;
  const rows = await db
    .select({ r, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(r)
    .innerJoin(schema.householdMembers, eq(schema.householdMembers.id, r.studentMemberId))
    .where(and(eq(r.sgoOrgId, sgoOrgId), eq(r.mode, actor.mode), isNotNull(r.submittedAt)));
  const byStudent = new Map<string, StudentTotals>();
  for (const { r: row, firstName, lastName } of rows) {
    const t = byStudent.get(row.studentMemberId) ?? { studentMemberId: row.studentMemberId, studentName: `${firstName} ${lastName}`, requestCount: 0, requestedCents: 0, approvedCents: 0, paidCents: 0, receiptedCents: 0, refundDueCents: 0, refundedCents: 0 };
    t.requestCount++;
    t.requestedCents += row.amountCents;
    const approvalStands = row.status === "approved" || row.status === "paid" || (row.status === "closed" && row.closeReason === "completed");
    if (approvalStands) t.approvedCents += row.approvedAmountCents ?? 0;
    t.paidCents += row.paidAmountCents ?? 0;
    t.receiptedCents += row.receiptAcceptedCents;
    t.refundDueCents += refundDueCents(row);
    t.refundedCents += row.excessReturnedCents;
    byStudent.set(row.studentMemberId, t);
  }
  return [...byStudent.values()].sort((a, b) => a.studentName.localeCompare(b.studentName) || a.studentMemberId.localeCompare(b.studentMemberId));
}

/* ---------------------------------------------------------------------------------- auditor export */

export const PAYMENTS_EXPORT_COLUMNS = [
  "row_type",
  "route",
  "route_rule",
  "method",
  "provider",
  "simulated",
  "request_id",
  "award_id",
  "disbursement_id",
  "refund_id",
  "student_member_id",
  "student_name",
  "vendor_id",
  "vendor_name",
  "vendor_platform_status",
  "sgo_vendor_approval",
  "vendor_accepted_refund_terms",
  "category",
  "approved_cents",
  "amount_cents",
  "amount_usd",
  "date",
  "year",
  "external_reference",
  "receipt_required",
  "receipt_accepted_cents",
  "refund_due_cents",
  "sgo_fee_cents",
  "vendor_fee_cents",
  "family_fee_cents",
  "duplicate_check",
  "note",
] as const;

const exportSchema = z.strictObject({
  from: z.iso.date({ error: "Enter the first day as YYYY-MM-DD." }),
  to: z.iso.date({ error: "Enter the last day as YYYY-MM-DD." }),
});

export interface PaymentsExport {
  filename: string;
  csv: string;
  rowCount: number;
  totalsByRoute: Record<PaymentRoute, { payments: number; paidCents: number; refunds: number; refundedCents: number }>;
  notes: string[];
}

function startOfCentralDay(isoDay: string): Date {
  const [y, m, d] = isoDay.split("-").map(Number);
  const prev = new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
  return endOfCentralDay(prev);
}

/**
 * The auditor's CSV of payments and returns for a period (US Central days, inclusive), grouped by payment route
 * (F16): every settled payment (date = settlement) and every return received (date = the day received, with the
 * note that a return is income in the year of the return, F10). Safe against spreadsheet formula injection
 * (src/lib/csv). Any staff member; audited as "request_payments.export".
 */
export async function exportPaymentsCsv(sgoOrgId: string, period: { from: string; to: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<PaymentsExport> {
  const parsed = exportSchema.safeParse(period);
  if (!parsed.success) throw invalid("Give the period as two dates.", { fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join(".") || "period", i.message])) });
  const { from, to } = parsed.data;
  if (from > to) throw invalid("The period must end on or after it starts.", { fields: { to: "Before the start." } });
  const start = startOfCentralDay(from);
  const end = endOfCentralDay(to);
  const db = dbOrTx ?? (await getDb());
  const user = await requireSgoStaff(db, sgoOrgId, actor, PAYMENT_VIEW_ROLE);
  const d = schema.disbursements;
  const r = schema.purchaseRequests;
  const payments = await db
    .select({ d, r, vendor: schema.vendors, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName, approval: schema.sgoVendorApprovals.status })
    .from(d)
    .innerJoin(r, eq(r.id, d.requestId))
    .innerJoin(schema.vendors, eq(schema.vendors.id, d.vendorId))
    .innerJoin(schema.householdMembers, eq(schema.householdMembers.id, r.studentMemberId))
    .leftJoin(schema.sgoVendorApprovals, and(eq(schema.sgoVendorApprovals.vendorId, d.vendorId), eq(schema.sgoVendorApprovals.sgoOrgId, sgoOrgId)))
    .where(and(eq(d.sgoOrgId, sgoOrgId), eq(d.mode, actor.mode), eq(d.status, "settled"), gte(d.settledAt, start), lt(d.settledAt, end)));
  const refunds = await db
    .select({ f: schema.requestRefunds, r, vendor: schema.vendors, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(schema.requestRefunds)
    .innerJoin(r, eq(r.id, schema.requestRefunds.requestId))
    .innerJoin(schema.vendors, eq(schema.vendors.id, r.vendorId))
    .innerJoin(schema.householdMembers, eq(schema.householdMembers.id, r.studentMemberId))
    .where(and(eq(schema.requestRefunds.sgoOrgId, sgoOrgId), eq(schema.requestRefunds.mode, actor.mode), gte(schema.requestRefunds.receivedOn, from), lte(schema.requestRefunds.receivedOn, to)));
  const fees = await listFeesForDisbursements(payments.map((x) => x.d.id), db);
  // Refund terms count for this SGO only when the vendor accepted them in one of this SGO's payment links.
  const acceptedVendorIds = new Set(
    (
      await db
        .select({ vendorId: schema.vendorAcceptances.vendorId })
        .from(schema.vendorAcceptances)
        .where(and(eq(schema.vendorAcceptances.sgoOrgId, sgoOrgId), eq(schema.vendorAcceptances.mode, actor.mode)))
    ).map((x) => x.vendorId),
  );

  const totals = Object.fromEntries(PAYMENT_ROUTES.map((route) => [route, { payments: 0, paidCents: 0, refunds: 0, refundedCents: 0 }])) as PaymentsExport["totalsByRoute"];
  type Row = Record<(typeof PAYMENTS_EXPORT_COLUMNS)[number], unknown> & { _sort: string };
  const out: Row[] = [];
  for (const x of payments) {
    const paid = x.d.settledAmountCents ?? x.d.amountCents;
    totals[x.d.route].payments++;
    totals[x.d.route].paidCents += paid;
    const sgoFee = fees.filter((f) => f.disbursementId === x.d.id && f.kind === "request_sgo_fee").reduce((s, f) => s + f.amountCents, 0);
    const date = centralDateString(x.d.settledAt!);
    out.push({
      _sort: `${x.d.route}|${date}|0|${x.d.id}`,
      row_type: "payment",
      route: x.d.route,
      route_rule: ROUTE_RULE[x.d.route],
      method: x.d.method,
      provider: x.d.provider,
      simulated: x.d.provider === "sandbox" ? "yes" : "no",
      request_id: x.r.id,
      award_id: x.d.awardId,
      disbursement_id: x.d.id,
      refund_id: null,
      student_member_id: x.r.studentMemberId,
      student_name: `${x.firstName} ${x.lastName}`,
      vendor_id: x.vendor.id,
      vendor_name: x.vendor.name,
      vendor_platform_status: x.vendor.status,
      sgo_vendor_approval: x.approval ?? "none",
      vendor_accepted_refund_terms: acceptedVendorIds.has(x.vendor.id) ? "yes" : "no",
      category: x.r.category,
      approved_cents: x.r.approvedAmountCents,
      amount_cents: paid,
      amount_usd: formatUsd(paid, { cents: true }),
      date,
      year: date.slice(0, 4),
      external_reference: x.d.externalReference,
      receipt_required: x.r.receiptRequired ? "yes" : "no",
      receipt_accepted_cents: x.r.receiptAcceptedCents,
      refund_due_cents: refundDueCents(x.r),
      sgo_fee_cents: sgoFee,
      vendor_fee_cents: x.d.vendorFeeCents,
      family_fee_cents: 0,
      duplicate_check: x.d.duplicateCheck ? `${x.d.duplicateCheck.version} ${x.d.duplicateCheck.sha256}` : null,
      note: x.d.provider === "sandbox" ? SANDBOX_LABEL : null,
    });
  }
  for (const x of refunds) {
    const route = x.r.route ?? "vendor_direct";
    totals[route].refunds++;
    totals[route].refundedCents += x.f.amountCents;
    out.push({
      _sort: `${route}|${x.f.receivedOn}|1|${x.f.id}`,
      row_type: "refund_received",
      route,
      route_rule: ROUTE_RULE[route],
      method: null,
      provider: null,
      simulated: x.r.mode === "test" ? "yes" : "no",
      request_id: x.r.id,
      award_id: x.r.awardId,
      disbursement_id: null,
      refund_id: x.f.id,
      student_member_id: x.r.studentMemberId,
      student_name: `${x.firstName} ${x.lastName}`,
      vendor_id: x.vendor.id,
      vendor_name: x.vendor.name,
      vendor_platform_status: x.vendor.status,
      sgo_vendor_approval: null,
      vendor_accepted_refund_terms: acceptedVendorIds.has(x.vendor.id) ? "yes" : "no",
      category: x.r.category,
      approved_cents: x.r.approvedAmountCents,
      amount_cents: x.f.amountCents,
      amount_usd: formatUsd(x.f.amountCents, { cents: true }),
      date: x.f.receivedOn,
      year: x.f.receivedOn.slice(0, 4),
      external_reference: x.f.reference,
      receipt_required: x.r.receiptRequired ? "yes" : "no",
      receipt_accepted_cents: x.r.receiptAcceptedCents,
      refund_due_cents: refundDueCents(x.r),
      sgo_fee_cents: 0,
      vendor_fee_cents: 0,
      family_fee_cents: 0,
      duplicate_check: null,
      note: `Return received in ${x.f.receivedOn.slice(0, 4)}. ${RETURN_INCOME_NOTE}`,
    });
  }
  out.sort((a, b) => a._sort.localeCompare(b._sort));
  const csv = toCsv([...PAYMENTS_EXPORT_COLUMNS], out.map(({ _sort, ...row }) => (void _sort, row)));
  await audit({ actor: { type: "user", id: user.id }, orgId: sgoOrgId, action: "request_payments.export", target: { type: "organization", id: sgoOrgId }, metadata: { from, to, rows: out.length, mode: actor.mode } }, db);
  return {
    filename: `${actor.mode === "test" ? "sandbox-" : ""}request-payments-by-route-${sgoOrgId}-${from}-to-${to}.csv`,
    csv,
    rowCount: out.length,
    totalsByRoute: totals,
    notes: [PROPOSED_RULES_NOTE, RETURN_INCOME_NOTE, ...(actor.mode === "test" ? [SANDBOX_LABEL] : [])],
  };
}

/* ------------------------------------------------------------------------------------- home counts */

export interface SgoRequestCounts {
  awaitingIncomeCheck: number;
  waitingForDecision: number;
  waitingOnFamily: number;
  approvedNotPaid: number;
  waitingForVendor: number;
  paymentsInFlight: number;
  receiptsToReview: number;
  receiptsDue: number;
  receiptsOverdue: number;
  refundsDue: number;
  refundsDueCents: number;
  vendorDisputes: number;
}

/** The counts on the SGO's home page, in the actor's mode. Any staff member. */
export async function sgoRequestCounts(sgoOrgId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<SgoRequestCounts> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, PAYMENT_VIEW_ROLE);
  const r = schema.purchaseRequests;
  const scope = and(eq(r.sgoOrgId, sgoOrgId), eq(r.mode, actor.mode), isNotNull(r.submittedAt));
  const byStatus = await db.select({ status: r.status, n: count() }).from(r).where(scope).groupBy(r.status);
  const n = (s: PurchaseRequestStatus) => Number(byStatus.find((x) => x.status === s)?.n ?? 0);
  const open = await db
    .select({ id: r.id, status: r.status, receiptRequired: r.receiptRequired, receiptAcceptedCents: r.receiptAcceptedCents, receiptDueAt: r.receiptDueAt, excessCents: r.excessCents, excessReturnedCents: r.excessReturnedCents, vendorDisputeAt: r.vendorDisputeAt })
    .from(r)
    .where(and(scope, inArray(r.status, ["approved", "paid"])));
  const at = now().getTime();
  const outstanding = open.filter((x) => x.receiptRequired && x.receiptAcceptedCents === 0 && x.receiptDueAt !== null);
  const d = schema.disbursements;
  const dRows = await db.select({ status: d.status, n: count() }).from(d).where(and(eq(d.sgoOrgId, sgoOrgId), eq(d.mode, actor.mode), inArray(d.status, ["awaiting_vendor", "processing", "issued", "pending"]))).groupBy(d.status);
  const dn = (s: DisbursementStatus) => Number(dRows.find((x) => x.status === s)?.n ?? 0);
  const activeRequestIds = new Set((await db.select({ requestId: d.requestId }).from(d).where(and(eq(d.sgoOrgId, sgoOrgId), eq(d.mode, actor.mode), inArray(d.status, ["pending", "awaiting_vendor", "issued", "processing", "settled"])))).map((x) => x.requestId));
  const [toReview] = await db
    .select({ n: count() })
    .from(schema.requestReceipts)
    .innerJoin(r, eq(r.id, schema.requestReceipts.requestId))
    .where(and(scope, eq(schema.requestReceipts.status, "submitted")));
  const due = open.filter((x) => refundDueCents(x) > 0);
  return {
    awaitingIncomeCheck: n("submitted"),
    waitingForDecision: n("in_review"),
    waitingOnFamily: n("more_info"),
    approvedNotPaid: open.filter((x) => x.status === "approved" && !activeRequestIds.has(x.id)).length,
    waitingForVendor: dn("awaiting_vendor"),
    paymentsInFlight: dn("processing") + dn("issued") + dn("pending"),
    receiptsToReview: Number(toReview?.n ?? 0),
    receiptsDue: outstanding.filter((x) => x.receiptDueAt!.getTime() > at).length,
    receiptsOverdue: outstanding.filter((x) => x.receiptDueAt!.getTime() <= at).length,
    refundsDue: due.length,
    refundsDueCents: due.reduce((s, x) => s + refundDueCents(x), 0),
    vendorDisputes: open.filter((x) => x.status === "approved" && x.vendorDisputeAt !== null).length,
  };
}

/* ----------------------------------------------------------------------------------- fee statement */

export interface RequestFeeStatement {
  orgId: string;
  mode: Mode;
  period: { from: string; to: string };
  /** What the SGO owes the platform (structure sgo_invoiced), from administrative funds, never from an award. */
  owed: { rows: FeeLedgerRow[]; totalCents: number };
  /** Fees vendors chose to pay on instant payouts for this SGO's payments: disclosed, not owed by the SGO. */
  vendorPaid: { rows: FeeLedgerRow[]; totalCents: number };
  csv: string;
  filename: string;
  note: string;
}

/**
 * Every platform fee on this SGO's purchase-request payments in a period (created in [from, to)): what the SGO owes
 * and, disclosed alongside, what vendors chose to pay. A statement only: invoicing is not built. Any staff member.
 */
export async function requestFeeStatement(sgoOrgId: string, period: { from: Date; to: Date }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestFeeStatement> {
  if (!(period?.from instanceof Date) || !(period?.to instanceof Date) || Number.isNaN(period.from.getTime()) || Number.isNaN(period.to.getTime()) || period.from >= period.to) {
    throw invalid("Give the statement period as two dates, the second after the first.", { fields: { period: "Required." } });
  }
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, PAYMENT_VIEW_ROLE);
  const f = schema.feeLedger;
  const rows = await db
    .select({ f })
    .from(f)
    .innerJoin(schema.disbursements, eq(schema.disbursements.id, f.disbursementId))
    .where(and(eq(schema.disbursements.sgoOrgId, sgoOrgId), eq(f.mode, actor.mode), inArray(f.kind, ["request_sgo_fee", "vendor_instant_payout_fee"]), gte(f.createdAt, period.from), lt(f.createdAt, period.to)))
    .orderBy(asc(f.createdAt), asc(f.id));
  const owed = rows.map((x) => x.f).filter((x) => x.kind === "request_sgo_fee" && x.payerOrgId === sgoOrgId);
  const vendorPaid = rows.map((x) => x.f).filter((x) => x.kind === "vendor_instant_payout_fee");
  const live = (list: FeeLedgerRow[]) => list.filter((x) => x.status !== "void" && x.status !== "waived").reduce((s, x) => s + x.amountCents, 0);
  const csv = toCsv(
    ["fee_id", "created_at", "kind", "payer", "status", "disbursement_id", "base_cents", "fee_bps", "amount_cents", "amount_usd", "description"],
    [...owed, ...vendorPaid].map((x) => ({
      fee_id: x.id,
      created_at: x.createdAt.toISOString(),
      kind: x.kind,
      payer: x.kind === "request_sgo_fee" ? "your organization (administrative funds)" : "vendor (chose instant payout)",
      status: x.status,
      disbursement_id: x.disbursementId,
      base_cents: x.baseCents,
      fee_bps: x.feeBps,
      amount_cents: x.amountCents,
      amount_usd: formatUsd(x.amountCents, { cents: true }),
      description: x.description,
    })),
  );
  const fromIso = period.from.toISOString().slice(0, 10);
  const toIso = period.to.toISOString().slice(0, 10);
  return {
    orgId: sgoOrgId,
    mode: actor.mode,
    period: { from: period.from.toISOString(), to: period.to.toISOString() },
    owed: { rows: owed, totalCents: live(owed) },
    vendorPaid: { rows: vendorPaid, totalCents: live(vendorPaid) },
    csv,
    filename: `${actor.mode === "test" ? "sandbox-" : ""}request-fee-statement-${sgoOrgId}-${fromIso}-to-${toIso}.csv`,
    note: "Platform fees on purchase-request payments are owed by your organization from administrative funds and never reduce an award. A vendor fee appears only when the vendor chose the instant payout. Families never pay a fee.",
  };
}

/* ---------------------------------------------------------------------------------- platform admin */

export interface AdminPaymentsOverview {
  mode: Mode;
  requestsByStatus: Partial<Record<PurchaseRequestStatus, number>>;
  disbursements: Array<{ status: DisbursementStatus; method: string; provider: string; count: number; amountCents: number }>;
  fees: Array<{ kind: string; status: string; count: number; amountCents: number }>;
  payLinks: Partial<Record<string, number>>;
  vendorsByStatus: Partial<Record<string, number>>;
  openVendorDisputes: number;
  receiptsOverdue: number;
}

/** Platform admins: purchase requests, payments, fees, payment links and vendors across all SGOs in one mode. */
export async function adminPaymentsOverview(actor: { userId: string }, opts: { mode: Mode }, dbOrTx?: DbOrTx): Promise<AdminPaymentsOverview> {
  const db = dbOrTx ?? (await getDb());
  const [user] = isSafeId(actor?.userId) ? await db.select().from(schema.users).where(eq(schema.users.id, actor.userId)).limit(1) : [];
  if (!user) throw forbidden();
  await assertPlatformAdmin(user as User, db);
  const mode = opts?.mode === "live" ? "live" : "test";
  const r = schema.purchaseRequests;
  const d = schema.disbursements;
  const f = schema.feeLedger;
  const req = await db.select({ status: r.status, n: count() }).from(r).where(eq(r.mode, mode)).groupBy(r.status);
  const dis = await db
    .select({ status: d.status, method: d.method, provider: d.provider, n: count(), total: sum(d.amountCents) })
    .from(d)
    .where(eq(d.mode, mode))
    .groupBy(d.status, d.method, d.provider);
  const fees = await db
    .select({ kind: f.kind, status: f.status, n: count(), total: sum(f.amountCents) })
    .from(f)
    .where(and(eq(f.mode, mode), inArray(f.kind, ["request_sgo_fee", "vendor_instant_payout_fee"])))
    .groupBy(f.kind, f.status);
  const links = await db.select({ status: schema.vendorPayLinks.status, n: count() }).from(schema.vendorPayLinks).where(eq(schema.vendorPayLinks.mode, mode)).groupBy(schema.vendorPayLinks.status);
  const vendors = await db.select({ status: schema.vendors.status, n: count() }).from(schema.vendors).where(eq(schema.vendors.mode, mode)).groupBy(schema.vendors.status);
  const [disputes] = await db.select({ n: count() }).from(r).where(and(eq(r.mode, mode), eq(r.status, "approved"), isNotNull(r.vendorDisputeAt)));
  const [overdue] = await db
    .select({ n: count() })
    .from(r)
    .where(and(eq(r.mode, mode), inArray(r.status, ["approved", "paid"]), eq(r.receiptRequired, true), eq(r.receiptAcceptedCents, 0), lte(r.receiptDueAt, now())));
  return {
    mode,
    requestsByStatus: Object.fromEntries(req.map((x) => [x.status, Number(x.n)])),
    disbursements: dis.map((x) => ({ status: x.status, method: x.method, provider: x.provider, count: Number(x.n), amountCents: Number(x.total ?? 0) })),
    fees: fees.map((x) => ({ kind: x.kind, status: x.status, count: Number(x.n), amountCents: Number(x.total ?? 0) })),
    payLinks: Object.fromEntries(links.map((x) => [x.status, Number(x.n)])),
    vendorsByStatus: Object.fromEntries(vendors.map((x) => [x.status, Number(x.n)])),
    openVendorDisputes: Number(disputes?.n ?? 0),
    receiptsOverdue: Number(overdue?.n ?? 0),
  };
}
