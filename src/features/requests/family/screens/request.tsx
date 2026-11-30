/**
 * /family/requests/{id} — where a request stands, in plain words; what is needed from the family now (answer a
 * question, add files, finish the income check, add a receipt with its due date); the organization's decision; the
 * details, files, receipts and timeline; and "cancel" while the organization has not decided. Never says a request
 * promises a scholarship, and never asks the family to pay.
 */
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Alert, Badge, Button, ConfirmButton, type Tone } from "@/components/ui";
import type { PurchaseRequestStatus } from "@/db/schema";
import { getDictionary } from "@/i18n";
import { isAppError } from "@/lib/errors";
import { formatUsd } from "@/lib/money";
import { familyDate, getFamilyRequest, listFamilyRequestTimeline, REQUEST_LIMITS, type FamilyRequestView, type FamilyTimelineEntry } from "@/server/requests";
import { MAX_UPLOAD_BYTES, UPLOAD_ACCEPT_ATTRIBUTE } from "@/server/storage";
import { AnswerForm } from "../components/request-forms";
import { DocumentUpload, ReceiptUpload } from "../components/upload-panels";
import { StartIncomeForm } from "../components/wizard-forms";
import { cancelAction } from "../server/actions";
import { firstParam, requireFamily, type FamilyContext, type SearchParams } from "../server/context";
import { familyRequestHref } from "../wizard";
import { Notice, RequestShell, SummaryList } from "./shell";
import { DocumentRows } from "./wizard";

export const STATUS_TONE: Readonly<Record<PurchaseRequestStatus, Tone>> = {
  draft: "neutral",
  submitted: "info",
  in_review: "info",
  more_info: "warning",
  approved: "success",
  declined: "neutral",
  canceled: "neutral",
  expired: "neutral",
  paid: "success",
  closed: "neutral",
};

function Card({ title, id, children, tone }: { title: string; id: string; children: ReactNode; tone?: "attention" }) {
  return (
    <section aria-labelledby={id} className={tone === "attention" ? "space-y-4 rounded-panel border border-warning-line bg-surface p-4 shadow-xs sm:p-5" : "space-y-4 rounded-panel border border-line bg-surface p-4 shadow-xs sm:p-5"}>
      <h2 id={id} className="text-lg font-semibold text-fg">
        {title}
      </h2>
      {children}
    </section>
  );
}

function periodText(view: FamilyRequestView, locale: "en" | "es"): string | null {
  const day = (iso: string) => familyDate(new Date(`${iso}T18:00:00Z`), locale);
  if (view.servicePeriodStart && view.servicePeriodEnd) return `${day(view.servicePeriodStart)} – ${day(view.servicePeriodEnd)}`;
  if (view.servicePeriodStart) return day(view.servicePeriodStart);
  return null;
}

function NextStep({ ctx, view }: { ctx: FamilyContext; view: FamilyRequestView }) {
  const t = ctx.t.request;
  const step = view.nextStep;
  const text = step.text[ctx.locale];
  const lang = ctx.locale === "es" ? "?lang=es" : "";
  const fields = { draft: view.id, lang: ctx.locale };
  switch (step.code) {
    case "finish_and_send":
      return (
        <Card title={t.nextTitle} id="next" tone="attention">
          <p className="text-fg">{text}</p>
          <Button href={`/apply/${encodeURIComponent(view.id)}${lang}`} size="lg" fullWidth>
            {t.continueDraft}
          </Button>
        </Card>
      );
    case "finish_income_check":
      return (
        <Card title={t.nextTitle} id="next" tone="attention">
          <p className="text-fg">{text}</p>
          {view.verification && view.verification.usable && !view.studentNotCovered ? (
            <Button href={`${view.verification.familyPath}${lang}`} size="lg" fullWidth>
              {t.finishIncome}
            </Button>
          ) : ctx.isOwner ? (
            <StartIncomeForm fields={fields} label={t.finishIncome} back="request" />
          ) : (
            <Alert tone="info">{ctx.t.income.ownerOnly}</Alert>
          )}
        </Card>
      );
    case "answer_question":
      return (
        <Card title={t.nextTitle} id="next" tone="attention">
          {view.moreInfo ? (
            <blockquote className="rounded-card border-l-4 border-warning-600 bg-warning-surface p-3">
              <p className="text-sm font-medium text-fg-muted">{t.questionTitle(view.sgo.name)}</p>
              <p className="mt-1 whitespace-pre-line text-fg">{view.moreInfo.message}</p>
            </blockquote>
          ) : null}
          <AnswerForm requestId={view.id} locale={ctx.locale} />
          <div className="space-y-3 border-t border-line pt-4">
            <h3 className="font-semibold text-fg">{t.filesTitle}</h3>
            <DocumentRows ctx={ctx} draft={view} back="request" />
            <DocumentUpload requestId={view.id} locale={ctx.locale} defaultKind="other" accept={UPLOAD_ACCEPT_ATTRIBUTE} maxSizeBytes={MAX_UPLOAD_BYTES} maxFiles={REQUEST_LIMITS.documentsPerRequest} />
          </div>
        </Card>
      );
    case "upload_receipt":
    case "receipt_overdue": {
      const due = step.dueAt ? familyDate(step.dueAt, ctx.locale) : null;
      return (
        <Card title={t.receiptTitle} id="next" tone="attention">
          <p className="text-fg">{text}</p>
          {due ? <p className="font-medium text-fg">{step.code === "receipt_overdue" ? t.receiptOverdue(due) : t.receiptDue(due)}</p> : null}
          {view.canUploadReceipt ? <ReceiptUpload requestId={view.id} locale={ctx.locale} accept={UPLOAD_ACCEPT_ATTRIBUTE} maxSizeBytes={MAX_UPLOAD_BYTES} /> : null}
        </Card>
      );
    }
    case "wait_for_review":
    case "receipt_under_review":
    case "nothing_needed":
      return (
        <Card title={t.nextTitle} id="next">
          <p className="text-fg">{text}</p>
        </Card>
      );
  }
}

function Decision({ ctx, view }: { ctx: FamilyContext; view: FamilyRequestView }) {
  const t = ctx.t.request;
  const d = view.decision;
  if (!d) return null;
  return (
    <Card title={t.decisionTitle} id="decision">
      {d.approvedAmountCents !== null ? <p className="text-lg font-semibold text-fg">{t.approvedFor(formatUsd(d.approvedAmountCents, { cents: true }))}</p> : null}
      {d.declineReason ? <p className="whitespace-pre-line text-fg">{t.reason(d.declineReason)}</p> : null}
      {view.payment ? <p className="text-fg">{t.paid(formatUsd(view.payment.paidAmountCents, { cents: true }))}</p> : null}
    </Card>
  );
}

function Receipts({ ctx, view }: { ctx: FamilyContext; view: FamilyRequestView }) {
  const t = ctx.t.request;
  if (view.receipts.length === 0) return null;
  return (
    <Card title={t.receiptsTitle} id="receipts">
      <ul className="divide-y divide-line rounded-card border border-line">
        {view.receipts.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span className="font-medium text-fg nums">{formatUsd(r.amountCents, { cents: true })}</span>
            <span className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
              <Badge tone={r.status === "accepted" ? "success" : r.status === "rejected" ? "danger" : "info"}>{t.receiptStatus[r.status]}</Badge>
              {r.status === "accepted" && r.acceptedAmountCents !== null ? t.receiptAccepted(formatUsd(r.acceptedAmountCents, { cents: true })) : null}
              {r.status === "rejected" && r.rejectReason ? t.reason(r.rejectReason) : null}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Timeline({ ctx, entries }: { ctx: FamilyContext; entries: FamilyTimelineEntry[] }) {
  const t = ctx.t;
  if (entries.length === 0) return null;
  return (
    <Card title={t.request.timelineTitle} id="timeline">
      <ol className="space-y-3">
        {[...entries].reverse().map((e) => (
          <li key={e.id} className="flex gap-3">
            <span aria-hidden="true" className="mt-2 size-2 shrink-0 rounded-full bg-ink-400" />
            <div className="min-w-0">
              <p className="text-fg">{t.events[e.type] ?? e.type}</p>
              <p className="text-sm text-fg-muted">
                {familyDate(e.at, ctx.locale)} · {e.by === "family" ? t.request.by.you : e.by === "organization" ? t.request.by.organization : t.request.by.system}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export async function renderFamilyRequest(id: string, query: SearchParams): Promise<ReactNode> {
  const ctx = await requireFamily(query, familyRequestHref(id));
  let view: FamilyRequestView;
  let entries: FamilyTimelineEntry[];
  try {
    [view, entries] = await Promise.all([getFamilyRequest(id, ctx.actor), listFamilyRequestTimeline(id, ctx.actor)]);
  } catch (e) {
    if (isAppError(e) && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  const t = ctx.t;
  const r = t.request;
  const d = getDictionary(ctx.locale);
  const notice = firstParam(query.notice);
  const error = firstParam(query.error);
  const period = periodText(view, ctx.locale);
  const studentName = `${view.student.firstName} ${view.student.lastName}`.trim();
  return (
    <RequestShell locale={ctx.locale} currentPath={familyRequestHref(view.id)} sandbox={view.mode === "test"} back={ctx.locale === "es" ? "/family?lang=es" : "/family"} orgName={view.sgo.name} showExit={false}>
      {notice === "sent" ? <Notice>{r.sent(view.sgo.name)}</Notice> : null}
      {notice === "answered" ? <Notice>{r.answered}</Notice> : null}
      {notice === "canceled" ? <Notice tone="info">{r.canceled}</Notice> : null}
      {error === "cancel" ? <Notice tone="danger">{t.errors.notCancelable}</Notice> : null}
      {error === "remove" ? <Notice tone="danger">{t.errors.generic}</Notice> : null}
      <header className="mb-6 space-y-2">
        <h1 className="text-2xl leading-tight font-semibold text-balance break-words text-fg sm:text-3xl">{r.title(view.vendor.name)}</h1>
        <p className="text-fg-muted">{r.meta(studentName, formatUsd(view.amountCents, { cents: true }))}</p>
      </header>
      <div className="space-y-5">
        <Card title={r.whereTitle} id="where">
          <p>
            <Badge tone={STATUS_TONE[view.status]}>{t.status[view.status]}</Badge>
          </p>
          <p className="text-fg">{view.statusText[ctx.locale]}</p>
        </Card>
        <NextStep ctx={ctx} view={view} />
        <Decision ctx={ctx} view={view} />
        <Receipts ctx={ctx} view={view} />
        <Card title={r.detailsTitle} id="details">
          <SummaryList
            rows={[
              { label: t.send.summary.provider, value: view.vendor.websiteHost ? `${view.vendor.name} · ${view.vendor.websiteHost}` : view.vendor.name },
              { label: t.send.summary.expense, value: <span className="whitespace-pre-line">{`${view.categoryLabel[ctx.locale]}: ${view.description}`}</span> },
              { label: t.send.summary.amount, value: formatUsd(view.amountCents, { cents: true }) },
              ...(period ? [{ label: r.dates, value: period }] : []),
              ...(view.vendorReference ? [{ label: t.expense.reference, value: view.vendorReference }] : []),
              { label: t.send.summary.organization, value: view.sgo.name },
            ]}
          />
          {view.nextStep.code !== "answer_question" ? (
            <div className="space-y-2">
              <h3 className="font-semibold text-fg">{r.filesTitle}</h3>
              <DocumentRows ctx={ctx} draft={view} back="request" />
            </div>
          ) : null}
        </Card>
        <Timeline ctx={ctx} entries={entries} />
        {view.canCancel ? (
          <div className="pt-2 text-center">
            <ConfirmButton
              label={r.cancel}
              variant="ghost"
              tone="danger"
              triggerClassName="min-h-11"
              title={r.cancelTitle}
              description={r.cancelBody}
              confirmLabel={r.cancel}
              cancelLabel={d.common.back}
              locale={ctx.locale}
              action={cancelAction}
              fields={{ draft: view.id, lang: ctx.locale }}
            />
          </div>
        ) : null}
        <p className="text-center text-sm text-fg-muted">{t.send.notAPromise}</p>
      </div>
    </RequestShell>
  );
}
