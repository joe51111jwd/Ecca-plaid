import { describe, expect, it } from "vitest";
import type { PurchaseRequestStatus } from "@/db/schema";
import { allowedTransitions, canTransition, FINAL_STATUSES, isFinal, isRequestStatus, outcomeForVerification, REQUEST_STATUSES, verificationUsable } from "./state";
import { FAMILY_CANCELABLE_STATUSES, OPEN_REQUEST_STATUSES } from "./policy";

/** The complete legal matrix. Every other pair must be refused. */
const LEGAL: ReadonlyArray<[PurchaseRequestStatus, PurchaseRequestStatus]> = [
  ["draft", "submitted"],
  ["draft", "canceled"],
  ["draft", "expired"],
  ["submitted", "in_review"],
  ["submitted", "declined"],
  ["submitted", "canceled"],
  ["in_review", "more_info"],
  ["in_review", "approved"],
  ["in_review", "declined"],
  ["in_review", "canceled"],
  ["more_info", "in_review"],
  ["more_info", "declined"],
  ["more_info", "canceled"],
  ["more_info", "expired"],
  ["approved", "paid"],
  ["approved", "closed"],
  ["paid", "closed"],
];

describe("request state machine", () => {
  it("allows exactly the legal moves (every one of the 100 pairs checked)", () => {
    const legal = new Set(LEGAL.map(([a, b]) => `${a}>${b}`));
    let checked = 0;
    for (const from of REQUEST_STATUSES) {
      for (const to of REQUEST_STATUSES) {
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(legal.has(`${from}>${to}`));
        checked++;
      }
    }
    expect(checked).toBe(100);
  });

  it("never moves a status to itself and never leaves a final status", () => {
    for (const s of REQUEST_STATUSES) expect(canTransition(s, s)).toBe(false);
    for (const s of FINAL_STATUSES) {
      expect(allowedTransitions(s)).toEqual([]);
      expect(isFinal(s)).toBe(true);
    }
    expect([...FINAL_STATUSES].sort()).toEqual(["canceled", "closed", "declined", "expired"]);
  });

  it("only the family's statuses before approval can become canceled, and an approved request cannot be canceled", () => {
    for (const s of REQUEST_STATUSES) expect(canTransition(s, "canceled"), s).toBe(FAMILY_CANCELABLE_STATUSES.includes(s));
    expect(canTransition("approved", "canceled")).toBe(false);
  });

  it("every status a household deletion closes may legally become canceled (households/privacy.ts writes it directly)", () => {
    for (const s of OPEN_REQUEST_STATUSES) expect(canTransition(s, "canceled"), s).toBe(true);
  });

  it("approval is reachable only from in_review, and in_review only from submitted or an answered question", () => {
    for (const s of REQUEST_STATUSES) expect(canTransition(s, "approved"), s).toBe(s === "in_review");
    for (const s of REQUEST_STATUSES) expect(canTransition(s, "in_review"), s).toBe(s === "submitted" || s === "more_info");
  });

  it("recognizes its statuses", () => {
    expect(isRequestStatus("in_review")).toBe(true);
    expect(isRequestStatus("approved ")).toBe(false);
    expect(isRequestStatus(null)).toBe(false);
  });
});

describe("outcomeForVerification", () => {
  const at = new Date("2026-11-30T16:00:00Z");
  const later = new Date("2027-06-30T00:00:00Z");
  const student = "hm_student";

  it("eligible and unexpired, listing the student (or no students), goes to review", () => {
    expect(outcomeForVerification({ status: "eligible", expiresAt: later, studentMemberIds: [student] }, student, at)).toEqual({ action: "to_review" });
    expect(outcomeForVerification({ status: "eligible", expiresAt: later, studentMemberIds: [] }, student, at)).toEqual({ action: "to_review" });
    expect(outcomeForVerification({ status: "eligible", expiresAt: null, studentMemberIds: [student] }, student, at)).toEqual({ action: "to_review" });
  });

  it("eligible but not listing the student is flagged, not queued", () => {
    expect(outcomeForVerification({ status: "eligible", expiresAt: later, studentMemberIds: ["hm_other"] }, student, at)).toEqual({ action: "student_not_covered" });
  });

  it("eligible but past its expiry (the instant itself counts as passed) waits and is not usable", () => {
    expect(outcomeForVerification({ status: "eligible", expiresAt: at, studentMemberIds: [student] }, student, at)).toEqual({ action: "wait", usable: false });
  });

  it("ineligible declines as not eligible; pending and needs_review wait; expired and canceled wait unusable", () => {
    expect(outcomeForVerification({ status: "ineligible", expiresAt: later, studentMemberIds: [student] }, student, at)).toEqual({ action: "decline_not_eligible" });
    expect(outcomeForVerification({ status: "pending", expiresAt: null, studentMemberIds: [] }, student, at)).toEqual({ action: "wait", usable: true });
    expect(outcomeForVerification({ status: "needs_review", expiresAt: null, studentMemberIds: [] }, student, at)).toEqual({ action: "wait", usable: true });
    expect(outcomeForVerification({ status: "expired", expiresAt: null, studentMemberIds: [] }, student, at)).toEqual({ action: "wait", usable: false });
    expect(outcomeForVerification({ status: "canceled", expiresAt: null, studentMemberIds: [] }, student, at)).toEqual({ action: "wait", usable: false });
  });

  it("verificationUsable matches", () => {
    expect(verificationUsable({ status: "pending", expiresAt: null }, at)).toBe(true);
    expect(verificationUsable({ status: "needs_review", expiresAt: null }, at)).toBe(true);
    expect(verificationUsable({ status: "eligible", expiresAt: later }, at)).toBe(true);
    expect(verificationUsable({ status: "eligible", expiresAt: at }, at)).toBe(false);
    expect(verificationUsable({ status: "ineligible", expiresAt: later }, at)).toBe(false);
    expect(verificationUsable({ status: "expired", expiresAt: null }, at)).toBe(false);
    expect(verificationUsable({ status: "canceled", expiresAt: null }, at)).toBe(false);
  });
});
