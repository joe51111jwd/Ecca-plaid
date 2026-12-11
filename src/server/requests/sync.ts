import { eq } from "drizzle-orm";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { now } from "@/lib/clock";
import { audit, SYSTEM_ACTOR } from "@/server/audit";
import { emitEvent } from "@/server/events";
import { applyTransition, emailFamily, emailSgoReviewers, loadRequestRow, recordRequestEvent, SYSTEM_EVENT_ACTOR, type RequestRow } from "./internal";
import { toRequestWebhookPayload } from "./serialize";
import { outcomeForVerification } from "./state";

/**
 * Brings a SUBMITTED request in line with its verification (the mapping is `outcomeForVerification`):
 *  - eligible → in_review: the SGO's reviewers are emailed and request.submitted is emitted to the SGO;
 *  - ineligible → declined with reason not_eligible (the household did not meet the income requirement; this is not
 *    the organization declining the expense): request.declined, and the family is told exactly that;
 *  - eligible but the student is not listed → stays submitted, flagged for the family;
 *  - pending or needs_review, expired or canceled → stays submitted.
 * Any other status, or a verification that is not the request's, is a no-op. Safe to call any number of times. The
 * caller passes a transaction; the request row is locked here.
 */
export async function syncRequestWithVerification(tx: DbOrTx, requestId: string): Promise<RequestRow | null> {
  const request = await loadRequestRow(tx, requestId, { forUpdate: true });
  if (!request || request.status !== "submitted" || !request.verificationId) return request;
  const [v] = await tx
    .select({ id: schema.verifications.id, orgId: schema.verifications.orgId, mode: schema.verifications.mode, householdId: schema.verifications.householdId, status: schema.verifications.status, expiresAt: schema.verifications.expiresAt, studentMemberIds: schema.verifications.studentMemberIds })
    .from(schema.verifications)
    .where(eq(schema.verifications.id, request.verificationId))
    .limit(1);
  // A verification of another organization, mode or household can never move the request.
  if (!v || v.orgId !== request.sgoOrgId || v.mode !== request.mode || v.householdId !== request.householdId) return request;

  const at = now();
  const outcome = outcomeForVerification(v, request.studentMemberId, at);
  switch (outcome.action) {
    case "to_review": {
      const updated = await applyTransition(tx, request, "in_review", { actor: SYSTEM_EVENT_ACTOR, patch: { reviewStartedAt: request.reviewStartedAt ?? at, studentNotCovered: false }, data: { cause: "verification", verificationId: v.id } });
      await emitEvent({ orgId: request.sgoOrgId, type: "request.submitted", payload: toRequestWebhookPayload(updated) as unknown as Record<string, unknown>, mode: request.mode }, tx);
      const notified = await emailSgoReviewers(tx, updated);
      await audit({ actor: SYSTEM_ACTOR, orgId: request.sgoOrgId, action: "request.queued", target: { type: "purchase_request", id: request.id }, metadata: { verificationId: v.id, reviewersNotified: notified, mode: request.mode } }, tx);
      return updated;
    }
    case "decline_not_eligible": {
      const updated = await applyTransition(tx, request, "declined", {
        actor: SYSTEM_EVENT_ACTOR,
        patch: { declineCode: "not_eligible", declineReason: null, decidedAt: at, decidedBy: "system" },
        data: { cause: "verification", verificationId: v.id, declineCode: "not_eligible" },
      });
      await emitEvent({ orgId: request.sgoOrgId, type: "request.declined", payload: toRequestWebhookPayload(updated) as unknown as Record<string, unknown>, mode: request.mode }, tx);
      await emailFamily(tx, updated, "not_eligible");
      await audit({ actor: SYSTEM_ACTOR, orgId: request.sgoOrgId, action: "request.declined", target: { type: "purchase_request", id: request.id }, metadata: { declineCode: "not_eligible", verificationId: v.id, mode: request.mode } }, tx);
      return updated;
    }
    case "student_not_covered": {
      if (request.studentNotCovered) return request;
      const [updated] = await tx.update(schema.purchaseRequests).set({ studentNotCovered: true, updatedAt: at }).where(eq(schema.purchaseRequests.id, request.id)).returning();
      await recordRequestEvent(tx, request.id, "verification.student_not_listed", SYSTEM_EVENT_ACTOR, { verificationId: v.id });
      return updated;
    }
    case "wait":
      return request;
  }
}

/** Handler body for "request.verification_updated" { requestId, verificationId }: the verification must be the request's. */
export async function applyVerificationToRequest(payload: { requestId: string; verificationId: string }): Promise<RequestRow | null> {
  const db = await getDb();
  const updated = await db.transaction(async (tx) => {
    const request = await loadRequestRow(tx, payload.requestId);
    if (!request || request.verificationId !== payload.verificationId) return null;
    return syncRequestWithVerification(tx, request.id);
  });
  if (updated && updated.status === "in_review") {
    try {
      const { tryAutoApproveRequest } = await import("@/server/routing");
      const auto = await tryAutoApproveRequest(updated.id);
      if (auto.approved && auto.request) return auto.request;
    } catch {
      // Never block the manual SGO review queue if auto-approval declines to run.
    }
  }
  return updated;
}
