/**
 * Test-only fixtures for the requests and vendors modules. Every organization, person, vendor, amount, address and
 * file here is SYNTHETIC.
 */
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { Mode, VerificationStatus } from "@/db/schema";
import { MS, addMs, now } from "@/lib/clock";
import { hashToken } from "@/lib/crypto";
import { newId, newToken } from "@/lib/ids";
import { systemActor, updateSgoRequestPolicy, type SgoRequestPolicyPatch } from "@/server/sgos";
import { putObject } from "@/server/storage";
import { syntheticFile } from "@/server/storage/testing";
import { addDocument, signCertification, submit } from "@/server/verifications";
import { drainJobs, makeStaff, makeTestFamily, makeTestSgo, startedVerification, syntheticW2, userByEmail, type TestFamily, type TestSgo } from "../verifications/test-support";
import { addRequestDocument, attachVerification, createDraft, previewStatement, submitRequest, type CreateDraftInput, type FamilyRequestView } from "./family";
import type { RequestSgoActor } from "./internal";

export { drainJobs, makeStaff, makeTestFamily, makeTestSgo, userByEmail, type TestFamily, type TestSgo };

export const REQ_TEST_NOW = "2026-11-30T16:00:00.000Z";

/** An SGO in Texas that accepts purchase requests (plus any policy overrides). */
export async function makeAcceptingSgo(name: string, patch: SgoRequestPolicyPatch = {}): Promise<TestSgo> {
  const sgo = await makeTestSgo(name);
  await updateSgoRequestPolicy(sgo.orgId, { acceptsRequests: true, requestNote: "SYNTHETIC: funds tutoring and school costs.", ...patch }, systemActor("requests test fixture"));
  return sgo;
}

/** The reviewer makeTestSgo created, as a request SGO actor. */
export async function reviewer(sgo: TestSgo, mode: Mode = "test"): Promise<RequestSgoActor> {
  const user = await userByEmail(sgo.reviewerEmail);
  return { userId: user.id, mode, request: { ip: "198.51.100.10", userAgent: "vitest-reviewer" } };
}

/** A staff member with `role` in the SGO, as a request SGO actor. */
export async function staff(sgo: TestSgo, role: "owner" | "admin" | "reviewer" | "viewer", email: string, mode: Mode = "test"): Promise<RequestSgoActor> {
  const s = await makeStaff(sgo.orgId, role, email, mode);
  return { userId: s.id, mode, request: s.request };
}

/**
 * A decided verification written directly (no documents), for request tests that only need its status. Not usable
 * as a passport source (no stored decision).
 */
export async function fakeVerification(
  orgId: string,
  family: TestFamily,
  opts: { status?: VerificationStatus; mode?: Mode; expiresAt?: Date | null; studentIds?: string[]; createdByType?: "user" | "request" } = {},
): Promise<typeof schema.verifications.$inferSelect> {
  const db = await getDb();
  const status = opts.status ?? "eligible";
  const decided = status === "eligible" || status === "ineligible";
  const [v] = await db
    .insert(schema.verifications)
    .values({
      id: newId("verification"),
      orgId,
      mode: opts.mode ?? "test",
      status,
      stage: decided ? "decided" : "started",
      householdId: family.householdId,
      familyTokenHash: hashToken(newToken()),
      familyTokenExpiresAt: addMs(now(), 30 * MS.day),
      studentMemberIds: opts.studentIds ?? [family.studentId],
      decidedAt: decided ? now() : null,
      expiresAt: opts.expiresAt === undefined ? (decided ? addMs(now(), 300 * MS.day) : null) : opts.expiresAt,
      createdByType: opts.createdByType ?? "user",
    })
    .returning();
  return v;
}

/** Marks a fake verification decided (eligible or ineligible) the way the decision path leaves it. */
export async function setVerificationStatus(id: string, status: VerificationStatus, opts: { expiresAt?: Date | null; studentIds?: string[] } = {}): Promise<void> {
  const db = await getDb();
  const decided = status === "eligible" || status === "ineligible";
  await db
    .update(schema.verifications)
    .set({
      status,
      stage: decided ? "decided" : "submitted",
      decidedAt: decided ? now() : null,
      expiresAt: opts.expiresAt === undefined ? (decided ? addMs(now(), 300 * MS.day) : null) : opts.expiresAt,
      ...(opts.studentIds ? { studentMemberIds: opts.studentIds } : {}),
      updatedAt: now(),
    })
    .where(eq(schema.verifications.id, id));
}

export function baseDraft(family: TestFamily, sgo: TestSgo, overrides: Partial<CreateDraftInput> = {}): CreateDraftInput {
  return {
    householdId: family.householdId,
    studentMemberId: family.studentId,
    sgoOrgId: sgo.orgId,
    mode: "test",
    vendor: { name: "Synthetic Tutoring Co", kind: "tutoring", website: "https://synthetic-tutoring.example.com/rates", state: "TX", city: "Houston" },
    category: "academic_tutoring",
    description: "SYNTHETIC: weekly math tutoring, spring term",
    amountCents: 125_000,
    servicePeriodStart: "2027-01-11",
    servicePeriodEnd: "2027-05-21",
    vendorReference: "INV-2027-0042",
    ...overrides,
  };
}

export const SYNTHETIC_PDF = syntheticFile("pdf");

/** A draft with an invoice attached. */
export async function draftWithInvoice(family: TestFamily, sgo: TestSgo, overrides: Partial<CreateDraftInput> = {}, pdf: Uint8Array = SYNTHETIC_PDF): Promise<FamilyRequestView> {
  const draft = await createDraft(baseDraft(family, sgo, overrides), family.actor);
  await addRequestDocument(draft.id, { kind: "invoice", bytes: pdf, filename: "invoice.pdf", contentType: "application/pdf" }, family.actor);
  return draft;
}

/** Attaches the household's income check (linking an existing one when there is) and submits with the shown words. */
export async function attachAndSubmit(requestId: string, family: TestFamily): Promise<FamilyRequestView> {
  await attachVerification(requestId, family.actor);
  const shown = await previewStatement(requestId, family.actor, "en");
  return submitRequest(requestId, { locale: "en", shownSha256: shown.sha256 }, family.actor);
}

/** A request that reached the SGO's queue (eligible income check with that SGO already on file). */
export async function inReview(family: TestFamily, sgo: TestSgo, overrides: Partial<CreateDraftInput> = {}, pdf?: Uint8Array): Promise<FamilyRequestView> {
  const draft = await draftWithInvoice(family, sgo, overrides, pdf);
  return attachAndSubmit(draft.id, family);
}

/** A distinct synthetic PDF (a different SHA-256 each call). */
export function uniquePdf(label: string): Uint8Array {
  return Buffer.concat([Buffer.from(SYNTHETIC_PDF), Buffer.from(`\n% SYNTHETIC ${label}\n`, "ascii")]);
}

/**
 * SGO decides the household eligible through the real pipeline (synthetic W-2 and a no-other-income statement), so
 * the result has a stored decision and evidence and can be reused as a passport.
 */
export async function realEligibleResult(sgo: TestSgo, family: TestFamily): Promise<string> {
  const { verification } = await startedVerification(sgo, family, { externalRef: `SYN-${sgo.orgId.slice(-4)}` });
  await addDocument({ verificationId: verification.id, declaredKind: "w2", memberId: family.ownerMemberId, bytes: await syntheticW2({ box1Cents: 4_125_000 }), filename: "w2.pdf", contentType: "application/pdf" }, family.actor);
  await signCertification(verification.id, family.actor, { kind: "no_other_income", locale: "en" });
  await submit(verification.id, family.actor);
  await drainJobs();
  return verification.id;
}

/** A stored synthetic object (used where a row needs an evidence file to exist). */
export async function syntheticJsonObject(orgId: string): Promise<string> {
  const obj = await putObject({ bytes: Buffer.from('{"synthetic":true}', "utf8"), contentType: "application/json", purpose: "evidence_json", filename: "synthetic.json", orgId });
  return obj.id;
}
