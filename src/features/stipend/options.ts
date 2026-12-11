import type { StipendAllowance, StipendTeamSize } from "@/db/schema/stipend";

/** Choices on the Stipend signup form. Safe to import from client components (no server code). */

export type { StipendAllowance, StipendTeamSize };

export const STIPEND_ALLOWANCES: { value: StipendAllowance; label: string; hint: string }[] = [
  { value: "home_office", label: "Home office", hint: "Desks, chairs, internet" },
  { value: "learning", label: "Learning", hint: "Courses, books, events" },
  { value: "wellness", label: "Wellness", hint: "Gym, therapy, sleep" },
  { value: "travel", label: "Travel", hint: "Offsites, commuting" },
  { value: "meals", label: "Meals", hint: "Lunch, team dinners" },
  { value: "equipment", label: "Equipment", hint: "Laptops, phones, gear" },
];

export const STIPEND_TEAM_SIZES: StipendTeamSize[] = ["1-10", "11-50", "51-200", "201-1000", "1000+"];

export const STIPEND_COUNTRIES = ["United States", "Canada", "United Kingdom", "Ireland", "Germany", "France", "Netherlands", "Spain", "Australia", "Other"] as const;

/** Rough monthly total for the summary on the form: the middle of the team-size band times the per-person amount. */
export function estimateMonthlyTotal(teamSize: StipendTeamSize, perPersonDollars: number): number {
  const midpoint: Record<StipendTeamSize, number> = { "1-10": 6, "11-50": 30, "51-200": 120, "201-1000": 500, "1000+": 1500 };
  return midpoint[teamSize] * perPersonDollars;
}

/** Fields on the first step of the form; an error on any of them sends the person back to that step. */
export const STEP_ONE_FIELDS = ["email", "fullName", "company", "teamSize", "country"] as const;
