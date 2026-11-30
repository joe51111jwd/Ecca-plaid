import { centsToUsdString } from "@/server/handoffs";
import type { RequestRow } from "./internal";
import { refundDueCents } from "./amounts";

/**
 * The `data` of request.* webhook events sent to the SGO. Identifiers, amounts, status and route only: no names, no
 * description, no documents (staff read those in the dashboard, where every read is audited).
 */
export interface RequestWebhookPayload {
  id: string;
  object: "purchase_request";
  livemode: boolean;
  status: string;
  category: string;
  amount_usd: string;
  approved_amount_usd: string | null;
  paid_amount_usd: string | null;
  refund_due_usd: string;
  route: string | null;
  verification_id: string | null;
  award_id: string | null;
  vendor_id: string;
  decline_code: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  paid_at: string | null;
  closed_at: string | null;
}

export function toRequestWebhookPayload(r: RequestRow): RequestWebhookPayload {
  return {
    id: r.id,
    object: "purchase_request",
    livemode: r.mode === "live",
    status: r.status,
    category: r.category,
    amount_usd: centsToUsdString(r.amountCents),
    approved_amount_usd: r.approvedAmountCents !== null ? centsToUsdString(r.approvedAmountCents) : null,
    paid_amount_usd: r.paidAmountCents !== null ? centsToUsdString(r.paidAmountCents) : null,
    refund_due_usd: centsToUsdString(refundDueCents(r)),
    route: r.route,
    verification_id: r.verificationId,
    award_id: r.awardId,
    vendor_id: r.vendorId,
    decline_code: r.declineCode,
    submitted_at: r.submittedAt?.toISOString() ?? null,
    decided_at: r.decidedAt?.toISOString() ?? null,
    paid_at: r.paidAt?.toISOString() ?? null,
    closed_at: r.closedAt?.toISOString() ?? null,
  };
}

/**
 * A purchase request for the SGO's API: compact, ids and amounts. No documents, no description, no names of the
 * family or student, and nothing about income (the verification id is the link to that, behind its own audited
 * endpoint).
 */
export interface ApiPurchaseRequest {
  id: string;
  object: "purchase_request";
  livemode: boolean;
  status: string;
  category: string;
  amount_usd: string;
  approved_amount_usd: string | null;
  paid_amount_usd: string | null;
  route: string | null;
  vendor: { id: string; name: string | null; website_host: string | null };
  student_member_id: string;
  verification_id: string | null;
  award_id: string | null;
  vendor_reference: string | null;
  service_period: { start: string | null; end: string | null };
  receipt: { required: boolean; due_at: string | null; accepted_usd: string; overdue: boolean };
  refund_due_usd: string;
  refunded_usd: string;
  decline_code: string | null;
  created_at: string;
  submitted_at: string | null;
  decided_at: string | null;
  paid_at: string | null;
  closed_at: string | null;
}

export function toApiRequest(r: RequestRow, vendor: { name: string; websiteHost: string | null } | null, at: Date): ApiPurchaseRequest {
  const outstanding = (r.status === "approved" || r.status === "paid") && r.receiptRequired && r.receiptAcceptedCents === 0;
  return {
    id: r.id,
    object: "purchase_request",
    livemode: r.mode === "live",
    status: r.status,
    category: r.category,
    amount_usd: centsToUsdString(r.amountCents),
    approved_amount_usd: r.approvedAmountCents !== null ? centsToUsdString(r.approvedAmountCents) : null,
    paid_amount_usd: r.paidAmountCents !== null ? centsToUsdString(r.paidAmountCents) : null,
    route: r.route,
    vendor: { id: r.vendorId, name: vendor?.name ?? null, website_host: vendor?.websiteHost ?? null },
    student_member_id: r.studentMemberId,
    verification_id: r.verificationId,
    award_id: r.awardId,
    vendor_reference: r.vendorReference,
    service_period: { start: r.servicePeriodStart, end: r.servicePeriodEnd },
    receipt: { required: r.receiptRequired, due_at: r.receiptDueAt?.toISOString() ?? null, accepted_usd: centsToUsdString(r.receiptAcceptedCents), overdue: outstanding && r.receiptDueAt !== null && r.receiptDueAt.getTime() <= at.getTime() },
    refund_due_usd: centsToUsdString(refundDueCents(r)),
    refunded_usd: centsToUsdString(r.excessReturnedCents),
    decline_code: r.declineCode,
    created_at: r.createdAt.toISOString(),
    submitted_at: r.submittedAt?.toISOString() ?? null,
    decided_at: r.decidedAt?.toISOString() ?? null,
    paid_at: r.paidAt?.toISOString() ?? null,
    closed_at: r.closedAt?.toISOString() ?? null,
  };
}
