import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { Mode, RequestCategory, VendorType } from "@/db/schema";
import { getActivePartnerSgos } from "@/server/businesses";

export interface SmartRouteInput {
  /** For point-of-booking handoffs: restrict to active partner SGOs of this business. */
  businessOrgId?: string | null;
  /** Two-letter US state (e.g. "TX"). */
  state?: string | null;
  /** Optional §530 expense category. */
  category?: RequestCategory | null;
  /** Optional business vendor type. */
  vendorType?: VendorType | null;
  /** Requested booking/expense amount in cents. */
  amountCents?: number | null;
  mode: Mode;
}

export interface RoutedSgoCandidate {
  sgoOrgId: string;
  displayName: string;
  state: string;
  score: number;
  instantCapable: boolean;
  instantReason: "standing_policy" | "external_connector" | "manual_review";
  budgetRemainingCents: number;
}

export interface SmartRouteResult {
  selected: RoutedSgoCandidate | null;
  candidates: RoutedSgoCandidate[];
  instantEligible: boolean;
}

/**
 * Smart multi-SGO router: ranks eligible partner/state SGOs so checkout and requests automatically pick an SGO
 * that can approve instantaneously (standing policy with available budget + matching category/vendor type, or
 * active external bridge connector) before falling back to manual-review SGOs.
 */
export async function selectBestSgo(input: SmartRouteInput, dbOrTx?: DbOrTx): Promise<SmartRouteResult> {
  const db = dbOrTx ?? (await getDb());
  const normalizedState = input.state?.trim().toUpperCase() || null;

  let rawSgos: Array<{ sgoOrgId: string; displayName: string; state: string; allowedCategories: string[] | null }> = [];
  let businessVendorType: VendorType | null = input.vendorType ?? null;

  if (input.businessOrgId) {
    const partners = await getActivePartnerSgos(input.businessOrgId, db);
    if (!businessVendorType) {
      const [bp] = await db
        .select({ vendorType: schema.businessProfiles.vendorType })
        .from(schema.businessProfiles)
        .where(eq(schema.businessProfiles.orgId, input.businessOrgId))
        .limit(1);
      businessVendorType = bp?.vendorType ?? null;
    }
    if (partners.length > 0) {
      const profiles = await db
        .select({
          orgId: schema.sgoProfiles.orgId,
          displayName: schema.sgoProfiles.displayName,
          state: schema.sgoProfiles.state,
          allowedCategories: schema.sgoProfiles.allowedRequestCategories,
        })
        .from(schema.sgoProfiles)
        .where(inArray(schema.sgoProfiles.orgId, partners.map((p) => p.sgoOrgId)));
      rawSgos = profiles.map((p) => ({
        sgoOrgId: p.orgId,
        displayName: p.displayName,
        state: p.state,
        allowedCategories: p.allowedCategories ?? null,
      }));
    }
  } else {
    const profiles = await db
      .select({
        orgId: schema.sgoProfiles.orgId,
        displayName: schema.sgoProfiles.displayName,
        state: schema.sgoProfiles.state,
        allowedCategories: schema.sgoProfiles.allowedRequestCategories,
      })
      .from(schema.sgoProfiles)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.sgoProfiles.orgId))
      .where(and(eq(schema.organizations.status, "active"), eq(schema.sgoProfiles.acceptsRequests, true)));
    rawSgos = profiles.map((p) => ({
      sgoOrgId: p.orgId,
      displayName: p.displayName,
      state: p.state,
      allowedCategories: p.allowedCategories ?? null,
    }));
  }

  if (rawSgos.length === 0) return { selected: null, candidates: [], instantEligible: false };

  const sgoIds = rawSgos.map((s) => s.sgoOrgId);
  const [policies, connectors] = await Promise.all([
    db
      .select()
      .from(schema.sgoAutoApprovalPolicies)
      .where(and(inArray(schema.sgoAutoApprovalPolicies.sgoOrgId, sgoIds), eq(schema.sgoAutoApprovalPolicies.mode, input.mode))),
    db
      .select()
      .from(schema.sgoConnectors)
      .where(and(inArray(schema.sgoConnectors.sgoOrgId, sgoIds), eq(schema.sgoConnectors.mode, input.mode), eq(schema.sgoConnectors.status, "active"))),
  ]);

  const policyByOrg = new Map(policies.map((p) => [p.sgoOrgId, p]));
  const connectorByOrg = new Map(connectors.map((c) => [c.sgoOrgId, c]));

  const amount = input.amountCents ?? 0;
  const candidates: RoutedSgoCandidate[] = rawSgos.map((sgo) => {
    let score = 0;
    const stateMatch = !normalizedState || sgo.state.toUpperCase() === normalizedState;
    if (stateMatch) score += 30;
    if (input.category && sgo.allowedCategories && sgo.allowedCategories.length > 0 && !sgo.allowedCategories.includes(input.category)) {
      score -= 50;
    }

    const policy = policyByOrg.get(sgo.sgoOrgId);
    const remaining = policy ? Math.max(0, policy.budgetCapCents - policy.budgetReservedCents) : 0;
    let instantCapable = false;
    let instantReason: RoutedSgoCandidate["instantReason"] = "manual_review";

    if (policy && policy.enabled) {
      const fitsAmount = amount <= 0 || (amount <= policy.maxAwardCents && remaining >= amount);
      const fitsCategory = !input.category || !policy.allowedCategories || policy.allowedCategories.length === 0 || policy.allowedCategories.includes(input.category);
      const fitsVendorType = !businessVendorType || !policy.allowedVendorTypes || policy.allowedVendorTypes.length === 0 || policy.allowedVendorTypes.includes(businessVendorType);
      if (fitsAmount && fitsCategory && fitsVendorType && remaining > 0) {
        instantCapable = true;
        instantReason = "standing_policy";
        score += 100;
      }
    }

    if (!instantCapable && connectorByOrg.has(sgo.sgoOrgId)) {
      instantCapable = true;
      instantReason = "external_connector";
      score += 55;
    }

    return {
      sgoOrgId: sgo.sgoOrgId,
      displayName: sgo.displayName,
      state: sgo.state,
      score,
      instantCapable,
      instantReason,
      budgetRemainingCents: remaining,
    };
  });

  candidates.sort((a, b) => b.score - a.score || b.budgetRemainingCents - a.budgetRemainingCents || a.displayName.localeCompare(b.displayName));
  const selected = candidates[0] ?? null;
  return {
    selected,
    candidates,
    instantEligible: Boolean(selected?.instantCapable),
  };
}
