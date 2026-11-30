/**
 * Talking to the provider outside of a database transaction, and bringing payments up to date with it:
 *  - startVendorPayout: after a vendor accepted, create the payout and schedule its settlement check;
 *  - syncDisbursement ("disbursement.sync"): ask the provider about a payout in flight and settle, fail or keep it;
 *  - sweepDisbursements (recurring "disbursement.sweep"): expire unanswered links and unused cards, retry payments the
 *    provider never answered, and sync payouts in flight.
 * A provider must treat the disbursement id as an idempotency key, so a retried call never pays twice.
 */
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { addMs, MS, now } from "@/lib/clock";
import { audit, SYSTEM_ACTOR } from "@/server/audit";
import { enqueue } from "@/server/jobs";
import { recordRequestEvent, SYSTEM_EVENT_ACTOR, type PaymentContext } from "@/server/requests";
import { endDisbursement, settleDisbursement, type DisbursementRow } from "./internal";
import { providerFor, type DisbursementProvider } from "./provider";

export const DISBURSEMENT_SYNC_JOB = "disbursement.sync";
export const DISBURSEMENT_SWEEP_JOB = "disbursement.sweep";
/** POLICY: a payment the provider never answered is retried (payouts) or failed (cards) after this long. */
export const PENDING_RETRY_AFTER_MS = 10 * MS.minute;
/** POLICY: most payments one sweep handles per kind of work. */
export const SWEEP_BATCH = 200;

export const SYSTEM_PAYMENT_CONTEXT: PaymentContext = { actor: SYSTEM_EVENT_ACTOR, auditActor: SYSTEM_ACTOR, request: null };

async function load(db: DbOrTx, id: string): Promise<DisbursementRow | null> {
  const [row] = await db.select().from(schema.disbursements).where(eq(schema.disbursements.id, id)).limit(1);
  return row ?? null;
}

/** Marks a pending payment failed because the provider refused it. */
async function failPending(db: DbOrTx, id: string, reason: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [d] = await tx.select().from(schema.disbursements).where(eq(schema.disbursements.id, id)).limit(1).for("update");
    if (!d || d.status !== "pending") return;
    await endDisbursement(tx, d, "failed", { reason });
    await recordRequestEvent(tx, d.requestId, "payment.failed", SYSTEM_EVENT_ACTOR, { disbursementId: d.id, reason });
    await audit({ actor: SYSTEM_ACTOR, orgId: d.sgoOrgId, action: "disbursement.fail", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, reason, mode: d.mode } }, tx);
  });
}

/**
 * Creates the payout for a payment the vendor accepted (status pending), then marks it processing and schedules the
 * settlement check at the time the provider expects it to settle. A provider error fails the payment (nothing was
 * paid; the SGO can try again). Safe to call again: anything but a pending vendor payout is left alone.
 */
export async function startVendorPayout(disbursementId: string, payee: { legalName: string }, provider: DisbursementProvider, dbOrTx?: DbOrTx): Promise<DisbursementRow | null> {
  const db = dbOrTx ?? (await getDb());
  const d = await load(db, disbursementId);
  if (!d || d.status !== "pending" || d.method !== "vendor_payout" || !d.payoutSpeed) return d;
  let created: Awaited<ReturnType<DisbursementProvider["createVendorPayout"]>>;
  try {
    created = await provider.createVendorPayout({ disbursementId: d.id, payoutCents: d.amountCents - d.vendorFeeCents, speed: d.payoutSpeed, payee });
  } catch (e) {
    console.error(`[disbursements] payout for ${d.id} failed at the provider: ${e instanceof Error ? e.message : String(e)}`);
    await failPending(db, d.id, "provider_error");
    return load(db, d.id);
  }
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(schema.disbursements).where(eq(schema.disbursements.id, d.id)).limit(1).for("update");
    if (!locked || locked.status !== "pending") return locked ?? null;
    const [updated] = await tx
      .update(schema.disbursements)
      .set({ status: "processing", providerRef: created.providerRef, providerStatus: created.status, updatedAt: now() })
      .where(and(eq(schema.disbursements.id, d.id), eq(schema.disbursements.status, "pending")))
      .returning();
    await enqueue(DISBURSEMENT_SYNC_JOB, { disbursementId: d.id }, { runAt: created.settlesAt, dedupeKey: `${DISBURSEMENT_SYNC_JOB}:${d.id}` }, tx);
    await recordRequestEvent(tx, d.requestId, "payment.processing", SYSTEM_EVENT_ACTOR, { disbursementId: d.id, payoutSpeed: d.payoutSpeed, accountLabel: created.accountLabel, simulated: provider.simulated });
    await audit({ actor: SYSTEM_ACTOR, orgId: d.sgoOrgId, action: "disbursement.payout_create", target: { type: "disbursement", id: d.id }, metadata: { requestId: d.requestId, provider: provider.name, simulated: provider.simulated, payoutCents: d.amountCents - d.vendorFeeCents, mode: d.mode } }, tx);
    return updated ?? null;
  });
}

export type SyncOutcome = "settled" | "already_settled" | "processing" | "failed" | "returned" | "canceled" | "not_applicable";

/**
 * Handler body for "disbursement.sync" { disbursementId }: asks the provider about a payout in flight. Settled → the
 * payment settles (once: a retried job finds it settled and changes nothing). Failed, returned or canceled → the
 * payment ends unpaid. Still processing → left for the next check.
 */
export async function syncDisbursement(disbursementId: string): Promise<SyncOutcome> {
  const db = await getDb();
  const d = await load(db, disbursementId);
  if (!d) return "not_applicable";
  if (d.status === "settled") return "already_settled";
  if (d.status !== "processing" || !d.providerRef || d.provider === "recorded") return "not_applicable";
  const { status } = await providerFor(d.provider).status(d.providerRef);
  if (status === "processing" || status === "issued") return "processing";
  return db.transaction(async (tx): Promise<SyncOutcome> => {
    const [locked] = await tx.select().from(schema.disbursements).where(eq(schema.disbursements.id, d.id)).limit(1).for("update");
    if (!locked) return "not_applicable";
    if (locked.status === "settled") return "already_settled";
    if (locked.status !== "processing") return "not_applicable";
    if (status === "settled") {
      const result = await settleDisbursement(tx, locked.id, locked.amountCents, SYSTEM_PAYMENT_CONTEXT);
      return result.changed ? "settled" : "already_settled";
    }
    await endDisbursement(tx, locked, status, { reason: `provider_${status}` });
    await recordRequestEvent(tx, locked.requestId, `payment.${status}`, SYSTEM_EVENT_ACTOR, { disbursementId: locked.id });
    await audit({ actor: SYSTEM_ACTOR, orgId: locked.sgoOrgId, action: `disbursement.${status === "failed" ? "fail" : status === "returned" ? "return" : "cancel"}`, target: { type: "disbursement", id: locked.id }, metadata: { requestId: locked.requestId, provider: locked.provider, mode: locked.mode } }, tx);
    return status;
  });
}

export interface SweepResult {
  linksExpired: number;
  cardsExpired: number;
  payoutsRetried: number;
  pendingFailed: number;
  synced: number;
}

/**
 * Recurring "disbursement.sweep": cancels payments whose link went unanswered past its expiry (pay_link_expired) and
 * cards never charged before theirs (card_expired, canceled at the provider too); retries payouts the provider never
 * answered and fails cards it never answered; and syncs payouts in flight. Every step re-checks under the row lock.
 */
export async function sweepDisbursements(limit = SWEEP_BATCH): Promise<SweepResult> {
  const db = await getDb();
  const d = schema.disbursements;
  const at = now();
  const result: SweepResult = { linksExpired: 0, cardsExpired: 0, payoutsRetried: 0, pendingFailed: 0, synced: 0 };

  const expiring = await db
    .select({ id: d.id })
    .from(d)
    .where(and(inArray(d.status, ["awaiting_vendor", "issued"]), lte(d.expiresAt, at)))
    .orderBy(asc(d.expiresAt), asc(d.id))
    .limit(limit);
  for (const { id } of expiring) {
    const ended = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(d).where(eq(d.id, id)).limit(1).for("update");
      if (!row || (row.status !== "awaiting_vendor" && row.status !== "issued") || !row.expiresAt || row.expiresAt.getTime() > now().getTime()) return null;
      const reason = row.status === "awaiting_vendor" ? "pay_link_expired" : "card_expired";
      const updated = await endDisbursement(tx, row, "canceled", { reason });
      if (!updated) return null;
      if (row.status === "awaiting_vendor") await tx.update(schema.vendorPayLinks).set({ status: "expired" }).where(and(eq(schema.vendorPayLinks.disbursementId, row.id), eq(schema.vendorPayLinks.status, "sent")));
      await recordRequestEvent(tx, row.requestId, "payment.expired", SYSTEM_EVENT_ACTOR, { disbursementId: row.id, reason });
      await audit({ actor: SYSTEM_ACTOR, orgId: row.sgoOrgId, action: "disbursement.expire", target: { type: "disbursement", id: row.id }, metadata: { requestId: row.requestId, reason, mode: row.mode } }, tx);
      return row;
    });
    if (!ended) continue;
    if (ended.status === "issued" && ended.providerRef) {
      await providerFor(ended.provider).cancelCard(ended.providerRef);
      result.cardsExpired++;
    } else {
      result.linksExpired++;
    }
  }

  const stale = await db
    .select()
    .from(d)
    .where(and(eq(d.status, "pending"), inArray(d.method, ["vendor_payout", "wallet_card"]), lte(d.updatedAt, addMs(at, -PENDING_RETRY_AFTER_MS))))
    .orderBy(asc(d.updatedAt), asc(d.id))
    .limit(limit);
  for (const row of stale) {
    if (row.method === "vendor_payout") {
      const [acceptance] = await db.select({ legalName: schema.vendorAcceptances.legalName }).from(schema.vendorAcceptances).where(eq(schema.vendorAcceptances.disbursementId, row.id)).limit(1);
      if (!acceptance) continue;
      await startVendorPayout(row.id, { legalName: acceptance.legalName }, providerFor(row.provider), db);
      result.payoutsRetried++;
    } else {
      await failPending(db, row.id, "provider_no_answer");
      result.pendingFailed++;
    }
  }

  const inFlight = await db.select({ id: d.id }).from(d).where(eq(d.status, "processing")).orderBy(asc(d.updatedAt), asc(d.id)).limit(limit);
  for (const { id } of inFlight) {
    const outcome = await syncDisbursement(id);
    if (outcome !== "processing" && outcome !== "not_applicable") result.synced++;
  }
  return result;
}
