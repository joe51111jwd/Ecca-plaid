import { and, asc, eq, lte } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { addMs, MS, now } from "@/lib/clock";
import { audit, SYSTEM_ACTOR } from "@/server/audit";
import { applyTransition, loadRequestRow, SYSTEM_EVENT_ACTOR } from "./internal";
import { DRAFT_EXPIRY_DAYS, MORE_INFO_RESPONSE_DAYS } from "./policy";

export const REQUEST_EXPIRE_JOB = "request.expire";
/** POLICY: most requests one expiry run handles; the next hourly run takes the rest. */
export const REQUEST_EXPIRY_BATCH = 200;

/**
 * Recurring "request.expire": a draft untouched for DRAFT_EXPIRY_DAYS becomes expired (stale_draft); a request whose
 * SGO question went unanswered for MORE_INFO_RESPONSE_DAYS becomes expired (more_info_unanswered). Each request is
 * re-checked under its row lock, so a family acting at the same moment wins. Returns how many expired.
 */
export async function expireStaleRequests(limit = REQUEST_EXPIRY_BATCH): Promise<{ drafts: number; moreInfo: number }> {
  const db = await getDb();
  const r = schema.purchaseRequests;
  const at = now();
  const draftCutoff = addMs(at, -DRAFT_EXPIRY_DAYS * MS.day);
  const answerCutoff = addMs(at, -MORE_INFO_RESPONSE_DAYS * MS.day);
  const drafts = await db
    .select({ id: r.id })
    .from(r)
    .where(and(eq(r.status, "draft"), lte(r.updatedAt, draftCutoff)))
    .orderBy(asc(r.updatedAt), asc(r.id))
    .limit(limit);
  const waiting = await db
    .select({ id: r.id })
    .from(r)
    .where(and(eq(r.status, "more_info"), lte(r.moreInfoRequestedAt, answerCutoff)))
    .orderBy(asc(r.moreInfoRequestedAt), asc(r.id))
    .limit(limit);

  let draftCount = 0;
  for (const { id } of drafts) {
    const done = await db.transaction(async (tx) => {
      const row = await loadRequestRow(tx, id, { forUpdate: true });
      if (!row || row.status !== "draft" || row.updatedAt.getTime() > draftCutoff.getTime()) return false;
      await applyTransition(tx, row, "expired", { actor: SYSTEM_EVENT_ACTOR, patch: { expiredAt: now(), expiredReason: "stale_draft" }, data: { reason: "stale_draft", days: DRAFT_EXPIRY_DAYS } });
      await audit({ actor: SYSTEM_ACTOR, orgId: row.sgoOrgId, action: "request.expire", target: { type: "purchase_request", id: row.id }, metadata: { reason: "stale_draft" } }, tx);
      return true;
    });
    if (done) draftCount++;
  }
  let moreInfoCount = 0;
  for (const { id } of waiting) {
    const done = await db.transaction(async (tx) => {
      const row = await loadRequestRow(tx, id, { forUpdate: true });
      if (!row || row.status !== "more_info" || !row.moreInfoRequestedAt || row.moreInfoRequestedAt.getTime() > answerCutoff.getTime()) return false;
      await applyTransition(tx, row, "expired", { actor: SYSTEM_EVENT_ACTOR, patch: { expiredAt: now(), expiredReason: "more_info_unanswered" }, data: { reason: "more_info_unanswered", days: MORE_INFO_RESPONSE_DAYS } });
      await audit({ actor: SYSTEM_ACTOR, orgId: row.sgoOrgId, action: "request.expire", target: { type: "purchase_request", id: row.id }, metadata: { reason: "more_info_unanswered" } }, tx);
      return true;
    });
    if (done) moreInfoCount++;
  }
  return { drafts: draftCount, moreInfo: moreInfoCount };
}
