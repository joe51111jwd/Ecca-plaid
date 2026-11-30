import type { PurchaseRequestStatus, VerificationStatus } from "@/db/schema";

/**
 * The purchase-request state machine, in one place. Every status change goes through `canTransition` (applied by
 * internal.ts `applyTransition`); nothing writes `status` any other way.
 *
 *   draft ──▶ submitted ──▶ in_review ⇄ more_info
 *     │           │             │           │
 *     │           ├──▶ declined (household not income-eligible)
 *     │           │             ├──▶ approved ──▶ paid ──▶ closed      (payment states: the payment step)
 *     │           │             └──▶ declined (the SGO) ◀── more_info  │
 *     ├──▶ expired (stale draft)                 more_info ──▶ expired (unanswered)
 *     └──▶ canceled ◀── submitted, in_review, more_info   (the family, before approval; or a deletion request)
 *
 * approved ──▶ closed exists for an approval that ends without payment (the payment step decides when).
 * declined, canceled, expired and closed are final. Nothing moves backwards except in_review ⇄ more_info.
 */

export const REQUEST_STATUSES: readonly PurchaseRequestStatus[] = ["draft", "submitted", "in_review", "more_info", "approved", "declined", "canceled", "expired", "paid", "closed"];

const TRANSITIONS: Readonly<Record<PurchaseRequestStatus, readonly PurchaseRequestStatus[]>> = Object.freeze({
  draft: ["submitted", "canceled", "expired"],
  submitted: ["in_review", "declined", "canceled"],
  in_review: ["more_info", "approved", "declined", "canceled"],
  more_info: ["in_review", "declined", "canceled", "expired"],
  approved: ["paid", "closed"],
  paid: ["closed"],
  declined: [],
  canceled: [],
  expired: [],
  closed: [],
});

export function isRequestStatus(v: unknown): v is PurchaseRequestStatus {
  return typeof v === "string" && (REQUEST_STATUSES as readonly string[]).includes(v);
}

/** Is `from → to` a legal move? A status never "moves" to itself. */
export function canTransition(from: PurchaseRequestStatus, to: PurchaseRequestStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function allowedTransitions(from: PurchaseRequestStatus): readonly PurchaseRequestStatus[] {
  return TRANSITIONS[from];
}

export const FINAL_STATUSES: ReadonlySet<PurchaseRequestStatus> = new Set(["declined", "canceled", "expired", "closed"]);

export function isFinal(status: PurchaseRequestStatus): boolean {
  return FINAL_STATUSES.has(status);
}

/** The facts of a verification that decide where a submitted request goes. */
export interface RequestVerificationFacts {
  status: VerificationStatus;
  expiresAt: Date | null;
  studentMemberIds: readonly string[];
}

export type VerificationOutcome =
  /** Move to the SGO's queue. */
  | { action: "to_review" }
  /** The household did not meet the income requirement. */
  | { action: "decline_not_eligible" }
  /** Eligible, but the verification does not list this request's student: the family must fix it. */
  | { action: "student_not_covered" }
  /** Wait (pending, needs a person) or nothing usable (expired, canceled): the family may attach another. */
  | { action: "wait"; usable: boolean };

/**
 * Where a SUBMITTED request goes given its verification. Pure, so the mapping can be tested on its own:
 *   eligible and unexpired, listing the student (or listing no students) → in_review;
 *   eligible but the student is not listed → stays submitted, flagged;
 *   ineligible → declined with reason not_eligible;
 *   pending, needs_review → stays submitted;
 *   expired, canceled, or eligible but past its expiry → stays submitted, not usable (attach another).
 */
export function outcomeForVerification(v: RequestVerificationFacts, studentMemberId: string, at: Date): VerificationOutcome {
  switch (v.status) {
    case "eligible": {
      if (v.expiresAt !== null && v.expiresAt.getTime() <= at.getTime()) return { action: "wait", usable: false };
      if (v.studentMemberIds.length > 0 && !v.studentMemberIds.includes(studentMemberId)) return { action: "student_not_covered" };
      return { action: "to_review" };
    }
    case "ineligible":
      return { action: "decline_not_eligible" };
    case "pending":
    case "needs_review":
      return { action: "wait", usable: true };
    case "expired":
    case "canceled":
      return { action: "wait", usable: false };
  }
}

/** Is a verification one a request can still rely on (decided eligible and unexpired, or still in progress)? */
export function verificationUsable(v: Pick<RequestVerificationFacts, "status" | "expiresAt">, at: Date): boolean {
  if (v.status === "pending" || v.status === "needs_review") return true;
  return v.status === "eligible" && (v.expiresAt === null || v.expiresAt.getTime() > at.getTime());
}
