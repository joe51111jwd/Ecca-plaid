/**
 * Stopping payments before they are made, and withdrawing an approval that will not be paid.
 */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { conflict, invalid } from "@/lib/errors";
import { audit } from "@/server/audit";
import { loadSgoRequest, PAYMENT_TEXT_LIMITS, recordRequestEvent, requireSgoStaff, withdrawRequestApproval, type RequestRow, type RequestSgoActor } from "@/server/requests";
import { charLength, hasUnsafeChars } from "@/server/vendors";
import { activeDisbursement, endDisbursement, loadSgoDisbursement, settleDisbursement, toDisbursementView, type DisbursementRow, type DisbursementView } from "./internal";
import { DISBURSEMENT_TEXT_LIMITS, PAYMENT_ROLE, PAYMENT_VIEW_ROLE } from "./policy";
import { providerFor, requireDisbursementProvider } from "./provider";

const reasonText = (min: number, max: number) =>
  z
    .string({ error: "Give a reason." })
    .refine((v) => !hasUnsafeChars(v), "The reason contains characters that are not allowed.")
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .refine((v) => charLength(v) >= min, "Give a reason.")
    .refine((v) => charLength(v) <= max, `Keep the reason to ${max} characters.`);

/** Ends one not-yet-made payment (pending, awaiting the vendor, or an unused card) in the caller's transaction. Returns the provider reference of a card to cancel after commit. */
async function cancelInTx(tx: DbOrTx, d: DisbursementRow, reason: string, userId: string, actor: RequestSgoActor): Promise<{ row: DisbursementRow; cardToCancel: string | null }> {
  if (d.status !== "pending" && d.status !== "awaiting_vendor" && d.status !== "issued") {
    throw conflict(d.status === "processing" || d.status === "settled" ? "This payment is already on its way or made; it cannot be canceled here." : `This payment is already ${d.status}.`, { reason: "not_cancelable", status: d.status });
  }
  // A pending payout is one the vendor already accepted; it is being created at the provider outside this transaction
  // (startVendorPayout), and providers have no way to take it back here. Canceling now could leave a payout in flight
  // on a payment recorded as canceled.
  if (d.method === "vendor_payout" && d.status === "pending") {
    throw conflict("The vendor accepted this payment and the payout is being created; it cannot be canceled here.", { reason: "not_cancelable", status: d.status });
  }
  const ended = await endDisbursement(tx, d, "canceled", { reason, userId });
  if (!ended) throw conflict("The payment changed while this was being handled. Try again.", { reason: "concurrent_change" });
  await tx.update(schema.vendorPayLinks).set({ status: "revoked" }).where(and(eq(schema.vendorPayLinks.disbursementId, d.id), eq(schema.vendorPayLinks.status, "sent")));
  await recordRequestEvent(tx, d.requestId, "payment.canceled", { type: "user", id: userId }, { disbursementId: d.id, reason });
  await audit({ actor: { type: "user", id: userId }, orgId: d.sgoOrgId, action: "disbursement.cancel", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, method: d.method, reason, mode: d.mode }, request: actor.request ?? null }, tx);
  return { row: ended, cardToCancel: d.status === "issued" && d.providerRef ? d.providerRef : null };
}

/**
 * The SGO stops a payment that was not made: a link the vendor has not answered (the link stops working), an unused
 * card (canceled at the provider too) or a card still being issued (a payout the vendor accepted cannot be stopped). The request stays approved; another payment can follow. A
 * reviewer or above. Audited as "disbursement.cancel".
 */
export async function cancelDisbursement(sgoOrgId: string, disbursementId: string, input: { reason: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const reason = reasonText(DISBURSEMENT_TEXT_LIMITS.cancelReason.min, DISBURSEMENT_TEXT_LIMITS.cancelReason.max).safeParse(input?.reason);
  if (!reason.success) throw invalid("Give a reason for canceling.", { fields: { reason: reason.error.issues[0]?.message ?? "Required." } });
  const db = dbOrTx ?? (await getDb());
  const { row, cardToCancel } = await db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
    const d = await loadSgoDisbursement(tx, sgoOrgId, actor.mode, disbursementId, { forUpdate: true });
    return cancelInTx(tx, d, reason.data, user.id, actor);
  });
  if (cardToCancel) await providerFor(row.provider).cancelCard(cardToCancel);
  return toDisbursementView(row);
}

/** cancelDisbursement for a single-use card. */
export async function cancelCard(sgoOrgId: string, disbursementId: string, input: { reason: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const db = dbOrTx ?? (await getDb());
  const d = await loadSgoDisbursement(db, sgoOrgId, actor.mode, disbursementId);
  if (d.method !== "wallet_card") throw conflict("This payment is not a card.", { reason: "not_a_card" });
  return cancelDisbursement(sgoOrgId, disbursementId, input, actor, db);
}

/**
 * The SGO withdraws its approval before anything was paid: any payment not yet made is canceled (links stop working,
 * cards are canceled), then the request closes (approval_withdrawn), its award is revoked and the family is told the
 * reason. Refused while a payout is on its way or after a payment was made. A reviewer or above. Audited as
 * "request.withdraw_approval" (and "disbursement.cancel" for each payment stopped).
 */
export async function withdrawApproval(sgoOrgId: string, requestId: string, input: { reason: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RequestRow> {
  const reason = reasonText(PAYMENT_TEXT_LIMITS.withdrawReason.min, PAYMENT_TEXT_LIMITS.withdrawReason.max).safeParse(input?.reason);
  if (!reason.success) throw invalid("Give a reason for withdrawing the approval.", { fields: { reason: reason.error.issues[0]?.message ?? "Required." } });
  const db = dbOrTx ?? (await getDb());
  const { closed, cardToCancel } = await db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "approved") throw conflict("Only an approved request that was not paid can have its approval withdrawn.", { reason: "not_approved", status: r.status });
    let card: string | null = null;
    const active = await activeDisbursement(tx, r.id);
    if (active) {
      const [locked] = await tx.select().from(schema.disbursements).where(eq(schema.disbursements.id, active.id)).limit(1).for("update");
      card = (await cancelInTx(tx, locked ?? active, `approval_withdrawn: ${reason.data}`.slice(0, DISBURSEMENT_TEXT_LIMITS.cancelReason.max), user.id, actor)).cardToCancel;
    }
    const row = await withdrawRequestApproval(tx, r, { reason: reason.data, userId: user.id }, { actor: { type: "user", id: user.id }, auditActor: { type: "user", id: user.id }, request: actor.request ?? null });
    return { closed: row, cardToCancel: card };
  });
  if (cardToCancel) await providerFor("sandbox").cancelCard(cardToCancel);
  return closed;
}

/**
 * Sandbox only: a payout on its way comes back (for example a closed account). The payment ends "returned"; nothing
 * was paid and the request stays approved for another attempt.
 */
export async function simulatePayoutReturn(sgoOrgId: string, disbursementId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
    const d = await loadSgoDisbursement(tx, sgoOrgId, actor.mode, disbursementId, { forUpdate: true });
    if (d.provider !== "sandbox" || d.mode !== "test") throw conflict("Simulated returns exist only for sandbox payouts.", { reason: "not_sandbox" });
    requireDisbursementProvider(d.mode);
    if (d.method !== "vendor_payout" || d.status !== "processing") throw conflict("Only a payout on its way can come back.", { reason: "not_processing", status: d.status });
    const ended = await endDisbursement(tx, d, "returned", { reason: "sandbox_returned" });
    if (!ended) throw conflict("The payment changed while this was being handled. Try again.", { reason: "concurrent_change" });
    await recordRequestEvent(tx, d.requestId, "payment.returned", { type: "user", id: user.id }, { disbursementId: d.id, simulated: true });
    await audit({ actor: { type: "user", id: user.id }, orgId: sgoOrgId, action: "disbursement.return", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, simulated: true, mode: d.mode }, request: actor.request ?? null }, tx);
    return toDisbursementView(ended);
  });
}

/**
 * Sandbox only: a payout on its way arrives now instead of at its simulated settlement time (SANDBOX_PAYOUT_SETTLE_MS),
 * so a demo or a test can show the whole loop without waiting days. It settles exactly as the "disbursement.sync" job
 * would (the request becomes paid, the award paid, fees accrue), recorded as the staff member's action. A reviewer or
 * above. Audited as "disbursement.settle" (by settleDisbursement) and "disbursement.simulate_settle".
 */
export async function simulatePayoutSettle(sgoOrgId: string, disbursementId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
    const d = await loadSgoDisbursement(tx, sgoOrgId, actor.mode, disbursementId, { forUpdate: true });
    if (d.provider !== "sandbox" || d.mode !== "test") throw conflict("Simulated payouts exist only in the sandbox.", { reason: "not_sandbox" });
    requireDisbursementProvider(d.mode);
    if (d.method !== "vendor_payout" || d.status !== "processing") throw conflict("Only a payout on its way can arrive.", { reason: "not_processing", status: d.status });
    const userActor = { type: "user" as const, id: user.id };
    const { disbursement } = await settleDisbursement(tx, d.id, d.amountCents, { actor: userActor, auditActor: userActor, request: actor.request ?? null });
    await audit({ actor: userActor, orgId: sgoOrgId, action: "disbursement.simulate_settle", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, simulated: true, mode: d.mode }, request: actor.request ?? null }, tx);
    return toDisbursementView(disbursement);
  });
}

/** One payment, as its SGO sees it (any staff member). */
export async function getDisbursement(sgoOrgId: string, disbursementId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, PAYMENT_VIEW_ROLE);
  return toDisbursementView(await loadSgoDisbursement(db, sgoOrgId, actor.mode, disbursementId));
}

/** Every payment attempt of one request, oldest first (any staff member). */
export async function listRequestDisbursements(sgoOrgId: string, requestId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView[]> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, PAYMENT_VIEW_ROLE);
  const r = await loadSgoRequest(db, sgoOrgId, actor.mode, requestId);
  const rows = await db
    .select()
    .from(schema.disbursements)
    .where(and(eq(schema.disbursements.requestId, r.id), eq(schema.disbursements.sgoOrgId, sgoOrgId)))
    .orderBy(asc(schema.disbursements.createdAt), asc(schema.disbursements.id));
  return rows.map(toDisbursementView);
}
