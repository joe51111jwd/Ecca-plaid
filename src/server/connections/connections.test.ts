import { describe, expect, it } from "vitest";
import { useTestDb } from "../../../tests/helpers/db";
import { getConnectionsReport } from "./registry";

describe("connections registry diagnostics", () => {
  useTestDb();

  it("probes all 12 platform integrations cleanly and never leaks secrets", async () => {
    const report = await getConnectionsReport();
    expect(report.ok).toBe(true);
    expect(report.connections).toHaveLength(12);
    expect(report.summary.total).toBe(12);
    expect(report.summary.degraded).toBe(0);

    const byId = new Map(report.connections.map((c) => [c.id, c]));
    expect(byId.get("database")?.status).toBe("ready");
    expect(byId.get("database")?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(byId.get("jobs")?.status).toBe("ready");
    expect(byId.get("realtime")?.status).toBe("ready");
    expect(byId.get("ami_and_states")?.details.countyCount).toBeGreaterThan(3100);
    expect(byId.get("ami_and_states")?.details.participatingStates2027).toBe(31);
    expect(byId.get("signing_and_webhooks")?.status).toBe("ready");

    // Ensure no sensitive key material ever appears in serialized report.
    const raw = JSON.stringify(report);
    expect(raw).not.toMatch(/BEGIN PRIVATE KEY/i);
    expect(raw).not.toMatch(/sk_live_|sk_test_/);
  });
});
