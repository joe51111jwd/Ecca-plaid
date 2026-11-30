import { Store } from "lucide-react";
import type { Metadata } from "next";
import { Badge, Button, Card, DateTime, Drawer, EmptyState, Field, Input, KeyValue, KeyValueList, PageHeader, Select, Table, Textarea, type TableColumn } from "@/components/ui";
import type { Mode, VendorStatus } from "@/db/schema";
import { AdminActionForm } from "@/features/admin/components/AdminActionForm";
import { requireAdminPage } from "@/features/admin/server/guard";
import { VENDOR_KIND_LABEL, VENDOR_PLATFORM_STATUS } from "@/features/requests/labels";
import { REQUEST_PATHS } from "@/features/requests/paths";
import { listVendorsForAdmin, type AdminVendorItem } from "@/server/vendors";
import { mergeVendorsAction, setVendorStatusAction } from "./_actions";

export const metadata: Metadata = { title: "Vendors" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const STATUSES: readonly VendorStatus[] = ["new", "verified", "blocked"];
/** Rows shown; the search narrows the rest. */
const ADMIN_VENDOR_LIMIT = 200;

export default async function AdminVendorsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const mode: Mode = first(params.mode) === "live" ? "live" : "test";
  const rawStatus = first(params.status);
  const status = STATUSES.includes(rawStatus as VendorStatus) ? (rawStatus as VendorStatus) : undefined;
  const q = (first(params.q) ?? "").slice(0, 100);
  const selectedId = first(params.vendor) ?? null;
  const access = await requireAdminPage(REQUEST_PATHS.adminVendors);
  const rows = await listVendorsForAdmin({ mode, ...(status ? { status } : {}), ...(q ? { query: q } : {}), limit: ADMIN_VENDOR_LIMIT }, { userId: access.user.id });
  const selected = selectedId ? (rows.find((r) => r.vendor.id === selectedId) ?? null) : null;
  const href = (extra: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    const merged = { mode: mode === "live" ? "live" : undefined, status, q: q || undefined, ...extra };
    for (const [k, v] of Object.entries(merged)) if (v) sp.set(k, v);
    const s = sp.toString();
    return `${REQUEST_PATHS.adminVendors}${s ? `?${s}` : ""}`;
  };

  const columns: Array<TableColumn<AdminVendorItem>> = [
    {
      key: "name",
      header: "Vendor",
      primary: true,
      cell: (r) => (
        <span className="block max-w-72 truncate" title={r.vendor.name}>
          {r.vendor.name}
          <span className="block truncate font-mono text-xs font-normal text-fg-muted">{r.vendor.id}</span>
        </span>
      ),
    },
    { key: "kind", header: "Kind", cell: (r) => VENDOR_KIND_LABEL[r.vendor.kind] },
    {
      key: "where",
      header: "Website · place",
      hideWhenStacked: true,
      cell: (r) => <span className="block max-w-56 truncate">{[r.vendor.websiteHost, [r.vendor.city, r.vendor.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || "—"}</span>,
    },
    { key: "status", header: "Status", cell: (r) => <Badge tone={VENDOR_PLATFORM_STATUS[r.vendor.status].tone} size="sm">{VENDOR_PLATFORM_STATUS[r.vendor.status].label}</Badge> },
    { key: "requests", header: "Requests", numeric: true, cell: (r) => String(r.requestCount) },
    { key: "created", header: "Named", numeric: true, cell: (r) => <DateTime value={r.vendor.createdAt} format="date" /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Vendors" description="Every school, tutor and provider families named, across all organizations. Block one platform-wide, mark one as checked, or merge duplicates." />
      <Card padding="none">
        <form method="get" action={REQUEST_PATHS.adminVendors} className="flex flex-wrap items-end gap-3 border-b border-line px-5 py-3 sm:px-6">
          <Field label="Mode">
            <Select name="mode" size="sm" defaultValue={mode}>
              <option value="test">Sandbox</option>
              <option value="live">Live</option>
            </Select>
          </Field>
          <Field label="Status">
            <Select name="status" size="sm" defaultValue={status ?? ""}>
              <option value="">Any</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {VENDOR_PLATFORM_STATUS[s].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Name">
            <Input name="q" size="sm" defaultValue={q} />
          </Field>
          <Button type="submit" size="sm" variant="secondary">
            Filter
          </Button>
        </form>
        <Table
          caption="Vendors, newest first"
          density="compact"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.vendor.id}
          rowHref={(r) => href({ vendor: r.vendor.id })}
          selectedKey={selected?.vendor.id ?? null}
          empty={<EmptyState size="sm" icon={<Store />} title="No vendors" description="Vendors appear when families name them in a purchase request." />}
        />
      </Card>

      <Drawer open={selected !== null} closeHref={href({})} size="md" title={selected?.vendor.name ?? "Vendor"} description="Details are as a family typed them unless the status says the platform checked them.">
        {selected ? (
          <div className="space-y-6">
            <KeyValueList dense>
              <KeyValue label="Id">
                <span className="font-mono text-xs">{selected.vendor.id}</span>
              </KeyValue>
              <KeyValue label="Status">{VENDOR_PLATFORM_STATUS[selected.vendor.status].label}</KeyValue>
              {selected.vendor.statusNote ? <KeyValue label="Last reason">{selected.vendor.statusNote}</KeyValue> : null}
              <KeyValue label="Website">{selected.vendor.websiteHost ?? "Not given"}</KeyValue>
              <KeyValue label="Email">{selected.vendor.contactEmail ?? "Not given"}</KeyValue>
              <KeyValue label="Requests">{String(selected.requestCount)}</KeyValue>
              <KeyValue label="Refund terms">{selected.vendor.refundTermsAcceptedAt ? <DateTime value={selected.vendor.refundTermsAcceptedAt} format="date" /> : "Never accepted"}</KeyValue>
            </KeyValueList>
            <h3 className="text-sm font-semibold text-fg">Platform status</h3>
            <AdminActionForm
              action={setVendorStatusAction}
              submitLabel="Change status"
              submitSize="sm"
              fieldLabels={{ status: "Status", note: "Reason" }}
              confirm={{ title: "Change this vendor's status?", description: "Blocking stops new requests naming it and any route paying it, at every organization.", confirmLabel: "Change status", tone: "danger" }}
            >
              <input type="hidden" name="vendorId" value={selected.vendor.id} />
              <Field label="New status">
                <Select name="status" size="sm" defaultValue={selected.vendor.status === "blocked" ? "new" : "blocked"}>
                  <option value="blocked">Block platform-wide</option>
                  <option value="verified">Checked: exists as named</option>
                  <option value="new">Unchecked (unblock)</option>
                </Select>
              </Field>
              <Field label="Reason" hint="Recorded in the audit log.">
                <Textarea name="note" rows={2} maxLength={1000} />
              </Field>
            </AdminActionForm>
            <h3 className="border-t border-line pt-4 text-sm font-semibold text-fg">Merge a duplicate</h3>
            <AdminActionForm
              action={mergeVendorsAction}
              submitLabel="Merge into the vendor below"
              submitVariant="secondary"
              submitSize="sm"
              fieldLabels={{ survivorId: "Vendor to keep", note: "Reason" }}
              confirm={{ title: "Merge this vendor?", description: "Its requests and organization decisions move to the vendor you keep. This cannot be undone here.", confirmLabel: "Merge", tone: "danger" }}
            >
              <input type="hidden" name="duplicateId" value={selected.vendor.id} />
              <Field label="Id of the vendor to keep" hint="This one becomes a duplicate pointing at it. Same mode only.">
                <Input name="survivorId" size="sm" className="font-mono" autoComplete="off" />
              </Field>
              <Field label="Reason">
                <Input name="note" size="sm" maxLength={1000} />
              </Field>
            </AdminActionForm>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
