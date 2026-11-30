import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { newId } from "@/lib/ids";
import { useTestDb } from "../../../tests/helpers/db";
import { createSgo } from "./profiles";
import { DEFAULT_RECEIPT_WINDOW_DAYS, getSgoRequestPolicy, MAX_REQUEST_NOTE_LENGTH, requestPolicyOf, updateSgoRequestPolicy } from "./request-policy";
import { systemActor } from "./access";

// Every organization and person below is SYNTHETIC.

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? "thrown";
  }
}

describe("SGO purchase-request policy", () => {
  useTestDb();

  it("defaults to not accepting requests, no note, the platform receipt window and every category", async () => {
    const { org } = await createSgo({ name: "Policy Default Synthetic Fund", ownerEmail: "owner-policy@example.org" }, systemActor("test"));
    expect(await getSgoRequestPolicy(org.id)).toEqual({ orgId: org.id, acceptsRequests: false, requestNote: null, receiptWindowDays: null, effectiveReceiptWindowDays: DEFAULT_RECEIPT_WINDOW_DAYS, allowedCategories: null });
  });

  it("owners and admins change it within limits; others cannot; every change is audited", async () => {
    const { org } = await createSgo({ name: "Policy Edit Synthetic Fund", ownerEmail: "owner-edit@example.org" }, systemActor("test"));
    const db = await getDb();
    const [ownerRow] = await db.select().from(schema.memberships).where(eq(schema.memberships.orgId, org.id));
    const ownerActor = { userId: ownerRow.userId };
    const [viewer] = await db.insert(schema.users).values({ id: newId("user"), email: "viewer-policy@example.org" }).returning();
    await db.insert(schema.memberships).values({ id: newId("membership"), orgId: org.id, userId: viewer.id, role: "reviewer" });

    expect(await codeOf(updateSgoRequestPolicy(org.id, { acceptsRequests: true }, { userId: viewer.id }))).toBe("forbidden");
    expect(await codeOf(updateSgoRequestPolicy(org.id, {}, ownerActor))).toBe("validation_failed");
    expect(await codeOf(updateSgoRequestPolicy(org.id, { receiptWindowDays: 0 }, ownerActor))).toBe("validation_failed");
    expect(await codeOf(updateSgoRequestPolicy(org.id, { receiptWindowDays: 366 }, ownerActor))).toBe("validation_failed");
    expect(await codeOf(updateSgoRequestPolicy(org.id, { receiptWindowDays: 7.5 }, ownerActor))).toBe("validation_failed");
    expect(await codeOf(updateSgoRequestPolicy(org.id, { allowedCategories: [] }, ownerActor))).toBe("validation_failed");
    expect(await codeOf(updateSgoRequestPolicy(org.id, { allowedCategories: ["summer_camp" as never] }, ownerActor))).toBe("validation_failed");
    expect(await codeOf(updateSgoRequestPolicy(org.id, { requestNote: "x".repeat(MAX_REQUEST_NOTE_LENGTH + 1) }, ownerActor))).toBe("validation_failed");
    expect(await codeOf(updateSgoRequestPolicy(org.id, { requestNote: "bad\u0007bell" }, ownerActor))).toBe("validation_failed");

    const after = await updateSgoRequestPolicy(org.id, { acceptsRequests: true, requestNote: "  SYNTHETIC:   tutoring\n and books ", receiptWindowDays: 14, allowedCategories: ["books", "tuition", "books"] }, ownerActor);
    expect(after).toMatchObject({ acceptsRequests: true, requestNote: "SYNTHETIC: tutoring and books", receiptWindowDays: 14, effectiveReceiptWindowDays: 14, allowedCategories: ["tuition", "books"] });
    const cleared = await updateSgoRequestPolicy(org.id, { requestNote: "", allowedCategories: null, receiptWindowDays: null }, ownerActor);
    expect(cleared).toMatchObject({ requestNote: null, allowedCategories: null, effectiveReceiptWindowDays: DEFAULT_RECEIPT_WINDOW_DAYS });
    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, "sgo.request_policy_update"));
    expect(audits).toHaveLength(2);
    expect(audits[0]!.orgId).toBe(org.id);
  });

  it("ignores unknown category names stored by hand rather than trusting them", () => {
    const policy = requestPolicyOf({ orgId: "org_x", acceptsRequests: true, requestNote: null, receiptWindowDays: null, allowedRequestCategories: ["tuition", "casino"] });
    expect(policy.allowedCategories).toEqual(["tuition"]);
  });
});
