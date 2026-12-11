import { NextResponse } from "next/server";
import { getCounty, getThreshold, lookupNationalCountyLimit, lookupNationalStateLimitRange } from "@/engine/ami";
import { resolveCountyFromZip } from "@/engine/geo";
import { MS } from "@/lib/clock";
import { enforceRateLimit } from "@/server/ratelimit";
import { getStateParticipationInfo, isUsStateCode, stateFromZip, type UsStateCode } from "@/server/sgos";

export const dynamic = "force-dynamic";

/**
 * Public instant eligibility preview endpoint for `<passport-button>` and the `/edtech` landing page.
 *
 *   GET /api/embed/eligibility-preview?zip=78701&size=4
 *   GET /api/embed/eligibility-preview?state=FL&size=4
 *
 * Returns county/state resolution, 2027 participating-state status (IRS Nov. 13, 2026 advance-election list),
 * and the HUD FY26 PROVISIONAL 300% AMI limit in <10ms. Collects and stores zero PII.
 */
export async function GET(request: Request): Promise<Response> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  try {
    await enforceRateLimit(`embed:elig-preview:${ip}`, {
      limit: 120,
      windowMs: MS.minute,
      message: "Too many eligibility preview requests. Try again in a moment.",
    });
  } catch {
    return NextResponse.json({ error: { code: "rate_limited", message: "Too many requests" } }, { status: 429 });
  }

  const url = new URL(request.url);
  const zip = (url.searchParams.get("zip") ?? "").trim().slice(0, 5);
  const rawState = (url.searchParams.get("state") ?? "").trim().toUpperCase();
  const rawSize = Number(url.searchParams.get("size") ?? "4");
  const familySize = Number.isInteger(rawSize) && rawSize >= 1 && rawSize <= 16 ? rawSize : 4;

  let resolvedState: UsStateCode | null = null;
  let countyFips: string | null = null;
  let countyName: string | null = null;
  let areaName: string | null = null;
  let limitCents: number | null = null;
  let limitRangeCents: { min: number; max: number } | null = null;
  let tableVersion = "hud-fy2026-us";
  let effectiveDate = "2026-04-01";
  let ambiguousCounties: Array<{ fips: string; name: string }> = [];

  if (zip && /^\d{5}$/.test(zip)) {
    resolvedState = stateFromZip(zip);
    // Exact county lookup for Texas via the bundled Census ZCTA crosswalk + verified TX AMI engine.
    if (resolvedState === "TX") {
      const z = resolveCountyFromZip(zip);
      if (z.kind === "unique") {
        const county = getCounty(z.fips);
        countyFips = z.fips;
        countyName = county?.name ?? null;
        try {
          const th = getThreshold({ countyFips: z.fips, householdSize: familySize });
          limitCents = th.thresholdCents;
          limitRangeCents = { min: th.thresholdCents, max: th.thresholdCents };
          areaName = th.area.name;
          tableVersion = th.tableVersion;
          effectiveDate = th.effectiveDate;
        } catch {
          // Fall through to national dataset
        }
      } else if (z.kind === "ambiguous" && z.candidates.length > 0) {
        ambiguousCounties = z.candidates.map((c) => ({ fips: c.fips, name: c.name }));
        const primary = z.candidates[0];
        countyFips = primary.fips;
        countyName = primary.name;
        const limits: number[] = [];
        for (const c of z.candidates) {
          try {
            const th = getThreshold({ countyFips: c.fips, householdSize: familySize });
            limits.push(th.thresholdCents);
            if (!areaName && c.fips === primary.fips) {
              areaName = th.area.name;
              tableVersion = th.tableVersion;
              effectiveDate = th.effectiveDate;
            }
          } catch {
            // Skip any county unavailable in active table
          }
        }
        if (limits.length > 0) {
          limitCents = limits[0];
          limitRangeCents = { min: Math.min(...limits), max: Math.max(...limits) };
        }
      }
    }
  } else if (rawState && isUsStateCode(rawState)) {
    resolvedState = rawState;
  }

  if (!resolvedState) {
    return NextResponse.json(
      { error: { code: "invalid_input", message: "Enter a valid 5-digit US ZIP code or 2-letter state code." } },
      { status: 400 },
    );
  }

  if (limitCents === null) {
    const nat = countyFips
      ? lookupNationalCountyLimit(countyFips, familySize)
      : lookupNationalStateLimitRange(resolvedState, familySize);
    if (nat) {
      limitCents = nat.limitCents;
      limitRangeCents = nat.limitRangeCents;
      countyName = countyName ?? nat.countyName;
      areaName = areaName ?? nat.areaName;
      tableVersion = nat.tableVersion;
      effectiveDate = nat.effectiveDate;
    }
  }

  const participation = getStateParticipationInfo(resolvedState);

  return NextResponse.json(
    {
      zip: zip || null,
      state: resolvedState,
      stateName: participation.name,
      participating2027: participation.electedFor2027,
      participationStatus: participation.status,
      participationNote: participation.note,
      countyFips,
      countyName,
      areaName,
      ambiguousCounties,
      familySize,
      limitCents,
      limitRangeCents,
      provisional: true,
      tableVersion,
      effectiveDate,
      disclaimer:
        "Provisional estimate based on HUD FY26 area median income (300% statutory cap). Official IRS §25F income limitation tables and final regulations have not yet been published.",
    },
    { status: 200, headers: { "Cache-Control": "public, max-age=300" } },
  );
}
