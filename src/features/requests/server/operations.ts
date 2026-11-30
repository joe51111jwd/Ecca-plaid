import type { MemberRole } from "@/db/schema";
import { actionError, type ActionResult } from "@/lib/errors";
import {
  CARD_REVEAL_ROLE,
  cancelDisbursement,
  issueCard,
  PAYMENT_ROLE,
  recordExternalPayment,
  revealCard,
  sendVendorPayLink,
  simulateCapture,
  simulatePayoutSettle,
  withdrawApproval,
} from "@/server/disbursements";
import {
  acceptReceipt,
  approveRequest,
  declineRequest,
  recordRefund,
  rejectReceipt,
  REQUEST_DECIDER_ROLE,
  requestMoreInfo,
  requireReceipt,
  submitReceiptForSgo,
  type RequestSgoActor,
} from "@/server/requests";
import { updateSgoRequestPolicy } from "@/server/sgos";
import { setVendorApproval, VENDOR_APPROVAL_ROLE } from "@/server/vendors";
import { assertActor } from "@/features/sgo/server/operations";
import { MANAGE_ROLE } from "@/features/sgo/policy";
import type { SgoActor, SgoNotice, SgoOperation } from "@/features/sgo/types";
import {
  acceptReceiptFromForm,
  APPROVE_FIELDS,
  approveFromForm,
  cancelPaymentFromForm,
  disbursementIdFromForm,
  issueCardFromForm,
  messageFromForm,
  payLinkFromForm,
  reasonFromForm,
  RECORD_FIELDS,
  recordPaymentFromForm,
  refundFromForm,
  rejectReceiptFromForm,
  requestIdFromForm,
  requestPolicyFromForm,
  sgoReceiptFromForm,
  simulateChargeFromForm,
  vendorApprovalFromForm,
  withFieldNames,
} from "../forms";
import { ROUTE_LABEL } from "../labels";
import { money } from "../view-model";

/**
 * The work of every purchase-request form on the SGO dashboard: read the form, call the owning service with the
 * actor's OWN organization and mode (never an id of an organization from the form), and word the outcome. Each
 * operation first re-checks the actor's membership and role against the database (assertActor); the services check
 * again. Run through runSgoAction by the server actions in src/app/sgo/requests/_actions.ts.
 */

const ok = (notice: SgoNotice): ActionResult<SgoNotice> => ({ ok: true, data: notice });

function operation(minRole: MemberRole, body: (actor: SgoActor, formData: FormData) => Promise<SgoNotice>): SgoOperation {
  return async (actor, formData) => {
    try {
      await assertActor(actor, minRole);
      return ok(await body(actor, formData));
    } catch (e) {
      return actionError(e);
    }
  };
}

/** The service actor for the dashboard's signed-in staff member, in the dashboard's mode. */
export function serviceActor(a: SgoActor): RequestSgoActor {
  return { userId: a.userId, mode: a.mode, request: a.request };
}

const sandboxNote = (a: SgoActor) => (a.mode === "test" ? " Simulated: no money moves." : "");

/* ------------------------------------------------------------------------------------------- decide */

export const approveOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const { requestId, ...input } = approveFromForm(formData);
  const row = await withFieldNames(approveRequest(actor.orgId, requestId, input, serviceActor(actor)), APPROVE_FIELDS);
  return {
    message: `Approved for ${money(row.approvedAmountCents ?? input.amountCents)}, to ${ROUTE_LABEL[input.route].toLowerCase()}. The award is recorded as your organization's decision; nothing is paid yet.`,
  };
});

export const moreInfoOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const { requestId, message } = messageFromForm(formData);
  await requestMoreInfo(actor.orgId, requestId, { message }, serviceActor(actor));
  return { message: "Question sent. The family was emailed and the request waits for their answer." };
});

export const declineOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const { requestId, reason } = reasonFromForm(formData);
  await declineRequest(actor.orgId, requestId, { reason }, serviceActor(actor));
  return { message: "Declined. The family was emailed your reason as written." };
});

/* ---------------------------------------------------------------------------------------------- pay */

export const sendPayLinkOp = operation(PAYMENT_ROLE, async (actor, formData) => {
  const { requestId, ...input } = payLinkFromForm(formData);
  const result = await withFieldNames(sendVendorPayLink(actor.orgId, requestId, input, serviceActor(actor)), { amountCents: "amount", sendTo: "sendTo" });
  return {
    message: `Payment link emailed to ${result.link.sentTo} for ${money(result.disbursement.amountCents)}. Nothing moves until the vendor accepts the terms.${sandboxNote(actor)}`,
  };
});

export const issueCardOp = operation(PAYMENT_ROLE, async (actor, formData) => {
  const { requestId, ...input } = issueCardFromForm(formData);
  const card = await withFieldNames(issueCard(actor.orgId, requestId, input, serviceActor(actor)), { amountCents: "amount" });
  return { message: `Single-use card issued, ending ${card.card?.last4 ?? "····"}, limited to ${money(card.amountCents)} at this vendor. Your organization is the cardholder.${sandboxNote(actor)}` };
});

export const revealCardOp = operation(CARD_REVEAL_ROLE, async (actor, formData) => {
  const card = await revealCard(actor.orgId, disbursementIdFromForm(formData), serviceActor(actor));
  const expiry = card.expMonth && card.expYear ? `${String(card.expMonth).padStart(2, "0")}/${String(card.expYear).slice(-2)}` : "—";
  return {
    message: "Card details. This view was recorded in your organization's audit log.",
    details: [
      { label: "Expires", value: expiry },
      { label: "Security code", value: card.cvc },
      { label: "Limit", value: money(card.limitCents) },
      { label: "Only at", value: card.merchantLock?.name ?? "the vendor on the request" },
    ],
    shownOnce: { label: "Card number", value: card.number, secret: true, hint: card.simulated ? "Sandbox card: it works only with the simulated charge below." : "Enter it at the vendor's checkout. It is not stored and is shown only now." },
  };
});

export const simulateChargeOp = operation(PAYMENT_ROLE, async (actor, formData) => {
  const { disbursementId, ...input } = simulateChargeFromForm(formData);
  const out = await withFieldNames(simulateCapture(actor.orgId, disbursementId, input, serviceActor(actor)), { amountCents: "amount", merchantName: "merchantName" });
  if (out.outcome === "declined") {
    const why = { over_limit: "it was over the card's limit", merchant_mismatch: "the merchant is not the vendor the card is locked to", card_expired: "the card has expired", card_not_active: "the card is not active" }[out.reason];
    return { message: `Simulated charge declined: ${why}. Nothing was paid.`, notes: ["The card stays usable for another try until it expires."] };
  }
  return { message: `Simulated charge of ${money(out.disbursement.settledAmountCents ?? out.disbursement.amountCents)} captured. The card is now canceled (single use) and a receipt is due.` };
});

export const simulatePayoutSettleOp = operation(PAYMENT_ROLE, async (actor, formData) => {
  const view = await simulatePayoutSettle(actor.orgId, disbursementIdFromForm(formData), serviceActor(actor));
  return { message: `Simulated payout of ${money(view.settledAmountCents ?? view.amountCents)} arrived. The request is paid; no money moved.` };
});

export const cancelPaymentOp = operation(PAYMENT_ROLE, async (actor, formData) => {
  const { disbursementId, reason } = cancelPaymentFromForm(formData);
  await cancelDisbursement(actor.orgId, disbursementId, { reason }, serviceActor(actor));
  return { message: "Payment canceled before it was made. The request stays approved; you can pay it another way." };
});

export const withdrawApprovalOp = operation(PAYMENT_ROLE, async (actor, formData) => {
  const { requestId, reason } = reasonFromForm(formData);
  await withdrawApproval(actor.orgId, requestId, { reason }, serviceActor(actor));
  return { message: "Approval withdrawn. Any payment not yet made was stopped, the award was revoked and the family was told your reason." };
});

export const recordPaymentOp = operation(PAYMENT_ROLE, async (actor, formData) => {
  const { requestId, input } = await recordPaymentFromForm(formData);
  const view = await withFieldNames(recordExternalPayment(actor.orgId, requestId, input, serviceActor(actor)), RECORD_FIELDS);
  return { message: `Recorded: ${money(view.settledAmountCents ?? view.amountCents)} paid by your organization from its own bank on ${input.paidOn}.` };
});

/* --------------------------------------------------------------------------------- receipts, returns */

export const acceptReceiptOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const { requestId, receiptId, receiptAmountCents } = acceptReceiptFromForm(formData);
  const row = await withFieldNames(acceptReceipt(actor.orgId, requestId, receiptId, { receiptAmountCents }, serviceActor(actor)), { receiptAmountCents: "amount" });
  const due = Math.max(0, row.excessCents - row.excessReturnedCents);
  return {
    message: `Receipt accepted for ${money(receiptAmountCents)}.${row.status === "closed" ? " Nothing more is needed: the request is closed." : ""}`,
    ...(due > 0 ? { notes: [`${money(due)} was paid above the receipted cost and must come back to your organization.`] } : {}),
  };
});

export const rejectReceiptOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const { requestId, receiptId, reason } = rejectReceiptFromForm(formData);
  await rejectReceipt(actor.orgId, requestId, receiptId, { reason }, serviceActor(actor));
  return { message: "Receipt not accepted. The family was emailed your reason and can upload another." };
});

export const requireReceiptOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const row = await requireReceipt(actor.orgId, requestIdFromForm(formData), serviceActor(actor));
  return { message: row.receiptDueAt ? "A receipt is now required. The window started now." : "A receipt is now required. Its window starts when the payment is made." };
});

export const addReceiptOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const { requestId, input } = await sgoReceiptFromForm(formData);
  await withFieldNames(submitReceiptForSgo(actor.orgId, requestId, input, serviceActor(actor)), { amountCents: "amount", bytes: "file", contentType: "file", filename: "file" });
  return { message: "Receipt added. Accept it below for the amount it verifies, or reject it." };
});

export const recordRefundOp = operation(REQUEST_DECIDER_ROLE, async (actor, formData) => {
  const { requestId, input } = refundFromForm(formData);
  const row = await withFieldNames(recordRefund(actor.orgId, requestId, input, serviceActor(actor)), { amountCents: "amount", reference: "reference", receivedOn: "receivedOn" });
  return {
    message: `Recorded ${money(input.amountCents)} returned on ${input.receivedOn}.${row.status === "closed" ? " Nothing more is due: the request is closed." : ""}`,
    notes: ["Under the proposed rules a return is income to your organization in the year it is received (Prop. Reg. 1.25F-3(c)(4)(iii)(D))."],
  };
});

/* ------------------------------------------------------------------------------------------ vendors */

export const vendorApprovalOp = operation(VENDOR_APPROVAL_ROLE, async (actor, formData) => {
  const { vendorId, status, basis } = vendorApprovalFromForm(formData);
  await withFieldNames(setVendorApproval(actor.orgId, vendorId, status, basis, serviceActor(actor)), { basis: "basis" });
  return {
    message:
      status === "pre_approved"
        ? "Recorded: your organization pre-approved this vendor, with your basis. It can now be paid directly once the other conditions hold."
        : status === "blocked"
          ? "Recorded: your organization will not pay this vendor. No route can pay it while it is blocked."
          : "Your earlier decision about this vendor was cleared. The record of it stays in the audit log.",
  };
});

/* ------------------------------------------------------------------------------------------ settings */

export const requestPolicyOp = operation(MANAGE_ROLE, async (actor, formData) => {
  const patch = requestPolicyFromForm(formData);
  const policy = await updateSgoRequestPolicy(actor.orgId, patch, { userId: actor.userId, request: actor.request });
  return {
    message: policy.acceptsRequests
      ? `Saved. Families can send you purchase requests; receipts are due within ${policy.effectiveReceiptWindowDays} days.`
      : "Saved. Families cannot send you new purchase requests. Requests already sent stay in your queue.",
  };
});
