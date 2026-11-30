import { describe, expect, it } from "vitest";
import type { SgoRequestCounts } from "@/server/disbursements";
import type { AttentionItem } from "@/features/sgo/home";
import { requestFeePreviews } from "./fees";
import { mergeAttention, requestAttentionItems } from "./home";

const ZERO: SgoRequestCounts = { awaitingIncomeCheck: 0, waitingForDecision: 0, waitingOnFamily: 0, approvedNotPaid: 0, waitingForVendor: 0, paymentsInFlight: 0, receiptsToReview: 0, receiptsDue: 0, receiptsOverdue: 0, refundsDue: 0, refundsDueCents: 0, vendorDisputes: 0 };

describe("requestAttentionItems", () => {
  it("says nothing when nothing waits on the organization", () => {
    expect(requestAttentionItems(ZERO)).toEqual([]);
    // Waiting on the family, the vendor or the income check is not the organization's work.
    expect(requestAttentionItems({ ...ZERO, awaitingIncomeCheck: 3, waitingOnFamily: 2, waitingForVendor: 4, paymentsInFlight: 1, receiptsDue: 5 })).toEqual([]);
  });

  it("lists the organization's work, most urgent first, pointing at the right tab", () => {
    const items = requestAttentionItems({ ...ZERO, waitingForDecision: 1, approvedNotPaid: 2, receiptsToReview: 1, receiptsOverdue: 3, refundsDue: 1, refundsDueCents: 12_345, vendorDisputes: 1 });
    expect(items.map((i) => [i.key, i.tone])).toEqual([
      ["requests_disputes", "danger"],
      ["requests_receipts_overdue", "danger"],
      ["requests_decide", "warning"],
      ["requests_receipts_review", "warning"],
      ["requests_refunds", "warning"],
      ["requests_to_pay", "info"],
    ]);
    expect(items.find((i) => i.key === "requests_decide")).toMatchObject({ title: "1 purchase request needs a decision", href: "/sgo/requests" });
    expect(items.find((i) => i.key === "requests_receipts_overdue")).toMatchObject({ title: "3 receipts are overdue", href: "/sgo/requests?tab=receipts_due" });
    expect(items.find((i) => i.key === "requests_refunds")!.title).toBe("$123.45 to come back on 1 request");
    expect(items.find((i) => i.key === "requests_to_pay")).toMatchObject({ title: "2 approved requests to pay", href: "/sgo/requests?tab=to_pay" });
    for (const i of items) expect(`${i.title} ${i.body}`).not.toMatch(/scholarship/i);
  });
});

describe("mergeAttention", () => {
  const item = (key: string, tone: AttentionItem["tone"]): AttentionItem => ({ key, tone, title: key, body: "", href: "/sgo", actionLabel: "Open" });
  it("keeps urgency first and each list's order within a tone", () => {
    const merged = mergeAttention([item("a", "warning"), item("b", "info")], [item("c", "danger"), item("d", "warning")]);
    expect(merged.map((i) => i.key)).toEqual(["c", "a", "d", "b"]);
    expect(mergeAttention([], [])).toEqual([]);
  });
});

describe("requestFeePreviews", () => {
  it("never charges the family and never reduces the standard payout", () => {
    for (const active of ["none", "sgo_invoiced", "vendor_instant_payout"] as const) {
      for (const p of requestFeePreviews({ active, sgoFeeBps: 250, vendorInstantPayoutBps: 125 })) {
        expect(p.lines.familyCents).toBe(0);
        expect(p.lines.vendorReceivesStandardCents).toBe(100_000);
      }
    }
  });

  it("shows who would pay what under each structure, marking the one in effect", () => {
    const [none, sgo, instant] = requestFeePreviews({ active: "sgo_invoiced", sgoFeeBps: 250, vendorInstantPayoutBps: 125 });
    expect(none).toMatchObject({ isActive: false, rateMissing: false, lines: { sgoInvoicedCents: 0, vendorFeeIfInstantCents: 0 } });
    expect(sgo).toMatchObject({ isActive: true, rateBps: 250, lines: { sgoInvoicedCents: 2_500, vendorReceivesInstantCents: 100_000 } });
    expect(instant).toMatchObject({ isActive: false, rateBps: 125, lines: { vendorFeeIfInstantCents: 1_250, vendorReceivesInstantCents: 98_750, sgoInvoicedCents: 0 } });
    expect(sgo!.whoPays).toContain("administrative funds");
  });

  it("flags a structure without a rate and rounds half up on odd amounts", () => {
    const previews = requestFeePreviews({ active: "none", sgoFeeBps: 0, vendorInstantPayoutBps: 0 });
    expect(previews.map((p) => p.rateMissing)).toEqual([false, true, true]);
    expect(requestFeePreviews({ active: "none", sgoFeeBps: 125, vendorInstantPayoutBps: 0 }, 101)[1]!.lines.sgoInvoicedCents).toBe(1);
  });
});
