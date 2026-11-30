/**
 * The family side of purchase requests on the embedded database. Every organization, family, vendor, amount and file
 * is SYNTHETIC.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { sha256Hex } from "@/lib/crypto";
import { reconstructConsent, renderConsent } from "@/server/consents";
import { addMember } from "@/server/households";
import { listEvents } from "@/server/events";
import { getObjectMeta } from "@/server/storage";
import { syntheticFile } from "@/server/storage/testing";
import { systemActor, updateSgoRequestPolicy } from "@/server/sgos";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf } from "../verifications/test-support";
import {
  addRequestDocument,
  answerMoreInfo,
  attachVerification,
  cancelRequest,
  createDraft,
  getFamilyRequest,
  listFamilyRequests,
  listSgosAcceptingRequests,
  previewStatement,
  removeRequestDocument,
  submitRequest,
  updateDraft,
  vendorReferenceKey,
} from "./family";
import { NOT_ELIGIBLE_TEXT } from "./copy";
import { requestMoreInfo } from "./sgo";
import { applyVerificationToRequest } from "./sync";
import {
  attachAndSubmit,
  baseDraft,
  draftWithInvoice,
  drainJobs,
  fakeVerification,
  inReview,
  makeAcceptingSgo,
  makeTestFamily,
  makeTestSgo,
  REQ_TEST_NOW,
  reviewer,
  setVerificationStatus,
  uniquePdf,
} from "./test-support";

async function requestRow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, id));
  return row;
}

async function timeline(id: string): Promise<string[]> {
  const db = await getDb();
  return (await db.select().from(schema.requestEvents).where(eq(schema.requestEvents.requestId, id)).orderBy(schema.requestEvents.createdAt, schema.requestEvents.id)).map((e) => e.type);
}

describe("family purchase requests", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  describe("choosing an organization", () => {
    it("lists only accepting SGOs in the household's State, with the note and whether a usable result exists", async () => {
      const accepting = await makeAcceptingSgo("Listing Synthetic Fund", { requestNote: "SYNTHETIC: tutoring and books." });
      await makeTestSgo("Not Accepting Synthetic Fund");
      const elsewhere = await makeAcceptingSgo("Oklahoma Synthetic Fund");
      const db = await getDb();
      await db.update(schema.sgoProfiles).set({ state: "OK" }).where(eq(schema.sgoProfiles.orgId, elsewhere.orgId));
      const family = await makeTestFamily();
      const before = await listSgosAcceptingRequests(family.householdId, family.actor, { mode: "test" });
      expect(before).toEqual([expect.objectContaining({ orgId: accepting.orgId, name: "Listing Synthetic Fund", note: "SYNTHETIC: tutoring and books.", hasUsableResult: false, hasCheckInProgress: false, canReuseResult: false })]);
      await fakeVerification(accepting.orgId, family);
      expect((await listSgosAcceptingRequests(family.householdId, family.actor, { mode: "test" }))[0]).toMatchObject({ hasUsableResult: true });
      expect((await listSgosAcceptingRequests(family.householdId, family.actor, { mode: "live" }))[0]).toMatchObject({ hasUsableResult: false });

      const stranger = await makeTestFamily("stranger@example.com");
      expect((await errorOf(listSgosAcceptingRequests(family.householdId, stranger.actor, { mode: "test" }))).code).toBe("not_found");
      await db.update(schema.households).set({ state: null }).where(eq(schema.households.id, family.householdId));
      expect(await listSgosAcceptingRequests(family.householdId, family.actor, { mode: "test" })).toEqual([]);
    });
  });

  describe("drafts", () => {
    it("creates a draft with untrusted text cleaned, the reference key derived and an audit entry", async () => {
      const sgo = await makeAcceptingSgo("Draft Synthetic Fund");
      const family = await makeTestFamily();
      const draft = await createDraft(baseDraft(family, sgo, { description: "  SYNTHETIC:\r\n\r\n\r\n\r\nline two  ", vendorReference: " inv-2027 / 0042 ", vendorPriceUrl: "synthetic-tutoring.example.com/prices" }), family.actor);
      expect(draft).toMatchObject({ status: "draft", canEdit: true, canCancel: true, description: "SYNTHETIC:\n\nline two", vendorReference: "inv-2027 / 0042", vendorPriceUrl: "https://synthetic-tutoring.example.com/prices", alreadyPaid: false });
      expect((await requestRow(draft.id)).vendorReferenceKey).toBe("INV20270042");
      expect(draft.statusText.en).toContain("Draft");
      expect(draft.statusText.es).toContain("Borrador");
      const db = await getDb();
      expect(await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "request.create"), eq(schema.auditLogs.targetId, draft.id)))).toHaveLength(1);
    });

    it("refuses an SGO that does not accept requests, another State's SGO, a disallowed category, a non-student and bad input", async () => {
      const sgo = await makeAcceptingSgo("Guard Synthetic Fund", { allowedCategories: ["tuition", "academic_tutoring"] });
      const closed = await makeTestSgo("Closed Synthetic Fund");
      const family = await makeTestFamily();
      const other = await makeTestFamily("other-family@example.com");
      expect((await errorOf(createDraft(baseDraft(family, closed), family.actor))).code).toBe("not_found");
      const db = await getDb();
      await db.update(schema.households).set({ state: "OK" }).where(eq(schema.households.id, family.householdId));
      expect((await errorOf(createDraft(baseDraft(family, sgo), family.actor))).code).toBe("not_found");
      await db.update(schema.households).set({ state: "TX" }).where(eq(schema.households.id, family.householdId));
      expect(await errorOf(createDraft(baseDraft(family, sgo, { category: "uniforms" }), family.actor))).toMatchObject({ code: "validation_failed", details: { fields: { category: expect.any(String) } } });
      expect((await errorOf(createDraft(baseDraft(family, sgo, { studentMemberId: family.ownerMemberId }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { studentMemberId: other.studentId }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo), other.actor))).code).toBe("not_found");
      for (const amountCents of [0, -5, 1.5, 10_000_001, Number.NaN]) expect((await errorOf(createDraft(baseDraft(family, sgo, { amountCents }), family.actor))).code, String(amountCents)).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { servicePeriodStart: "2027-02-30" }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { servicePeriodStart: "2027-05-01", servicePeriodEnd: "2027-04-01" }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { servicePeriodStart: null, servicePeriodEnd: "2027-04-01" }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { servicePeriodStart: "2027-01-01", servicePeriodEnd: "2029-06-01" }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { description: "ok‮" }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { vendorPriceUrl: "javascript:alert(1)" }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft(baseDraft(family, sgo, { vendorReference: "x".repeat(101) }), family.actor))).code).toBe("validation_failed");
      expect((await errorOf(createDraft({ ...baseDraft(family, sgo), markupCents: 100 } as never, family.actor))).code).toBe("validation_failed");
      expect(await db.select().from(schema.purchaseRequests)).toHaveLength(0);
    });

    it("a linked adult may draft, attach files and submit, but only the owner attaches an income check", async () => {
      const sgo = await makeAcceptingSgo("Adult Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const db = await getDb();
      const { userByEmail } = await import("../verifications/test-support");
      const adultUser = await userByEmail("second-adult@example.com");
      await db.insert(schema.householdMembers).values({ id: (await import("@/lib/ids")).newId("member"), householdId: family.householdId, kind: "adult", firstName: "Casey", lastName: "Sample", relationship: "parent", userId: adultUser.id });
      const adult = { userId: adultUser.id };
      const draft = await draftWithInvoice(family, sgo);
      const byAdult = await createDraft(baseDraft(family, sgo, { vendorReference: "INV-ADULT" }), adult);
      expect(byAdult.status).toBe("draft");
      await addRequestDocument(byAdult.id, { kind: "quote", bytes: uniquePdf("adult"), filename: "quote.pdf", contentType: "application/pdf" }, adult);
      expect((await errorOf(attachVerification(byAdult.id, adult))).code).toBe("forbidden");
      await attachVerification(byAdult.id, family.actor);
      const shown = await previewStatement(byAdult.id, adult, "en");
      expect((await submitRequest(byAdult.id, { locale: "en", shownSha256: shown.sha256 }, adult)).status).toBe("in_review");
      const [consent] = await db.select().from(schema.consents).where(eq(schema.consents.id, (await requestRow(byAdult.id)).statementConsentId!));
      expect(consent.userId).toBe(adultUser.id);
      expect((await getFamilyRequest(draft.id, adult)).id).toBe(draft.id);
    });

    it("edits a draft and refuses a vendor id the household may not pick", async () => {
      const sgo = await makeAcceptingSgo("Edit Synthetic Fund");
      const family = await makeTestFamily();
      const stranger = await makeTestFamily("vendor-owner@example.com");
      const strangerDraft = await createDraft(baseDraft(stranger, sgo, { vendor: { name: "Stranger Private Tutor" } }), stranger.actor);
      expect((await errorOf(createDraft(baseDraft(family, sgo, { vendor: { vendorId: strangerDraft.vendor.id } }), family.actor))).code).toBe("not_found");

      const draft = await createDraft(baseDraft(family, sgo), family.actor);
      const again = await createDraft(baseDraft(family, sgo, { vendor: { vendorId: draft.vendor.id } }), family.actor);
      expect(again.vendor.id).toBe(draft.vendor.id);

      const second = await addMember(family.householdId, { kind: "student", firstName: "Jordan", lastName: "Sample", relationship: "self" }, family.actor);
      const updated = await updateDraft(draft.id, { amountCents: 99_000, studentMemberId: second.id, alreadyPaid: true, vendorReference: null }, family.actor);
      expect(updated).toMatchObject({ amountCents: 99_000, student: { id: second.id }, alreadyPaid: true, vendorReference: null });
      expect((await requestRow(draft.id)).vendorReferenceKey).toBeNull();
      expect((await errorOf(updateDraft(draft.id, {}, family.actor))).code).toBe("validation_failed");
      expect((await errorOf(updateDraft(draft.id, { servicePeriodEnd: "2026-01-01" }, family.actor))).code).toBe("validation_failed");
      expect((await errorOf(updateDraft(draft.id, { amountCents: 1 }, stranger.actor))).code).toBe("not_found");
      expect(await timeline(draft.id)).toEqual(["created", "draft.updated"]);
    });
  });

  describe("documents", () => {
    it("accepts PDFs and images by their bytes, dedupes by hash, caps the count, and purges a removed file", async () => {
      const sgo = await makeAcceptingSgo("Docs Synthetic Fund");
      const family = await makeTestFamily();
      const stranger = await makeTestFamily("docs-stranger@example.com");
      const draft = await createDraft(baseDraft(family, sgo), family.actor);
      const pdf = await addRequestDocument(draft.id, { kind: "invoice", bytes: syntheticFile("pdf"), filename: "../../etc/invoice.pdf", contentType: "application/pdf" }, family.actor);
      expect(pdf).toMatchObject({ duplicate: false, document: { kind: "invoice", contentType: "application/pdf", uploadedBy: "family" } });
      expect(pdf.document.filename).not.toContain("/");
      expect((await addRequestDocument(draft.id, { kind: "quote", bytes: syntheticFile("pdf"), filename: "again.pdf", contentType: "application/pdf" }, family.actor)).duplicate).toBe(true);
      const png = await addRequestDocument(draft.id, { kind: "receipt", bytes: syntheticFile("png"), filename: "receipt.png", contentType: "image/png" }, family.actor);
      expect(png.document.contentType).toBe("image/png");

      const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64)]);
      expect((await errorOf(addRequestDocument(draft.id, { kind: "invoice", bytes: exe, filename: "invoice.pdf", contentType: "application/pdf" }, family.actor))).code).toBe("validation_failed");
      expect((await errorOf(addRequestDocument(draft.id, { kind: "invoice", bytes: syntheticFile("gif"), filename: "x.gif", contentType: "image/gif" }, family.actor))).code).toBe("validation_failed");
      expect((await errorOf(addRequestDocument(draft.id, { kind: "contract" as never, bytes: syntheticFile("pdf"), filename: "x.pdf", contentType: "application/pdf" }, family.actor))).code).toBe("validation_failed");
      expect((await errorOf(addRequestDocument(draft.id, { kind: "invoice", bytes: uniquePdf("stranger"), filename: "x.pdf", contentType: "application/pdf" }, stranger.actor))).code).toBe("not_found");

      for (let i = 0; i < 8; i++) await addRequestDocument(draft.id, { kind: "other", bytes: uniquePdf(`n${i}`), filename: `n${i}.pdf`, contentType: "application/pdf" }, family.actor);
      expect(await errorOf(addRequestDocument(draft.id, { kind: "other", bytes: uniquePdf("eleventh"), filename: "x.pdf", contentType: "application/pdf" }, family.actor))).toMatchObject({ code: "conflict", details: { reason: "too_many_documents" } });

      const db = await getDb();
      const [row] = await db.select().from(schema.requestDocuments).where(eq(schema.requestDocuments.id, png.document.id));
      expect((await getObjectMeta(row.objectId)).purpose).toBe("request_document");
      await removeRequestDocument(draft.id, png.document.id, family.actor);
      expect((await getObjectMeta(row.objectId)).deletedAt).not.toBeNull();
      expect((await getFamilyRequest(draft.id, family.actor)).documents.map((d) => d.id)).not.toContain(png.document.id);
      expect((await errorOf(removeRequestDocument(draft.id, png.document.id, family.actor))).code).toBe("not_found");
      expect((await errorOf(removeRequestDocument(draft.id, pdf.document.id, stranger.actor))).code).toBe("not_found");
    });
  });

  describe("income check", () => {
    it("links an eligible check with the SGO, and moves a submitted request to review at once", async () => {
      const sgo = await makeAcceptingSgo("Linked Synthetic Fund");
      const family = await makeTestFamily();
      const v = await fakeVerification(sgo.orgId, family);
      const draft = await draftWithInvoice(family, sgo);
      const attached = await attachVerification(draft.id, family.actor);
      expect(attached).toMatchObject({ outcome: "linked", verificationId: v.id, verificationStatus: "eligible", familyPath: `/family/verifications/${v.id}` });
      expect((await attachVerification(draft.id, family.actor)).outcome).toBe("linked");
      const shown = await previewStatement(draft.id, family.actor, "en");
      const sent = await submitRequest(draft.id, { locale: "en", shownSha256: shown.sha256 }, family.actor);
      expect(sent.status).toBe("in_review");
      expect(sent.statusText.en).toContain("not an approval");
      const events = await listEvents({ orgId: sgo.orgId, type: "request.submitted" });
      expect(events).toHaveLength(1);
      expect(JSON.stringify(events[0]!.payload)).not.toMatch(/Riley|Sample|Synthetic Tutoring|SYNTHETIC/);
      const db = await getDb();
      const mails = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_in_queue"));
      expect(mails.map((m) => m.toEmail).sort()).toEqual(["owner-linked-synthetic-fund@example.org", "reviewer-linked-synthetic-fund@example.org"]);
      expect(mails[0]!.text).not.toContain("Riley");
    });

    it("starts a new check created by the request, opened for this household, and maps its later decision", async () => {
      const sgo = await makeAcceptingSgo("Started Synthetic Fund");
      const family = await makeTestFamily();
      const draft = await draftWithInvoice(family, sgo);
      const started = await attachVerification(draft.id, family.actor);
      expect(started.outcome).toBe("started");
      const db = await getDb();
      const [v] = await db.select().from(schema.verifications).where(eq(schema.verifications.id, started.verificationId));
      expect(v).toMatchObject({ householdId: family.householdId, createdByType: "request", createdById: draft.id, externalRef: draft.id, orgId: sgo.orgId, mode: "test", status: "pending", stage: "started" });
      expect(started.familyPath).toBe(`/family/verifications/${v.id}`);
      // A second call returns the same check (no duplicates).
      expect(await attachVerification(draft.id, family.actor)).toMatchObject({ outcome: "linked", verificationId: v.id });
      expect(await db.select().from(schema.verifications).where(eq(schema.verifications.householdId, family.householdId))).toHaveLength(1);

      const shown = await previewStatement(draft.id, family.actor, "es");
      const sent = await submitRequest(draft.id, { locale: "es", shownSha256: shown.sha256 }, family.actor);
      expect(sent.status).toBe("submitted");
      expect(sent.statusText.es).toContain("no promete una beca");

      // The verification is decided: the job maps eligible to the SGO's queue.
      await setVerificationStatus(v.id, "eligible", { studentIds: [family.studentId] });
      await applyVerificationToRequest({ requestId: draft.id, verificationId: v.id });
      expect((await requestRow(draft.id)).status).toBe("in_review");
      // A job for another verification id is ignored.
      expect(await applyVerificationToRequest({ requestId: draft.id, verificationId: "ver_other" })).toBeNull();
    });

    it("leaves a pending or needs_review request submitted; declines an ineligible one as not eligible with exactly that wording", async () => {
      const sgo = await makeAcceptingSgo("Mapping Synthetic Fund");
      const family = await makeTestFamily();
      const v = await fakeVerification(sgo.orgId, family, { status: "pending" });
      const draft = await draftWithInvoice(family, sgo);
      const sent = await attachAndSubmit(draft.id, family);
      expect(sent.status).toBe("submitted");
      await setVerificationStatus(v.id, "needs_review");
      await applyVerificationToRequest({ requestId: draft.id, verificationId: v.id });
      expect((await requestRow(draft.id)).status).toBe("submitted");
      await setVerificationStatus(v.id, "ineligible");
      await applyVerificationToRequest({ requestId: draft.id, verificationId: v.id });
      const row = await requestRow(draft.id);
      expect(row).toMatchObject({ status: "declined", declineCode: "not_eligible", decidedBy: "system" });
      const view = await getFamilyRequest(draft.id, family.actor);
      expect(view.statusText).toEqual(NOT_ELIGIBLE_TEXT);
      expect(view.statusText.en).toBe("Not approved: your household did not meet the income requirement. This is not the organization declining the expense.");
      expect(view.decision).toMatchObject({ declineCode: "not_eligible", declineReason: null });
      expect(await listEvents({ orgId: sgo.orgId, type: "request.declined" })).toHaveLength(1);
      const db = await getDb();
      const [mail] = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_not_eligible"));
      expect(mail?.text).toContain("did not meet the income requirement");
      // Idempotent: a retried job changes nothing.
      await applyVerificationToRequest({ requestId: draft.id, verificationId: v.id });
      expect(await listEvents({ orgId: sgo.orgId, type: "request.declined" })).toHaveLength(1);
    });

    it("flags an eligible check that does not list the student, and lets the family attach another", async () => {
      const sgo = await makeAcceptingSgo("Student Synthetic Fund");
      const family = await makeTestFamily();
      const v = await fakeVerification(sgo.orgId, family, { status: "pending" });
      const draft = await draftWithInvoice(family, sgo);
      await attachAndSubmit(draft.id, family);
      await setVerificationStatus(v.id, "eligible", { studentIds: ["hm_someone_else"] });
      await applyVerificationToRequest({ requestId: draft.id, verificationId: v.id });
      const view = await getFamilyRequest(draft.id, family.actor);
      expect(view).toMatchObject({ status: "submitted", studentNotCovered: true });
      expect(view.statusText.en).toContain("does not list this student");
      const again = await attachVerification(draft.id, family.actor);
      expect(again.outcome).toBe("started");
      expect(again.verificationId).not.toBe(v.id);
      expect((await requestRow(draft.id)).studentNotCovered).toBe(false);
    });

    it("refuses to submit with an ineligible or closed check, without a price document, or once sent", async () => {
      const sgo = await makeAcceptingSgo("Submit Guard Synthetic Fund");
      const family = await makeTestFamily();
      const noDoc = await createDraft(baseDraft(family, sgo), family.actor);
      expect(await errorOf(submitRequest(noDoc.id, { locale: "en" }, family.actor))).toMatchObject({ code: "conflict", details: { reason: "no_verification" } });
      const v = await fakeVerification(sgo.orgId, family);
      await attachVerification(noDoc.id, family.actor);
      await addRequestDocument(noDoc.id, { kind: "other", bytes: uniquePdf("other"), filename: "other.pdf", contentType: "application/pdf" }, family.actor);
      expect(await errorOf(submitRequest(noDoc.id, { locale: "en" }, family.actor))).toMatchObject({ code: "conflict", details: { reason: "no_price_document" } });
      await setVerificationStatus(v.id, "ineligible");
      await addRequestDocument(noDoc.id, { kind: "quote", bytes: uniquePdf("quote"), filename: "quote.pdf", contentType: "application/pdf" }, family.actor);
      expect(await errorOf(submitRequest(noDoc.id, { locale: "en" }, family.actor))).toMatchObject({ code: "conflict", details: { reason: "verification_ineligible" } });
      await setVerificationStatus(v.id, "eligible", { expiresAt: new Date("2026-11-01T00:00:00Z") });
      expect(await errorOf(submitRequest(noDoc.id, { locale: "en" }, family.actor))).toMatchObject({ code: "conflict", details: { reason: "verification_unusable" } });
      expect((await errorOf(submitRequest(noDoc.id, { locale: "fr" as never }, family.actor))).code).toBe("validation_failed");
    });
  });

  describe("the statement", () => {
    it("stores the exact words and their hash through consents, and refuses changed words", async () => {
      const sgo = await makeAcceptingSgo("Statement Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const draft = await draftWithInvoice(family, sgo);
      await attachVerification(draft.id, family.actor);
      const shown = await previewStatement(draft.id, family.actor, "en");
      expect(shown.text).toContain("Riley Sample");
      expect(shown.text).toContain("$1,250.00");
      expect(shown.text).toContain("Synthetic Tutoring Co");
      expect(shown.text).toContain(draft.id);
      for (const phrase of [
        "matches the invoice, quote or receipt you attached",
        "is not related, directly or indirectly, to Riley Sample or to your family",
        "does not add up to more than its cost",
        "the extra amount goes back to Statement Synthetic Fund",
        "Sending it does not promise a scholarship or a payment",
        "the name Riley Sample and the invoice or reference number",
        "only that such a request exists, its status and its amount",
        "We never charge you a fee",
        "proposed rules. They are not final",
      ]) {
        expect(shown.text, phrase).toContain(phrase);
      }
      expect(await errorOf(submitRequest(draft.id, { locale: "en", shownSha256: sha256Hex("something else") }, family.actor))).toMatchObject({ code: "conflict", details: { reason: "copy_changed" } });
      expect((await requestRow(draft.id)).status).toBe("draft");

      const sent = await submitRequest(draft.id, { locale: "en", shownSha256: shown.sha256 }, family.actor);
      const row = await requestRow(draft.id);
      const db = await getDb();
      const [consent] = await db.select().from(schema.consents).where(eq(schema.consents.id, row.statementConsentId!));
      expect(consent).toMatchObject({ kind: "purchase_request_statement", copyVersion: "purchase_request_statement.v1", copySha256: shown.sha256, householdId: family.householdId, recipientOrgId: sgo.orgId, userId: family.userId, locale: "en", verificationId: null });
      expect(reconstructConsent(consent)?.text).toBe(shown.text);
      expect(sent.statement?.consentId).toBe(consent.id);
      // The words are re-rendered on the server: the same variables give the same hash.
      expect(renderConsent("purchase_request_statement", "en", (consent.scope as { vars: never }).vars).sha256).toBe(shown.sha256);
      expect(await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "request.submit"), eq(schema.auditLogs.targetId, draft.id)))).toHaveLength(1);
      expect((await errorOf(submitRequest(draft.id, { locale: "en" }, family.actor))).details).toMatchObject({ reason: "not_draft" });
      expect((await errorOf(updateDraft(draft.id, { amountCents: 1 }, family.actor))).details).toMatchObject({ reason: "not_draft" });
    });
  });

  describe("passport reuse", () => {
    it("offers the passport permission for an eligible result with another SGO; a reuse that does not stand falls back to the normal intake", async () => {
      const a = await makeAcceptingSgo("Passport A Synthetic Fund");
      const b = await makeAcceptingSgo("Passport B Synthetic Fund");
      const family = await makeTestFamily();
      const db = await getDb();
      // An eligible result with A that has a stored decision and evidence, without the documents behind it.
      const source = await fakeVerification(a.orgId, family);
      const { syntheticJsonObject } = await import("./test-support");
      await db
        .update(schema.verifications)
        .set({ evidenceJsonObjectId: await syntheticJsonObject(a.orgId), decision: { validUntil: "2027-09-01" }, householdSize: 2, countyFips: "48201" })
        .where(eq(schema.verifications.id, source.id));

      const draft = await draftWithInvoice(family, b);
      const offer = await attachVerification(draft.id, family.actor);
      expect(offer.outcome).toBe("reuse_available");
      if (offer.outcome !== "reuse_available") throw new Error("unreachable");
      expect(offer.source).toMatchObject({ verificationId: source.id, orgName: "Passport A Synthetic Fund" });
      expect(offer.consent.kind).toBe("passport_reuse");
      expect(offer.consent.text).toContain("Passport B Synthetic Fund");
      const [target] = await db.select().from(schema.verifications).where(eq(schema.verifications.id, offer.verificationId));
      expect(target).toMatchObject({ orgId: b.orgId, householdId: family.householdId, createdByType: "request" });
      // Asking again offers the same thing on the same target.
      expect(await attachVerification(draft.id, family.actor)).toMatchObject({ outcome: "reuse_available", verificationId: offer.verificationId });

      const { confirmPassportReuse } = await import("./family");
      const result = await confirmPassportReuse(draft.id, { sourceVerificationId: source.id, attestsNothingChanged: true, locale: "en", shownSha256: offer.consent.sha256 }, family.actor).catch((e: unknown) => e);
      // The fabricated source has no evidence behind it, so the re-run cannot stand: either refused as a changed
      // household or a fallback into the normal flow. Both leave the request in draft with its check linked.
      if (result instanceof Error) expect((result as { code?: string }).code).toBe("conflict");
      else expect((result as { outcome: string }).outcome).toBe("fallback");
      expect(await requestRow(draft.id)).toMatchObject({ status: "draft", verificationId: offer.verificationId });
    });
  });

  describe("more information, cancel and views", () => {
    it("answers a question back to review, cancels before approval, and never shows another household's request", async () => {
      const sgo = await makeAcceptingSgo("Answer Synthetic Fund");
      const family = await makeTestFamily();
      const other = await makeTestFamily("view-other@example.com");
      await fakeVerification(sgo.orgId, family);
      const req = await inReview(family, sgo);
      const rev = await reviewer(sgo);
      await requestMoreInfo(sgo.orgId, req.id, { message: "Please attach the SYNTHETIC rate sheet." }, rev);
      const waiting = await getFamilyRequest(req.id, family.actor);
      expect(waiting).toMatchObject({ status: "more_info", moreInfo: { message: "Please attach the SYNTHETIC rate sheet." } });
      await addRequestDocument(req.id, { kind: "other", bytes: uniquePdf("rates"), filename: "rates.pdf", contentType: "application/pdf" }, family.actor);
      expect((await errorOf(answerMoreInfo(req.id, { answer: "" }, family.actor))).code).toBe("validation_failed");
      const answered = await answerMoreInfo(req.id, { answer: "Attached the rate sheet." }, family.actor);
      expect(answered).toMatchObject({ status: "in_review", moreInfoAnswer: "Attached the rate sheet." });
      expect((await errorOf(answerMoreInfo(req.id, { answer: "Again" }, family.actor))).details).toMatchObject({ reason: "not_waiting" });
      expect((await errorOf(addRequestDocument(req.id, { kind: "other", bytes: uniquePdf("late"), filename: "late.pdf", contentType: "application/pdf" }, family.actor))).details).toMatchObject({ reason: "documents_locked" });

      expect((await errorOf(getFamilyRequest(req.id, other.actor))).code).toBe("not_found");
      expect((await errorOf(cancelRequest(req.id, other.actor))).code).toBe("not_found");
      expect((await listFamilyRequests(other.householdId, other.actor)).length).toBe(0);
      expect((await errorOf(listFamilyRequests(family.householdId, other.actor))).code).toBe("not_found");

      const canceled = await cancelRequest(req.id, family.actor);
      expect(canceled).toMatchObject({ status: "canceled", canCancel: false });
      expect((await cancelRequest(req.id, family.actor)).status).toBe("canceled");
      const list = await listFamilyRequests(family.householdId, family.actor, { mode: "test" });
      expect(list).toEqual([expect.objectContaining({ id: req.id, status: "canceled", sgoName: "Answer Synthetic Fund", vendorName: "Synthetic Tutoring Co", studentFirstName: "Riley", amountCents: 125_000 })]);
      expect(await timeline(req.id)).toEqual(expect.arrayContaining(["created", "document.added", "verification.attached", "status.submitted", "status.in_review", "status.more_info", "status.canceled"]));
    });

    it("a family member never sees the SGO's internal notes or acknowledgements", async () => {
      const { approveRequest } = await import("./sgo");
      const sgo = await makeAcceptingSgo("Notes Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const req = await inReview(family, sgo, { alreadyPaid: true });
      await approveRequest(sgo.orgId, req.id, { amountCents: 100_000, route: "family_reimbursement", notes: "INTERNAL-NOTE-SYNTHETIC" }, await reviewer(sgo));
      const view = await getFamilyRequest(req.id, family.actor);
      expect(view).toMatchObject({ status: "approved", decision: { approvedAmountCents: 100_000, route: "family_reimbursement" }, canCancel: false });
      expect(view.statusText.en).toContain("approved this request for up to $1,000.00");
      expect(view.statusText.en).not.toMatch(/will (be )?pa(y|id)/i);
      expect(JSON.stringify(view)).not.toContain("INTERNAL-NOTE-SYNTHETIC");
      expect((await errorOf(cancelRequest(req.id, family.actor))).details).toMatchObject({ reason: "not_cancelable" });
    });

    it("an SGO that stops accepting requests or narrows its categories stops new submissions", async () => {
      const sgo = await makeAcceptingSgo("Policy Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const draft = await draftWithInvoice(family, sgo);
      await attachVerification(draft.id, family.actor);
      await updateSgoRequestPolicy(sgo.orgId, { allowedCategories: ["tuition"] }, systemActor("test"));
      expect((await errorOf(submitRequest(draft.id, { locale: "en" }, family.actor))).code).toBe("validation_failed");
      await updateSgoRequestPolicy(sgo.orgId, { allowedCategories: null, acceptsRequests: false }, systemActor("test"));
      expect((await errorOf(submitRequest(draft.id, { locale: "en" }, family.actor))).code).toBe("not_found");
    });
  });

  it("drained jobs from a full submission leave nothing dead", async () => {
    const sgo = await makeAcceptingSgo("Jobs Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(sgo.orgId, family);
    await inReview(family, sgo);
    await drainJobs();
    const db = await getDb();
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.status, "dead"))).toEqual([]);
  });

  it("vendorReferenceKey ignores case, spaces and punctuation", () => {
    expect(vendorReferenceKey("inv-2027 / 0042")).toBe("INV20270042");
    expect(vendorReferenceKey("  ")).toBeNull();
    expect(vendorReferenceKey(null)).toBeNull();
  });
});
