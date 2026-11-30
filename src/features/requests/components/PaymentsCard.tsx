import { Badge, Card, CardHeader, DateTime, Money, TextLink } from "@/components/ui";
import type { DisbursementView } from "@/server/disbursements";
import type { RequestDetail } from "@/server/requests";
import { DISBURSEMENT_STATUS, METHOD_LABEL, ROUTE_SHORT } from "../labels";

const RECEIPT_STATUS = { submitted: { label: "To review", tone: "warning" }, accepted: { label: "Accepted", tone: "success" }, rejected: { label: "Not accepted", tone: "neutral" } } as const;

/**
 * Everything paid, received and returned on the request, with every fee. The SGO always sees who is paid, by which
 * route, and each fee (the family's is always zero). Sandbox payments say they are simulated.
 */
export function PaymentsCard({ detail, disbursements, viewHref }: { detail: RequestDetail; disbursements: readonly DisbursementView[]; viewHref: (documentId: string) => string }) {
  const p = detail.payment;
  if (disbursements.length === 0 && p.receipts.length === 0 && p.refunds.length === 0) return null;
  return (
    <Card id="payments">
      <CardHeader title="Payments, receipts and returns" level={2} />
      {disbursements.length > 0 ? (
        <ul className="mt-3 space-y-3">
          {[...disbursements].reverse().map((d) => {
            const status = DISBURSEMENT_STATUS[d.status];
            return (
              <li key={d.id} className="rounded-card border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <Money cents={d.settledAmountCents ?? d.amountCents} showCents className="font-semibold" />
                    <span className="text-fg-muted">
                      {METHOD_LABEL[d.method]}
                      {d.method === "wallet_card" ? "" : ` · ${ROUTE_SHORT[d.route]}`}
                    </span>
                  </span>
                  <Badge tone={status.tone} size="sm">
                    {status.label}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-fg-muted">
                  {d.label}
                  {d.recorded?.externalReference ? ` Reference ${d.recorded.externalReference}${d.recorded.paidOn ? `, paid ${d.recorded.paidOn}` : ""}.` : ""}
                  {d.settledAt ? (
                    <>
                      {" "}
                      Settled <DateTime value={d.settledAt} format="date" />.
                    </>
                  ) : null}
                  {d.cancelReason ? ` Canceled: ${d.cancelReason}.` : ""}
                  {d.failureReason ? ` Failed: ${d.failureReason}.` : ""}
                </p>
                <p className="mt-1 text-xs text-fg-muted">
                  Fees: your organization <Money cents={d.fees.sgoFeeCents} showCents />
                  {d.fees.sgoFeeBps > 0 ? ` (${d.fees.sgoFeeBps / 100}%, invoiced separately)` : ""} · vendor <Money cents={d.fees.vendorFeeCents} showCents />
                  {d.payout?.speed === "instant" ? " (chose the instant payout)" : ""} · family <Money cents={d.fees.familyFeeCents} showCents />
                </p>
                {d.duplicateCheck ? <p className="mt-1 text-xs text-fg-muted">Duplicate check confirmed ({d.duplicateCheck.version}).</p> : null}
                {d.recorded?.proofDocumentId ? (
                  <p className="mt-1 text-xs">
                    <TextLink href={viewHref(d.recorded.proofDocumentId)}>Open your proof of payment</TextLink>
                  </p>
                ) : null}
                {d.vendorDispute ? <p className="mt-1 text-xs text-danger-fg">Vendor disputed: {d.vendorDispute.code === "not_ours" ? "not their request" : "the amount is wrong"}.</p> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {p.receipts.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-fg">Receipts</h3>
          <ul className="mt-2 divide-y divide-line text-sm">
            {p.receipts.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Money cents={r.amountCents} showCents />
                  {r.acceptedAmountCents !== null && r.acceptedAmountCents !== r.amountCents ? (
                    <span className="text-xs text-fg-muted">
                      accepted <Money cents={r.acceptedAmountCents} showCents />
                    </span>
                  ) : null}
                  <Badge tone={RECEIPT_STATUS[r.status].tone} size="sm">
                    {RECEIPT_STATUS[r.status].label}
                  </Badge>
                </span>
                <TextLink href={viewHref(r.documentId)}>Open</TextLink>
                {r.rejectReason ? <span className="w-full text-xs text-fg-muted wrap-anywhere">{r.rejectReason}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {p.refunds.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-fg">Returned to your organization</h3>
          <ul className="mt-2 divide-y divide-line text-sm">
            {p.refunds.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Money cents={f.amountCents} showCents />
                <span className="text-xs text-fg-muted">
                  {f.reference} · received {f.receivedOn}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-fg-muted">Under the proposed rules a return is income in the year it is received.</p>
        </div>
      ) : null}
    </Card>
  );
}
