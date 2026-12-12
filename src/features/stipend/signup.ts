import { and, eq, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db/client";
import { newId } from "@/lib/ids";
import { STIPEND_FAMILIES, STIPEND_OFFERINGS, STIPEND_STATES, type StipendFamiliesBand, type StipendOffering } from "./options";

export const stipendSignupSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email address.")),
  fullName: z.string().trim().min(2, "Enter your full name.").max(120),
  company: z.string().trim().min(1, "Enter your company name.").max(160),
  website: z
    .string()
    .trim()
    .max(200)
    .transform((v) => (v && !/^https?:\/\//i.test(v) ? `https://${v}` : v))
    .pipe(z.union([z.literal(""), z.url({ protocol: /^https?$/, hostname: z.regexes.domain, error: "Enter your website, like example.com." })]))
    .transform((v) => v || undefined),
  offerings: z
    .array(z.enum(STIPEND_OFFERINGS.map((o) => o.value) as [StipendOffering, ...StipendOffering[]]))
    .min(1, "Pick at least one thing you sell.")
    .transform((a) => [...new Set(a)]),
  families: z.enum(STIPEND_FAMILIES as [StipendFamiliesBand, ...StipendFamiliesBand[]], { error: "Choose how many families you serve." }),
  state: z.enum(STIPEND_STATES, { error: "Choose a state." }),
  source: z.string().trim().max(200).optional(),
});

export type StipendSignupInput = z.input<typeof stipendSignupSchema>;
export type StipendSignup = z.output<typeof stipendSignupSchema>;

export type ParseResult = { ok: true; data: StipendSignup } | { ok: false; fieldErrors: Record<string, string> };

/** Reads the signup form. Every field error is returned at once, keyed by field name. */
export function parseStipendSignup(formData: FormData): ParseResult {
  const str = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const result = stipendSignupSchema.safeParse({
    email: str("email") ?? "",
    fullName: str("fullName") ?? "",
    company: str("company") ?? "",
    website: str("website") ?? "",
    offerings: formData.getAll("offerings").filter((v): v is string => typeof v === "string"),
    families: str("families") ?? "",
    state: str("state") ?? "",
    source: str("source") || undefined,
  });
  if (result.success) return { ok: true, data: result.data };
  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = String(issue.path[0] ?? "form");
    fieldErrors[key] ??= issue.message;
  }
  return { ok: false, fieldErrors };
}

/**
 * Saves a waitlist signup and returns the business's place in line. A second signup with the same email updates the
 * first, keeps its id and keeps its place.
 */
export async function saveStipendSignup(data: StipendSignup): Promise<{ id: string; created: boolean; position: number }> {
  const db = await getDb();
  const t = schema.stipendSignups;
  const id = newId("stipendSignup");
  const values = {
    email: data.email,
    fullName: data.fullName,
    company: data.company,
    website: data.website ?? null,
    offerings: data.offerings,
    families: data.families,
    state: data.state,
    source: data.source ?? null,
  };
  const [row] = await db
    .insert(t)
    .values({ id, ...values })
    .onConflictDoUpdate({ target: t.email, set: { ...values, updatedAt: sql`now()` } })
    .returning({ id: t.id, createdAt: t.createdAt });
  const [{ ahead }] = await db
    .select({ ahead: sql<number>`count(*)::int` })
    .from(t)
    .where(or(lt(t.createdAt, row.createdAt), and(eq(t.createdAt, row.createdAt), lt(t.id, row.id))));
  return { id: row.id, created: row.id === id, position: Number(ahead) + 1 };
}
