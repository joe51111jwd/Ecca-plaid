import { Alert, Badge, Card, CardHeader, Checkbox, DateTime, Disclosure, Field, Input, Money, RadioGroup, Select, Textarea, TextLink } from "@/components/ui";
import type { Mode } from "@/db/schema";
import { centsToDollarsInput } from "@/features/admin/forms";
import { SgoActionForm } from "@/features/sgo/components/SgoActionForm";
import type { SgoFormAction } from "@/features/sgo/types";
import type { ReactNode } from "react";
import { DUPLICATE_CHECK_STATEMENT } from "@/server/disbursements";
import { PAYMENT_PARTNER_REQUIRED_MESSAGE, type ReceiptView } from "@/server/requests";
import { DISBURSEMENT_STATUS, ROUTE_LABEL } from "../labels";
import type { RequestScreen } from "../server/queries";
import { Reminders } from "./Reminders";
import { money, payOptions, paymentInFlight, splitRoutes, stageOf, type RequestPermissions } from "../view-model";

export interface RequestFormActions {
  approve: SgoFormAction;
  moreInfo: SgoFormAction;
  decline: SgoFormAction;
  sendPayLink: SgoFormAction;
  issueCard: SgoFormAction;
  revealCard: SgoFormAction;
  simulateCharge: SgoFormAction;
  /** Sandbox only: a vendor payout on its way arrives now. */
  simulatePayoutSettle: SgoFormAction;
  cancelPayment: SgoFormAction;
  withdraw: SgoFormAction;
  recordPayment: SgoFormAction;
  acceptReceipt: SgoFormAction;
  rejectReceipt: SgoFormAction;
  requireReceipt: SgoFormAction;
  addReceipt: SgoFormAction;
  recordRefund: SgoFormAction;
}

export interface ActionPanelProps {
  screen: RequestScreen;
  orgId: string;
  mode: Mode;
  today: string;
  permissions: RequestPermissions;
  actions: RequestFormActions;
  viewHref: (documentId: string) => string;
}

/** The fee terms in force, in one line: who would pay what. Never the family. */
export function feeLine(fees: RequestScreen["fees"]): string {
  switch (fees.active) {
    case "none":
      return "No platform fee applies. Families never pay a fee.";
    case "sgo_invoiced":
      return `Platform fee in force: ${fees.sgoFeeBps / 100}% of each payment, invoiced to your organization separately from administrative funds. The payment is not reduced; families never pay it.`;
    case "vendor_instant_payout":
      return `A vendor may choose an instant payout for ${fees.vendorInstantPayoutBps / 100}%, shown to it in dollars first; the standard payout is free. Your organization and the family pay nothing.`;
  }
}

/**
 * The right-hand panel of the request screen: only the actions the current state allows, each with one line on what
 * it does and the detail behind a disclosure. The services enforce every rule again.
 */
export function ActionPanel(props: ActionPanelProps) {
  const { screen, permissions } = props;
  const stage = stageOf(screen.detail, screen.disbursements);
  const viewOnly = !permissions.canDecide && !permissions.canPay;
  return (
    <Card id="actions" className="border-brand-line">
      {stage === "income_check" ? (
        <CardHeader title="Nothing to decide yet" level={2} description="The request reaches your queue when the household's income check is eligible." />
      ) : stage === "decide" ? (
        viewOnly ? <ViewOnly title="Decision" /> : <DecidePanel {...props} />
      ) : stage === "waiting_on_family" ? (
        <WaitingOnFamilyPanel {...props} />
      ) : stage === "reimbursement_receipt" || stage === "pay" ? (
        viewOnly ? <ViewOnly title="Payment" /> : <PayPanel {...props} receiptFirst={stage === "reimbursement_receipt"} />
      ) : stage === "in_flight" ? (
        <InFlightPanel {...props} />
      ) : stage === "after_payment" ? (
        <AfterPaymentPanel {...props} />
      ) : (
        <CardHeader title="Nothing more to do" level={2} description="This request is finished. Its history stays below and in the payments ledger." />
      )}
    </Card>
  );
}

function ViewOnly({ title }: { title: string }) {
  return <CardHeader title={title} level={2} description="Reviewers, admins and owners can act on this request. You can see everything here." />;
}

/* ------------------------------------------------------------------------------------------- decide */

function DecidePanel({ screen, orgId, mode, actions }: ActionPanelProps) {
  const d = screen.detail;
  const { allowed, notAllowed } = splitRoutes(d.routes);
  const verificationOk = d.verification?.status === "eligible" && d.verification.usable;
  return (
    <div className="space-y-4">
      <CardHeader title="Decide" level={2} description="Approve with an amount and a payment route, ask the family for more, or decline." />
      {!verificationOk ? (
        <Alert tone="warning">The household&apos;s income check is no longer eligible and unexpired. Ask the family to verify again before approving.</Alert>
      ) : null}
      {!d.category.allowedByPolicy ? <Alert tone="warning">Your settings do not take this kind of expense. Approving is refused until you change them.</Alert> : null}
      <Reminders reminders={d.reminders} />
      <SgoActionForm
        action={actions.approve}
        orgId={orgId}
        mode={mode}
        submitLabel="Approve"
        pendingText="Approving…"
        fieldLabels={{ amount: "Amount", route: "Route", duplicateNote: "Duplicate check", relatedPartyNote: "Related party", remindersRead: "Reminders", notes: "Notes" }}
        confirm={{ title: "Approve this request?", description: "The approval and its award are recorded as your organization's decision and the family is told. No money moves until you pay.", confirmLabel: "Approve" }}
      >
        <input type="hidden" name="requestId" value={d.request.id} />
        <Field label="Amount (USD)" hint={`At most the ${money(d.request.amountCents)} requested: the vendor's price for this student, never more.`}>
          <Input name="amount" inputMode="decimal" defaultValue={centsToDollarsInput(d.request.amountCents)} leading="$" />
        </Field>
        {allowed.length > 0 ? (
          <Field label="How it will be paid" as="group">
            <RadioGroup name="route" defaultValue={allowed.length === 1 ? allowed[0]!.route : undefined} options={allowed.map((r) => ({ value: r.route, label: ROUTE_LABEL[r.route], description: r.note }))} />
          </Field>
        ) : (
          <Alert tone="warning">No payment route is allowed for this request as it stands. See why below.</Alert>
        )}
        {notAllowed.length > 0 ? (
          <Disclosure variant="plain" className="text-sm" summary={`Why ${notAllowed.length === 1 ? "one route is" : `${notAllowed.length} routes are`} not offered`}>
            <ul className="mt-1 space-y-1 text-fg-muted">
              {notAllowed.map((r) => (
                <li key={r.route}>
                  <span className="font-medium text-fg">{ROUTE_LABEL[r.route]}:</span> {r.note}
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
        <Field label="Who charges this expense" hint="Your own determination overrides the family's answer. Charges by the student's school must be paid to the school.">
          <Select name="chargedBySchool" size="sm" defaultValue="family">
            <option value="family">{d.request.chargedByStudentSchool ? "Family: the student's school" : "Family: not the school"}</option>
            <option value="yes">The student&apos;s school</option>
            <option value="no">Not the student&apos;s school</option>
          </Select>
        </Field>
        {d.duplicates.codes.length > 0 ? (
          <Field label="Why approving is still right despite the possible duplicate" hint="Required. Recorded with your name and the matches you saw.">
            <Textarea name="duplicateNote" rows={2} maxLength={1000} />
          </Field>
        ) : null}
        {d.vendor.relatedPartySignals.length > 0 ? (
          <Field label="Why the vendor is not related to the student" hint="Required: a vendor paid directly must not be related to the recipient. Recorded with your name.">
            <Textarea name="relatedPartyNote" rows={2} maxLength={1000} />
          </Field>
        ) : null}
        <Field label="Internal notes" optional hint="Never shown to the family or the vendor.">
          <Textarea name="notes" rows={2} maxLength={2000} />
        </Field>
        <Checkbox name="remindersRead" variant="card" label="I have read the compliance reminders" description="The approval is your organization's own decision; this service does not decide it." />
      </SgoActionForm>

      <Disclosure variant="plain" className="text-sm" summary="Ask the family for more">
        <SgoActionForm action={actions.moreInfo} orgId={orgId} mode={mode} submitLabel="Send question" submitVariant="secondary" submitSize="sm" className="mt-2" fieldLabels={{ message: "Question" }}>
          <input type="hidden" name="requestId" value={d.request.id} />
          <Field label="What you need" hint="Emailed to the family as written. The request waits for their answer.">
            <Textarea name="message" rows={3} maxLength={2000} />
          </Field>
        </SgoActionForm>
      </Disclosure>
      <DeclineForm {...{ screen, orgId, mode, actions }} />
    </div>
  );
}

function DeclineForm({ screen, orgId, mode, actions }: Pick<ActionPanelProps, "screen" | "orgId" | "mode" | "actions">) {
  return (
    <Disclosure variant="plain" className="text-sm" summary="Decline">
      <SgoActionForm
        action={actions.decline}
        orgId={orgId}
        mode={mode}
        submitLabel="Decline"
        submitVariant="danger"
        submitSize="sm"
        className="mt-2"
        fieldLabels={{ reason: "Reason" }}
        confirm={{ title: "Decline this request?", description: "The family is emailed your reason as written. This cannot be undone.", confirmLabel: "Decline", tone: "danger" }}
      >
        <input type="hidden" name="requestId" value={screen.detail.request.id} />
        <Field label="Reason" hint="Shown to the family as written.">
          <Textarea name="reason" rows={2} maxLength={1000} />
        </Field>
      </SgoActionForm>
    </Disclosure>
  );
}

function WaitingOnFamilyPanel({ screen, orgId, mode, actions, permissions }: ActionPanelProps) {
  const q = screen.detail.request.moreInfo;
  return (
    <div className="space-y-3">
      <CardHeader
        title="Waiting on the family"
        level={2}
        description={
          <>
            {q ? (
              <>
                You asked on <DateTime value={q.requestedAt} format="date" />.{" "}
              </>
            ) : null}
            The request comes back to your queue when they answer.
          </>
        }
      />
      {permissions.canDecide ? <DeclineForm {...{ screen, orgId, mode, actions }} /> : null}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- pay */

function PayPanel({ screen, orgId, mode, today, actions, permissions, viewHref, receiptFirst }: ActionPanelProps & { receiptFirst: boolean }) {
  const d = screen.detail;
  const route = d.request.decision.route;
  const approved = d.request.decision.approvedAmountCents ?? 0;
  const options = payOptions(route, screen.cardsAvailable);
  const pending = d.payment.receipts.filter((r) => r.status === "submitted");
  return (
    <div className="space-y-4">
      <CardHeader
        title={receiptFirst ? "Receipt before paying" : "Pay"}
        level={2}
        description={route ? `Approved for ${money(approved)}, to ${ROUTE_LABEL[route].toLowerCase()}.` : undefined}
        actions={route ? <Badge tone="brand">{ROUTE_LABEL[route]}</Badge> : null}
      />
      {d.payment.vendorDispute ? <Alert tone="danger" title="The vendor disputed the last payment link">It said the request is not theirs or the amount is wrong. Check with the family before paying again.</Alert> : null}
      <p className="text-xs text-fg-muted">{feeLine(screen.fees)}</p>

      {receiptFirst ? (
        <>
          <p className="text-sm text-fg">
            A reimbursement needs a receipt that shows both the payment and that the expense qualifies, accepted for at least {money(approved)}, and your duplicate check, before you pay.
          </p>
          {pending.length > 0 ? <ReceiptDecisions receipts={pending} {...{ screen, orgId, mode, actions, viewHref }} /> : <p className="text-sm text-fg-muted">No receipt to review yet. The family was asked for one{d.payment.receipt.dueAt ? <> by <DateTime value={d.payment.receipt.dueAt} format="date" /></> : null}.</p>}
          <AddReceiptForm {...{ screen, orgId, mode, actions }} />
        </>
      ) : null}

      {!receiptFirst && options.includes("pay_link") ? (
        <PayOption title="Email the vendor a payment link" line="The vendor accepts the refund terms in its own words, then is paid. Nothing moves before that.">
          <SgoActionForm action={actions.sendPayLink} orgId={orgId} mode={mode} submitLabel="Email the payment link" submitSize="sm" fieldLabels={{ amount: "Amount", sendTo: "Billing email" }}>
            <input type="hidden" name="requestId" value={d.request.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount (USD)">
                <Input name="amount" inputMode="decimal" size="sm" defaultValue={centsToDollarsInput(approved)} leading="$" />
              </Field>
              <Field label="Billing email" optional hint={d.vendor.contactEmail ? `On file: ${d.vendor.contactEmail}` : "None on file."}>
                <Input name="sendTo" type="email" size="sm" autoComplete="off" />
              </Field>
            </div>
          </SgoActionForm>
        </PayOption>
      ) : null}

      {!receiptFirst && options.includes("card") ? (
        <PayOption title="Issue a single-use card" line="Your organization is the cardholder, never the family. Exact amount, this vendor only, one charge; a receipt is required after.">
          <SgoActionForm action={actions.issueCard} orgId={orgId} mode={mode} submitLabel="Issue card" submitSize="sm" fieldLabels={{ amount: "Card limit" }}>
            <input type="hidden" name="requestId" value={d.request.id} />
            <Field label="Card limit (USD)">
              <Input name="amount" inputMode="decimal" size="sm" defaultValue={centsToDollarsInput(approved)} leading="$" />
            </Field>
          </SgoActionForm>
        </PayOption>
      ) : null}

      {route === "wallet_card" && !screen.cardsAvailable ? <Alert tone="info">{PAYMENT_PARTNER_REQUIRED_MESSAGE}</Alert> : null}

      {!receiptFirst && (options.includes("record") || options.includes("reimburse")) ? (
        <PayOption
          title={route === "family_reimbursement" ? "Record the reimbursement you paid" : "Record a payment your organization made"}
          line={route === "family_reimbursement" ? "Pay the family from your own bank, then record it here with your duplicate check." : "Check, ACH or other, from your own bank. This service moves no money."}
          defaultOpen={!options.includes("pay_link")}
        >
          <RecordPaymentForm {...{ screen, orgId, mode, today, actions }} reimbursement={route === "family_reimbursement"} />
        </PayOption>
      ) : null}

      {permissions.canDecide && (route === "school_direct" || route === "vendor_direct") && !d.payment.receipt.required ? (
        <SgoActionForm action={actions.requireReceipt} orgId={orgId} mode={mode} submitLabel="Ask for a receipt after payment" submitVariant="secondary" submitSize="sm" layout="inline">
          <input type="hidden" name="requestId" value={d.request.id} />
        </SgoActionForm>
      ) : null}

      <Disclosure variant="plain" className="text-sm" summary="Withdraw the approval">
        <SgoActionForm
          action={actions.withdraw}
          orgId={orgId}
          mode={mode}
          submitLabel="Withdraw approval"
          submitVariant="danger"
          submitSize="sm"
          className="mt-2"
          fieldLabels={{ reason: "Reason" }}
          confirm={{ title: "Withdraw the approval?", description: "Any payment not yet made is stopped, the award is revoked and the family is told your reason.", confirmLabel: "Withdraw", tone: "danger" }}
        >
          <input type="hidden" name="requestId" value={d.request.id} />
          <Field label="Reason" hint="Shown to the family.">
            <Textarea name="reason" rows={2} maxLength={1000} />
          </Field>
        </SgoActionForm>
      </Disclosure>
    </div>
  );
}

function PayOption({ title, line, defaultOpen = true, children }: { title: string; line: string; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <Disclosure variant="card" defaultOpen={defaultOpen} summary={<span className="text-sm font-semibold">{title}</span>}>
      <p className="mb-3 text-xs text-fg-muted">{line}</p>
      {children}
    </Disclosure>
  );
}

function RecordPaymentForm({ screen, orgId, mode, today, actions, reimbursement }: Pick<ActionPanelProps, "screen" | "orgId" | "mode" | "today" | "actions"> & { reimbursement: boolean }) {
  const d = screen.detail;
  const approved = d.request.decision.approvedAmountCents ?? 0;
  return (
    <SgoActionForm
      action={actions.recordPayment}
      orgId={orgId}
      mode={mode}
      submitLabel="Record payment"
      submitSize="sm"
      encType="multipart/form-data"
      fieldLabels={{ method: "Method", reference: "Reference", paidOn: "Day paid", amount: "Amount", proof: "Proof", duplicateCheck: "Duplicate check", duplicateNote: "Note" }}
      confirm={{ title: "Record this payment?", description: "It is recorded as paid by your organization from its own bank, and the request becomes paid.", confirmLabel: "Record payment" }}
    >
      <input type="hidden" name="requestId" value={d.request.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Method">
          <Select name="method" size="sm" defaultValue="check">
            <option value="check">Check</option>
            <option value="ach">ACH</option>
            <option value="other">Other</option>
          </Select>
        </Field>
        <Field label="Check number or reference">
          <Input name="reference" size="sm" maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Day paid">
          <Input name="paidOn" type="date" size="sm" max={today} defaultValue={today} />
        </Field>
        <Field label="Amount (USD)">
          <Input name="amount" inputMode="decimal" size="sm" defaultValue={centsToDollarsInput(approved)} leading="$" />
        </Field>
      </div>
      <Field label="Proof" optional hint="A PDF or image of the check or bank confirmation.">
        <Input name="proof" type="file" size="sm" accept="application/pdf,image/png,image/jpeg,image/webp" />
      </Field>
      {reimbursement ? (
        <>
          <Checkbox name="duplicateCheck" variant="card" label="I ran our duplicate check" description={DUPLICATE_CHECK_STATEMENT.text} />
          <Field label="Duplicate check note" optional>
            <Input name="duplicateNote" size="sm" maxLength={1000} />
          </Field>
        </>
      ) : null}
    </SgoActionForm>
  );
}

/* ------------------------------------------------------------------------------------------ in flight */

function InFlightPanel({ screen, orgId, mode, actions, permissions }: ActionPanelProps) {
  const d = paymentInFlight(screen.disbursements)!;
  const link = screen.payLinks.get(d.id);
  const status = DISBURSEMENT_STATUS[d.status];
  return (
    <div className="space-y-4">
      <CardHeader title={d.method === "wallet_card" ? "Single-use card" : "Payment link"} level={2} actions={<Badge tone={status.tone}>{status.label}</Badge>} />
      {d.simulated ? <p className="text-xs text-fg-muted">Sandbox: simulated. No money moves.</p> : null}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-fg-muted">{d.card ? "Limit" : "Amount"}</dt>
        <dd>
          <Money cents={d.amountCents} showCents />
        </dd>
        {d.card ? (
          <>
            <dt className="text-fg-muted">Card</dt>
            <dd>
              {d.card.brand ?? "Card"} ending {d.card.last4 ?? "····"} · cardholder: your organization
            </dd>
            <dt className="text-fg-muted">Only at</dt>
            <dd className="wrap-anywhere">{d.card.merchantLock ? `${d.card.merchantLock.name}${d.card.merchantLock.host ? ` (${d.card.merchantLock.host})` : ""}` : "—"}</dd>
            {d.card.declines > 0 ? (
              <>
                <dt className="text-fg-muted">Declined charges</dt>
                <dd>{d.card.declines}</dd>
              </>
            ) : null}
          </>
        ) : null}
        {link ? (
          <>
            <dt className="text-fg-muted">Sent to</dt>
            <dd className="wrap-anywhere">{link.sentTo}</dd>
          </>
        ) : null}
        {d.expiresAt ? (
          <>
            <dt className="text-fg-muted">Works until</dt>
            <dd>
              <DateTime value={d.expiresAt} format="dateTime" />
            </dd>
          </>
        ) : null}
      </dl>
      <p className="text-xs text-fg-muted">{feeLine(screen.fees)}</p>

      {d.card && d.status === "issued" ? (
        permissions.canRevealCard ? (
          <SgoActionForm action={actions.revealCard} orgId={orgId} mode={mode} submitLabel="Show card number" submitVariant="secondary" submitSize="sm" layout="inline">
            <input type="hidden" name="disbursementId" value={d.id} />
          </SgoActionForm>
        ) : (
          <p className="text-xs text-fg-muted">Only owners and admins can see the card number.</p>
        )
      ) : null}

      {d.card && d.status === "issued" && permissions.canSimulate && d.simulated ? (
        <Disclosure variant="card" className="border-caution-line bg-caution-surface" summary={<span className="text-sm font-semibold">Sandbox: simulate the vendor charging it</span>}>
          <SgoActionForm action={actions.simulateCharge} orgId={orgId} mode={mode} submitLabel="Simulate the charge" submitVariant="secondary" submitSize="sm" fieldLabels={{ amount: "Amount", merchantName: "Merchant" }}>
            <input type="hidden" name="disbursementId" value={d.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount (USD)" hint="Over the limit is declined.">
                <Input name="amount" inputMode="decimal" size="sm" defaultValue={centsToDollarsInput(d.amountCents)} leading="$" />
              </Field>
              <Field label="Merchant" optional hint="Another name than the vendor is declined.">
                <Input name="merchantName" size="sm" defaultValue={d.card.merchantLock?.name ?? ""} />
              </Field>
            </div>
          </SgoActionForm>
        </Disclosure>
      ) : null}

      {d.method === "vendor_payout" && d.status === "processing" && permissions.canSimulate && d.simulated ? (
        <Disclosure variant="card" className="border-caution-line bg-caution-surface" summary={<span className="text-sm font-semibold">Sandbox: simulate the payout arriving</span>}>
          <p className="mt-2 text-sm text-fg-muted">A sandbox payout settles on its own after a simulated delay. This makes it arrive now. No money moves.</p>
          <SgoActionForm action={actions.simulatePayoutSettle} orgId={orgId} mode={mode} submitLabel="Simulate the payout arriving" submitVariant="secondary" submitSize="sm" layout="inline" className="mt-2">
            <input type="hidden" name="disbursementId" value={d.id} />
          </SgoActionForm>
        </Disclosure>
      ) : null}

      {permissions.canPay && (d.status === "awaiting_vendor" || d.status === "issued") ? (
        <Disclosure variant="plain" className="text-sm" summary={d.card ? "Cancel the card" : "Cancel the payment link"}>
          <SgoActionForm
            action={actions.cancelPayment}
            orgId={orgId}
            mode={mode}
            submitLabel="Cancel payment"
            submitVariant="danger"
            submitSize="sm"
            className="mt-2"
            fieldLabels={{ reason: "Reason" }}
            confirm={{ title: "Cancel this payment?", description: "Nothing was paid. The request stays approved; you can pay it another way.", confirmLabel: "Cancel payment", tone: "danger" }}
          >
            <input type="hidden" name="disbursementId" value={d.id} />
            <Field label="Reason">
              <Input name="reason" size="sm" maxLength={1000} />
            </Field>
          </SgoActionForm>
        </Disclosure>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------------------------- after payment */

function AfterPaymentPanel({ screen, orgId, mode, today, actions, permissions, viewHref }: ActionPanelProps) {
  const p = screen.detail.payment;
  const pending = p.receipts.filter((r) => r.status === "submitted");
  return (
    <div className="space-y-4">
      <CardHeader title="Receipts and returns" level={2} description={`Paid ${money(p.paidAmountCents ?? 0)}. Receipts accepted ${money(p.receipt.acceptedCents)}.`} />
      {p.receipt.required && p.receipt.acceptedCents === 0 ? (
        <p className="text-sm">
          {p.receipt.overdue ? <Badge tone="danger" size="sm">Overdue</Badge> : <Badge tone="info" size="sm">Receipt due</Badge>}{" "}
          {p.receipt.dueAt ? (
            <>
              by <DateTime value={p.receipt.dueAt} format="date" />
            </>
          ) : null}
        </p>
      ) : null}
      {permissions.canDecide ? (
        <>
          {pending.length > 0 ? <ReceiptDecisions receipts={pending} {...{ screen, orgId, mode, actions, viewHref }} /> : null}
          <AddReceiptForm {...{ screen, orgId, mode, actions }} />
          {p.receipt.refundDueCents > 0 ? (
            <PayOption title={`Record ${money(p.receipt.refundDueCents)} returned`} line="Paid above the receipted cost; the school or vendor must return it. Under the proposed rules a return is income in the year received.">
              <SgoActionForm action={actions.recordRefund} orgId={orgId} mode={mode} submitLabel="Record return" submitSize="sm" fieldLabels={{ amount: "Amount", reference: "Reference", receivedOn: "Day received" }}>
                <input type="hidden" name="requestId" value={screen.detail.request.id} />
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Amount (USD)">
                    <Input name="amount" inputMode="decimal" size="sm" defaultValue={centsToDollarsInput(p.receipt.refundDueCents)} leading="$" />
                  </Field>
                  <Field label="Reference">
                    <Input name="reference" size="sm" maxLength={200} />
                  </Field>
                  <Field label="Day received">
                    <Input name="receivedOn" type="date" size="sm" max={today} defaultValue={today} />
                  </Field>
                </div>
              </SgoActionForm>
            </PayOption>
          ) : null}
          {!p.receipt.required ? (
            <SgoActionForm action={actions.requireReceipt} orgId={orgId} mode={mode} submitLabel="Ask for a receipt" submitVariant="secondary" submitSize="sm" layout="inline">
              <input type="hidden" name="requestId" value={screen.detail.request.id} />
            </SgoActionForm>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-fg-muted">Reviewers, admins and owners decide receipts and record returns.</p>
      )}
    </div>
  );
}

function ReceiptDecisions({ receipts, screen, orgId, mode, actions, viewHref }: { receipts: readonly ReceiptView[] } & Pick<ActionPanelProps, "screen" | "orgId" | "mode" | "actions" | "viewHref">) {
  return (
    <ul className="space-y-3">
      {receipts.map((r) => (
        <li key={r.id} className="rounded-card border border-line p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Receipt for <Money cents={r.amountCents} showCents className="font-semibold" /> from {r.submittedBy === "family" ? "the family" : "your organization"}
            </span>
            <TextLink href={viewHref(r.documentId)}>Open</TextLink>
          </div>
          <SgoActionForm action={actions.acceptReceipt} orgId={orgId} mode={mode} submitLabel="Accept" submitSize="sm" layout="inline" className="mt-2" fieldLabels={{ amount: "Amount it verifies" }}>
            <input type="hidden" name="requestId" value={screen.detail.request.id} />
            <input type="hidden" name="receiptId" value={r.id} />
            <Field label="Amount it verifies (USD)" hint="Paid for this student and a qualified expense.">
              <Input name="amount" inputMode="decimal" size="sm" defaultValue={centsToDollarsInput(r.amountCents)} leading="$" />
            </Field>
          </SgoActionForm>
          <Disclosure variant="plain" className="mt-2" summary="Reject">
            <SgoActionForm action={actions.rejectReceipt} orgId={orgId} mode={mode} submitLabel="Reject receipt" submitVariant="danger" submitSize="sm" className="mt-2" fieldLabels={{ reason: "Reason" }}>
              <input type="hidden" name="requestId" value={screen.detail.request.id} />
              <input type="hidden" name="receiptId" value={r.id} />
              <Field label="Reason" hint="Emailed to the family as written.">
                <Input name="reason" size="sm" maxLength={1000} />
              </Field>
            </SgoActionForm>
          </Disclosure>
        </li>
      ))}
    </ul>
  );
}

function AddReceiptForm({ screen, orgId, mode, actions }: Pick<ActionPanelProps, "screen" | "orgId" | "mode" | "actions">) {
  return (
    <Disclosure variant="plain" className="text-sm" summary="Add a receipt you received">
      <SgoActionForm action={actions.addReceipt} orgId={orgId} mode={mode} submitLabel="Add receipt" submitVariant="secondary" submitSize="sm" className="mt-2" encType="multipart/form-data" fieldLabels={{ file: "File", amount: "Amount" }} resetOnSuccess>
        <input type="hidden" name="requestId" value={screen.detail.request.id} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Receipt file">
            <Input name="file" type="file" size="sm" accept="application/pdf,image/png,image/jpeg,image/webp" />
          </Field>
          <Field label="Amount on it (USD)">
            <Input name="amount" inputMode="decimal" size="sm" leading="$" />
          </Field>
        </div>
      </SgoActionForm>
    </Disclosure>
  );
}
