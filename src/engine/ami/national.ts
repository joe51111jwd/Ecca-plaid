import nationalData from "../../../data/ami-national/hud-fy2026-us.json";
import { familySizeMultiplierBps } from "./compute";
import { BASIS_POINTS, STATUTORY_CAP_PCT } from "./constants";

interface NationalCountyEntry {
  state: string;
  name: string;
  areaName: string;
  medianDollars: number;
}

interface StateSummary {
  countyCount: number;
  minMedianDollars: number;
  maxMedianDollars: number;
}

interface NationalDatasetShape {
  version: string;
  source: "hud_provisional";
  fiscalYear: number;
  effectiveDate: string;
  countyCount: number;
  stateCount: number;
  stateSummary: Record<string, StateSummary>;
  counties: Record<string, NationalCountyEntry>;
}

const DATASET = nationalData as unknown as NationalDatasetShape;

export interface NationalLimitResult {
  provisional: true;
  tableVersion: string;
  effectiveDate: string;
  state: string;
  countyFips: string | null;
  countyName: string | null;
  areaName: string | null;
  familySize: number;
  capPct: number;
  /** Exact county limit in cents when a 5-digit FIPS is matched; midpoint estimate when state-only. */
  limitCents: number;
  /** Min/max county limits across the state (or exact [limit, limit] for a known county). */
  limitRangeCents: { min: number; max: number };
  medianIncomeCents: number;
}

function computeLimitCents(medianDollars: number, familySize: number, capPct: number): number {
  const sizeMultBps = familySizeMultiplierBps(familySize);
  // 300% of HUD area median gross income adjusted by HUD family-size factor, rounded to whole dollars then cents.
  const dollars = Math.round((medianDollars * sizeMultBps * capPct) / (BASIS_POINTS * 100));
  return dollars * 100;
}

/** Summary metadata of the compiled nationwide HUD FY26 dataset (all 50 states + DC). */
export function getNationalDatasetStats(): { version: string; countyCount: number; stateCount: number; effectiveDate: string } {
  return {
    version: DATASET.version,
    countyCount: DATASET.countyCount,
    stateCount: DATASET.stateCount,
    effectiveDate: DATASET.effectiveDate,
  };
}

/** Looks up a single US county by 5-digit FIPS across all 50 states + DC (HUD FY26 provisional). */
export function lookupNationalCountyLimit(
  countyFips: string,
  familySize: number,
  capPct = STATUTORY_CAP_PCT,
): NationalLimitResult | null {
  if (!/^\d{5}$/.test(countyFips)) return null;
  const entry = DATASET.counties[countyFips];
  if (!entry) return null;
  const size = Math.max(1, Math.min(20, Math.trunc(familySize)));
  const limitCents = computeLimitCents(entry.medianDollars, size, capPct);
  return {
    provisional: true,
    tableVersion: DATASET.version,
    effectiveDate: DATASET.effectiveDate,
    state: entry.state,
    countyFips,
    countyName: entry.name,
    areaName: entry.areaName,
    familySize: size,
    capPct,
    limitCents,
    limitRangeCents: { min: limitCents, max: limitCents },
    medianIncomeCents: entry.medianDollars * 100,
  };
}

/** Looks up a state's county-level provisional 300% AMI range across all 50 states + DC. */
export function lookupNationalStateLimitRange(
  stateCode: string,
  familySize: number,
  capPct = STATUTORY_CAP_PCT,
): NationalLimitResult | null {
  const state = stateCode.trim().toUpperCase();
  const summary = DATASET.stateSummary[state];
  if (!summary) return null;
  const size = Math.max(1, Math.min(20, Math.trunc(familySize)));
  const min = computeLimitCents(summary.minMedianDollars, size, capPct);
  const max = computeLimitCents(summary.maxMedianDollars, size, capPct);
  const midMedian = Math.round((summary.minMedianDollars + summary.maxMedianDollars) / 2);
  return {
    provisional: true,
    tableVersion: DATASET.version,
    effectiveDate: DATASET.effectiveDate,
    state,
    countyFips: null,
    countyName: null,
    areaName: `${state} (${summary.countyCount} counties)`,
    familySize: size,
    capPct,
    limitCents: computeLimitCents(midMedian, size, capPct),
    limitRangeCents: { min, max },
    medianIncomeCents: midMedian * 100,
  };
}
