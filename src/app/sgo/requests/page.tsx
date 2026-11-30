import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { Badge, Card, CardFooter, EmptyState, Money, PageHeader, Pagination, Table, Tabs, TextLink, type TableColumn } from "@/components/ui";
import { now } from "@/lib/clock";
import type { RequestQueueItem } from "@/server/requests";
import { Flags } from "@/features/requests/components/Flags";
import { ageDays, ageLabel, CATEGORY_SHORT, isQueueTab, QUEUE_EMPTY, QUEUE_TABS, queueFlags, REQUEST_STATUS, ROUTE_SHORT, VENDOR_KIND_LABEL, type QueueTab } from "@/features/requests/labels";
import { REQUEST_PATHS } from "@/features/requests/paths";
import { loadQueue } from "@/features/requests/server/queries";
import { money } from "@/features/requests/view-model";
import { REVIEW_WAITING_LONG_DAYS } from "@/features/sgo/policy";
import { requireSgoPage } from "@/features/sgo/server/context";

export const metadata: Metadata = { title: "Purchase requests" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function RequestQueuePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const rawTab = first(params.tab);
  const tab: QueueTab = isQueueTab(rawTab) ? rawTab : "to_review";
  const cursor = first(params.cursor)?.slice(0, 300) || null;
  const ctx = await requireSgoPage(REQUEST_PATHS.queue(tab));
  const page = await loadQueue(ctx.actor, tab, cursor);
  const at = now();
  const closedTab = tab === "closed" || tab === "declined";

  const columns: Array<TableColumn<RequestQueueItem>> = [
    {
      key: "student",
      header: "Student",
      primary: true,
      cell: (i) => (
        <span className="block max-w-48 truncate" title={`${i.studentName}${i.familyName ? ` · ${i.familyName}` : ""}`}>
          {i.studentName}
          <span className="block truncate text-xs font-normal text-fg-muted">{i.familyName ? `Family: ${i.familyName}` : "Family name not on file"}</span>
        </span>
      ),
    },
    {
      key: "vendor",
      header: "Vendor",
      cell: (i) => (
        <span className="block max-w-48 truncate" title={i.vendorName}>
          {i.vendorName}
          <span className="block truncate text-xs text-fg-muted">
            {VENDOR_KIND_LABEL[i.vendorKind]}
            {i.vendorApproval === "pre_approved" ? " · pre-approved" : ""}
          </span>
        </span>
      ),
    },
    {
      key: "category",
      header: "Category",
      hideWhenStacked: true,
      cell: (i) => (
        <span>
          {CATEGORY_SHORT[i.category]}
          {i.route ? <span className="block text-xs text-fg-muted">{ROUTE_SHORT[i.route]}</span> : null}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (i) => (
        <span className="inline-flex flex-col items-end">
          <Money cents={i.amountCents} showCents />
          {i.approvedAmountCents !== null && i.approvedAmountCents !== i.amountCents ? <span className="text-xs text-fg-muted">approved {money(i.approvedAmountCents)}</span> : null}
        </span>
      ),
    },
    {
      key: "age",
      header: closedTab ? "Sent" : "Waiting",
      numeric: true,
      cell: (i) => {
        const days = ageDays(i.submittedAt, at);
        return closedTab ? (
          <span className="text-fg-muted">{ageLabel(i.submittedAt, at)}</span>
        ) : (
          <Badge tone={days !== null && days >= REVIEW_WAITING_LONG_DAYS && tab === "to_review" ? "danger" : "neutral"} size="sm">
            {ageLabel(i.submittedAt, at)}
          </Badge>
        );
      },
    },
    {
      key: "flags",
      header: "Flags",
      wrap: true,
      cell: (i) => {
        const flags = queueFlags(i, money);
        return flags.length > 0 ? <Flags flags={flags} max={3} /> : closedTab ? <Badge tone={REQUEST_STATUS[i.status].tone} size="sm">{REQUEST_STATUS[i.status].label}</Badge> : <span className="text-fg-subtle">—</span>;
      },
    },
  ];

  const tabs = QUEUE_TABS.filter((t) => t.queue !== "awaiting_income_check" || page.queueCounts.awaiting_income_check > 0 || tab === "awaiting_income_check");
  const empty = QUEUE_EMPTY[tab];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase requests"
        description="Requests families sent for any school, tutor or provider, including ones that have never heard of this service. An approval is your organization's own decision."
        actions={
          <span className="flex flex-wrap gap-3 text-sm">
            <TextLink href={REQUEST_PATHS.payments}>Payments ledger</TextLink>
            <TextLink href={REQUEST_PATHS.vendors()}>Vendors</TextLink>
          </span>
        }
      />
      <Card padding="none">
        <div className="border-b border-line px-3">
          <Tabs
            divider={false}
            label="Request queues"
            current={REQUEST_PATHS.queue(tab)}
            className="[&_ul]:gap-2.5"
            // Finished tabs carry no count: nothing there waits on anyone.
            items={tabs.map((t) => ({ href: REQUEST_PATHS.queue(t.queue), label: t.label, ...(t.queue === "closed" || t.queue === "declined" ? {} : { count: page.queueCounts[t.queue] }), match: "exact" as const }))}
          />
        </div>
        <Table
          caption={`${tabs.find((t) => t.queue === tab)?.label ?? "Requests"}, ${closedTab ? "oldest first" : "longest waiting first"}`}
          columns={columns}
          rows={page.items}
          rowKey={(i) => i.id}
          rowHref={(i) => REQUEST_PATHS.request(i.id)}
          empty={<EmptyState size="sm" icon={<Inbox />} title={empty.title} description={empty.description} />}
        />
        {cursor || page.nextCursor ? (
          <CardFooter>
            <Pagination prevHref={cursor ? REQUEST_PATHS.queue(tab) : null} nextHref={page.nextCursor ? REQUEST_PATHS.queue(tab, page.nextCursor) : null} summary={`${page.items.length} shown`} />
          </CardFooter>
        ) : null}
      </Card>
    </div>
  );
}
