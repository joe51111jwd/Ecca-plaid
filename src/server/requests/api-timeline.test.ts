/**
 * The API reads and the family's timeline on the embedded database. Every organization, family, vendor, amount and
 * file is SYNTHETIC.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf } from "../verifications/test-support";
import { getRequestForApi, listRequestsForApi } from "./api";
import { createDraft } from "./family";
import { recordRequestEvent } from "./internal";
import { requestMoreInfo } from "./sgo";
import { baseDraft, fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, reviewer } from "./test-support";
import { FAMILY_TIMELINE_TYPES, listFamilyRequestTimeline } from "./timeline";

describe("purchase requests for the API and the family timeline", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("lists only sent requests of the organization in the key's mode, newest first, with no names or descriptions", async () => {
    const sgo = await makeAcceptingSgo("Api Synthetic Fund");
    const other = await makeAcceptingSgo("Other Api Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(sgo.orgId, family);
    const first = await inReview(family, sgo, { amountCents: 50_000 });
    setTestNow("2026-11-30T17:00:00.000Z");
    const second = await inReview(family, sgo, { amountCents: 60_000, vendorReference: "INV-2" });
    const draft = await createDraft(baseDraft(family, sgo), family.actor);
    await fakeVerification(other.orgId, family);
    await inReview(family, other);

    const page = await listRequestsForApi(sgo.orgId, { mode: "test" });
    expect(page.items.map((i) => i.id)).toEqual([second.id, first.id]);
    expect(page.items.map((i) => i.id)).not.toContain(draft.id);
    expect(page.nextCursor).toBeNull();
    const item = page.items[0]!;
    expect(item).toMatchObject({ object: "purchase_request", livemode: false, status: "in_review", amount_usd: "600.00", vendor: { name: "Synthetic Tutoring Co", website_host: "synthetic-tutoring.example.com" } });
    const json = JSON.stringify(page);
    expect(json).not.toContain("SYNTHETIC: weekly math tutoring");
    expect(json).not.toContain(family.email);
    expect((await listRequestsForApi(sgo.orgId, { mode: "live" })).items).toEqual([]);
  });

  it("pages with an opaque cursor, filters by status and vendor, and refuses bad input", async () => {
    const sgo = await makeAcceptingSgo("Paging Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(sgo.orgId, family);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      setTestNow(new Date(Date.parse(REQ_TEST_NOW) + i * 60_000));
      ids.push((await inReview(family, sgo, { amountCents: 10_000 + i, vendorReference: `REF-${i}` })).id);
    }
    const p1 = await listRequestsForApi(sgo.orgId, { mode: "test", limit: 2 });
    expect(p1.items.map((i) => i.id)).toEqual([ids[2], ids[1]]);
    const p2 = await listRequestsForApi(sgo.orgId, { mode: "test", limit: 2, cursor: p1.nextCursor });
    expect(p2.items.map((i) => i.id)).toEqual([ids[0]]);
    expect(p2.nextCursor).toBeNull();

    await requestMoreInfo(sgo.orgId, ids[0]!, { message: "SYNTHETIC: which term?" }, await reviewer(sgo));
    expect((await listRequestsForApi(sgo.orgId, { mode: "test", status: "more_info" })).items.map((i) => i.id)).toEqual([ids[0]]);
    const vendorId = p1.items[0]!.vendor.id;
    expect((await listRequestsForApi(sgo.orgId, { mode: "test", vendorId })).items).toHaveLength(3);
    expect((await listRequestsForApi(sgo.orgId, { mode: "test", vendorId: "vnd_nope" })).items).toHaveLength(0);

    for (const bad of [{ cursor: "not-a-cursor" }, { limit: 0 }, { limit: 101 }, { status: "draft" }, { status: "nope" }]) {
      expect((await errorOf(listRequestsForApi(sgo.orgId, { mode: "test", ...(bad as object) }))).code).toBe("validation_failed");
    }
  });

  it("reads one request: audited, and not found across organizations, modes, drafts and odd ids", async () => {
    const sgo = await makeAcceptingSgo("Read Synthetic Fund");
    const other = await makeAcceptingSgo("Stranger Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(sgo.orgId, family);
    const sent = await inReview(family, sgo);
    const draft = await createDraft(baseDraft(family, sgo), family.actor);
    const got = await getRequestForApi(sgo.orgId, sent.id, { mode: "test", reader: { type: "api_key", id: "key_synthetic" } });
    expect(got).toMatchObject({ id: sent.id, status: "in_review", student_member_id: family.studentId });
    const db = await getDb();
    expect(await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "request.read"), eq(schema.auditLogs.targetId, sent.id)))).toHaveLength(1);
    for (const [org, id, mode] of [
      [other.orgId, sent.id, "test"],
      [sgo.orgId, sent.id, "live"],
      [sgo.orgId, draft.id, "test"],
      [sgo.orgId, "", "test"],
      [sgo.orgId, "x".repeat(300), "test"],
    ] as const) {
      expect((await errorOf(getRequestForApi(org, id, { mode }))).code).toBe("not_found");
    }
  });

  it("shows the family only family-safe steps, with who did them, and nothing to another household", async () => {
    const sgo = await makeAcceptingSgo("Timeline Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(sgo.orgId, family);
    const sent = await inReview(family, sgo);
    await requestMoreInfo(sgo.orgId, sent.id, { message: "SYNTHETIC: internal-looking question" }, await reviewer(sgo));
    const db = await getDb();
    await recordRequestEvent(db, sent.id, "payment.card_revealed", { type: "user", id: "usr_x" }, { last4: "4242" });
    await recordRequestEvent(db, sent.id, "vendor.disputed", { type: "vendor", id: "vpl_x" });
    const entries = await listFamilyRequestTimeline(sent.id, family.actor);
    const types = entries.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["created", "document.added", "status.submitted", "status.in_review", "status.more_info"]));
    expect(types).not.toContain("payment.card_revealed");
    expect(types).not.toContain("vendor.disputed");
    expect(types.every((t) => FAMILY_TIMELINE_TYPES.includes(t))).toBe(true);
    expect(entries.find((e) => e.type === "created")?.by).toBe("family");
    expect(entries.find((e) => e.type === "status.more_info")?.by).toBe("organization");
    expect(JSON.stringify(entries)).not.toContain("SYNTHETIC: internal-looking question");

    const stranger = await makeTestFamily("timeline-stranger@example.com");
    expect((await errorOf(listFamilyRequestTimeline(sent.id, stranger.actor))).code).toBe("not_found");
  });
});
