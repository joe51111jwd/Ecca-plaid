/**
 * The vendor directory for family purchase requests. The public API of src/server/vendors.
 *
 *  - Families (through src/server/requests): findOrCreateVendor, searchVendors (verified vendors and the household's
 *    own only), vendorUsableByHousehold.
 *  - SGOs: setVendorApproval (pre_approved | blocked | none, with the basis), getSgoVendorApproval, getVendorForSgo,
 *    listSgoVendorApprovals, listSgoVendors (the vendors its families named, with request totals), relatedPartySignals.
 *  - Platform admins: setVendorStatus (verify, block, unblock), mergeVendors, claimVendor, listVendorsForAdmin.
 *
 * A vendor's website is parsed and stored, never fetched. Everything a family typed is untrusted display text.
 */
export {
  claimVendor,
  findOrCreateVendor,
  getSgoVendorApproval,
  getVendorForSgo,
  listSgoVendorApprovals,
  listSgoVendors,
  listVendorsForAdmin,
  mergeVendors,
  parseVendorInput,
  relatedPartySignals,
  resolveVendor,
  searchVendors,
  setVendorApproval,
  setVendorStatus,
  SGO_VENDOR_FILTERS,
  toSgoVendorCard,
  vendorInputSchema,
  vendorContactFromHousehold,
  vendorUsableByHousehold,
  VENDOR_APPROVAL_ROLE,
  VENDOR_SEARCH_LIMIT,
  type AdminVendorItem,
  type FindOrCreateVendorResult,
  type MergeVendorsResult,
  type ParsedVendorInput,
  type RelatedPartySignal,
  type SgoVendorApprovalRow,
  type SgoVendorApprovalView,
  type SgoVendorCard,
  type SgoVendorFilter,
  type SgoVendorListItem,
  type VendorActor,
  type VendorInput,
  type VendorPickerItem,
  type VendorRow,
  type VendorSgoActor,
} from "./service";
export { charLength, cleanLine, escapeLike, hasUnsafeChars, normalizeEmail, normalizePhone, normalizeVendorName, parseWebsite, VENDOR_LIMITS, type ParsedWebsite } from "./normalize";
