import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Alert, Badge, Drawer, PageHeader, Timeline } from "@/components/ui";
import { centralDateString, now } from "@/lib/clock";
import { isAppError } from "@/lib/errors";
import { unacknowledgedDuplicates } from "@/server/requests";
import { ActionPanel } from "@/features/requests/components/ActionPanel";
import { DuplicatesCard, ExpenseCard, HouseholdCard, VendorCard } from "@/features/requests/components/ExpensePanels";
import { PaymentsCard } from "@/features/requests/components/PaymentsCard";
import { Flags } from "@/features/requests/components/Flags";
import { queueFlags, REQUEST_STATUS, requestEventActor, requestEventLabel, ROUTE_LABEL } from "@/features/requests/labels";
import { REQUEST_PATHS } from "@/features/requests/paths";
import { loadRequestScreen } from "@/features/requests/server/queries";
import { money, outcomeLine, requestPermissions } from "@/features/requests/view-model";
import { HashValue } from "@/features/sgo/components/HashValue";
import { DownloadLink } from "@/features/sgo/components/DownloadLink";
import { requireSgoPage } from "@/features/sgo/server/context";
import {
  acceptReceiptAction,
  addReceiptAction,
  approveRequestAction,
  askMoreInfoAction,
  cancelPaymentAction,
  declineRequestAction,
  issueCardAction,
  recordPaymentAction,
  recordRefundAction,
  rejectReceiptAction,
  requireReceiptAction,
  revealCardAction,
  sendPayLinkAction,
  simulateChargeAction,
  simulatePayoutSettleAction,
  vendorApprovalAction,
  withdrawApprovalAction,
} from "../_actions";

export const metadata: Metadata = { title: "Purchase request" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function RequestPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const query = await searchParams;
  const path = REQUEST_PATHS.request(id);
  const ctx = await requireSgoPage(path);

  let screen;
  try {
    // Scoped to the dashboard's organization AND mode: another SGO's request, or the other mode's, is not found.
    screen = await loadRequestScreen(ctx.actor, id);
  } catch (e) {
    if (isAppError(e) && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const d = screen.detail;
  const r = d.request;
  const at = now();
  const permissions = requestPermissions(ctx.role, ctx.mode);
  const outcome = outcomeLine(d, screen.disbursements);
  const viewHref = (documentId: string) => `${path}?view=${encodeURIComponent(documentId)}`;
  const viewId = typeof query.view === "string" ? query.view : null;
  const viewing = viewId ? (d.documents.find((doc) => doc.id === viewId && !doc.removed) ?? null) : null;
  const fileHref = (documentId: string) => REQUEST_PATHS.document(r.id, documentId);
  const flags = queueFlags(
    {
      vendorKind: d.vendor.kind,
      vendorPlatformStatus: d.vendor.platformStatus,
      vendorApproval: d.vendor.approval && d.vendor.approval.status !== "none" ? d.vendor.approval.status : null,
      category: r.category,
      duplicateCodes: unacknowledgedDuplicates(d.duplicates, r.decision.duplicateAcknowledgement),
      receiptOverdue: d.payment.receipt.overdue,
      receiptsToReview: d.payment.receipts.filter((x) => x.status === "submitted").length,
      refundDueCents: d.payment.receipt.refundDueCents,
      vendorDisputed: d.payment.vendorDispute !== null && r.status === "approved",
    },
    money,
  );
  const status = REQUEST_STATUS[r.status];

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="wrap-anywhere">
            {d.student.firstName} {d.student.lastName} · {d.vendor.name}
          </span>
        }
        back={{ href: REQUEST_PATHS.queue(), label: "Purchase requests" }}
        description={
          <>
            {d.family.ownerName ? `Family: ${d.family.ownerName} · ` : ""}
            {money(r.amountCents)} requested{r.submittedAt ? ` · sent ${centralDateString(r.submittedAt)}` : ""} · <HashValue value={r.id} label="request id" />
          </>
        }
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={status.tone}>{status.label}</Badge>
            {r.decision.route ? <Badge tone="brand">{ROUTE_LABEL[r.decision.route]}</Badge> : null}
            <Flags flags={flags} />
          </div>
        }
      />

      <Alert tone={outcome.tone === "neutral" ? "neutral" : outcome.tone} role="status">
        {outcome.text}
      </Alert>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-6">
          <ExpenseCard detail={d} viewHref={viewHref} />
          <VendorCard detail={d} orgId={ctx.org.id} mode={ctx.mode} canManage={permissions.canManageVendor} approvalAction={vendorApprovalAction} />
          <div className="grid gap-6 lg:grid-cols-2">
            <HouseholdCard detail={d} />
            <DuplicatesCard detail={d} />
          </div>
        </div>
        <div className="space-y-6">
          <ActionPanel
            screen={screen}
            orgId={ctx.org.id}
            mode={ctx.mode}
            today={centralDateString(at)}
            permissions={permissions}
            viewHref={viewHref}
            actions={{
              approve: approveRequestAction,
              moreInfo: askMoreInfoAction,
              decline: declineRequestAction,
              sendPayLink: sendPayLinkAction,
              issueCard: issueCardAction,
              revealCard: revealCardAction,
              simulateCharge: simulateChargeAction,
              simulatePayoutSettle: simulatePayoutSettleAction,
              cancelPayment: cancelPaymentAction,
              withdraw: withdrawApprovalAction,
              recordPayment: recordPaymentAction,
              acceptReceipt: acceptReceiptAction,
              rejectReceipt: rejectReceiptAction,
              requireReceipt: requireReceiptAction,
              addReceipt: addReceiptAction,
              recordRefund: recordRefundAction,
            }}
          />
          <PaymentsCard detail={d} disbursements={screen.disbursements} viewHref={viewHref} />
          <section aria-labelledby="timeline-heading" className="rounded-card border border-line bg-surface p-5">
            <h2 id="timeline-heading" className="mb-4 text-lg font-semibold text-fg">
              Timeline
            </h2>
            <Timeline
              label="Request history"
              format="relative"
              now={at}
              items={[...d.timeline].reverse().map((e, i) => ({ id: `${i}-${e.type}`, title: requestEventLabel(e.type), at: e.at, actor: requestEventActor(e.actorType, e.actorId, screen.names) }))}
            />
          </section>
        </div>
      </div>

      <Drawer open={viewing !== null} closeHref={path} size="lg" title={viewing?.filename ?? "Document"} description="Opening this file is recorded in your organization's audit log.">
        {viewing ? (
          <div className="space-y-3">
            {viewing.contentType.startsWith("image/") ? (
              // eslint-disable-next-line @next/next/no-img-element -- an audited, private, per-request file: next/image would cache and re-serve it
              <img src={fileHref(viewing.id)} alt={`Uploaded file ${viewing.filename}`} className="max-h-[75vh] w-full rounded-card border border-line object-contain" />
            ) : viewing.contentType === "application/pdf" ? (
              <iframe src={fileHref(viewing.id)} title={`Uploaded file ${viewing.filename}`} className="h-[75vh] w-full rounded-card border border-line bg-sunken" />
            ) : (
              <p className="text-sm">This kind of file cannot be shown in the browser.</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-muted">
              <span className="inline-flex items-center gap-1">
                SHA-256 <HashValue value={viewing.sha256} label={`SHA-256 of ${viewing.filename}`} />
              </span>
              <DownloadLink href={fileHref(viewing.id)} newTab>
                {viewing.contentType === "application/pdf" ? "Not showing? Open in a new tab" : "Open in a new tab"}
              </DownloadLink>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
