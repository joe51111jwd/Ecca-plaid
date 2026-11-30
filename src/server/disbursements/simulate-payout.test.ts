/**
 * Sandbox payouts on their way: the SGO makes one arrive now (simulatePayoutSettle) or come back
 * (simulatePayoutReturn). Settling now is exactly what the "disbursement.sync" job does later: request and award paid,
 * once. Both are refused outside the sandbox, for anything but a payout on its way, for viewers and for another SGO.
 * Everything is SYNTHETIC.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestNow } from "@/lib/clock";
import { REQ_TEST_NOW, staff } from "@/server/requests/test-support";
import { useTestDb } from "../../../tests/helpers/db";
import { errorOf } from "../verifications/test-support";
import { issueCard } from "./card";
import { simulatePayoutReturn, simulatePayoutSettle } from "./manage";
import { sendVendorPayLink, vendorAccept } from "./pay-link";
import { syncDisbursement } from "./sync";
import { acceptForm, approvedRequest, auditActions, awardOf, disbursementRow, eventCount, makeAcceptingSgo, payLinkToken, requestRow, VENDOR_CLIENT } from "./test-support";

/** A vendor_direct request whose vendor accepted the link: a standard sandbox payout on its way. */
async function payoutOnItsWay(sgoName = "Payout Synthetic Fund") {
  const f = await approvedRequest("vendor_direct", { sgoName });
  const sent = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
  await vendorAccept(await payLinkToken(), acceptForm(), VENDOR_CLIENT);
  expect(await disbursementRow(sent.disbursement.id)).toMatchObject({ status: "processing" });
  return { ...f, disbursementId: sent.disbursement.id };
}

describe("simulated sandbox payouts", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("makes a payout on its way arrive now: the request and its award are paid, once, and the sync job changes nothing", async () => {
    const f = await payoutOnItsWay();
    // Still days from its simulated settlement time.
    expect(await syncDisbursement(f.disbursementId)).toBe("processing");
    const view = await simulatePayoutSettle(f.sgo.orgId, f.disbursementId, f.reviewer);
    expect(view).toMatchObject({ status: "settled", settledAmountCents: 125_000, simulated: true });
    expect(await requestRow(f.requestId)).toMatchObject({ status: "closed", paidAmountCents: 125_000 });
    expect((await awardOf(f.requestId)).status).toBe("paid");
    expect(await eventCount(f.sgo.orgId, "request.paid")).toBe(1);
    expect(await auditActions("disbursement.simulate_settle")).toHaveLength(1);
    expect(await auditActions("disbursement.settle")).toHaveLength(1);
    expect(await syncDisbursement(f.disbursementId)).toBe("already_settled");
    expect((await errorOf(simulatePayoutSettle(f.sgo.orgId, f.disbursementId, f.reviewer))).details).toMatchObject({ reason: "not_processing", status: "settled" });
    expect(await eventCount(f.sgo.orgId, "request.paid")).toBe(1);
  });

  it("refuses: a link the vendor has not answered, a card, a viewer, another SGO, the live dashboard, and production", async () => {
    const f = await approvedRequest("vendor_direct");
    const sent = await sendVendorPayLink(f.sgo.orgId, f.requestId, {}, f.reviewer);
    expect((await errorOf(simulatePayoutSettle(f.sgo.orgId, sent.disbursement.id, f.reviewer))).details).toMatchObject({ reason: "not_processing", status: "awaiting_vendor" });

    const card = await approvedRequest("wallet_card", { sgo: f.sgo });
    const issued = await issueCard(f.sgo.orgId, card.requestId, {}, f.reviewer);
    expect((await errorOf(simulatePayoutSettle(f.sgo.orgId, issued.id, f.reviewer))).details).toMatchObject({ reason: "not_processing" });

    const p = await payoutOnItsWay("Second Payout Synthetic Fund");
    const viewer = await staff(p.sgo, "viewer", "payout-viewer@example.org");
    expect((await errorOf(simulatePayoutSettle(p.sgo.orgId, p.disbursementId, viewer))).code).toBe("forbidden");
    const other = await makeAcceptingSgo("Other Payout Synthetic Fund");
    const otherReviewer = await staff(other, "reviewer", "other-payout-reviewer@example.org");
    expect((await errorOf(simulatePayoutSettle(other.orgId, p.disbursementId, otherReviewer))).code).toBe("not_found");
    expect((await errorOf(simulatePayoutSettle(p.sgo.orgId, p.disbursementId, { ...p.reviewer, mode: "live" }))).code).toBe("not_found");
    vi.stubEnv("NODE_ENV", "production");
    expect((await errorOf(simulatePayoutSettle(p.sgo.orgId, p.disbursementId, p.reviewer))).details).toMatchObject({ reason: "production_sandbox" });
    vi.unstubAllEnvs();
    expect(await disbursementRow(p.disbursementId)).toMatchObject({ status: "processing" });
    expect((await requestRow(p.requestId)).status).toBe("approved");
  });

  it("a payout that comes back leaves the request approved for another attempt, and can no longer arrive", async () => {
    const f = await payoutOnItsWay();
    expect(await simulatePayoutReturn(f.sgo.orgId, f.disbursementId, f.reviewer)).toMatchObject({ status: "returned" });
    expect((await requestRow(f.requestId)).status).toBe("approved");
    expect((await errorOf(simulatePayoutSettle(f.sgo.orgId, f.disbursementId, f.reviewer))).details).toMatchObject({ reason: "not_processing", status: "returned" });
  });
});
