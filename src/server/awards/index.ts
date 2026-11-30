/**
 * Scholarship awards: the SGO's explicit decision for an eligible student, never automatic after verification.
 * The public API of src/server/awards.
 *
 *  - offerAward (emits award.offered; moves a booking handoff to "awarded"; may answer an approved purchase request)
 *  - declineAwardForHandoff (the booking handoff becomes "declined")
 *  - updateAwardStatus (accepted / paid / revoked); an award answering a purchase request follows its request
 *    instead (setRequestAwardStatus, called by src/server/requests)
 *  - listAwards, getAwardContext (with the compliance reminders for the SGO's award screen)
 */
export {
  canChangeAwardStatus,
  declineAwardForHandoff,
  getAwardContext,
  listAwards,
  offerAward,
  setRequestAwardStatus,
  updateAwardStatus,
  type AwardActor,
  type AwardContext,
  type AwardRow,
  type ListAwardsParams,
  type OfferAwardInput,
  type OfferAwardResult,
} from "./service";
export {
  AWARD_DECIDER_ROLE,
  AWARD_PAYMENT_METHODS,
  awardComplianceReminders,
  MAX_AWARD_CENTS,
  MAX_AWARD_NOTES_LENGTH,
  REASON_LENGTH,
  REQUEST_AWARD_PAYMENT_METHODS,
  REVOKE_AFTER_COMPLETION_ALLOWED,
  UNSETTLED_VENDOR_TYPES,
  type AwardPaymentMethod,
  type ComplianceReminder,
} from "./policy";
