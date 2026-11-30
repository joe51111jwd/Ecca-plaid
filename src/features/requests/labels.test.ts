import { describe, expect, it } from "vitest";
import { PAYMENT_ROUTES, REQUEST_CATEGORIES } from "@/db/schema";
import { REQUEST_STATUSES } from "@/server/requests";
import { ageDays, ageLabel, CATEGORY_SHORT, isQueueTab, periodLabel, QUEUE_EMPTY, QUEUE_TABS, queueFlags, REQUEST_STATUS, requestEventActor, requestEventLabel, ROUTE_LABEL, ROUTE_SHORT, type QueueFlagFacts } from "./labels";

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
const base: QueueFlagFacts = { vendorKind: "tutoring", vendorPlatformStatus: "verified", vendorApproval: "pre_approved", category: "academic_tutoring", duplicateCodes: [], receiptOverdue: false, receiptsToReview: 0, refundDueCents: 0, vendorDisputed: false };

describe("queueFlags", () => {
  it("is empty for a checked, pre-approved vendor and a named category", () => {
    expect(queueFlags(base, usd)).toEqual([]);
  });

  it("flags a new vendor only while nobody has decided about it", () => {
    expect(queueFlags({ ...base, vendorPlatformStatus: "new", vendorApproval: null }, usd).map((f) => f.label)).toEqual(["New vendor"]);
    expect(queueFlags({ ...base, vendorPlatformStatus: "new", vendorApproval: "pre_approved" }, usd)).toEqual([]);
  });

  it("says a camp or program is not settled in the proposed rules, and so is the other category", () => {
    expect(queueFlags({ ...base, vendorKind: "program" }, usd).map((f) => f.label)).toEqual(["Camp or program: not settled in the proposed rules"]);
    expect(queueFlags({ ...base, category: "other" }, usd).map((f) => f.label)).toEqual(["Other expense: not settled in the proposed rules"]);
    // A program with the other category says it once.
    expect(queueFlags({ ...base, vendorKind: "program", category: "other" }, usd)).toHaveLength(1);
  });

  it("orders the serious flags first and words duplicates by where they were found", () => {
    const flags = queueFlags(
      { ...base, vendorPlatformStatus: "new", vendorApproval: "blocked", duplicateCodes: ["duplicate_other_sgo"], receiptOverdue: true, refundDueCents: 12_345, vendorDisputed: true, vendorKind: "program" },
      usd,
    );
    expect(flags.map((f) => f.key)).toEqual(["vendor_blocked", "vendor_disputed", "receipt_overdue", "duplicate", "refund_due", "not_settled_program"]);
    expect(queueFlags({ ...base, receiptsToReview: 1 }, usd).map((f) => f.label)).toEqual(["Receipt to review"]);
    expect(queueFlags({ ...base, receiptsToReview: 3 }, usd).map((f) => f.label)).toEqual(["3 receipts to review"]);
    expect(flags.find((f) => f.key === "refund_due")!.label).toBe("Return due $123.45");
    expect(flags.find((f) => f.key === "duplicate")!.detail).toContain("at another organization");
    expect(queueFlags({ ...base, duplicateCodes: ["duplicate_within_sgo", "duplicate_other_sgo"] }, usd)[0]!.detail).toContain("here and at another organization");
    expect(queueFlags({ ...base, duplicateCodes: ["duplicate_within_sgo"] }, usd)[0]!.detail).toContain("in your organization");
  });

  it("every flag is one short line", () => {
    const all = queueFlags({ ...base, vendorPlatformStatus: "blocked", vendorApproval: null, duplicateCodes: ["duplicate_within_sgo"], receiptOverdue: true, receiptsToReview: 12, refundDueCents: 1, vendorDisputed: true, vendorKind: "program" }, usd);
    for (const f of all) expect(f.label.length).toBeLessThanOrEqual(55);
  });
});

describe("labels cover every value", () => {
  it("has a status, route and category label for every schema value", () => {
    for (const s of REQUEST_STATUSES) expect(REQUEST_STATUS[s].label).toBeTruthy();
    for (const r of PAYMENT_ROUTES) {
      expect(ROUTE_LABEL[r]).toBeTruthy();
      expect(ROUTE_SHORT[r]).toBeTruthy();
    }
    for (const c of REQUEST_CATEGORIES) expect(CATEGORY_SHORT[c]).toBeTruthy();
    for (const t of QUEUE_TABS) expect(QUEUE_EMPTY[t.queue].title).toBeTruthy();
  });

  it("never calls a status or route a scholarship or an award", () => {
    const words = [...Object.values(REQUEST_STATUS).map((s) => s.label), ...Object.values(ROUTE_LABEL), ...QUEUE_TABS.map((t) => t.label)].join(" ");
    expect(words).not.toMatch(/scholarship|award|qualified digital wallet/i);
  });

  it("recognizes the tabs and nothing else", () => {
    expect(isQueueTab("to_pay")).toBe(true);
    expect(isQueueTab("all")).toBe(false);
    expect(isQueueTab("approved")).toBe(false);
    expect(isQueueTab(undefined)).toBe(false);
    expect(QUEUE_TABS.map((t) => t.label).slice(0, 7)).toEqual(["Needs a decision", "More info asked", "Approved (to pay)", "Waiting for the vendor", "Receipts due", "Closed", "Declined"]);
  });
});

describe("ages and periods", () => {
  const at = new Date("2026-11-30T16:00:00Z");
  it("counts whole days and never goes negative", () => {
    expect(ageLabel(new Date("2026-11-30T01:00:00Z"), at)).toBe("Today");
    expect(ageLabel(new Date("2026-11-29T15:59:00Z"), at)).toBe("1 day");
    expect(ageLabel(new Date("2026-11-18T16:00:00Z"), at)).toBe("12 days");
    expect(ageLabel(new Date("2026-12-05T00:00:00Z"), at)).toBe("Today");
    expect(ageLabel(null, at)).toBe("—");
    expect(ageDays(null, at)).toBeNull();
    expect(ageDays(new Date("2026-11-27T16:00:00Z"), at)).toBe(3);
  });

  it("writes a service period on one short line", () => {
    expect(periodLabel("2027-01-11", "2027-05-21")).toBe("Jan 11 – May 21, 2027");
    expect(periodLabel("2026-12-01", "2027-01-05")).toBe("Dec 1, 2026 – Jan 5, 2027");
    expect(periodLabel("2027-01-11", null)).toBe("Jan 11, 2027");
    expect(periodLabel("2027-01-11", "2027-01-11")).toBe("Jan 11, 2027");
    expect(periodLabel(null, "2027-02-01")).toBe("Until Feb 1, 2027");
    expect(periodLabel(null, null)).toBeNull();
    expect(periodLabel("2027-13-01", "nonsense")).toBeNull();
  });
});

describe("timeline words", () => {
  it("names known events and keeps unknown ones readable", () => {
    expect(requestEventLabel("status.approved")).toBe("Approved");
    expect(requestEventLabel("payment.card_revealed")).toBe("Card number shown to a staff member");
    expect(requestEventLabel("something_new.happened")).toBe("Something new happened");
  });

  it("names who did it without exposing ids", () => {
    const names = new Map([["usr_1", "Pat Reviewer"]]);
    expect(requestEventActor("user", "usr_1", names)).toBe("Pat Reviewer");
    expect(requestEventActor("user", "usr_gone", names)).toBe("A staff member");
    expect(requestEventActor("family", "usr_family", names)).toBe("The family");
    expect(requestEventActor("vendor", "vpl_1", names)).toBe("The vendor (payment link)");
    expect(requestEventActor("system", null, names)).toBe("Automatic");
    expect(requestEventActor("weird", null, names)).toBe("Someone");
  });
});
