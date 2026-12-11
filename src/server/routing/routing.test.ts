import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { hashToken } from "@/lib/crypto";
import { newId, newToken } from "@/lib/ids";
import { updateAwardStatus } from "@/server/awards";
import { useTestDb } from "../../../tests/helpers/db";
import { getAutoApprovalPolicy, selectBestSgo, tryAutoApproveHandoff, upsertAutoApprovalPolicy } from "./index";

async function seedHandoffScenario(opts: {
  bookingAmountCents?: number;
  vendorType?: "summer_camp" | "tutoring";
  expenseCategory?: string | null;
  withEvidence?: boolean;
}) {
  const db = await getDb();
  const at = new Date("2026-12-10T18:00:00.000Z");
  const adminUserId = newId("user");
  const familyUserId = newId("user");
  const sgoOrgId = newId("org");
  const bizOrgId = newId("org");
  const householdId = newId("household");
  const studentId = newId("member");
  const verId = newId("verification");
  const handoffId = newId("handoff");
  const pdfObjId = newId("object");
  const jsonObjId = newId("object");

  await db.insert(schema.users).values([
    { id: adminUserId, email: `sgo-admin-${adminUserId}@example.org`, name: "SGO Admin" },
    { id: familyUserId, email: `family-${familyUserId}@example.org`, name: "Parent" },
  ]);
  await db.insert(schema.organizations).values([
    { id: sgoOrgId, type: "sgo", name: "Instant SGO", slug: `sgo-${sgoOrgId}`, status: "active" },
    { id: bizOrgId, type: "business", name: "NovaMath", slug: `biz-${bizOrgId}`, status: "active" },
  ]);
  await db.insert(schema.memberships).values({ id: newId("membership"), orgId: sgoOrgId, userId: adminUserId, role: "admin" });
  await db.insert(schema.sgoProfiles).values({ orgId: sgoOrgId, displayName: "Instant SGO", state: "TX", acceptsHandoffs: true });
  await db.insert(schema.businessProfiles).values({
    orgId: bizOrgId,
    displayName: "NovaMath",
    vendorType: opts.vendorType ?? "tutoring",
    publishableKey: `pk_test_${newToken(8)}`,
  });
  await db.insert(schema.partnerships).values({
    id: `prt_${newToken(8)}`,
    businessOrgId: bizOrgId,
    sgoOrgId,
    status: "active",
  });
  await db.insert(schema.households).values({ id: householdId, ownerUserId: familyUserId, state: "TX", zip: "78701", countyFips: "48453", countyName: "Travis County" });
  await db.insert(schema.householdMembers).values({
    id: studentId,
    householdId,
    kind: "student",
    firstName: "Maya",
    lastName: "Ramos",
  });

  if (opts.withEvidence !== false) {
    await db.insert(schema.objects).values([
      { id: pdfObjId, storageKey: `k/${pdfObjId}`, wrappedKey: "wk_test", sha256: "a".repeat(64), size: 100, contentType: "application/pdf", purpose: "evidence_pdf", orgId: sgoOrgId, householdId },
      { id: jsonObjId, storageKey: `k/${jsonObjId}`, wrappedKey: "wk_test", sha256: "b".repeat(64), size: 100, contentType: "application/json", purpose: "evidence_json", orgId: sgoOrgId, householdId },
    ]);
  }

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
    evidencePdfObjectId: opts.withEvidence !== false ? pdfObjId : null,
    evidenceJsonObjectId: opts.withEvidence !== false ? jsonObjId : null,
  });

  await db.insert(schema.handoffs).values({
    id: handoffId,
    businessOrgId: bizOrgId,
    sgoOrgId,
    mode: "test",
    status: "eligible",
    channel: "embed",
    bookingRef: "NM-2026-01",
    bookingDescription: "NovaMath Annual Plan",
    bookingAmountCents: opts.bookingAmountCents ?? 39_900,
    expenseCategory: opts.expenseCategory ?? "academic_tutoring",
    verificationId: verId,
    tokenHash: hashToken(newToken(32)),
    holdExpiresAt: addMs(at, 72 * MS.hour),
    statusChangedAt: at,
  });

  return { adminUserId, sgoOrgId, bizOrgId, verId, handoffId, studentId };
}

describe("standing auto-approval policy, atomic budget pool, and smart SGO router", () => {
  useTestDb();

  beforeEach(() => setTestNow(new Date("2026-12-10T18:00:00.000Z")));
  afterEach(() => setTestNow(null));

  it("stays disabled by default so manual SGO review is preserved", async () => {
    const s = await seedHandoffScenario({});
    const pol = await getAutoApprovalPolicy(s.sgoOrgId, "test");
    expect(pol.enabled).toBe(false);

    const res = await tryAutoApproveHandoff(s.handoffId);
    expect(res.approved).toBe(false);
    expect(res.reason).toBe("policy_disabled");
  });

  it("auto-approves an eligible handoff, atomically reserves budget, enforces caps, and releases budget on revoke", async () => {
    const s = await seedHandoffScenario({ bookingAmountCents: 39_900, vendorType: "tutoring", expenseCategory: "academic_tutoring" });

    await upsertAutoApprovalPolicy(
      s.sgoOrgId,
      "test",
      {
        enabled: true,
        budgetCapCents: 50_000,
        maxAwardCents: 45_000,
        maxPerStudentYearCents: 100_000,
        allowedVendorTypes: ["tutoring"],
        allowedCategories: ["academic_tutoring"],
        authorizationNote: "Board resolution 2026-12",
      },
      { type: "user", userId: s.adminUserId },
    );

    const res = await tryAutoApproveHandoff(s.handoffId);
    expect(res.approved).toBe(true);
    expect(res.via).toBe("standing_policy");
    expect(res.award?.autoApproved).toBe(true);
    expect(res.award?.autoPolicyVersion).toBe(1);
    expect(res.award?.amountCents).toBe(39_900);
    expect(res.handoff?.status).toBe("awarded");
    expect(res.handoff?.instantApproved).toBe(true);

    const afterPolicy = await getAutoApprovalPolicy(s.sgoOrgId, "test");
    expect(afterPolicy.budgetReservedCents).toBe(39_900);
    expect(afterPolicy.budgetRemainingCents).toBe(10_100);

    // Revoking the auto-approved award releases its reserved budget cleanly
    await updateAwardStatus(
      s.sgoOrgId,
      res.award!.id,
      { status: "revoked", note: "Parent canceled enrollment" },
      { type: "user", userId: s.adminUserId, mode: "test" },
    );
    const released = await getAutoApprovalPolicy(s.sgoOrgId, "test");
    expect(released.budgetReservedCents).toBe(0);
    expect(released.budgetRemainingCents).toBe(50_000);
  });

  it("falls back cleanly to manual queue when amount exceeds cap or vendor type is excluded", async () => {
    const s = await seedHandoffScenario({ bookingAmountCents: 80_000, vendorType: "summer_camp" });

    await upsertAutoApprovalPolicy(
      s.sgoOrgId,
      "test",
      {
        enabled: true,
        budgetCapCents: 500_000,
        maxAwardCents: 50_000,
        maxPerStudentYearCents: 500_000,
        allowedVendorTypes: ["tutoring"],
      },
      { type: "user", userId: s.adminUserId },
    );

    const res = await tryAutoApproveHandoff(s.handoffId);
    expect(res.approved).toBe(false);
    expect(res.reason).toBe("vendor_type_excluded");

    const db = await getDb();
    const [h] = await db.select().from(schema.handoffs).where(eq(schema.handoffs.id, s.handoffId));
    expect(h.status).toBe("eligible");
  });

  it("smart multi-SGO router prefers instant-capable funded partner SGO over manual-only SGO", async () => {
    const db = await getDb();
    const s = await seedHandoffScenario({ bookingAmountCents: 39_900 });
    const manualSgoId = newId("org");
    await db.insert(schema.organizations).values({ id: manualSgoId, type: "sgo", name: "Alpha Manual SGO", slug: `manual-${manualSgoId}`, status: "active" });
    await db.insert(schema.sgoProfiles).values({ orgId: manualSgoId, displayName: "Alpha Manual SGO", state: "TX", acceptsHandoffs: true });
    await db.insert(schema.partnerships).values({ id: `prt_${newToken(8)}`, businessOrgId: s.bizOrgId, sgoOrgId: manualSgoId, status: "active" });

    await upsertAutoApprovalPolicy(
      s.sgoOrgId,
      "test",
      { enabled: true, budgetCapCents: 500_000, maxAwardCents: 100_000, maxPerStudentYearCents: 500_000 },
      { type: "system", reason: "test" },
    );

    const routed = await selectBestSgo({
      businessOrgId: s.bizOrgId,
      state: "TX",
      category: "academic_tutoring",
      amountCents: 39_900,
      mode: "test",
    });
    expect(routed.instantEligible).toBe(true);
    expect(routed.selected?.sgoOrgId).toBe(s.sgoOrgId);
    expect(routed.selected?.instantReason).toBe("standing_policy");
    expect(routed.candidates).toHaveLength(2);
  });
});
