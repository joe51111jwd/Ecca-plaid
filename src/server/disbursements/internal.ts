/**
 * Helpers shared by the files of this module (not part of its public API): loading, the fee terms in force, the
 * view the SGO sees, and settlement, the one place a payment becomes settled.
 */
import { and, eq, inArray } from "drizzle-orm";
import { schema, type DbOrTx } from "@/db/client";
import type { DisbursementStatus, Mode } from "@/db/schema";
import { now } from "@/lib/clock";
import { conflict, notFound } from "@/lib/errors";
import { mulDivRound } from "@/lib/money";
import { audit } from "@/server/audit";
import { accrueDisbursementFees } from "@/server/fees";
import { loadRequestRow, recordRequestEvent, recordRequestPayment, type PaymentContext, type RequestRow } from "@/server/requests";
import { getSetting } from "@/server/settings";
import { getSgoVendorApproval, resolveVendor, type VendorRow } from "@/server/vendors";
import { SANDBOX_LABEL } from "./policy";

export type DisbursementRow = typeof schema.disbursements.$inferSelect;
export type VendorPayLinkRow = typeof schema.vendorPayLinks.$inferSelect;
export type VendorAcceptanceRow = typeof schema.vendorAcceptances.$inferSelect;

/** Statuses that hold the request's one live payment attempt (the unique index enforces it too). */
export const ACTIVE_DISBURSEMENT_STATUSES: readonly DisbursementStatus[] = ["pending", "awaiting_vendor", "issued", "processing", "settled"];

export function isSafeId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 128;
}

export interface FeeTerms {
  feeStructure: "none" | "sgo_invoiced" | "vendor_instant_payout";
  sgoFeeBps: number;
  vendorFeeBps: number;
}

/** The platform fee terms in force now (setting "requests.fees"); recorded on each payment when it is created. */
export async function feeTermsNow(db: DbOrTx): Promise<FeeTerms> {
  const fees = await getSetting("requests.fees", db);
  return {
    feeStructure: fees.active,
    sgoFeeBps: fees.active === "sgo_invoiced" ? fees.sgoFeeBps : 0,
    vendorFeeBps: fees.active === "vendor_instant_payout" ? fees.vendorInstantPayoutBps : 0,
  };
}

/** The instant-payout fee for an amount at a rate, rounded half up to the cent. Pure. */
export function instantPayoutFee(amountCents: number, bps: number): number {
  return mulDivRound(amountCents, bps, 10_000);
}

export async function activeDisbursement(db: DbOrTx, requestId: string): Promise<DisbursementRow | null> {
  const [row] = await db
    .select()
    .from(schema.disbursements)
    .where(and(eq(schema.disbursements.requestId, requestId), inArray(schema.disbursements.status, [...ACTIVE_DISBURSEMENT_STATUSES])))
    .limit(1);
  return row ?? null;
}

/** A payment as its SGO may see it (its own, in the actor's mode); anything else is not found. */
export async function loadSgoDisbursement(db: DbOrTx, sgoOrgId: string, mode: Mode, id: string, opts: { forUpdate?: boolean } = {}): Promise<DisbursementRow> {
  if (!isSafeId(id)) throw notFound("Payment");
  const d = schema.disbursements;
  const q = db
    .select()
    .from(d)
    .where(and(eq(d.id, id), eq(d.sgoOrgId, sgoOrgId), eq(d.mode, mode)))
    .limit(1);
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  if (!row) throw notFound("Payment");
  return row;
}

/** The request's vendor (after merges), refused when the platform or this SGO blocked it. */
export async function payableVendor(db: DbOrTx, sgoOrgId: string, request: RequestRow): Promise<VendorRow> {
  const vendor = await resolveVendor(db, request.vendorId);
  if (!vendor) throw notFound("Vendor");
  const approval = await getSgoVendorApproval(db, sgoOrgId, vendor.id);
  if (vendor.status === "blocked" || approval?.status === "blocked") throw conflict("This vendor is blocked. It cannot be paid.", { reason: "vendor_blocked" });
  return vendor;
}

/* --------------------------------------------------------------------------------------------- view */

export interface DisbursementView {
  id: string;
  requestId: string;
  awardId: string | null;
  mode: Mode;
  route: DisbursementRow["route"];
  method: DisbursementRow["method"];
  status: DisbursementStatus;
  provider: DisbursementRow["provider"];
  /** True for sandbox payments: nothing real happened. */
  simulated: boolean;
  /** What the screen shows next to the payment. */
  label: string;
  amountCents: number;
  settledAmountCents: number | null;
  expiresAt: Date | null;
  card: { brand: string | null; last4: string | null; expMonth: number | null; expYear: number | null; merchantLock: DisbursementRow["cardMerchantLock"]; declines: number; cardholder: "sgo" } | null;
  recorded: { externalReference: string | null; paidOn: string | null; proofDocumentId: string | null } | null;
  payout: { speed: DisbursementRow["payoutSpeed"]; vendorFeeBps: number; vendorFeeCents: number; payoutCents: number } | null;
  /** Every fee, always disclosed to the SGO. The family's fee is always zero. */
  fees: { structure: DisbursementRow["feeStructure"]; sgoFeeBps: number; sgoFeeCents: number; vendorFeeCents: number; familyFeeCents: 0 };
  duplicateCheck: DisbursementRow["duplicateCheck"];
  vendorDispute: { code: DisbursementRow["vendorDisputeCode"]; note: string | null } | null;
  failureReason: string | null;
  cancelReason: string | null;
  createdAt: Date;
  settledAt: Date | null;
  canceledAt: Date | null;
}

export function toDisbursementView(d: DisbursementRow): DisbursementView {
  const simulated = d.provider === "sandbox";
  const isRecorded = d.provider === "recorded";
  return {
    id: d.id,
    requestId: d.requestId,
    awardId: d.awardId,
    mode: d.mode,
    route: d.route,
    method: d.method,
    status: d.status,
    provider: d.provider,
    simulated,
    label: simulated ? SANDBOX_LABEL : "Recorded: paid by your organization from its own bank.",
    amountCents: d.amountCents,
    settledAmountCents: d.settledAmountCents,
    expiresAt: d.expiresAt,
    card: d.method === "wallet_card" ? { brand: d.cardBrand, last4: d.cardLast4, expMonth: d.cardExpMonth, expYear: d.cardExpYear, merchantLock: d.cardMerchantLock, declines: d.cardDeclines, cardholder: "sgo" } : null,
    recorded: isRecorded ? { externalReference: d.externalReference, paidOn: d.paidOn, proofDocumentId: d.proofDocumentId } : null,
    payout: d.method === "vendor_payout" ? { speed: d.payoutSpeed, vendorFeeBps: d.vendorFeeBps, vendorFeeCents: d.vendorFeeCents, payoutCents: d.amountCents - d.vendorFeeCents } : null,
    fees: {
      structure: d.feeStructure,
      sgoFeeBps: d.sgoFeeBps,
      sgoFeeCents: d.feeStructure === "sgo_invoiced" ? mulDivRound(d.settledAmountCents ?? d.amountCents, d.sgoFeeBps, 10_000) : 0,
      vendorFeeCents: d.vendorFeeCents,
      familyFeeCents: 0,
    },
    duplicateCheck: d.duplicateCheck,
    vendorDispute: d.vendorDisputeCode ? { code: d.vendorDisputeCode, note: d.vendorDisputeNote } : null,
    failureReason: d.failureReason,
    cancelReason: d.cancelReason,
    createdAt: d.createdAt,
    settledAt: d.settledAt,
    canceledAt: d.canceledAt,
  };
}

/* ------------------------------------------------------------------------------------------ settling */

export interface SettleResult {
  disbursement: DisbursementRow;
  request: RequestRow | null;
  /** False when it was already settled: nothing was written (a retried job). */
  changed: boolean;
}

/**
 * The one place a payment settles. Idempotent: an already settled payment changes nothing (no second transition,
 * event or fee row). Otherwise, in the caller's transaction: the payment becomes settled, the request becomes paid
 * (requests.recordRequestPayment: award paid, request.paid, the family emailed, closed when nothing more is needed),
 * and any platform fee is accrued to the fee ledger (the SGO's from administrative funds; a vendor's only if it chose
 * the instant payout). Audited as "disbursement.settle".
 */
export async function settleDisbursement(tx: DbOrTx, id: string, settledAmountCents: number, ctx: PaymentContext): Promise<SettleResult> {
  const [d] = await tx.select().from(schema.disbursements).where(eq(schema.disbursements.id, id)).limit(1).for("update");
  if (!d) throw notFound("Payment");
  if (d.status === "settled") return { disbursement: d, request: await loadRequestRow(tx, d.requestId), changed: false };
  if (d.status !== "pending" && d.status !== "issued" && d.status !== "processing") throw conflict(`A payment that is ${d.status.replace("_", " ")} cannot settle.`, { reason: "not_settleable", status: d.status });
  if (!Number.isSafeInteger(settledAmountCents) || settledAmountCents <= 0 || settledAmountCents > d.amountCents) throw conflict("A payment cannot settle for more than its amount.", { reason: "invalid_amount" });
  const at = now();
  const [settled] = await tx
    .update(schema.disbursements)
    .set({ status: "settled", settledAmountCents, settledAt: at, providerStatus: d.provider === "recorded" ? null : "settled", updatedAt: at })
    .where(and(eq(schema.disbursements.id, d.id), eq(schema.disbursements.status, d.status)))
    .returning();
  if (!settled) throw conflict("The payment changed while this was being handled. Try again.", { reason: "concurrent_change" });
  const request = await recordRequestPayment(tx, { sgoOrgId: d.sgoOrgId, requestId: d.requestId, disbursementId: d.id, paidAmountCents: settledAmountCents }, ctx);
  const vendor = await resolveVendor(tx, d.vendorId);
  await accrueDisbursementFees(
    {
      disbursementId: d.id,
      sgoOrgId: d.sgoOrgId,
      vendorPayerOrgId: vendor?.claimedByOrgId ?? null,
      mode: d.mode,
      settledAmountCents,
      feeStructure: d.feeStructure,
      sgoFeeBps: d.sgoFeeBps,
      vendorFeeBps: d.vendorFeeBps,
      vendorFeeCents: d.vendorFeeCents,
    },
    tx,
  );
  await recordRequestEvent(tx, d.requestId, "payment.settled", ctx.actor, { disbursementId: d.id, method: d.method, provider: d.provider, amountCents: settledAmountCents });
  await audit(
    {
      actor: ctx.auditActor,
      orgId: d.sgoOrgId,
      action: "disbursement.settle",
      target: { type: "disbursement", id: d.id },
      metadata: { requestId: d.requestId, method: d.method, provider: d.provider, simulated: d.provider === "sandbox", amountCents: settledAmountCents, feeStructure: d.feeStructure, vendorFeeCents: d.vendorFeeCents, mode: d.mode },
      request: ctx.request ?? null,
    },
    tx,
  );
  return { disbursement: settled, request, changed: true };
}

/** Moves a payment to a final unpaid state (failed, canceled, returned) when it is still in `from`. Returns null if it moved meanwhile. */
export async function endDisbursement(
  tx: DbOrTx,
  d: DisbursementRow,
  to: "failed" | "canceled" | "returned",
  patch: { reason: string; userId?: string | null; vendorDisputeCode?: DisbursementRow["vendorDisputeCode"]; vendorDisputeNote?: string | null },
): Promise<DisbursementRow | null> {
  const at = now();
  const [updated] = await tx
    .update(schema.disbursements)
    .set({
      status: to,
      ...(to === "failed" ? { failureReason: patch.reason } : { cancelReason: patch.reason, canceledAt: at }),
      ...(patch.vendorDisputeCode ? { vendorDisputeCode: patch.vendorDisputeCode, vendorDisputeNote: patch.vendorDisputeNote ?? null } : {}),
      providerStatus: d.provider === "recorded" ? null : to,
      updatedAt: at,
    })
    .where(and(eq(schema.disbursements.id, d.id), eq(schema.disbursements.status, d.status)))
    .returning();
  return updated ?? null;
}
