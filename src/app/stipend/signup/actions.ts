"use server";

import { parseStipendSignup, saveStipendSignup } from "@/features/stipend/signup";
import type { StipendSignupState } from "./state";

/** Adds a business to the Stipend waitlist (or updates its entry) from the waitlist form. */
export async function stipendSignupAction(previous: StipendSignupState, formData: FormData): Promise<StipendSignupState> {
  const attempt = previous.attempt + 1;
  const values: Record<string, string | string[]> = {};
  for (const key of ["email", "fullName", "company", "teamSize", "country", "monthlyPerPerson", "source"]) {
    const v = formData.get(key);
    if (typeof v === "string") values[key] = v;
  }
  values.allowances = formData.getAll("allowances").filter((v): v is string => typeof v === "string");

  const parsed = parseStipendSignup(formData);
  if (!parsed.ok) return { status: "error", attempt, fieldErrors: parsed.fieldErrors, values };

  let position: number;
  try {
    ({ position } = await saveStipendSignup(parsed.data));
  } catch (e) {
    console.error("stipend signup failed", e);
    return { status: "error", attempt, fieldErrors: { form: "Something went wrong saving your details. Please try again." }, values };
  }
  const d = parsed.data;
  return {
    status: "done",
    attempt,
    position,
    summary: { fullName: d.fullName, email: d.email, company: d.company, teamSize: d.teamSize, allowances: d.allowances, monthlyPerPerson: d.monthlyPerPerson },
  };
}
