/**
 * Purchase requests for an SGO's API key (GET /api/v1/requests and /requests/{id}). Read-only, scoped to the key's
 * organization and mode, and only requests the family has sent (drafts are the family's own). The shape is
 * ApiPurchaseRequest: ids, amounts, status and route; never names, descriptions, documents or income.
 */
import { and, desc, eq, isNotNull, lt, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { Mode } from "@/db/schema";
import { now } from "@/lib/clock";
import { invalid, notFound } from "@/lib/errors";
import { audit, type AuditActor, type AuditRequestInfo } from "@/server/audit";
import { isSafeId, loadSgoRequest } from "./internal";
import { toApiRequest, type ApiPurchaseRequest } from "./serialize";
import { REQUEST_STATUSES } from "./state";

/** POLICY: page sizes of the API list (the same as the verifications list). */
export const API_REQUEST_LIST_DEFAULT = 25;
export const API_REQUEST_LIST_MAX = 100;

/** Who reads through the API: the key (audited by id). */
export interface ApiRequestReader {
  type: "api_key" | "user";
  id: string;
  request?: AuditRequestInfo | null;
}

export interface ApiRequestPage {
  items: ApiPurchaseRequest[];
  /** Pass as `cursor` for the next (older) page; null when there are no more. */
  nextCursor: string | null;
}

const listSchema = z.strictObject({
  mode: z.enum(["test", "live"]),
  status: z.enum(REQUEST_STATUSES.filter((s) => s !== "draft") as [string, ...string[]]).nullish(),
  vendorId: z.string().min(1).max(128).nullish(),
  limit: z.number().int().min(1).max(API_REQUEST_LIST_MAX).nullish(),
  cursor: z.string().max(200).nullish(),
});

export type ListApiRequestsParams = z.input<typeof listSchema>;

function encodeCursor(row: { submittedAt: Date | null; id: string }): string {
  return Buffer.from(JSON.stringify({ t: row.submittedAt?.toISOString(), id: row.id }), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): { t: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { t?: unknown; id?: unknown };
    const t = typeof parsed.t === "string" ? new Date(parsed.t) : null;
    if (!t || Number.isNaN(t.getTime()) || !isSafeId(parsed.id)) throw new Error("bad cursor");
    return { t, id: parsed.id };
  } catch {
    throw invalid("The cursor is not valid.", { fields: { cursor: "Use next_cursor from the previous page." } });
  }
}

async function vendorsOf(db: DbOrTx, ids: string[]): Promise<Map<string, { name: string; websiteHost: string | null }>> {
  const out = new Map<string, { name: string; websiteHost: string | null }>();
  for (const id of [...new Set(ids)]) {
    const [v] = await db.select({ name: schema.vendors.name, websiteHost: schema.vendors.websiteHost }).from(schema.vendors).where(eq(schema.vendors.id, id)).limit(1);
    if (v) out.set(id, v);
  }
  return out;
}

/** The organization's sent requests in one mode, newest sent first (keyset pagination on the send time). */
export async function listRequestsForApi(orgId: string, params: ListApiRequestsParams, dbOrTx?: DbOrTx): Promise<ApiRequestPage> {
  const parsed = listSchema.safeParse(params);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[String(issue.path[0] ?? "query")] ??= issue.message;
    throw invalid("The list request is not valid.", { fields });
  }
  const p = parsed.data;
  const limit = p.limit ?? API_REQUEST_LIST_DEFAULT;
  const r = schema.purchaseRequests;
  const where: SQL[] = [eq(r.sgoOrgId, orgId), eq(r.mode, p.mode as Mode), isNotNull(r.submittedAt)];
  if (p.status) where.push(eq(r.status, p.status as (typeof REQUEST_STATUSES)[number]));
  if (p.vendorId) where.push(eq(r.vendorId, p.vendorId));
  if (p.cursor) {
    const c = decodeCursor(p.cursor);
    where.push(or(lt(r.submittedAt, c.t), and(eq(r.submittedAt, c.t), lt(r.id, c.id)))!);
  }
  const db = dbOrTx ?? (await getDb());
  const rows = await db
    .select()
    .from(r)
    .where(and(...where))
    .orderBy(desc(r.submittedAt), desc(r.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const vendors = await vendorsOf(db, page.map((row) => row.vendorId));
  const at = now();
  return { items: page.map((row) => toApiRequest(row, vendors.get(row.vendorId) ?? null, at)), nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]!) : null };
}

/** One sent request of the organization in the key's mode; not_found otherwise (drafts, other modes, other SGOs). Audited. */
export async function getRequestForApi(orgId: string, id: string, opts: { mode: Mode; reader?: ApiRequestReader | null }, dbOrTx?: DbOrTx): Promise<ApiPurchaseRequest> {
  if (!isSafeId(id)) throw notFound("Request");
  const db = dbOrTx ?? (await getDb());
  const row = await loadSgoRequest(db, orgId, opts.mode, id);
  const vendors = await vendorsOf(db, [row.vendorId]);
  if (opts.reader) {
    const actor: AuditActor = { type: opts.reader.type, id: opts.reader.id };
    await audit({ actor, orgId, action: "request.read", target: { type: "purchase_request", id: row.id }, metadata: { via: "api" }, request: opts.reader.request ?? null }, db);
  }
  return toApiRequest(row, vendors.get(row.vendorId) ?? null, now());
}
