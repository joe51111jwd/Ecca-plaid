import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { VENDOR_KINDS, type MemberRole, type Mode, type SgoVendorApprovalStatus, type VendorKind, type VendorStatus } from "@/db/schema";
import { now } from "@/lib/clock";
import { conflict, forbidden, invalid, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit, type AuditRequestInfo } from "@/server/audit";
import { assertHouseholdAccess, assertOrgMember, assertPlatformAdmin, type User } from "@/server/auth";
import { normalizeStateCode } from "@/server/sgos";
import { charLength, cleanLine, escapeLike, hasUnsafeChars, normalizeEmail, normalizePhone, normalizeVendorName, parseWebsite, VENDOR_LIMITS } from "./normalize";

/**
 * The vendor directory: schools, tutors and other providers that families name on a purchase request. A vendor does
 * not need to know the platform exists. Everything a family types is untrusted display text; a website is parsed and
 * stored, never fetched.
 *
 * Three different "verifications" must not be confused:
 *  - platform status `verified`: a platform admin confirmed the vendor exists as named (directory hygiene);
 *  - an SGO's `pre_approved` record: that SGO verified the vendor as an appropriate provider (proposed Reg.
 *    1.25F-3(c)(5)(iv)(A)), in its own words. Per SGO, never shared with other SGOs or with families;
 *  - the vendor's own acceptance of the refund terms (written by the payment step).
 */

export type VendorRow = typeof schema.vendors.$inferSelect;
export type SgoVendorApprovalRow = typeof schema.sgoVendorApprovals.$inferSelect;

export interface VendorActor {
  userId: string;
  request?: AuditRequestInfo | null;
}

/** A signed-in SGO staff member acting in the dashboard's mode. */
export interface VendorSgoActor extends VendorActor {
  mode: Mode;
}

/** POLICY: the least SGO role that may record a vendor approval or block (the same role that decides awards). */
export const VENDOR_APPROVAL_ROLE: MemberRole = "reviewer";
/** POLICY: most vendors a family's search returns. */
export const VENDOR_SEARCH_LIMIT = 20;

/* ------------------------------------------------------------------------------------------ input */

function lineField(label: string, max: number, min = 0) {
  return z
    .string({ error: `Enter the ${label}.` })
    .refine((v) => !hasUnsafeChars(v), `The ${label} contains characters that are not allowed.`)
    .transform(cleanLine)
    .refine((v) => charLength(v) >= min, `Enter the ${label}.`)
    .refine((v) => charLength(v) <= max, `The ${label} can be at most ${max} characters.`);
}

const optionalBlank = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v), s.nullable());

export const vendorInputSchema = z.strictObject({
  name: lineField("vendor's name", VENDOR_LIMITS.name.max, VENDOR_LIMITS.name.min),
  kind: z.enum(VENDOR_KINDS as [VendorKind, ...VendorKind[]], { error: "Choose what kind of provider this is." }).default("other"),
  website: optionalBlank(
    z.string().transform((v, ctx) => {
      const parsed = parseWebsite(v);
      if (!parsed) {
        ctx.addIssue({ code: "custom", message: "Enter the vendor's website as a web address, like example.com." });
        return z.NEVER;
      }
      return parsed;
    }),
  ),
  contactEmail: optionalBlank(
    z.string().transform((v, ctx) => {
      const email = normalizeEmail(v);
      if (!email) {
        ctx.addIssue({ code: "custom", message: "Enter a valid email address for the vendor." });
        return z.NEVER;
      }
      return email;
    }),
  ),
  contactPhone: optionalBlank(
    z.string().transform((v, ctx) => {
      const phone = normalizePhone(v);
      if (!phone) {
        ctx.addIssue({ code: "custom", message: "Enter the vendor's phone number with its area code." });
        return z.NEVER;
      }
      return phone;
    }),
  ),
  city: optionalBlank(lineField("city", VENDOR_LIMITS.city, 1)),
  state: optionalBlank(
    z.string().transform((v, ctx) => {
      const code = normalizeStateCode(v);
      if (!code) {
        ctx.addIssue({ code: "custom", message: "Choose a US State." });
        return z.NEVER;
      }
      return code;
    }),
  ),
});

/** Vendor details as a family types them. Blank optional fields mean "not given". */
export interface VendorInput {
  name: string;
  kind?: VendorKind;
  /** http(s) web address or a bare host; parsed, never fetched. */
  website?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  city?: string | null;
  /** Two-letter code or State name. */
  state?: string | null;
}
export type ParsedVendorInput = z.output<typeof vendorInputSchema>;

function fieldsOf(error: z.ZodError, prefix = ""): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[`${prefix}${issue.path.join(".")}` || "vendor"] ??= issue.message;
  return fields;
}

/** Validates vendor details, throwing validation_failed with per-field messages (prefixed, e.g. "vendor.name"). */
export function parseVendorInput(input: unknown, fieldPrefix = "vendor."): ParsedVendorInput {
  const parsed = vendorInputSchema.safeParse(input);
  if (!parsed.success) throw invalid("Check the vendor's details.", { fields: fieldsOf(parsed.error, fieldPrefix) });
  return parsed.data;
}

/* ------------------------------------------------------------------------------------- find/create */

function isUniqueViolation(e: unknown): boolean {
  for (let cur: unknown = e, depth = 0; cur && depth < 4; depth++) {
    if (typeof cur === "object" && (cur as { code?: unknown }).code === "23505") return true;
    cur = typeof cur === "object" ? (cur as { cause?: unknown }).cause : undefined;
  }
  return false;
}

/** Follows merges to the vendor that now stands for `id` (a merged duplicate points at its survivor). */
export async function resolveVendor(db: DbOrTx, id: string): Promise<VendorRow | null> {
  let current = typeof id === "string" && id.length > 0 && id.length <= 128 ? id : null;
  for (let hops = 0; current && hops < 8; hops++) {
    const [row] = await db.select().from(schema.vendors).where(eq(schema.vendors.id, current)).limit(1);
    if (!row) return null;
    if (!row.mergedIntoId) return row;
    current = row.mergedIntoId;
  }
  return null;
}

export interface FindOrCreateVendorResult {
  vendor: VendorRow;
  created: boolean;
}

/**
 * The vendor a family named, created when it is new. Dedupe, within one mode: the same website host is the same
 * vendor; without a host match, the same normalized name in the same State is (a website is added to a match that had
 * none). Details already on file are never overwritten by a family's typing; missing ones are filled in. Callers check
 * access to the household first; this function trusts `createdByUserId`.
 */
export async function findOrCreateVendor(input: VendorInput, ctx: { mode: Mode; createdByUserId: string }, dbOrTx?: DbOrTx): Promise<FindOrCreateVendorResult> {
  const data = parseVendorInput(input);
  if (ctx.mode !== "test" && ctx.mode !== "live") throw invalid("Unknown mode.");
  const db = dbOrTx ?? (await getDb());
  const normalizedName = normalizeVendorName(data.name);
  const v = schema.vendors;

  const fillMissing = async (tx: DbOrTx, row: VendorRow): Promise<VendorRow> => {
    // Only the family that created an unchecked vendor may complete it. Otherwise any family naming the same website
    // could plant its own contact email on a vendor other households use, and payment links would go to it.
    if (row.createdByUserId !== ctx.createdByUserId || row.status !== "new" || row.claimedByOrgId !== null) return row;
    const patch: Partial<VendorRow> = {};
    if (!row.websiteHost && data.website) Object.assign(patch, { websiteUrl: data.website.url, websiteHost: data.website.host });
    if (!row.contactEmail && data.contactEmail) patch.contactEmail = data.contactEmail;
    if (!row.contactPhone && data.contactPhone) patch.contactPhone = data.contactPhone;
    if (!row.city && data.city) patch.city = data.city;
    if (!row.state && data.state) patch.state = data.state;
    if (Object.keys(patch).length === 0) return row;
    const [updated] = await tx
      .update(v)
      .set({ ...patch, updatedAt: now() })
      .where(eq(v.id, row.id))
      .returning();
    return updated;
  };

  const find = async (tx: DbOrTx): Promise<VendorRow | null> => {
    if (data.website) {
      const [byHost] = await tx
        .select()
        .from(v)
        .where(and(eq(v.mode, ctx.mode), eq(v.websiteHost, data.website.host), isNull(v.mergedIntoId)))
        .limit(1);
      if (byHost) return byHost;
    }
    const [byName] = await tx
      .select()
      .from(v)
      .where(
        and(
          eq(v.mode, ctx.mode),
          eq(v.normalizedName, normalizedName),
          data.state ? eq(v.state, data.state) : isNull(v.state),
          isNull(v.mergedIntoId),
          // A vendor with a different website is a different vendor that happens to share the name.
          data.website ? isNull(v.websiteHost) : undefined,
        ),
      )
      .orderBy(asc(v.createdAt), asc(v.id))
      .limit(1);
    return byName ?? null;
  };

  const attempt = () =>
    db.transaction(async (tx) => {
      const existing = await find(tx);
      if (existing) return { vendor: await fillMissing(tx, existing), created: false };
      const at = now();
      const [created] = await tx
        .insert(v)
        .values({
          id: newId("vendor"),
          mode: ctx.mode,
          name: data.name,
          normalizedName,
          kind: data.kind,
          websiteUrl: data.website?.url ?? null,
          websiteHost: data.website?.host ?? null,
          contactEmail: data.contactEmail,
          contactPhone: data.contactPhone,
          city: data.city,
          state: data.state,
          status: "new",
          createdByUserId: ctx.createdByUserId,
          createdAt: at,
          updatedAt: at,
        })
        .returning();
      await audit({ actor: { type: "user", id: ctx.createdByUserId }, action: "vendor.create", target: { type: "vendor", id: created.id }, metadata: { mode: ctx.mode, kind: created.kind, hasWebsite: created.websiteHost !== null } }, tx);
      return { vendor: created, created: true };
    });

  try {
    return await attempt();
  } catch (e) {
    // Two families named the same website at the same moment: the second one finds the first one's row.
    if (isUniqueViolation(e)) return attempt();
    throw e;
  }
}

/* ------------------------------------------------------------------------------------------ search */

export interface VendorPickerItem {
  id: string;
  name: string;
  kind: VendorKind;
  websiteHost: string | null;
  city: string | null;
  state: string | null;
  /** The household already named this vendor on one of its requests. */
  usedByHousehold: boolean;
  /** A platform admin confirmed the vendor exists as named. */
  platformVerified: boolean;
}

/** Vendors this household's requests named (survivors of merges), in one mode. */
async function householdVendorIds(db: DbOrTx, householdId: string, mode: Mode): Promise<string[]> {
  const rows = await db
    .selectDistinct({ vendorId: schema.purchaseRequests.vendorId })
    .from(schema.purchaseRequests)
    .where(and(eq(schema.purchaseRequests.householdId, householdId), eq(schema.purchaseRequests.mode, mode)));
  return rows.map((r) => r.vendorId);
}

/**
 * The family's vendor picker. Returns only vendors a platform admin verified whose name matches the query, and vendors
 * this household already used, so the directory cannot be used to list every vendor families have named (an
 * unverified vendor named by another family never appears). Blocked and merged vendors never appear. Any adult of the
 * household may search; another household is not_found.
 */
export async function searchVendors(householdId: string, input: { query?: string | null; mode: Mode }, actor: VendorActor, dbOrTx?: DbOrTx): Promise<VendorPickerItem[]> {
  if (input.mode !== "test" && input.mode !== "live") throw invalid("Unknown mode.");
  const raw = typeof input.query === "string" ? cleanLine(input.query) : "";
  if (hasUnsafeChars(raw) || charLength(raw) > VENDOR_LIMITS.searchQuery.max) throw invalid("Search with a shorter name.", { fields: { query: `At most ${VENDOR_LIMITS.searchQuery.max} characters.` } });
  const db = dbOrTx ?? (await getDb());
  const user = await loadUser(db, actor.userId, () => notFound("Household"));
  const access = await assertHouseholdAccess(user, householdId, db);
  const used = await householdVendorIds(db, access.household.id, input.mode);
  const usedSet = new Set(used);
  const key = normalizeVendorName(raw);
  const matchesQuery = raw.length >= VENDOR_LIMITS.searchQuery.min ? ilike(schema.vendors.normalizedName, `%${escapeLike(key)}%`) : undefined;
  const v = schema.vendors;
  const visible = or(and(eq(v.status, "verified"), matchesQuery ?? sql`false`), used.length > 0 ? and(inArray(v.id, used), matchesQuery) : sql`false`);
  const rows = await db
    .select()
    .from(v)
    .where(and(eq(v.mode, input.mode), isNull(v.mergedIntoId), ne(v.status, "blocked"), visible))
    .orderBy(asc(v.normalizedName), asc(v.id))
    .limit(VENDOR_SEARCH_LIMIT);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    websiteHost: r.websiteHost,
    city: r.city,
    state: r.state,
    usedByHousehold: usedSet.has(r.id),
    platformVerified: r.status === "verified",
  }));
}

/**
 * Whether a household may put this vendor on a request by id (picked from searchVendors): the vendor (after merges)
 * is in the mode, not blocked, and either platform-verified or already used by the household. Returns the survivor.
 */
export async function vendorUsableByHousehold(db: DbOrTx, vendorId: string, householdId: string, mode: Mode): Promise<VendorRow> {
  const vendor = await resolveVendor(db, vendorId);
  if (!vendor || vendor.mode !== mode) throw notFound("Vendor");
  const used = vendor.status === "verified" ? true : (await householdVendorIds(db, householdId, mode)).includes(vendor.id);
  if (!used) throw notFound("Vendor");
  if (vendor.status === "blocked") throw conflict("Requests to this vendor cannot be sent through this service.", { reason: "vendor_blocked" });
  return vendor;
}

/* ------------------------------------------------------------------------------- related parties */

export interface RelatedPartySignal {
  code: "contact_email_matches_household_adult" | "claimed_org_member_in_household";
  message: string;
}

/** The sign-in users who are the household's owner or a linked adult member (empty for an unknown household). */
async function householdAdultUserIds(db: DbOrTx, householdId: string): Promise<string[]> {
  const [household] = await db.select({ ownerUserId: schema.households.ownerUserId }).from(schema.households).where(eq(schema.households.id, householdId)).limit(1);
  if (!household) return [];
  const hm = schema.householdMembers;
  return [
    ...new Set([
      household.ownerUserId,
      ...(await db
        .select({ userId: hm.userId })
        .from(hm)
        .where(and(eq(hm.householdId, householdId), eq(hm.kind, "adult"), isNull(hm.removedAt), isNotNull(hm.userId)))).map((r) => r.userId!),
    ]),
  ];
}

/**
 * Whether the vendor's contact details came from this household: the vendor was created by the household's owner or
 * one of its linked adults (only the creator can fill in an unchecked vendor's details, see findOrCreateVendor).
 * Contact details another family typed must not be used for this household's request without the SGO confirming them.
 */
export async function vendorContactFromHousehold(db: DbOrTx, vendor: Pick<VendorRow, "createdByUserId">, householdId: string): Promise<boolean> {
  if (!vendor.createdByUserId) return false;
  return (await householdAdultUserIds(db, householdId)).includes(vendor.createdByUserId);
}

/**
 * Data that suggests the vendor may be related to the student's family (proposed Reg. 1.25F-3(c)(5)(iv)(B) requires a
 * directly paid vendor to be unrelated to the recipient). Signals, not findings: the SGO decides. Never names the
 * person matched. Checks the household owner and every adult member with a sign-in.
 */
export async function relatedPartySignals(db: DbOrTx, vendor: Pick<VendorRow, "contactEmail" | "claimedByOrgId">, householdId: string): Promise<RelatedPartySignal[]> {
  const adultUserIds = await householdAdultUserIds(db, householdId);
  if (adultUserIds.length === 0) return [];
  const out: RelatedPartySignal[] = [];
  if (vendor.contactEmail) {
    const [match] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(inArray(schema.users.id, adultUserIds), eq(schema.users.email, vendor.contactEmail.toLowerCase())))
      .limit(1);
    if (match) out.push({ code: "contact_email_matches_household_adult", message: "The vendor's contact email is the sign-in email of an adult in the student's household." });
  }
  if (vendor.claimedByOrgId) {
    const [member] = await db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.orgId, vendor.claimedByOrgId), inArray(schema.memberships.userId, adultUserIds)))
      .limit(1);
    if (member) out.push({ code: "claimed_org_member_in_household", message: "A staff member of the business that claimed this vendor is an adult in the student's household." });
  }
  return out;
}

/* ---------------------------------------------------------------------------------- SGO approvals */

async function loadUser(db: DbOrTx, userId: string, onMissing: () => Error = () => forbidden()): Promise<User> {
  const [user] = typeof userId === "string" && userId.length > 0 && userId.length <= 128 ? await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1) : [];
  if (!user) throw onMissing();
  return user;
}

async function requireSgoStaff(db: DbOrTx, sgoOrgId: string, actor: VendorSgoActor, minRole: MemberRole): Promise<User> {
  if (!actor || (actor.mode !== "test" && actor.mode !== "live")) throw forbidden();
  const user = await loadUser(db, actor.userId);
  const access = await assertOrgMember(user, sgoOrgId, minRole, db);
  if (access.org.type !== "sgo") throw forbidden();
  return user;
}

const basisSchema = z
  .string({ error: "Say what your decision is based on." })
  .refine((v) => !hasUnsafeChars(v.replace(/[\t\r\n]/g, " ")), "The text contains characters that are not allowed.")
  .transform((v) => v.trim())
  .pipe(z.string().min(VENDOR_LIMITS.basis.min, "Say what your decision is based on.").max(VENDOR_LIMITS.basis.max, `At most ${VENDOR_LIMITS.basis.max} characters.`));

export interface SgoVendorApprovalView {
  status: SgoVendorApprovalStatus;
  basis: string;
  decidedBy: string | null;
  decidedAt: Date;
}

/** This SGO's record about the vendor, or null when it never made one. */
export async function getSgoVendorApproval(db: DbOrTx, sgoOrgId: string, vendorId: string): Promise<SgoVendorApprovalView | null> {
  const [row] = await db
    .select()
    .from(schema.sgoVendorApprovals)
    .where(and(eq(schema.sgoVendorApprovals.sgoOrgId, sgoOrgId), eq(schema.sgoVendorApprovals.vendorId, vendorId)))
    .limit(1);
  return row ? { status: row.status, basis: row.basis, decidedBy: row.decidedBy, decidedAt: row.decidedAt } : null;
}

/**
 * The SGO records that it verified the vendor as an appropriate provider (`pre_approved`), that it will not pay it
 * (`blocked`), or withdraws its earlier decision (`none`), always with its basis in its own words. Reviewers and up.
 * The vendor must be in the dashboard's mode. Audited as "vendor.sgo_approval" with before and after.
 */
export async function setVendorApproval(sgoOrgId: string, vendorId: string, status: SgoVendorApprovalStatus, basis: string, actor: VendorSgoActor, dbOrTx?: DbOrTx): Promise<SgoVendorApprovalView> {
  if (status !== "pre_approved" && status !== "blocked" && status !== "none") throw invalid("Choose pre-approved, blocked or no decision.", { fields: { status: "Unknown status." } });
  const parsedBasis = basisSchema.safeParse(basis);
  if (!parsedBasis.success) throw invalid("Say what your decision is based on.", { fields: fieldsOf(parsedBasis.error, "basis") });
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, VENDOR_APPROVAL_ROLE);
    const vendor = await resolveVendor(tx, vendorId);
    if (!vendor || vendor.mode !== actor.mode) throw notFound("Vendor");
    const a = schema.sgoVendorApprovals;
    const [before] = await tx
      .select()
      .from(a)
      .where(and(eq(a.sgoOrgId, sgoOrgId), eq(a.vendorId, vendor.id)))
      .for("update")
      .limit(1);
    const at = now();
    let row: SgoVendorApprovalRow;
    if (before) {
      [row] = await tx.update(a).set({ status, basis: parsedBasis.data, decidedBy: user.id, decidedAt: at, updatedAt: at }).where(eq(a.id, before.id)).returning();
    } else {
      [row] = await tx
        .insert(a)
        .values({ id: newId("vendorApproval"), sgoOrgId, vendorId: vendor.id, status, basis: parsedBasis.data, decidedBy: user.id, decidedAt: at, createdAt: at, updatedAt: at })
        .returning();
    }
    await audit(
      {
        actor: { type: "user", id: user.id },
        orgId: sgoOrgId,
        action: "vendor.sgo_approval",
        target: { type: "vendor", id: vendor.id },
        metadata: { from: before?.status ?? null, to: status, basis: parsedBasis.data, mode: actor.mode },
        request: actor.request ?? null,
      },
      tx,
    );
    return { status: row.status, basis: row.basis, decidedBy: row.decidedBy, decidedAt: row.decidedAt };
  });
}

/* ------------------------------------------------------------------------------------ read models */

export interface SgoVendorCard {
  id: string;
  name: string;
  kind: VendorKind;
  websiteUrl: string | null;
  websiteHost: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  city: string | null;
  state: string | null;
  platformStatus: VendorStatus;
  /** The vendor's details were typed by a family and are not checked unless the platform status is "verified". */
  familySupplied: boolean;
  claimedByBusiness: boolean;
  refundTermsAccepted: { at: Date; copyVersion: string | null; sha256: string | null } | null;
  approval: SgoVendorApprovalView | null;
}

export function toSgoVendorCard(vendor: VendorRow, approval: SgoVendorApprovalView | null): SgoVendorCard {
  return {
    id: vendor.id,
    name: vendor.name,
    kind: vendor.kind,
    websiteUrl: vendor.websiteUrl,
    websiteHost: vendor.websiteHost,
    contactEmail: vendor.contactEmail,
    contactPhone: vendor.contactPhone,
    city: vendor.city,
    state: vendor.state,
    platformStatus: vendor.status,
    familySupplied: vendor.status !== "verified",
    claimedByBusiness: vendor.claimedByOrgId !== null,
    refundTermsAccepted: vendor.refundTermsAcceptedAt ? { at: vendor.refundTermsAcceptedAt, copyVersion: vendor.refundTermsCopyVersion, sha256: vendor.refundTermsSha256 } : null,
    approval,
  };
}

/** A vendor as the SGO's dashboard shows it, with the SGO's own approval. Any staff member; vendor in the actor's mode. */
export async function getVendorForSgo(sgoOrgId: string, vendorId: string, actor: VendorSgoActor, dbOrTx?: DbOrTx): Promise<SgoVendorCard> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, "viewer");
  const vendor = await resolveVendor(db, vendorId);
  if (!vendor || vendor.mode !== actor.mode) throw notFound("Vendor");
  return toSgoVendorCard(vendor, await getSgoVendorApproval(db, sgoOrgId, vendor.id));
}

/** Every vendor this SGO made a decision about, in the actor's mode, most recent first. Any staff member. */
export async function listSgoVendorApprovals(sgoOrgId: string, actor: VendorSgoActor, dbOrTx?: DbOrTx): Promise<SgoVendorCard[]> {
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, "viewer");
  const a = schema.sgoVendorApprovals;
  const rows = await db
    .select({ vendor: schema.vendors, approval: a })
    .from(a)
    .innerJoin(schema.vendors, eq(schema.vendors.id, a.vendorId))
    .where(and(eq(a.sgoOrgId, sgoOrgId), eq(schema.vendors.mode, actor.mode), isNull(schema.vendors.mergedIntoId)))
    .orderBy(desc(a.decidedAt), desc(a.id));
  return rows.map((r) => toSgoVendorCard(r.vendor, { status: r.approval.status, basis: r.approval.basis, decidedBy: r.approval.decidedBy, decidedAt: r.approval.decidedAt }));
}

/** A vendor on the SGO's vendor list: the card plus what this organization's families asked it to pay. */
export interface SgoVendorListItem extends SgoVendorCard {
  /** Requests families sent to this SGO naming the vendor (any status, not drafts). */
  requestCount: number;
  /** Of those, the ones still open (sent, in review, waiting on the family, approved or paid). */
  openCount: number;
  /** Sum of the approvals that stand (approved, paid, or closed after payment). */
  approvedCents: number;
  lastRequestAt: Date | null;
}

export type SgoVendorFilter = "all" | "no_decision" | "pre_approved" | "blocked";
export const SGO_VENDOR_FILTERS: readonly SgoVendorFilter[] = ["all", "no_decision", "pre_approved", "blocked"];

const OPEN_FOR_VENDOR_LIST: readonly string[] = ["submitted", "in_review", "more_info", "approved", "paid"];

/**
 * The vendors this SGO deals with, in the actor's mode: every vendor its families named in a request sent to it, and
 * every vendor it made a decision about. Never another SGO's vendors (a vendor only another organization's families
 * named is not listed and `vendorId` answers an empty list). Open requests first, then the most recent. Any staff
 * member.
 */
export async function listSgoVendors(
  sgoOrgId: string,
  params: { filter?: SgoVendorFilter; query?: string | null; vendorId?: string | null; limit?: number },
  actor: VendorSgoActor,
  dbOrTx?: DbOrTx,
): Promise<SgoVendorListItem[]> {
  const filter = params?.filter ?? "all";
  if (!SGO_VENDOR_FILTERS.includes(filter)) throw invalid("Unknown filter.", { fields: { filter: "Unknown." } });
  const limit = params?.limit ?? 200;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw invalid("limit must be between 1 and 500");
  const vendorId = params?.vendorId ?? null;
  if (vendorId !== null && (typeof vendorId !== "string" || vendorId.length === 0 || vendorId.length > 128)) return [];
  const db = dbOrTx ?? (await getDb());
  await requireSgoStaff(db, sgoOrgId, actor, "viewer");
  const r = schema.purchaseRequests;
  const a = schema.sgoVendorApprovals;
  const requestRows = await db
    .select({ vendorId: r.vendorId, status: r.status, approvedAmountCents: r.approvedAmountCents, closeReason: r.closeReason, submittedAt: r.submittedAt })
    .from(r)
    .where(and(eq(r.sgoOrgId, sgoOrgId), eq(r.mode, actor.mode), isNotNull(r.submittedAt), vendorId ? eq(r.vendorId, vendorId) : undefined));
  const approvalRows = await db
    .select()
    .from(a)
    .where(and(eq(a.sgoOrgId, sgoOrgId), vendorId ? eq(a.vendorId, vendorId) : undefined));
  const ids = [...new Set([...requestRows.map((x) => x.vendorId), ...approvalRows.map((x) => x.vendorId)])];
  if (ids.length === 0) return [];
  const q = typeof params?.query === "string" ? normalizeVendorName(cleanLine(params.query)) : "";
  const v = schema.vendors;
  const vendors = await db
    .select()
    .from(v)
    .where(and(inArray(v.id, ids), eq(v.mode, actor.mode), isNull(v.mergedIntoId), q ? ilike(v.normalizedName, `%${escapeLike(q)}%`) : undefined));
  const approvals = new Map(approvalRows.map((x) => [x.vendorId, x]));
  const items = vendors.map((vendor): SgoVendorListItem => {
    const ap = approvals.get(vendor.id);
    const mine = requestRows.filter((x) => x.vendorId === vendor.id);
    const stands = (x: (typeof mine)[number]) => x.status === "approved" || x.status === "paid" || (x.status === "closed" && x.closeReason === "completed");
    const last = mine.reduce<Date | null>((m, x) => (x.submittedAt && (!m || x.submittedAt > m) ? x.submittedAt : m), null);
    return {
      ...toSgoVendorCard(vendor, ap ? { status: ap.status, basis: ap.basis, decidedBy: ap.decidedBy, decidedAt: ap.decidedAt } : null),
      requestCount: mine.length,
      openCount: mine.filter((x) => OPEN_FOR_VENDOR_LIST.includes(x.status)).length,
      approvedCents: mine.filter(stands).reduce((sum, x) => sum + (x.approvedAmountCents ?? 0), 0),
      lastRequestAt: last,
    };
  });
  const decision = (i: SgoVendorListItem) => (i.approval && i.approval.status !== "none" ? i.approval.status : null);
  return items
    .filter((i) => filter === "all" || (filter === "no_decision" ? decision(i) === null : decision(i) === filter))
    .sort((x, y) => Number(y.openCount > 0) - Number(x.openCount > 0) || (y.lastRequestAt?.getTime() ?? 0) - (x.lastRequestAt?.getTime() ?? 0) || x.name.localeCompare(y.name) || x.id.localeCompare(y.id))
    .slice(0, limit);
}

export interface AdminVendorItem {
  vendor: VendorRow;
  requestCount: number;
}

/** The directory for platform admins: filter by mode, status and name; with how many requests name each vendor. */
export async function listVendorsForAdmin(params: { mode: Mode; status?: VendorStatus; query?: string; limit?: number }, actor: VendorActor, dbOrTx?: DbOrTx): Promise<AdminVendorItem[]> {
  const db = dbOrTx ?? (await getDb());
  await assertPlatformAdmin(await loadUser(db, actor.userId), db);
  if (params.mode !== "test" && params.mode !== "live") throw invalid("Unknown mode.");
  const limit = params.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalid("limit must be between 1 and 200");
  const q = typeof params.query === "string" ? cleanLine(params.query) : "";
  const v = schema.vendors;
  const rows = await db
    .select({ vendor: v, requestCount: count(schema.purchaseRequests.id) })
    .from(v)
    .leftJoin(schema.purchaseRequests, eq(schema.purchaseRequests.vendorId, v.id))
    .where(and(eq(v.mode, params.mode), isNull(v.mergedIntoId), params.status ? eq(v.status, params.status) : undefined, q ? ilike(v.normalizedName, `%${escapeLike(normalizeVendorName(q))}%`) : undefined))
    .groupBy(v.id)
    .orderBy(desc(v.createdAt), desc(v.id))
    .limit(limit);
  return rows.map((r) => ({ vendor: r.vendor, requestCount: Number(r.requestCount) }));
}

/* -------------------------------------------------------------------------------- platform admin */

const noteSchema = z
  .string({ error: "Give a reason." })
  .refine((v) => !hasUnsafeChars(v.replace(/[\t\r\n]/g, " ")), "The text contains characters that are not allowed.")
  .transform((v) => v.trim())
  .pipe(z.string().min(3, "Give a reason.").max(VENDOR_LIMITS.statusNote, `At most ${VENDOR_LIMITS.statusNote} characters.`));

/**
 * A platform admin sets the vendor's platform status: `verified` (it exists as named), `blocked` (no new requests may
 * name it; requests already sent stay with their SGOs, and approval refuses a blocked vendor) or back to `new`
 * (unblock). Audited as "vendor.status" with the reason.
 */
export async function setVendorStatus(vendorId: string, status: VendorStatus, note: string, actor: VendorActor, dbOrTx?: DbOrTx): Promise<VendorRow> {
  if (status !== "new" && status !== "verified" && status !== "blocked") throw invalid("Unknown vendor status.", { fields: { status: "Unknown." } });
  const reason = noteSchema.safeParse(note);
  if (!reason.success) throw invalid("Give a reason.", { fields: fieldsOf(reason.error, "note") });
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const admin = await loadUser(tx, actor.userId);
    await assertPlatformAdmin(admin, tx);
    const [vendor] = typeof vendorId === "string" && vendorId ? await tx.select().from(schema.vendors).where(eq(schema.vendors.id, vendorId)).for("update").limit(1) : [];
    if (!vendor) throw notFound("Vendor");
    if (vendor.mergedIntoId) throw conflict("This vendor was merged into another one. Change that one instead.", { reason: "vendor_merged" });
    const at = now();
    const [updated] = await tx
      .update(schema.vendors)
      .set({ status, statusNote: reason.data, statusChangedBy: admin.id, statusChangedAt: at, updatedAt: at })
      .where(eq(schema.vendors.id, vendor.id))
      .returning();
    await audit({ actor: { type: "user", id: admin.id }, action: "vendor.status", target: { type: "vendor", id: vendor.id }, metadata: { from: vendor.status, to: status, note: reason.data, mode: vendor.mode }, request: actor.request ?? null }, tx);
    return updated;
  });
}

export interface MergeVendorsResult {
  survivor: VendorRow;
  movedRequests: number;
  movedApprovals: number;
  /** SGO approvals left on the duplicate because the SGO already had a decision about the survivor (the survivor's stands). */
  conflictingApprovals: number;
}

/**
 * A platform admin merges a duplicate vendor into another (same mode). Requests and SGO approvals move to the
 * survivor (an SGO that already decided about the survivor keeps that decision); details the survivor lacks are
 * copied; a claim moves if the survivor has none. The duplicate keeps its row, pointing at the survivor. Audited as
 * "vendor.merge".
 */
export async function mergeVendors(duplicateId: string, survivorId: string, note: string, actor: VendorActor, dbOrTx?: DbOrTx): Promise<MergeVendorsResult> {
  const reason = noteSchema.safeParse(note);
  if (!reason.success) throw invalid("Give a reason.", { fields: fieldsOf(reason.error, "note") });
  if (duplicateId === survivorId) throw invalid("Choose two different vendors.");
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const admin = await loadUser(tx, actor.userId);
    await assertPlatformAdmin(admin, tx);
    const v = schema.vendors;
    const rows = await tx
      .select()
      .from(v)
      .where(inArray(v.id, [String(duplicateId), String(survivorId)]))
      .orderBy(asc(v.id))
      .for("update");
    const dup = rows.find((r) => r.id === duplicateId);
    const survivor = rows.find((r) => r.id === survivorId);
    if (!dup || !survivor) throw notFound("Vendor");
    if (dup.mergedIntoId || survivor.mergedIntoId) throw conflict("One of these vendors was already merged.", { reason: "vendor_merged" });
    if (dup.mode !== survivor.mode) throw conflict("Sandbox and live vendors cannot be merged.", { reason: "mode_mismatch" });
    if (dup.claimedByOrgId && survivor.claimedByOrgId && dup.claimedByOrgId !== survivor.claimedByOrgId) {
      throw conflict("The two vendors were claimed by different businesses. Resolve the claims first.", { reason: "claims_differ" });
    }
    const at = now();
    // The duplicate leaves the host index first, so the survivor can take its website.
    await tx.update(v).set({ mergedIntoId: survivor.id, mergedAt: at, updatedAt: at }).where(eq(v.id, dup.id));

    const patch: Partial<VendorRow> = {};
    if (!survivor.websiteHost && dup.websiteHost) Object.assign(patch, { websiteUrl: dup.websiteUrl, websiteHost: dup.websiteHost });
    if (!survivor.contactEmail && dup.contactEmail) patch.contactEmail = dup.contactEmail;
    if (!survivor.contactPhone && dup.contactPhone) patch.contactPhone = dup.contactPhone;
    if (!survivor.city && dup.city) patch.city = dup.city;
    if (!survivor.state && dup.state) patch.state = dup.state;
    if (!survivor.claimedByOrgId && dup.claimedByOrgId) Object.assign(patch, { claimedByOrgId: dup.claimedByOrgId, claimedAt: dup.claimedAt, claimedBy: dup.claimedBy });
    if (!survivor.refundTermsAcceptedAt && dup.refundTermsAcceptedAt) {
      Object.assign(patch, { refundTermsAcceptedAt: dup.refundTermsAcceptedAt, refundTermsAcceptedBy: dup.refundTermsAcceptedBy, refundTermsCopyVersion: dup.refundTermsCopyVersion, refundTermsSha256: dup.refundTermsSha256 });
    }
    if (dup.status === "blocked" && survivor.status !== "blocked") Object.assign(patch, { status: "blocked" as const, statusNote: `Blocked because a merged duplicate was blocked: ${dup.statusNote ?? ""}`.trim(), statusChangedBy: admin.id, statusChangedAt: at });
    const [updatedSurvivor] = await tx
      .update(v)
      .set({ ...patch, updatedAt: at })
      .where(eq(v.id, survivor.id))
      .returning();

    const moved = await tx.update(schema.purchaseRequests).set({ vendorId: survivor.id, updatedAt: at }).where(eq(schema.purchaseRequests.vendorId, dup.id)).returning({ id: schema.purchaseRequests.id });
    const a = schema.sgoVendorApprovals;
    const dupApprovals = await tx.select().from(a).where(eq(a.vendorId, dup.id));
    let movedApprovals = 0;
    let conflicting = 0;
    for (const ap of dupApprovals) {
      const [existing] = await tx
        .select({ id: a.id })
        .from(a)
        .where(and(eq(a.sgoOrgId, ap.sgoOrgId), eq(a.vendorId, survivor.id)))
        .limit(1);
      if (existing) {
        conflicting++;
        continue;
      }
      await tx.update(a).set({ vendorId: survivor.id, updatedAt: at }).where(eq(a.id, ap.id));
      movedApprovals++;
    }
    await audit(
      {
        actor: { type: "user", id: admin.id },
        action: "vendor.merge",
        target: { type: "vendor", id: survivor.id },
        metadata: { duplicateId: dup.id, note: reason.data, movedRequests: moved.length, movedApprovals, conflictingApprovals: conflicting, mode: dup.mode },
        request: actor.request ?? null,
      },
      tx,
    );
    return { survivor: updatedSurvivor, movedRequests: moved.length, movedApprovals, conflictingApprovals: conflicting };
  });
}

/**
 * Links a vendor to the business organization that signed up for it. Platform admins only: the business's control of
 * the vendor (its website, its staff) is confirmed outside this function, because a self-service claim would let
 * anyone attach themselves to a vendor that families pay. Audited as "vendor.claim".
 */
export async function claimVendor(vendorId: string, businessOrgId: string, actor: VendorActor, dbOrTx?: DbOrTx): Promise<VendorRow> {
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const admin = await loadUser(tx, actor.userId);
    await assertPlatformAdmin(admin, tx);
    const [org] = typeof businessOrgId === "string" && businessOrgId ? await tx.select().from(schema.organizations).where(eq(schema.organizations.id, businessOrgId)).limit(1) : [];
    if (!org || org.type !== "business") throw notFound("Business");
    const [vendor] = typeof vendorId === "string" && vendorId ? await tx.select().from(schema.vendors).where(eq(schema.vendors.id, vendorId)).for("update").limit(1) : [];
    if (!vendor) throw notFound("Vendor");
    if (vendor.mergedIntoId) throw conflict("This vendor was merged into another one. Claim that one instead.", { reason: "vendor_merged" });
    if (vendor.claimedByOrgId === org.id) return vendor;
    if (vendor.claimedByOrgId) throw conflict("Another business already claimed this vendor.", { reason: "already_claimed" });
    const at = now();
    const [updated] = await tx.update(schema.vendors).set({ claimedByOrgId: org.id, claimedAt: at, claimedBy: admin.id, updatedAt: at }).where(eq(schema.vendors.id, vendor.id)).returning();
    await audit({ actor: { type: "user", id: admin.id }, orgId: org.id, action: "vendor.claim", target: { type: "vendor", id: vendor.id }, metadata: { businessOrgId: org.id, mode: vendor.mode }, request: actor.request ?? null }, tx);
    return updated;
  });
}
