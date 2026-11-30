/**
 * Family purchase requests for any vendor ("just like Plaid": nothing is needed on the vendor's side). The public API
 * of src/server/requests.
 *
 *  - Family (owner or linked adult; attaching an income check is owner-only): listSgosAcceptingRequests, createDraft,
 *    updateDraft, addRequestDocument, removeRequestDocument, attachVerification, confirmPassportReuse,
 *    previewStatement, submitRequest, answerMoreInfo, cancelRequest, getFamilyRequest, listFamilyRequests.
 *  - SGO staff (reviewers decide, viewers look; filtered by organization AND mode): listRequests, getRequestDetail,
 *    getRequestDocument, requestMoreInfo, approveRequest (creates the award through awards.offerAward in the same
 *    transaction), declineRequest.
 *  - Receipts and returns (receipts.ts): submitReceipt (family), submitReceiptForSgo, acceptReceipt, rejectReceipt,
 *    requireReceipt (direct routes, when the SGO asks), recordRefund.
 *  - Payment hooks for src/server/disbursements (payment.ts): recordRequestPayment (approved → paid, award paid,
 *    request.paid), closeIfComplete (paid → closed, request.closed), withdrawRequestApproval (approved → closed,
 *    award revoked), flagVendorDispute.
 *  - Jobs (jobs.ts): "request.verification_updated" { requestId, verificationId } (queued by the verifications
 *    service); recurring "request.expire" and "request.receipt_reminders".
 *
 * Under the proposed rules (REG-117199-25, not final) the product is designed to the definition of a qualified
 * digital wallet: families submit purchase requests, approved expenses are tracked, and controls are pre-approved
 * vendors paid directly or timely receipts. Nothing here says that using it satisfies a rule. Passport holds no money:
 * an approval records the SGO's decision and its award; payment states belong to the payment step.
 */
export {
  addRequestDocument,
  answerMoreInfo,
  attachVerification,
  buildFamilyRequestView,
  cancelRequest,
  confirmPassportReuse,
  createDraft,
  getFamilyRequest,
  listFamilyRequests,
  listSgosAcceptingRequests,
  previewStatement,
  removeRequestDocument,
  submitRequest,
  updateDraft,
  vendorReferenceKey,
  type AcceptingSgoView,
  type AddRequestDocumentInput,
  type AttachVerificationResult,
  type ConfirmPassportReuseInput,
  type CreateDraftInput,
  type FamilyRequestDocument,
  type FamilyRequestSummary,
  type FamilyRequestView,
  type UpdateDraftPatch,
} from "./family";
export {
  approveRequest,
  declineRequest,
  evaluateRoutes,
  getRequestDetail,
  getRequestDocument,
  listRequests,
  REQUEST_QUEUES,
  requestMoreInfo,
  requestQueueOf,
  type ApproveRequestInput,
  type ExclusiveRequestQueue,
  type RequestDetail,
  type RequestQueue,
  type RequestQueueItem,
  type RequestQueuePage,
  type RouteCheck,
} from "./sgo";
export { duplicateReasons, findDuplicateSignals, findDuplicateSignalsForMany, unacknowledgedDuplicates, type DuplicateReason, type DuplicateSignals, type ExternalDuplicate, type InternalDuplicate } from "./duplicates";
export { applyVerificationToRequest, syncRequestWithVerification } from "./sync";
export { expireStaleRequests, REQUEST_EXPIRE_JOB, REQUEST_EXPIRY_BATCH } from "./expiry";
export { allowedTransitions, canTransition, FINAL_STATUSES, isFinal, isRequestStatus, outcomeForVerification, REQUEST_STATUSES, verificationUsable, type RequestVerificationFacts, type VerificationOutcome } from "./state";
export { CATEGORY_INFO, categoryLabel, EXPENSE_NOT_SETTLED, needsNotSettledCaution, REASONABLY_NECESSARY, type CategoryInfo, type StatuteClause } from "./categories";
export {
  familyDate,
  familyEmailCopy,
  familyNextStep,
  familyStatusText,
  NOT_ELIGIBLE_TEXT,
  sgoQueueEmailCopy,
  type Bilingual,
  type FamilyEmailKind,
  type FamilyNextStep,
  type FamilyNextStepCode,
  type NextStepFacts,
  type StatusTextContext,
} from "./copy";
export { listFamilyRequestTimeline, FAMILY_TIMELINE_TYPES, type FamilyTimelineEntry } from "./timeline";
export { API_REQUEST_LIST_DEFAULT, API_REQUEST_LIST_MAX, getRequestForApi, listRequestsForApi, type ApiRequestPage, type ApiRequestReader, type ListApiRequestsParams } from "./api";
export { toApiRequest, toRequestWebhookPayload, type ApiPurchaseRequest, type RequestWebhookPayload } from "./serialize";
export { excessFor, isPaymentComplete, receiptOutstanding, refundDueCents } from "./amounts";
export { closeIfComplete, flagVendorDispute, receiptCounts, receiptWindowMs, recordRequestPayment, withdrawRequestApproval, type PaymentContext, type RecordRequestPaymentInput } from "./payment";
export {
  acceptReceipt,
  listReceipts,
  listRefunds,
  receiptReminderStageDue,
  receiptStateOf,
  recordRefund,
  rejectReceipt,
  REQUEST_RECEIPT_REMINDERS_JOB,
  requireReceipt,
  sendReceiptReminders,
  submitReceipt,
  submitReceiptForSgo,
  toReceiptView,
  type ReceiptView,
  type RequestReceiptRow,
  type RequestRefundRow,
  type SubmitReceiptInput,
} from "./receipts";
export type { RequestDocumentRow, RequestEventActor, RequestEventRow, RequestFamilyActor, RequestRow, RequestSgoActor } from "./internal";
export { emailSgoReviewers, loadRequestRow, loadSgoRequest, recordRequestEvent, requireSgoStaff, sgoDisplayName, SYSTEM_EVENT_ACTOR, vendorTermsAcceptedFor } from "./internal";
export * from "./policy";
export { DEFAULT_RECEIPT_WINDOW_DAYS } from "@/server/sgos";
