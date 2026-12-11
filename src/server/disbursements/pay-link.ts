/**
 * Vendor payment links (routes school_direct and vendor_direct). The vendor needs no account and no integration:
 * the SGO sends a single-use link to the vendor's contact; the vendor opens it, makes three statements with their
 * exact words recorded (not related to the student; the amount is this student's cost; any excess or erroneous payment
 * goes back to the SGO; 01-rules.md F7, F8), chooses a payout, or says the payment is not theirs or the amount is wrong.
 *
 * The token is 256 bits and only its SHA-256 is stored. Unknown, used and expired links give the same answer, and the
 * page is rate-limited per client address. The page shows the minimum: the SGO's name, the amount, the student's name,
 * the vendor's reference and the expiry. Payouts go through the provider, which today is a sandbox: in live mode or
 * production the link cannot be sent at all (it fails closed; recorded payments still work).
 */
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { VendorDisputeCode, VendorPayoutSpeed } from "@/db/schema";
import { addMs, MS, now } from "@/lib/clock";
import { hashToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { conflict, invalid, notFound } from "@/lib/errors";
import { newId, newToken } from "@/lib/ids";
import { formatUsd } from "@/lib/money";
import { audit, normalizeIp, SYSTEM_ACTOR, type AuditRequestInfo } from "@/server/audit";
import { emailAddressSchema } from "@/server/auth";
import { renderConsent, type ConsentLocale, type RenderedConsent } from "@/server/consents";
import { queueEmail, renderEmail } from "@/server/email";
import { enqueue } from "@/server/jobs";
import { enforceRateLimit } from "@/server/ratelimit";
import { flagVendorDispute, loadRequestRow, loadSgoRequest, recordRequestEvent, requireSgoStaff, SGO_REQUEST_PATH, sgoDisplayName, type RequestRow, type RequestSgoActor } from "@/server/requests";
import { charLength, hasUnsafeChars, normalizePhone, vendorContactFromHousehold } from "@/server/vendors";
import { vendorDisputeEmailCopy, vendorPayLinkEmailCopy } from "./copy";
import { activeDisbursement, endDisbursement, feeTermsNow, instantPayoutFee, isSafeId, payableVendor, toDisbursementView, type DisbursementRow, type DisbursementView, type VendorPayLinkRow } from "./internal";
import { BUSINESS_SIGNUP_PATH, DISBURSEMENT_TEXT_LIMITS, PAYMENT_ROLE, SANDBOX_LABEL, VENDOR_LINK_RATE_LIMIT, VENDOR_PAY_LINK_DAYS, VENDOR_PAY_PATH } from "./policy";
import { requireDisbursementProvider } from "./provider";
import { startVendorPayout } from "./sync";

function validationError(error: z.ZodError, message: string): never {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join(".") || "input"] ??= issue.message;
  throw invalid(message, { fields });
}

const line = (label: string, min: number, max: number) =>
  z
    .string({ error: `Enter the ${label}.` })
    .refine((v) => !hasUnsafeChars(v.replace(/[\t\r\n]/g, " ")), `The ${label} contains characters that are not allowed.`)
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .refine((v) => charLength(v) >= min, `Enter the ${label}.`)
    .refine((v) => charLength(v) <= max, `Keep the ${label} to ${max} characters.`);

const sha = z.string().regex(/^[0-9a-f]{64}$/, "Unknown text version.");

/* ----------------------------------------------------------------------------------------- sending */

const sendSchema = z.strictObject({
  /** Defaults to the approved amount; never more. */
  amountCents: z.number().int().positive().optional(),
  /** The vendor's billing address, when the SGO has a better one than the family typed. */
  sendTo: emailAddressSchema.optional(),
});

export interface SendVendorPayLinkResult {
  disbursement: DisbursementView;
  link: { id: string; sentTo: string; expiresAt: Date };
}

async function emailTo(tx: DbOrTx, input: { to: string; subject: string; template: string; heading: string; paragraphs: string[]; cta: { label: string; url: string }; related: { type: string; id: string }; sensitive?: boolean }): Promise<void> {
  const rendered = renderEmail({ heading: input.heading, paragraphs: input.paragraphs, cta: input.cta });
  const email = await queueEmail({ to: input.to, subject: input.subject, template: input.template, html: rendered.html, text: rendered.text, related: input.related, sensitive: input.sensitive ?? false }, tx);
  await enqueue("email.send", { emailId: email.id }, { dedupeKey: `email:${email.id}` }, tx);
}

/**
 * The SGO sends a single-use payment link to the vendor's contact (school_direct or vendor_direct approvals only).
 * Creates the payment (awaiting_vendor) with the fee terms in force; sending again while the vendor has not answered
 * revokes the earlier link and sends a fresh one on the same payment. A reviewer or above. Refused when cards and
 * payouts are not available (live mode, production), when the vendor is blocked, or when another payment is in
 * progress or made. The token is never returned or logged. Audited as "disbursement.pay_link_send".
 */
export async function sendVendorPayLink(sgoOrgId: string, requestId: string, input: { amountCents?: number; sendTo?: string }, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<SendVendorPayLinkResult> {
  const parsed = sendSchema.safeParse(input ?? {});
  if (!parsed.success) validationError(parsed.error, "Check the payment link.");
  const data = parsed.data;
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "approved" || r.approvedAmountCents === null || !r.route) throw conflict("Only an approved request can be paid.", { reason: "not_approved", status: r.status });
    if (r.route !== "school_direct" && r.route !== "vendor_direct") throw conflict("A payment link pays the school or vendor directly; this request was approved for another route.", { reason: "route_mismatch" });
    const activeProvider = requireDisbursementProvider(r.mode);
    const vendor = await payableVendor(tx, sgoOrgId, r);
    const amount = data.amountCents ?? r.approvedAmountCents;
    if (amount > r.approvedAmountCents) throw invalid("The payment cannot be more than the approved amount.", { fields: { amountCents: "More than approved." } });
    if (!data.sendTo && vendor.contactEmail && !(await vendorContactFromHousehold(tx, vendor, r.householdId))) {
      // The email on file was typed by another family: a payment link (and the payout choice it carries) must not go
      // to an address this request's family never gave and nobody checked.
      throw invalid("The vendor's email on file was not given by this family. Enter the billing email your organization confirmed with the vendor.", { fields: { sendTo: "Required: confirm the vendor's billing email." } });
    }
    const sendTo = data.sendTo ?? vendor.contactEmail;
    if (!sendTo) throw invalid("Add the vendor's billing email to send the link.", { fields: { sendTo: "Required: the vendor has no email on file." } });

    const at = now();
    const expiresAt = addMs(at, VENDOR_PAY_LINK_DAYS * MS.day);
    const existing = await activeDisbursement(tx, r.id);
    let disbursement: DisbursementRow;
    if (existing) {
      if (existing.status !== "awaiting_vendor" || existing.method !== "vendor_payout") throw conflict("A payment for this request is already in progress or made.", { reason: "payment_exists" });
      await tx.update(schema.vendorPayLinks).set({ status: "revoked" }).where(and(eq(schema.vendorPayLinks.disbursementId, existing.id), eq(schema.vendorPayLinks.status, "sent")));
      const [refreshed] = await tx.update(schema.disbursements).set({ amountCents: amount, expiresAt, updatedAt: at }).where(eq(schema.disbursements.id, existing.id)).returning();
      disbursement = refreshed;
    } else {
      const terms = await feeTermsNow(tx);
      const [created] = await tx
        .insert(schema.disbursements)
        .values({
          id: newId("disbursement"),
          mode: r.mode,
          sgoOrgId,
          requestId: r.id,
          awardId: r.awardId,
          vendorId: vendor.id,
          route: r.route,
          method: "vendor_payout",
          status: "awaiting_vendor",
          amountCents: amount,
          provider: activeProvider.name,
          expiresAt,
          feeStructure: terms.feeStructure,
          sgoFeeBps: terms.sgoFeeBps,
          vendorFeeBps: terms.vendorFeeBps,
          createdBy: user.id,
          createdAt: at,
          updatedAt: at,
        })
        .returning();
      disbursement = created;
    }
    const token = newToken(32);
    const [link] = await tx
      .insert(schema.vendorPayLinks)
      .values({ id: newId("vendorPayLink"), mode: r.mode, sgoOrgId, requestId: r.id, disbursementId: disbursement.id, vendorId: vendor.id, tokenHash: hashToken(token), sentTo: sendTo, status: "sent", expiresAt, createdBy: user.id, createdAt: at })
      .returning();
    const copy = vendorPayLinkEmailCopy({ sgoName: await sgoDisplayName(tx, sgoOrgId), vendorName: vendor.name, amountCents: amount, reference: r.vendorReference ?? r.id, expiresAt, sandbox: r.mode === "test" });
    await emailTo(tx, { to: sendTo, subject: copy.subject, template: "vendor_pay_link", heading: copy.heading, paragraphs: copy.paragraphs, cta: { label: copy.cta, url: appUrl(VENDOR_PAY_PATH(token)) }, related: { type: "disbursement", id: disbursement.id }, sensitive: true });
    await recordRequestEvent(tx, r.id, "payment.link_sent", { type: "user", id: user.id }, { disbursementId: disbursement.id, payLinkId: link.id, amountCents: amount, expiresAt: expiresAt.toISOString() });
    await audit(
      { actor: { type: "user", id: user.id }, orgId: sgoOrgId, action: "disbursement.pay_link_send", target: { type: "disbursement", id: disbursement.id }, metadata: { requestId: r.id, payLinkId: link.id, amountCents: amount, resent: existing !== null, mode: actor.mode }, request: actor.request ?? null },
      tx,
    );
    return { disbursement: toDisbursementView(disbursement), link: { id: link.id, sentTo: sendTo, expiresAt } };
  });
}

/* ------------------------------------------------------------------------------------- vendor page */

/** Who is using a payment link: only their network details (they have no account). */
export interface VendorLinkContext {
  request?: AuditRequestInfo | null;
}

const LINK_NOT_FOUND = () => notFound("Payment link");

/** Rate-limits a client address on the vendor pages (every attempt counts, valid or not). */
async function limitClient(ctx: VendorLinkContext): Promise<void> {
  const ip = normalizeIp(ctx?.request?.ip) ?? "unknown";
  await enforceRateLimit(`vendor-pay-link:ip:${ip}`, VENDOR_LINK_RATE_LIMIT);
}

interface OpenLink {
  link: VendorPayLinkRow;
  disbursement: DisbursementRow;
  request: RequestRow;
}

/** A link that can still be answered; anything else (unknown, used, expired, revoked, paid elsewhere) is the same not-found. */
async function openLink(db: DbOrTx, token: unknown, opts: { forUpdate?: boolean } = {}): Promise<OpenLink> {
  if (typeof token !== "string" || token.length < 32 || token.length > 128 || !/^[A-Za-z0-9_-]+$/.test(token)) throw LINK_NOT_FOUND();
  const q = db.select().from(schema.vendorPayLinks).where(eq(schema.vendorPayLinks.tokenHash, hashToken(token))).limit(1);
  const [link] = opts.forUpdate ? await q.for("update") : await q;
  if (!link || link.status !== "sent" || link.usedAt !== null || link.expiresAt.getTime() <= now().getTime()) throw LINK_NOT_FOUND();
  const dq = db.select().from(schema.disbursements).where(eq(schema.disbursements.id, link.disbursementId)).limit(1);
  const [disbursement] = opts.forUpdate ? await dq.for("update") : await dq;
  if (!disbursement || disbursement.status !== "awaiting_vendor") throw LINK_NOT_FOUND();
  const request = await loadRequestRow(db, link.requestId, opts);
  if (!request || request.status !== "approved") throw LINK_NOT_FOUND();
  return { link, disbursement, request };
}

async function statementVars(db: DbOrTx, o: OpenLink): Promise<{ organizationName: string; vendorName: string; studentName: string; amountUsd: string; reference: string }> {
  const [vendor] = await db.select({ name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.id, o.disbursement.vendorId)).limit(1);
  const [student] = await db
    .select({ firstName: schema.householdMembers.firstName, lastName: schema.householdMembers.lastName })
    .from(schema.householdMembers)
    .where(eq(schema.householdMembers.id, o.request.studentMemberId))
    .limit(1);
  return {
    organizationName: await sgoDisplayName(db, o.request.sgoOrgId),
    vendorName: vendor?.name ?? "",
    studentName: `${student?.firstName ?? ""} ${student?.lastName ?? ""}`.trim(),
    amountUsd: formatUsd(o.disbursement.amountCents, { cents: true }),
    reference: o.request.vendorReference ?? o.request.id,
  };
}

function instantOffer(d: DisbursementRow): { feeCents: number; payoutCents: number; feeBps: number } | null {
  if (d.feeStructure !== "vendor_instant_payout" || d.vendorFeeBps <= 0) return null;
  const feeCents = instantPayoutFee(d.amountCents, d.vendorFeeBps);
  if (feeCents <= 0 || feeCents >= d.amountCents) return null;
  return { feeCents, payoutCents: d.amountCents - feeCents, feeBps: d.vendorFeeBps };
}

export interface VendorPayView {
  sgoName: string;
  amountCents: number;
  studentName: string;
  vendorReference: string | null;
  expiresAt: Date;
  /** The vendor's own name as the family gave it (the statements are made for it). */
  vendorName: string;
  /** The exact statements to accept; pass `sha256` back as shownSha256. */
  statements: RenderedConsent;
  payoutOptions: {
    standard: { feeCents: 0; payoutCents: number };
    /** Only when the platform setting offers it: the fee as a dollar figure, and the exact words of the choice. */
    instant: { feeCents: number; payoutCents: number; statement: RenderedConsent } | null;
  };
  simulated: boolean;
  label: string | null;
}

/**
 * What the vendor's page shows: the SGO's name, the amount, the student's name, the vendor's reference and the
 * expiry, the statements to accept and the payout options. Nothing else about the family. Rate-limited; unknown, used
 * and expired links are all "Payment link not found".
 */
export async function getVendorPayView(token: string, ctx: VendorLinkContext = {}, opts: { locale?: ConsentLocale } = {}, dbOrTx?: DbOrTx): Promise<VendorPayView> {
  await limitClient(ctx);
  const db = dbOrTx ?? (await getDb());
  const o = await openLink(db, token);
  const locale: ConsentLocale = opts.locale === "es" ? "es" : "en";
  const vars = await statementVars(db, o);
  const instant = instantOffer(o.disbursement);
  return {
    sgoName: vars.organizationName,
    amountCents: o.disbursement.amountCents,
    studentName: vars.studentName,
    vendorReference: o.request.vendorReference,
    expiresAt: o.link.expiresAt,
    vendorName: vars.vendorName,
    statements: renderConsent("vendor_payment_terms", locale, vars),
    payoutOptions: {
      standard: { feeCents: 0, payoutCents: o.disbursement.amountCents },
      instant: instant
        ? { ...instant, statement: renderConsent("vendor_instant_payout", locale, { organizationName: vars.organizationName, amountUsd: vars.amountUsd, feeUsd: formatUsd(instant.feeCents, { cents: true }), payoutUsd: formatUsd(instant.payoutCents, { cents: true }) }) }
        : null,
    },
    simulated: o.disbursement.provider === "sandbox",
    label: o.disbursement.provider === "sandbox" ? SANDBOX_LABEL : null,
  };
}

const acceptSchema = z.strictObject({
  legalName: line("legal name", DISBURSEMENT_TEXT_LIMITS.vendorName.min, DISBURSEMENT_TEXT_LIMITS.vendorName.max),
  contactName: line("contact name", DISBURSEMENT_TEXT_LIMITS.vendorContactName.min, DISBURSEMENT_TEXT_LIMITS.vendorContactName.max),
  contactEmail: emailAddressSchema,
  contactPhone: z
    .string()
    .optional()
    .transform((v, c) => {
      if (v === undefined || v.trim() === "") return null;
      const phone = normalizePhone(v);
      if (!phone) c.addIssue({ code: "custom", message: "Enter a phone number." });
      return phone;
    }),
  licenceNote: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? null : v.replace(/\s+/g, " ").trim()))
    .refine((v) => v === null || (!hasUnsafeChars(v) && charLength(v) <= DISBURSEMENT_TEXT_LIMITS.licenceNote.max), `Keep the note to ${DISBURSEMENT_TEXT_LIMITS.licenceNote.max} characters.`),
  locale: z.enum(["en", "es"]).default("en"),
  statements: z.strictObject({
    notRelated: z.literal(true, { error: "Confirm that you are not related to the student or the family." }),
    amountIsStudentCost: z.literal(true, { error: "Confirm that the amount is this student's cost." }),
    returnsExcess: z.literal(true, { error: "Confirm that you will return any amount above the student's cost." }),
  }),
  shownSha256: sha.optional(),
  payout: z.strictObject({
    speed: z.enum(["standard", "instant"], { error: "Choose a payout." }),
    /** For the instant payout: the fee shown, in cents. It must match exactly. */
    instantFeeCents: z.number().int().min(0).optional(),
    instantShownSha256: sha.optional(),
  }),
});

export type VendorAcceptInput = z.input<typeof acceptSchema>;

export interface VendorAcceptResult {
  status: "accepted";
  sgoName: string;
  amountCents: number;
  payoutSpeed: VendorPayoutSpeed;
  feeCents: number;
  payoutCents: number;
  simulated: boolean;
  label: string | null;
  /** An optional, clearly separate invitation: open a business account; a platform admin then links it to this vendor (claimVendor). */
  businessInvitation: { optional: true; signupPath: string; vendorId: string; prefill: { businessName: string; email: string }; note: string };
}

/**
 * The vendor accepts: its statements are stored with their exact words (copy version, SHA-256 and variables, like a
 * consent), the vendor is marked "verified" platform-wide as having accepted the refund terms (each SGO still decides
 * its own pre-approval), the link is used up, and the payout is created through the provider (sandbox: a simulated
 * account, settled later by a job). The instant payout is possible only when the platform setting offers it, and only
 * with the fee the vendor was shown as a dollar figure; the standard payout is free. Audited as
 * "vendor.accept_payment".
 */
export async function vendorAccept(token: string, input: VendorAcceptInput, ctx: VendorLinkContext = {}, dbOrTx?: DbOrTx): Promise<VendorAcceptResult> {
  await limitClient(ctx);
  const parsed = acceptSchema.safeParse(input);
  if (!parsed.success) validationError(parsed.error, "Check the form.");
  const data = parsed.data;
  const db = dbOrTx ?? (await getDb());
  const outcome = await db.transaction(async (tx) => {
    const o = await openLink(tx, token, { forUpdate: true });
    const provider = requireDisbursementProvider(o.request.mode);
    const vendor = await payableVendor(tx, o.request.sgoOrgId, o.request).catch(() => {
      throw conflict("This payment can no longer be accepted. Contact the organization.", { reason: "vendor_blocked" });
    });
    const vars = await statementVars(tx, o);
    const rendered = renderConsent("vendor_payment_terms", data.locale, vars);
    if (data.shownSha256 && data.shownSha256 !== rendered.sha256) throw conflict("The wording of these statements has changed. Please read them again.", { reason: "copy_changed" });

    let feeCents = 0;
    let instantRendered: RenderedConsent | null = null;
    if (data.payout.speed === "instant") {
      const offer = instantOffer(o.disbursement);
      if (!offer) throw conflict("The instant payout is not offered for this payment.", { reason: "instant_not_offered" });
      if (data.payout.instantFeeCents !== offer.feeCents) throw conflict("The instant payout fee shown no longer matches. Please review it again.", { reason: "fee_changed", feeCents: offer.feeCents });
      instantRendered = renderConsent("vendor_instant_payout", data.locale, { organizationName: vars.organizationName, amountUsd: vars.amountUsd, feeUsd: formatUsd(offer.feeCents, { cents: true }), payoutUsd: formatUsd(offer.payoutCents, { cents: true }) });
      if (data.payout.instantShownSha256 && data.payout.instantShownSha256 !== instantRendered.sha256) throw conflict("The wording of the instant payout has changed. Please read it again.", { reason: "copy_changed" });
      feeCents = offer.feeCents;
    }

    const at = now();
    const [acceptance] = await tx
      .insert(schema.vendorAcceptances)
      .values({
        id: newId("vendorAcceptance"),
        mode: o.request.mode,
        vendorId: vendor.id,
        payLinkId: o.link.id,
        disbursementId: o.disbursement.id,
        requestId: o.request.id,
        sgoOrgId: o.request.sgoOrgId,
        legalName: data.legalName,
        contactName: data.contactName,
        contactEmail: data.contactEmail,
        contactPhone: data.contactPhone,
        licenceNote: data.licenceNote,
        locale: data.locale,
        copyVersion: rendered.version,
        copySha256: rendered.sha256,
        vars: rendered.vars,
        payoutSpeed: data.payout.speed,
        instantCopyVersion: instantRendered?.version ?? null,
        instantCopySha256: instantRendered?.sha256 ?? null,
        instantVars: instantRendered?.vars ?? null,
        ip: normalizeIp(ctx.request?.ip),
        userAgent: typeof ctx.request?.userAgent === "string" ? ctx.request.userAgent.slice(0, 512) : null,
        acceptedAt: at,
      })
      .returning();
    await tx.update(schema.vendorPayLinks).set({ status: "accepted", usedAt: at }).where(eq(schema.vendorPayLinks.id, o.link.id));
    await tx
      .update(schema.vendors)
      .set({
        refundTermsAcceptedAt: at,
        refundTermsAcceptedBy: null,
        refundTermsCopyVersion: rendered.version,
        refundTermsSha256: rendered.sha256,
        ...(vendor.status === "new" ? { status: "verified" as const, statusNote: "Accepted the refund terms through a payment link (statements recorded).", statusChangedAt: at, statusChangedBy: null } : {}),
        updatedAt: at,
      })
      .where(eq(schema.vendors.id, vendor.id));
    // Back to pending: the payout is created with the provider after this commits (startVendorPayout).
    await tx
      .update(schema.disbursements)
      .set({ status: "pending", payoutSpeed: data.payout.speed, vendorFeeCents: feeCents, expiresAt: null, updatedAt: at })
      .where(and(eq(schema.disbursements.id, o.disbursement.id), eq(schema.disbursements.status, "awaiting_vendor")));
    await recordRequestEvent(tx, o.request.id, "vendor.accepted", { type: "vendor", id: o.link.id }, { disbursementId: o.disbursement.id, acceptanceId: acceptance.id, copySha256: rendered.sha256, payoutSpeed: data.payout.speed, vendorFeeCents: feeCents });
    await audit(
      {
        actor: SYSTEM_ACTOR,
        orgId: o.request.sgoOrgId,
        action: "vendor.accept_payment",
        target: { type: "vendor", id: vendor.id },
        metadata: { via: "vendor_pay_link", payLinkId: o.link.id, acceptanceId: acceptance.id, disbursementId: o.disbursement.id, requestId: o.request.id, copyVersion: rendered.version, copySha256: rendered.sha256, payoutSpeed: data.payout.speed, vendorFeeCents: feeCents, mode: o.request.mode },
        request: ctx.request ?? null,
      },
      tx,
    );
    return { o, vendor, vars, feeCents, provider };
  });
  await startVendorPayout(outcome.o.disbursement.id, { legalName: data.legalName }, outcome.provider, dbOrTx);
  return {
    status: "accepted",
    sgoName: outcome.vars.organizationName,
    amountCents: outcome.o.disbursement.amountCents,
    payoutSpeed: data.payout.speed,
    feeCents: outcome.feeCents,
    payoutCents: outcome.o.disbursement.amountCents - outcome.feeCents,
    simulated: outcome.provider.simulated,
    label: outcome.provider.simulated ? SANDBOX_LABEL : null,
    businessInvitation: {
      optional: true,
      signupPath: BUSINESS_SIGNUP_PATH,
      vendorId: outcome.vendor.id,
      prefill: { businessName: data.legalName, email: data.contactEmail },
      note: "Optional and separate from this payment. A business account lets you see future payments in one place; our team links it to this vendor after checking.",
    },
  };
}

const disputeSchema = z.strictObject({
  code: z.enum(["not_ours", "amount_wrong"], { error: "Say what is wrong." }),
  note: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? null : v.replace(/\s+/g, " ").trim()))
    .refine((v) => v === null || (!hasUnsafeChars(v) && charLength(v) <= DISBURSEMENT_TEXT_LIMITS.disputeNote.max), `Keep the note to ${DISBURSEMENT_TEXT_LIMITS.disputeNote.max} characters.`),
});

/**
 * The vendor says "this is not ours" or "the amount is wrong": the link is used up, the payment is canceled (nothing
 * was paid), the request is flagged for the SGO and its reviewers are emailed. Audited as "vendor.dispute_payment".
 */
export async function vendorDispute(token: string, input: { code: VendorDisputeCode; note?: string }, ctx: VendorLinkContext = {}, dbOrTx?: DbOrTx): Promise<{ status: "disputed" }> {
  await limitClient(ctx);
  const parsed = disputeSchema.safeParse(input);
  if (!parsed.success) validationError(parsed.error, "Say what is wrong.");
  const data = parsed.data;
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const o = await openLink(tx, token, { forUpdate: true });
    const at = now();
    await tx.update(schema.vendorPayLinks).set({ status: "disputed", usedAt: at }).where(eq(schema.vendorPayLinks.id, o.link.id));
    const ended = await endDisbursement(tx, o.disbursement, "canceled", { reason: "vendor_dispute", vendorDisputeCode: data.code, vendorDisputeNote: data.note });
    if (!ended) throw LINK_NOT_FOUND();
    await flagVendorDispute(tx, o.request.id, data.code, { type: "vendor", id: o.link.id });
    const reviewers = await tx
      .select({ email: schema.users.email, role: schema.memberships.role })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(and(eq(schema.memberships.orgId, o.request.sgoOrgId), inArray(schema.memberships.role, ["owner", "admin", "reviewer"])));
    const copy = vendorDisputeEmailCopy({ requestId: o.request.id, code: data.code, sandbox: o.request.mode === "test" });
    for (const to of [...new Set(reviewers.map((x) => x.email))].sort()) {
      await emailTo(tx, { to, subject: copy.subject, template: "vendor_payment_disputed", heading: copy.heading, paragraphs: copy.paragraphs, cta: { label: copy.cta, url: appUrl(SGO_REQUEST_PATH(o.request.id)) }, related: { type: "purchase_request", id: o.request.id } });
    }
    await audit(
      { actor: SYSTEM_ACTOR, orgId: o.request.sgoOrgId, action: "vendor.dispute_payment", target: { type: "disbursement", id: o.disbursement.id }, metadata: { via: "vendor_pay_link", payLinkId: o.link.id, requestId: o.request.id, code: data.code, mode: o.request.mode }, request: ctx.request ?? null },
      tx,
    );
    return { status: "disputed" as const };
  });
}

/** The latest payment link of a payment, for the SGO's screen (never the token). */
export async function latestPayLink(db: DbOrTx, disbursementId: string): Promise<{ id: string; sentTo: string; status: string; expiresAt: Date; usedAt: Date | null } | null> {
  if (!isSafeId(disbursementId)) return null;
  const rows = await db.select().from(schema.vendorPayLinks).where(eq(schema.vendorPayLinks.disbursementId, disbursementId));
  const latest = rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))[0];
  return latest ? { id: latest.id, sentTo: latest.sentTo, status: latest.status, expiresAt: latest.expiresAt, usedAt: latest.usedAt } : null;
}
