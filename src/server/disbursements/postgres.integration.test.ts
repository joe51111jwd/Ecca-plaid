import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSchemaSql, schema, setDbForTests, type Db } from "@/db/client";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { listFeesForDisbursements } from "@/server/fees";
import { makePlatformAdmin } from "@/server/households/test-support";
import { requireReceipt, sendReceiptReminders } from "@/server/requests";
import { REQ_TEST_NOW } from "@/server/requests/test-support";
import { setSetting } from "@/server/settings";
import { truncateAll } from "../../../tests/helpers/db";
import { getVendorPayView, sendVendorPayLink, vendorAccept } from "./pay-link";
import { recordExternalPayment } from "./recorded";
import { syncDisbursement } from "./sync";
import { acceptForm, approvedRequest, disbursementRow, eventCount, payLinkToken, requestRow, VENDOR_CLIENT } from "./test-support";

/**
 * The races that matter for money, on a real Postgres server with a connection pool (the embedded test database runs
 * one statement at a time, so nothing truly races there): a payment recorded twice at once, a settlement job running
 * concurrently with its retries, a payment link accepted from two tabs, and reminder runs overlapping. Each must give
 * exactly one transition, one event and one ledger row. Skipped unless TEST_DATABASE_URL points at a server on which
 * a throwaway database may be created:
 *
 *   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npx vitest run src/server/disbursements/postgres.integration.test.ts
 *
 * Every organization, family, vendor and amount is SYNTHETIC.
 */
const ADMIN_URL = process.env.TEST_DATABASE_URL;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!ADMIN_URL)("purchase-request payments on real Postgres", () => {
  const dbName = `ecca_disbursements_test_${randomBytes(6).toString("hex")}`;
  let pool: Pool;
  let db: Db;

  beforeAll(async () => {
    const admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`create database "${dbName}"`);
    await admin.end();
    const url = new URL(ADMIN_URL!);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString(), max: 16 });
    db = drizzle(pool, { schema }) as unknown as Db;
    for (const stmt of await generateSchemaSql()) await db.execute(sql.raw(stmt));
    setDbForTests({ db, driver: "pg", close: () => pool.end() });
  });

  afterAll(async () => {
    setDbForTests(null);
    await pool?.end();
    const admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    for (let attempt = 0; ; attempt++) {
      try {
        await admin.query(`drop database if exists "${dbName}"`);
        break;
      } catch (e) {
        if ((e as { code?: string }).code !== "55006" || attempt >= 100) throw e;
        await sleep(50);
      }
    }
    await admin.end();
  });

  beforeEach(async () => {
    await truncateAll(db);
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("a payment recorded twice at once: exactly one is made", async () => {
    const f = await approvedRequest("vendor_direct");
    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) => recordExternalPayment(f.sgo.orgId, f.requestId, { method: "check", reference: `SYN-RACE-${i}`, paidOn: "2026-11-30", amountCents: 125_000 }, f.reviewer)),
    );
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    const rows = await db.select().from(schema.disbursements).where(eq(schema.disbursements.requestId, f.requestId));
    expect(rows.filter((r) => r.status === "settled")).toHaveLength(1);
    expect(await eventCount(f.sgo.orgId, "request.paid")).toBe(1);
    expect((await requestRow(f.requestId)).paidAmountCents).toBe(125_000);
  });

  it("a settlement job and its retries racing: one transition, one event, one fee row", async () => {
    const admin = await makePlatformAdmin();
    await setSetting("requests.fees", { active: "sgo_invoiced", sgoFeeBps: 100, vendorInstantPayoutBps: 0, counselMemoRef: "SYNTHETIC memo", approvedAt: "2026-11-20T00:00:00Z" }, { actorUserId: admin.id });
    const f = await approvedRequest("vendor_direct");
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
    setTestNow(addMs(new Date(REQ_TEST_NOW), 2 * MS.day + MS.minute));
    const outcomes = await Promise.allSettled(Array.from({ length: 8 }, () => syncDisbursement(disbursement.id)));
    const values = outcomes.map((o) => (o.status === "fulfilled" ? o.value : "rejected"));
    expect(values.filter((v) => v === "settled")).toHaveLength(1);
    expect((await disbursementRow(disbursement.id)).status).toBe("settled");
    expect(await eventCount(f.sgo.orgId, "request.paid")).toBe(1);
    const fees = await listFeesForDisbursements([disbursement.id]);
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ kind: "request_sgo_fee", amountCents: 1_250 });
    const statusEvents = await db.select().from(schema.requestEvents).where(eq(schema.requestEvents.requestId, f.requestId));
    expect(statusEvents.filter((e) => e.type === "status.paid")).toHaveLength(1);
  });

  it("a payment link accepted from several tabs at once: one acceptance, one payout", async () => {
    const f = await approvedRequest("vendor_direct");
    const { disbursement } = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    const token = await payLinkToken();
    expect((await getVendorPayView(token, VENDOR_CLIENT)).amountCents).toBe(125_000);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => vendorAccept(token, acceptForm(), VENDOR_CLIENT)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const acceptances = await db.select().from(schema.vendorAcceptances).where(eq(schema.vendorAcceptances.disbursementId, disbursement.id));
    expect(acceptances).toHaveLength(1);
    expect((await disbursementRow(disbursement.id)).status).toBe("processing");
  });

  it("overlapping reminder runs send each stage once", async () => {
    const f = await approvedRequest("vendor_direct");
    await requireReceipt(f.sgo.orgId, f.requestId, f.reviewer);
    await recordExternalPayment(f.sgo.orgId, f.requestId, { method: "ach", reference: "SYN-ACH", paidOn: "2026-11-30", amountCents: 125_000 }, f.reviewer);
    setTestNow(addMs(new Date(REQ_TEST_NOW), 30 * MS.day + MS.minute));
    const runs = await Promise.all(Array.from({ length: 6 }, () => sendReceiptReminders()));
    expect(runs.reduce((s, r) => s + r.overdue, 0)).toBe(1);
    const mails = await db.select().from(schema.emails).where(eq(schema.emails.template, "request_receipt_overdue"));
    expect(mails).toHaveLength(1);
  });
});
