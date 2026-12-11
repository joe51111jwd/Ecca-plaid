/**
 * Stripe Connect vendor payout provider: sends direct vendor payouts/transfers to connected vendor
 * or school Stripe accounts (and falls back to Stripe Issuing for single-use cards when enabled).
 */
import { addMs, MS, now } from "@/lib/clock";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import type {
  CardSecret,
  CreatedPayout,
  DisbursementProvider,
  IssuedCard,
  ProviderPaymentStatus,
  VendorPayoutInput,
} from "../provider";

export interface StripeConnectDisbursementConfig {
  secretKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

function formEncode(entries: Array<[string, string]>): string {
  const params = new URLSearchParams();
  for (const [k, v] of entries) params.append(k, v);
  return params.toString();
}

export function createStripeConnectDisbursementProvider(cfg: StripeConnectDisbursementConfig): DisbursementProvider {
  const baseUrl = (cfg.baseUrl ?? "https://api.stripe.com/v1").replace(/\/$/, "");
  const fetchImpl = cfg.fetch ?? globalThis.fetch;
  const simulated = !cfg.secretKey.startsWith("sk_live_");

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
      const msg = (json.error as { message?: string } | undefined)?.message ?? `Stripe Connect ${path} failed (${res.status})`;
      throw new AppError("not_available", msg, { reason: "stripe_connect_error", status: res.status });
    }
    return json;
  }

  return {
    name: "stripe_connect",
    simulated,

    async issueCard(): Promise<IssuedCard> {
      throw new AppError("not_available", "Single-use cards require DISBURSEMENTS_PROVIDER=stripe_issuing (or ap_payout).", { reason: "cards_not_supported" });
    },

    async revealCard(): Promise<CardSecret> {
      throw new AppError("not_available", "Stripe Connect payout provider does not issue cards.");
    },

    async cancelCard(): Promise<void> {
      throw new AppError("not_available", "Stripe Connect payout provider does not issue cards.");
    },

    async createVendorPayout(input: VendorPayoutInput): Promise<CreatedPayout> {
      if (input.destinationAccountId) {
        const transfer = await stripeRequest("/transfers", {
          method: "POST",
          idempotencyKey: `connect-transfer:${input.disbursementId}`,
          form: [
            ["amount", String(input.payoutCents)],
            ["currency", "usd"],
            ["destination", input.destinationAccountId],
            ["description", `Scholarship payment to ${input.payee.legalName}`.slice(0, 200)],
            ["metadata[disbursement_id]", input.disbursementId],
          ],
        });
        const id = typeof transfer.id === "string" ? transfer.id : null;
        if (!id) throw new AppError("not_available", "Stripe Connect did not return a transfer id");
        return {
          providerRef: id,
          status: "settled",
          settlesAt: now(),
          accountLabel: `Stripe Connect (${input.destinationAccountId})`,
        };
      }

      const payout = await stripeRequest("/payouts", {
        method: "POST",
        idempotencyKey: `connect-payout:${input.disbursementId}`,
        form: [
          ["amount", String(input.payoutCents)],
          ["currency", "usd"],
          ["method", input.speed === "instant" ? "instant" : "standard"],
          ["description", `Scholarship payout to ${input.payee.legalName}`.slice(0, 200)],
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
      if (providerRef.startsWith("tr_")) {
        const tr = await stripeRequest(`/transfers/${encodeURIComponent(providerRef)}`);
        return { status: tr.reversed ? "returned" : "settled" };
      }
      const po = await stripeRequest(`/payouts/${encodeURIComponent(providerRef)}`);
      if (po.status === "paid") return { status: "settled" };
      if (po.status === "failed") return { status: "failed" };
      if (po.status === "canceled") return { status: "canceled" };
      return { status: "processing" };
    },
  };
}

export function stripeConnectDisbursementProviderFromEnv(): DisbursementProvider {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new AppError("not_available", "Stripe Connect payouts require STRIPE_SECRET_KEY.", { reason: "provider_disabled" });
  return createStripeConnectDisbursementProvider({ secretKey: key });
}
