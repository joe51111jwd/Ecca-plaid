import { bigint, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, pk, updatedAt } from "./_shared";

/** Allowance categories a Stipend customer can run. */
export type StipendAllowance = "home_office" | "learning" | "wellness" | "travel" | "meals" | "equipment";

/** Company size bands offered on the Stipend signup form. */
export type StipendTeamSize = "1-10" | "11-50" | "51-200" | "201-1000" | "1000+";

/**
 * Sign-ups from the Stipend site (/stipend/signup). One row per work email: signing up again with the same
 * address updates the row instead of creating a second account request.
 */
export const stipendSignups = pgTable(
  "stipend_signups",
  {
    id: pk(),
    /** Lower-cased work email. */
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    company: text("company").notNull(),
    teamSize: text("team_size").$type<StipendTeamSize>().notNull(),
    country: text("country").notNull(),
    allowances: jsonb("allowances").$type<StipendAllowance[]>().notNull().default([]),
    /** Planned monthly allowance per person, in cents. */
    monthlyPerPersonCents: bigint("monthly_per_person_cents", { mode: "number" }).notNull(),
    /** Where the person came from (utm_source or a referring page), if known. */
    source: text("source"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("stipend_signups_email_uq").on(t.email)],
);
