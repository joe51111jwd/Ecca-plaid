/**
 * Receipts and returned excess for purchase requests.
 *
 *  - A receipt (a file plus the amount it shows) may be submitted by the family or by SGO staff: after payment, or
 *    before it for a reimbursement (the family already paid; 01-rules.md F6 needs a receipt that proves both the
 *    payment and that the expense qualifies before the SGO reimburses).
 *  - A reviewer accepts a receipt for the amount it verifies, or rejects it with a reason. Accepted receipts below
 *    the amount paid leave a refund due (paid minus receipted): anything paid above the student's cost must come back
 *    to the SGO (F7, F8, F10). The family never pays it; the school or vendor returns it.
 *  - recordRefund records money the SGO received back. Under the proposed rules the SGO treats a return as income in
 *    the year of the return (F10); the auditor export carries that note.
 *  - The receipt window is the SGO's receiptWindowDays (default DEFAULT_RECEIPT_WINDOW_DAYS). The sources do not
 *    define "timely"; it is a policy. The recurring "request.receipt_reminders" job emails the family on
 *    RECEIPT_REMINDER_SCHEDULE and marks the receipt overdue when the window ends. Each stage is sent at most once.
 */
import { and, asc, eq, inArray, isNotNull, lt, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { PurchaseRequestStatus } from "@/db/schema";
import { addMs, centralDateString, MS, now } from "@/lib/clock";
import { sha256Hex } from "@/lib/crypto";
import { conflict, invalid, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit, SYSTEM_ACTOR, type AuditActor } from "@/server/audit";
import { emitEvent } from "@/server/events";
import { putObject, validateUpload } from "@/server/storage";
import { charLength, hasUnsafeChars } from "@/server/vendors";
import { emailFamily, familyAuditActor, isSafeId, loadRequestRow, loadSgoRequest, recordRequestEvent, requireFamilyRequest, requireSgoStaff, SYSTEM_EVENT_ACTOR, type RequestEventActor, type RequestFamilyActor, type RequestRow, type RequestSgoActor } from "./internal";
import { excessFor, refundDueCents } from "./amounts";
import { closeIfComplete, receiptCounts, receiptWindowMs, type PaymentContext } from "./payment";
import {
  MAX_RECEIPTS_PER_REQUEST,
  MAX_REQUEST_CENTS,
  PAYMENT_TEXT_LIMITS,
  RECEIPT_ALWAYS_ROUTES,
  RECEIPT_REMINDER_BATCH,
  RECEIPT_REMINDER_SCHEDULE,
  RECEIPT_REMINDER_STAGES,
  RECEIPT_STATUSES,
  REQUEST_DECIDER_ROLE,
} from "./policy";
import { toRequestWebhookPayload } from "./serialize";

export type RequestReceiptRow = typeof schema.requestReceipts.$inferSelect;
export type RequestRefundRow = typeof schema.requestRefunds.$inferSelect;

export const REQUEST_RECEIPT_REMINDERS_JOB = "request.receipt_reminders";

function validationError(error: z.ZodError, message: string, prefix = ""): never {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[`${prefix}${issue.path.join(".")}` || "input"] ??= issue.message;
  throw invalid(message, { fields });
}

const cents = (what: string) =>
  z
    .number({ error: `Enter the ${what} in whole cents.` })
    .int(`Enter the ${what} in whole cents.`)
    .positive(`The ${what} must be more than zero.`)
    .max(MAX_REQUEST_CENTS, `The ${what} is larger than this platform accepts.`);

function staffText(label: string, min: number, max: number) {
  return z
    .string({ error: `Write the ${label}.` })
    .refine((v) => !hasUnsafeChars(v), `The ${label} contains characters that are not allowed.`)
    .transform((v) => v.replace(/\r\n?/g, "\n").trim())
    .refine((v) => charLength(v) >= min, `Write the ${label}.`)
    .refine((v) => charLength(v) <= max, `Keep the ${label} to ${max} characters.`);
}

const isoDay = z.string({ error: "Enter the date as YYYY-MM-DD." }).refine((v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === v;
}, "Enter the date as YYYY-MM-DD.");

/* --------------------------------------------------------------------------------------- submitting */

export interface SubmitReceiptInput {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
  /** The amount the receipt shows, in cents. */
  amountCents: number;
}

export interface ReceiptView {
  id: string;
  documentId: string;
  amountCents: number;
  status: "submitted" | "accepted" | "rejected";
  acceptedAmountCents: number | null;
  rejectReason: string | null;
  submittedBy: "family" | "sgo";
  createdAt: Date;
  decidedAt: Date | null;
}

export function toReceiptView(r: RequestReceiptRow): ReceiptView {
  return {
    id: r.id,
    documentId: r.documentId,
    amountCents: r.amountCents,
    status: r.status,
    acceptedAmountCents: r.acceptedAmountCents,
    rejectReason: r.rejectReason,
    submittedBy: r.submittedByType,
    createdAt: r.createdAt,
    decidedAt: r.decidedAt,
  };
}

export async function listReceipts(db: DbOrTx, requestId: string): Promise<RequestReceiptRow[]> {
  return db.select().from(schema.requestReceipts).where(eq(schema.requestReceipts.requestId, requestId)).orderBy(asc(schema.requestReceipts.createdAt), asc(schema.requestReceipts.id));
}

export async function listRefunds(db: DbOrTx, requestId: string): Promise<RequestRefundRow[]> {
  return db.select().from(schema.requestRefunds).where(eq(schema.requestRefunds.requestId, requestId)).orderBy(asc(schema.requestRefunds.createdAt), asc(schema.requestRefunds.id));
}

const receiptAmountSchema = cents("receipt amount");

function assertReceiptAllowed(r: RequestRow): void {
  if (!RECEIPT_STATUSES.includes(r.status)) throw conflict("A receipt can be added only to an approved or paid request.", { reason: "receipt_not_allowed", status: r.status });
  if (r.status === "approved" && r.route !== "family_reimbursement") throw conflict("Upload the receipt after the payment is made.", { reason: "receipt_before_payment" });
}

/** Stores the file and the receipt row, and announces it. The caller checked access and holds the row lock. */
async function storeReceipt(
  tx: DbOrTx,
  r: RequestRow,
  input: { bytes: Uint8Array; contentType: string; filename: string; amountCents: number; byType: "family" | "sgo"; userId: string },
  actor: RequestEventActor,
  auditActor: AuditActor,
  request: RequestSgoActor["request"],
): Promise<RequestReceiptRow> {
  assertReceiptAllowed(r);
  const existing = await listReceipts(tx, r.id);
  if (existing.length >= MAX_RECEIPTS_PER_REQUEST) throw conflict(`A request can have at most ${MAX_RECEIPTS_PER_REQUEST} receipts.`, { reason: "too_many_receipts" });
  const sha256 = sha256Hex(input.bytes);
  if (existing.length > 0) {
    const docs = await tx.select({ id: schema.requestDocuments.id, sha256: schema.requestDocuments.sha256 }).from(schema.requestDocuments).where(inArray(schema.requestDocuments.id, existing.map((e) => e.documentId)));
    const same = docs.find((d) => d.sha256 === sha256);
    const sameReceipt = same ? existing.find((e) => e.documentId === same.id && e.status !== "rejected") : undefined;
    if (sameReceipt) throw conflict("This receipt file was already submitted.", { reason: "duplicate_receipt" });
  }
  const at = now();
  const object = await putObject({ bytes: input.bytes, contentType: input.contentType, purpose: "request_document", filename: input.filename, orgId: r.sgoOrgId, householdId: r.householdId }, tx);
  const [doc] = await tx
    .insert(schema.requestDocuments)
    .values({
      id: newId("requestDocument"),
      requestId: r.id,
      householdId: r.householdId,
      kind: "receipt",
      objectId: object.id,
      sha256,
      filename: object.filename ?? input.filename,
      contentType: input.contentType,
      size: input.bytes.byteLength,
      uploadedByType: input.byType,
      uploadedByUserId: input.userId,
      createdAt: at,
    })
    .returning();
  const [receipt] = await tx
    .insert(schema.requestReceipts)
    .values({ id: newId("requestReceipt"), requestId: r.id, documentId: doc.id, amountCents: input.amountCents, status: "submitted", submittedByType: input.byType, submittedByUserId: input.userId, createdAt: at })
    .returning();
  const [updated] = await tx
    .update(schema.purchaseRequests)
    .set({ receiptReceivedAt: r.receiptReceivedAt ?? at, updatedAt: at })
    .where(eq(schema.purchaseRequests.id, r.id))
    .returning();
  await recordRequestEvent(tx, r.id, "receipt.submitted", actor, { receiptId: receipt.id, documentId: doc.id, amountCents: input.amountCents, sha256 });
  await emitEvent({ orgId: r.sgoOrgId, type: "request.receipt_submitted", payload: toRequestWebhookPayload(updated) as unknown as Record<string, unknown>, mode: r.mode }, tx);
  await audit({ actor: auditActor, orgId: r.sgoOrgId, action: "request_receipt.submit", target: { type: "request_receipt", id: receipt.id }, metadata: { requestId: r.id, documentId: doc.id, amountCents: input.amountCents, sha256, by: input.byType }, request: request ?? null }, tx);
  return receipt;
}

function parseReceiptInput(input: SubmitReceiptInput): { amountCents: number; contentType: string; filename: string; bytes: Uint8Array } {
  const amount = receiptAmountSchema.safeParse(input?.amountCents);
  if (!amount.success) validationError(amount.error, "Enter the amount the receipt shows.", "amountCents");
  if (!(input.bytes instanceof Uint8Array)) throw invalid("Choose a file.", { fields: { bytes: "Missing file." } });
  const upload = validateUpload({ bytes: input.bytes, contentType: String(input.contentType ?? ""), filename: String(input.filename ?? "") });
  return { amountCents: amount.data, contentType: upload.contentType, filename: upload.filename, bytes: input.bytes };
}

/**
 * The family submits a receipt (PDF or image, checked by its bytes) with the amount it shows. Allowed after payment,
 * or before it on a reimbursement. Any adult of the household. Emits request.receipt_submitted. Audited as
 * "request_receipt.submit".
 */
export async function submitReceipt(requestId: string, input: SubmitReceiptInput, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<ReceiptView> {
  const parsed = parseReceiptInput(input);
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r, user } = await requireFamilyRequest(tx, requestId, actor, "add_documents", { forUpdate: true });
    const receipt = await storeReceipt(tx, r, { ...parsed, byType: "family", userId: user.id }, { type: "family", id: user.id }, familyAuditActor(actor), actor.request);
    return toReceiptView(receipt);
  });
}

/** SGO staff (reviewer or above) add a receipt they received another way. Same rules as the family's. */
export async function submitReceiptForSgo(sgoOrgId: string, requestId: string, input: SubmitReceiptInput, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<ReceiptView> {
  const parsed = parseReceiptInput(input);
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    const receipt = await storeReceipt(tx, r, { ...parsed, byType: "sgo", userId: user.id }, { type: "user", id: user.id }, { type: "user", id: user.id }, actor.request);
    return toReceiptView(receipt);
  });
}

/* ---------------------------------------------------------------------------------------- deciding */

async function loadReceipt(tx: DbOrTx, requestId: string, receiptId: string): Promise<RequestReceiptRow> {
  const rr = schema.requestReceipts;
  const [row] = isSafeId(receiptId) ? await tx.select().from(rr).where(and(eq(rr.id, receiptId), eq(rr.requestId, requestId))).limit(1).for("update") : [];
  if (!row) throw notFound("Receipt");
  return row;
}

function staffCtx(user: { id: string }, actor: RequestSgoActor): PaymentContext {
  return { actor: { type: "user", id: user.id }, auditActor: { type: "user", id: user.id }, request: actor.request ?? null };
}

/**
 * A reviewer accepts a submitted receipt for the amount it verifies (it may be less than claimed). The accepted total
 * grows; once paid, anything paid above the accepted total is a refund due. The request closes when nothing more is
 * needed. Audited as "request_receipt.accept".
 */
export async function acceptReceipt(sgoOrgId: string, requestId: string, receiptId: string, input: { receiptAmountCents: number }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const amount = cents("accepted amount").safeParse(input?.receiptAmountCents);
  if (!amount.success) validationError(amount.error, "Enter the amount the receipt verifies.", "receiptAmountCents");
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (!RECEIPT_STATUSES.includes(r.status)) throw conflict("Receipts can be decided only while the request is approved or paid.", { reason: "receipt_not_allowed", status: r.status });
    const receipt = await loadReceipt(tx, r.id, receiptId);
    if (receipt.status !== "submitted") throw conflict(`This receipt was already ${receipt.status}.`, { reason: "receipt_decided" });
    // Accepting more than the receipt shows would hide money paid above the student's cost (a refund due; F7, F8, F10).
    if (amount.data > receipt.amountCents) throw invalid("The accepted amount cannot be more than the receipt shows.", { fields: { receiptAmountCents: `At most ${receipt.amountCents} cents.` } });
    const at = now();
    await tx.update(schema.requestReceipts).set({ status: "accepted", acceptedAmountCents: amount.data, decidedBy: user.id, decidedAt: at }).where(eq(schema.requestReceipts.id, receipt.id));
    const accepted = r.receiptAcceptedCents + amount.data;
    const [updated] = await tx
      .update(schema.purchaseRequests)
      .set({ receiptAcceptedCents: accepted, receiptAcceptedAt: at, excessCents: excessFor(r.paidAmountCents, accepted), updatedAt: at })
      .where(eq(schema.purchaseRequests.id, r.id))
      .returning();
    await recordRequestEvent(tx, r.id, "receipt.accepted", { type: "user", id: user.id }, { receiptId: receipt.id, acceptedAmountCents: amount.data, claimedAmountCents: receipt.amountCents, refundDueCents: refundDueCents(updated) });
    await audit(
      {
        actor: { type: "user", id: user.id },
        orgId: sgoOrgId,
        action: "request_receipt.accept",
        target: { type: "request_receipt", id: receipt.id },
        metadata: { requestId: r.id, acceptedAmountCents: amount.data, claimedAmountCents: receipt.amountCents, paidAmountCents: r.paidAmountCents, refundDueCents: refundDueCents(updated), mode: actor.mode },
        request: actor.request ?? null,
      },
      tx,
    );
    return closeIfComplete(tx, updated, staffCtx(user, actor));
  });
}

/** A reviewer rejects a submitted receipt with a reason; the family is emailed the reason and may upload another. */
export async function rejectReceipt(sgoOrgId: string, requestId: string, receiptId: string, input: { reason: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const reason = staffText("reason", PAYMENT_TEXT_LIMITS.receiptRejectReason.min, PAYMENT_TEXT_LIMITS.receiptRejectReason.max).safeParse(input?.reason);
  if (!reason.success) validationError(reason.error, "Say why the receipt is not accepted.", "reason");
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (!RECEIPT_STATUSES.includes(r.status)) throw conflict("Receipts can be decided only while the request is approved or paid.", { reason: "receipt_not_allowed", status: r.status });
    const receipt = await loadReceipt(tx, r.id, receiptId);
    if (receipt.status !== "submitted") throw conflict(`This receipt was already ${receipt.status}.`, { reason: "receipt_decided" });
    const at = now();
    await tx.update(schema.requestReceipts).set({ status: "rejected", rejectReason: reason.data, decidedBy: user.id, decidedAt: at }).where(eq(schema.requestReceipts.id, receipt.id));
    const [updated] = await tx.update(schema.purchaseRequests).set({ updatedAt: at }).where(eq(schema.purchaseRequests.id, r.id)).returning();
    await recordRequestEvent(tx, r.id, "receipt.rejected", { type: "user", id: user.id }, { receiptId: receipt.id });
    await emailFamily(tx, updated, "receipt_rejected", { message: reason.data });
    await audit({ actor: { type: "user", id: user.id }, orgId: sgoOrgId, action: "request_receipt.reject", target: { type: "request_receipt", id: receipt.id }, metadata: { requestId: r.id, reason: reason.data, mode: actor.mode }, request: actor.request ?? null }, tx);
    return updated;
  });
}

/**
 * The SGO asks for a receipt on a direct route (school_direct, vendor_direct), where the invoice plus the vendor's
 * acceptance or the SGO's pre-approval is otherwise enough. Allowed while approved or paid; asking after payment
 * starts the receipt window now. Asking again changes nothing. Audited as "request.require_receipt".
 */
export async function requireReceipt(sgoOrgId: string, requestId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "approved" && r.status !== "paid") throw conflict("A receipt can be asked for only while the request is approved or paid.", { reason: "receipt_not_allowed", status: r.status });
    if (r.receiptRequired) return r;
    const at = now();
    const due = r.status === "paid" && r.receiptAcceptedCents === 0 ? addMs(at, await receiptWindowMs(tx, sgoOrgId)) : r.receiptDueAt;
    const [updated] = await tx.update(schema.purchaseRequests).set({ receiptRequired: true, receiptDueAt: due, updatedAt: at }).where(eq(schema.purchaseRequests.id, r.id)).returning();
    await recordRequestEvent(tx, r.id, "receipt.required", { type: "user", id: user.id }, { receiptDueAt: due?.toISOString() ?? null });
    await audit({ actor: { type: "user", id: user.id }, orgId: sgoOrgId, action: "request.require_receipt", target: { type: "purchase_request", id: r.id }, metadata: { route: r.route, mode: actor.mode }, request: actor.request ?? null }, tx);
    return updated;
  });
}

/* ------------------------------------------------------------------------------------------ refunds */

const refundSchema = z.strictObject({
  amountCents: cents("amount returned"),
  reference: staffText("reference", PAYMENT_TEXT_LIMITS.refundReference.min, PAYMENT_TEXT_LIMITS.refundReference.max),
  receivedOn: isoDay,
});

/**
 * Records money returned to the SGO for this request (no more than the refund due). When nothing is left to return
 * and any required receipt was accepted, the request closes. Under the proposed rules the SGO treats the return as
 * income in the year of the return (F10); the export says so. Audited as "request.refund_received".
 */
export async function recordRefund(sgoOrgId: string, requestId: string, input: { amountCents: number; reference: string; receivedOn: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const parsed = refundSchema.safeParse(input);
  if (!parsed.success) validationError(parsed.error, "Check the returned payment.");
  const data = parsed.data;
  if (data.receivedOn > centralDateString(now())) throw invalid("The date received cannot be in the future.", { fields: { receivedOn: "In the future." } });
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, REQUEST_DECIDER_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "paid") throw conflict("A returned payment can be recorded only for a paid request.", { reason: "not_paid", status: r.status });
    const due = refundDueCents(r);
    if (due === 0) throw conflict("Nothing is due back on this request.", { reason: "nothing_due" });
    if (data.amountCents > due) throw invalid("The amount returned is more than what is due back.", { fields: { amountCents: `At most ${due} cents.` } });
    const [refund] = await tx
      .insert(schema.requestRefunds)
      .values({ id: newId("requestRefund"), requestId: r.id, sgoOrgId, mode: r.mode, amountCents: data.amountCents, reference: data.reference, receivedOn: data.receivedOn, recordedBy: user.id, createdAt: now() })
      .returning();
    const [updated] = await tx
      .update(schema.purchaseRequests)
      .set({ excessReturnedCents: r.excessReturnedCents + data.amountCents, updatedAt: now() })
      .where(eq(schema.purchaseRequests.id, r.id))
      .returning();
    await recordRequestEvent(tx, r.id, "refund.received", { type: "user", id: user.id }, { refundId: refund.id, amountCents: data.amountCents, receivedOn: data.receivedOn, refundDueCents: refundDueCents(updated) });
    await audit(
      {
        actor: { type: "user", id: user.id },
        orgId: sgoOrgId,
        action: "request.refund_received",
        target: { type: "purchase_request", id: r.id },
        metadata: { refundId: refund.id, amountCents: data.amountCents, receivedOn: data.receivedOn, reference: data.reference, refundDueCents: refundDueCents(updated), mode: actor.mode },
        request: actor.request ?? null,
      },
      tx,
    );
    return closeIfComplete(tx, updated, staffCtx(user, actor));
  });
}

/* ---------------------------------------------------------------------------------------- reminders */

/** Which reminder stage is due at `at` for a receipt due at `dueAt` (0 none, 1 first, 2 final, 3 overdue). Pure. */
export function receiptReminderStageDue(dueAt: Date, at: Date): number {
  const t = at.getTime();
  if (t >= dueAt.getTime()) return RECEIPT_REMINDER_STAGES.overdue;
  if (t >= dueAt.getTime() - RECEIPT_REMINDER_SCHEDULE.finalDaysBefore * MS.day) return RECEIPT_REMINDER_STAGES.final;
  if (t >= dueAt.getTime() - RECEIPT_REMINDER_SCHEDULE.firstDaysBefore * MS.day) return RECEIPT_REMINDER_STAGES.first;
  return RECEIPT_REMINDER_STAGES.none;
}

/**
 * Recurring "request.receipt_reminders": for each request that still waits for a required receipt (none accepted, none
 * under review), emails the family the latest reminder stage that is due and not yet sent, and when the window has
 * ended marks the receipt overdue (once). A stage moves forward only, under the row lock and a compare-and-set, so a
 * retried or concurrent run never sends the same stage twice. Returns how many reminders and overdue marks it made.
 */
export async function sendReceiptReminders(limit = RECEIPT_REMINDER_BATCH): Promise<{ reminders: number; overdue: number }> {
  const db = await getDb();
  const r = schema.purchaseRequests;
  const at = now();
  const horizon = addMs(at, RECEIPT_REMINDER_SCHEDULE.firstDaysBefore * MS.day);
  const waiting: PurchaseRequestStatus[] = ["approved", "paid"];
  const candidates = await db
    .select({ id: r.id })
    .from(r)
    .where(and(inArray(r.status, waiting), eq(r.receiptRequired, true), eq(r.receiptAcceptedCents, 0), isNotNull(r.receiptDueAt), lte(r.receiptDueAt, horizon), lt(r.receiptReminderStage, RECEIPT_REMINDER_STAGES.overdue)))
    .orderBy(asc(r.receiptDueAt), asc(r.id))
    .limit(limit);
  let reminders = 0;
  let overdue = 0;
  for (const { id } of candidates) {
    const outcome = await db.transaction(async (tx) => {
      const row = await loadRequestRow(tx, id, { forUpdate: true });
      if (!row || !waiting.includes(row.status) || !row.receiptRequired || row.receiptAcceptedCents > 0 || !row.receiptDueAt) return null;
      if ((await receiptCounts(tx, row.id)).submitted > 0) return null;
      const stage = receiptReminderStageDue(row.receiptDueAt, now());
      if (stage <= row.receiptReminderStage) return null;
      const isOverdue = stage === RECEIPT_REMINDER_STAGES.overdue;
      const [updated] = await tx
        .update(schema.purchaseRequests)
        .set({ receiptReminderStage: stage, receiptReminderSentAt: now(), ...(isOverdue ? { receiptOverdueAt: row.receiptOverdueAt ?? now() } : {}), updatedAt: now() })
        .where(and(eq(schema.purchaseRequests.id, row.id), eq(schema.purchaseRequests.receiptReminderStage, row.receiptReminderStage)))
        .returning();
      if (!updated) return null;
      await emailFamily(tx, updated, isOverdue ? "receipt_overdue" : "receipt_reminder");
      await recordRequestEvent(tx, row.id, isOverdue ? "receipt.overdue" : "receipt.reminder", SYSTEM_EVENT_ACTOR, { stage, receiptDueAt: row.receiptDueAt.toISOString() });
      if (isOverdue) await audit({ actor: SYSTEM_ACTOR, orgId: row.sgoOrgId, action: "request.receipt_overdue", target: { type: "purchase_request", id: row.id }, metadata: { receiptDueAt: row.receiptDueAt.toISOString(), route: row.route, mode: row.mode } }, tx);
      return isOverdue ? "overdue" : "reminder";
    });
    if (outcome === "overdue") overdue++;
    else if (outcome === "reminder") reminders++;
  }
  return { reminders, overdue };
}

/** Receipt facts for a request, as the read models show them. Pure. */
export function receiptStateOf(row: RequestRow, at: Date): { required: boolean; acceptedCents: number; dueAt: Date | null; overdue: boolean; refundDueCents: number } {
  const outstanding = (row.status === "approved" || row.status === "paid") && row.receiptRequired && row.receiptAcceptedCents === 0;
  return {
    required: row.receiptRequired || (row.route !== null && RECEIPT_ALWAYS_ROUTES.includes(row.route)),
    acceptedCents: row.receiptAcceptedCents,
    dueAt: row.receiptDueAt,
    overdue: outstanding && row.receiptDueAt !== null && row.receiptDueAt.getTime() <= at.getTime(),
    refundDueCents: refundDueCents(row),
  };
}
