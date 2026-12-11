/**
 * Stripe Issuing disbursement provider: single-use virtual cards for qualified K-12 expenses.
 *
 * Compliance invariants:
 *  - Cardholder is ALWAYS the SGO (type: "company"), NEVER the family.
 *  - Exact all-time spending limit = approved `amountCents`.
 *  - Card number and CVC are NEVER stored in Postgres; fetched on demand via Stripe expand on reveal.
 *  - Uses Stripe REST API over fetch (zero hidden global SDK state, cleanly mockable in tests).
 */
import { addMs, MS, now } from "@/lib/clock";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import type {
  CardSecret,
  CreatedPayout,
  DisbursementProvider,
  IssueCardInput,
  IssuedCard,
  ProviderPaymentStatus,
  VendorPayoutInput,
} from "../provider";

export interface StripeIssuingConfig {
  secretKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

function formEncode(entries: Array<[string, string]>): string {
  const params = new URLSearchParams();
  for (const [k, v] of entries) params.append(k, v);
  return params.toString();
}

export function createStripeIssuingProvider(cfg: StripeIssuingConfig): DisbursementProvider {
  const baseUrl = (cfg.baseUrl ?? "https://api.stripe.com/v1").replace(/\/$/, "");
  const fetchImpl = cfg.fetch ?? globalThis.fetch;
  const simulated = !cfg.secretKey.startsWith("sk_live_");
  const cardholderCache = new Map<string, string>();

  async function stripeRequest(
    path: string,
    init: { method?: string; form?: Array<[string, string]>; idempotencyKey?: string } = {},
  ): Promise<Record<string, unknown>> {
    const res = await fetchImpl(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${cfg.secretKey}`,
        Accept: "application/json",
        ...(init.form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.form ? formEncode(init.form) : undefined,
    });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      const msg = (json.error as { message?: string } | undefined)?.message ?? `Stripe Issuing ${path} failed (${res.status})`;
      throw new AppError("not_available", msg, { reason: "stripe_issuing_error", status: res.status });
    }
    return json;
  }

  async function ensureSgoCardholder(sgoOrgId: string, name: string): Promise<string> {
    const cached = cardholderCache.get(sgoOrgId);
    if (cached) return cached;
    const ch = await stripeRequest("/issuing/cardholders", {
      method: "POST",
      idempotencyKey: `sgo-cardholder:${sgoOrgId}`,
      form: [
        ["type", "company"],
        ["name", name.slice(0, 24) || "Scholarship Org"],
        ["status", "active"],
        ["billing[address][line1]", "100 Scholarship Way"],
        ["billing[address][city]", "Austin"],
        ["billing[address][state]", "TX"],
        ["billing[address][postal_code]", "78701"],
        ["billing[address][country]", "US"],
        ["metadata[sgo_org_id]", sgoOrgId],
      ],
    });
    const id = typeof ch.id === "string" ? ch.id : null;
    if (!id) throw new AppError("not_available", "Stripe Issuing did not return a cardholder id");
    cardholderCache.set(sgoOrgId, id);
    return id;
  }

  return {
    name: "stripe_issuing",
    simulated,

    async issueCard(input: IssueCardInput): Promise<IssuedCard> {
      const cardholderId = await ensureSgoCardholder(input.cardholder.sgoOrgId, input.cardholder.name);
      const card = await stripeRequest("/issuing/cards", {
        method: "POST",
        idempotencyKey: `issuing-card:${input.disbursementId}`,
        form: [
          ["cardholder", cardholderId],
          ["currency", "usd"],
          ["type", "virtual"],
          ["status", "active"],
          ["spending_controls[spending_limits][0][amount]", String(input.amountCents)],
          ["spending_controls[spending_limits][0][interval]", "all_time"],
          ["metadata[disbursement_id]", input.disbursementId],
          ["metadata[sgo_org_id]", input.cardholder.sgoOrgId],
          ["metadata[merchant_lock_name]", input.merchantLock.name.slice(0, 200)],
          ...(input.merchantLock.host ? [["metadata[merchant_lock_host]", input.merchantLock.host.slice(0, 200)] as [string, string]] : []),
        ],
      });
      const id = typeof card.id === "string" ? card.id : null;
      const last4 = typeof card.last4 === "string" ? card.last4 : null;
      if (!id || !last4) throw new AppError("not_available", "Stripe Issuing returned an incomplete card");
      return {
        providerRef: id,
        brand: typeof card.brand === "string" ? card.brand : "Visa",
        last4,
        expMonth: Number(card.exp_month ?? input.expiresAt.getUTCMonth() + 1),
        expYear: Number(card.exp_year ?? input.expiresAt.getUTCFullYear()),
      };
    },

    async revealCard(providerRef: string): Promise<CardSecret> {
      const card = await stripeRequest(`/issuing/cards/${encodeURIComponent(providerRef)}?expand[]=number&expand[]=cvc`);
      const number = typeof card.number === "string" ? card.number : null;
      const cvc = typeof card.cvc === "string" ? card.cvc : null;
      if (!number || !cvc) throw new AppError("not_available", "Card details could not be revealed by Stripe Issuing");
      return { number, cvc };
    },

    async cancelCard(providerRef: string): Promise<void> {
      await stripeRequest(`/issuing/cards/${encodeURIComponent(providerRef)}`, {
        method: "POST",
        form: [["status", "canceled"]],
      });
    },

    async createVendorPayout(input: VendorPayoutInput): Promise<CreatedPayout> {
      const payout = await stripeRequest("/payouts", {
        method: "POST",
        idempotencyKey: `issuing-payout:${input.disbursementId}`,
        form: [
          ["amount", String(input.payoutCents)],
          ["currency", "usd"],
          ["method", input.speed === "instant" ? "instant" : "standard"],
          ["description", `Scholarship payment to ${input.payee.legalName}`.slice(0, 200)],
          ["metadata[disbursement_id]", input.disbursementId],
        ],
      });
      const id = typeof payout.id === "string" ? payout.id : null;
      if (!id) throw new AppError("not_available", "Stripe did not return a payout id");
      const status = payout.status === "paid" ? "settled" : payout.status === "failed" ? "failed" : payout.status === "canceled" ? "canceled" : "processing";
      return {
        providerRef: id,
        status,
        settlesAt: addMs(now(), input.speed === "instant" ? MS.hour : 2 * MS.day),
        accountLabel: `Stripe Payout (${input.payee.legalName})`,
      };
    },

    async status(providerRef: string): Promise<{ status: ProviderPaymentStatus }> {
      if (providerRef.startsWith("ic_")) {
        const card = await stripeRequest(`/issuing/cards/${encodeURIComponent(providerRef)}`);
        if (card.status === "canceled") return { status: "canceled" };
        // Check if a captured issuing transaction exists for this card
        const txns = await stripeRequest(`/issuing/transactions?card=${encodeURIComponent(providerRef)}&limit=1`);
        const list = Array.isArray(txns.data) ? txns.data : [];
        if (list.length > 0) return { status: "settled" };
        return { status: "issued" };
      }
      const po = await stripeRequest(`/payouts/${encodeURIComponent(providerRef)}`);
      if (po.status === "paid") return { status: "settled" };
      if (po.status === "failed") return { status: "failed" };
      if (po.status === "canceled") return { status: "canceled" };
      return { status: "processing" };
    },
  };
}

export function stripeIssuingProviderFromEnv(): DisbursementProvider {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new AppError("not_available", "Stripe Issuing requires STRIPE_SECRET_KEY.", { reason: "provider_disabled" });
  return createStripeIssuingProvider({ secretKey: key });
}
