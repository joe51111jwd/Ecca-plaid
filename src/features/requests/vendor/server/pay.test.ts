/**
 * The vendor page's states on the embedded database. Every organization, vendor, amount and file is SYNTHETIC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addMs, MS, setTestNow } from "@/lib/clock";
import { sendVendorPayLink, setDisbursementProviderForTests, sandboxProvider, vendorAccept, vendorDispute } from "@/server/disbursements";
import { acceptForm, approvedRequest, makeTestFamily, payLinkToken, VENDOR_BILLING_EMAIL, VENDOR_CLIENT } from "@/server/disbursements/test-support";
import { REQ_TEST_NOW } from "@/server/requests/test-support";
import { useTestDb } from "../../../../../tests/helpers/db";
import { loadPayPage } from "./pay";

describe("vendor payment page states", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    setDisbursementProviderForTests(sandboxProvider);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    setTestNow(null);
    setDisbursementProviderForTests(null);
    vi.restoreAllMocks();
  });

  let n = 0;
  async function link(): Promise<string> {
    n += 1;
    const f = await approvedRequest("vendor_direct", { sgoName: `Pay Page Synthetic Fund ${n}`, family: await makeTestFamily(`pay-page-${n}@example.com`) });
    await sendVendorPayLink(f.sgo.orgId, f.requestId, { sendTo: VENDOR_BILLING_EMAIL }, f.reviewer);
    return payLinkToken();
  }

  it("opens a live link with the amount, the three statements and the standard payout only (fees off)", async () => {
    const page = await loadPayPage(await link(), "en", VENDOR_CLIENT.request);
    expect(page.kind).toBe("open");
    if (page.kind !== "open") return;
    expect(page.split.statements).toHaveLength(3);
    expect(page.view.payoutOptions.instant).toBeNull();
    expect(page.view.simulated).toBe(true);
  });

  it("renders the statements in Spanish when asked", async () => {
    const page = await loadPayPage(await link(), "es", VENDOR_CLIENT.request);
    expect(page.kind === "open" && page.view.statements.locale).toBe("es");
  });

  it("shows the same unavailable state for unknown, malformed, used, disputed and expired links", async () => {
    expect(await loadPayPage("x".repeat(43), "en", VENDOR_CLIENT.request)).toEqual({ kind: "unavailable" });
    expect(await loadPayPage("../../etc", "en", VENDOR_CLIENT.request)).toEqual({ kind: "unavailable" });

    const used = await link();
    await vendorAccept(used, acceptForm(), VENDOR_CLIENT);
    expect(await loadPayPage(used, "en", VENDOR_CLIENT.request)).toEqual({ kind: "unavailable" });

    const disputed = await link();
    await vendorDispute(disputed, { code: "not_ours" }, VENDOR_CLIENT);
    expect(await loadPayPage(disputed, "en", VENDOR_CLIENT.request)).toEqual({ kind: "unavailable" });

    const expiring = await link();
    setTestNow(addMs(new Date(REQ_TEST_NOW), 15 * MS.day));
    expect(await loadPayPage(expiring, "en", VENDOR_CLIENT.request)).toEqual({ kind: "unavailable" });
  });

  it("looks the same when the client is rate-limited", async () => {
    const token = await link();
    const client = { ip: "192.0.2.200", userAgent: "vitest-flood" };
    let last = await loadPayPage(token, "en", client);
    for (let i = 0; i < 40; i++) last = await loadPayPage(token, "en", client);
    expect(last).toEqual({ kind: "unavailable" });
  });
});
