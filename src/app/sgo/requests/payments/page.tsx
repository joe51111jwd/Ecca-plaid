import { WalletCards } from "lucide-react";
import type { Metadata } from "next";
import { Badge, Button, Card, CardFooter, CardHeader, DateTime, Disclosure, EmptyState, Field, Input, LegalNote, Money, PageHeader, Pagination, Select, Table, TextLink, type TableColumn } from "@/components/ui";
import { PAYMENT_ROUTES, type PaymentRoute } from "@/db/schema";
import { centralDateString, now } from "@/lib/clock";
import { isAppError } from "@/lib/errors";
import { listPayments, PROPOSED_RULES_NOTE, RETURN_INCOME_NOTE, studentTotals, type PaymentLedgerItem, type StudentTotals } from "@/server/disbursements";
import { DISBURSEMENT_STATUS, METHOD_LABEL, ROUTE_SHORT } from "@/features/requests/labels";
import { REQUEST_PATHS } from "@/features/requests/paths";
import { serviceActor } from "@/features/requests/server/operations";
import { requireSgoPage } from "@/features/sgo/server/context";

export const metadata: Metadata = { title: "Request payments" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const PAGE_SIZE = 50;

function isRoute(v: unknown): v is PaymentRoute {
  return typeof v === "string" && (PAYMENT_ROUTES as readonly string[]).includes(v);
}

const LEDGER: Array<TableColumn<PaymentLedgerItem>> = [
  {
    key: "who",
    header: "Student · vendor",
    primary: true,
    cell: (p) => (
      <span className="block max-w-64 truncate" title={`${p.studentName} · ${p.vendorName}`}>
        {p.studentName}
        <span className="block truncate text-xs font-normal text-fg-muted">{p.vendorName}</span>
      </span>
    ),
  },
  {
    key: "route",
    header: "Route · method",
    cell: (p) => (
      <span>
        {ROUTE_SHORT[p.route]}
        <span className="block text-xs text-fg-muted">
          {METHOD_LABEL[p.method]}
          {p.simulated ? " · simulated" : ""}
        </span>
      </span>
    ),
  },
  { key: "status", header: "Status", cell: (p) => <Badge tone={DISBURSEMENT_STATUS[p.status].tone} size="sm">{DISBURSEMENT_STATUS[p.status].label}</Badge> },
  {
    key: "fees",
    header: "Fees",
    hideWhenStacked: true,
    cell: (p) =>
      p.fees.sgoFeeCents + p.fees.vendorFeeCents === 0 ? (
        <span className="text-fg-subtle">None</span>
      ) : (
        <span className="text-xs">
          You <Money cents={p.fees.sgoFeeCents} showCents /> · vendor <Money cents={p.fees.vendorFeeCents} showCents />
        </span>
      ),
  },
  { key: "amount", header: "Amount", numeric: true, cell: (p) => <Money cents={p.settledAmountCents ?? p.amountCents} showCents /> },
  { key: "date", header: "Date", numeric: true, cell: (p) => <DateTime value={p.settledAt ?? p.createdAt} format="date" /> },
];

const TOTALS: Array<TableColumn<StudentTotals>> = [
  { key: "student", header: "Student", primary: true, cell: (t) => <span className="block max-w-56 truncate">{t.studentName}</span> },
  { key: "requests", header: "Requests", numeric: true, cell: (t) => t.requestCount },
  { key: "requested", header: "Requested", numeric: true, cell: (t) => <Money cents={t.requestedCents} showCents /> },
  { key: "approved", header: "Approved", numeric: true, cell: (t) => <Money cents={t.approvedCents} showCents /> },
  { key: "paid", header: "Paid", numeric: true, cell: (t) => <Money cents={t.paidCents} showCents /> },
  { key: "receipted", header: "Receipted", numeric: true, cell: (t) => <Money cents={t.receiptedCents} showCents /> },
  { key: "due", header: "Due back", numeric: true, cell: (t) => (t.refundDueCents > 0 ? <span className="text-warning-fg"><Money cents={t.refundDueCents} showCents /></span> : <Money cents={0} showCents />) },
];

export default async function RequestPaymentsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const route = isRoute(first(params.route)) ? (first(params.route) as PaymentRoute) : undefined;
  const cursor = first(params.cursor)?.slice(0, 300) || null;
  const href = (r?: PaymentRoute, c?: string | null) => {
    const sp = new URLSearchParams();
    if (r) sp.set("route", r);
    if (c) sp.set("cursor", c);
    const s = sp.toString();
    return `${REQUEST_PATHS.payments}${s ? `?${s}` : ""}`;
  };
  const ctx = await requireSgoPage(href(route));
  const actor = serviceActor(ctx.actor);
  const query = { limit: PAGE_SIZE, ...(route ? { route } : {}) };
  const [page, totals] = await Promise.all([
    listPayments(ctx.org.id, { ...query, cursor }, actor).catch((e: unknown) => {
      if (cursor && isAppError(e) && e.code === "bad_request") return listPayments(ctx.org.id, query, actor);
      throw e;
    }),
    studentTotals(ctx.org.id, actor),
  ]);
  const today = centralDateString(now());
  const yearStart = `${today.slice(0, 4)}-01-01`;

  return (
    <div className="space-y-6">
      <PageHeader title="Request payments" back={{ href: REQUEST_PATHS.queue(), label: "Purchase requests" }} description="Every payment for a purchase request: who was paid, by which route, and every fee. Families never pay a fee." />

      <Card>
        <CardHeader title="Export for the auditor (CSV)" level={2} description="Payments settled and returns received in a period, grouped by payment route, with the rule each route rests on." />
        <form method="get" action={REQUEST_PATHS.paymentsExport} className="mt-4 flex flex-wrap items-end gap-3">
          <Field label="From">
            <Input name="from" type="date" size="sm" defaultValue={yearStart} max={today} />
          </Field>
          <Field label="To">
            <Input name="to" type="date" size="sm" defaultValue={today} max={today} />
          </Field>
          <Button type="submit" size="sm" variant="secondary">
            Download CSV
          </Button>
        </form>
        <Disclosure variant="plain" className="mt-3 text-sm" summary="About this export">
          <p className="mt-1 text-xs text-fg-muted">
            {PROPOSED_RULES_NOTE} {RETURN_INCOME_NOTE}
            {ctx.mode === "test" ? " Sandbox payments are marked simulated." : ""}
          </p>
        </Disclosure>
      </Card>

      <Card padding="none">
        <CardHeader
          title="Payments"
          divided
          actions={
            <form method="get" action={REQUEST_PATHS.payments} className="flex items-end gap-2">
              <Field label="Route" hideLabel>
                <Select name="route" size="sm" defaultValue={route ?? ""}>
                  <option value="">All routes</option>
                  {PAYMENT_ROUTES.map((r) => (
                    <option key={r} value={r}>
                      {ROUTE_SHORT[r]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button type="submit" size="sm" variant="secondary">
                Filter
              </Button>
            </form>
          }
        />
        <Table
          caption="Payments, newest first"
          density="compact"
          columns={LEDGER}
          rows={page.items}
          rowKey={(p) => p.id}
          rowHref={(p) => REQUEST_PATHS.request(p.requestId)}
          empty={<EmptyState size="sm" icon={<WalletCards />} title="No payments yet" description="Payments appear here when you send a payment link, issue a card or record a payment your organization made." />}
        />
        {cursor || page.nextCursor ? (
          <CardFooter>
            <Pagination prevHref={cursor ? href(route) : null} nextHref={page.nextCursor ? href(route, page.nextCursor) : null} summary={`${page.items.length} shown`} />
          </CardFooter>
        ) : null}
      </Card>

      <Card padding="none">
        <CardHeader title="By student" divided description="Requested, approved, paid and receipted per student, and anything due back to your organization." />
        <Table caption="Totals by student" density="compact" columns={TOTALS} rows={totals} rowKey={(t) => t.studentMemberId} empty={<EmptyState size="sm" title="No requests yet" description="Totals appear once families send requests." />} />
      </Card>

      <LegalNote>
        This service holds no money. A recorded payment is one your organization made from its own bank. <TextLink href={REQUEST_PATHS.queue("receipts_due")}>Receipts due</TextLink>
      </LegalNote>
    </div>
  );
}
