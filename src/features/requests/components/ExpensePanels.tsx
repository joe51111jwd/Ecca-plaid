import { FileText, ShieldAlert } from "lucide-react";
import { Alert, Badge, Card, CardHeader, DateTime, Disclosure, Field, formatBytes, KeyValue, KeyValueList, Money, ProvisionalBadge, Select, StatusBadge, Textarea, TextLink } from "@/components/ui";
import type { Mode } from "@/db/schema";
import type { RequestDetail } from "@/server/requests";
import { SgoActionForm } from "@/features/sgo/components/SgoActionForm";
import { SGO_PATHS } from "@/features/sgo/nav";
import type { SgoFormAction } from "@/features/sgo/types";
import { DUPLICATE_REASON_LABEL, periodLabel, RELATED_PARTY_LABEL, REQUEST_STATUS, SGO_APPROVAL, VENDOR_KIND_LABEL, VENDOR_PLATFORM_STATUS } from "../labels";
import { REQUEST_PATHS } from "../paths";

const DOC_KIND: Readonly<Record<string, string>> = Object.freeze({ invoice: "Invoice", quote: "Quote", receipt: "Receipt", other: "Other", payment_proof: "Your proof of payment" });

/** The expense: category with its rule note, amount, dates, the family's own words and its signed statement, the files. */
export function ExpenseCard({ detail, viewHref }: { detail: RequestDetail; viewHref: (documentId: string) => string }) {
  const r = detail.request;
  const period = periodLabel(r.servicePeriodStart, r.servicePeriodEnd);
  const docs = detail.documents.filter((d) => !d.removed);
  return (
    <Card id="expense">
      <CardHeader title="Expense" level={2} actions={<Money cents={r.amountCents} showCents className="text-lg font-semibold" />} />
      <KeyValueList dense className="mt-3">
        <KeyValue label="Category">
          <span className="inline-flex flex-wrap items-center gap-2">
            {detail.category.label.en}
            {detail.category.namedInStatute ? null : (
              <Badge tone="caution" size="sm">
                Not settled in the proposed rules
              </Badge>
            )}
            {detail.category.allowedByPolicy ? null : (
              <Badge tone="warning" size="sm">
                Not a kind you take
              </Badge>
            )}
          </span>
        </KeyValue>
        <KeyValue label="Service dates">{period ?? "Not given"}</KeyValue>
        <KeyValue label="Invoice or quote number">{r.vendorReference ?? "Not given"}</KeyValue>
        <KeyValue label="Family already paid">{r.alreadyPaid ? "Yes: only a reimbursement can pay it" : "No"}</KeyValue>
        <KeyValue label="Charged by the student's school">{r.chargedByStudentSchool ? "Yes, says the family: it must be paid to the school" : "No, says the family"}</KeyValue>
        {r.vendorPriceUrl ? (
          <KeyValue label="Vendor's price page">
            <span className="block max-w-80 truncate" title={r.vendorPriceUrl}>
              <TextLink href={r.vendorPriceUrl} target="_blank" rel="noopener noreferrer nofollow">
                {r.vendorPriceUrl.replace(/^https?:\/\//, "")}
              </TextLink>
            </span>
          </KeyValue>
        ) : null}
      </KeyValueList>
      <Disclosure variant="plain" className="mt-3 text-sm" summary={detail.category.clause ? `Rule note: section ${detail.category.clause}` : "Rule note: not named in section 530(b)(3)(A)"}>
        <p className="text-fg-muted">{detail.category.ruleNote}</p>
      </Disclosure>

      <div className="mt-4 space-y-1">
        <h3 className="text-sm font-semibold text-fg">In the family&apos;s words</h3>
        <p className="whitespace-pre-line text-sm wrap-anywhere text-fg">{r.description}</p>
        {detail.statement ? (
          <p className="text-xs text-fg-muted">
            Statement signed <DateTime value={detail.statement.grantedAt} format="dateTime" /> ({detail.statement.copyVersion}, {detail.statement.locale === "es" ? "Spanish" : "English"})
          </p>
        ) : null}
      </div>

      {r.moreInfo ? (
        <div className="mt-4 rounded-card border border-line bg-sunken p-3 text-sm">
          <p className="font-medium text-fg">You asked</p>
          <p className="whitespace-pre-line wrap-anywhere text-fg-muted">{r.moreInfo.message}</p>
          <p className="mt-2 font-medium text-fg">The family answered</p>
          <p className="whitespace-pre-line wrap-anywhere text-fg-muted">{r.moreInfoAnswer ?? "No answer yet."}</p>
        </div>
      ) : null}

      <div className="mt-4">
        <h3 className="text-sm font-semibold text-fg">Documents</h3>
        {docs.length === 0 ? (
          <p className="mt-1 text-sm text-fg-muted">No documents.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-card border border-line">
            {docs.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <FileText aria-hidden="true" className="size-4 shrink-0 text-fg-subtle" />
                  <span className="truncate" title={d.filename}>
                    {d.filename}
                  </span>
                  <Badge size="sm">{DOC_KIND[d.kind] ?? d.kind}</Badge>
                </span>
                <span className="flex shrink-0 items-center gap-3 text-xs text-fg-muted">
                  {formatBytes(d.size)}
                  <TextLink href={viewHref(d.id)}>Open</TextLink>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-xs text-fg-muted">Opening a file is recorded in your organization&apos;s audit log.</p>
      </div>
    </Card>
  );
}

export interface VendorCardProps {
  detail: RequestDetail;
  orgId: string;
  mode: Mode;
  canManage: boolean;
  approvalAction: SgoFormAction;
}

/** Who is paid: the vendor as the family named it, the platform's status, this organization's decision and the related-party signals. */
export function VendorCard({ detail, orgId, mode, canManage, approvalAction }: VendorCardProps) {
  const v = detail.vendor;
  const platform = VENDOR_PLATFORM_STATUS[v.platformStatus];
  const approval = SGO_APPROVAL[v.approval?.status ?? "undecided"];
  const place = [v.city, v.state].filter(Boolean).join(", ");
  return (
    <Card id="vendor">
      <CardHeader
        title={<span className="wrap-anywhere">{v.name}</span>}
        level={2}
        eyebrow={`Vendor · ${VENDOR_KIND_LABEL[v.kind]}`}
        actions={<TextLink href={REQUEST_PATHS.vendor(v.id)}>All its requests</TextLink>}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <Badge tone={approval.tone} size="sm">
          {approval.label}
        </Badge>
        <Badge tone={platform.tone} size="sm" title={platform.hint}>
          {platform.label}
        </Badge>
        {v.refundTermsAcceptedByVendorForYou ? (
          <Badge tone="success" size="sm">
            Accepted your refund terms
          </Badge>
        ) : null}
        {v.claimedByBusiness ? <Badge size="sm">Has a business account</Badge> : null}
      </div>
      {v.relatedPartySignals.length > 0 ? (
        <Alert tone="warning" className="mt-3" icon={<ShieldAlert />} title="May be related to the family">
          <ul className="list-disc space-y-1 pl-5">
            {v.relatedPartySignals.map((s) => (
              <li key={s.code}>{RELATED_PARTY_LABEL[s.code] ?? s.message}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <KeyValueList dense className="mt-3">
        <KeyValue label="Website">{v.websiteHost ?? "Not given"}</KeyValue>
        <KeyValue label="Email">{v.contactEmail ? <span className="wrap-anywhere">{v.contactEmail}</span> : "Not given"}</KeyValue>
        <KeyValue label="Phone">{v.contactPhone ?? "Not given"}</KeyValue>
        <KeyValue label="Location">{place || "Not given"}</KeyValue>
      </KeyValueList>
      {v.familySupplied ? <p className="mt-2 text-xs text-fg-muted">{platform.hint} The vendor may not know this service exists.</p> : null}
      {v.approval && v.approval.status !== "none" ? (
        <p className="mt-2 text-xs text-fg-muted">
          Your basis (<DateTime value={v.approval.decidedAt} format="date" />): <span className="wrap-anywhere">{v.approval.basis}</span>
        </p>
      ) : null}
      {canManage ? (
        <Disclosure variant="plain" className="mt-3 text-sm" summary={v.approval?.status === "pre_approved" ? "Change your decision about this vendor" : "Pre-approve or block this vendor"}>
          <SgoActionForm
            action={approvalAction}
            orgId={orgId}
            mode={mode}
            submitLabel="Record decision"
            submitVariant="secondary"
            submitSize="sm"
            className="mt-2"
            fieldLabels={{ status: "Decision", basis: "Basis" }}
          >
            <input type="hidden" name="vendorId" value={v.id} />
            <Field label="Decision">
              <Select name="status" size="sm" defaultValue={v.approval?.status === "pre_approved" ? "none" : "pre_approved"}>
                <option value="pre_approved">Pre-approve: we verified it as an appropriate provider</option>
                <option value="blocked">Block: we will not pay it</option>
                <option value="none">Clear our earlier decision</option>
              </Select>
            </Field>
            <Field label="Basis" hint="What you checked, in your words (licence, registry, site visit). Recorded with your name.">
              <Textarea name="basis" rows={2} maxLength={1000} />
            </Field>
          </SgoActionForm>
        </Disclosure>
      ) : null}
    </Card>
  );
}

/** The household's income check behind this request, with a link to it. */
export function HouseholdCard({ detail }: { detail: RequestDetail }) {
  const v = detail.verification;
  return (
    <Card id="household">
      <CardHeader title="Household" level={2} description={detail.family.ownerName ? `${detail.family.ownerName}${detail.family.ownerEmail ? ` · ${detail.family.ownerEmail}` : ""}` : (detail.family.ownerEmail ?? undefined)} />
      {v ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge kind="verification" status={v.status} size="sm" />
          {v.provisional && (v.status === "eligible" || v.status === "ineligible") ? <ProvisionalBadge size="sm">Provisional income limits</ProvisionalBadge> : null}
          {v.expiresAt ? (
            <span className="text-fg-muted">
              {v.usable ? "Valid until" : "Expired"} <DateTime value={v.expiresAt} format="date" />
            </span>
          ) : null}
          <TextLink href={SGO_PATHS.verification(v.id)}>Open the income check</TextLink>
        </div>
      ) : (
        <p className="mt-3 text-sm text-fg-muted">No income check is attached yet.</p>
      )}
      <p className="mt-2 text-xs text-fg-muted">An eligible income check is not an award. Approving this request is your organization&apos;s own decision.</p>
    </Card>
  );
}

/** Possible duplicates: in full inside this organization; only status and amount for another one. */
export function DuplicatesCard({ detail }: { detail: RequestDetail }) {
  const d = detail.duplicates;
  const ack = detail.request.decision.duplicateAcknowledgement;
  return (
    <Card id="duplicates">
      <CardHeader
        title="Duplicate check"
        level={2}
        actions={d.codes.length > 0 ? <Badge tone="warning">Possible duplicate</Badge> : <Badge tone="success">None found</Badge>}
        description="Same student and vendor, with the same invoice number, overlapping dates or the same amount within a few months."
      />
      {d.withinSgo.length > 0 ? (
        <ul className="mt-3 space-y-2 text-sm">
          {d.withinSgo.map((x) => (
            <li key={x.requestId} className="flex flex-wrap items-center gap-2">
              <TextLink href={REQUEST_PATHS.request(x.requestId)}>
                <Money cents={x.amountCents} showCents />
              </TextLink>
              <Badge tone={REQUEST_STATUS[x.status].tone} size="sm">
                {REQUEST_STATUS[x.status].label}
              </Badge>
              <span className="text-fg-muted">{x.reasons.map((r) => DUPLICATE_REASON_LABEL[r] ?? r).join(", ")}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {d.otherSgos.length > 0 ? (
        <p className="mt-3 text-sm">
          At {d.otherSgos.length === 1 ? "another organization" : `${d.otherSgos.length} other organizations`}:{" "}
          {d.otherSgos.map((o, i) => (
            <span key={i}>
              {i > 0 ? "; " : ""}
              {o.status.replace("_", " ")}
              {o.amountCents !== null ? (
                <>
                  {" "}
                  <Money cents={o.amountCents} showCents />
                </>
              ) : null}
            </span>
          ))}
          . Which organization is never shown.
        </p>
      ) : null}
      {ack ? (
        <p className="mt-3 text-xs text-fg-muted">
          Acknowledged at approval (<DateTime value={ack.at} format="date" />): <span className="wrap-anywhere">{ack.note}</span>
        </p>
      ) : null}
    </Card>
  );
}
