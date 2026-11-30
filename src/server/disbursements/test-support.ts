/**
 * Test-only fixtures for the disbursements module. Every organization, person, vendor, amount and file here is
 * SYNTHETIC.
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { Mode, PaymentRoute } from "@/db/schema";
import { approveRequest, type CreateDraftInput, type RequestSgoActor } from "@/server/requests";
import { fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, reviewer, type TestFamily, type TestSgo } from "@/server/requests/test-support";
import { setVendorApproval } from "@/server/vendors";

export const VENDOR_BILLING_EMAIL = "billing@synthetic-tutoring.example.com";

export interface ApprovedFixture {
  sgo: TestSgo;
  family: TestFamily;
  requestId: string;
  vendorId: string;
  reviewer: RequestSgoActor;
}

/**
 * A request approved for `route`: an accepting SGO, a family with an eligible (fake) income check there, an invoice,
 * the statement, and the approval (vendor_direct: after this SGO pre-approved the vendor; school_direct: the family
 * says the student's school charges it; family_reimbursement: the family already paid).
 */
export async function approvedRequest(
  route: PaymentRoute,
  opts: { sgo?: TestSgo; family?: TestFamily; mode?: Mode; approveCents?: number; draft?: Partial<CreateDraftInput>; sgoName?: string } = {},
): Promise<ApprovedFixture> {
  const mode = opts.mode ?? "test";
  const sgo = opts.sgo ?? (await makeAcceptingSgo(opts.sgoName ?? "Payments Synthetic Fund"));
  const family = opts.family ?? (await makeTestFamily());
  await fakeVerification(sgo.orgId, family, { mode });
  const view = await inReview(family, sgo, {
    mode,
    vendor: { name: "Synthetic Tutoring Co", kind: route === "school_direct" ? "school" : "tutoring", website: "https://synthetic-tutoring.example.com/rates", state: "TX", city: "Houston", contactEmail: VENDOR_BILLING_EMAIL },
    alreadyPaid: route === "family_reimbursement",
    chargedByStudentSchool: route === "school_direct",
    ...opts.draft,
  });
  if (view.status !== "in_review") throw new Error(`fixture: request is ${view.status}, not in_review`);
  const rev = await reviewer(sgo, mode);
  if (route === "vendor_direct") await setVendorApproval(sgo.orgId, view.vendor.id, "pre_approved", "SYNTHETIC: licence checked against the state registry.", rev);
  await approveRequest(sgo.orgId, view.id, { amountCents: opts.approveCents ?? view.amountCents, route }, rev);
  return { sgo, family, requestId: view.id, vendorId: view.vendor.id, reviewer: rev };
}

export async function requestRow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, id));
  return row!;
}

export async function disbursementRow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.disbursements).where(eq(schema.disbursements.id, id));
  return row!;
}

export async function awardOf(requestId: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.awards).where(eq(schema.awards.requestId, requestId));
  return row!;
}

/** The token from the newest payment-link email to `to` (the only place it exists). */
export async function payLinkToken(to = VENDOR_BILLING_EMAIL): Promise<string> {
  const db = await getDb();
  const [mail] = await db
    .select()
    .from(schema.emails)
    .where(and(eq(schema.emails.template, "vendor_pay_link"), eq(schema.emails.toEmail, to)))
    .orderBy(desc(schema.emails.createdAt), desc(schema.emails.id))
    .limit(1);
  const m = mail ? /\/pay\/([A-Za-z0-9_-]{32,})/.exec(mail.text) : null;
  if (!m) throw new Error("fixture: no payment link email");
  return m[1]!;
}

export async function auditActions(prefix: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select({ action: schema.auditLogs.action }).from(schema.auditLogs);
  return rows.map((r) => r.action).filter((a) => a.startsWith(prefix));
}

/** How many events of `type` the organization has. */
export async function eventCount(orgId: string, type: string): Promise<number> {
  const db = await getDb();
  const rows = await db.select({ id: schema.events.id }).from(schema.events).where(and(eq(schema.events.orgId, orgId), eq(schema.events.type, type)));
  return rows.length;
}

/** A valid vendor acceptance form (synthetic). */
export function acceptForm(overrides: Record<string, unknown> = {}) {
  return {
    legalName: "Synthetic Tutoring Company LLC",
    contactName: "Sam Synthetic",
    contactEmail: "sam@synthetic-tutoring.example.com",
    contactPhone: "(713) 555-0100",
    licenceNote: "SYNTHETIC: state tutoring registration 0000",
    locale: "en" as const,
    statements: { notRelated: true as const, amountIsStudentCost: true as const, returnsExcess: true as const },
    payout: { speed: "standard" as const },
    ...overrides,
  };
}

export const VENDOR_CLIENT = { request: { ip: "192.0.2.44", userAgent: "vitest-vendor" } };

export { makeAcceptingSgo, makeTestFamily, reviewer };
