import { jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, pk, updatedAt } from "./_shared";

/** What an education business sells that a family could pay for with an ECCA scholarship. */
export type StipendOffering = "tuition" | "tutoring" | "online" | "curriculum" | "therapy" | "testing";

/** How many families a business serves in a year, as offered on the waitlist form. */
export type StipendFamiliesBand = "1-50" | "51-250" | "251-1000" | "1001-5000" | "5000+";

/**
 * Businesses on the Stipend waitlist (/stipend/signup). One row per work email: joining again with the same
 * address updates the row and keeps its place in line.
 */
export const stipendSignups = pgTable(
  "stipend_signups",
  {
    id: pk(),
    /** Lower-cased work email. */
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    company: text("company").notNull(),
    /** The business's website, as typed (scheme added when missing). */
    website: text("website"),
    offerings: jsonb("offerings").$type<StipendOffering[]>().notNull().default([]),
    families: text("families").$type<StipendFamiliesBand>().notNull(),
    /** US state (or "Nationwide") the business mostly serves. */
    state: text("state").notNull(),
    /** Where the person came from (utm_source or a referring page), if known. */
    source: text("source"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("stipend_signups_email_uq").on(t.email)],
);
