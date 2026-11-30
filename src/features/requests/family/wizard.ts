/**
 * The family's request wizard as a pure step model: which steps exist, which are done, which may be opened, and where
 * a step that may not be opened yet sends the family. Pages call `guardStep` and redirect; actions move to `nextStep`.
 *
 * The organization is fixed when the saved draft is created (the requests service requires it, with the category,
 * description and amount), and a file can only be attached to a saved draft. So steps 1 and 2 are held in a sealed
 * cookie until step 3 creates the draft, and the invoice is its own step right after the organization.
 */
import type { Locale } from "@/i18n";

export const WIZARD_STEPS = ["who", "expense", "organization", "documents", "income", "send"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

/** Steps that exist before the draft is saved (they live under /apply/new). */
export const PRE_DRAFT_STEPS: readonly WizardStep[] = ["who", "expense", "organization"];

export function isWizardStep(v: unknown): v is WizardStep {
  return typeof v === "string" && (WIZARD_STEPS as readonly string[]).includes(v);
}

export interface WizardFacts {
  /** The saved draft's id, or null while steps 1-2 are only on this device. */
  draftId: string | null;
  hasStudent: boolean;
  hasVendor: boolean;
  hasExpense: boolean;
  /** An invoice, quote or receipt is attached. */
  hasPriceDocument: boolean;
  /** An income check is linked and can still be used (eligible or in progress). */
  hasVerification: boolean;
}

/** Whether a step's own work is done. "send" is never done inside the wizard (sending leaves it). */
export function stepDone(step: WizardStep, f: WizardFacts): boolean {
  switch (step) {
    case "who":
      return f.hasStudent && f.hasVendor;
    case "expense":
      return f.hasExpense;
    case "organization":
      return f.draftId !== null;
    case "documents":
      return f.draftId !== null && f.hasPriceDocument;
    case "income":
      return f.draftId !== null && f.hasVerification;
    case "send":
      return false;
  }
}

/** The first step whose work is not done: where "continue" takes the family. */
export function firstOpenStep(f: WizardFacts): WizardStep {
  return WIZARD_STEPS.find((s) => !stepDone(s, f)) ?? "send";
}

/** A step may be opened when every step before it is done (steps after the draft also need the draft). */
export function canOpen(step: WizardStep, f: WizardFacts): boolean {
  if (!PRE_DRAFT_STEPS.includes(step) && f.draftId === null) return false;
  const index = WIZARD_STEPS.indexOf(step);
  return WIZARD_STEPS.slice(0, index).every((s) => stepDone(s, f));
}

export type StepGuard = { ok: true } | { ok: false; redirectTo: WizardStep };

export function guardStep(step: WizardStep, f: WizardFacts): StepGuard {
  return canOpen(step, f) ? { ok: true } : { ok: false, redirectTo: firstOpenStep(f) };
}

/** The step after `step`, or null after the last. */
export function nextStep(step: WizardStep): WizardStep | null {
  return WIZARD_STEPS[WIZARD_STEPS.indexOf(step) + 1] ?? null;
}

export function previousStep(step: WizardStep): WizardStep | null {
  const i = WIZARD_STEPS.indexOf(step);
  return i > 0 ? WIZARD_STEPS[i - 1]! : null;
}

export const APPLY_PATH = "/apply";

/** `/apply/new/{step}` before the draft exists, `/apply/{id}/{step}` after; Spanish keeps `?lang=es`. */
export function stepHref(draftId: string | null, step: WizardStep, locale: Locale = "en", query: Record<string, string> = {}): string {
  const base = draftId ? `${APPLY_PATH}/${encodeURIComponent(draftId)}/${step}` : `${APPLY_PATH}/new/${step}`;
  const sp = new URLSearchParams(query);
  if (locale === "es") sp.set("lang", "es");
  const s = sp.toString();
  return s ? `${base}?${s}` : base;
}

/** The family's own page of a sent request. */
export function familyRequestHref(id: string, locale: Locale = "en", query: Record<string, string> = {}): string {
  const sp = new URLSearchParams(query);
  if (locale === "es") sp.set("lang", "es");
  const s = sp.toString();
  return `/family/requests/${encodeURIComponent(id)}${s ? `?${s}` : ""}`;
}
