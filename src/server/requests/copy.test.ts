/**
 * What the family is told for each status: a closed request says why it closed (paid, or the approval withdrawn), and
 * no status text promises a scholarship or asks the family to pay. SYNTHETIC organization name.
 */
import { describe, expect, it } from "vitest";
import { REQUEST_STATUSES } from "./state";
import { familyStatusText, type StatusTextContext } from "./copy";

const ctx: StatusTextContext = { orgName: "Synthetic Fund", declineCode: null, approvedAmountCents: 48_000, studentNotCovered: false, needsIncomeCheck: false };

describe("familyStatusText", () => {
  it("says a completed request was paid, and a withdrawn approval that nothing was paid", () => {
    expect(familyStatusText("closed", { ...ctx, closeReason: "completed" })).toEqual({
      en: "Paid. Synthetic Fund recorded the payment, and nothing more is needed from you.",
      es: "Pagada. Synthetic Fund registró el pago y no se necesita nada más de usted.",
    });
    expect(familyStatusText("closed", { ...ctx, closeReason: "approval_withdrawn" }).en).toBe("Closed: Synthetic Fund withdrew its approval before any payment.");
  });

  it("never promises a scholarship or asks the family to pay, in either language", () => {
    for (const status of REQUEST_STATUSES) {
      for (const closeReason of ["completed", "approval_withdrawn", null] as const) {
        const text = familyStatusText(status, { ...ctx, closeReason });
        expect(text.en, status).not.toMatch(/you (will|are going to) (get|receive) a scholarship|guarantee|you (owe|must pay)/i);
        expect(text.es, status).not.toMatch(/garantiza|usted debe pagar/i);
        expect(text.en.length).toBeGreaterThan(0);
        expect(text.es.length).toBeGreaterThan(0);
      }
    }
  });
});
