/**
 * The request side of paying: what happens to a purchase request when a payment for it settles, when it is complete,
 * and when the SGO withdraws its approval. src/server/disbursements calls these inside its own transactions; this is
 * the only place an approved request becomes paid or closed. The platform holds no money: "paid" means the SGO recorded
 * a payment from its own bank, or a sandbox card or payout was simulated.
 */
import { and, eq } from "drizzle-orm";
import { schema, type DbOrTx } from "@/db/client";
import type { RequestReceiptStatus, VendorDisputeCode } from "@/db/schema";
import { addMs, MS, now } from "@/lib/clock";
import { conflict, notFound } from "@/lib/errors";
import { audit, type AuditActor, type AuditRequestInfo } from "@/server/audit";
import { setRequestAwardStatus } from "@/server/awards";
import { emitEvent } from "@/server/events";
import { getSgoRequestPolicy } from "@/server/sgos";
import { applyTransition, emailFamily, loadRequestRow, recordRequestEvent, type RequestEventActor, type RequestRow } from "./internal";
import { excessFor, isPaymentComplete } from "./amounts";
import { RECEIPT_ALWAYS_ROUTES } from "./policy";
import { toRequestWebhookPayload } from "./serialize";

export interface PaymentContext {
  /** Who caused it, for the request timeline. */
  actor: RequestEventActor;
  /** Who caused it, for the audit log. */
  auditActor: AuditActor;
  request?: AuditRequestInfo | null;
}

export async function receiptWindowMs(db: DbOrTx, sgoOrgId: string): Promise<number> {
  return (await getSgoRequestPolicy(sgoOrgId, db)).effectiveReceiptWindowDays * MS.day;
}

/** Counts of a request's receipts by status. */
export async function receiptCounts(db: DbOrTx, requestId: string): Promise<Record<RequestReceiptStatus, number>> {
  const rows = await db.select({ status: schema.requestReceipts.status }).from(schema.requestReceipts).where(eq(schema.requestReceipts.requestId, requestId));
  const out: Record<RequestReceiptStatus, number> = { submitted: 0, accepted: 0, rejected: 0 };
  for (const r of rows) out[r.status]++;
  return out;
}

/**
 * Closes a paid request when it is complete (isPaymentComplete); otherwise returns it unchanged. Emits request.closed
 * and is audited as "request.close". The caller holds the row lock.
 */
export async function closeIfComplete(tx: DbOrTx, r: RequestRow, ctx: PaymentContext): Promise<RequestRow> {
  if (!isPaymentComplete(r)) return r;
  const updated = await applyTransition(tx, r, "closed", { actor: ctx.actor, patch: { closedAt: now(), closeReason: "completed" }, data: { reason: "completed" } });
  await emitEvent({ orgId: r.sgoOrgId, type: "request.closed", payload: toRequestWebhookPayload(updated) as unknown as Record<string, unknown>, mode: r.mode }, tx);
  await audit({ actor: ctx.auditActor, orgId: r.sgoOrgId, action: "request.close", target: { type: "purchase_request", id: r.id }, metadata: { reason: "completed", mode: r.mode }, request: ctx.request ?? null }, tx);
  return updated;
}

export interface RecordRequestPaymentInput {
  sgoOrgId: string;
  requestId: string;
  disbursementId: string;
  paidAmountCents: number;
}

/**
 * A payment for an approved request settled: the request becomes paid (with the amount and time), the award becomes
 * paid, request.paid is emitted and the family is emailed. A receipt becomes due (receipt window from now) when the
 * route always needs one (reimbursement, wallet card) or the SGO asked for one, unless one was already accepted. When
 * receipts were accepted before payment (a reimbursement), anything paid above them is excess. Then the request
 * closes if nothing more is needed. Refuses a request that is not approved, or an amount above the approval. Locks the
 * request row; call inside the payment's transaction. Audited as "request.paid".
 */
export async function recordRequestPayment(tx: DbOrTx, input: RecordRequestPaymentInput, ctx: PaymentContext): Promise<RequestRow> {
  const r = await loadRequestRow(tx, input.requestId, { forUpdate: true });
  if (!r || r.sgoOrgId !== input.sgoOrgId) throw notFound("Request");
  if (r.status !== "approved") throw conflict("Only an approved request can be paid.", { reason: "not_approved", status: r.status });
  if (!r.route || r.approvedAmountCents === null || !r.awardId) throw conflict("The request has no approval to pay.", { reason: "not_approved" });
  if (!Number.isSafeInteger(input.paidAmountCents) || input.paidAmountCents <= 0) throw conflict("The amount paid must be more than zero.", { reason: "invalid_amount" });
  if (input.paidAmountCents > r.approvedAmountCents) throw conflict("A payment cannot be more than the approved amount.", { reason: "above_approved" });

  const at = now();
  const receiptRequired = r.receiptRequired || RECEIPT_ALWAYS_ROUTES.includes(r.route);
  const receiptDueAt = receiptRequired && r.receiptAcceptedCents === 0 ? (r.receiptDueAt ?? addMs(at, await receiptWindowMs(tx, r.sgoOrgId))) : r.receiptDueAt;
  const paid = await applyTransition(tx, r, "paid", {
    actor: ctx.actor,
    patch: { paidAmountCents: input.paidAmountCents, paidAt: at, receiptRequired, receiptDueAt, excessCents: excessFor(input.paidAmountCents, r.receiptAcceptedCents) },
    data: { disbursementId: input.disbursementId, paidAmountCents: input.paidAmountCents },
  });
  await setRequestAwardStatus(tx, { sgoOrgId: r.sgoOrgId, awardId: r.awardId, requestId: r.id, status: "paid" }, { actor: ctx.auditActor, mode: r.mode, request: ctx.request ?? null });
  await emitEvent({ orgId: r.sgoOrgId, type: "request.paid", payload: toRequestWebhookPayload(paid) as unknown as Record<string, unknown>, mode: r.mode }, tx);
  await emailFamily(tx, paid, "paid");
  await audit(
    {
      actor: ctx.auditActor,
      orgId: r.sgoOrgId,
      action: "request.paid",
      target: { type: "purchase_request", id: r.id },
      metadata: { disbursementId: input.disbursementId, paidAmountCents: input.paidAmountCents, approvedAmountCents: r.approvedAmountCents, route: r.route, receiptRequired, mode: r.mode },
      request: ctx.request ?? null,
    },
    tx,
  );
  return closeIfComplete(tx, paid, ctx);
}

/**
 * The SGO withdraws an approval before any payment: the request closes (reason approval_withdrawn), its award is
 * revoked, request.closed is emitted and the family is told, with the reason. The caller checked the actor, holds the
 * row lock and made sure no payment is in flight or settled. Audited as "request.withdraw_approval".
 */
export async function withdrawRequestApproval(tx: DbOrTx, r: RequestRow, input: { reason: string; userId: string }, ctx: PaymentContext): Promise<RequestRow> {
  if (r.status !== "approved") throw conflict("Only an approved request that was not paid can have its approval withdrawn.", { reason: "not_approved" });
  const closed = await applyTransition(tx, r, "closed", { actor: ctx.actor, patch: { closedAt: now(), closeReason: "approval_withdrawn" }, data: { reason: "approval_withdrawn" } });
  if (r.awardId) await setRequestAwardStatus(tx, { sgoOrgId: r.sgoOrgId, awardId: r.awardId, requestId: r.id, status: "revoked", note: input.reason }, { actor: ctx.auditActor, mode: r.mode, request: ctx.request ?? null });
  await emitEvent({ orgId: r.sgoOrgId, type: "request.closed", payload: toRequestWebhookPayload(closed) as unknown as Record<string, unknown>, mode: r.mode }, tx);
  await emailFamily(tx, closed, "approval_withdrawn", { message: input.reason });
  await audit({ actor: ctx.auditActor, orgId: r.sgoOrgId, action: "request.withdraw_approval", target: { type: "purchase_request", id: r.id }, metadata: { reason: input.reason, awardId: r.awardId, mode: r.mode }, request: ctx.request ?? null }, tx);
  return closed;
}

/**
 * Marks an approved request as disputed by its vendor ("this is not ours", "the amount is wrong") so the SGO looks
 * before paying again. The status does not change. Returns null when the request is no longer approved.
 */
export async function flagVendorDispute(tx: DbOrTx, requestId: string, code: VendorDisputeCode, actor: RequestEventActor): Promise<RequestRow | null> {
  const at = now();
  const [updated] = await tx
    .update(schema.purchaseRequests)
    .set({ vendorDisputeAt: at, vendorDisputeCode: code, updatedAt: at })
    .where(and(eq(schema.purchaseRequests.id, requestId), eq(schema.purchaseRequests.status, "approved")))
    .returning();
  if (updated) await recordRequestEvent(tx, requestId, "vendor.disputed", actor, { code });
  return updated ?? null;
}
