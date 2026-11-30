/**
 * The vendor directory on the embedded database. Every organization, family and vendor is SYNTHETIC.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { newId } from "@/lib/ids";
import { makePlatformAdmin } from "@/server/households/test-support";
import { useTestDb } from "../../../tests/helpers/db";
import { createDraft } from "../requests/family";
import { baseDraft, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, reviewer, staff } from "../requests/test-support";
import { errorOf } from "../verifications/test-support";
import { claimVendor, findOrCreateVendor, getVendorForSgo, listSgoVendorApprovals, listVendorsForAdmin, mergeVendors, relatedPartySignals, searchVendors, setVendorApproval, setVendorStatus, vendorContactFromHousehold } from "./service";

async function auditActions(action: string) {
  const db = await getDb();
  return db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, action));
}

describe("vendors", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  describe("findOrCreateVendor", () => {
    it("dedupes by website host, then by normalized name plus State; fills missing details without overwriting", async () => {
      const family = await makeTestFamily();
      const ctx = { mode: "test" as const, createdByUserId: family.userId };
      const a = await findOrCreateVendor({ name: "Bright Minds Tutoring, LLC", kind: "tutoring", website: "brightminds-synthetic.org", state: "TX" }, ctx);
      expect(a.created).toBe(true);
      const sameHost = await findOrCreateVendor({ name: "Totally Different Name", website: "https://www.brightminds-synthetic.org/about", contactEmail: "office@brightminds-synthetic.org" }, ctx);
      expect(sameHost).toMatchObject({ created: false, vendor: { id: a.vendor.id, name: "Bright Minds Tutoring, LLC", contactEmail: "office@brightminds-synthetic.org" } });

      const byName = await findOrCreateVendor({ name: "Riverside Synthetic Academy", state: "tx" }, ctx);
      const sameName = await findOrCreateVendor({ name: "the riverside synthetic academy inc", state: "TX", website: "riverside-synthetic.org", contactPhone: "(713) 555-0100" }, ctx);
      expect(sameName.vendor.id).toBe(byName.vendor.id);
      expect(sameName.vendor).toMatchObject({ websiteHost: "riverside-synthetic.org", contactPhone: "7135550100" });

      // The same name with a different website is a different vendor; another State is a different vendor.
      const otherHost = await findOrCreateVendor({ name: "Riverside Synthetic Academy", state: "TX", website: "riverside-other-synthetic.org" }, ctx);
      expect(otherHost.created).toBe(true);
      const otherState = await findOrCreateVendor({ name: "Riverside Synthetic Academy", state: "OK" }, ctx);
      expect(otherState.created).toBe(true);
    });

    it("another family naming the same vendor never fills in or changes its details (no planted contact email)", async () => {
      const first = await makeTestFamily("first-namer@example.com");
      const second = await makeTestFamily("second-namer@example.com");
      const a = await findOrCreateVendor({ name: "Planted Synthetic Tutor", website: "planted-synthetic.org" }, { mode: "test", createdByUserId: first.userId });
      const b = await findOrCreateVendor({ name: "Planted Synthetic Tutor", website: "planted-synthetic.org", contactEmail: "attacker@example.com", contactPhone: "713 555 0199", city: "Austin", state: "TX" }, { mode: "test", createdByUserId: second.userId });
      expect(b).toMatchObject({ created: false, vendor: { id: a.vendor.id, contactEmail: null, contactPhone: null, city: null, state: null } });
      const db = await getDb();
      expect(await vendorContactFromHousehold(db, b.vendor, first.householdId)).toBe(true);
      expect(await vendorContactFromHousehold(db, b.vendor, second.householdId)).toBe(false);
      expect(await vendorContactFromHousehold(db, { createdByUserId: null }, first.householdId)).toBe(false);
      // Not even its creator changes a vendor once the platform verified it.
      const admin = await makePlatformAdmin();
      await setVendorStatus(a.vendor.id, "verified", "Checked the synthetic registry.", { userId: admin.id });
      expect((await findOrCreateVendor({ name: "Planted Synthetic Tutor", website: "planted-synthetic.org", contactEmail: "late@example.com" }, { mode: "test", createdByUserId: first.userId })).vendor.contactEmail).toBeNull();
    });

    it("keeps sandbox and live directories apart", async () => {
      const family = await makeTestFamily();
      const t = await findOrCreateVendor({ name: "Mode Synthetic School", website: "mode-synthetic.org" }, { mode: "test", createdByUserId: family.userId });
      const l = await findOrCreateVendor({ name: "Mode Synthetic School", website: "mode-synthetic.org" }, { mode: "live", createdByUserId: family.userId });
      expect(l.created).toBe(true);
      expect(l.vendor.id).not.toBe(t.vendor.id);
    });

    it("treats every field as untrusted text and never fetches the website", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const family = await makeTestFamily();
      const ctx = { mode: "test" as const, createdByUserId: family.userId };
      expect(await errorOf(findOrCreateVendor({ name: "A" }, ctx))).toMatchObject({ code: "validation_failed", details: { fields: { "vendor.name": expect.any(String) } } });
      expect((await errorOf(findOrCreateVendor({ name: "x".repeat(121) }, ctx))).code).toBe("validation_failed");
      expect((await errorOf(findOrCreateVendor({ name: "Evil‮Name" }, ctx))).code).toBe("validation_failed");
      expect((await errorOf(findOrCreateVendor({ name: "Evil\u0000Name" }, ctx))).code).toBe("validation_failed");
      expect(await errorOf(findOrCreateVendor({ name: "Fine Name", website: "javascript:alert(1)" }, ctx))).toMatchObject({ code: "validation_failed", details: { fields: { "vendor.website": expect.any(String) } } });
      expect((await errorOf(findOrCreateVendor({ name: "Fine Name", website: "http://169.254.169.254/latest" }, ctx))).code).toBe("validation_failed");
      expect((await errorOf(findOrCreateVendor({ name: "Fine Name", contactEmail: "not-an-email" }, ctx))).code).toBe("validation_failed");
      expect((await errorOf(findOrCreateVendor({ name: "Fine Name", state: "Atlantis" }, ctx))).code).toBe("validation_failed");
      expect((await errorOf(findOrCreateVendor({ name: "Fine Name", kind: "casino" as never }, ctx))).code).toBe("validation_failed");
      expect((await errorOf(findOrCreateVendor({ name: "Fine Name", extra: 1 } as never, ctx))).code).toBe("validation_failed");
      const ok = await findOrCreateVendor({ name: "  <b>Bold</b>   Synthetic   Tutors  ", website: "https://bold-synthetic.org/x?y=1" }, ctx);
      expect(ok.vendor.name).toBe("<b>Bold</b> Synthetic Tutors");
      expect(ok.vendor.websiteUrl).toBe("https://bold-synthetic.org/x?y=1");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect((await auditActions("vendor.create")).length).toBe(1);
    });
  });

  describe("searchVendors", () => {
    it("shows platform-verified vendors that match and the household's own; never another family's unverified vendor", async () => {
      const sgo = await makeAcceptingSgo("Search Synthetic Fund");
      const a = await makeTestFamily("search-a@example.com");
      const b = await makeTestFamily("search-b@example.com");
      const admin = await makePlatformAdmin();
      const draftA = await createDraft(baseDraft(a, sgo, { vendor: { name: "Family A Private Tutor", website: "family-a-tutor-synthetic.org" } }), a.actor);
      const draftB = await createDraft(baseDraft(b, sgo, { vendor: { name: "Family B Private Tutor", website: "family-b-tutor-synthetic.org" } }), b.actor);
      const verified = await findOrCreateVendor({ name: "Verified Synthetic Tutoring" }, { mode: "test", createdByUserId: a.userId });
      await setVendorStatus(verified.vendor.id, "verified", "Confirmed the synthetic vendor exists.", { userId: admin.id });

      const noQuery = await searchVendors(a.householdId, { mode: "test" }, a.actor);
      expect(noQuery.map((v) => v.id)).toEqual([draftA.vendor.id]);
      expect(noQuery[0]).toMatchObject({ usedByHousehold: true, platformVerified: false });

      const byQuery = await searchVendors(a.householdId, { query: "tutor", mode: "test" }, a.actor);
      expect(byQuery.map((v) => v.id).sort()).toEqual([draftA.vendor.id, verified.vendor.id].sort());
      expect(byQuery.map((v) => v.id)).not.toContain(draftB.vendor.id);
      expect((await searchVendors(a.householdId, { query: "Family B", mode: "test" }, a.actor)).length).toBe(0);
      // A one-letter query lists nothing beyond the household's own.
      expect((await searchVendors(a.householdId, { query: "t", mode: "test" }, a.actor)).map((v) => v.id)).toEqual([draftA.vendor.id]);
      // Wildcards are literal.
      expect((await searchVendors(a.householdId, { query: "%%", mode: "test" }, a.actor)).length).toBe(0);
      expect((await searchVendors(a.householdId, { query: "tutor", mode: "live" }, a.actor)).length).toBe(0);

      await setVendorStatus(verified.vendor.id, "blocked", "Synthetic block for the test.", { userId: admin.id });
      expect((await searchVendors(a.householdId, { query: "tutor", mode: "test" }, a.actor)).map((v) => v.id)).toEqual([draftA.vendor.id]);

      expect((await errorOf(searchVendors(a.householdId, { query: "tutor", mode: "test" }, b.actor))).code).toBe("not_found");
      expect((await errorOf(searchVendors(a.householdId, { query: "x".repeat(81), mode: "test" }, a.actor))).code).toBe("validation_failed");
    });
  });

  describe("SGO approvals", () => {
    it("reviewers record pre-approval, block or none with a basis; viewers and outsiders cannot; each change is audited", async () => {
      const sgo = await makeAcceptingSgo("Approval Synthetic Fund");
      const other = await makeAcceptingSgo("Other Approval Synthetic Fund");
      const family = await makeTestFamily();
      const { vendor } = await findOrCreateVendor({ name: "Approval Synthetic School", kind: "school" }, { mode: "test", createdByUserId: family.userId });
      const rev = await reviewer(sgo);
      const viewer = await staff(sgo, "viewer", "approval-viewer@example.org");
      const outsider = await reviewer(other);

      expect((await errorOf(setVendorApproval(sgo.orgId, vendor.id, "pre_approved", "Checked the synthetic state registry.", viewer))).code).toBe("forbidden");
      expect((await errorOf(setVendorApproval(sgo.orgId, vendor.id, "pre_approved", "Checked the synthetic state registry.", outsider))).code).toBe("forbidden");
      expect((await errorOf(setVendorApproval(sgo.orgId, vendor.id, "pre_approved", "  ", rev))).code).toBe("validation_failed");
      expect((await errorOf(setVendorApproval(sgo.orgId, vendor.id, "approved" as never, "Basis text.", rev))).code).toBe("validation_failed");
      expect((await errorOf(setVendorApproval(sgo.orgId, vendor.id, "pre_approved", "Basis text.", { ...rev, mode: "live" }))).code).toBe("not_found");
      expect((await errorOf(setVendorApproval(sgo.orgId, "vnd_missing", "pre_approved", "Basis text.", rev))).code).toBe("not_found");

      const pre = await setVendorApproval(sgo.orgId, vendor.id, "pre_approved", "Checked the synthetic state registry.", rev);
      expect(pre).toMatchObject({ status: "pre_approved", basis: "Checked the synthetic state registry.", decidedBy: rev.userId });
      await setVendorApproval(sgo.orgId, vendor.id, "none", "Registry entry lapsed.", rev);
      expect((await getVendorForSgo(sgo.orgId, vendor.id, viewer)).approval?.status).toBe("none");
      // The other SGO sees no decision of this SGO's.
      expect((await getVendorForSgo(other.orgId, vendor.id, outsider)).approval).toBeNull();
      expect((await listSgoVendorApprovals(sgo.orgId, viewer)).map((c) => c.id)).toEqual([vendor.id]);
      expect(await listSgoVendorApprovals(other.orgId, outsider)).toEqual([]);

      const entries = await auditActions("vendor.sgo_approval");
      expect(entries.map((e) => e.metadata)).toEqual([expect.objectContaining({ from: null, to: "pre_approved" }), expect.objectContaining({ from: "pre_approved", to: "none" })]);
      expect(entries.every((e) => e.orgId === sgo.orgId && e.actorId === rev.userId)).toBe(true);
    });
  });

  describe("platform administration", () => {
    it("only platform admins verify, block, merge, claim and list", async () => {
      const family = await makeTestFamily();
      const admin = await makePlatformAdmin();
      const { vendor } = await findOrCreateVendor({ name: "Admin Synthetic Vendor" }, { mode: "test", createdByUserId: family.userId });
      expect((await errorOf(setVendorStatus(vendor.id, "verified", "Looks fine.", family.actor))).code).toBe("forbidden");
      expect((await errorOf(listVendorsForAdmin({ mode: "test" }, family.actor))).code).toBe("forbidden");
      expect((await errorOf(setVendorStatus(vendor.id, "verified", "", { userId: admin.id }))).code).toBe("validation_failed");
      expect((await setVendorStatus(vendor.id, "verified", "Confirmed.", { userId: admin.id })).status).toBe("verified");
      expect((await setVendorStatus(vendor.id, "blocked", "Synthetic fraud report.", { userId: admin.id })).status).toBe("blocked");
      expect((await setVendorStatus(vendor.id, "new", "Report withdrawn.", { userId: admin.id })).status).toBe("new");
      expect((await auditActions("vendor.status")).map((a) => (a.metadata as { to: string }).to)).toEqual(["verified", "blocked", "new"]);
      const listed = await listVendorsForAdmin({ mode: "test", query: "admin synthetic" }, { userId: admin.id });
      expect(listed.map((x) => x.vendor.id)).toEqual([vendor.id]);
    });

    it("merging moves requests and approvals to the survivor, keeps an SGO's existing decision, and leaves the duplicate pointing at it", async () => {
      const sgo = await makeAcceptingSgo("Merge Synthetic Fund");
      const sgo2 = await makeAcceptingSgo("Merge Two Synthetic Fund");
      const family = await makeTestFamily();
      const admin = await makePlatformAdmin();
      const dupDraft = await createDraft(baseDraft(family, sgo, { vendor: { name: "Merge Dup Synthetic", website: "merge-dup-synthetic.org", contactEmail: "dup@merge-synthetic.org" } }), family.actor);
      const keep = await findOrCreateVendor({ name: "Merge Keep Synthetic" }, { mode: "test", createdByUserId: family.userId });
      const rev = await reviewer(sgo);
      const rev2 = await reviewer(sgo2);
      await setVendorApproval(sgo.orgId, dupDraft.vendor.id, "blocked", "Dup block.", rev);
      await setVendorApproval(sgo.orgId, keep.vendor.id, "pre_approved", "Keep approval.", rev);
      await setVendorApproval(sgo2.orgId, dupDraft.vendor.id, "pre_approved", "Second SGO approval.", rev2);

      expect((await errorOf(mergeVendors(dupDraft.vendor.id, dupDraft.vendor.id, "Same.", { userId: admin.id }))).code).toBe("validation_failed");
      expect((await errorOf(mergeVendors(dupDraft.vendor.id, keep.vendor.id, "Duplicate.", family.actor))).code).toBe("forbidden");
      const result = await mergeVendors(dupDraft.vendor.id, keep.vendor.id, "Same synthetic business.", { userId: admin.id });
      expect(result).toMatchObject({ movedRequests: 1, movedApprovals: 1, conflictingApprovals: 1 });
      expect(result.survivor).toMatchObject({ websiteHost: "merge-dup-synthetic.org", contactEmail: "dup@merge-synthetic.org" });

      const db = await getDb();
      const [req] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, dupDraft.id));
      expect(req.vendorId).toBe(keep.vendor.id);
      expect((await getVendorForSgo(sgo.orgId, keep.vendor.id, rev)).approval?.status).toBe("pre_approved");
      expect((await getVendorForSgo(sgo2.orgId, keep.vendor.id, rev2)).approval?.status).toBe("pre_approved");
      // The old id resolves to the survivor.
      expect((await getVendorForSgo(sgo2.orgId, dupDraft.vendor.id, rev2)).id).toBe(keep.vendor.id);
      expect((await errorOf(mergeVendors(dupDraft.vendor.id, keep.vendor.id, "Again.", { userId: admin.id }))).code).toBe("conflict");
      // The survivor now owns the website: a family naming it lands on the survivor.
      expect((await findOrCreateVendor({ name: "Whatever", website: "merge-dup-synthetic.org" }, { mode: "test", createdByUserId: family.userId })).vendor.id).toBe(keep.vendor.id);
    });

    it("claims link a vendor to a business organization once", async () => {
      const family = await makeTestFamily();
      const admin = await makePlatformAdmin();
      const db = await getDb();
      const [biz] = await db.insert(schema.organizations).values({ id: newId("org"), type: "business", name: "Synthetic Biz", slug: "synthetic-biz-claim" }).returning();
      const [biz2] = await db.insert(schema.organizations).values({ id: newId("org"), type: "business", name: "Synthetic Biz 2", slug: "synthetic-biz-claim-2" }).returning();
      const sgo = await makeAcceptingSgo("Claim Synthetic Fund");
      const { vendor } = await findOrCreateVendor({ name: "Claim Synthetic Vendor" }, { mode: "test", createdByUserId: family.userId });
      expect((await errorOf(claimVendor(vendor.id, biz.id, family.actor))).code).toBe("forbidden");
      expect((await errorOf(claimVendor(vendor.id, sgo.orgId, { userId: admin.id }))).code).toBe("not_found");
      expect((await claimVendor(vendor.id, biz.id, { userId: admin.id })).claimedByOrgId).toBe(biz.id);
      expect((await claimVendor(vendor.id, biz.id, { userId: admin.id })).claimedByOrgId).toBe(biz.id);
      expect((await errorOf(claimVendor(vendor.id, biz2.id, { userId: admin.id }))).code).toBe("conflict");
      expect(await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "vendor.claim"), eq(schema.auditLogs.targetId, vendor.id)))).toHaveLength(1);
    });
  });

  describe("relatedPartySignals", () => {
    it("flags a contact email of a household adult and a claimed business with a household adult on staff, naming nobody", async () => {
      const family = await makeTestFamily("related@example.com");
      const stranger = await makeTestFamily("unrelated@example.com");
      const admin = await makePlatformAdmin();
      const db = await getDb();
      const { vendor } = await findOrCreateVendor({ name: "Related Synthetic Tutor", contactEmail: "RELATED@example.com" }, { mode: "test", createdByUserId: family.userId });
      const signals = await relatedPartySignals(db, vendor, family.householdId);
      expect(signals.map((s) => s.code)).toEqual(["contact_email_matches_household_adult"]);
      expect(JSON.stringify(signals)).not.toContain("related@example.com");
      expect(await relatedPartySignals(db, vendor, stranger.householdId)).toEqual([]);

      const [biz] = await db.insert(schema.organizations).values({ id: newId("org"), type: "business", name: "Related Synthetic Biz", slug: "related-synthetic-biz" }).returning();
      await db.insert(schema.memberships).values({ id: newId("membership"), orgId: biz.id, userId: stranger.userId, role: "owner" });
      const other = await findOrCreateVendor({ name: "Claimed Synthetic Tutor" }, { mode: "test", createdByUserId: family.userId });
      const claimed = await claimVendor(other.vendor.id, biz.id, { userId: admin.id });
      expect((await relatedPartySignals(db, claimed, stranger.householdId)).map((s) => s.code)).toEqual(["claimed_org_member_in_household"]);
      expect(await relatedPartySignals(db, claimed, family.householdId)).toEqual([]);
    });
  });
});
