/**
 * States that made an advance election to participate under IRC §25F for calendar year 2027
 * (IRS participating-states list, 31 states as of Nov. 13, 2026; see docs/reference/market-and-integration-context.md).
 *
 * IMPORTANT LEGAL DISTINCTION:
 *  - An advance election is step 1 of 2 under Temp. Treas. Reg. §1.25F-5T(c)(3)(ii)(B).
 *  - A state's 2027 participation is perfected only once the state submits its State SGO list on or before Feb. 15, 2027.
 */
import { stateName, type UsStateCode } from "./states";

export const PARTICIPATING_STATES_2027_AS_OF = "2026-11-13";

export const PARTICIPATING_STATES_2027: readonly UsStateCode[] = Object.freeze([
  "AL",
  "AK",
  "AR",
  "CO",
  "FL",
  "GA",
  "ID",
  "IN",
  "IA",
  "KS",
  "KY",
  "LA",
  "MS",
  "MO",
  "MT",
  "NE",
  "NV",
  "NH",
  "NM",
  "NC",
  "ND",
  "OH",
  "OK",
  "SC",
  "SD",
  "TN",
  "TX",
  "UT",
  "VA",
  "WV",
  "WY",
]);

const PARTICIPATING_SET: ReadonlySet<string> = new Set(PARTICIPATING_STATES_2027);

export interface StateParticipationInfo {
  code: UsStateCode;
  name: string;
  electedFor2027: boolean;
  status: "advance_election_2027" | "not_on_2027_list";
  note: string;
}

export function isParticipatingState2027(code: string | null | undefined): boolean {
  if (!code) return false;
  return PARTICIPATING_SET.has(code.trim().toUpperCase());
}

export function getStateParticipationInfo(code: UsStateCode): StateParticipationInfo {
  const elected = PARTICIPATING_SET.has(code);
  const name = stateName(code);
  return {
    code,
    name,
    electedFor2027: elected,
    status: elected ? "advance_election_2027" : "not_on_2027_list",
    note: elected
      ? `${name} filed a 2027 advance election (IRS list as of Nov. 13, 2026). State SGO list perfection is due on or before Feb. 15, 2027.`
      : `${name} is not on the IRS 2027 advance-election list as of Nov. 13, 2026.`,
  };
}

/**
 * Pure, instant USPS 5-digit ZIP -> 2-letter US state mapper for all 50 states + DC.
 * Covers standard domestic ranges with zero external network call.
 */
const ZIP_RANGES: ReadonlyArray<readonly [number, number, UsStateCode]> = [
  [1000, 2799, "MA"],
  [2800, 2999, "RI"],
  [3000, 3899, "NH"],
  [3900, 4999, "ME"],
  [5000, 5999, "VT"],
  [6000, 6999, "CT"],
  [7000, 8999, "NJ"],
  [10000, 14999, "NY"],
  [15000, 19699, "PA"],
  [19700, 19999, "DE"],
  [20000, 20099, "DC"],
  [20100, 20199, "VA"],
  [20200, 20599, "DC"],
  [20600, 21999, "MD"],
  [22000, 24699, "VA"],
  [24700, 26899, "WV"],
  [27000, 28999, "NC"],
  [29000, 29999, "SC"],
  [30000, 31999, "GA"],
  [32000, 34999, "FL"],
  [35000, 36999, "AL"],
  [37000, 38599, "TN"],
  [38600, 39799, "MS"],
  [39800, 39999, "GA"],
  [40000, 42799, "KY"],
  [43000, 45999, "OH"],
  [46000, 47999, "IN"],
  [48000, 49999, "MI"],
  [50000, 52899, "IA"],
  [53000, 54999, "WI"],
  [55000, 56799, "MN"],
  [57000, 57799, "SD"],
  [58000, 58899, "ND"],
  [59000, 59999, "MT"],
  [60000, 62999, "IL"],
  [63000, 65899, "MO"],
  [66000, 67999, "KS"],
  [68000, 69399, "NE"],
  [70000, 71499, "LA"],
  [71600, 72999, "AR"],
  [73000, 73199, "OK"],
  [73300, 73399, "TX"],
  [73400, 74999, "OK"],
  [75000, 79999, "TX"],
  [80000, 81699, "CO"],
  [82000, 83199, "WY"],
  [83200, 83899, "ID"],
  [84000, 84799, "UT"],
  [85000, 86599, "AZ"],
  [87000, 88499, "NM"],
  [88500, 88599, "TX"],
  [88900, 89899, "NV"],
  [90000, 96199, "CA"],
  [96700, 96899, "HI"],
  [97000, 97999, "OR"],
  [98000, 99499, "WA"],
  [99500, 99999, "AK"],
];

/** Resolves a 5-digit US ZIP code to its 2-letter US state code, or null if invalid/non-domestic. */
export function stateFromZip(zip: string | null | undefined): UsStateCode | null {
  if (!zip) return null;
  const clean = zip.trim().slice(0, 5);
  if (!/^\d{5}$/.test(clean)) return null;
  const num = Number(clean);
  for (const [lo, hi, code] of ZIP_RANGES) {
    if (num >= lo && num <= hi) return code;
  }
  return null;
}
