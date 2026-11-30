/**
 * The demo seed against an in-memory database: every scenario lands in the state it promises, everything goes
 * through the services (audit entries exist), a second run creates nothing, and the credentials file keeps the
 * once-only secrets. All data is SYNTHETIC.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db/client";
import { setTestNow } from "@/lib/clock";
import { useTestDb } from "../tests/helpers/db";
import { CREDENTIALS_FILE, DEMO_LOGINS, DEMO_SGOS, DEMO_VENDORS, HANDOFF_BOOKING_REF, readDemoCredentials, REQUEST_SCENARIOS, SCENARIOS, seedDemo, syntheticInvoicePdf, type SeedResult } from "./seed";

describe("demo seed", () => {
  useTestDb({ truncate: false });
  const dataDir = mkdtempSync(join(tmpdir(), "passport-seed-test-"));
  let first: SeedResult;

  beforeAll(async () => {
    setTestNow("2026-11-18T16:00:00.000Z");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    first = await seedDemo({ dataDir, verbose: false, listen: false });
  }, 240_000);

  afterEach(() => undefined);
  afterAll(() => {
    setTestNow(null);
    vi.restoreAllMocks();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("puts every verification scenario in the state it is named for", async () => {
    const db = await getDb();
    const rows = await db.select().from(schema.verifications);
    const byRef = new Map(rows.map((r) => [r.externalRef, r]));
    expect(byRef.get(SCENARIOS.snapEligible)).toMatchObject({ status: "eligible", method: "categorical", awardProgram: "SNAP", provisional: true });
    expect(byRef.get(SCENARIOS.w2Eligible)).toMatchObject({ status: "eligible", method: "direct", provisional: true });
    expect(byRef.get(SCENARIOS.betweenReadings)).toMatchObject({ status: "needs_review", countyFips: "48427" });
    expect(byRef.get(SCENARIOS.unreadableScan)).toMatchObject({ status: "needs_review" });
    expect(byRef.get(SCENARIOS.awaitingFamily)).toMatchObject({ status: "pending", stage: "awaiting_family" });
    expect(byRef.get(SCENARIOS.ineligible)).toMatchObject({ status: "ineligible", method: "direct" });
    expect(byRef.get(SCENARIOS.otherSgo)).toMatchObject({ status: "pending" });
    // Ineligible means the evidence shows income over BOTH readings, not missing evidence.
    expect(byRef.get(SCENARIOS.ineligible)!.householdIncomeCents).toBeGreaterThan(24_960_000);
    // The between-readings case is in review because of the two readings, not for another reason.
    expect(JSON.stringify(byRef.get(SCENARIOS.betweenReadings)!.decisionReasons)).toMatch(/read two ways|readings/i);
    // Decided cases have their evidence pack.
    for (const ref of [SCENARIOS.snapEligible, SCENARIOS.w2Eligible, SCENARIOS.ineligible]) {
      expect(byRef.get(ref)!.evidencePdfObjectId, ref).toBeTruthy();
      expect(byRef.get(ref)!.evidenceJsonObjectId, ref).toBeTruthy();
    }
  });

  it("creates the two sandbox SGOs from the provisional list, linked, with one API key and one webhook on the first", async () => {
    const db = await getDb();
    const orgs = await db.select().from(schema.organizations);
    const a = orgs.find((o) => o.name === DEMO_SGOS.primary.name)!;
    const b = orgs.find((o) => o.name === DEMO_SGOS.other.name)!;
    expect(a.type).toBe("sgo");
    expect(b.type).toBe("sgo");
    const profiles = await db.select().from(schema.sgoProfiles);
    expect(profiles.find((p) => p.orgId === a.id)?.listEntryId).toBeTruthy();
    expect(profiles.find((p) => p.orgId === b.id)?.listEntryId).toBeTruthy();
    const keys = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.orgId, a.id));
    expect(keys).toHaveLength(1);
    expect(keys[0]!.mode).toBe("test");
    // Only the hash is stored; the secret is in the credentials file.
    expect(keys[0]!.keyHash).not.toContain("ecca_test_");
    expect(first.credentials.apiKey).toMatch(/^ecca_test_/);
    const endpoints = await db.select().from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.orgId, a.id));
    expect(endpoints).toHaveLength(1);
    expect(first.credentials.webhookSecret).toMatch(/^whsec_/);
  });

  it("signs in the demo people through the real sign-in flow and makes the admin a platform admin", async () => {
    const db = await getDb();
    const users = await db.select().from(schema.users);
    for (const email of [DEMO_LOGINS.admin, DEMO_LOGINS.sgoOwner, DEMO_LOGINS.sgoReviewer, DEMO_LOGINS.otherSgoOwner, DEMO_LOGINS.campOwner]) {
      expect(users.some((u) => u.email === email), email).toBe(true);
    }
    const sessions = await db.select().from(schema.sessions);
    expect(sessions.length).toBeGreaterThan(5);
    const platform = (await db.select().from(schema.organizations)).find((o) => o.type === "platform")!;
    const admin = users.find((u) => u.email === DEMO_LOGINS.admin)!;
    const memberships = await db.select().from(schema.memberships).where(eq(schema.memberships.orgId, platform.id));
    expect(memberships.map((m) => m.userId)).toContain(admin.id);
  });

  it("records two sandbox gifts (single and joint) and a camp booking held while the letter is reviewed", async () => {
    const db = await getDb();
    const donations = await db.select().from(schema.donations);
    expect(donations.length).toBe(3); // one single filer, two spouses on the joint return
    expect(donations.every((d) => d.mode === "test")).toBe(true);
    const handoffs = await db.select().from(schema.handoffs);
    const held = handoffs.find((h) => h.bookingRef === HANDOFF_BOOKING_REF)!;
    expect(held.status).toBe("held");
    expect(held.verificationId).toBe(first.credentials.handoffVerificationId);
    const partnerships = await db.select().from(schema.partnerships);
    expect(partnerships.some((p) => p.status === "active" && p.sgoOrgId === first.credentials.sgoOrgId && p.businessOrgId === first.credentials.campOrgId)).toBe(true);
  });

  it("puts every purchase request in the state it is named for, all to Lone Star in test mode", async () => {
    const db = await getDb();
    const ids = first.credentials.requests;
    expect(Object.keys(ids).sort()).toEqual(Object.keys(REQUEST_SCENARIOS).sort());
    const rows = await db.select().from(schema.purchaseRequests);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const row = (key: keyof typeof REQUEST_SCENARIOS) => byId.get(ids[key])!;
    for (const key of Object.keys(REQUEST_SCENARIOS) as Array<keyof typeof REQUEST_SCENARIOS>) {
      expect(row(key), key).toMatchObject({ sgoOrgId: first.credentials.sgoOrgId, mode: "test", description: REQUEST_SCENARIOS[key] });
    }
    expect(row("tutorNeedsDecision")).toMatchObject({ status: "in_review", route: null, amountCents: 96_000 });
    expect(row("duplicateNeedsDecision")).toMatchObject({ status: "in_review" });
    expect(row("campNotSettled")).toMatchObject({ status: "in_review", category: "other" });
    expect(row("waitingForVendor")).toMatchObject({ status: "approved", route: "vendor_direct", approvedAmountCents: 72_000 });
    expect(row("cardReceiptDue")).toMatchObject({ status: "paid", route: "wallet_card", paidAmountCents: 64_900, receiptRequired: true, receiptAcceptedCents: 0 });
    expect(row("cardReceiptDue").receiptDueAt!.getTime()).toBeGreaterThan(Date.parse("2026-11-18T16:00:00.000Z"));
    expect(row("reimbursementReceipt")).toMatchObject({ status: "approved", route: "family_reimbursement", alreadyPaid: true, receiptAcceptedCents: 0 });
    expect(row("closedSchool")).toMatchObject({ status: "closed", route: "school_direct", closeReason: "completed", paidAmountCents: 35_000 });
    expect(row("declinedBlocked")).toMatchObject({ status: "declined", declineCode: "sgo_declined" });

    // Each approval answered with an award (the SGO's explicit decision); nothing in review has one.
    const awards = await db.select().from(schema.awards);
    for (const key of ["waitingForVendor", "cardReceiptDue", "reimbursementReceipt", "closedSchool"] as const) expect(awards.some((a) => a.requestId === ids[key]), key).toBe(true);
    for (const key of ["tutorNeedsDecision", "duplicateNeedsDecision", "campNotSettled", "declinedBlocked"] as const) expect(awards.some((a) => a.requestId === ids[key]), key).toBe(false);

    // The reimbursement's receipt waits for the SGO; the card is settled; the payment link waits for the vendor.
    const receipts = await db.select().from(schema.requestReceipts).where(eq(schema.requestReceipts.requestId, ids.reimbursementReceipt));
    expect(receipts).toEqual([expect.objectContaining({ status: "submitted", amountCents: 9_000, submittedByType: "family" })]);
    const payments = await db.select().from(schema.disbursements);
    expect(payments.find((d) => d.requestId === ids.cardReceiptDue)).toMatchObject({ method: "wallet_card", status: "settled", provider: "sandbox" });
    expect(payments.find((d) => d.requestId === ids.waitingForVendor)).toMatchObject({ method: "vendor_payout", status: "awaiting_vendor" });
    expect(payments.find((d) => d.requestId === ids.closedSchool)).toMatchObject({ method: "recorded_check", status: "settled" });
    expect(first.credentials.vendorPayLinkUrl).toMatch(/\/pay\/[A-Za-z0-9_-]{32,}$/);
    // Only the token's hash is stored.
    const token = first.credentials.vendorPayLinkUrl!.split("/pay/")[1]!;
    expect(JSON.stringify(await db.select().from(schema.vendorPayLinks))).not.toContain(token);
  });

  it("flags the resent school invoice as a possible duplicate and the camp as not settled", async () => {
    const { findDuplicateSignals, needsNotSettledCaution } = await import("@/server/requests");
    const db = await getDb();
    const [dup] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, first.credentials.requests.duplicateNeedsDecision));
    const signals = await findDuplicateSignals(db, dup!);
    expect(signals.codes).toContain("duplicate_within_sgo");
    expect(signals.withinSgo.map((d) => d.requestId)).toContain(first.credentials.requests.closedSchool);
    // The first request to the tutor nobody has heard of has no duplicate.
    const [tutor] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, first.credentials.requests.tutorNeedsDecision));
    expect((await findDuplicateSignals(db, tutor!)).codes).toEqual([]);
    const [camp] = await db.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, first.credentials.requests.campNotSettled));
    expect(needsNotSettledCaution(camp!.category, DEMO_VENDORS.camp.kind)).toBe(true);
  });

  it("records one pre-approved and one blocked vendor for Lone Star; the tutor stays unknown to everyone", async () => {
    const db = await getDb();
    const approvals = await db.select().from(schema.sgoVendorApprovals).where(eq(schema.sgoVendorApprovals.sgoOrgId, first.credentials.sgoOrgId));
    expect(approvals.map((a) => [a.vendorId, a.status]).sort()).toEqual(
      [
        [first.credentials.vendors.preApprovedId, "pre_approved"],
        [first.credentials.vendors.blockedId, "blocked"],
      ].sort(),
    );
    expect(approvals.every((a) => a.basis.startsWith("SYNTHETIC"))).toBe(true);
    const vendors = await db.select().from(schema.vendors);
    const tutor = vendors.find((v) => v.name === DEMO_VENDORS.tutor.name)!;
    // Named by the family; nobody verified it, it has no business account and no integration.
    expect(tutor).toMatchObject({ status: "new", claimedByOrgId: null });
    expect(vendors.every((v) => v.mode === "test")).toBe(true);
  });

  it("verified the request family's income through its first request and reused that check for the others", async () => {
    const db = await getDb();
    const rows = await db.select().from(schema.purchaseRequests);
    const rivera = rows.filter((r) => [first.credentials.requests.tutorNeedsDecision, first.credentials.requests.campNotSettled, first.credentials.requests.waitingForVendor, first.credentials.requests.cardReceiptDue].includes(r.id));
    expect(new Set(rivera.map((r) => r.verificationId)).size).toBe(1);
    const [v] = await db.select().from(schema.verifications).where(eq(schema.verifications.id, rivera[0]!.verificationId!));
    expect(v).toMatchObject({ status: "eligible", createdByType: "request", externalRef: first.credentials.requests.tutorNeedsDecision });
    // The walkthrough family has a result with Lone Star and no requests yet.
    const nguyen = (await db.select().from(schema.users)).find((u) => u.email === DEMO_LOGINS.applyFamily)!;
    const households = await db.select().from(schema.households).where(eq(schema.households.ownerUserId, nguyen.id));
    expect(rows.some((r) => r.householdId === households[0]!.id)).toBe(false);
  });

  it("makes a one-page invoice PDF that says it is synthetic", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const bytes = await syntheticInvoicePdf({ vendorName: "X (demo)", vendorAddress: "Austin, TX (fictional)", invoiceNumber: "X-1", issuedOn: "2026-11-20", billTo: "A B", student: "C B", lines: [{ description: "Thing", amountCents: 12_345 }] });
    expect(Buffer.from(bytes.subarray(0, 5)).toString("ascii")).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe("SYNTHETIC invoice X-1");
  });

  it("goes through the services: changes are audited, and no family name or amount leaks into audit metadata", async () => {
    const db = await getDb();
    const actions = new Set((await db.select({ action: schema.auditLogs.action }).from(schema.auditLogs)).map((a) => a.action));
    for (const a of ["sgo.create", "org.member_add", "household.address_update", "verification.rerun"]) expect(actions, a).toContain(a);
    const metadata = JSON.stringify(await db.select({ m: schema.auditLogs.metadata }).from(schema.auditLogs));
    for (const needle of ["Lucia", "Placeholder", "15000000", "FIXTURE FOODS"]) expect(metadata).not.toContain(needle);
  });

  it("is idempotent: a second run creates nothing and keeps the once-only secrets", async () => {
    const db = await getDb();
    const before = (await db.select().from(schema.verifications)).length;
    const second = await seedDemo({ dataDir, verbose: false, listen: false });
    expect(second.created).toEqual([]);
    expect(second.skipped.length).toBeGreaterThan(5);
    expect((await db.select().from(schema.verifications)).length).toBe(before);
    expect((await db.select().from(schema.donations)).length).toBe(3);
    expect(second.credentials.requests).toEqual(first.credentials.requests);
    expect(second.credentials.vendors).toEqual(first.credentials.vendors);
    expect(second.credentials.vendorPayLinkUrl).toBe(first.credentials.vendorPayLinkUrl);
    expect((await db.select().from(schema.purchaseRequests)).length).toBe(Object.keys(REQUEST_SCENARIOS).length);
    expect((await db.select().from(schema.vendorPayLinks)).length).toBe(1);
    // The API key secret is only returned when created; the file keeps the first one.
    expect(second.credentials.apiKey).toBe(first.credentials.apiKey);
    expect(second.credentials.webhookSecret).toBe(first.credentials.webhookSecret);
    const onDisk = readDemoCredentials(dataDir)!;
    expect(onDisk).toEqual(second.credentials);
    expect(JSON.parse(readFileSync(join(dataDir, CREDENTIALS_FILE), "utf8")).verifications).toEqual(first.credentials.verifications);
  }, 240_000);

  it("reports no credentials file for an empty directory", () => {
    const empty = mkdtempSync(join(tmpdir(), "passport-seed-empty-"));
    expect(readDemoCredentials(empty)).toBeNull();
    rmSync(empty, { recursive: true, force: true });
  });
});
