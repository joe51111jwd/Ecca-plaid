/**
 * Embedded AP Payout Partner adapter (Payabli / Melio / Checkbook / generic AP disbursement partner).
 *
 * Supports both single-use virtual cards (cardholder = SGO) and direct ACH/check/instant vendor payouts
 * via a clean JSON REST interface + HMAC-SHA256 webhook verification (`X-Disbursement-Signature`).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { addMs, MS, now } from "@/lib/clock";
import { env } from "@/lib/env";
import { AppError, badRequest } from "@/lib/errors";
import type {
  CardSecret,
  CreatedPayout,
  DisbursementProvider,
  IssueCardInput,
  IssuedCard,
  ProviderPaymentStatus,
  VendorPayoutInput,
} from "../provider";

export interface ApPayoutConfig {
  baseUrl: string;
  apiKey: string;
  webhookSecret?: string | null;
  providerLabel?: string;
  fetch?: typeof fetch;
}

export interface ApPayoutWebhookEvent {
  providerRef: string;
  disbursementId: string | null;
  status: ProviderPaymentStatus;
  settledAmountCents: number | null;
  reason: string | null;
}

function normalizeStatus(raw: unknown): ProviderPaymentStatus {
  const s = String(raw ?? "").toLowerCase();
  if (s === "settled" || s === "paid" || s === "completed" || s === "captured") return "settled";
  if (s === "issued" || s === "active") return "issued";
  if (s === "failed" || s === "declined" || s === "rejected") return "failed";
  if (s === "canceled" || s === "cancelled" || s === "voided") return "canceled";
  if (s === "returned" || s === "reversed" || s === "bounced") return "returned";
  return "processing";
}

export function verifyApPayoutWebhook(
  rawBody: string,
  headers: { get(name: string): string | null },
  secret: string,
): ApPayoutWebhookEvent {
  const sig = headers.get("x-disbursement-signature") ?? headers.get("X-Disbursement-Signature");
  if (!sig) throw new AppError("unauthenticated", "Missing X-Disbursement-Signature header");
  const provided = sig.startsWith("sha256=") ? sig.slice(7) : sig;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  if (provided.length !== expected.length || !timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"))) {
    throw new AppError("unauthenticated", "Invalid disbursement webhook signature");
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    throw badRequest("Malformed disbursement webhook JSON");
  }
  const providerRef = typeof body.provider_ref === "string" ? body.provider_ref : typeof body.id === "string" ? body.id : null;
  if (!providerRef) throw badRequest("Webhook missing provider_ref");
  const settledAmountCents =
    typeof body.settled_amount_cents === "number" && Number.isSafeInteger(body.settled_amount_cents) ? body.settled_amount_cents : null;
  return {
    providerRef,
    disbursementId: typeof body.disbursement_id === "string" ? body.disbursement_id : null,
    status: normalizeStatus(body.status),
    settledAmountCents,
    reason: typeof body.reason === "string" ? body.reason : null,
  };
}

export function createApPayoutProvider(cfg: ApPayoutConfig): DisbursementProvider {
  const baseUrl = cfg.baseUrl.replace(/\/$/, "");
  const fetchImpl = cfg.fetch ?? globalThis.fetch;
  const label = cfg.providerLabel || "AP Payout Partner";

  async function request(path: string, init: { method?: string; body?: unknown; idempotencyKey?: string } = {}): Promise<Record<string, unknown>> {
    const res = await fetchImpl(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: "application/json",
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      const msg = typeof json.message === "string" ? json.message : `${label} ${path} failed (${res.status})`;
      throw new AppError("not_available", msg, { reason: "ap_payout_error", status: res.status });
    }
    return json;
  }

  return {
    name: "ap_payout",
    simulated: baseUrl.includes("sandbox"),

    async issueCard(input: IssueCardInput): Promise<IssuedCard> {
      const res = await request("/v1/cards", {
        method: "POST",
        idempotencyKey: `ap-card:${input.disbursementId}`,
        body: {
          disbursement_id: input.disbursementId,
          amount_cents: input.amountCents,
          currency: "USD",
          single_use: true,
          expires_at: input.expiresAt.toISOString(),
          cardholder: { sgo_org_id: input.cardholder.sgoOrgId, name: input.cardholder.name },
          merchant_lock: input.merchantLock,
        },
      });
      const providerRef = typeof res.id === "string" ? res.id : null;
      const last4 = typeof res.last4 === "string" ? res.last4 : null;
      if (!providerRef || !last4) throw new AppError("not_available", `${label} returned an incomplete virtual card`);
      return {
        providerRef,
        brand: typeof res.brand === "string" ? res.brand : "VirtualCard",
        last4,
        expMonth: Number(res.exp_month ?? input.expiresAt.getUTCMonth() + 1),
        expYear: Number(res.exp_year ?? input.expiresAt.getUTCFullYear()),
      };
    },

    async revealCard(providerRef: string): Promise<CardSecret> {
      const res = await request(`/v1/cards/${encodeURIComponent(providerRef)}/secret`, { method: "POST" });
      const number = typeof res.number === "string" ? res.number : null;
      const cvc = typeof res.cvc === "string" ? res.cvc : null;
      if (!number || !cvc) throw new AppError("not_available", `${label} did not return card credentials`);
      return { number, cvc };
    },

    async cancelCard(providerRef: string): Promise<void> {
      await request(`/v1/cards/${encodeURIComponent(providerRef)}/cancel`, { method: "POST" });
    },

    async createVendorPayout(input: VendorPayoutInput): Promise<CreatedPayout> {
      const res = await request("/v1/payouts", {
        method: "POST",
        idempotencyKey: `ap-payout:${input.disbursementId}`,
        body: {
          disbursement_id: input.disbursementId,
          amount_cents: input.payoutCents,
          currency: "USD",
          speed: input.speed,
          payee: input.payee,
        },
      });
      const providerRef = typeof res.id === "string" ? res.id : null;
      if (!providerRef) throw new AppError("not_available", `${label} did not return a payout reference`);
      return {
        providerRef,
        status: normalizeStatus(res.status ?? "processing"),
        settlesAt:
          typeof res.settles_at === "string" ? new Date(res.settles_at) : addMs(now(), input.speed === "instant" ? MS.hour : 2 * MS.day),
        accountLabel: typeof res.account_label === "string" ? res.account_label : `${label} (${input.payee.legalName})`,
      };
    },

    async status(providerRef: string): Promise<{ status: ProviderPaymentStatus }> {
      const res = await request(`/v1/disbursements/${encodeURIComponent(providerRef)}`);
      return { status: normalizeStatus(res.status) };
    },
  };
}

export function apPayoutProviderFromEnv(): DisbursementProvider {
  const e = env();
  if (!e.AP_PAYOUT_BASE_URL || !e.AP_PAYOUT_API_KEY) {
    throw new AppError("not_available", "Embedded AP payout provider requires AP_PAYOUT_BASE_URL and AP_PAYOUT_API_KEY.", { reason: "provider_disabled" });
  }
  return createApPayoutProvider({
    baseUrl: e.AP_PAYOUT_BASE_URL,
    apiKey: e.AP_PAYOUT_API_KEY,
    webhookSecret: e.AP_PAYOUT_WEBHOOK_SECRET ?? null,
    providerLabel: e.AP_PAYOUT_PROVIDER_NAME,
  });
}
