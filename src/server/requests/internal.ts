/**
 * Helpers shared by the files of this module. Not part of the public API (index.ts).
 */
import { and, desc, eq } from "drizzle-orm";
import { schema, type DbOrTx } from "@/db/client";
import type { MemberRole, Mode, PurchaseRequestStatus } from "@/db/schema";
import { now } from "@/lib/clock";
import { appUrl } from "@/lib/env";
import { AppError, conflict, forbidden, notFound } from "@/lib/errors";
import { formatUsd } from "@/lib/money";
import { newSortableId, type AuditActor, type AuditRequestInfo } from "@/server/audit";
import { assertHouseholdAccess, assertOrgMember, type HouseholdAccess, type User } from "@/server/auth";
import { queueEmail, renderEmail } from "@/server/email";
import { householdCan, type HouseholdPermission } from "@/server/households";
import { enqueue } from "@/server/jobs";
import { publishRealtime, realtimeChannel } from "@/server/realtime";
import { familyEmailCopy, sgoQueueEmailCopy, type FamilyEmailKind } from "./copy";
import { FAMILY_REQUEST_PATH, SGO_REQUEST_PATH } from "./policy";
import { canTransition } from "./state";

export type RequestRow = typeof schema.purchaseRequests.$inferSelect;
export type RequestDocumentRow = typeof schema.requestDocuments.$inferSelect;
export type RequestEventRow = typeof schema.requestEvents.$inferSelect;

/** The signed-in family member a request operation is done for (the same shape as HouseholdActor). */
export interface RequestFamilyActor {
  userId: string;
  request?: AuditRequestInfo | null;
}

/** A signed-in SGO staff member, acting in the dashboard's mode. */
export interface RequestSgoActor {
  userId: string;
  mode: Mode;
  request?: AuditRequestInfo | null;
}

export type RequestEventActor = { type: "family" | "user" | "system" | "vendor"; id: string | null };

export const SYSTEM_EVENT_ACTOR: RequestEventActor = { type: "system", id: null };

export async function recordRequestEvent(db: DbOrTx, requestId: string, type: string, actor: RequestEventActor, data: Record<string, unknown> = {}): Promise<void> {
  // Sortable, so entries written in the same instant (one transaction, a frozen clock) list in the order recorded.
  await db.insert(schema.requestEvents).values({ id: newSortableId("requestEvent"), requestId, type, actorType: actor.type, actorId: actor.id, data, createdAt: now() });
}

export function isSafeId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 128;
}

export async function loadRequestRow(db: DbOrTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<RequestRow | null> {
  if (!isSafeId(id)) return null;
  const q = db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, id)).limit(1);
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  return row ?? null;
}

export async function loadUserOr(db: DbOrTx, userId: string, onMissing: () => AppError): Promise<User> {
  const [user] = isSafeId(userId) ? await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1) : [];
  if (!user) throw onMissing();
  return user;
}

export interface FamilyRequestAccess {
  request: RequestRow;
  user: User;
  access: HouseholdAccess;
}

/**
 * The request as a family member may act on it: the person must be the owner or a linked adult of the request's
 * household, holding `permission`. Another household's request is reported exactly like a missing one.
 */
export async function requireFamilyRequest(db: DbOrTx, requestId: string, actor: RequestFamilyActor, permission: HouseholdPermission, opts: { forUpdate?: boolean } = {}): Promise<FamilyRequestAccess> {
  const user = await loadUserOr(db, actor?.userId, () => notFound("Request"));
  const request = await loadRequestRow(db, requestId, opts);
  if (!request) throw notFound("Request");
  let access: HouseholdAccess;
  try {
    access = await assertHouseholdAccess(user, request.householdId, db);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") throw notFound("Request");
    throw e;
  }
  if (!householdCan(access.access, permission)) throw forbidden("Only the adult in charge of this household can do this.");
  return { request, user, access };
}

/** A signed-in staff member of the SGO with at least `minRole`. Non-members are forbidden; the org must be an SGO. */
export async function requireSgoStaff(db: DbOrTx, sgoOrgId: string, actor: RequestSgoActor, minRole: MemberRole): Promise<User> {
  if (!actor || (actor.mode !== "test" && actor.mode !== "live")) throw forbidden();
  const user = await loadUserOr(db, actor.userId, () => forbidden());
  const access = await assertOrgMember(user, sgoOrgId, minRole, db);
  if (access.org.type !== "sgo") throw forbidden();
  return user;
}

/**
 * A request as the SGO may see it: its own, in the actor's mode, and sent by the family (a draft never reaches an
 * SGO). Anything else is not found.
 */
export async function loadSgoRequest(db: DbOrTx, sgoOrgId: string, mode: Mode, requestId: string, opts: { forUpdate?: boolean } = {}): Promise<RequestRow> {
  if (!isSafeId(requestId)) throw notFound("Request");
  const r = schema.purchaseRequests;
  const q = db
    .select()
    .from(r)
    .where(and(eq(r.id, requestId), eq(r.sgoOrgId, sgoOrgId), eq(r.mode, mode)))
    .limit(1);
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  if (!row || row.submittedAt === null) throw notFound("Request");
  return row;
}

/**
 * The one place a request's status changes. Refuses an illegal move (conflict), writes the status with the patch,
 * and records the timeline entry. The caller holds the row lock.
 */
export async function applyTransition(
  tx: DbOrTx,
  request: RequestRow,
  to: PurchaseRequestStatus,
  opts: { actor: RequestEventActor; patch?: Partial<RequestRow>; data?: Record<string, unknown> },
): Promise<RequestRow> {
  if (!canTransition(request.status, to)) {
    throw conflict(`A request that is ${request.status.replace("_", " ")} cannot become ${to.replace("_", " ")}.`, { reason: "illegal_transition", from: request.status, to });
  }
  const at = now();
  const [updated] = await tx
    .update(schema.purchaseRequests)
    .set({ ...opts.patch, status: to, updatedAt: at })
    .where(and(eq(schema.purchaseRequests.id, request.id), eq(schema.purchaseRequests.status, request.status)))
    .returning();
  if (!updated) throw conflict("The request changed while this was being handled. Try again.", { reason: "concurrent_change" });
  await recordRequestEvent(tx, request.id, `status.${to}`, opts.actor, { from: request.status, ...opts.data });
  queueMicrotask(() => {
    publishRealtime(realtimeChannel.request(updated.id), "request.updated", {
      requestId: updated.id,
      status: updated.status,
      autoApproved: updated.autoApproved,
    });
  });
  return updated;
}

export function familyAuditActor(actor: RequestFamilyActor): AuditActor {
  return { type: "user", id: actor.userId };
}

/**
 * The vendor's latest acceptance of the refund terms made to THIS organization (through one of its payment links), in
 * this mode. The words name the organization they were made to, so an acceptance made to another SGO does not count.
 */
export async function vendorTermsAcceptedFor(db: DbOrTx, vendorId: string, sgoOrgId: string, mode: Mode): Promise<{ acceptanceId: string; at: Date; copyVersion: string; copySha256: string } | null> {
  const a = schema.vendorAcceptances;
  const [row] = await db
    .select({ acceptanceId: a.id, at: a.acceptedAt, copyVersion: a.copyVersion, copySha256: a.copySha256 })
    .from(a)
    .where(and(eq(a.vendorId, vendorId), eq(a.sgoOrgId, sgoOrgId), eq(a.mode, mode)))
    .orderBy(desc(a.acceptedAt), desc(a.id))
    .limit(1);
  return row ?? null;
}

/* ------------------------------------------------------------------------------------------ names */

export async function sgoDisplayName(db: DbOrTx, orgId: string): Promise<string> {
  const [row] = await db
    .select({ displayName: schema.sgoProfiles.displayName, name: schema.organizations.name })
    .from(schema.organizations)
    .leftJoin(schema.sgoProfiles, eq(schema.sgoProfiles.orgId, schema.organizations.id))
    .where(eq(schema.organizations.id, orgId))
    .limit(1);
  return row?.displayName || row?.name || "";
}

export async function vendorName(db: DbOrTx, vendorId: string): Promise<string> {
  const [row] = await db.select({ name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.id, vendorId)).limit(1);
  return row?.name ?? "";
}

export function usd(cents: number): string {
  return formatUsd(cents, { cents: true });
}

/* ------------------------------------------------------------------------------------------- mail */

async function queueAndSend(db: DbOrTx, input: { to: string; subject: string; template: string; html: string; text: string; related: { type: string; id: string } }): Promise<void> {
  const email = await queueEmail(input, db);
  await enqueue("email.send", { emailId: email.id }, { dedupeKey: `email:${email.id}` }, db);
}

/** Emails the household owner about the request, in the household's language. Queued in the caller's transaction. */
export async function emailFamily(db: DbOrTx, request: RequestRow, kind: FamilyEmailKind, ctx: { message?: string | null } = {}): Promise<void> {
  const [owner] = await db
    .select({ email: schema.users.email, locale: schema.households.locale })
    .from(schema.households)
    .innerJoin(schema.users, eq(schema.users.id, schema.households.ownerUserId))
    .where(eq(schema.households.id, request.householdId))
    .limit(1);
  if (!owner) return;
  const locale = owner.locale === "es" ? "es" : "en";
  const copy = familyEmailCopy(kind, locale, {
    orgName: await sgoDisplayName(db, request.sgoOrgId),
    vendorName: await vendorName(db, request.vendorId),
    approvedAmountCents: request.approvedAmountCents,
    message: ctx.message ?? null,
    paidAmountCents: request.paidAmountCents,
    route: request.route,
    receiptDueAt: request.receiptRequired && request.receiptAcceptedCents === 0 ? request.receiptDueAt : null,
    sandbox: request.mode === "test",
  });
  const rendered = renderEmail({ locale, heading: copy.heading, paragraphs: copy.paragraphs, cta: { label: copy.cta, url: appUrl(FAMILY_REQUEST_PATH(request.id)) } });
  await queueAndSend(db, { to: owner.email, subject: copy.subject, template: `request_${kind}`, html: rendered.html, text: rendered.text, related: { type: "purchase_request", id: request.id } });
}

/** Emails the SGO's owners, admins and reviewers that a request reached the queue. Returns how many were emailed. */
export async function emailSgoReviewers(db: DbOrTx, request: RequestRow): Promise<number> {
  const rows = await db
    .select({ email: schema.users.email, role: schema.memberships.role })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(eq(schema.memberships.orgId, request.sgoOrgId));
  const recipients = [...new Set(rows.filter((r) => r.role !== "viewer").map((r) => r.email))].sort();
  const copy = sgoQueueEmailCopy({ requestId: request.id, amountCents: request.amountCents, mode: request.mode });
  const rendered = renderEmail({ heading: copy.heading, paragraphs: copy.paragraphs, cta: { label: copy.cta, url: appUrl(SGO_REQUEST_PATH(request.id)) } });
  for (const to of recipients) await queueAndSend(db, { to, subject: copy.subject, template: "request_in_queue", html: rendered.html, text: rendered.text, related: { type: "purchase_request", id: request.id } });
  return recipients.length;
}
