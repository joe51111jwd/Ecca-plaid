import { describe, expect, it } from "vitest";
import { getNationalDatasetStats, lookupNationalCountyLimit, lookupNationalStateLimitRange } from "./national";
import { getStateParticipationInfo, isParticipatingState2027, PARTICIPATING_STATES_2027, stateFromZip } from "@/server/sgos";

describe("nationwide HUD FY26 provisional lookup & 2027 participating states", () => {
  it("loads all 50 states + DC (>3,100 counties) from HUD FY26 workbook", () => {
    const stats = getNationalDatasetStats();
    expect(stats.stateCount).toBe(51);
    expect(stats.countyCount).toBeGreaterThan(3100);
    expect(stats.version).toBe("hud-fy2026-us");
  });

  it("computes accurate 300% AMI provisional limits across multiple states", () => {
    const travis = lookupNationalCountyLimit("48453", 4); // Travis County, TX
    expect(travis).not.toBeNull();
    expect(travis!.state).toBe("TX");
    expect(travis!.provisional).toBe(true);
    expect(travis!.limitCents).toBeGreaterThan(30_000_000);

    const miami = lookupNationalCountyLimit("12086", 4); // Miami-Dade County, FL
    expect(miami).not.toBeNull();
    expect(miami!.state).toBe("FL");

    const flRange = lookupNationalStateLimitRange("FL", 4);
    expect(flRange).not.toBeNull();
    expect(flRange!.limitRangeCents.max).toBeGreaterThanOrEqual(flRange!.limitRangeCents.min);
  });

  it("tracks the exact 31 participating states for 2027 and resolves domestic ZIPs to states", () => {
    expect(PARTICIPATING_STATES_2027).toHaveLength(31);
    expect(isParticipatingState2027("TX")).toBe(true);
    expect(isParticipatingState2027("FL")).toBe(true);
    expect(isParticipatingState2027("OH")).toBe(true);
    expect(isParticipatingState2027("CA")).toBe(false);
    expect(isParticipatingState2027("DC")).toBe(false);

    expect(stateFromZip("78701")).toBe("TX");
    expect(stateFromZip("33101")).toBe("FL");
    expect(stateFromZip("43215")).toBe("OH");
    expect(stateFromZip("94105")).toBe("CA");

    expect(getStateParticipationInfo("TX").electedFor2027).toBe(true);
    expect(getStateParticipationInfo("NY").electedFor2027).toBe(false);
  });
});
