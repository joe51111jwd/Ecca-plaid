import { centralDateString, now } from "@/lib/clock";
import { actionError, forbidden, type ActionResult } from "@/lib/errors";
import { isPlatformAdmin } from "@/server/auth";
import { REQUEST_SGO_FEE_MAX_BPS, setSetting, VENDOR_INSTANT_PAYOUT_MAX_BPS } from "@/server/settings";
import { mergeVendors, setVendorStatus } from "@/server/vendors";
import type { AdminActor, AdminNotice, AdminOperation } from "@/features/admin/types";
import { mergeVendorsFromForm, requestFeesFromForm, vendorStatusFromForm, withFieldNames } from "../forms";

/**
 * Platform-admin forms for purchase requests: the vendor directory (verify, block, unblock, merge) and the request-fee
 * gate. Each re-checks that the actor is a platform admin; the services check again and write the audit entries.
 */

const ok = (notice: AdminNotice): ActionResult<AdminNotice> => ({ ok: true, data: notice });

function operation(body: (actor: AdminActor, formData: FormData) => Promise<AdminNotice>): AdminOperation {
  return async (actor, formData) => {
    try {
      if (typeof actor?.userId !== "string" || !(await isPlatformAdmin(actor.userId))) throw forbidden();
      return ok(await body(actor, formData));
    } catch (e) {
      return actionError(e);
    }
  };
}

export const setVendorStatusOp = operation(async (actor, formData) => {
  const { vendorId, status, note } = vendorStatusFromForm(formData);
  const vendor = await withFieldNames(setVendorStatus(vendorId, status, note, actor), { note: "note" });
  return {
    message:
      status === "blocked"
        ? `${vendor.name} is blocked on the platform. No new request can name it and no route can pay it. Requests already sent stay with their organizations.`
        : status === "verified"
          ? `${vendor.name} is marked as checked by the platform: it exists as named. That is not any organization's approval of it.`
          : `${vendor.name} is back to unchecked. Requests can name it again.`,
  };
});

export const mergeVendorsOp = operation(async (actor, formData) => {
  const { duplicateId, survivorId, note } = mergeVendorsFromForm(formData);
  const result = await withFieldNames(mergeVendors(duplicateId, survivorId, note, actor), { note: "note" });
  return {
    message: `Merged into ${result.survivor.name}.`,
    details: [
      { label: "Requests moved", value: String(result.movedRequests) },
      { label: "Organization decisions moved", value: String(result.movedApprovals) },
      { label: "Decisions kept on the survivor instead", value: String(result.conflictingApprovals) },
    ],
  };
});

export const saveRequestFeesOp = operation(async (actor, formData) => {
  const value = requestFeesFromForm(formData, centralDateString(now()), { sgoFeeMaxBps: REQUEST_SGO_FEE_MAX_BPS, vendorInstantMaxBps: VENDOR_INSTANT_PAYOUT_MAX_BPS });
  const saved = await setSetting("requests.fees", value, { actorUserId: actor.userId, request: actor.request });
  return {
    message:
      saved.active === "none"
        ? "Saved. No platform fee is taken on purchase-request payments."
        : saved.active === "sgo_invoiced"
          ? `Saved. Organizations would be invoiced ${saved.sgoFeeBps / 100}% of each payment, from administrative funds. Families never pay it and no payment is reduced.`
          : `Saved. A vendor may choose an instant payout for ${saved.vendorInstantPayoutBps / 100}%, shown as a dollar figure first. The standard payout stays free.`,
  };
});
