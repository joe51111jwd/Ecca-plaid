import { Alert, Badge, Card, CardHeader, DateTime, Field, Input, KeyValue, KeyValueList, LegalNote, Section, Select } from "@/components/ui";
import { formatUsd } from "@/lib/money";
import { formatBps } from "@/server/businesses";
import { REQUEST_SGO_FEE_MAX_BPS, VENDOR_INSTANT_PAYOUT_MAX_BPS, type SettingSnapshot } from "@/server/settings";
import { AdminActionForm } from "@/features/admin/components/AdminActionForm";
import { bpsToPercentInput } from "@/features/admin/forms";
import type { AdminActionState } from "@/features/admin/types";
import { ILLUSTRATIVE_PAYMENT_CENTS, requestFeePreviews } from "../fees";

export interface RequestFeesSectionProps {
  setting: SettingSnapshot<"requests.fees">;
  action: (previous: AdminActionState, formData: FormData) => Promise<AdminActionState>;
}

const usd = (cents: number) => formatUsd(cents, { cents: true });

/**
 * "Request fees" on Gates & fees, built like the gift fee-structure section: what is in effect, who would pay under each
 * structure, and the change form behind counsel's memo. While the structure is "none" no fee applies to anyone.
 */
export function RequestFeesSection({ setting, action }: RequestFeesSectionProps) {
  const value = setting.value;
  const previews = requestFeePreviews(value);
  const active = previews.find((p) => p.isActive);
  return (
    <Section id="request-fees" title="Request fees" description="How the platform may be paid on purchase-request payments. Families never pay; the SGO always sees every fee.">
      <LegalNote title="Counsel memo required">
        The proposed rules say nothing about a platform fee on scholarship payments. The structure stays “none” until counsel’s written memo is on file; choosing
        anything else requires the memo’s reference and date, and is refused without them.
      </LegalNote>

      <Card>
        <CardHeader title="In effect" actions={<Badge tone={value.active === "none" ? "neutral" : "warning"}>{active?.title ?? value.active}</Badge>} description={active?.whoPays} />
        <KeyValueList className="mt-4" dense>
          <KeyValue label="SGO-invoiced rate">{formatBps(value.sgoFeeBps)}</KeyValue>
          <KeyValue label="Instant payout rate">{formatBps(value.vendorInstantPayoutBps)}</KeyValue>
          <KeyValue label="Counsel memo">{value.counselMemoRef ?? "None on file"}</KeyValue>
          <KeyValue label="Memo date">{value.approvedAt ? <DateTime value={value.approvedAt.slice(0, 10)} /> : "—"}</KeyValue>
          <KeyValue label="Last changed">
            <DateTime value={setting.updatedAt} format="dateTime" /> {setting.updatedBy ? <span className="text-fg-muted">by {setting.updatedBy}</span> : null}
          </KeyValue>
        </KeyValueList>
      </Card>

      <div>
        <h3 className="text-base font-semibold text-fg">Who would pay under each structure</h3>
        <p className="mt-1 text-sm text-fg-muted">Illustrated for a {formatUsd(ILLUSTRATIVE_PAYMENT_CENTS)} payment to a vendor at the rates on file.</p>
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          {previews.map((p) => (
            <Card key={p.structure} className={p.isActive ? "ring-2 ring-brand-500" : undefined}>
              <CardHeader title={p.title} level={4} actions={p.isActive ? <Badge tone="brand">In effect</Badge> : null} />
              <p className="mt-2 text-sm text-fg">{p.whoPays}</p>
              <p className="mt-1 text-xs text-fg-muted">{p.explanation}</p>
              <KeyValueList className="mt-4" dense>
                <KeyValue label="Invoiced to the SGO">{usd(p.lines.sgoInvoicedCents)}</KeyValue>
                <KeyValue label="Vendor receives (standard)">{usd(p.lines.vendorReceivesStandardCents)}</KeyValue>
                <KeyValue label="Vendor receives (instant, if it chooses)">{usd(p.lines.vendorReceivesInstantCents)}</KeyValue>
                <KeyValue label="Family pays">{usd(p.lines.familyCents)}</KeyValue>
              </KeyValueList>
              {p.rateMissing ? (
                <Alert tone="info" className="mt-4">
                  No rate is on file for this structure, so the illustration shows no fee.
                </Alert>
              ) : null}
            </Card>
          ))}
        </div>
      </div>

      <Card>
        <CardHeader
          title="Change the request fee"
          description={`SGO-invoiced rate at most ${bpsToPercentInput(REQUEST_SGO_FEE_MAX_BPS)}%; instant payout rate at most ${bpsToPercentInput(VENDOR_INSTANT_PAYOUT_MAX_BPS)}%.`}
        />
        <AdminActionForm
          className="mt-4"
          action={action}
          submitLabel="Save request fee"
          pendingText="Saving…"
          fieldLabels={{ active: "Structure", sgoFeePercent: "SGO-invoiced rate", vendorInstantPercent: "Instant payout rate", counselMemoRef: "Counsel memo reference", approvedOn: "Memo date" }}
          confirm={{
            title: "Change the request fee?",
            description: "This applies to every purchase-request payment created from now on and is shown to every SGO. Confirm counsel's memo covers exactly this structure and rate.",
            confirmLabel: "Change request fee",
            tone: "danger",
          }}
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Structure" id="request-fee-active">
              <Select name="active" defaultValue={value.active}>
                {previews.map((p) => (
                  <option key={p.structure} value={p.structure}>
                    {p.title}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Counsel memo reference" hint="Document id, matter number or link to the signed memo." id="request-fee-memo">
              <Input name="counselMemoRef" defaultValue={value.counselMemoRef ?? ""} autoComplete="off" />
            </Field>
            <Field label="SGO-invoiced rate (%)" hint="Used only when invoiced to the SGO." id="request-fee-sgo">
              <Input name="sgoFeePercent" inputMode="decimal" defaultValue={bpsToPercentInput(value.sgoFeeBps)} trailing="%" />
            </Field>
            <Field label="Instant payout rate (%)" hint="Used only for the vendor-chosen instant payout." id="request-fee-instant">
              <Input name="vendorInstantPercent" inputMode="decimal" defaultValue={bpsToPercentInput(value.vendorInstantPayoutBps)} trailing="%" />
            </Field>
            <Field label="Memo date" hint="The date on counsel's memo." id="request-fee-date">
              <Input name="approvedOn" type="date" defaultValue={value.approvedAt?.slice(0, 10) ?? ""} />
            </Field>
          </div>
        </AdminActionForm>
      </Card>
    </Section>
  );
}
