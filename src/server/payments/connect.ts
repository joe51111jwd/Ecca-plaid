/**
 * Stripe Connect onboarding for SGOs (direct donation settlement) and partner businesses (direct scholarship
 * payouts). Supports real Stripe Express Connect accounts when `PAYMENTS_PROVIDER=stripe` and instant sandbox
 * Connect accounts when `PAYMENTS_PROVIDER=sandbox`.
 */
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { now } from "@/lib/clock";
import { appUrl, env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { newToken } from "@/lib/ids";
import { audit, type AuditActor } from "@/server/audit";

export type ConnectOrgKind = "sgo" | "business";

export interface ConnectOnboardingInput {
  orgId: string;
  orgKind: ConnectOrgKind;
  returnUrl?: string;
  refreshUrl?: string;
  actor: AuditActor;
  /** Optional test fetch override. */
  fetch?: typeof fetch;
}

export interface ConnectAccountStatus {
  orgId: string;
  orgKind: ConnectOrgKind;
  accountId: string | null;
  connected: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  simulated: boolean;
  onboardingUrl?: string | null;
}

function formEncode(entries: Array<[string, string]>): string {
  const params = new URLSearchParams();
  for (const [k, v] of entries) params.append(k, v);
  return params.toString();
}

async function stripeConnectCall(
  secretKey: string,
  path: string,
  init: { method?: string; form?: Array<[string, string]>; fetch?: typeof fetch } = {},
): Promise<Record<string, unknown>> {
  const fetchImpl = init.fetch ?? globalThis.fetch;
  const res = await fetchImpl(`https://api.stripe.com/v1${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      Accept: "application/json",
      ...(init.form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: init.form ? formEncode(init.form) : undefined,
  });
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const msg = (json.error as { message?: string } | undefined)?.message ?? `Stripe Connect ${path} failed (${res.status})`;
    throw new AppError("not_available", msg, { reason: "stripe_connect_error", status: res.status });
  }
  return json;
}

/**
 * Starts or resumes Stripe Connect Express onboarding for an SGO or partner business.
 * Persists the resulting `acct_...` id onto `sgo_profiles.payments_account_id` or
 * `business_profiles.payout_account_id` and audits the action.
 */
export async function startStripeConnectOnboarding(input: ConnectOnboardingInput): Promise<ConnectAccountStatus> {
  const db = await getDb();
  const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, input.orgId)).limit(1);
  if (!org || org.type !== input.orgKind) throw notFound("Organization");

  let existingAccountId: string | null = null;
  let email: string | null = null;
  let displayName = org.name;

  if (input.orgKind === "sgo") {
    const [p] = await db.select().from(schema.sgoProfiles).where(eq(schema.sgoProfiles.orgId, input.orgId)).limit(1);
    if (!p) throw notFound("SGO profile");
    existingAccountId = p.paymentsAccountId;
    email = p.supportEmail;
    displayName = p.legalName || p.displayName;
  } else {
    const [p] = await db.select().from(schema.businessProfiles).where(eq(schema.businessProfiles.orgId, input.orgId)).limit(1);
    if (!p) throw notFound("Business profile");
    existingAccountId = p.payoutAccountId;
    email = p.billingEmail;
    displayName = p.displayName;
  }

  const e = env();
  const defaultReturn = appUrl(input.orgKind === "sgo" ? "/sgo/settings" : "/partner/settings");
  const returnUrl = input.returnUrl || defaultReturn;
  const refreshUrl = input.refreshUrl || defaultReturn;

  if (e.PAYMENTS_PROVIDER !== "stripe" || !e.STRIPE_SECRET_KEY) {
    const accountId = existingAccountId ?? `acct_sbx_${newToken(10)}`;
    if (!existingAccountId) {
      if (input.orgKind === "sgo") {
        await db.update(schema.sgoProfiles).set({ paymentsAccountId: accountId, updatedAt: now() }).where(eq(schema.sgoProfiles.orgId, input.orgId));
      } else {
        await db.update(schema.businessProfiles).set({ payoutAccountId: accountId, updatedAt: now() }).where(eq(schema.businessProfiles.orgId, input.orgId));
      }
    }
    await audit({
      actor: input.actor,
      orgId: input.orgId,
      action: "payments.connect_onboarding_started",
      target: { type: "organization", id: input.orgId },
      metadata: { orgKind: input.orgKind, accountId, simulated: true },
    });
    return {
      orgId: input.orgId,
      orgKind: input.orgKind,
      accountId,
      connected: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      simulated: true,
      onboardingUrl: returnUrl,
    };
  }

  let accountId = existingAccountId;
  if (!accountId || accountId.startsWith("acct_sbx_")) {
    const form: Array<[string, string]> = [
      ["type", "express"],
      ["country", "US"],
      ["business_type", input.orgKind === "sgo" ? "non_profit" : "company"],
      ["capabilities[card_payments][requested]", "true"],
      ["capabilities[transfers][requested]", "true"],
      ["business_profile[name]", displayName.slice(0, 100)],
      ["metadata[passport_org_id]", input.orgId],
      ["metadata[passport_org_kind]", input.orgKind],
    ];
    if (email) form.push(["email", email]);
    const created = await stripeConnectCall(e.STRIPE_SECRET_KEY, "/accounts", { method: "POST", form, fetch: input.fetch });
    if (typeof created.id !== "string") throw new AppError("not_available", "Stripe Connect did not return an account id");
    accountId = created.id;
    if (input.orgKind === "sgo") {
      await db.update(schema.sgoProfiles).set({ paymentsAccountId: accountId, updatedAt: now() }).where(eq(schema.sgoProfiles.orgId, input.orgId));
    } else {
      await db.update(schema.businessProfiles).set({ payoutAccountId: accountId, updatedAt: now() }).where(eq(schema.businessProfiles.orgId, input.orgId));
    }
  }

  const link = await stripeConnectCall(e.STRIPE_SECRET_KEY, "/account_links", {
    method: "POST",
    fetch: input.fetch,
    form: [
      ["account", accountId],
      ["refresh_url", refreshUrl],
      ["return_url", returnUrl],
      ["type", "account_onboarding"],
    ],
  });

  await audit({
    actor: input.actor,
    orgId: input.orgId,
    action: "payments.connect_onboarding_started",
    target: { type: "organization", id: input.orgId },
    metadata: { orgKind: input.orgKind, accountId, simulated: false },
  });

  return {
    orgId: input.orgId,
    orgKind: input.orgKind,
    accountId,
    connected: false,
    chargesEnabled: false,
    payoutsEnabled: false,
    detailsSubmitted: false,
    simulated: !e.STRIPE_SECRET_KEY.startsWith("sk_live_"),
    onboardingUrl: typeof link.url === "string" ? link.url : null,
  };
}

/** Reads the live Stripe Connect capability status for an SGO or business. */
export async function syncStripeConnectStatus(
  input: { orgId: string; orgKind: ConnectOrgKind; fetch?: typeof fetch },
): Promise<ConnectAccountStatus> {
  const db = await getDb();
  let accountId: string | null = null;
  if (input.orgKind === "sgo") {
    const [p] = await db.select({ paymentsAccountId: schema.sgoProfiles.paymentsAccountId }).from(schema.sgoProfiles).where(eq(schema.sgoProfiles.orgId, input.orgId)).limit(1);
    accountId = p?.paymentsAccountId ?? null;
  } else {
    const [p] = await db.select({ payoutAccountId: schema.businessProfiles.payoutAccountId }).from(schema.businessProfiles).where(eq(schema.businessProfiles.orgId, input.orgId)).limit(1);
    accountId = p?.payoutAccountId ?? null;
  }

  if (!accountId) {
    return {
      orgId: input.orgId,
      orgKind: input.orgKind,
      accountId: null,
      connected: false,
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      simulated: env().PAYMENTS_PROVIDER !== "stripe",
    };
  }

  if (accountId.startsWith("acct_sbx_") || env().PAYMENTS_PROVIDER !== "stripe" || !env().STRIPE_SECRET_KEY) {
    return {
      orgId: input.orgId,
      orgKind: input.orgKind,
      accountId,
      connected: true,
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      simulated: true,
    };
  }

  const acct = await stripeConnectCall(env().STRIPE_SECRET_KEY!, `/accounts/${encodeURIComponent(accountId)}`, { fetch: input.fetch });
  const chargesEnabled = Boolean(acct.charges_enabled);
  const payoutsEnabled = Boolean(acct.payouts_enabled);
  const detailsSubmitted = Boolean(acct.details_submitted);
  return {
    orgId: input.orgId,
    orgKind: input.orgKind,
    accountId,
    connected: detailsSubmitted && (chargesEnabled || payoutsEnabled),
    chargesEnabled,
    payoutsEnabled,
    detailsSubmitted,
    simulated: !env().STRIPE_SECRET_KEY!.startsWith("sk_live_"),
  };
}
