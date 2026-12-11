import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { Mode, PaymentRoute, RequestCategory } from "@/db/schema";
import { now } from "@/lib/clock";
import { audit, SYSTEM_ACTOR } from "@/server/audit";
import { offerAward, type AwardRow } from "@/server/awards";
import { emitEvent } from "@/server/events";
import { holdIsActive, type HandoffRow } from "@/server/handoffs";
import { publishRealtime, realtimeChannel } from "@/server/realtime";
import { ROUTE_AWARD_METHOD, toRequestWebhookPayload, type RequestRow } from "@/server/requests";
import { findDuplicateSignals } from "@/server/requests/duplicates";
import { applyTransition, emailFamily, SYSTEM_EVENT_ACTOR, vendorTermsAcceptedFor } from "@/server/requests/internal";
import { getSgoVendorApproval, relatedPartySignals } from "@/server/vendors";

export interface AutoApproveHandoffResult {
  approved: boolean;
  reason: string;
  award?: AwardRow;
  handoff?: HandoffRow;
  via?: "standing_policy" | "external_connector";
}

export interface AutoApproveRequestResult {
  approved: boolean;
  reason: string;
  award?: AwardRow;
  request?: RequestRow;
}

async function studentAnnualAutoAwardsCents(
  tx: DbOrTx,
  sgoOrgId: string,
  studentMemberId: string,
  mode: Mode,
): Promise<number> {
  const yearStart = new Date(Date.UTC(now().getUTCFullYear(), 0, 1, 0, 0, 0));
  const [row] = await tx
    .select({ total: sql<number>`coalesce(sum(${schema.awards.amountCents}), 0)::bigint` })
    .from(schema.awards)
    .innerJoin(schema.verifications, eq(schema.verifications.id, schema.awards.verificationId))
    .where(
      and(
        eq(schema.awards.orgId, sgoOrgId),
        eq(schema.awards.studentMemberId, studentMemberId),
        eq(schema.verifications.mode, mode),
        inArray(schema.awards.status, ["offered", "accepted", "paid"]),
        gte(schema.awards.decidedAt, yearStart),
      ),
    );
  return Number(row?.total ?? 0);
}

/**
 * Evaluates an eligible handoff against the assigned SGO's standing auto-approval policy (with atomic budget
 * reservation via `FOR UPDATE`).
 *
 * Strictly opt-in: if the SGO has not enabled a standing policy, falls back to an active external SGO connector
 * (if configured) or leaves the handoff in `eligible` for standard manual SGO review. Never declines or errors.
 */
export async function tryAutoApproveHandoff(handoffId: string): Promise<AutoApproveHandoffResult> {
  const db = await getDb();

  const standingResult = await db.transaction(async (tx): Promise<AutoApproveHandoffResult> => {
    const [handoff] = await tx.select().from(schema.handoffs).where(eq(schema.handoffs.id, handoffId)).limit(1).for("update");
    if (!handoff) return { approved: false, reason: "handoff_not_found" };
    if (handoff.status !== "eligible") return { approved: false, reason: `handoff_status_${handoff.status}` };
    if (!handoff.sgoOrgId || !handoff.verificationId) return { approved: false, reason: "missing_sgo_or_verification" };
    if (!holdIsActive(handoff, now())) return { approved: false, reason: "hold_expired" };

    const [policy] = await tx
      .select()
      .from(schema.sgoAutoApprovalPolicies)
      .where(and(eq(schema.sgoAutoApprovalPolicies.sgoOrgId, handoff.sgoOrgId), eq(schema.sgoAutoApprovalPolicies.mode, handoff.mode)))
      .limit(1)
      .for("update");

    if (!policy || !policy.enabled) return { approved: false, reason: "policy_disabled" };

    const [verification] = await tx
      .select()
      .from(schema.verifications)
      .where(and(eq(schema.verifications.id, handoff.verificationId), eq(schema.verifications.orgId, handoff.sgoOrgId), eq(schema.verifications.mode, handoff.mode)))
      .limit(1);
    if (!verification) return { approved: false, reason: "verification_not_found" };
    if (verification.status !== "eligible") return { approved: false, reason: "verification_not_eligible" };
    if (verification.expiresAt && verification.expiresAt.getTime() <= now().getTime()) return { approved: false, reason: "verification_expired" };
    if (policy.requireUnambiguousEligible && (!verification.evidencePdfObjectId || !verification.evidenceJsonObjectId)) {
      return { approved: false, reason: "evidence_pack_pending" };
    }

    // Must have an active partnership between the business and this SGO.
    const [partnership] = await tx
      .select({ status: schema.partnerships.status })
      .from(schema.partnerships)
      .where(and(eq(schema.partnerships.businessOrgId, handoff.businessOrgId), eq(schema.partnerships.sgoOrgId, handoff.sgoOrgId)))
      .limit(1);
    if (!partnership || partnership.status !== "active") return { approved: false, reason: "partnership_not_active" };

    // Vendor type filter
    const [business] = await tx
      .select({ vendorType: schema.businessProfiles.vendorType, displayName: schema.businessProfiles.displayName })
      .from(schema.businessProfiles)
      .where(eq(schema.businessProfiles.orgId, handoff.businessOrgId))
      .limit(1);
    if (!business) return { approved: false, reason: "business_not_found" };
    if (policy.allowedVendorTypes && policy.allowedVendorTypes.length > 0 && !policy.allowedVendorTypes.includes(business.vendorType)) {
      return { approved: false, reason: "vendor_type_excluded" };
    }

    // Category filter (when declared on handoff)
    if (handoff.expenseCategory && policy.allowedCategories && policy.allowedCategories.length > 0) {
      if (!policy.allowedCategories.includes(handoff.expenseCategory as RequestCategory)) {
        return { approved: false, reason: "category_excluded" };
      }
    }

    const amountCents = handoff.bookingAmountCents;
    if (!amountCents || amountCents <= 0) return { approved: false, reason: "missing_booking_amount" };
    if (amountCents > policy.maxAwardCents) return { approved: false, reason: "exceeds_max_award" };
    if (policy.budgetReservedCents + amountCents > policy.budgetCapCents) return { approved: false, reason: "budget_exhausted" };

    const studentMemberId = verification.studentMemberIds[0] ?? null;
    if (studentMemberId && policy.maxPerStudentYearCents > 0) {
      const priorYearTotal = await studentAnnualAutoAwardsCents(tx, handoff.sgoOrgId, studentMemberId, handoff.mode);
      if (priorYearTotal + amountCents > policy.maxPerStudentYearCents) {
        return { approved: false, reason: "exceeds_student_annual_cap" };
      }
    }

    // Atomically reserve budget inside this transaction before issuing the award.
    const [reserved] = await tx
      .update(schema.sgoAutoApprovalPolicies)
      .set({
        budgetReservedCents: sql`${schema.sgoAutoApprovalPolicies.budgetReservedCents} + ${amountCents}`,
        updatedAt: now(),
      })
      .where(
        and(
          eq(schema.sgoAutoApprovalPolicies.id, policy.id),
          eq(schema.sgoAutoApprovalPolicies.enabled, true),
          sql`${schema.sgoAutoApprovalPolicies.budgetReservedCents} + ${amountCents} <= ${schema.sgoAutoApprovalPolicies.budgetCapCents}`,
        ),
      )
      .returning({ id: schema.sgoAutoApprovalPolicies.id });
    if (!reserved) return { approved: false, reason: "budget_exhausted" };

    const offered = await offerAward(
      handoff.sgoOrgId,
      {
        verificationId: verification.id,
        handoffId: handoff.id,
        studentMemberId,
        amountCents,
        paymentMethod: policy.defaultPaymentMethod === "reimbursement" ? "direct_to_vendor" : policy.defaultPaymentMethod,
        notes: `Standing auto-approval policy v${policy.policyVersion}${policy.authorizationNote ? ` — ${policy.authorizationNote}` : ""}`,
      },
      { type: "auto_policy", policyId: policy.id, policyVersion: policy.policyVersion, mode: handoff.mode },
      tx,
    );

    return {
      approved: true,
      reason: "standing_policy_approved",
      award: offered.award,
      handoff: offered.handoff ?? undefined,
      via: "standing_policy",
    };
  });

  if (standingResult.approved) {
    if (standingResult.handoff) {
      publishRealtime(realtimeChannel.handoff(standingResult.handoff.id), "handoff.updated", {
        handoffId: standingResult.handoff.id,
        status: standingResult.handoff.status,
        awardId: standingResult.award?.id ?? null,
        instantApproved: true,
      });
    }
    return standingResult;
  }

  // Fallback: check if the SGO has an active external SGO platform connector (SFT / ClassWallet / Webhook / Sandbox Instant).
  if (standingResult.reason === "policy_disabled") {
    try {
      const { dispatchHandoffToActiveConnector } = await import("@/server/sgo-connectors");
      const ext = await dispatchHandoffToActiveConnector(handoffId);
      if (ext?.approved && ext.handoff) {
        return {
          approved: true,
          reason: "external_connector_approved",
          award: ext.award,
          handoff: ext.handoff,
          via: "external_connector",
        };
      }
    } catch {
      // External connector absent or unreachable: handoff remains safely in manual SGO queue.
    }
  }

  return standingResult;
}

/**
 * Evaluates an `in_review` family purchase request against the SGO's standing auto-approval policy.
 * Never auto-approves reimbursements (`alreadyPaid`), `"other"` categories, unapproved vendors (when
 * `requirePreApprovedVendor` is true), or requests with unresolved duplicate or related-party signals.
 */
export async function tryAutoApproveRequest(requestId: string): Promise<AutoApproveRequestResult> {
  const db = await getDb();

  return db.transaction(async (tx): Promise<AutoApproveRequestResult> => {
    const [request] = await tx.select().from(schema.purchaseRequests).where(eq(schema.purchaseRequests.id, requestId)).limit(1).for("update");
    if (!request) return { approved: false, reason: "request_not_found" };
    if (request.status !== "in_review") return { approved: false, reason: `request_status_${request.status}` };
    if (!request.verificationId) return { approved: false, reason: "missing_verification" };
    if (request.alreadyPaid) return { approved: false, reason: "reimbursement_requires_human_receipt_review" };
    if (request.category === "other") return { approved: false, reason: "other_category_requires_human_review" };

    const [policy] = await tx
      .select()
      .from(schema.sgoAutoApprovalPolicies)
      .where(and(eq(schema.sgoAutoApprovalPolicies.sgoOrgId, request.sgoOrgId), eq(schema.sgoAutoApprovalPolicies.mode, request.mode)))
      .limit(1)
      .for("update");
    if (!policy || !policy.enabled) return { approved: false, reason: "policy_disabled" };

    if (policy.allowedCategories && policy.allowedCategories.length > 0 && !policy.allowedCategories.includes(request.category)) {
      return { approved: false, reason: "category_excluded" };
    }
    if (request.amountCents > policy.maxAwardCents) return { approved: false, reason: "exceeds_max_award" };
    if (policy.budgetReservedCents + request.amountCents > policy.budgetCapCents) return { approved: false, reason: "budget_exhausted" };

    const [verification] = await tx
      .select()
      .from(schema.verifications)
      .where(and(eq(schema.verifications.id, request.verificationId), eq(schema.verifications.orgId, request.sgoOrgId), eq(schema.verifications.mode, request.mode)))
      .limit(1);
    if (!verification || verification.status !== "eligible") return { approved: false, reason: "verification_not_eligible" };
    if (verification.expiresAt && verification.expiresAt.getTime() <= now().getTime()) return { approved: false, reason: "verification_expired" };
    if (policy.requireUnambiguousEligible && (!verification.evidencePdfObjectId || !verification.evidenceJsonObjectId)) {
      return { approved: false, reason: "evidence_pack_pending" };
    }

    if (policy.requirePreApprovedVendor) {
      const approval = await getSgoVendorApproval(tx, request.sgoOrgId, request.vendorId);
      if (!approval || approval.status !== "pre_approved") return { approved: false, reason: "vendor_not_pre_approved" };
    }

    // Never auto-approve if duplicate or related-party signals are present.
    const dupes = await findDuplicateSignals(tx, request);
    if (dupes.codes.length > 0) return { approved: false, reason: "duplicate_signal_present" };

    const [vendor] = await tx.select().from(schema.vendors).where(eq(schema.vendors.id, request.vendorId)).limit(1);
    if (!vendor || vendor.status === "blocked") return { approved: false, reason: "vendor_blocked" };
    const relSignals = await relatedPartySignals(tx, vendor, request.householdId);
    if (relSignals.length > 0) return { approved: false, reason: "related_party_signal_present" };

    if (policy.maxPerStudentYearCents > 0) {
      const priorYearTotal = await studentAnnualAutoAwardsCents(tx, request.sgoOrgId, request.studentMemberId, request.mode);
      if (priorYearTotal + request.amountCents > policy.maxPerStudentYearCents) {
        return { approved: false, reason: "exceeds_student_annual_cap" };
      }
    }

    // Select compliant payment route under proposed Reg. §1.25F-3(c)(5)
    let route: PaymentRoute;
    if (request.chargedByStudentSchool) {
      route = "school_direct";
    } else {
      const acceptedTerms = await vendorTermsAcceptedFor(tx, request.vendorId, request.sgoOrgId, request.mode);
      route = acceptedTerms ? "vendor_direct" : "wallet_card";
    }

    // Atomically reserve standing budget
    const [reserved] = await tx
      .update(schema.sgoAutoApprovalPolicies)
      .set({
        budgetReservedCents: sql`${schema.sgoAutoApprovalPolicies.budgetReservedCents} + ${request.amountCents}`,
        updatedAt: now(),
      })
      .where(
        and(
          eq(schema.sgoAutoApprovalPolicies.id, policy.id),
          eq(schema.sgoAutoApprovalPolicies.enabled, true),
          sql`${schema.sgoAutoApprovalPolicies.budgetReservedCents} + ${request.amountCents} <= ${schema.sgoAutoApprovalPolicies.budgetCapCents}`,
        ),
      )
      .returning({ id: schema.sgoAutoApprovalPolicies.id });
    if (!reserved) return { approved: false, reason: "budget_exhausted" };

    const at = now();
    const receiptRequired = route === "wallet_card";
    const approved = await applyTransition(tx, request, "approved", {
      actor: SYSTEM_EVENT_ACTOR,
      patch: {
        approvedAmountCents: request.amountCents,
        route,
        receiptRequired,
        autoApproved: true,
        autoPolicyVersion: policy.policyVersion,
        decidedAt: at,
        decidedBy: "auto_policy",
        approvalNotes: `Standing auto-approval policy v${policy.policyVersion}`,
      },
      data: {
        cause: "standing_auto_approval",
        policyId: policy.id,
        policyVersion: policy.policyVersion,
        approvedAmountCents: request.amountCents,
        route,
      },
    });

    const offered = await offerAward(
      request.sgoOrgId,
      {
        verificationId: verification.id,
        requestId: approved.id,
        studentMemberId: request.studentMemberId,
        amountCents: request.amountCents,
        paymentMethod: ROUTE_AWARD_METHOD[route],
        notes: `Standing auto-approval policy v${policy.policyVersion}`,
      },
      { type: "auto_policy", policyId: policy.id, policyVersion: policy.policyVersion, mode: request.mode },
      tx,
    );

    const [linked] = await tx
      .update(schema.purchaseRequests)
      .set({ awardId: offered.award.id, updatedAt: at })
      .where(eq(schema.purchaseRequests.id, approved.id))
      .returning();

    await emitEvent({ orgId: request.sgoOrgId, type: "request.approved", payload: toRequestWebhookPayload(linked) as unknown as Record<string, unknown>, mode: request.mode }, tx);
    await emailFamily(tx, linked, "approved");
    await audit(
      {
        actor: SYSTEM_ACTOR,
        orgId: request.sgoOrgId,
        action: "request.auto_approved",
        target: { type: "purchase_request", id: linked.id },
        metadata: {
          policyId: policy.id,
          policyVersion: policy.policyVersion,
          awardId: offered.award.id,
          amountCents: request.amountCents,
          route,
          mode: request.mode,
        },
      },
      tx,
    );

    return { approved: true, reason: "standing_policy_approved", award: offered.award, request: linked };
  });
}
