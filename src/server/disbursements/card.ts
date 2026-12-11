/**
 * The wallet card (route wallet_card; 01-rules.md F1, F9, the receipt branch of the proposed qualified digital wallet):
 * one single-use card per approved payment, whose cardholder is the SGO and never the family, with a limit of exactly
 * the amount, locked to the vendor's name and website host, and expiring after WALLET_CARD_VALID_DAYS
 * (02-card-issuing.md, "What it means for Passport"). A timely receipt is required on this route.
 *
 * Only the sandbox exists: issuing fails closed for live requests and in production. Card numbers are never stored;
 * revealing one (owner or admin only) fetches it from the provider and is audited every time. simulateCapture and
 * simulateDecline exist only for sandbox cards in test mode.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { CardMerchantLock } from "@/db/schema";
import { addMs, MS, now } from "@/lib/clock";
import { AppError, conflict, invalid } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit } from "@/server/audit";
import { loadSgoRequest, recordRequestEvent, requireSgoStaff, sgoDisplayName, type RequestRow, type RequestSgoActor } from "@/server/requests";
import { normalizeVendorName } from "@/server/vendors";
import { activeDisbursement, endDisbursement, feeTermsNow, loadSgoDisbursement, payableVendor, settleDisbursement, toDisbursementView, type DisbursementRow, type DisbursementView } from "./internal";
import { CARD_REVEAL_ROLE, DISBURSEMENT_TEXT_LIMITS, PAYMENT_ROLE, WALLET_CARD_VALID_DAYS } from "./policy";
import { providerFor, requireDisbursementProvider } from "./provider";

function userCtx(userId: string, actor: RequestSgoActor) {
  return { actor: { type: "user" as const, id: userId }, auditActor: { type: "user" as const, id: userId }, request: actor.request ?? null };
}

/**
 * Issues the single-use card for an approved wallet_card request (a reviewer or above). The payment is written first
 * (pending), the provider is asked after that commits, and the answer is recorded: issued (brand, last four, expiry)
 * or failed. Refused: not approved, another route, a payment already in progress or made, a blocked vendor, an amount
 * above the approval, and anywhere cards are not available. Audited as "disbursement.card_issue".
 */
export async function issueCard(sgoOrgId: string, requestId: string, input: { amountCents?: number } = {}, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const amountInput = input?.amountCents;
  if (amountInput !== undefined && (!Number.isSafeInteger(amountInput) || amountInput <= 0)) throw invalid("Enter the amount in whole cents.", { fields: { amountCents: "Whole cents, more than zero." } });
  const db = dbOrTx ?? (await getDb());
  const { created, request, userId } = await db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "approved" || r.approvedAmountCents === null) throw conflict("Only an approved request can be paid.", { reason: "not_approved", status: r.status });
    if (r.route !== "wallet_card") throw conflict("A single-use card pays a request approved for the wallet card.", { reason: "route_mismatch" });
    const activeProvider = requireDisbursementProvider(r.mode);
    const amount = amountInput ?? r.approvedAmountCents;
    if (amount > r.approvedAmountCents) throw invalid("The card limit cannot be more than the approved amount.", { fields: { amountCents: "More than approved." } });
    if (await activeDisbursement(tx, r.id)) throw conflict("A payment for this request is already in progress or made.", { reason: "payment_exists" });
    const vendor = await payableVendor(tx, sgoOrgId, r);
    const at = now();
    const terms = await feeTermsNow(tx);
    const lock: CardMerchantLock = { name: vendor.name, host: vendor.websiteHost };
    const [row] = await tx
      .insert(schema.disbursements)
      .values({
        id: newId("disbursement"),
        mode: r.mode,
        sgoOrgId,
        requestId: r.id,
        awardId: r.awardId,
        vendorId: vendor.id,
        route: "wallet_card",
        method: "wallet_card",
        status: "pending",
        amountCents: amount,
        provider: activeProvider.name,
        expiresAt: addMs(at, WALLET_CARD_VALID_DAYS * MS.day),
        cardMerchantLock: lock,
        feeStructure: terms.feeStructure,
        sgoFeeBps: terms.sgoFeeBps,
        createdBy: user.id,
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    return { created: row, request: r, userId: user.id };
  });

  const provider = requireDisbursementProvider(request.mode);
  let issued: Awaited<ReturnType<typeof provider.issueCard>> | null = null;
  let failure: string | null = null;
  try {
    issued = await provider.issueCard({ disbursementId: created.id, amountCents: created.amountCents, merchantLock: created.cardMerchantLock!, expiresAt: created.expiresAt!, cardholder: { sgoOrgId, name: await sgoDisplayName(db, sgoOrgId) } });
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  const outcome = await db.transaction(async (tx): Promise<{ view: DisbursementView } | { failedId: string } | { orphanRef: string | null }> => {
    const [d] = await tx.select().from(schema.disbursements).where(eq(schema.disbursements.id, created.id)).limit(1).for("update");
    // Canceled (or failed by the sweep) while the provider was issuing: the card must not stay usable at the provider.
    if (!d || d.status !== "pending") return { orphanRef: issued?.providerRef ?? null };
    if (!issued) {
      await endDisbursement(tx, d, "failed", { reason: "provider_error" });
      await recordRequestEvent(tx, d.requestId, "payment.failed", { type: "user", id: userId }, { disbursementId: d.id, reason: "provider_error" });
      await audit({ actor: { type: "user", id: userId }, orgId: sgoOrgId, action: "disbursement.fail", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, reason: "provider_error", error: failure?.slice(0, 200) ?? null, mode: d.mode }, request: actor.request ?? null }, tx);
      return { failedId: d.id };
    }
    const [updated] = await tx
      .update(schema.disbursements)
      .set({ status: "issued", providerRef: issued.providerRef, providerStatus: "issued", cardBrand: issued.brand, cardLast4: issued.last4, cardExpMonth: issued.expMonth, cardExpYear: issued.expYear, updatedAt: now() })
      .where(and(eq(schema.disbursements.id, d.id), eq(schema.disbursements.status, "pending")))
      .returning();
    await recordRequestEvent(tx, d.requestId, "payment.card_issued", { type: "user", id: userId }, { disbursementId: d.id, last4: issued.last4, limitCents: d.amountCents, simulated: provider.simulated });
    await audit(
      { actor: { type: "user", id: userId }, orgId: sgoOrgId, action: "disbursement.card_issue", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, limitCents: d.amountCents, last4: issued.last4, merchantLock: d.cardMerchantLock, simulated: provider.simulated, mode: d.mode }, request: actor.request ?? null },
      tx,
    );
    return { view: toDisbursementView(updated) };
  });
  if ("orphanRef" in outcome) {
    if (outcome.orphanRef) await provider.cancelCard(outcome.orphanRef);
    throw conflict("The payment changed while the card was being issued. No card was left active.", { reason: "concurrent_change" });
  }
  // Thrown after the failure is committed, so the record of the failed attempt stays.
  if ("failedId" in outcome) throw new AppError("not_available", "The card could not be issued. Nothing was charged; try again later.", { reason: "provider_error", disbursementId: outcome.failedId });
  return outcome.view;
}

export interface RevealedCard {
  disbursementId: string;
  brand: string | null;
  number: string;
  cvc: string;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  limitCents: number;
  merchantLock: CardMerchantLock | null;
  /** The SGO is the cardholder. */
  cardholder: "sgo";
  simulated: boolean;
}

/**
 * The card's number for an SGO owner or admin to enter at the vendor's checkout (reviewers and viewers are refused).
 * Only while the card is issued and unexpired. Every reveal is audited ("disbursement.card_reveal") before the number
 * is returned; the number is never stored.
 */
export async function revealCard(sgoOrgId: string, disbursementId: string, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<RevealedCard> {
  const db = dbOrTx ?? (await getDb());
  const d = await db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, CARD_REVEAL_ROLE);
    const row = await loadSgoDisbursement(tx, sgoOrgId, actor.mode, disbursementId);
    if (row.method !== "wallet_card" || row.status !== "issued" || !row.providerRef) throw conflict("Only an issued, unused card can be shown.", { reason: "card_not_issued", status: row.status });
    if (row.expiresAt && row.expiresAt.getTime() <= now().getTime()) throw conflict("This card has expired.", { reason: "card_expired" });
    await audit({ actor: { type: "user", id: user.id }, orgId: sgoOrgId, action: "disbursement.card_reveal", target: { type: "disbursement", id: row.id }, metadata: { requestId: row.requestId, last4: row.cardLast4, mode: actor.mode }, request: actor.request ?? null }, tx);
    await recordRequestEvent(tx, row.requestId, "payment.card_revealed", { type: "user", id: user.id }, { disbursementId: row.id });
    return row;
  });
  const secret = await providerFor(d.provider).revealCard(d.providerRef!);
  return {
    disbursementId: d.id,
    brand: d.cardBrand,
    number: secret.number,
    cvc: secret.cvc,
    last4: d.cardLast4,
    expMonth: d.cardExpMonth,
    expYear: d.cardExpYear,
    limitCents: d.amountCents,
    merchantLock: d.cardMerchantLock,
    cardholder: "sgo",
    simulated: d.provider === "sandbox",
  };
}

/** Does a merchant name (as a sandbox charge reports it) match the card's lock? Compared after vendor-name normalization. Pure. */
export function merchantMatches(lock: CardMerchantLock, merchantName: string): boolean {
  const normalized = normalizeVendorName(merchantName);
  if (normalized.length === 0) return false;
  if (normalized === normalizeVendorName(lock.name)) return true;
  const host = merchantName.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  return lock.host !== null && host === lock.host;
}

async function sandboxCard(tx: DbOrTx, sgoOrgId: string, disbursementId: string, actor: RequestSgoActor): Promise<{ d: DisbursementRow; userId: string; request: RequestRow }> {
  const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
  const d = await loadSgoDisbursement(tx, sgoOrgId, actor.mode, disbursementId, { forUpdate: true });
  if (d.provider !== "sandbox" || d.mode !== "test") throw new AppError("forbidden", "Simulated card charges exist only for sandbox cards.");
  requireDisbursementProvider(d.mode);
  if (d.method !== "wallet_card") throw conflict("This payment is not a card.", { reason: "not_a_card" });
  const request = await loadSgoRequest(tx, sgoOrgId, actor.mode, d.requestId, { forUpdate: true });
  return { d, userId: user.id, request };
}

export type CaptureOutcome = { outcome: "captured"; disbursement: DisbursementView; requestStatus: string } | { outcome: "declined"; reason: "over_limit" | "merchant_mismatch" | "card_expired" | "card_not_active"; disbursement: DisbursementView };

async function recordDecline(tx: DbOrTx, d: DisbursementRow, reason: string, userId: string, actor: RequestSgoActor): Promise<DisbursementRow> {
  const [updated] = await tx.update(schema.disbursements).set({ cardDeclines: d.cardDeclines + 1, updatedAt: now() }).where(eq(schema.disbursements.id, d.id)).returning();
  await recordRequestEvent(tx, d.requestId, "payment.card_declined", { type: "user", id: userId }, { disbursementId: d.id, reason });
  await audit({ actor: { type: "user", id: userId }, orgId: d.sgoOrgId, action: "disbursement.card_decline", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, reason, simulated: true, mode: d.mode }, request: actor.request ?? null }, tx);
  return updated ?? d;
}

const captureSchema = z.strictObject({
  amountCents: z.number().int().positive().optional(),
  merchantName: z.string().max(DISBURSEMENT_TEXT_LIMITS.vendorName.max).optional(),
});

/**
 * Sandbox only: the vendor charges the card. Declined (and counted) when it is over the limit, from another merchant
 * than the lock, expired or not active; otherwise the payment settles for the amount charged (no more than the limit),
 * the request becomes paid with a receipt due, and the card is canceled (single use).
 */
export async function simulateCapture(sgoOrgId: string, disbursementId: string, input: { amountCents?: number; merchantName?: string } = {}, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<CaptureOutcome> {
  const parsed = captureSchema.safeParse(input ?? {});
  if (!parsed.success) throw invalid("Check the simulated charge.", { fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join(".") || "input", i.message])) });
  const db = dbOrTx ?? (await getDb());
  const { out, cancelRef } = await db.transaction(async (tx): Promise<{ out: CaptureOutcome; cancelRef: string | null }> => {
    const { d, userId } = await sandboxCard(tx, sgoOrgId, disbursementId, actor);
    const declined = async (reason: "over_limit" | "merchant_mismatch" | "card_expired" | "card_not_active") => ({ out: { outcome: "declined" as const, reason, disbursement: toDisbursementView(await recordDecline(tx, d, reason, userId, actor)) }, cancelRef: null });
    if (d.status !== "issued") return declined("card_not_active");
    if (d.expiresAt && d.expiresAt.getTime() <= now().getTime()) return declined("card_expired");
    const amount = parsed.data.amountCents ?? d.amountCents;
    if (amount > d.amountCents) return declined("over_limit");
    if (parsed.data.merchantName !== undefined && d.cardMerchantLock && !merchantMatches(d.cardMerchantLock, parsed.data.merchantName)) return declined("merchant_mismatch");
    const { disbursement, request } = await settleDisbursement(tx, d.id, amount, userCtx(userId, actor));
    return { out: { outcome: "captured", disbursement: toDisbursementView(disbursement), requestStatus: request?.status ?? "paid" }, cancelRef: d.providerRef };
  });
  // Single use: the card is canceled at the provider once charged.
  if (cancelRef) await providerFor("sandbox").cancelCard(cancelRef);
  return out;
}

/** Sandbox only: a charge on the card is declined (for example by the issuer). Counted and recorded; the card stays usable. */
export async function simulateDecline(sgoOrgId: string, disbursementId: string, input: { reason?: string } = {}, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const reason = (input?.reason ?? "issuer_declined").replace(/\s+/g, " ").trim().slice(0, DISBURSEMENT_TEXT_LIMITS.declineReason.max) || "issuer_declined";
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { d, userId } = await sandboxCard(tx, sgoOrgId, disbursementId, actor);
    if (d.status !== "issued") throw conflict("Only an issued card can be charged.", { reason: "card_not_active" });
    return toDisbursementView(await recordDecline(tx, d, reason, userId, actor));
  });
}
