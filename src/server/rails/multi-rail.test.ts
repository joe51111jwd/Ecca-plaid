import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createArgyleRail,
  createPinwheelRail,
  createTruvRail,
  listAvailableRails,
  normalizedIncomeReportSchema,
  railProviderForMode,
  setRailProviderForTests,
  type RailConnection,
} from "./index";

function fakeConnection(overrides: Partial<RailConnection>): RailConnection {
  const at = new Date("2026-12-01T12:00:00Z");
  return {
    id: "rail_test123",
    householdId: "hh_1",
    verificationId: "ver_1",
    memberId: "hm_1",
    provider: "argyle",
    kind: "payroll",
    status: "connected",
    externalId: "ext_1",
    accessTokenEnc: null,
    reportEnc: null,
    reportSha256: null,
    consentId: "con_1",
    failureReason: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

describe("multi-rail payroll adapters (Argyle, Pinwheel, Truv)", () => {
  afterEach(() => {
    setRailProviderForTests("argyle", null);
    setRailProviderForTests("pinwheel", null);
    setRailProviderForTests("truv", null);
    delete process.env.RAIL_PROVIDER;
  });

  it("Argyle: creates link session, normalizes W-2 wages, revokes, and verifies HMAC-SHA512 webhook", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url);
      if (u.endsWith("/users") && init?.method === "POST") {
        return jsonResponse({ id: "arg_usr_1", user_token: "tok_arg_1" });
      }
      if (u.includes("/forms?")) {
        return jsonResponse({
          results: [{ id: "w2_1", tax_year: 2025, employer_name: "Acme ISD", wages_tips_other_compensation: "68450.25", medicare_wages_and_tips: "68450.25" }],
        });
      }
      if (u.includes("/payouts?")) return jsonResponse({ results: [] });
      if (u.includes("/users/arg_usr_1") && init?.method === "DELETE") return new Response(null, { status: 204 });
      return jsonResponse({}, 404);
    });

    const rail = createArgyleRail({
      apiKey: "ak_test",
      apiSecret: "as_test",
      webhookSecret: "argyle_wh_secret",
      environment: "sandbox",
      fetch: fetchMock,
    });

    const session = await rail.createLinkSession({
      connectionId: "rail_1",
      householdId: "hh_1",
      member: { id: "hm_1", firstName: "Elena", lastName: "Ramos" },
      incomeYear: 2025,
      kind: "payroll",
      locale: "en",
      webhookUrl: "http://localhost:3000/api/webhooks/argyle",
    });
    expect(session.externalId).toBe("arg_usr_1");
    expect(session.client.provider).toBe("argyle");

    const reportRes = await rail.fetchIncomeReport(fakeConnection({ provider: "argyle", externalId: "arg_usr_1" }), {
      accessToken: null,
      incomeYear: 2025,
      member: { id: "hm_1", firstName: "Elena", lastName: "Ramos" },
      retrievedAt: new Date("2026-12-01T12:00:00Z"),
    });
    expect(reportRes.state).toBe("ready");
    if (reportRes.state === "ready") {
      expect(normalizedIncomeReportSchema.safeParse(reportRes.report).success).toBe(true);
      expect(reportRes.report.sources[0].grossAnnualCents).toBe(6_845_025);
      expect(reportRes.report.coverage.incomeYearCovered).toBe(true);
    }

    const body = JSON.stringify({ event: "forms.fully_synced", data: { user: "arg_usr_1" } });
    const goodSig = createHmac("sha512", "argyle_wh_secret").update(body).digest("hex");
    const parsed = await rail.parseWebhook(body, new Headers({ "x-argyle-signature": goodSig }));
    expect(parsed).toMatchObject({ externalId: "arg_usr_1", event: "ready" });

    await expect(rail.parseWebhook(body, new Headers({ "x-argyle-signature": "00".repeat(64) }))).rejects.toMatchObject({ code: "unauthenticated" });

    let revokedCb = false;
    await rail.revoke(fakeConnection({ provider: "argyle", externalId: "arg_usr_1" }), {
      accessToken: null,
      onAccessTokenRevoked: async () => {
        revokedCb = true;
      },
    });
    expect(revokedCb).toBe(true);
  });

  it("Pinwheel: creates link token, fetches W-2, and verifies v2 HMAC-SHA256 webhook", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url);
      if (u.endsWith("/link_tokens") && init?.method === "POST") {
        return jsonResponse({ data: { id: "lt_1", token: "pw_tok_1", expires: 1800000000 } });
      }
      if (u.includes("/tax_forms")) {
        return jsonResponse({
          data: [{ id: "tf_1", form_type: "W2", year: 2025, employer_name: "Lone Star Logistics", wages_tips_other_compensation: 5400000 }],
        });
      }
      if (u.includes("/paystubs")) return jsonResponse({ data: [] });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return jsonResponse({}, 404);
    });

    const rail = createPinwheelRail({
      apiSecret: "pw_secret",
      webhookSecret: "pw_wh_secret",
      environment: "sandbox",
      fetch: fetchMock,
    });

    const session = await rail.createLinkSession({
      connectionId: "rail_2",
      householdId: "hh_1",
      member: { id: "hm_1", firstName: "Marco", lastName: "Diaz" },
      incomeYear: 2025,
      kind: "payroll",
      locale: "en",
      webhookUrl: "http://localhost:3000/api/webhooks/pinwheel",
    });
    expect(session.client).toMatchObject({ provider: "pinwheel", linkToken: "pw_tok_1" });

    const res = await rail.fetchIncomeReport(fakeConnection({ provider: "pinwheel", externalId: "acct_pw_1" }), {
      accessToken: null,
      incomeYear: 2025,
      member: { id: "hm_1", firstName: "Marco", lastName: "Diaz" },
      retrievedAt: new Date("2026-12-01T12:00:00Z"),
    });
    expect(res.state).toBe("ready");
    if (res.state === "ready") {
      expect(normalizedIncomeReportSchema.safeParse(res.report).success).toBe(true);
      expect(res.report.sources[0].grossAnnualCents).toBe(5_400_000);
    }

    const ts = "1733900000";
    const body = JSON.stringify({ event: "tax_forms.added", payload: { account_id: "acct_pw_1" } });
    const sig = `v2=${createHmac("sha256", "pw_wh_secret").update(`v2:${ts}:${body}`).digest("hex")}`;
    const evt = await rail.parseWebhook(body, new Headers({ "x-timestamp": ts, "x-pinwheel-signature": sig }));
    expect(evt).toMatchObject({ externalId: "acct_pw_1", event: "ready" });
    await expect(rail.parseWebhook(body, new Headers({ "x-timestamp": ts, "x-pinwheel-signature": "v2=bad" }))).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("Truv: creates bridge token, exchanges public token, normalizes W-2 report, and verifies webhook", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const u = String(url);
      if (u.endsWith("/users/") && init?.method === "POST") return jsonResponse({ id: "truv_u_1" });
      if (u.endsWith("/tokens/") && init?.method === "POST") return jsonResponse({ bridge_token: "truv_bt_1" });
      if (u.endsWith("/link-access-tokens/") && init?.method === "POST") {
        return jsonResponse({ access_token: "truv_at_1", link_id: "truv_lnk_1" });
      }
      if (u.endsWith("/reports/income/")) {
        return jsonResponse({
          employments: [
            {
              company: { name: "Travis Tech" },
              w2s: [{ id: "tw2_1", year: 2025, wages: "72000.00", medicare_wages: "72000.00" }],
              statements: [],
            },
          ],
        });
      }
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return jsonResponse({}, 404);
    });

    const rail = createTruvRail({
      clientId: "truv_cid",
      secret: "truv_sec",
      webhookSecret: "truv_wh",
      environment: "sandbox",
      fetch: fetchMock,
    });

    const session = await rail.createLinkSession({
      connectionId: "rail_3",
      householdId: "hh_1",
      member: { id: "hm_1", firstName: "Sam", lastName: "Lee" },
      incomeYear: 2025,
      kind: "payroll",
      locale: "en",
      webhookUrl: "http://localhost:3000/api/webhooks/truv",
    });
    expect(session.client).toMatchObject({ provider: "truv", bridgeToken: "truv_bt_1" });

    const completed = await rail.completeLink({
      connection: fakeConnection({ provider: "truv", externalId: "truv_u_1" }),
      clientResult: { status: "linked", publicToken: "pub_123" },
      at: new Date("2026-12-01T12:00:00Z"),
    });
    expect(completed).toMatchObject({ outcome: "linked", externalId: "truv_lnk_1", accessToken: "truv_at_1" });

    const reportRes = await rail.fetchIncomeReport(fakeConnection({ provider: "truv", externalId: "truv_lnk_1" }), {
      accessToken: "truv_at_1",
      incomeYear: 2025,
      member: { id: "hm_1", firstName: "Sam", lastName: "Lee" },
      retrievedAt: new Date("2026-12-01T12:00:00Z"),
    });
    expect(reportRes.state).toBe("ready");
    if (reportRes.state === "ready") {
      expect(normalizedIncomeReportSchema.safeParse(reportRes.report).success).toBe(true);
      expect(reportRes.report.sources[0].grossAnnualCents).toBe(7_200_000);
    }

    const body = JSON.stringify({ event_type: "task-status-updated", status: "done", link_id: "truv_lnk_1" });
    const sig = createHmac("sha256", "truv_wh").update(body).digest("hex");
    const evt = await rail.parseWebhook(body, new Headers({ "x-webhook-sign": sig }));
    expect(evt).toMatchObject({ externalId: "truv_lnk_1", event: "ready" });
    await expect(rail.parseWebhook(body, new Headers({ "x-webhook-sign": "deadbeef" }))).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("RAIL_PROVIDER=auto picks highest-priority configured rail compatible with mode", () => {
    process.env.RAIL_PROVIDER = "auto";
    const mockTruv = createTruvRail({ clientId: "c", secret: "s", environment: "sandbox" });
    setRailProviderForTests("truv", mockTruv);

    const testRails = listAvailableRails("test");
    expect(testRails[0].id).toBe("truv");
    expect(railProviderForMode("test").id).toBe("truv");

    // Live mode rejects sandbox rails (fail-closed)
    expect(listAvailableRails("live")).toHaveLength(0);
    expect(() => railProviderForMode("live")).toThrow();
  });
});
