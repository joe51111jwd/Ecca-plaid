import type { SgoRequestCounts } from "@/server/disbursements";
import type { AttentionItem } from "@/features/sgo/home";
import { formatUsd } from "@/lib/money";
import { REQUEST_PATHS } from "./paths";

/**
 * Purchase-request lines for "Needs your attention" on the SGO home page. Pure. Each line points at the queue tab
 * where the work is done; nothing here decides anything about a request.
 */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function requestAttentionItems(c: SgoRequestCounts): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (c.vendorDisputes > 0) {
    items.push({
      key: "requests_disputes",
      tone: "danger",
      title: `${plural(c.vendorDisputes, "vendor disputed a payment link", "vendors disputed payment links")}`,
      body: "The vendor said the request is not theirs or the amount is wrong. Look before paying again.",
      href: REQUEST_PATHS.queue("to_pay"),
      actionLabel: "Open approved requests",
    });
  }
  if (c.receiptsOverdue > 0) {
    items.push({
      key: "requests_receipts_overdue",
      tone: "danger",
      title: `${plural(c.receiptsOverdue, "receipt is", "receipts are")} overdue`,
      body: "The receipt window your organization set has passed. Follow up with the family or vendor.",
      href: REQUEST_PATHS.queue("receipts_due"),
      actionLabel: "Open receipts due",
    });
  }
  if (c.waitingForDecision > 0) {
    items.push({
      key: "requests_decide",
      tone: "warning",
      title: `${plural(c.waitingForDecision, "purchase request needs", "purchase requests need")} a decision`,
      body: "Families are waiting. An approval is your organization's own decision.",
      href: REQUEST_PATHS.queue("to_review"),
      actionLabel: "Open the request queue",
    });
  }
  if (c.receiptsToReview > 0) {
    items.push({
      key: "requests_receipts_review",
      tone: "warning",
      title: `${plural(c.receiptsToReview, "receipt is", "receipts are")} waiting for review`,
      body: "Accept each for the amount it verifies, or reject it with a reason.",
      href: REQUEST_PATHS.queue("receipts_due"),
      actionLabel: "Review receipts",
    });
  }
  if (c.refundsDue > 0) {
    items.push({
      key: "requests_refunds",
      tone: "warning",
      title: `${formatUsd(c.refundsDueCents, { cents: true })} to come back on ${plural(c.refundsDue, "request", "requests")}`,
      body: "Paid above the receipted cost. The school or vendor must return the excess to your organization.",
      href: REQUEST_PATHS.queue("receipts_due"),
      actionLabel: "See what is due back",
    });
  }
  if (c.approvedNotPaid > 0) {
    items.push({
      key: "requests_to_pay",
      tone: "info",
      title: `${plural(c.approvedNotPaid, "approved request", "approved requests")} to pay`,
      body: "Send the vendor a payment link, issue a single-use card, or record a payment your organization made.",
      href: REQUEST_PATHS.queue("to_pay"),
      actionLabel: "Open approved requests",
    });
  }
  return items;
}

/** Merges two attention lists, most urgent first, keeping each list's own order within a tone. Pure. */
export function mergeAttention(first: readonly AttentionItem[], second: readonly AttentionItem[]): AttentionItem[] {
  const rank = { danger: 0, warning: 1, info: 2 } as const;
  return [...first, ...second]
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank[a.item.tone] - rank[b.item.tone] || a.index - b.index)
    .map(({ item }) => item);
}
