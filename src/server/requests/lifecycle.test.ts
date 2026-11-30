/**
 * Expiry, household deletion, the real passport reuse path and job wiring. Every organization, family, vendor and
 * file is SYNTHETIC.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { allJobHandlers, allRecurringJobs } from "@/server/jobs/registry";
import { processDeletionRequest } from "@/server/households";
import { makePlatformAdmin } from "@/server/households/test-support";
import { getObjectMeta } from "@/server/storage";
import { REQUEST_VERIFICATION_UPDATED_JOB } from "@/server/verifications";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf, hideEnumerableArrayExtensions } from "../verifications/test-support";
import { answerMoreInfo, attachVerification, confirmPassportReuse, createDraft, getFamilyRequest, previewStatement, submitRequest } from "./family";
import { expireStaleRequests, REQUEST_EXPIRE_JOB } from "./expiry";
import { approveRequest, getRequestDetail, requestMoreInfo } from "./sgo";
import { baseDraft, draftWithInvoice, drainJobs, fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, realEligibleResult, REQ_TEST_NOW, reviewer, uniquePdf } from "./test-support";

const DAY = 86_400_000;

async function requestRow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, id));
  return row;
}

describe("request lifecycle", () => {
  useTestDb();
  beforeAll(() => hideEnumerableArrayExtensions());
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("registers its job handlers and the hourly expiry", () => {
    const handlers = allJobHandlers();
    expect(typeof handlers[REQUEST_VERIFICATION_UPDATED_JOB]).toBe("function");
    expect(typeof handlers[REQUEST_EXPIRE_JOB]).toBe("function");
    expect(allRecurringJobs()).toEqual(expect.arrayContaining([{ type: REQUEST_EXPIRE_JOB, everyMs: 3_600_000 }]));
  });

  describe("expiry", () => {
    it("expires a draft untouched for 60 days and a question unanswered for 30 days, at the boundary and not before", async () => {
      const sgo = await makeAcceptingSgo("Expiry Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const draft = await createDraft(baseDraft(family, sgo), family.actor);
      const waiting = await inReview(family, sgo, { vendorReference: "INV-W" }, uniquePdf("w"));
      await requestMoreInfo(sgo.orgId, waiting.id, { message: "Which term?" }, await reviewer(sgo));
      const answered = await inReview(family, sgo, { vendorReference: "INV-A" }, uniquePdf("a"));
      await requestMoreInfo(sgo.orgId, answered.id, { message: "Which term?" }, await reviewer(sgo));

      setTestNow(new Date(Date.parse(REQ_TEST_NOW) + 30 * DAY - 1000));
      expect(await expireStaleRequests()).toEqual({ drafts: 0, moreInfo: 0 });
      await answerMoreInfo(answered.id, { answer: "Spring term." }, family.actor);

      setTestNow(new Date(Date.parse(REQ_TEST_NOW) + 30 * DAY));
      expect(await expireStaleRequests()).toEqual({ drafts: 0, moreInfo: 1 });
      expect(await requestRow(waiting.id)).toMatchObject({ status: "expired", expiredReason: "more_info_unanswered" });
      expect((await requestRow(answered.id)).status).toBe("in_review");

      setTestNow(new Date(Date.parse(REQ_TEST_NOW) + 60 * DAY));
      expect(await expireStaleRequests()).toEqual({ drafts: 1, moreInfo: 0 });
      expect(await requestRow(draft.id)).toMatchObject({ status: "expired", expiredReason: "stale_draft" });
      expect((await getFamilyRequest(draft.id, family.actor)).statusText.en).toContain("not finished in time");
      expect(await expireStaleRequests()).toEqual({ drafts: 0, moreInfo: 0 });
      const db = await getDb();
      expect(await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, "request.expire"))).toHaveLength(2);
      // An expired request is final.
      expect((await errorOf(submitRequest(draft.id, { locale: "en" }, family.actor))).details).toMatchObject({ reason: "not_draft" });
    });

    it("editing a draft keeps it alive", async () => {
      const sgo = await makeAcceptingSgo("Alive Synthetic Fund");
      const family = await makeTestFamily();
      const draft = await createDraft(baseDraft(family, sgo), family.actor);
      setTestNow(new Date(Date.parse(REQ_TEST_NOW) + 59 * DAY));
      const { updateDraft } = await import("./family");
      await updateDraft(draft.id, { amountCents: 120_000 }, family.actor);
      setTestNow(new Date(Date.parse(REQ_TEST_NOW) + 61 * DAY));
      expect((await expireStaleRequests()).drafts).toBe(0);
    });
  });

  describe("household deletion", () => {
    it("cancels open requests and purges their files; approved records stay with the SGO", async () => {
      const sgo = await makeAcceptingSgo("Deletion Synthetic Fund");
      const family = await makeTestFamily();
      await fakeVerification(sgo.orgId, family);
      const admin = await makePlatformAdmin();
      const draft = await draftWithInvoice(family, sgo, { vendorReference: "INV-D" }, uniquePdf("draft"));
      const open = await inReview(family, sgo, { vendorReference: "INV-O" }, uniquePdf("open"));
      const approved = await inReview(family, sgo, { vendorReference: "INV-P", amountCents: 33_000, servicePeriodStart: null, servicePeriodEnd: null }, uniquePdf("approved"));
      await approveRequest(sgo.orgId, approved.id, { amountCents: 33_000, route: "wallet_card" }, await reviewer(sgo));
      const db = await getDb();
      const objectOf = async (requestId: string) => (await db.select().from(schema.requestDocuments).where(eq(schema.requestDocuments.requestId, requestId)))[0]!.objectId;

      const report = await processDeletionRequest(family.householdId, { userId: admin.id }, { reason: "Synthetic family asked to delete their data." });
      expect(report.canceledRequestIds).toEqual([draft.id, open.id].sort());
      expect(await requestRow(draft.id)).toMatchObject({ status: "canceled", cancelReason: "household_deleted", canceledBy: admin.id });
      expect((await requestRow(open.id)).status).toBe("canceled");
      expect((await requestRow(approved.id)).status).toBe("approved");
      expect((await getObjectMeta(await objectOf(draft.id))).deletedAt).not.toBeNull();
      expect((await getObjectMeta(await objectOf(open.id))).deletedAt).not.toBeNull();
      expect((await getObjectMeta(await objectOf(approved.id))).deletedAt).toBeNull();
      const [entry] = await db.select().from(schema.requestEvents).where(and(eq(schema.requestEvents.requestId, open.id), eq(schema.requestEvents.type, "status.canceled")));
      expect(entry).toMatchObject({ actorId: admin.id, data: { cause: "household_deleted" } });
      const [auditEntry] = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, "household.deletion_processed"));
      expect((auditEntry!.metadata as { canceledRequestIds: string[] }).canceledRequestIds).toEqual([draft.id, open.id].sort());

      // Re-running is safe.
      expect((await processDeletionRequest(family.householdId, { userId: admin.id }, { reason: "Again." })).canceledRequestIds).toEqual([]);
      // The SGO still has its approved record.
      expect((await getRequestDetail(sgo.orgId, approved.id, await reviewer(sgo))).request.status).toBe("approved");
    });
  });

  describe("the real income-check pipeline", () => {
    it("a request waiting on a check it started moves to the SGO's queue when the decision and its evidence land", async () => {
      const sgo = await makeAcceptingSgo("Pipeline Synthetic Fund");
      const family = await makeTestFamily();
      const draft = await draftWithInvoice(family, sgo);
      const started = await attachVerification(draft.id, family.actor);
      expect(started.outcome).toBe("started");
      const shown = await previewStatement(draft.id, family.actor, "en");
      expect((await submitRequest(draft.id, { locale: "en", shownSha256: shown.sha256 }, family.actor)).status).toBe("submitted");

      const { addDocument, completeHousehold, recordSharingConsent, signCertification, submit } = await import("@/server/verifications");
      const { syntheticW2 } = await import("../verifications/test-support");
      await recordSharingConsent(started.verificationId, family.actor, { locale: "en" });
      await completeHousehold(started.verificationId, family.actor, { custody: { livesInMultipleHouseholds: false } });
      await addDocument({ verificationId: started.verificationId, declaredKind: "w2", memberId: family.ownerMemberId, bytes: await syntheticW2({ box1Cents: 4_125_000 }), filename: "w2.pdf", contentType: "application/pdf" }, family.actor);
      await signCertification(started.verificationId, family.actor, { kind: "no_other_income", locale: "en" });
      await submit(started.verificationId, family.actor);
      const db = await getDb();
      expect((await db.select().from(schema.jobs).where(eq(schema.jobs.type, REQUEST_VERIFICATION_UPDATED_JOB))).length).toBeGreaterThan(0);
      await drainJobs();
      expect(await db.select().from(schema.jobs).where(eq(schema.jobs.status, "dead"))).toEqual([]);
      expect((await requestRow(draft.id)).status).toBe("in_review");
      expect((await getRequestDetail(sgo.orgId, draft.id, await reviewer(sgo))).verification).toMatchObject({ status: "eligible", usable: true });
    });
  });

  describe("passport reuse through the real pipeline", () => {
    it("a result with SGO A is reused for a request to SGO B with a fresh permission; the request reaches B's queue", async () => {
      const a = await makeAcceptingSgo("Real Passport A Synthetic Fund");
      const b = await makeAcceptingSgo("Real Passport B Synthetic Fund");
      const family = await makeTestFamily();
      const sourceId = await realEligibleResult(a, family);
      const draft = await draftWithInvoice(family, b);
      const offer = await attachVerification(draft.id, family.actor);
      expect(offer.outcome).toBe("reuse_available");
      if (offer.outcome !== "reuse_available") throw new Error("unreachable");
      expect(offer.source.verificationId).toBe(sourceId);

      const shown = await previewStatement(draft.id, family.actor, "en");
      const sent = await submitRequest(draft.id, { locale: "en", shownSha256: shown.sha256 }, family.actor);
      expect(sent.status).toBe("submitted");

      const reused = await confirmPassportReuse(draft.id, { sourceVerificationId: sourceId, attestsNothingChanged: true, locale: "en", shownSha256: offer.consent.sha256 }, family.actor);
      expect(reused.outcome).toBe("reused");
      expect(reused.request.status).toBe("in_review");
      const db = await getDb();
      const [target] = await db.select().from(schema.verifications).where(eq(schema.verifications.id, offer.verificationId));
      expect(target).toMatchObject({ status: "eligible", passportSourceId: sourceId, orgId: b.orgId, createdByType: "request" });
      const [consent] = await db.select().from(schema.consents).where(and(eq(schema.consents.verificationId, target.id), eq(schema.consents.kind, "passport_reuse")));
      expect(consent).toMatchObject({ recipientOrgId: b.orgId, copySha256: offer.consent.sha256 });

      // The evidence job later announces the decision; the request is already in review and stays there.
      await drainJobs();
      expect((await getDb().then((d) => d.select().from(schema.jobs).where(eq(schema.jobs.status, "dead"))))).toEqual([]);
      expect((await getFamilyRequest(draft.id, family.actor)).status).toBe("in_review");
    });
  });
});
