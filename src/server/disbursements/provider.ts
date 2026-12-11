/**
 * The card and payout provider. Card issuing and vendor payouts need a contracted partner that brings a bank; none
 * exists, so the only implementation is a sandbox that simulates and holds no state of its own. It fails closed: the
 * service refuses cards and payouts for live requests, in production, and when DISBURSEMENTS_PROVIDER is "disabled"
 * (paymentPartnerAvailability). Recorded payments (the SGO's own bank) never touch a provider.
 *
 * Card numbers are never stored anywhere. The sandbox returns a brand ("Sandbox"), the last four digits and the
 * expiry; its display number is derived from the card reference on demand, starts with zeros and always fails the
 * Luhn check, so it can never be mistaken for, or used as, a real card.
 */
import { addMs, now } from "@/lib/clock";
import { sha256Hex } from "@/lib/crypto";
import { env, isProd } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { newToken } from "@/lib/ids";
import type { CardMerchantLock, Mode, VendorPayoutSpeed } from "@/db/schema";
import { paymentPartnerAvailability } from "@/server/requests";
import { SANDBOX_PAYOUT_SETTLE_MS } from "./policy";
import { apPayoutProviderFromEnv } from "./providers/ap-payout";
import { stripeConnectDisbursementProviderFromEnv } from "./providers/stripe-connect";
import { stripeIssuingProviderFromEnv } from "./providers/stripe-issuing";

export type ProviderPaymentStatus = "issued" | "processing" | "settled" | "failed" | "canceled" | "returned";

export interface IssueCardInput {
  disbursementId: string;
  /** The card's limit: exactly the amount to pay. */
  amountCents: number;
  merchantLock: CardMerchantLock;
  expiresAt: Date;
  /** The cardholder is always the SGO, never the family. */
  cardholder: { sgoOrgId: string; name: string };
}

export interface IssuedCard {
  providerRef: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

/** The secret part of a card, fetched from the provider only when an SGO owner or admin reveals it. Never stored. */
export interface CardSecret {
  number: string;
  cvc: string;
}

export interface VendorPayoutInput {
  disbursementId: string;
  /** What the vendor receives (the amount paid, less a fee only if the vendor chose the instant payout). */
  payoutCents: number;
  speed: VendorPayoutSpeed;
  payee: { legalName: string };
  /** Connected payout account id (e.g. Stripe Connect acct_...), when the vendor is connected. */
  destinationAccountId?: string | null;
}

export interface CreatedPayout {
  providerRef: string;
  status: ProviderPaymentStatus;
  /** When the provider expects it to settle. */
  settlesAt: Date;
  /** A display label for the account the payout goes to. */
  accountLabel: string;
}

export type ActiveDisbursementProviderName = "sandbox" | "stripe_issuing" | "stripe_connect" | "ap_payout";

export interface DisbursementProvider {
  readonly name: ActiveDisbursementProviderName;
  /** True when nothing real happens. Every screen and export labels such payments. */
  readonly simulated: boolean;
  issueCard(input: IssueCardInput): Promise<IssuedCard>;
  revealCard(providerRef: string): Promise<CardSecret>;
  cancelCard(providerRef: string): Promise<void>;
  createVendorPayout(input: VendorPayoutInput): Promise<CreatedPayout>;
  status(providerRef: string): Promise<{ status: ProviderPaymentStatus }>;
}

/* ------------------------------------------------------------------------------------------- luhn */

/** The Luhn check digit test over a string of digits. Pure. */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function digitsFrom(seed: string, count: number): string {
  let out = "";
  let block = sha256Hex(seed);
  while (out.length < count) {
    for (const ch of block) {
      const n = parseInt(ch, 16);
      if (n < 10 && out.length < count) out += String(n);
    }
    block = sha256Hex(block);
  }
  return out;
}

/**
 * The sandbox card's display number for a reference: 16 digits starting "0000", ending in the card's last four, and
 * never passing the Luhn check (a digit in the middle is changed if it would). Pure.
 */
export function sandboxCardNumber(providerRef: string): string {
  const last4 = digitsFrom(`${providerRef}:last4`, 4);
  const middle = digitsFrom(`${providerRef}:middle`, 8);
  let n = `0000${middle}${last4}`;
  if (luhnValid(n)) n = `${n.slice(0, 11)}${(Number(n[11]) + 1) % 10}${n.slice(12)}`;
  return n;
}

/* ---------------------------------------------------------------------------------------- sandbox */

const CARD_REF = /^sbx_card_[A-Za-z0-9_-]{16,}$/;
const PAYOUT_REF = /^sbx_po_(\d{10,16})_[A-Za-z0-9_-]{16,}$/;

/** The sandbox provider: simulates; keeps no state (a payout's settle time is in its reference). */
export const sandboxProvider: DisbursementProvider = {
  name: "sandbox",
  simulated: true,
  async issueCard(input) {
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) throw new AppError("internal", "Sandbox card needs a positive limit");
    const providerRef = `sbx_card_${newToken(16)}`;
    return {
      providerRef,
      brand: "Sandbox",
      last4: sandboxCardNumber(providerRef).slice(-4),
      expMonth: input.expiresAt.getUTCMonth() + 1,
      expYear: input.expiresAt.getUTCFullYear(),
    };
  },
  async revealCard(providerRef) {
    if (!CARD_REF.test(providerRef)) throw new AppError("internal", "Unknown sandbox card");
    return { number: sandboxCardNumber(providerRef), cvc: "000" };
  },
  async cancelCard(providerRef) {
    if (!CARD_REF.test(providerRef)) throw new AppError("internal", "Unknown sandbox card");
  },
  async createVendorPayout(input) {
    if (!Number.isSafeInteger(input.payoutCents) || input.payoutCents <= 0) throw new AppError("internal", "Sandbox payout needs a positive amount");
    const settlesAt = addMs(now(), SANDBOX_PAYOUT_SETTLE_MS[input.speed]);
    return { providerRef: `sbx_po_${settlesAt.getTime()}_${newToken(16)}`, status: "processing", settlesAt, accountLabel: "Sandbox account (simulated)" };
  },
  async status(providerRef) {
    if (CARD_REF.test(providerRef)) return { status: "issued" };
    const m = PAYOUT_REF.exec(providerRef);
    if (!m) throw new AppError("internal", "Unknown sandbox reference");
    return { status: now().getTime() >= Number(m[1]) ? "settled" : "processing" };
  },
};

/** When a sandbox payout reference says it settles. Null for anything else. */
export function sandboxPayoutSettlesAt(providerRef: string): Date | null {
  const m = PAYOUT_REF.exec(providerRef);
  return m ? new Date(Number(m[1])) : null;
}

let override: DisbursementProvider | null = null;

/** Test-only: replace the provider (for example with one that fails). Refused in production. */
export function setDisbursementProviderForTests(p: DisbursementProvider | null): void {
  if (isProd() || process.env.NODE_ENV === "production") throw new Error("setDisbursementProviderForTests is not allowed in production");
  override = p;
}

/**
 * The provider for a card or payout in `mode`, or an AppError "not_available" when unconfigured or mode-mismatched.
 */
export function requireDisbursementProvider(mode: Mode): DisbursementProvider {
  const availability = paymentPartnerAvailability(mode);
  if (!availability.available) throw new AppError("not_available", availability.message, { reason: availability.reason });
  if (override) return override;
  const configured = env().DISBURSEMENTS_PROVIDER;
  if (configured === "sandbox") return sandboxProvider;
  if (configured === "stripe_issuing") return stripeIssuingProviderFromEnv();
  if (configured === "stripe_connect") return stripeConnectDisbursementProviderFromEnv();
  if (configured === "ap_payout") return apPayoutProviderFromEnv();
  throw new AppError("not_available", "No card or payout provider is configured.", { reason: "provider_disabled" });
}

/** The provider that created an existing payment (for status, reveal and cancel), regardless of today's availability. */
export function providerFor(name: string): DisbursementProvider {
  if (override && override.name === name) return override;
  if (name === "sandbox") return override ?? sandboxProvider;
  if (name === "stripe_issuing") return stripeIssuingProviderFromEnv();
  if (name === "stripe_connect") return stripeConnectDisbursementProviderFromEnv();
  if (name === "ap_payout") return apPayoutProviderFromEnv();
  throw new AppError("internal", `No provider "${name}"`);
}
