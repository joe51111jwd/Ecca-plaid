import type { RequestRow } from "./internal";

/** Pure money arithmetic of a request's payment, receipts and returns. All amounts are integer cents. */

/** Money paid above the accepted receipts, once a receipt was accepted; before that nothing is known to be excess. Pure. */
export function excessFor(paidCents: number | null, acceptedReceiptCents: number): number {
  if (paidCents === null || acceptedReceiptCents <= 0) return 0;
  return Math.max(0, paidCents - acceptedReceiptCents);
}

/** What must still come back to the SGO. Pure. */
export function refundDueCents(r: Pick<RequestRow, "excessCents" | "excessReturnedCents">): number {
  return Math.max(0, r.excessCents - r.excessReturnedCents);
}

/** A paid request is complete when any required receipt was accepted and nothing is left to return. Pure. */
export function isPaymentComplete(r: Pick<RequestRow, "status" | "receiptRequired" | "receiptAcceptedCents" | "excessCents" | "excessReturnedCents">): boolean {
  return r.status === "paid" && (!r.receiptRequired || r.receiptAcceptedCents > 0) && refundDueCents(r) === 0;
}

/** Does the request still wait for a receipt (required, none accepted)? Pure. */
export function receiptOutstanding(r: Pick<RequestRow, "status" | "receiptRequired" | "receiptAcceptedCents">): boolean {
  return (r.status === "approved" || r.status === "paid") && r.receiptRequired && r.receiptAcceptedCents === 0;
}

