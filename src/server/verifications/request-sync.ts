import { and, eq, inArray } from "drizzle-orm";
import { schema, type DbOrTx } from "@/db/client";
import type { PurchaseRequestStatus } from "@/db/schema";
import { enqueue } from "@/server/jobs";

/** Job owned by the requests domain: re-reads the verification and moves each waiting purchase request along. */
export const REQUEST_VERIFICATION_UPDATED_JOB = "request.verification_updated";

/** Request states that wait on their verification (the requests service decides what a change means). */
const WAITING: readonly PurchaseRequestStatus[] = ["submitted"];

/**
 * Tells every family purchase request that waits on this verification that it moved (submitted, needs a person, or
 * decided), the same way a camp handoff is told. Call inside the transaction that changes the verification. One
 * queued job per request and `stage` is enough: the job reads the current state when it runs.
 */
export async function notifyRequestsOfProgress(tx: DbOrTx, verification: { id: string; decidedAt?: Date | null }, stage: "progress" | "decided"): Promise<void> {
  const r = schema.purchaseRequests;
  const waiting = await tx
    .select({ id: r.id })
    .from(r)
    .where(and(eq(r.verificationId, verification.id), inArray(r.status, [...WAITING])));
  const suffix = stage === "decided" ? (verification.decidedAt?.toISOString() ?? "decided") : "progress";
  for (const { id } of waiting) {
    await enqueue(REQUEST_VERIFICATION_UPDATED_JOB, { requestId: id, verificationId: verification.id }, { dedupeKey: `${REQUEST_VERIFICATION_UPDATED_JOB}:${id}:${suffix}` }, tx);
  }
}
