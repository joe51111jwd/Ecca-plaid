import { describe, expect, it } from "vitest";
import { canOpen, familyRequestHref, firstOpenStep, guardStep, isWizardStep, nextStep, previousStep, stepDone, stepHref, WIZARD_STEPS, type WizardFacts } from "./wizard";

const nothing: WizardFacts = { draftId: null, hasStudent: false, hasVendor: false, hasExpense: false, hasPriceDocument: false, hasVerification: false };
const pendingDone: WizardFacts = { ...nothing, hasStudent: true, hasVendor: true, hasExpense: true };
const draft: WizardFacts = { ...pendingDone, draftId: "req_1" };

describe("wizard step guards", () => {
  it("starts at step 1 and only step 1 opens", () => {
    expect(firstOpenStep(nothing)).toBe("who");
    expect(WIZARD_STEPS.filter((s) => canOpen(s, nothing))).toEqual(["who"]);
    expect(guardStep("send", nothing)).toEqual({ ok: false, redirectTo: "who" });
  });

  it("needs both the student and the vendor before the expense", () => {
    expect(canOpen("expense", { ...nothing, hasStudent: true })).toBe(false);
    expect(canOpen("expense", { ...nothing, hasVendor: true })).toBe(false);
    expect(canOpen("expense", { ...nothing, hasStudent: true, hasVendor: true })).toBe(true);
  });

  it("never opens draft steps without a saved draft, even if every fact claims to be done", () => {
    const forged: WizardFacts = { ...pendingDone, hasPriceDocument: true, hasVerification: true };
    for (const s of ["documents", "income", "send"] as const) {
      expect(canOpen(s, forged), s).toBe(false);
      expect(guardStep(s, forged)).toEqual({ ok: false, redirectTo: "organization" });
    }
    expect(canOpen("organization", pendingDone)).toBe(true);
  });

  it("moves through the draft steps in order: invoice, then income, then send", () => {
    expect(firstOpenStep(draft)).toBe("documents");
    expect(canOpen("income", draft)).toBe(false);
    expect(canOpen("income", { ...draft, hasPriceDocument: true })).toBe(true);
    expect(canOpen("send", { ...draft, hasPriceDocument: true })).toBe(false);
    expect(firstOpenStep({ ...draft, hasPriceDocument: true, hasVerification: true })).toBe("send");
    expect(guardStep("send", { ...draft, hasPriceDocument: true, hasVerification: true })).toEqual({ ok: true });
  });

  it("lets the family go back to any earlier step", () => {
    const all: WizardFacts = { ...draft, hasPriceDocument: true, hasVerification: true };
    for (const s of WIZARD_STEPS) expect(canOpen(s, all), s).toBe(true);
  });

  it("sends a family whose file was removed back to the invoice step", () => {
    expect(guardStep("send", { ...draft, hasVerification: true })).toEqual({ ok: false, redirectTo: "documents" });
  });

  it("never marks send done, and knows its neighbours", () => {
    expect(stepDone("send", { ...draft, hasPriceDocument: true, hasVerification: true })).toBe(false);
    expect(nextStep("who")).toBe("expense");
    expect(nextStep("send")).toBeNull();
    expect(previousStep("who")).toBeNull();
    expect(previousStep("documents")).toBe("organization");
    expect(isWizardStep("income")).toBe(true);
    expect(isWizardStep("../admin")).toBe(false);
  });

  it("builds paths for both phases, keeping Spanish and escaping ids", () => {
    expect(stepHref(null, "who")).toBe("/apply/new/who");
    expect(stepHref("req_1", "send", "es")).toBe("/apply/req_1/send?lang=es");
    expect(stepHref("a/b", "income", "en", { notice: "saved" })).toBe("/apply/a%2Fb/income?notice=saved");
    expect(familyRequestHref("req_1", "es", { notice: "sent" })).toBe("/family/requests/req_1?notice=sent&lang=es");
  });
});
