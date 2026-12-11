/**
 * Builds the nationwide HUD FY26 provisional county median income table (`data/ami-national/hud-fy2026-us.json`)
 * directly from `data/hud/Section8-FY26.xlsx` (all 50 US states + DC) using the repo's built-in XLSX reader.
 *
 * Keeps `data/ami/` strictly limited to Texas's verified 254-county threshold tables and IRS swap-in registry.
 *
 * Usage: npx tsx scripts/ami-national-ingest.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { listXlsxSheets, readXlsxSheet } from "@/engine/ami/ingest";

interface NationalCountyEntry {
  state: string;
  name: string;
  areaName: string;
  /** Whole dollars HUD FY26 4-person area median family income (provisional). */
  medianDollars: number;
}

interface StateSummary {
  countyCount: number;
  minMedianDollars: number;
  maxMedianDollars: number;
}

export interface NationalHudDataset {
  version: "hud-fy2026-us";
  source: "hud_provisional";
  fiscalYear: 2026;
  effectiveDate: "2026-04-01";
  countyCount: number;
  stateCount: number;
  stateSummary: Record<string, StateSummary>;
  counties: Record<string, NationalCountyEntry>;
}

const VALID_STATES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL",
  "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
  "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH",
  "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
]);

function main() {
  const inputPath = resolve(process.cwd(), "data/hud/Section8-FY26.xlsx");
  const outPath = resolve(process.cwd(), "data/ami-national/hud-fy2026-us.json");
  mkdirSync(dirname(outPath), { recursive: true });
  const bytes = readFileSync(inputPath);
  const sheetName = listXlsxSheets(bytes)[0];
  const rows = readXlsxSheet(bytes, sheetName);
  if (rows.length < 2) throw new Error("HUD workbook has no rows");

  const header = rows[0].cells.map((c) => String(c ?? "").trim());
  const idx = (name: string) => header.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const stuspsIdx = idx("stusps");
  const fipsIdx = idx("fips");
  const medianIdx = idx("median2026");
  const countyIdx = idx("County_Name");
  const areaIdx = idx("hud_area_name");
  if (stuspsIdx < 0 || fipsIdx < 0 || medianIdx < 0) {
    throw new Error(`Unexpected HUD headers: ${header.join(", ")}`);
  }

  const counties: Record<string, NationalCountyEntry> = {};
  const stateBuckets = new Map<string, number[]>();

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i].cells;
    const state = String(r[stuspsIdx] ?? "").trim().toUpperCase();
    if (!VALID_STATES.has(state)) continue;
    const rawFips = String(r[fipsIdx] ?? "").trim();
    const fips5 = rawFips.length >= 5 ? rawFips.slice(0, 5) : "";
    if (!/^\d{5}$/.test(fips5)) continue;
    const median = Number(r[medianIdx] ?? 0);
    if (!Number.isFinite(median) || median <= 0) continue;
    const medianDollars = Math.round(median);
    const name = countyIdx >= 0 ? String(r[countyIdx] ?? "").trim() : "";
    const areaName = areaIdx >= 0 ? String(r[areaIdx] ?? name).trim() : name;

    const prev = counties[fips5];
    if (!prev || medianDollars > prev.medianDollars) {
      counties[fips5] = { state, name: name || areaName, areaName, medianDollars };
    }
  }

  for (const entry of Object.values(counties)) {
    const arr = stateBuckets.get(entry.state) ?? [];
    arr.push(entry.medianDollars);
    stateBuckets.set(entry.state, arr);
  }

  const stateSummary: Record<string, StateSummary> = {};
  for (const state of [...stateBuckets.keys()].sort()) {
    const vals = stateBuckets.get(state)!;
    stateSummary[state] = {
      countyCount: vals.length,
      minMedianDollars: Math.min(...vals),
      maxMedianDollars: Math.max(...vals),
    };
  }

  const sortedCounties: Record<string, NationalCountyEntry> = {};
  for (const fips of Object.keys(counties).sort()) sortedCounties[fips] = counties[fips];

  const dataset: NationalHudDataset = {
    version: "hud-fy2026-us",
    source: "hud_provisional",
    fiscalYear: 2026,
    effectiveDate: "2026-04-01",
    countyCount: Object.keys(sortedCounties).length,
    stateCount: Object.keys(stateSummary).length,
    stateSummary,
    counties: sortedCounties,
  };

  writeFileSync(outPath, `${JSON.stringify(dataset)}\n`, "utf8");
  console.log(`Wrote ${outPath}: ${dataset.countyCount} counties across ${dataset.stateCount} states/DC.`);
}

main();
