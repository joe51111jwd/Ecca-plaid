import { formatUsd } from "@/lib/money";
import type { VendorDisputeCode } from "@/db/schema";
import { familyDate } from "@/server/requests";

/**
 * Words sent to vendors and SGO staff about payments. The vendor email carries no student or family name (the page
 * behind the link shows the student's name and the reference, nothing more about the family). A sandbox payment says
 * plainly that no money moves.
 */

export interface EmailCopy {
  subject: string;
  heading: string;
  paragraphs: string[];
  cta: string;
}

export function vendorPayLinkEmailCopy(ctx: { sgoName: string; vendorName: string; amountCents: number; reference: string; expiresAt: Date; sandbox: boolean }): EmailCopy {
  const amount = formatUsd(ctx.amountCents, { cents: true });
  return {
    subject: `${ctx.sgoName} wants to pay ${ctx.vendorName} ${amount}${ctx.sandbox ? " (sandbox)" : ""}`,
    heading: "A scholarship payment is waiting for you",
    paragraphs: [
      `${ctx.sgoName}, a scholarship organization, approved a payment of ${amount} to ${ctx.vendorName} for a student's expense, reference ${ctx.reference}.`,
      "To receive it, open the link, confirm three short statements and choose how to be paid. You do not need an account, and the standard payout is free.",
      `The link works once and expires on ${familyDate(ctx.expiresAt, "en")}. If this payment is not yours, or the amount is wrong, say so on the same page.`,
      ...(ctx.sandbox ? ["This is a sandbox test: no money will move."] : []),
    ],
    cta: "Review the payment",
  };
}

const DISPUTE_TEXT: Readonly<Record<VendorDisputeCode, string>> = Object.freeze({
  not_ours: "the vendor says this payment is not theirs",
  amount_wrong: "the vendor says the amount is wrong",
});

/** To the SGO's reviewers when a vendor disputes a payment link. No names: the dashboard shows them to signed-in staff. */
export function vendorDisputeEmailCopy(ctx: { requestId: string; code: VendorDisputeCode; sandbox: boolean }): EmailCopy {
  return {
    subject: `A vendor disputed a payment${ctx.sandbox ? " (sandbox)" : ""}`,
    heading: "A vendor disputed a payment link",
    paragraphs: [`For request ${ctx.requestId}, ${DISPUTE_TEXT[ctx.code]}. The payment was canceled; nothing was paid.`, "Review the request before paying it another way."],
    cta: "Open the request",
  };
}

export function disputeText(code: VendorDisputeCode): string {
  return DISPUTE_TEXT[code];
}
