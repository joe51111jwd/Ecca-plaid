import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { REQUEST_CATEGORIES, type Mode, type RequestCategory, type VendorType } from "@/db/schema";
import { now } from "@/lib/clock";
import { forbidden, invalid } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit, type AuditActor, type AuditRequestInfo } from "@/server/audit";
import { assertOrgMember, type User } from "@/server/auth";

export type AutoApprovalPolicyRow = typeof schema.sgoAutoApprovalPolicies.$inferSelect;

export type AutoPolicyActor =
  | { type: "user"; userId: string; request?: AuditRequestInfo | null }
  | { type: "system"; reason: string };

const VENDOR_TYPES = ["summer_camp", "private_school", "microschool", "tutoring", "after_school", "other"] as const;
const PAYMENT_METHODS = ["direct_to_vendor", "qualified_digital_wallet", "reimbursement", "other"] as const;

export const AUTO_POLICY_LIMITS = Object.freeze({
  maxBudgetCapCents: 1_000_000_000, // $10,000,000
  maxSingleAwardCents: 2_500_000, // $25,000
  maxPerStudentYearCents: 5_000_000, // $50,000
});

const upsertSchema = z.object({
  enabled: z.boolean(),
  budgetCapCents: z.number().int().min(0).max(AUTO_POLICY_LIMITS.maxBudgetCapCents),
  maxAwardCents: z.number().int().min(0).max(AUTO_POLICY_LIMITS.maxSingleAwardCents),
  maxPerStudentYearCents: z.number().int().min(0).max(AUTO_POLICY_LIMITS.maxPerStudentYearCents),
  allowedCategories: z.array(z.enum(REQUEST_CATEGORIES as [RequestCategory, ...RequestCategory[]])).nullable().optional(),
  allowedVendorTypes: z.array(z.enum(VENDOR_TYPES)).nullable().optional(),
  requirePreApprovedVendor: z.boolean().optional(),
  requireUnambiguousEligible: z.boolean().optional(),
  autoIssueDisbursement: z.boolean().optional(),
  defaultPaymentMethod: z.enum(PAYMENT_METHODS).optional(),
  authorizationNote: z.string().max(1000).nullable().optional(),
});

export type UpsertAutoApprovalPolicyInput = z.input<typeof upsertSchema>;

export interface AutoApprovalPolicyView {
  id: string | null;
  sgoOrgId: string;
  mode: Mode;
  enabled: boolean;
  policyVersion: number;
  budgetCapCents: number;
  budgetReservedCents: number;
  budgetRemainingCents: number;
  maxAwardCents: number;
  maxPerStudentYearCents: number;
  allowedCategories: RequestCategory[] | null;
  allowedVendorTypes: VendorType[] | null;
  requirePreApprovedVendor: boolean;
  requireUnambiguousEligible: boolean;
  autoIssueDisbursement: boolean;
  defaultPaymentMethod: "direct_to_vendor" | "qualified_digital_wallet" | "reimbursement" | "other";
  authorizedByUserId: string | null;
  authorizedAt: Date | null;
  authorizationNote: string | null;
}

export function toPolicyView(sgoOrgId: string, mode: Mode, row: AutoApprovalPolicyRow | null): AutoApprovalPolicyView {
  if (!row) {
    return {
      id: null,
      sgoOrgId,
      mode,
      enabled: false,
      policyVersion: 0,
      budgetCapCents: 0,
      budgetReservedCents: 0,
      budgetRemainingCents: 0,
      maxAwardCents: 100_000,
      maxPerStudentYearCents: 500_000,
      allowedCategories: null,
      allowedVendorTypes: null,
      requirePreApprovedVendor: true,
      requireUnambiguousEligible: true,
      autoIssueDisbursement: false,
      defaultPaymentMethod: "direct_to_vendor",
      authorizedByUserId: null,
      authorizedAt: null,
      authorizationNote: null,
    };
  }
  return {
    id: row.id,
    sgoOrgId: row.sgoOrgId,
    mode: row.mode,
    enabled: row.enabled,
    policyVersion: row.policyVersion,
    budgetCapCents: row.budgetCapCents,
    budgetReservedCents: row.budgetReservedCents,
    budgetRemainingCents: Math.max(0, row.budgetCapCents - row.budgetReservedCents),
    maxAwardCents: row.maxAwardCents,
    maxPerStudentYearCents: row.maxPerStudentYearCents,
    allowedCategories: row.allowedCategories ?? null,
    allowedVendorTypes: row.allowedVendorTypes ?? null,
    requirePreApprovedVendor: row.requirePreApprovedVendor,
    requireUnambiguousEligible: row.requireUnambiguousEligible,
    autoIssueDisbursement: row.autoIssueDisbursement,
    defaultPaymentMethod: row.defaultPaymentMethod,
    authorizedByUserId: row.authorizedByUserId,
    authorizedAt: row.authorizedAt,
    authorizationNote: row.authorizationNote,
  };
}

/** Reads an SGO's standing auto-approval policy for a given mode (defaults to disabled when unset). */
export async function getAutoApprovalPolicy(sgoOrgId: string, mode: Mode, dbOrTx?: DbOrTx): Promise<AutoApprovalPolicyView> {
  const db = dbOrTx ?? (await getDb());
  const [row] = await db
    .select()
    .from(schema.sgoAutoApprovalPolicies)
    .where(and(eq(schema.sgoAutoApprovalPolicies.sgoOrgId, sgoOrgId), eq(schema.sgoAutoApprovalPolicies.mode, mode)))
    .limit(1);
  return toPolicyView(sgoOrgId, mode, row ?? null);
}

/** Creates or updates an SGO's standing auto-approval policy (SGO admin/owner or seed system actor only). */
export async function upsertAutoApprovalPolicy(
  sgoOrgId: string,
  mode: Mode,
  input: UpsertAutoApprovalPolicyInput,
  actor: AutoPolicyActor,
  dbOrTx?: DbOrTx,
): Promise<AutoApprovalPolicyView> {
  const parsed = upsertSchema.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[i.path.join(".") || "input"] ??= i.message;
    throw invalid("Check the standing auto-approval policy settings.", { fields });
  }
  const data = parsed.data;
  if (data.enabled && data.budgetCapCents <= 0) {
    throw invalid("Set a positive standing budget cap before enabling instant auto-approval.", {
      fields: { budgetCapCents: "Must be greater than $0 when enabled." },
    });
  }
  if (data.enabled && data.maxAwardCents <= 0) {
    throw invalid("Set a positive per-award cap before enabling instant auto-approval.", {
      fields: { maxAwardCents: "Must be greater than $0 when enabled." },
    });
  }

  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const [org] = await tx.select({ type: schema.organizations.type }).from(schema.organizations).where(eq(schema.organizations.id, sgoOrgId)).limit(1);
    if (!org || org.type !== "sgo") throw forbidden();

    let auditActor: AuditActor = { type: "system" };
    let authorizedByUserId: string | null = null;
    if (actor.type === "user") {
      const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, actor.userId)).limit(1);
      if (!user) throw forbidden();
      await assertOrgMember(user as User, sgoOrgId, "admin", tx);
      auditActor = { type: "user", id: actor.userId };
      authorizedByUserId = actor.userId;
    }

    const at = now();
    const [existing] = await tx
      .select()
      .from(schema.sgoAutoApprovalPolicies)
      .where(and(eq(schema.sgoAutoApprovalPolicies.sgoOrgId, sgoOrgId), eq(schema.sgoAutoApprovalPolicies.mode, mode)))
      .limit(1)
      .for("update");

    let saved: AutoApprovalPolicyRow;
    if (!existing) {
      const [inserted] = await tx
        .insert(schema.sgoAutoApprovalPolicies)
        .values({
          id: newId("autoPolicy"),
          sgoOrgId,
          mode,
          enabled: data.enabled,
          policyVersion: 1,
          budgetCapCents: data.budgetCapCents,
          budgetReservedCents: 0,
          maxAwardCents: data.maxAwardCents,
          maxPerStudentYearCents: data.maxPerStudentYearCents,
          allowedCategories: data.allowedCategories ?? null,
          allowedVendorTypes: data.allowedVendorTypes ?? null,
          requirePreApprovedVendor: data.requirePreApprovedVendor ?? true,
          requireUnambiguousEligible: data.requireUnambiguousEligible ?? true,
          autoIssueDisbursement: data.autoIssueDisbursement ?? false,
          defaultPaymentMethod: data.defaultPaymentMethod ?? "direct_to_vendor",
          authorizedByUserId,
          authorizedAt: data.enabled ? at : null,
          authorizationNote: data.authorizationNote?.trim() || null,
          createdAt: at,
          updatedAt: at,
        })
        .returning();
      saved = inserted;
    } else {
      const [updated] = await tx
        .update(schema.sgoAutoApprovalPolicies)
        .set({
          enabled: data.enabled,
          policyVersion: existing.policyVersion + 1,
          budgetCapCents: data.budgetCapCents,
          maxAwardCents: data.maxAwardCents,
          maxPerStudentYearCents: data.maxPerStudentYearCents,
          allowedCategories: data.allowedCategories !== undefined ? data.allowedCategories : existing.allowedCategories,
          allowedVendorTypes: data.allowedVendorTypes !== undefined ? data.allowedVendorTypes : existing.allowedVendorTypes,
          requirePreApprovedVendor: data.requirePreApprovedVendor ?? existing.requirePreApprovedVendor,
          requireUnambiguousEligible: data.requireUnambiguousEligible ?? existing.requireUnambiguousEligible,
          autoIssueDisbursement: data.autoIssueDisbursement ?? existing.autoIssueDisbursement,
          defaultPaymentMethod: data.defaultPaymentMethod ?? existing.defaultPaymentMethod,
          authorizedByUserId: authorizedByUserId ?? existing.authorizedByUserId,
          authorizedAt: data.enabled ? at : existing.authorizedAt,
          authorizationNote: data.authorizationNote !== undefined ? data.authorizationNote?.trim() || null : existing.authorizationNote,
          updatedAt: at,
        })
        .where(eq(schema.sgoAutoApprovalPolicies.id, existing.id))
        .returning();
      saved = updated;
    }

    await audit(
      {
        actor: auditActor,
        orgId: sgoOrgId,
        action: "sgo.auto_approval_policy_updated",
        target: { type: "sgo_auto_approval_policy", id: saved.id },
        metadata: {
          mode,
          enabled: saved.enabled,
          policyVersion: saved.policyVersion,
          budgetCapCents: saved.budgetCapCents,
          maxAwardCents: saved.maxAwardCents,
          maxPerStudentYearCents: saved.maxPerStudentYearCents,
          autoIssueDisbursement: saved.autoIssueDisbursement,
        },
        request: actor.type === "user" ? (actor.request ?? null) : null,
      },
      tx,
    );

    return toPolicyView(sgoOrgId, mode, saved);
  });
}
