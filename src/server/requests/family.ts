/**
 * The family side of a purchase request: draft, documents, income check, statement, submission, answers and
 * cancellation. Every function takes the acting person and checks household access itself (owner or a linked adult;
 * attaching an income check is owner-only because each of its paths ends in the owner's sharing permission). Another
 * household's request is reported as not found.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { REQUEST_CATEGORIES, REQUEST_DOCUMENT_KINDS, type Mode, type PaymentRoute, type PurchaseRequestStatus, type RequestCategory, type RequestDeclineCode, type RequestDocumentKind, type VendorKind, type VerificationStatus } from "@/db/schema";
import { now } from "@/lib/clock";
import { sha256Hex } from "@/lib/crypto";
import { AppError, conflict, forbidden, invalid, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit } from "@/server/audit";
import { assertHouseholdAccess } from "@/server/auth";
import { grantConsent, renderConsent, type ConsentLocale, type RenderedConsent } from "@/server/consents";
import { householdCan } from "@/server/households";
import { enforceRateLimit } from "@/server/ratelimit";
import { requestPolicyOf, type SgoRequestPolicy } from "@/server/sgos";
import { purgeObject, putObject, validateUpload } from "@/server/storage";
import { charLength, cleanLine, findOrCreateVendor, hasUnsafeChars, parseWebsite, resolveVendor, vendorUsableByHousehold, type VendorInput, type VendorRow } from "@/server/vendors";
import {
  createVerification,
  FAMILY_VERIFICATION_PATH,
  findReusableResult,
  previewPassportConsent,
  reuseResult,
  startVerification,
  type ReuseResultInput,
} from "@/server/verifications";
import { categoryLabel } from "./categories";
import { receiptOutstanding } from "./amounts";
import { familyNextStep, familyStatusText, type Bilingual, type FamilyNextStep } from "./copy";
import {
  applyTransition,
  familyAuditActor,
  isSafeId,
  loadUserOr,
  recordRequestEvent,
  requireFamilyRequest,
  sgoDisplayName,
  usd,
  type RequestDocumentRow,
  type RequestFamilyActor,
  type RequestRow,
} from "./internal";
import {
  defaultRequestMode,
  DRAFT_RATE_LIMIT,
  FAMILY_CANCELABLE_STATUSES,
  FAMILY_DOCUMENT_STATUSES,
  MAX_RECEIPTS_PER_REQUEST,
  MAX_REQUEST_CENTS,
  REQUEST_LIMITS,
} from "./policy";
import { listReceipts } from "./receipts";
import { verificationUsable } from "./state";
import { syncRequestWithVerification } from "./sync";

/* ------------------------------------------------------------------------------------------ input */

function isIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

const blankToNull = (v: unknown) => (v === undefined ? undefined : v === null || (typeof v === "string" && v.trim() === "") ? null : v);

const isoDate = z.preprocess(blankToNull, z.string().refine(isIsoDate, "Enter a date as YYYY-MM-DD.").nullable());

const descriptionSchema = z
  .string({ error: "Describe the expense." })
  .refine((v) => !hasUnsafeChars(v), "The description contains characters that are not allowed.")
  .transform((v) => v.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim())
  .refine((v) => charLength(v) >= REQUEST_LIMITS.description.min, "Describe the expense.")
  .refine((v) => charLength(v) <= REQUEST_LIMITS.description.max, `Keep the description to ${REQUEST_LIMITS.description.max} characters.`);

const referenceSchema = z.preprocess(
  blankToNull,
  z
    .string()
    .refine((v) => !hasUnsafeChars(v), "The reference contains characters that are not allowed.")
    .transform(cleanLine)
    .refine((v) => charLength(v) <= REQUEST_LIMITS.vendorReference, `At most ${REQUEST_LIMITS.vendorReference} characters.`)
    .nullable(),
);

const priceUrlSchema = z.preprocess(
  blankToNull,
  z
    .string()
    .transform((v, ctx) => {
      const parsed = parseWebsite(v);
      if (!parsed) {
        ctx.addIssue({ code: "custom", message: "Enter the price page as a web address." });
        return z.NEVER;
      }
      return parsed.url;
    })
    .nullable(),
);

const fieldsSchema = z.strictObject({
  category: z.enum(REQUEST_CATEGORIES as [RequestCategory, ...RequestCategory[]], { error: "Choose what kind of expense this is." }),
  description: descriptionSchema,
  amountCents: z
    .number({ error: "Enter the amount in whole cents." })
    .int("Enter the amount in whole cents.")
    .positive("The amount must be more than zero.")
    .max(MAX_REQUEST_CENTS, "The amount is larger than this service accepts."),
  servicePeriodStart: isoDate.optional(),
  servicePeriodEnd: isoDate.optional(),
  vendorReference: referenceSchema.optional(),
  vendorPriceUrl: priceUrlSchema.optional(),
  alreadyPaid: z.boolean().optional(),
  chargedByStudentSchool: z.boolean().optional(),
});

const vendorChoiceSchema = z.union([z.strictObject({ vendorId: z.string().min(1).max(128) }), z.record(z.string(), z.unknown())]);

export interface CreateDraftInput {
  householdId: string;
  studentMemberId: string;
  sgoOrgId: string;
  /** Default: defaultRequestMode(). */
  mode?: Mode;
  /** A vendor picked from searchVendors, or the details of a vendor the family names. */
  vendor: { vendorId: string } | VendorInput;
  category: RequestCategory;
  description: string;
  /** The vendor's actual price for this student, in cents. */
  amountCents: number;
  servicePeriodStart?: string | null;
  servicePeriodEnd?: string | null;
  vendorReference?: string | null;
  vendorPriceUrl?: string | null;
  alreadyPaid?: boolean;
  chargedByStudentSchool?: boolean;
}

export type UpdateDraftPatch = Partial<Omit<CreateDraftInput, "householdId" | "sgoOrgId" | "mode">>;

function validationError(error: z.ZodError, message: string, prefix = ""): never {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[`${prefix}${issue.path.join(".")}` || "request"] ??= issue.message;
  throw invalid(message, { fields });
}

/** Upper-case letters and digits of a vendor reference: "inv-2027 / 0042" and "INV20270042" match. */
export function vendorReferenceKey(reference: string | null): string | null {
  if (!reference) return null;
  const key = reference
    .normalize("NFKD")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  return key.length > 0 ? key : null;
}

function checkPeriod(start: string | null, end: string | null): void {
  if (end && !start) throw invalid("Enter when the service starts.", { fields: { servicePeriodStart: "Required when an end date is given." } });
  if (start && end) {
    if (end < start) throw invalid("The service period ends before it starts.", { fields: { servicePeriodEnd: "Must be on or after the start date." } });
    const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000;
    if (days > REQUEST_LIMITS.servicePeriodDays) throw invalid("The service period is too long for one request.", { fields: { servicePeriodEnd: `At most ${REQUEST_LIMITS.servicePeriodDays} days.` } });
  }
}

/* ---------------------------------------------------------------------------------- SGO choice */

interface AcceptingSgo {
  orgId: string;
  name: string;
  state: string;
  policy: SgoRequestPolicy;
}

/** The SGO, if it accepts requests from a household in `state`; otherwise not_found (an SGO's settings are not probed). */
async function acceptingSgo(db: DbOrTx, sgoOrgId: string, state: string | null): Promise<AcceptingSgo> {
  if (!isSafeId(sgoOrgId)) throw notFound("Organization");
  const [row] = await db
    .select({ org: schema.organizations, profile: schema.sgoProfiles })
    .from(schema.sgoProfiles)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.sgoProfiles.orgId))
    .where(and(eq(schema.sgoProfiles.orgId, sgoOrgId), eq(schema.organizations.type, "sgo")))
    .limit(1);
  if (!row || !row.profile.acceptsRequests || row.org.status !== "active" || !state || row.profile.state !== state) throw notFound("Organization");
  return { orgId: row.org.id, name: row.profile.displayName || row.org.name, state: row.profile.state, policy: requestPolicyOf(row.profile) };
}

function assertCategoryAllowed(policy: SgoRequestPolicy, category: RequestCategory): void {
  if (policy.allowedCategories !== null && !policy.allowedCategories.includes(category)) {
    throw invalid("This organization does not take requests for this kind of expense.", { fields: { category: "Not accepted by this organization." } });
  }
}

async function requireStudent(db: DbOrTx, householdId: string, memberId: string): Promise<{ id: string; firstName: string; lastName: string }> {
  const hm = schema.householdMembers;
  const [m] = isSafeId(memberId)
    ? await db
        .select({ id: hm.id, firstName: hm.firstName, lastName: hm.lastName, kind: hm.kind })
        .from(hm)
        .where(and(eq(hm.id, memberId), eq(hm.householdId, householdId), isNull(hm.removedAt)))
        .limit(1)
    : [];
  if (!m || m.kind !== "student") throw invalid("Choose a student in your household.", { fields: { studentMemberId: "Not a student in this household." } });
  return { id: m.id, firstName: m.firstName, lastName: m.lastName };
}

async function chooseVendor(db: DbOrTx, choice: unknown, householdId: string, mode: Mode, userId: string): Promise<VendorRow> {
  const parsed = vendorChoiceSchema.safeParse(choice);
  if (!parsed.success) throw invalid("Choose or name the vendor.", { fields: { vendor: "Required." } });
  if ("vendorId" in parsed.data && typeof parsed.data.vendorId === "string" && Object.keys(parsed.data).length === 1) {
    return vendorUsableByHousehold(db, parsed.data.vendorId, householdId, mode);
  }
  // Untrusted shape: findOrCreateVendor validates every field (strictly) before using it.
  const { vendor } = await findOrCreateVendor(parsed.data as unknown as VendorInput, { mode, createdByUserId: userId }, db);
  const survivor = (await resolveVendor(db, vendor.id)) ?? vendor;
  if (survivor.status === "blocked") throw conflict("Requests to this vendor cannot be sent through this service.", { reason: "vendor_blocked" });
  return survivor;
}

/* ------------------------------------------------------------------------------------------ views */

export interface FamilyRequestDocument {
  id: string;
  kind: RequestDocumentKind;
  filename: string;
  contentType: string;
  size: number;
  uploadedBy: "family" | "sgo";
  createdAt: Date;
}

export interface FamilyRequestView {
  id: string;
  mode: Mode;
  status: PurchaseRequestStatus;
  statusText: Bilingual;
  householdId: string;
  sgo: { id: string; name: string };
  vendor: { id: string; name: string; kind: VendorKind; websiteHost: string | null };
  student: { id: string; firstName: string; lastName: string };
  category: RequestCategory;
  categoryLabel: Bilingual;
  description: string;
  amountCents: number;
  servicePeriodStart: string | null;
  servicePeriodEnd: string | null;
  vendorReference: string | null;
  vendorPriceUrl: string | null;
  alreadyPaid: boolean;
  chargedByStudentSchool: boolean;
  documents: FamilyRequestDocument[];
  verification: { id: string; status: VerificationStatus; usable: boolean; familyPath: string } | null;
  studentNotCovered: boolean;
  moreInfo: { message: string; requestedAt: string } | null;
  moreInfoAnswer: string | null;
  /** What the organization decided. Never its internal notes. */
  decision: { approvedAmountCents: number | null; route: PaymentRoute | null; declineCode: RequestDeclineCode | null; declineReason: string | null; decidedAt: Date | null } | null;
  statement: { consentId: string; grantedAt: Date | null } | null;
  /** What the organization recorded as paid (never how much the family owes: families never pay). */
  payment: { paidAmountCents: number; paidAt: Date | null } | null;
  /** The family's and staff's receipts for this request, with what the organization decided. */
  receipts: Array<{ id: string; amountCents: number; status: "submitted" | "accepted" | "rejected"; acceptedAmountCents: number | null; rejectReason: string | null; createdAt: Date }>;
  /** The one thing to do next. */
  nextStep: FamilyNextStep;
  canUploadReceipt: boolean;
  canEdit: boolean;
  canCancel: boolean;
  createdAt: Date;
  submittedAt: Date | null;
  updatedAt: Date;
}

function toDocumentView(d: RequestDocumentRow): FamilyRequestDocument {
  return { id: d.id, kind: d.kind, filename: d.filename, contentType: d.contentType, size: d.size, uploadedBy: d.uploadedByType, createdAt: d.createdAt };
}

async function activeDocuments(db: DbOrTx, requestId: string): Promise<RequestDocumentRow[]> {
  return db
    .select()
    .from(schema.requestDocuments)
    .where(and(eq(schema.requestDocuments.requestId, requestId), isNull(schema.requestDocuments.removedAt)))
    .orderBy(asc(schema.requestDocuments.createdAt), asc(schema.requestDocuments.id));
}

export async function buildFamilyRequestView(db: DbOrTx, r: RequestRow): Promise<FamilyRequestView> {
  const at = now();
  const [vendor] = await db.select().from(schema.vendors).where(eq(schema.vendors.id, r.vendorId)).limit(1);
  const [student] = await db
    .select({ id: schema.householdMembers.id, firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(schema.householdMembers)
    .where(eq(schema.householdMembers.id, r.studentMemberId))
    .limit(1);
  const [v] = r.verificationId
    ? await db.select({ id: schema.verifications.id, status: schema.verifications.status, expiresAt: schema.verifications.expiresAt }).from(schema.verifications).where(eq(schema.verifications.id, r.verificationId)).limit(1)
    : [];
  const [consent] = r.statementConsentId ? await db.select({ id: schema.consents.id, grantedAt: schema.consents.grantedAt }).from(schema.consents).where(eq(schema.consents.id, r.statementConsentId)).limit(1) : [];
  const orgName = await sgoDisplayName(db, r.sgoOrgId);
  const usable = v ? verificationUsable(v, at) : false;
  const decided = r.status === "approved" || r.status === "declined" || r.status === "paid" || r.status === "closed";
  const receipts = await listReceipts(db, r.id);
  const receiptOpen = receiptOutstanding(r);
  return {
    id: r.id,
    mode: r.mode,
    status: r.status,
    statusText: familyStatusText(r.status, { orgName, declineCode: r.declineCode, approvedAmountCents: r.approvedAmountCents, studentNotCovered: r.studentNotCovered, needsIncomeCheck: !usable, closeReason: r.closeReason }),
    householdId: r.householdId,
    sgo: { id: r.sgoOrgId, name: orgName },
    vendor: { id: r.vendorId, name: vendor?.name ?? "", kind: vendor?.kind ?? "other", websiteHost: vendor?.websiteHost ?? null },
    student: { id: r.studentMemberId, firstName: student?.firstName ?? "", lastName: student?.lastName ?? "" },
    category: r.category,
    categoryLabel: { en: categoryLabel(r.category, "en"), es: categoryLabel(r.category, "es") },
    description: r.description,
    amountCents: r.amountCents,
    servicePeriodStart: r.servicePeriodStart,
    servicePeriodEnd: r.servicePeriodEnd,
    vendorReference: r.vendorReference,
    vendorPriceUrl: r.vendorPriceUrl,
    alreadyPaid: r.alreadyPaid,
    chargedByStudentSchool: r.chargedByStudentSchool,
    documents: (await activeDocuments(db, r.id)).map(toDocumentView),
    verification: v ? { id: v.id, status: v.status, usable, familyPath: FAMILY_VERIFICATION_PATH(v.id) } : null,
    studentNotCovered: r.studentNotCovered,
    moreInfo: r.moreInfo ? { message: r.moreInfo.message, requestedAt: r.moreInfo.requestedAt } : null,
    moreInfoAnswer: r.moreInfoAnswer,
    decision: decided
      ? { approvedAmountCents: r.approvedAmountCents, route: r.route, declineCode: r.declineCode, declineReason: r.declineCode === "sgo_declined" ? r.declineReason : null, decidedAt: r.decidedAt }
      : null,
    statement: consent ? { consentId: consent.id, grantedAt: consent.grantedAt } : null,
    payment: r.paidAmountCents !== null ? { paidAmountCents: r.paidAmountCents, paidAt: r.paidAt } : null,
    receipts: receipts.map((x) => ({ id: x.id, amountCents: x.amountCents, status: x.status, acceptedAmountCents: x.acceptedAmountCents, rejectReason: x.rejectReason, createdAt: x.createdAt })),
    nextStep: familyNextStep({
      status: r.status,
      orgName,
      needsIncomeCheck: !usable || r.studentNotCovered || v?.status === "pending",
      receiptNeeded: receiptOpen,
      receiptUnderReview: receiptOpen && receipts.some((x) => x.status === "submitted"),
      receiptDueAt: r.receiptDueAt,
      at,
    }),
    canUploadReceipt: (r.status === "paid" || (r.status === "approved" && r.route === "family_reimbursement")) && receipts.length < MAX_RECEIPTS_PER_REQUEST,
    canEdit: r.status === "draft",
    canCancel: FAMILY_CANCELABLE_STATUSES.includes(r.status),
    createdAt: r.createdAt,
    submittedAt: r.submittedAt,
    updatedAt: r.updatedAt,
  };
}

/* --------------------------------------------------------------------------------------- SGO list */

export interface AcceptingSgoView {
  orgId: string;
  name: string;
  /** The organization's own short public note about what it funds. */
  note: string | null;
  allowedCategories: RequestCategory[] | null;
  /** The household has an eligible, unexpired income check with this organization. */
  hasUsableResult: boolean;
  /** The household has an income check with this organization that is still in progress. */
  hasCheckInProgress: boolean;
  /** An eligible result with another organization could be reused here (with a new permission). */
  canReuseResult: boolean;
}

/**
 * The SGOs that accept purchase requests from a household in its State, each with its public note and whether the
 * household already has a usable result there. Empty while the household has no State on file. Any adult of the
 * household.
 */
export async function listSgosAcceptingRequests(householdId: string, actor: RequestFamilyActor, opts: { mode?: Mode } = {}, dbOrTx?: DbOrTx): Promise<AcceptingSgoView[]> {
  const mode = opts.mode ?? defaultRequestMode();
  if (mode !== "test" && mode !== "live") throw invalid("Unknown mode.");
  const db = dbOrTx ?? (await getDb());
  const user = await loadUserOr(db, actor?.userId, () => notFound("Household"));
  const { household } = await assertHouseholdAccess(user, householdId, db);
  if (!household.state) return [];
  const rows = await db
    .select({ org: schema.organizations, profile: schema.sgoProfiles })
    .from(schema.sgoProfiles)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.sgoProfiles.orgId))
    .where(and(eq(schema.organizations.type, "sgo"), eq(schema.organizations.status, "active"), eq(schema.sgoProfiles.acceptsRequests, true), eq(schema.sgoProfiles.state, household.state)))
    .orderBy(asc(schema.sgoProfiles.displayName), asc(schema.organizations.id));
  const v = schema.verifications;
  const mine = await db
    .select({ orgId: v.orgId, status: v.status, expiresAt: v.expiresAt })
    .from(v)
    .where(and(eq(v.householdId, household.id), eq(v.mode, mode), inArray(v.status, ["eligible", "pending", "needs_review"])));
  const at = now();
  const out: AcceptingSgoView[] = [];
  for (const { org, profile } of rows) {
    const policy = requestPolicyOf(profile);
    const own = mine.filter((m) => m.orgId === org.id);
    const hasUsableResult = own.some((m) => m.status === "eligible" && (m.expiresAt === null || m.expiresAt.getTime() > at.getTime()));
    out.push({
      orgId: org.id,
      name: profile.displayName || org.name,
      note: policy.requestNote,
      allowedCategories: policy.allowedCategories,
      hasUsableResult,
      hasCheckInProgress: own.some((m) => m.status === "pending" || m.status === "needs_review"),
      canReuseResult: !hasUsableResult && (await findReusableResult(household.id, org.id, { mode }, db)) !== null,
    });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ draft */

/**
 * Starts a draft request. The SGO must accept requests from the household's State and take this category; the
 * student must be a student member of the household; the vendor is one the household may pick (searchVendors) or the
 * details of a vendor the family names (deduplicated, never fetched). Any adult of the household. Rate-limited per
 * person (DRAFT_RATE_LIMIT). Audited as "request.create".
 */
export async function createDraft(input: CreateDraftInput, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<FamilyRequestView> {
  if (!input || typeof input !== "object") throw invalid("The request is not valid.");
  const mode = input.mode ?? defaultRequestMode();
  if (mode !== "test" && mode !== "live") throw invalid("Unknown mode.", { fields: { mode: "Must be test or live." } });
  const { householdId, studentMemberId, sgoOrgId, vendor: vendorChoice, mode: _mode, ...rest } = input;
  void _mode;
  const parsed = fieldsSchema.safeParse(rest);
  if (!parsed.success) validationError(parsed.error, "Check the request.");
  const data = parsed.data;
  checkPeriod(data.servicePeriodStart ?? null, data.servicePeriodEnd ?? null);

  const db = dbOrTx ?? (await getDb());
  const user = await loadUserOr(db, actor?.userId, () => notFound("Household"));
  const access = await assertHouseholdAccess(user, householdId, db);
  if (!householdCan(access.access, "add_documents")) throw forbidden();
  await enforceRateLimit(`request.draft:${user.id}`, { ...DRAFT_RATE_LIMIT, message: "Too many new requests." }, db);

  return db.transaction(async (tx) => {
    const household = access.household;
    const sgo = await acceptingSgo(tx, sgoOrgId, household.state);
    assertCategoryAllowed(sgo.policy, data.category);
    const student = await requireStudent(tx, household.id, studentMemberId);
    const vendor = await chooseVendor(tx, vendorChoice, household.id, mode, user.id);
    const at = now();
    const [row] = await tx
      .insert(schema.purchaseRequests)
      .values({
        id: newId("purchaseRequest"),
        mode,
        householdId: household.id,
        studentMemberId: student.id,
        sgoOrgId: sgo.orgId,
        vendorId: vendor.id,
        status: "draft",
        category: data.category,
        description: data.description,
        amountCents: data.amountCents,
        servicePeriodStart: data.servicePeriodStart ?? null,
        servicePeriodEnd: data.servicePeriodEnd ?? null,
        vendorReference: data.vendorReference ?? null,
        vendorReferenceKey: vendorReferenceKey(data.vendorReference ?? null),
        vendorPriceUrl: data.vendorPriceUrl ?? null,
        alreadyPaid: data.alreadyPaid ?? false,
        chargedByStudentSchool: data.chargedByStudentSchool ?? false,
        createdByUserId: user.id,
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    await recordRequestEvent(tx, row.id, "created", { type: "family", id: user.id }, { category: row.category, amountCents: row.amountCents, vendorId: vendor.id });
    await audit({ actor: familyAuditActor(actor), orgId: sgo.orgId, action: "request.create", target: { type: "purchase_request", id: row.id }, metadata: { mode, vendorId: vendor.id, category: row.category }, request: actor.request ?? null }, tx);
    return buildFamilyRequestView(tx, row);
  });
}

/**
 * Changes a draft. The organization and mode are fixed (cancel and start again to change them). Changing the student
 * keeps the income check; the check must list the new student before the SGO can review. Any adult of the household.
 */
export async function updateDraft(requestId: string, patch: UpdateDraftPatch, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<FamilyRequestView> {
  if (!patch || typeof patch !== "object" || Object.keys(patch).length === 0) throw invalid("Nothing to update.");
  const { vendor: vendorChoice, studentMemberId, ...rest } = patch;
  const parsed = fieldsSchema.partial().safeParse(rest);
  if (!parsed.success) validationError(parsed.error, "Check the request.");
  const data = parsed.data;
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r, user, access } = await requireFamilyRequest(tx, requestId, actor, "add_documents", { forUpdate: true });
    if (r.status !== "draft") throw conflict("Only a draft can be changed.", { reason: "not_draft" });
    const sgo = await acceptingSgo(tx, r.sgoOrgId, access.household.state);
    const next: Partial<RequestRow> = {};
    if (data.category !== undefined) {
      assertCategoryAllowed(sgo.policy, data.category);
      next.category = data.category;
    }
    if (data.description !== undefined) next.description = data.description;
    if (data.amountCents !== undefined) next.amountCents = data.amountCents;
    if (data.servicePeriodStart !== undefined) next.servicePeriodStart = data.servicePeriodStart;
    if (data.servicePeriodEnd !== undefined) next.servicePeriodEnd = data.servicePeriodEnd;
    if (data.vendorReference !== undefined) Object.assign(next, { vendorReference: data.vendorReference, vendorReferenceKey: vendorReferenceKey(data.vendorReference) });
    if (data.vendorPriceUrl !== undefined) next.vendorPriceUrl = data.vendorPriceUrl;
    if (data.alreadyPaid !== undefined) next.alreadyPaid = data.alreadyPaid;
    if (data.chargedByStudentSchool !== undefined) next.chargedByStudentSchool = data.chargedByStudentSchool;
    checkPeriod(next.servicePeriodStart !== undefined ? next.servicePeriodStart : r.servicePeriodStart, next.servicePeriodEnd !== undefined ? next.servicePeriodEnd : r.servicePeriodEnd);
    if (studentMemberId !== undefined) next.studentMemberId = (await requireStudent(tx, r.householdId, studentMemberId)).id;
    if (vendorChoice !== undefined) next.vendorId = (await chooseVendor(tx, vendorChoice, r.householdId, r.mode, user.id)).id;
    const [updated] = await tx
      .update(schema.purchaseRequests)
      .set({ ...next, updatedAt: now() })
      .where(eq(schema.purchaseRequests.id, r.id))
      .returning();
    await recordRequestEvent(tx, r.id, "draft.updated", { type: "family", id: user.id }, { fields: Object.keys(next).filter((k) => k !== "vendorReferenceKey").sort() });
    return buildFamilyRequestView(tx, updated);
  });
}

/* -------------------------------------------------------------------------------------- documents */

export interface AddRequestDocumentInput {
  kind: RequestDocumentKind;
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

/**
 * Attaches an invoice, quote, receipt or other file to a draft (or while the SGO asked for more information). PDFs
 * and images only, checked by their bytes (storage.validateUpload), encrypted under their own key. The same file twice
 * is recognized by its SHA-256 and not stored again. Any adult of the household. Audited as "request_document.upload".
 */
export async function addRequestDocument(requestId: string, input: AddRequestDocumentInput, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<{ document: FamilyRequestDocument; duplicate: boolean }> {
  if (!input || !(REQUEST_DOCUMENT_KINDS as readonly unknown[]).includes(input.kind)) throw invalid("Choose what kind of document this is.", { fields: { kind: "Invoice, quote, receipt or other." } });
  if (!(input.bytes instanceof Uint8Array)) throw invalid("Choose a file.", { fields: { bytes: "Missing file." } });
  const upload = validateUpload({ bytes: input.bytes, contentType: String(input.contentType ?? ""), filename: String(input.filename ?? "") });
  const sha256 = sha256Hex(input.bytes);
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r, user } = await requireFamilyRequest(tx, requestId, actor, "add_documents", { forUpdate: true });
    if (!FAMILY_DOCUMENT_STATUSES.includes(r.status)) throw conflict("Documents can be added only to a draft or when the organization asks for more information.", { reason: "documents_locked" });
    const docs = await activeDocuments(tx, r.id);
    const same = docs.find((d) => d.sha256 === sha256);
    if (same) return { document: toDocumentView(same), duplicate: true };
    if (docs.length >= REQUEST_LIMITS.documentsPerRequest) throw conflict(`A request can have at most ${REQUEST_LIMITS.documentsPerRequest} files. Remove one first.`, { reason: "too_many_documents" });
    const object = await putObject({ bytes: input.bytes, contentType: upload.contentType, purpose: "request_document", filename: upload.filename, orgId: r.sgoOrgId, householdId: r.householdId }, tx);
    const [doc] = await tx
      .insert(schema.requestDocuments)
      .values({
        id: newId("requestDocument"),
        requestId: r.id,
        householdId: r.householdId,
        kind: input.kind,
        objectId: object.id,
        sha256,
        filename: object.filename ?? upload.filename,
        contentType: upload.contentType,
        size: input.bytes.byteLength,
        uploadedByType: "family",
        uploadedByUserId: user.id,
        createdAt: now(),
      })
      .returning();
    await tx.update(schema.purchaseRequests).set({ updatedAt: now() }).where(eq(schema.purchaseRequests.id, r.id));
    await recordRequestEvent(tx, r.id, "document.added", { type: "family", id: user.id }, { documentId: doc.id, kind: doc.kind, sha256 });
    await audit({ actor: familyAuditActor(actor), orgId: r.sgoOrgId, action: "request_document.upload", target: { type: "request_document", id: doc.id }, metadata: { requestId: r.id, kind: doc.kind, sha256, size: doc.size }, request: actor.request ?? null }, tx);
    return { document: toDocumentView(doc), duplicate: false };
  });
}

/**
 * Takes a file back while the request is a draft (or answering a question). The bytes are purged after the change
 * commits; the row and the hash stay as the record. Only files the family uploaded.
 */
export async function removeRequestDocument(requestId: string, documentId: string, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<void> {
  const db = dbOrTx ?? (await getDb());
  const objectId = await db.transaction(async (tx) => {
    const { request: r, user } = await requireFamilyRequest(tx, requestId, actor, "add_documents", { forUpdate: true });
    if (!FAMILY_DOCUMENT_STATUSES.includes(r.status)) throw conflict("Documents can be removed only from a draft or when the organization asks for more information.", { reason: "documents_locked" });
    const d = schema.requestDocuments;
    const [doc] = isSafeId(documentId)
      ? await tx
          .select()
          .from(d)
          .where(and(eq(d.id, documentId), eq(d.requestId, r.id), isNull(d.removedAt)))
          .limit(1)
      : [];
    if (!doc || doc.uploadedByType !== "family") throw notFound("Document");
    await tx.update(d).set({ removedAt: now(), removedBy: user.id }).where(eq(d.id, doc.id));
    await recordRequestEvent(tx, r.id, "document.removed", { type: "family", id: user.id }, { documentId: doc.id, kind: doc.kind, sha256: doc.sha256 });
    await audit({ actor: familyAuditActor(actor), orgId: r.sgoOrgId, action: "request_document.remove", target: { type: "request_document", id: doc.id }, metadata: { requestId: r.id, sha256: doc.sha256 }, request: actor.request ?? null }, tx);
    return doc.objectId;
  });
  await purgeObject(objectId, "removed by the family before the request was decided", { actor: familyAuditActor(actor), request: actor.request ?? null });
}

/* ------------------------------------------------------------------------------------ income check */

export type AttachVerificationResult =
  /** An existing income check with this organization: eligible, or still in progress. */
  | { outcome: "linked"; verificationId: string; verificationStatus: VerificationStatus; familyPath: string; request: FamilyRequestView }
  /** An eligible result with another organization can be reused: show `consent`, then call confirmPassportReuse. */
  | {
      outcome: "reuse_available";
      verificationId: string;
      familyPath: string;
      source: { verificationId: string; orgName: string; decidedAt: Date; validUntil: string | null; provisional: boolean };
      consent: RenderedConsent;
      request: FamilyRequestView;
    }
  /** A new income check was started with this organization; continue it at `familyPath`. */
  | { outcome: "started"; verificationId: string; familyPath: string; request: FamilyRequestView };

/** An eligible result elsewhere usable for this student, or null. */
async function reusableFor(db: DbOrTx, r: RequestRow): Promise<Awaited<ReturnType<typeof findReusableResult>>> {
  const found = await findReusableResult(r.householdId, r.sgoOrgId, { mode: r.mode }, db);
  if (!found) return null;
  const [src] = await db.select({ studentMemberIds: schema.verifications.studentMemberIds }).from(schema.verifications).where(eq(schema.verifications.id, found.verificationId)).limit(1);
  if (!src || (src.studentMemberIds.length > 0 && !src.studentMemberIds.includes(r.studentMemberId))) return null;
  return found;
}

/**
 * Gives the request an income check with its SGO, reusing what the household already has. In order:
 *  1. an eligible, unexpired check with this SGO that lists the student, or one still in progress → linked;
 *  2. an eligible result with another SGO (passport) → a new check with this SGO is opened and the passport
 *     permission's exact words are returned (`reuse_available`); the family then calls confirmPassportReuse;
 *  3. otherwise a new check is created for this request (created by "request"), opened for this household, and the
 *     family continues it in the normal intake at `familyPath`.
 * Owner only. Allowed on a draft, and on a submitted request whose check can no longer be used or does not list the
 * student. Calling it again returns the current state.
 */
export async function attachVerification(requestId: string, actor: RequestFamilyActor, opts: { locale?: ConsentLocale } = {}, dbOrTx?: DbOrTx): Promise<AttachVerificationResult> {
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r, user, access } = await requireFamilyRequest(tx, requestId, actor, "grant_share_consent", { forUpdate: true });
    if (r.status !== "draft" && r.status !== "submitted") throw conflict("An income check can be attached only before the organization reviews the request.", { reason: "not_attachable" });
    const at = now();
    const locale: ConsentLocale = opts.locale ?? (access.household.locale === "es" ? "es" : "en");
    const v = schema.verifications;

    const current = r.verificationId ? (await tx.select().from(v).where(eq(v.id, r.verificationId)).limit(1))[0] : undefined;
    const currentUsable = current && verificationUsable(current, at) && !r.studentNotCovered && (current.status !== "eligible" || current.studentMemberIds.length === 0 || current.studentMemberIds.includes(r.studentMemberId));

    const link = async (verificationId: string, how: string): Promise<RequestRow> => {
      const [updated] = await tx.update(schema.purchaseRequests).set({ verificationId, studentNotCovered: false, updatedAt: now() }).where(eq(schema.purchaseRequests.id, r.id)).returning();
      await recordRequestEvent(tx, r.id, "verification.attached", { type: "family", id: user.id }, { verificationId, how });
      await audit({ actor: familyAuditActor(actor), orgId: r.sgoOrgId, action: "request.attach_verification", target: { type: "purchase_request", id: r.id }, metadata: { verificationId, how }, request: actor.request ?? null }, tx);
      return updated;
    };
    const finish = async (row: RequestRow): Promise<FamilyRequestView> => buildFamilyRequestView(tx, (await syncRequestWithVerification(tx, row.id)) ?? row);

    const offerReuse = async (targetId: string, row: RequestRow, source: NonNullable<Awaited<ReturnType<typeof reusableFor>>>): Promise<AttachVerificationResult> => {
      const consent = await previewPassportConsent(targetId, source.verificationId, actor, locale, tx);
      return {
        outcome: "reuse_available",
        verificationId: targetId,
        familyPath: FAMILY_VERIFICATION_PATH(targetId),
        source: { verificationId: source.verificationId, orgName: source.orgName, decidedAt: source.decidedAt, validUntil: source.validUntil, provisional: source.provisional },
        consent,
        request: await buildFamilyRequestView(tx, row),
      };
    };
    const reusableTarget = (row: typeof current) => row && row.status === "pending" && row.createdByType === "request" && !row.submittedAt && !row.evidenceCopiedFromId && row.stage !== "awaiting_family";

    if (current && currentUsable) {
      if (reusableTarget(current)) {
        const source = await reusableFor(tx, r);
        if (source) return offerReuse(current.id, r, source);
      }
      return { outcome: "linked", verificationId: current.id, verificationStatus: current.status, familyPath: FAMILY_VERIFICATION_PATH(current.id), request: await finish(r) };
    }

    // 1. An existing check with this SGO for this household.
    const candidates = await tx
      .select()
      .from(v)
      .where(and(eq(v.householdId, r.householdId), eq(v.orgId, r.sgoOrgId), eq(v.mode, r.mode), inArray(v.status, ["eligible", "pending", "needs_review"])))
      .orderBy(desc(v.createdAt), desc(v.id));
    const eligible = candidates.find((c) => c.status === "eligible" && (c.expiresAt === null || c.expiresAt.getTime() > at.getTime()) && (c.studentMemberIds.length === 0 || c.studentMemberIds.includes(r.studentMemberId)));
    if (eligible) {
      const row = await link(eligible.id, "existing_eligible");
      return { outcome: "linked", verificationId: eligible.id, verificationStatus: eligible.status, familyPath: FAMILY_VERIFICATION_PATH(eligible.id), request: await finish(row) };
    }
    const inProgress = candidates.find((c) => c.status === "pending" || c.status === "needs_review");
    if (inProgress && inProgress.id !== current?.id) {
      const row = await link(inProgress.id, "existing_in_progress");
      if (reusableTarget(inProgress)) {
        const source = await reusableFor(tx, r);
        if (source) return offerReuse(inProgress.id, row, source);
      }
      return { outcome: "linked", verificationId: inProgress.id, verificationStatus: inProgress.status, familyPath: FAMILY_VERIFICATION_PATH(inProgress.id), request: await finish(row) };
    }

    // 2 and 3. A new check with this SGO, created for this request and opened for this household at once.
    const student = await requireStudent(tx, r.householdId, r.studentMemberId);
    const created = await createVerification(
      {
        orgId: r.sgoOrgId,
        mode: r.mode,
        applicantEmail: user.email,
        studentFirstName: student.firstName,
        studentLastName: student.lastName,
        externalRef: r.id,
        locale,
        createdBy: { type: "request", id: r.id },
      },
      tx,
    );
    const started = await startVerification(created.familyToken, user.id, { request: actor.request ?? undefined }, tx);
    if (started.householdId !== r.householdId) throw new AppError("internal", "The new income check was opened for a different household.");
    const row = await link(created.verification.id, "created");
    const source = await reusableFor(tx, r);
    if (source) return offerReuse(created.verification.id, row, source);
    return { outcome: "started", verificationId: created.verification.id, familyPath: FAMILY_VERIFICATION_PATH(created.verification.id), request: await finish(row) };
  });
}

export interface ConfirmPassportReuseInput extends ReuseResultInput {
  sourceVerificationId: string;
}

/**
 * The owner accepts the passport permission shown by attachVerification: the earlier result is reused for the
 * request's income check with this SGO (verifications.reuseResult, re-run under this SGO's policy). If the reuse does
 * not stand, the check continues in the normal intake with everything copied kept.
 */
export async function confirmPassportReuse(requestId: string, input: ConfirmPassportReuseInput, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<{ outcome: "reused" | "fallback"; familyPath: string; request: FamilyRequestView }> {
  if (!input || !isSafeId(input.sourceVerificationId)) throw invalid("Choose the earlier result to reuse.", { fields: { sourceVerificationId: "Required." } });
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r } = await requireFamilyRequest(tx, requestId, actor, "grant_share_consent", { forUpdate: true });
    if (r.status !== "draft" && r.status !== "submitted") throw conflict("An income check can be attached only before the organization reviews the request.", { reason: "not_attachable" });
    if (!r.verificationId) throw conflict("Start the income check for this request first.", { reason: "no_verification" });
    const { sourceVerificationId, ...reuse } = input;
    const result = await reuseResult(r.verificationId, sourceVerificationId, reuse, actor, tx);
    await recordRequestEvent(tx, r.id, "verification.passport", { type: "family", id: actor.userId }, { verificationId: r.verificationId, outcome: result.outcome });
    const synced = (await syncRequestWithVerification(tx, r.id)) ?? r;
    return { outcome: result.outcome, familyPath: FAMILY_VERIFICATION_PATH(r.verificationId), request: await buildFamilyRequestView(tx, synced) };
  });
}

/* ------------------------------------------------------------------------------------- statement */

async function statementVars(db: DbOrTx, r: RequestRow) {
  const [org] = await db.select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, r.sgoOrgId)).limit(1);
  if (!org) throw notFound("Organization");
  const [student] = await db
    .select({ firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(schema.householdMembers)
    .where(eq(schema.householdMembers.id, r.studentMemberId))
    .limit(1);
  const vendor = await resolveVendor(db, r.vendorId);
  if (!student || !vendor) throw notFound("Request");
  // The consents service always re-reads the organization's name; the other words come from the request itself.
  return { organizationName: org.name, studentName: cleanLine(`${student.firstName} ${student.lastName}`), vendorName: vendor.name, amountUsd: usd(r.amountCents), requestId: r.id };
}

/** The exact words of the family's statement for this request (shown before submitting). */
export async function previewStatement(requestId: string, actor: RequestFamilyActor, locale: ConsentLocale, dbOrTx?: DbOrTx): Promise<RenderedConsent> {
  const db = dbOrTx ?? (await getDb());
  const { request: r } = await requireFamilyRequest(db, requestId, actor, "view");
  return renderConsent("purchase_request_statement", locale, await statementVars(db, r));
}

/** Document kinds that show the vendor's price for the expense; a request needs at least one. */
const PRICE_DOCUMENT_KINDS: readonly RequestDocumentKind[] = ["invoice", "quote", "receipt"];

/**
 * Sends a draft to the SGO. Requires an income check that can still be used (not one that found the household over
 * the limit), at least one invoice, quote or receipt, an SGO that still accepts requests and this category, and a
 * vendor that is not blocked. Records the family's statement through the consents service with its exact words and
 * hash (refused if the words changed since `shownSha256` was shown). The request then waits for the income check:
 * eligible moves it to the SGO's queue at once. Any adult of the household. Audited as "request.submit".
 */
export async function submitRequest(requestId: string, input: { locale: ConsentLocale; shownSha256?: string | null }, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<FamilyRequestView> {
  const parsed = z.strictObject({ locale: z.enum(["en", "es"]), shownSha256: z.string().regex(/^[0-9a-f]{64}$/).nullish() }).safeParse(input);
  if (!parsed.success) throw invalid("The statement is not valid.", { fields: { locale: "Choose English or Spanish." } });
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r, user, access } = await requireFamilyRequest(tx, requestId, actor, "add_documents", { forUpdate: true });
    if (r.status !== "draft") throw conflict("This request was already sent.", { reason: "not_draft" });
    const sgo = await acceptingSgo(tx, r.sgoOrgId, access.household.state);
    assertCategoryAllowed(sgo.policy, r.category);
    const vendor = await resolveVendor(tx, r.vendorId);
    if (!vendor || vendor.status === "blocked") throw conflict("Requests to this vendor cannot be sent through this service.", { reason: "vendor_blocked" });
    if (!r.verificationId) throw conflict("Start the income check for this request before sending it.", { reason: "no_verification" });
    const [v] = await tx.select().from(schema.verifications).where(eq(schema.verifications.id, r.verificationId)).limit(1);
    if (!v) throw conflict("Start the income check for this request before sending it.", { reason: "no_verification" });
    if (v.status === "ineligible") throw conflict("Your income check found that the household did not meet the income requirement.", { reason: "verification_ineligible" });
    if (!verificationUsable(v, now())) throw conflict("Your income check can no longer be used. Start a new one for this request.", { reason: "verification_unusable" });
    const docs = await activeDocuments(tx, r.id);
    if (!docs.some((d) => PRICE_DOCUMENT_KINDS.includes(d.kind))) throw conflict("Attach the invoice, quote or receipt before sending the request.", { reason: "no_price_document" });

    const vars = await statementVars(tx, r);
    const { consent } = await grantConsent(
      {
        kind: "purchase_request_statement",
        userId: user.id,
        householdId: r.householdId,
        recipientOrgId: r.sgoOrgId,
        locale: parsed.data.locale,
        vars: { studentName: vars.studentName, vendorName: vars.vendorName, amountUsd: vars.amountUsd, requestId: vars.requestId },
        shownSha256: parsed.data.shownSha256 ?? null,
        request: actor.request ?? null,
      },
      tx,
    );
    const at = now();
    const submitted = await applyTransition(tx, r, "submitted", {
      actor: { type: "family", id: user.id },
      patch: { submittedAt: at, statementConsentId: consent.id, vendorId: vendor.id },
      data: { statementConsentId: consent.id, copyVersion: consent.copyVersion, copySha256: consent.copySha256, verificationId: v.id },
    });
    await audit(
      {
        actor: familyAuditActor(actor),
        orgId: r.sgoOrgId,
        action: "request.submit",
        target: { type: "purchase_request", id: r.id },
        metadata: { statementConsentId: consent.id, copyVersion: consent.copyVersion, copySha256: consent.copySha256, verificationId: v.id, documents: docs.length, mode: r.mode },
        request: actor.request ?? null,
      },
      tx,
    );
    const synced = (await syncRequestWithVerification(tx, submitted.id)) ?? submitted;
    return buildFamilyRequestView(tx, synced);
  });
}

/* ---------------------------------------------------------------------------------- answer, cancel */

const answerSchema = z
  .string({ error: "Write your answer." })
  .refine((v) => !hasUnsafeChars(v), "The answer contains characters that are not allowed.")
  .transform((v) => v.replace(/\r\n?/g, "\n").trim())
  .refine((v) => charLength(v) >= REQUEST_LIMITS.moreInfoAnswer.min, "Write your answer.")
  .refine((v) => charLength(v) <= REQUEST_LIMITS.moreInfoAnswer.max, `Keep the answer to ${REQUEST_LIMITS.moreInfoAnswer.max} characters.`);

/** The family answers the SGO's question (files can be added first); the request goes back to the SGO's queue. */
export async function answerMoreInfo(requestId: string, input: { answer: string }, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<FamilyRequestView> {
  const answer = answerSchema.safeParse(input?.answer);
  if (!answer.success) validationError(answer.error, "Write your answer.", "answer");
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r, user } = await requireFamilyRequest(tx, requestId, actor, "add_documents", { forUpdate: true });
    if (r.status !== "more_info") throw conflict("The organization is not waiting for an answer on this request.", { reason: "not_waiting" });
    const updated = await applyTransition(tx, r, "in_review", { actor: { type: "family", id: user.id }, patch: { moreInfoAnswer: answer.data, moreInfoAnsweredAt: now() }, data: { answered: true } });
    await audit({ actor: familyAuditActor(actor), orgId: r.sgoOrgId, action: "request.answer_more_info", target: { type: "purchase_request", id: r.id }, metadata: { length: charLength(answer.data) }, request: actor.request ?? null }, tx);
    return buildFamilyRequestView(tx, updated);
  });
}

/** The family withdraws a request before the SGO approves it. Any adult of the household. Audited as "request.cancel". */
export async function cancelRequest(requestId: string, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<FamilyRequestView> {
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const { request: r, user } = await requireFamilyRequest(tx, requestId, actor, "add_documents", { forUpdate: true });
    if (r.status === "canceled") return buildFamilyRequestView(tx, r);
    if (!FAMILY_CANCELABLE_STATUSES.includes(r.status)) throw conflict("This request can no longer be canceled here. Contact the organization.", { reason: "not_cancelable" });
    const updated = await applyTransition(tx, r, "canceled", { actor: { type: "family", id: user.id }, patch: { canceledAt: now(), canceledBy: user.id, cancelReason: "family" } });
    await audit({ actor: familyAuditActor(actor), orgId: r.sgoOrgId, action: "request.cancel", target: { type: "purchase_request", id: r.id }, metadata: { from: r.status, mode: r.mode }, request: actor.request ?? null }, tx);
    return buildFamilyRequestView(tx, updated);
  });
}

/* ------------------------------------------------------------------------------------------- reads */

/** A request as the signed-in family member sees it. */
export async function getFamilyRequest(requestId: string, actor: RequestFamilyActor, dbOrTx?: DbOrTx): Promise<FamilyRequestView> {
  const db = dbOrTx ?? (await getDb());
  const { request } = await requireFamilyRequest(db, requestId, actor, "view");
  return buildFamilyRequestView(db, request);
}

export interface FamilyRequestSummary {
  id: string;
  mode: Mode;
  status: PurchaseRequestStatus;
  statusText: Bilingual;
  sgoName: string;
  vendorName: string;
  studentFirstName: string;
  category: RequestCategory;
  amountCents: number;
  createdAt: Date;
  submittedAt: Date | null;
}

/** The household's requests, newest first (optionally one mode). Any adult of the household. */
export async function listFamilyRequests(householdId: string, actor: RequestFamilyActor, opts: { mode?: Mode } = {}, dbOrTx?: DbOrTx): Promise<FamilyRequestSummary[]> {
  const db = dbOrTx ?? (await getDb());
  const user = await loadUserOr(db, actor?.userId, () => notFound("Household"));
  const { household } = await assertHouseholdAccess(user, householdId, db);
  const r = schema.purchaseRequests;
  const rows = await db
    .select({ r, vendorName: schema.vendors.name, studentFirstName: schema.householdMembers.firstName })
    .from(r)
    .innerJoin(schema.vendors, eq(schema.vendors.id, r.vendorId))
    .innerJoin(schema.householdMembers, eq(schema.householdMembers.id, r.studentMemberId))
    .where(and(eq(r.householdId, household.id), opts.mode ? eq(r.mode, opts.mode) : undefined))
    .orderBy(desc(r.createdAt), desc(r.id));
  const at = now();
  const names = new Map<string, string>();
  const out: FamilyRequestSummary[] = [];
  for (const { r: row, vendorName, studentFirstName } of rows) {
    if (!names.has(row.sgoOrgId)) names.set(row.sgoOrgId, await sgoDisplayName(db, row.sgoOrgId));
    const orgName = names.get(row.sgoOrgId)!;
    const [v] = row.verificationId ? await db.select({ status: schema.verifications.status, expiresAt: schema.verifications.expiresAt }).from(schema.verifications).where(eq(schema.verifications.id, row.verificationId)).limit(1) : [];
    out.push({
      id: row.id,
      mode: row.mode,
      status: row.status,
      statusText: familyStatusText(row.status, { orgName, declineCode: row.declineCode, approvedAmountCents: row.approvedAmountCents, studentNotCovered: row.studentNotCovered, needsIncomeCheck: !(v && verificationUsable(v, at)), closeReason: row.closeReason }),
      sgoName: orgName,
      vendorName,
      studentFirstName,
      category: row.category,
      amountCents: row.amountCents,
      createdAt: row.createdAt,
      submittedAt: row.submittedAt,
    });
  }
  return out;
}
