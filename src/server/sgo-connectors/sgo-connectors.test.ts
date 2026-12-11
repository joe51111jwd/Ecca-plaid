import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { hashToken } from "@/lib/crypto";
import { newId, newToken } from "@/lib/ids";
import { useTestDb } from "../../../tests/helpers/db";
import { createSgoConnector, dispatchHandoffToActiveConnector, handleSgoConnectorCallback, signConnectorPayload } from "./index";

async function seedConnectorScenario() {
  const db = await getDb();
  const at = new Date("2026-12-10T18:00:00.000Z");
  const sgoOrgId = newId("org");
  const bizOrgId = newId("org");
  const householdId = newId("household");
  const familyUserId = newId("user");
  const studentId = newId("member");
  const verId = newId("verification");
  const handoffId = newId("handoff");

  await db.insert(schema.users).values({ id: familyUserId, email: `fam-${familyUserId}@example.org`, name: "Parent" });
  await db.insert(schema.organizations).values([
    { id: sgoOrgId, type: "sgo", name: "Bridge SGO", slug: `sgo-${sgoOrgId}`, status: "active" },
    { id: bizOrgId, type: "business", name: "NovaMath", slug: `biz-${bizOrgId}`, status: "active" },
  ]);
  await db.insert(schema.sgoProfiles).values({ orgId: sgoOrgId, displayName: "Bridge SGO", state: "TX", acceptsHandoffs: true });
  await db.insert(schema.businessProfiles).values({ orgId: bizOrgId, displayName: "NovaMath", vendorType: "tutoring", publishableKey: `pk_test_${newToken(8)}` });
  await db.insert(schema.partnerships).values({ id: `prt_${newToken(8)}`, businessOrgId: bizOrgId, sgoOrgId, status: "active" });
  await db.insert(schema.households).values({ id: householdId, ownerUserId: familyUserId, state: "TX", zip: "78701" });
  await db.insert(schema.householdMembers).values({ id: studentId, householdId, kind: "student", firstName: "Leo", lastName: "Cruz" });
  await db.insert(schema.verifications).values({
    id: verId,
    orgId: sgoOrgId,
    mode: "test",
    status: "eligible",
    stage: "decided",
    familyTokenHash: hashToken(newToken(32)),
    familyTokenExpiresAt: addMs(at, 30 * MS.day),
    householdId,
    handoffId,
    studentMemberIds: [studentId],
    decidedAt: at,
    decidedBy: "engine",
    expiresAt: addMs(at, 90 * MS.day),
  });
  await db.insert(schema.handoffs).values({
    id: handoffId,
    businessOrgId: bizOrgId,
    sgoOrgId,
    mode: "test",
    status: "eligible",
    channel: "embed",
    bookingRef: "NM-BRIDGE-1",
    bookingDescription: "NovaMath Annual Subscription",
    bookingAmountCents: 39_900,
    expenseCategory: "academic_tutoring",
    verificationId: verId,
    tokenHash: hashToken(newToken(32)),
    holdExpiresAt: addMs(at, 72 * MS.hour),
    statusChangedAt: at,
  });

  return { sgoOrgId, bizOrgId, verId, handoffId };
}

describe("external SGO platform connectors (SFT, ClassWallet, Webhook, Sandbox Instant)", () => {
  useTestDb();

  beforeEach(() => setTestNow(new Date("2026-12-10T18:00:00.000Z")));
  afterEach(() => setTestNow(null));

  it("sandbox_instant connector approves eligible test-mode handoff synchronously and awards immediately", async () => {
    const s = await seedConnectorScenario();
    const { connector } = await createSgoConnector(
      s.sgoOrgId,
      "test",
      { kind: "sandbox_instant", name: "SFT Sandbox Instant", config: { maxAwardCents: 100_000 } },
      { type: "system", reason: "test" },
    );
    expect(connector.kind).toBe("sandbox_instant");

    const out = await dispatchHandoffToActiveConnector(s.handoffId);
    expect(out?.approved).toBe(true);
    expect(out?.award?.autoApproved).toBe(true);
    expect(out?.award?.amountCents).toBe(39_900);
    expect(out?.handoff?.status).toBe("awarded");
    expect(out?.handoff?.instantApproved).toBe(true);
  });

  it("sft_bridge supports async decision callback with HMAC-SHA256 verification and rejects tampered signatures", async () => {
    const s = await seedConnectorScenario();
    const { connector, webhookSecret } = await createSgoConnector(
      s.sgoOrgId,
      "test",
      {
        kind: "sft_bridge",
        name: "Students First Technologies",
        endpointUrl: "https://sft.example.org",
        apiKey: "sft_secret_key",
      },
      { type: "system", reason: "test" },
    );

    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://sft.example.org/v1/scholarships/verify-and-approve");
      expect((init?.headers as Record<string, string>)["X-Passport-Signature"]).toMatch(/^sha256=/);
      return new Response(JSON.stringify({ external_request_id: "sft_req_77", status: "pending" }), { status: 200 });
    });

    const dispatched = await dispatchHandoffToActiveConnector(s.handoffId, { fetch: fetchMock });
    expect(dispatched?.dispatched).toBe(true);
    expect(dispatched?.pending).toBe(true);

    const callbackBody = JSON.stringify({
      external_request_id: "sft_req_77",
      status: "approved",
      award_amount_cents: 39_900,
    });
    // Tampered signature rejected before lookup/mutation
    await expect(
      handleSgoConnectorCallback(connector.id, callbackBody, new Headers({ "x-passport-signature": "sha256=deadbeef" })),
    ).rejects.toMatchObject({ code: "unauthenticated" });

    // Valid signature approves and issues award
    const goodSig = signConnectorPayload(callbackBody, webhookSecret);
    const cbRes = await handleSgoConnectorCallback(connector.id, callbackBody, new Headers({ "x-passport-signature": goodSig }));
    expect(cbRes).toMatchObject({ status: "processed", decision: "approved", handoffId: s.handoffId });
  });
});
