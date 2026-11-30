import { mulDivRound } from "@/lib/money";
import type { SettingValue } from "@/server/settings";

/**
 * What each purchase-request fee structure would do to one payment, for the request-fee section of "Gates & fees".
 * Pure. Whatever the structure: the family pays nothing, the payment to the school or vendor is never reduced unless
 * the vendor itself chooses the instant payout after seeing the fee in dollars, and the SGO sees every fee.
 */

/** POLICY (display only): the payment used to illustrate the structures. Not a statistic and not a typical payment. */
export const ILLUSTRATIVE_PAYMENT_CENTS = 100_000;

export type RequestFees = SettingValue<"requests.fees">;
export type RequestFeeStructure = RequestFees["active"];

export interface RequestFeePreview {
  structure: RequestFeeStructure;
  title: string;
  /** Who would pay, in one line. */
  whoPays: string;
  explanation: string;
  isActive: boolean;
  /** The structure takes a fee but no rate is on file, so the illustration shows none. */
  rateMissing: boolean;
  rateBps: number;
  /** For an ILLUSTRATIVE_PAYMENT_CENTS payment. */
  lines: { sgoInvoicedCents: number; vendorFeeIfInstantCents: number; vendorReceivesStandardCents: number; vendorReceivesInstantCents: number; familyCents: 0 };
}

const TEXT: Readonly<Record<RequestFeeStructure, { title: string; whoPays: string; explanation: string }>> = Object.freeze({
  none: {
    title: "No fee",
    whoPays: "Nobody pays a platform fee.",
    explanation: "Payments for purchase requests carry no platform fee. This is the default and applies until counsel's memo is on file for another structure.",
  },
  sgo_invoiced: {
    title: "Invoiced to the SGO",
    whoPays: "The SGO, from administrative funds, on a separate invoice.",
    explanation: "A percentage of each settled payment is owed by the SGO and invoiced separately. The payment to the school or vendor is never reduced and no award pays it.",
  },
  vendor_instant_payout: {
    title: "Vendor-chosen instant payout",
    whoPays: "Only a vendor that chooses the instant payout, after seeing the fee in dollars.",
    explanation: "The standard payout stays free. A vendor may tick the instant payout and pay a percentage of it; nothing changes for the SGO or the family.",
  },
});

export function requestFeePreviews(fees: Pick<RequestFees, "active" | "sgoFeeBps" | "vendorInstantPayoutBps">, paymentCents: number = ILLUSTRATIVE_PAYMENT_CENTS): RequestFeePreview[] {
  return (["none", "sgo_invoiced", "vendor_instant_payout"] as const).map((structure) => {
    const rateBps = structure === "sgo_invoiced" ? fees.sgoFeeBps : structure === "vendor_instant_payout" ? fees.vendorInstantPayoutBps : 0;
    const sgoInvoicedCents = structure === "sgo_invoiced" ? mulDivRound(paymentCents, rateBps, 10_000) : 0;
    const vendorFeeIfInstantCents = structure === "vendor_instant_payout" ? mulDivRound(paymentCents, rateBps, 10_000) : 0;
    return {
      structure,
      ...TEXT[structure],
      isActive: fees.active === structure,
      rateMissing: structure !== "none" && rateBps === 0,
      rateBps,
      lines: { sgoInvoicedCents, vendorFeeIfInstantCents, vendorReceivesStandardCents: paymentCents, vendorReceivesInstantCents: paymentCents - vendorFeeIfInstantCents, familyCents: 0 },
    };
  });
}
