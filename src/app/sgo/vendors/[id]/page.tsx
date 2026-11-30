import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Alert, Badge, Card, CardHeader, DateTime, EmptyState, Field, KeyValue, KeyValueList, Money, PageHeader, Select, Table, Textarea, type TableColumn } from "@/components/ui";
import { now } from "@/lib/clock";
import { listRequests, type RequestQueueItem } from "@/server/requests";
import { listSgoVendors } from "@/server/vendors";
import { Flags } from "@/features/requests/components/Flags";
import { ageLabel, CATEGORY_SHORT, queueFlags, REQUEST_STATUS, SGO_APPROVAL, VENDOR_KIND_LABEL, VENDOR_PLATFORM_STATUS } from "@/features/requests/labels";
import { REQUEST_PATHS } from "@/features/requests/paths";
import { serviceActor } from "@/features/requests/server/operations";
import { money, requestPermissions } from "@/features/requests/view-model";
import { SgoActionForm } from "@/features/sgo/components/SgoActionForm";
import { requireSgoPage } from "@/features/sgo/server/context";
import { vendorApprovalAction } from "../../requests/_actions";

export const metadata: Metadata = { title: "Vendor" };

type Params = Promise<{ id: string }>;

/** POLICY: requests listed on a vendor's page (newest first); the queue has the rest. */
const VENDOR_REQUESTS_SHOWN = 100;

export default async function SgoVendorPage({ params }: { params: Params }) {
  const { id } = await params;
  const ctx = await requireSgoPage(REQUEST_PATHS.vendor(id));
  const actor = serviceActor(ctx.actor);
  // Only a vendor this organization's families named, or that it decided about, is shown; anything else is not found.
  const [vendor] = await listSgoVendors(ctx.org.id, { vendorId: id }, actor);
  if (!vendor) notFound();
  const requests = await listRequests(ctx.org.id, { queue: "all", vendorId: vendor.id, limit: VENDOR_REQUESTS_SHOWN }, actor);
  const permissions = requestPermissions(ctx.role, ctx.mode);
  const approval = SGO_APPROVAL[vendor.approval?.status ?? "undecided"];
  const platform = VENDOR_PLATFORM_STATUS[vendor.platformStatus];
  const at = now();

  const columns: Array<TableColumn<RequestQueueItem>> = [
    {
      key: "student",
      header: "Student",
      primary: true,
      cell: (i) => (
        <span className="block max-w-56 truncate">
          {i.studentName}
          <span className="block truncate text-xs font-normal text-fg-muted">{i.familyName ? `Family: ${i.familyName}` : ""}</span>
        </span>
      ),
    },
    { key: "category", header: "Category", cell: (i) => CATEGORY_SHORT[i.category] },
    { key: "status", header: "Status", cell: (i) => <Badge tone={REQUEST_STATUS[i.status].tone} size="sm">{REQUEST_STATUS[i.status].label}</Badge> },
    { key: "flags", header: "Flags", wrap: true, cell: (i) => <Flags flags={queueFlags(i, money).filter((f) => f.key !== "new_vendor" && f.key !== "vendor_blocked")} max={2} /> },
    { key: "amount", header: "Amount", numeric: true, cell: (i) => <Money cents={i.amountCents} showCents /> },
    { key: "sent", header: "Sent", numeric: true, cell: (i) => ageLabel(i.submittedAt, at) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={<span className="wrap-anywhere">{vendor.name}</span>}
        back={{ href: REQUEST_PATHS.vendors(), label: "Vendors" }}
        description={`${VENDOR_KIND_LABEL[vendor.kind]}${vendor.city || vendor.state ? ` · ${[vendor.city, vendor.state].filter(Boolean).join(", ")}` : ""}`}
        meta={
          <div className="flex flex-wrap gap-2">
            <Badge tone={approval.tone}>{approval.label}</Badge>
            <Badge tone={platform.tone} title={platform.hint}>
              {platform.label}
            </Badge>
          </div>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card padding="none">
          <CardHeader title="Requests naming this vendor" divided description={`${vendor.requestCount} sent to your organization · ${money(vendor.approvedCents)} approved`} />
          <Table
            caption="Requests naming this vendor, newest first"
            density="compact"
            columns={columns}
            rows={requests.items}
            rowKey={(i) => i.id}
            rowHref={(i) => REQUEST_PATHS.request(i.id)}
            empty={<EmptyState size="sm" icon={<Inbox />} title="No requests" description="Your organization recorded a decision about this vendor before any family named it." />}
          />
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Details" level={2} description={vendor.familySupplied ? platform.hint : undefined} />
            <KeyValueList dense className="mt-3">
              <KeyValue label="Website">{vendor.websiteHost ?? "Not given"}</KeyValue>
              <KeyValue label="Email">{vendor.contactEmail ? <span className="wrap-anywhere">{vendor.contactEmail}</span> : "Not given"}</KeyValue>
              <KeyValue label="Phone">{vendor.contactPhone ?? "Not given"}</KeyValue>
              <KeyValue label="Business account">{vendor.claimedByBusiness ? "Yes" : "No"}</KeyValue>
            </KeyValueList>
          </Card>
          <Card>
            <CardHeader title="Your decision" level={2} description="Pre-approving records that your organization verified the vendor as an appropriate provider. It is per organization and never shown to families or other organizations." />
            {vendor.approval && vendor.approval.status !== "none" ? (
              <p className="mt-3 text-sm">
                <Badge tone={approval.tone} size="sm">
                  {approval.label}
                </Badge>{" "}
                <span className="text-fg-muted">
                  on <DateTime value={vendor.approval.decidedAt} format="date" />: <span className="wrap-anywhere">{vendor.approval.basis}</span>
                </span>
              </p>
            ) : null}
            {vendor.platformStatus === "blocked" ? <Alert tone="danger" className="mt-3">The platform blocked this vendor. No route can pay it, whatever your decision.</Alert> : null}
            {permissions.canManageVendor ? (
              <SgoActionForm action={vendorApprovalAction} orgId={ctx.org.id} mode={ctx.mode} submitLabel="Record decision" className="mt-4" fieldLabels={{ status: "Decision", basis: "Basis" }}>
                <input type="hidden" name="vendorId" value={vendor.id} />
                <Field label="Decision">
                  <Select name="status" defaultValue={vendor.approval?.status === "pre_approved" ? "none" : "pre_approved"}>
                    <option value="pre_approved">Pre-approve: we verified it as an appropriate provider</option>
                    <option value="blocked">Block: we will not pay it</option>
                    <option value="none">Clear our earlier decision</option>
                  </Select>
                </Field>
                <Field label="Basis" hint="What you checked, in your words (licence, registry, site visit). Recorded with your name and the time.">
                  <Textarea name="basis" rows={3} maxLength={1000} />
                </Field>
              </SgoActionForm>
            ) : (
              <p className="mt-3 text-sm text-fg-muted">Reviewers, admins and owners can record a decision.</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
