/**
 * The SGO's vendor list (listSgoVendors): only vendors its own families named or it decided about, with totals.
 * Every organization, family, vendor and amount here is SYNTHETIC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestNow } from "@/lib/clock";
import { approveRequest } from "@/server/requests";
import { useTestDb } from "../../../tests/helpers/db";
import { createDraft } from "../requests/family";
import { baseDraft, fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, reviewer, staff, uniquePdf } from "../requests/test-support";
import { errorOf } from "../verifications/test-support";
import { findOrCreateVendor, listSgoVendors, setVendorApproval } from "./service";

describe("listSgoVendors", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("lists the vendors this SGO's families named and the ones it decided about, with totals and filters", async () => {
    const sgo = await makeAcceptingSgo("Vendor List Synthetic Fund");
    const other = await makeAcceptingSgo("Other Vendor List Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(sgo.orgId, family);
    await fakeVerification(other.orgId, family);
    const rev = await reviewer(sgo);
    const tutoring = await inReview(family, sgo, { vendorReference: "V-1", amountCents: 50_000, servicePeriodStart: null, servicePeriodEnd: null }, uniquePdf("v1"));
    await approveRequest(sgo.orgId, tutoring.id, { amountCents: 40_000, route: "wallet_card" }, rev);
    await inReview(family, sgo, { vendorReference: "V-2", amountCents: 20_000, servicePeriodStart: null, servicePeriodEnd: null }, uniquePdf("v2"));
    // Only the other SGO's families named this one; a draft to this SGO does not count either.
    await inReview(family, other, { vendor: { name: "Elsewhere Synthetic Books", kind: "retailer", state: "TX" } }, uniquePdf("other"));
    await createDraft(baseDraft(family, sgo, { vendor: { name: "Draft Only Synthetic Uniforms", kind: "retailer", state: "TX" } }), family.actor);
    // A vendor the SGO decided about without any request.
    const decided = await findOrCreateVendor({ name: "Pre-checked Synthetic Academy", kind: "school", state: "TX" }, { mode: "test", createdByUserId: family.userId });
    await setVendorApproval(sgo.orgId, decided.vendor.id, "blocked", "SYNTHETIC: licence lapsed per the state registry.", rev);
    const viewer = await staff(sgo, "viewer", "vendor-list-viewer@example.org");

    const all = await listSgoVendors(sgo.orgId, {}, viewer);
    expect(all.map((v) => v.name)).toEqual(["Synthetic Tutoring Co", "Pre-checked Synthetic Academy"]);
    expect(all[0]).toMatchObject({ requestCount: 2, openCount: 2, approvedCents: 40_000, approval: null, platformStatus: "new", familySupplied: true });
    expect(all[0]!.lastRequestAt).not.toBeNull();
    expect(all[1]).toMatchObject({ requestCount: 0, openCount: 0, approvedCents: 0, approval: { status: "blocked" } });

    expect((await listSgoVendors(sgo.orgId, { filter: "blocked" }, viewer)).map((v) => v.id)).toEqual([decided.vendor.id]);
    expect((await listSgoVendors(sgo.orgId, { filter: "no_decision" }, viewer)).map((v) => v.id)).toEqual([tutoring.vendor.id]);
    expect(await listSgoVendors(sgo.orgId, { filter: "pre_approved" }, viewer)).toEqual([]);
    expect((await listSgoVendors(sgo.orgId, { query: "tutoring" }, viewer)).map((v) => v.id)).toEqual([tutoring.vendor.id]);
    expect((await listSgoVendors(sgo.orgId, { query: "100%_" }, viewer))).toEqual([]);
    expect((await listSgoVendors(sgo.orgId, { vendorId: tutoring.vendor.id }, viewer)).map((v) => v.id)).toEqual([tutoring.vendor.id]);
    expect(await listSgoVendors(sgo.orgId, { vendorId: "x".repeat(300) }, viewer)).toEqual([]);

    // The other SGO's vendor is not reachable by id from this SGO.
    const elsewhere = (await listSgoVendors(other.orgId, {}, await reviewer(other))).find((v) => v.name === "Elsewhere Synthetic Books")!;
    expect(await listSgoVendors(sgo.orgId, { vendorId: elsewhere.id }, viewer)).toEqual([]);
    // The other mode sees none of this SGO's sandbox vendors.
    expect(await listSgoVendors(sgo.orgId, {}, { ...viewer, mode: "live" })).toEqual([]);
    expect((await errorOf(listSgoVendors(sgo.orgId, { filter: "nope" as never }, viewer))).code).toBe("validation_failed");
    expect((await errorOf(listSgoVendors(sgo.orgId, {}, await reviewer(other)))).code).toBe("forbidden");
  });
});
