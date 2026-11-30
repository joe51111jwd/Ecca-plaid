/**
 * Pure duplicate-acknowledgement checks. Every id and amount is SYNTHETIC.
 */
import { describe, expect, it } from "vitest";
import { unacknowledgedDuplicates, type DuplicateSignals, type InternalDuplicate } from "./duplicates";

function within(requestId: string): InternalDuplicate {
  return { requestId, status: "in_review", amountCents: 1_000, approvedAmountCents: null, paidAmountCents: null, vendorReference: null, servicePeriodStart: null, servicePeriodEnd: null, submittedAt: null, reasons: ["same_amount_in_window"] };
}

function signals(withinIds: string[], other: number): DuplicateSignals {
  const w = withinIds.map(within);
  const o = Array.from({ length: other }, () => ({ status: "under_review" as const, amountCents: null }));
  return { withinSgo: w, otherSgos: o, codes: [...(w.length ? ["duplicate_within_sgo"] : []), ...(o.length ? ["duplicate_other_sgo"] : [])] };
}

describe("unacknowledgedDuplicates", () => {
  const ack = { codes: ["duplicate_within_sgo", "duplicate_other_sgo"], matches: { withinSgoRequestIds: ["pr_a"], otherSgoCount: 1 } };

  it("nothing is unresolved when the signals are the ones acknowledged (or fewer)", () => {
    expect(unacknowledgedDuplicates(signals(["pr_a"], 1), ack)).toEqual([]);
    expect(unacknowledgedDuplicates(signals([], 0), ack)).toEqual([]);
    expect(unacknowledgedDuplicates(signals([], 0), null)).toEqual([]);
  });

  it("a code never acknowledged is unresolved", () => {
    expect(unacknowledgedDuplicates(signals(["pr_a"], 0), null)).toEqual(["duplicate_within_sgo"]);
    expect(unacknowledgedDuplicates(signals([], 1), { codes: ["duplicate_within_sgo"], matches: { withinSgoRequestIds: ["pr_a"], otherSgoCount: 0 } })).toEqual(["duplicate_other_sgo"]);
  });

  it("a new match of an acknowledged kind is unresolved", () => {
    expect(unacknowledgedDuplicates(signals(["pr_a", "pr_b"], 1), ack)).toEqual(["duplicate_within_sgo"]);
    expect(unacknowledgedDuplicates(signals(["pr_b"], 1), ack)).toEqual(["duplicate_within_sgo"]);
    expect(unacknowledgedDuplicates(signals(["pr_a"], 2), ack)).toEqual(["duplicate_other_sgo"]);
  });

  it("an acknowledgement recorded without match details compares codes only", () => {
    expect(unacknowledgedDuplicates(signals(["pr_a", "pr_b"], 3), { codes: ["duplicate_within_sgo", "duplicate_other_sgo"] })).toEqual([]);
  });
});
