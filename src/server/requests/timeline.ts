/**
 * The family's own view of a request's timeline: which steps happened and when, never the organization's notes,
 * vendor statements, card events or any event data. Only the types in FAMILY_TIMELINE_TYPES are shown.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { requireFamilyRequest, type RequestFamilyActor } from "./internal";

/**
 * Event types a family sees. Excluded on purpose: draft edits (noise), card issue/reveal/decline and payment-link
 * events (the SGO's payment work; the family sees "payment made" when it is), vendor statements and disputes, refunds
 * (between the vendor and the SGO; the family never pays anything back).
 */
export const FAMILY_TIMELINE_TYPES: readonly string[] = Object.freeze([
  "created",
  "document.added",
  "document.removed",
  "verification.attached",
  "verification.passport",
  "verification.student_not_listed",
  "status.submitted",
  "status.in_review",
  "status.more_info",
  "status.approved",
  "status.declined",
  "status.canceled",
  "status.expired",
  "status.paid",
  "status.closed",
  "payment.recorded",
  "payment.settled",
  "receipt.submitted",
  "receipt.accepted",
  "receipt.rejected",
  "receipt.required",
]);

export interface FamilyTimelineEntry {
  id: string;
  type: string;
  at: Date;
  /** Who did it, as the family is told: themselves (any adult of the household), the organization, or the system. */
  by: "family" | "organization" | "system";
}

/** The request's timeline as the signed-in family member may see it, oldest first. Another household's request is not_found. */
export async function listFamilyRequestTimeline(requestId: string, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<FamilyTimelineEntry[]> {
  const db = dbOrTx ?? (await getDb());
  const { request } = await requireFamilyRequest(db, requestId, actor, "view");
  const e = schema.requestEvents;
  const rows = await db
    .select({ id: e.id, type: e.type, actorType: e.actorType, createdAt: e.createdAt })
    .from(e)
    .where(and(eq(e.requestId, request.id), inArray(e.type, [...FAMILY_TIMELINE_TYPES])))
    .orderBy(asc(e.createdAt), asc(e.id));
  return rows.map((row) => ({ id: row.id, type: row.type, at: row.createdAt, by: row.actorType === "family" ? "family" : row.actorType === "user" ? "organization" : "system" }));
}
