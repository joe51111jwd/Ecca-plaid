/**
 * GET /api/v1/requests and /requests/{id} through the real route handlers, with real keys. Every organization,
 * family, vendor and amount is SYNTHETIC.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { createDraft } from "@/server/requests";
import { baseDraft, fakeVerification, inReview, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW } from "@/server/requests/test-support";
import { makeBusiness } from "@/server/handoffs/test-support";
import { useTestDb } from "../../../tests/helpers/db";
import { purchaseRequestListSchema, purchaseRequestSchema } from "./schemas";
import { callJson, makeKey } from "./test-support";

type Item = { id: string; status: string; vendor: { name: string | null } };
type List = { object: "list"; data: Item[]; has_more: boolean; next_cursor: string | null };

describe("purchase request routes", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  async function setup() {
    const sgo = await makeAcceptingSgo("Api Route Synthetic Fund");
    const family = await makeTestFamily();
    await fakeVerification(sgo.orgId, family);
    const sent = await inReview(family, sgo);
    const draft = await createDraft(baseDraft(family, sgo), family.actor);
    return { sgo, family, sent, draft, key: await makeKey(sgo.orgId, "test") };
  }

  it("lists sent requests in the documented shape, never drafts, never names", async () => {
    const { sent, draft, key, family } = await setup();
    const res = await callJson<List>("GET", "/requests", { key });
    expect(res.status).toBe(200);
    expect(purchaseRequestListSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.data.map((r) => r.id)).toEqual([sent.id]);
    expect(res.body.data.map((r) => r.id)).not.toContain(draft.id);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("Riley");
    expect(raw).not.toContain(family.email);
    expect(raw).not.toContain("weekly math tutoring");
    expect(res.headers.get("ratelimit-limit")).toBeTruthy();
  });

  it("filters, pages and validates the query", async () => {
    const { key, sgo, family } = await setup();
    setTestNow("2026-11-30T17:00:00.000Z");
    const second = await inReview(family, sgo, { vendorReference: "INV-2" });
    const page1 = await callJson<List>("GET", "/requests?limit=1", { key });
    expect(page1.body).toMatchObject({ has_more: true, data: [{ id: second.id }] });
    const page2 = await callJson<List>("GET", `/requests?limit=1&starting_after=${encodeURIComponent(page1.body.next_cursor!)}`, { key });
    expect(page2.body.has_more).toBe(false);
    expect(page2.body.data).toHaveLength(1);
    expect((await callJson<List>("GET", "/requests?status=approved", { key })).body.data).toEqual([]);
    expect((await callJson<List>("GET", "/requests?status=in_review", { key })).body.data).toHaveLength(2);
    for (const bad of ["status=draft", "limit=0", "limit=500", "starting_after=nope", "unknown=1"]) {
      const r = await callJson<{ error: { code: string } }>("GET", `/requests?${bad}`, { key });
      expect([400, 422], bad).toContain(r.status);
    }
  });

  it("reads one request (audited) and answers 404 for drafts, other organizations and the other mode", async () => {
    const { sent, draft, key, sgo } = await setup();
    const got = await callJson<Item>("GET", `/requests/${sent.id}`, { key });
    expect(got.status).toBe(200);
    expect(purchaseRequestSchema.safeParse(got.body).success).toBe(true);
    const db = await getDb();
    expect(await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, "request.read"), eq(schema.auditLogs.targetId, sent.id)))).toHaveLength(1);

    expect((await callJson("GET", `/requests/${draft.id}`, { key })).status).toBe(404);
    const liveKey = await makeKey(sgo.orgId, "live");
    expect((await callJson("GET", `/requests/${sent.id}`, { key: liveKey })).status).toBe(404);
    expect((await callJson<List>("GET", "/requests", { key: liveKey })).body.data).toEqual([]);
    const other = await makeAcceptingSgo("Other Api Route Synthetic Fund");
    const otherKey = await makeKey(other.orgId, "test");
    expect((await callJson("GET", `/requests/${sent.id}`, { key: otherKey })).status).toBe(404);
    expect((await callJson<List>("GET", "/requests", { key: otherKey })).body.data).toEqual([]);
  });

  it("refuses business keys and missing keys", async () => {
    await setup();
    const business = await makeBusiness();
    const bizKey = await makeKey(business.orgId, "test");
    expect((await callJson("GET", "/requests", { key: bizKey })).status).toBe(403);
    expect((await callJson("GET", "/requests", { key: null })).status).toBe(401);
  });
});
