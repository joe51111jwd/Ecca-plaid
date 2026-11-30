/**
 * The request wizard, one screen per step (see ../wizard.ts for the step model and guards). Before the draft is saved
 * the screens read the sealed pending cookie; after, the saved draft through the requests service. Each screen loads
 * what it shows through the services and renders one task; the forms post to ../server/actions.
 */
import { CircleCheck, Clock, UserPlus } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Alert, Badge, Button, ConfirmButton, Disclosure } from "@/components/ui";
import { REQUEST_CATEGORIES, type VendorKind } from "@/db/schema";
import { ConsentText, familyDate } from "@/features/intake/screens/steps";
import { getDictionary } from "@/i18n";
import { isAppError } from "@/lib/errors";
import { formatUsd } from "@/lib/money";
import { CATEGORY_INFO, getFamilyRequest, listSgosAcceptingRequests, needsNotSettledCaution, previewStatement, REQUEST_LIMITS, type FamilyRequestView } from "@/server/requests";
import { MAX_UPLOAD_BYTES, UPLOAD_ACCEPT_ATTRIBUTE } from "@/server/storage";
import { FAMILY_VERIFICATION_PATH, getFamilyView, previewPassportConsent } from "@/server/verifications";
import { searchVendors } from "@/server/vendors";
import { AddStudentForm, ExpenseForm, HouseholdAddressForm, OrganizationForm, PassportReuseForm, SendForm, StartIncomeForm, WhoForm, type ExpenseDefaults, type WizardFields } from "../components/wizard-forms";
import { DocumentUpload } from "../components/upload-panels";
import { emptyPending, withPrefill, type PendingRequest } from "../pending";
import { parsePrefill, prefillQuery } from "../prefill";
import { removeDocumentAction, startOverAction } from "../server/actions";
import { firstParam, requireFamily, type FamilyContext, type SearchParams } from "../server/context";
import { readPending } from "../server/pending-cookie";
import { familyRequestHref, guardStep, isWizardStep, previousStep, stepHref, type WizardFacts, type WizardStep } from "../wizard";
import { Notice, RequestShell, ScreenTitle, SummaryList } from "./shell";

const PRICE_KINDS = new Set(["invoice", "quote", "receipt"]);

type Loaded = { kind: "pending"; ctx: FamilyContext; pending: PendingRequest; facts: WizardFacts } | { kind: "draft"; ctx: FamilyContext; draft: FamilyRequestView; facts: WizardFacts };

export function draftFacts(d: FamilyRequestView): WizardFacts {
  return {
    draftId: d.id,
    hasStudent: true,
    hasVendor: true,
    hasExpense: true,
    hasPriceDocument: d.documents.some((x) => PRICE_KINDS.has(x.kind)),
    hasVerification: d.verification !== null && d.verification.usable && !d.studentNotCovered,
  };
}

function pendingFacts(p: PendingRequest): WizardFacts {
  return { draftId: null, hasStudent: p.studentMemberId !== null, hasVendor: p.vendor !== null, hasExpense: p.expense !== null, hasPriceDocument: false, hasVerification: false };
}

async function load(draftId: string | null, step: WizardStep, query: SearchParams): Promise<Loaded> {
  const here = draftId ? stepHref(draftId, step) : `${stepHref(null, step)}${prefillQuery(parsePrefill(query).values) ? `?${prefillQuery(parsePrefill(query).values)}` : ""}`;
  const ctx = await requireFamily(query, here);
  if (draftId) {
    let draft: FamilyRequestView;
    try {
      draft = await getFamilyRequest(draftId, ctx.actor);
    } catch (e) {
      if (isAppError(e) && (e.code === "not_found" || e.code === "forbidden")) notFound();
      throw e;
    }
    if (draft.status !== "draft") redirect(familyRequestHref(draft.id, ctx.locale));
    return { kind: "draft", ctx, draft, facts: draftFacts(draft) };
  }
  const stored = await readPending({ userId: ctx.user.id, householdId: ctx.household.id });
  const linked = parsePrefill(query).values;
  const pending = stored && stored.mode === ctx.mode ? withPrefill(stored, linked) : emptyPending(ctx.user.id, ctx.household.id, ctx.mode, linked);
  // A student removed from the household since is no longer a choice.
  if (pending.studentMemberId && !ctx.household.studentIds.includes(pending.studentMemberId)) pending.studentMemberId = null;
  return { kind: "pending", ctx, pending, facts: pendingFacts(pending) };
}

/** /apply/new/{step} and /apply/{id}/{step}. Unknown steps are not found; steps not open yet redirect. */
export async function renderWizardStep(draftId: string | null, stepParam: string, query: SearchParams): Promise<ReactNode> {
  if (!isWizardStep(stepParam)) notFound();
  const step = stepParam;
  if (draftId === null && (step === "documents" || step === "income" || step === "send")) redirect(stepHref(null, "organization"));
  const loaded = await load(draftId, step, query);
  const { ctx, facts } = loaded;
  const guard = guardStep(step, facts);
  if (!guard.ok) redirect(stepHref(facts.draftId, guard.redirectTo, ctx.locale));
  const fields: WizardFields = { draft: facts.draftId ?? "", lang: ctx.locale };
  const prev = previousStep(step);
  const back = prev && (facts.draftId || prev !== "organization") ? stepHref(facts.draftId, prev, ctx.locale) : step === "who" ? (ctx.locale === "es" ? "/apply?lang=es" : "/apply") : null;
  const orgName = loaded.kind === "draft" ? loaded.draft.sgo.name : null;
  const sandbox = loaded.kind === "draft" ? loaded.draft.mode === "test" : ctx.mode === "test";
  const body = await screen(step, loaded, fields, query);
  return (
    <RequestShell locale={ctx.locale} currentPath={stepHref(facts.draftId, step)} sandbox={sandbox} step={step} back={back} orgName={orgName}>
      {firstParam(query.notice) === "saved" ? <Notice>{ctx.t.wizard.saved}</Notice> : null}
      {body}
    </RequestShell>
  );
}

async function screen(step: WizardStep, loaded: Loaded, fields: WizardFields, query: SearchParams): Promise<ReactNode> {
  switch (step) {
    case "who":
      return whoScreen(loaded, fields, query);
    case "expense":
      return expenseScreen(loaded, fields);
    case "organization":
      return organizationScreen(loaded, fields);
    case "documents":
      return loaded.kind === "draft" ? documentsScreen(loaded.ctx, loaded.draft, fields, query) : null;
    case "income":
      return loaded.kind === "draft" ? incomeScreen(loaded.ctx, loaded.draft, fields, query) : null;
    case "send":
      return loaded.kind === "draft" ? sendScreen(loaded.ctx, loaded.draft, fields) : null;
  }
}

/* ------------------------------------------------------------------------------------------ step 1 */

async function whoScreen(loaded: Loaded, fields: WizardFields, query: SearchParams): Promise<ReactNode> {
  const { ctx } = loaded;
  const t = ctx.t;
  const q = (firstParam(query.q) ?? "").trim().slice(0, 80);
  const students = ctx.household.members.filter((m) => m.kind === "student").map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`.trim() }));
  const results = await searchVendors(ctx.household.id, { query: q.length >= 2 ? q : null, mode: loaded.kind === "draft" ? loaded.draft.mode : ctx.mode }, ctx.actor).catch(() => []);
  const prefill = loaded.kind === "pending" ? loaded.pending.prefill : {};
  const current =
    loaded.kind === "draft"
      ? { name: loaded.draft.vendor.name, kind: loaded.draft.vendor.kind }
      : loaded.pending.vendor
        ? { name: loaded.pending.vendor.name, kind: loaded.pending.vendor.vendorKind }
        : null;
  const studentMemberId = loaded.kind === "draft" ? loaded.draft.student.id : loaded.pending.studentMemberId;
  return (
    <>
      <ScreenTitle title={t.who.title} lead={t.who.lead} />
      {students.length === 0 ? (
        <section aria-labelledby="add-student" className="mb-8 space-y-3 rounded-card border border-line bg-surface p-4">
          <h2 id="add-student" className="flex items-center gap-2 font-semibold text-fg">
            <UserPlus aria-hidden="true" className="size-5 text-brand-700" />
            {t.who.addStudentTitle}
          </h2>
          <p className="text-fg-muted">{t.who.noStudents}</p>
          {ctx.isOwner ? <AddStudentForm fields={fields} prefill={prefillQuery(prefill)} /> : <Alert tone="info">{t.who.ownerOnlyStudents}</Alert>}
        </section>
      ) : null}
      {students.length > 0 ? (
        <WhoForm
          fields={fields}
          prefill={prefillQuery(prefill)}
          students={students}
          studentMemberId={studentMemberId}
          query={q}
          results={results
            .filter((v) => loaded.kind !== "draft" || v.id !== loaded.draft.vendor.id)
            .map((v) => ({ id: v.id, name: v.name, kind: v.kind, host: v.websiteHost, place: [v.city, v.state].filter(Boolean).join(", ") || null, usedBefore: v.usedByHousehold, verified: v.platformVerified }))}
          current={current}
          newDefaults={{ name: prefill.vendor ?? "", website: prefill.url ?? "" }}
        />
      ) : null}
      {students.length > 0 && ctx.isOwner ? (
        <Disclosure summary={t.who.addStudentTitle} className="mt-6">
          <AddStudentForm fields={fields} prefill={prefillQuery(prefill)} />
        </Disclosure>
      ) : null}
      {loaded.kind === "pending" && (loaded.pending.vendor || loaded.pending.studentMemberId) ? (
        <div className="mt-6 text-center">
          <ConfirmButton
            label={t.wizard.startOver}
            variant="ghost"
            title={t.wizard.startOverTitle}
            description={t.wizard.startOverBody}
            confirmLabel={t.wizard.startOver}
            cancelLabel={getDictionary(ctx.locale).common.cancel}
            locale={ctx.locale}
            action={startOverAction}
            fields={{ lang: ctx.locale }}
          />
        </div>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------------------------------ step 2 */

function expenseScreen(loaded: Loaded, fields: WizardFields): ReactNode {
  const { ctx } = loaded;
  const t = ctx.t;
  let defaults: ExpenseDefaults;
  let vendorKind: VendorKind;
  let prefill = "";
  if (loaded.kind === "draft") {
    const d = loaded.draft;
    vendorKind = d.vendor.kind;
    defaults = { category: d.category, description: d.description, amountCents: d.amountCents, servicePeriodStart: d.servicePeriodStart, servicePeriodEnd: d.servicePeriodEnd, vendorReference: d.vendorReference ?? "", alreadyPaid: d.alreadyPaid, chargedByStudentSchool: d.chargedByStudentSchool };
  } else {
    const p = loaded.pending;
    vendorKind = p.vendor?.vendorKind ?? "other";
    prefill = prefillQuery(p.prefill);
    defaults = p.expense
      ? { ...p.expense, vendorReference: p.expense.vendorReference ?? "" }
      : { category: null, description: "", amountCents: p.prefill.amountCents ?? null, servicePeriodStart: null, servicePeriodEnd: null, vendorReference: p.prefill.ref ?? "", alreadyPaid: false, chargedByStudentSchool: vendorKind === "school" };
  }
  const categories = REQUEST_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_INFO[c].label[ctx.locale], notSettled: needsNotSettledCaution(c, vendorKind) }));
  return (
    <>
      <ScreenTitle title={t.expense.title} lead={t.expense.lead} />
      <ExpenseForm fields={fields} defaults={defaults} categories={categories} prefill={prefill} />
    </>
  );
}

/* ------------------------------------------------------------------------------------------ step 3 */

async function organizationScreen(loaded: Loaded, fields: WizardFields): Promise<ReactNode> {
  const { ctx } = loaded;
  const t = ctx.t;
  if (loaded.kind === "draft") {
    return (
      <>
        <ScreenTitle title={t.organization.title} />
        <Alert tone="info" className="mb-6">
          {t.organization.fixedBody(loaded.draft.sgo.name)}
        </Alert>
        <Button href={stepHref(loaded.draft.id, "documents", ctx.locale)} size="lg" fullWidth>
          {t.wizard.continue}
        </Button>
      </>
    );
  }
  if (!ctx.household.address) {
    return (
      <>
        <ScreenTitle title={t.organization.noAddressTitle} lead={t.organization.noAddress} />
        {ctx.isOwner ? <HouseholdAddressForm fields={fields} /> : <Alert tone="info">{t.organization.addressOwnerOnly}</Alert>}
      </>
    );
  }
  const orgs = await listSgosAcceptingRequests(ctx.household.id, ctx.actor, { mode: ctx.mode });
  const category = loaded.pending.expense?.category ?? null;
  const o = t.organization;
  return (
    <>
      <ScreenTitle title={o.title} lead={o.lead} />
      {orgs.length === 0 ? (
        <Alert tone="info">{o.noOrgs}</Alert>
      ) : (
        <OrganizationForm
          fields={fields}
          options={orgs.map((org) => ({
            orgId: org.orgId,
            name: org.name,
            note: org.note,
            takesCategory: org.allowedCategories === null || (category !== null && org.allowedCategories.includes(category)),
            badges: [org.hasUsableResult ? o.alreadyVerified : null, org.canReuseResult ? o.canReuse : null, org.hasCheckInProgress ? o.inProgress : null].filter((b): b is string => b !== null),
            suggested: loaded.pending.prefill.sgo === org.orgId,
          }))}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------------------------------ step 4 */

export function DocumentRows({ ctx, draft, back }: { ctx: FamilyContext; draft: FamilyRequestView; back?: "request" }) {
  const t = ctx.t;
  const d = getDictionary(ctx.locale);
  const docs = draft.documents.filter((x) => x.kind !== "payment_proof");
  const editable = draft.status === "draft" || draft.status === "more_info";
  if (docs.length === 0) return <p className="text-fg-muted">{t.documents.noFiles}</p>;
  return (
    <ul className="divide-y divide-line rounded-card border border-line bg-surface">
      {docs.map((doc) => (
        <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="min-w-0">
            <p className="font-medium break-all text-fg">{doc.filename}</p>
            <p className="text-sm text-fg-muted">{doc.kind === "payment_proof" ? null : t.documents.kinds[doc.kind]}</p>
          </div>
          {editable && doc.uploadedBy === "family" ? (
            <ConfirmButton
              label={
                <>
                  {d.common.remove}
                  <span className="sr-only"> {doc.filename}</span>
                </>
              }
              variant="ghost"
              triggerClassName="min-h-11"
              tone="danger"
              title={t.documents.removeTitle}
              description={t.documents.removeBody}
              confirmLabel={d.common.remove}
              cancelLabel={d.common.cancel}
              locale={ctx.locale}
              action={removeDocumentAction}
              fields={{ draft: draft.id, documentId: doc.id, lang: ctx.locale, back: back ?? "" }}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function documentsScreen(ctx: FamilyContext, draft: FamilyRequestView, _fields: WizardFields, query: SearchParams): ReactNode {
  const t = ctx.t;
  const receipt = draft.alreadyPaid;
  const hasPrice = draft.documents.some((x) => PRICE_KINDS.has(x.kind));
  return (
    <>
      <ScreenTitle title={receipt ? t.documents.titleReceipt : t.documents.titleInvoice} lead={receipt ? t.documents.leadReceipt : t.documents.leadInvoice} />
      {firstParam(query.error) === "remove" ? <Notice tone="danger">{t.errors.generic}</Notice> : null}
      <div className="space-y-6">
        <DocumentUpload requestId={draft.id} locale={ctx.locale} defaultKind={receipt ? "receipt" : "invoice"} accept={UPLOAD_ACCEPT_ATTRIBUTE} maxSizeBytes={MAX_UPLOAD_BYTES} maxFiles={REQUEST_LIMITS.documentsPerRequest} />
        <section aria-labelledby="your-files" className="space-y-3">
          <h2 id="your-files" className="text-lg font-semibold text-fg">
            {t.documents.yourFiles}
          </h2>
          <DocumentRows ctx={ctx} draft={draft} />
        </section>
        {hasPrice ? (
          <Button href={stepHref(draft.id, "income", ctx.locale)} size="lg" fullWidth>
            {t.wizard.continue}
          </Button>
        ) : (
          <p className="text-sm text-fg-muted">{t.documents.need}</p>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------------------------ step 5 */

async function incomeScreen(ctx: FamilyContext, draft: FamilyRequestView, fields: WizardFields, query: SearchParams): Promise<ReactNode> {
  const t = ctx.t;
  const i = t.income;
  const org = draft.sgo.name;
  const notice = firstParam(query.notice);
  const v = draft.verification;
  const lang = ctx.locale === "es" ? "?lang=es" : "";
  const head = <ScreenTitle title={i.title} lead={i.lead} />;
  const notices = (
    <>
      {notice === "reused" ? <Notice>{i.reused}</Notice> : null}
      {notice === "fallback" ? <Notice tone="info">{i.fallback}</Notice> : null}
    </>
  );
  if (!v || !v.usable || draft.studentNotCovered) {
    // Say so when the household already has a result this request can use (attachVerification links or offers it).
    const here = draft.studentNotCovered ? undefined : (await listSgosAcceptingRequests(draft.householdId, ctx.actor, { mode: draft.mode }).catch(() => [])).find((o) => o.orgId === draft.sgo.id);
    const existing = here?.hasUsableResult ? i.haveResult(org) : here?.canReuseResult ? i.canReuseElsewhere : null;
    return (
      <>
        {head}
        {notices}
        {existing ? (
          <Alert tone="success" icon={<CircleCheck />} className="mb-5">
            {existing}
          </Alert>
        ) : null}
        {ctx.isOwner ? <StartIncomeForm fields={fields} label={existing ? i.useResult : i.startCheck} /> : <Alert tone="info">{i.ownerOnly}</Alert>}
      </>
    );
  }
  const view = await getFamilyView(v.id, ctx.user.id);
  if (view.reusableResult && view.canEdit && view.status === "pending" && ctx.isOwner) {
    const rendered = await previewPassportConsent(v.id, view.reusableResult.verificationId, { userId: ctx.user.id }, ctx.locale);
    return (
      <>
        <ScreenTitle title={i.reuseTitle} lead={i.reuseLead(view.reusableResult.orgName, familyDate(view.reusableResult.decidedAt, ctx.locale))} />
        {notices}
        <div className="space-y-6">
          <ConsentText rendered={rendered} headingId="passport-consent" />
          <PassportReuseForm fields={fields} sourceId={view.reusableResult.verificationId} sha={rendered.sha256} consentLabel={rendered.checkboxLabel} />
          <Button variant="secondary" size="lg" fullWidth href={`${FAMILY_VERIFICATION_PATH(v.id)}${lang}`}>
            {i.freshCheck}
          </Button>
        </div>
      </>
    );
  }
  const eligible = v.status === "eligible";
  return (
    <>
      {head}
      {notices}
      <div className="space-y-5">
        <Alert tone={eligible ? "success" : "info"} icon={eligible ? <CircleCheck /> : <Clock />}>
          {eligible ? i.eligible(org) : i.inProgress(org)}
        </Alert>
        {eligible ? null : (
          <>
            <Button href={`${FAMILY_VERIFICATION_PATH(v.id)}${lang}`} variant="secondary" size="lg" fullWidth>
              {i.openCheck}
            </Button>
            <p className="text-sm text-fg-muted">{i.finishLater}</p>
          </>
        )}
        <Button href={stepHref(draft.id, "send", ctx.locale)} size="lg" fullWidth>
          {t.wizard.continue}
        </Button>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------------------------ step 6 */

async function sendScreen(ctx: FamilyContext, draft: FamilyRequestView, fields: WizardFields): Promise<ReactNode> {
  const t = ctx.t;
  const s = t.send.summary;
  const rendered = await previewStatement(draft.id, ctx.actor, ctx.locale);
  const files = draft.documents.filter((d) => d.uploadedBy === "family");
  return (
    <>
      <ScreenTitle title={t.send.title} lead={t.send.lead} />
      <div className="space-y-6">
        <SummaryList
          rows={[
            { label: s.student, value: `${draft.student.firstName} ${draft.student.lastName}`.trim() },
            { label: s.provider, value: draft.vendor.name },
            { label: s.expense, value: `${draft.categoryLabel[ctx.locale]}: ${draft.description}` },
            { label: s.amount, value: formatUsd(draft.amountCents, { cents: true }) },
            { label: s.organization, value: draft.sgo.name },
            { label: s.files, value: files.map((f) => f.filename).join(", ") },
            {
              label: s.income,
              value: draft.verification?.status === "eligible" ? <Badge tone="success">{t.send.incomeReady}</Badge> : <Badge tone="info">{t.send.incomePending}</Badge>,
            },
          ]}
        />
        <ConsentText rendered={rendered} headingId="statement" />
        <SendForm fields={fields} sha={rendered.sha256} checkboxLabel={rendered.checkboxLabel} />
      </div>
    </>
  );
}
