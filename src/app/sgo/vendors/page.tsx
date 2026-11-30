import { Store } from "lucide-react";
import type { Metadata } from "next";
import { Badge, Button, Card, DateTime, EmptyState, Field, Input, Money, PageHeader, Table, Tabs, type TableColumn } from "@/components/ui";
import { now } from "@/lib/clock";
import { listSgoVendors, SGO_VENDOR_FILTERS, type SgoVendorFilter, type SgoVendorListItem } from "@/server/vendors";
import { SGO_APPROVAL, VENDOR_KIND_LABEL, VENDOR_PLATFORM_STATUS } from "@/features/requests/labels";
import { REQUEST_PATHS } from "@/features/requests/paths";
import { serviceActor } from "@/features/requests/server/operations";
import { requireSgoPage } from "@/features/sgo/server/context";

export const metadata: Metadata = { title: "Vendors" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const FILTER_LABEL: Readonly<Record<SgoVendorFilter, string>> = { all: "All", no_decision: "No decision", pre_approved: "Pre-approved", blocked: "Blocked" };

export default async function SgoVendorsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const raw = first(params.filter);
  const filter: SgoVendorFilter = SGO_VENDOR_FILTERS.includes(raw as SgoVendorFilter) ? (raw as SgoVendorFilter) : "all";
  const q = (first(params.q) ?? "").slice(0, 100);
  const ctx = await requireSgoPage(REQUEST_PATHS.vendors(filter));
  const vendors = await listSgoVendors(ctx.org.id, { filter, query: q || null }, serviceActor(ctx.actor));
  const at = now();
  const withQuery = (f: SgoVendorFilter) => `${REQUEST_PATHS.vendors(f)}${q ? `${f === "all" ? "?" : "&"}q=${encodeURIComponent(q)}` : ""}`;

  const columns: Array<TableColumn<SgoVendorListItem>> = [
    {
      key: "name",
      header: "Vendor",
      primary: true,
      cell: (v) => (
        <span className="block max-w-72 truncate" title={v.name}>
          {v.name}
          <span className="block truncate text-xs font-normal text-fg-muted">
            {VENDOR_KIND_LABEL[v.kind]}
            {v.websiteHost ? ` · ${v.websiteHost}` : ""}
            {v.state ? ` · ${v.state}` : ""}
          </span>
        </span>
      ),
    },
    {
      key: "decision",
      header: "Your decision",
      cell: (v) => {
        const a = SGO_APPROVAL[v.approval?.status ?? "undecided"];
        return (
          <Badge tone={a.tone} size="sm">
            {a.label}
          </Badge>
        );
      },
    },
    {
      key: "platform",
      header: "Platform",
      hideWhenStacked: true,
      cell: (v) => (
        <Badge tone={VENDOR_PLATFORM_STATUS[v.platformStatus].tone} size="sm" title={VENDOR_PLATFORM_STATUS[v.platformStatus].hint}>
          {VENDOR_PLATFORM_STATUS[v.platformStatus].label}
        </Badge>
      ),
    },
    { key: "requests", header: "Requests", numeric: true, cell: (v) => (v.openCount > 0 ? `${v.requestCount} (${v.openCount} open)` : String(v.requestCount)) },
    { key: "approved", header: "Approved", numeric: true, cell: (v) => <Money cents={v.approvedCents} showCents /> },
    { key: "last", header: "Last request", numeric: true, cell: (v) => (v.lastRequestAt ? <DateTime value={v.lastRequestAt} format="relative" now={at} /> : <span className="text-fg-subtle">—</span>) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Vendors" description="The schools, tutors and providers your families named. Pre-approve the ones you verified as appropriate providers, or block the ones you will not pay." />
      <Card padding="none">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 sm:px-6">
          <Tabs divider={false} label="Filter vendors" current={withQuery(filter)} items={SGO_VENDOR_FILTERS.map((f) => ({ href: withQuery(f), label: FILTER_LABEL[f], match: "exact" as const }))} />
          <form method="get" action={REQUEST_PATHS.vendors()} className="flex items-end gap-2 py-2">
            {filter !== "all" ? <input type="hidden" name="filter" value={filter} /> : null}
            <Field label="Search vendors" hideLabel>
              <Input name="q" size="sm" defaultValue={q} placeholder="Vendor name" />
            </Field>
            <Button type="submit" size="sm" variant="secondary">
              Search
            </Button>
          </form>
        </div>
        <Table
          caption="Vendors, open requests first"
          columns={columns}
          rows={vendors}
          rowKey={(v) => v.id}
          rowHref={(v) => REQUEST_PATHS.vendor(v.id)}
          empty={<EmptyState size="sm" icon={<Store />} title={q || filter !== "all" ? "No vendor matches" : "No vendors yet"} description="A vendor appears here once a family names it in a request to your organization." />}
        />
      </Card>
    </div>
  );
}
