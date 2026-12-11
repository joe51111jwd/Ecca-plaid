/**
 * Paying approved purchase requests. The public API of src/server/disbursements.
 *
 * The platform holds no money. A payment is either one the SGO made from its own bank and records here
 * (recordExternalPayment: check, ACH or other; every mode; the real path today), or a simulated sandbox card or payout.
 * Card issuing and vendor payouts need a contracted partner that brings a bank: only the provider interface and a
 * sandbox exist, and they fail closed for live requests, in production, and when DISBURSEMENTS_PROVIDER is "disabled".
 *
 * Routes (01-rules.md): family_reimbursement (F6: recorded only after a receipt was accepted for at least the amount and
 * the SGO confirmed its duplicate check), school_direct and vendor_direct (F7, F8: recorded, or a vendor payment link
 * where the vendor accepts the refund terms in its own words), wallet_card (F1, F9: a single-use card whose cardholder
 * is the SGO, exact amount, merchant lock, receipt required). Under the proposed rules (REG-117199-25, not final) the
 * product is designed to the definition of a qualified digital wallet; nothing here says using it satisfies a rule.
 *
 * Fees (setting "requests.fees", default none, counsel memo and date required): sgo_invoiced accrues to the fee ledger
 * on settlement (the SGO pays from administrative funds); vendor_instant_payout only when the vendor ticks it after
 * seeing the dollar figure. The family never pays; the SGO sees every fee.
 *
 *  - SGO staff (reviewers pay and cancel; owners and admins reveal cards; viewers look): recordExternalPayment,
 *    sendVendorPayLink, issueCard, revealCard, cancelCard, cancelDisbursement, withdrawApproval, getDisbursement,
 *    listRequestDisbursements, listPayments, studentTotals, exportPaymentsCsv, sgoRequestCounts, requestFeeStatement;
 *    sandbox only: simulateCapture, simulateDecline, simulatePayoutReturn, simulatePayoutSettle.
 *  - Vendors (no account; the link token is the credential; rate-limited): getVendorPayView, vendorAccept, vendorDispute.
 *  - Platform admins: adminPaymentsOverview.
 *  - Jobs: "disbursement.sync" { disbursementId }; recurring "disbursement.sweep".
 */
export { recordExternalPayment, type RecordExternalPaymentInput } from "./recorded";
export { getVendorPayView, latestPayLink, sendVendorPayLink, vendorAccept, vendorDispute, type SendVendorPayLinkResult, type VendorAcceptInput, type VendorAcceptResult, type VendorLinkContext, type VendorPayView } from "./pay-link";
export { issueCard, merchantMatches, revealCard, simulateCapture, simulateDecline, type CaptureOutcome, type RevealedCard } from "./card";
export { cancelCard, cancelDisbursement, getDisbursement, listRequestDisbursements, simulatePayoutReturn, simulatePayoutSettle, withdrawApproval } from "./manage";
export {
  adminPaymentsOverview,
  exportPaymentsCsv,
  listPayments,
  PAYMENTS_EXPORT_COLUMNS,
  PROPOSED_RULES_NOTE,
  requestFeeStatement,
  RETURN_INCOME_NOTE,
  sgoRequestCounts,
  studentTotals,
  type AdminPaymentsOverview,
  type PaymentLedgerItem,
  type PaymentLedgerPage,
  type PaymentsExport,
  type RequestFeeStatement,
  type SgoRequestCounts,
  type StudentTotals,
} from "./read";
export { DISBURSEMENT_SWEEP_JOB, DISBURSEMENT_SYNC_JOB, PENDING_RETRY_AFTER_MS, startVendorPayout, sweepDisbursements, syncDisbursement, type SweepResult, type SyncOutcome } from "./sync";
export {
  luhnValid,
  providerFor,
  requireDisbursementProvider,
  sandboxCardNumber,
  sandboxPayoutSettlesAt,
  sandboxProvider,
  setDisbursementProviderForTests,
  type ActiveDisbursementProviderName,
  type CardSecret,
  type CreatedPayout,
  type DisbursementProvider,
  type IssueCardInput,
  type IssuedCard,
  type ProviderPaymentStatus,
  type VendorPayoutInput,
} from "./provider";
export { createStripeIssuingProvider, stripeIssuingProviderFromEnv, type StripeIssuingConfig } from "./providers/stripe-issuing";
export { createStripeConnectDisbursementProvider, stripeConnectDisbursementProviderFromEnv, type StripeConnectDisbursementConfig } from "./providers/stripe-connect";
export { apPayoutProviderFromEnv, createApPayoutProvider, verifyApPayoutWebhook, type ApPayoutConfig, type ApPayoutWebhookEvent } from "./providers/ap-payout";
export { ACTIVE_DISBURSEMENT_STATUSES, instantPayoutFee, toDisbursementView, type DisbursementRow, type DisbursementView, type FeeTerms, type VendorAcceptanceRow, type VendorPayLinkRow } from "./internal";
export { disputeText, vendorDisputeEmailCopy, vendorPayLinkEmailCopy } from "./copy";
export * from "./policy";
