"use client";

/**
 * The wizard's forms. Each posts to one server action and shows its errors in the family's language: a summary that
 * takes focus (FormError) and the message under the field. Nothing is decided here.
 */
import { Search } from "lucide-react";
import { useActionState, useState } from "react";
import { Badge, Checkbox, DateInput, Field, Form, FormError, Input, MoneyInput, RadioGroup, Select, SubmitButton, Textarea, fieldError, type RadioOption } from "@/components/ui";
import type { RequestCategory, VendorKind } from "@/db/schema";
import { getDictionary, type Locale } from "@/i18n";
import { HiddenFields } from "@/features/intake/components/hidden-fields";
import { requestCopy } from "../copy";
import { fieldsOnly } from "./form-state";
import { addressAction, addStudentAction, expenseAction, incomeAction, organizationAction, reuseAction, sendAction, whoAction } from "../server/actions";

export type WizardFields = {
  /** The saved draft's id, or "" before it exists. */
  draft: string;
  lang: Locale;
};

/* ------------------------------------------------------------------------------------------ step 1 */

export interface StudentOption {
  id: string;
  name: string;
}

export interface VendorOption {
  id: string;
  name: string;
  kind: VendorKind;
  host: string | null;
  place: string | null;
  usedBefore: boolean;
  verified: boolean;
}

export interface WhoFormProps {
  fields: WizardFields;
  prefill: string;
  students: StudentOption[];
  studentMemberId: string | null;
  query: string;
  results: VendorOption[];
  current: { name: string; kind: VendorKind } | null;
  newDefaults: { name: string; website: string };
}

export function WhoForm({ fields, prefill, students, studentMemberId, query, results, current, newDefaults }: WhoFormProps) {
  const t = requestCopy(fields.lang);
  const w = t.who;
  const [state, action, pending] = useActionState(whoAction, null);
  const initialChoice = current ? "keep" : results.length === 0 && (newDefaults.name || query) ? "new" : "";
  const [choice, setChoice] = useState(initialChoice);
  const vendorOptions: RadioOption[] = [
    ...(current ? [{ value: "keep", label: current.name, description: t.vendorKinds[current.kind], badge: <Badge tone="success">{w.chosen}</Badge> }] : []),
    ...results.map((v) => ({
      value: v.id,
      label: v.name,
      description: [t.vendorKinds[v.kind], v.host, v.place].filter(Boolean).join(" · "),
      badge: v.verified ? <Badge tone="brand">{w.verified}</Badge> : v.usedBefore ? <Badge tone="neutral">{w.usedBefore}</Badge> : undefined,
    })),
    { value: "new", label: w.addVendorTitle, description: w.addVendorLead },
  ];
  const labels = { studentMemberId: w.studentLegend, vendor: w.vendorTitle, "vendor.name": w.vendorName, "vendor.kind": w.vendorKind, "vendor.website": w.website, "vendor.contactEmail": w.contactEmail };
  return (
    <Form action={action} noValidate className="space-y-8">
      <HiddenFields values={{ ...fields, prefill, shownQ: query }} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} fieldLabels={labels} fieldIds={{ "vendor.name": "vendorName", "vendor.kind": "vendorKind", "vendor.website": "vendorWebsite", "vendor.contactEmail": "vendorEmail" }} />
      {students.length > 0 ? (
        <Field label={w.studentLegend} as="group" id="studentMemberId" error={fieldError(state, "studentMemberId")} locale={fields.lang}>
          <RadioGroup name="studentMemberId" variant="cards" defaultValue={studentMemberId ?? (students.length === 1 ? students[0]!.id : undefined)} options={students.map((s) => ({ value: s.id, label: s.name }))} />
        </Field>
      ) : null}

      <section aria-labelledby="vendor-heading" className="space-y-4">
        <h2 id="vendor-heading" className="text-lg font-semibold text-fg">
          {w.vendorTitle}
        </h2>
        <div className="flex items-end gap-2">
          <Field label={w.searchLabel} hint={w.searchHint} id="q" className="flex-1" locale={fields.lang}>
            <Input name="q" type="search" defaultValue={query} maxLength={80} autoComplete="off" enterKeyHint="search" />
          </Field>
          <SubmitButton name="intent" value="search" variant="secondary" pending={false} leadingIcon={<Search aria-hidden="true" className="size-4" />}>
            {w.search}
          </SubmitButton>
        </div>
        {query && results.length === 0 ? <p className="text-sm text-fg-muted">{w.noResults}</p> : null}
        <Field label={w.vendorTitle} hideLabel as="group" id="vendor" error={fieldError(state, "vendor")} locale={fields.lang}>
          <RadioGroup name="vendorChoice" variant="cards" value={choice} onChange={setChoice} options={vendorOptions} />
        </Field>
        {choice === "new" ? (
          <div className="space-y-4 rounded-card border border-line bg-sunken p-4">
            <Field label={w.vendorName} id="vendorName" error={fieldError(state, "vendor.name")} locale={fields.lang}>
              <Input name="vendorName" defaultValue={newDefaults.name || query} maxLength={120} autoComplete="organization" />
            </Field>
            <Field label={w.vendorKind} id="vendorKind" error={fieldError(state, "vendor.kind")} locale={fields.lang}>
              <Select name="vendorKind" defaultValue="">
                <option value="" disabled>
                  {w.vendorKind}
                </option>
                {(Object.keys(t.vendorKinds) as VendorKind[]).map((k) => (
                  <option key={k} value={k}>
                    {t.vendorKinds[k]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={w.website} hint={w.websiteHint} optional id="vendorWebsite" error={fieldError(state, "vendor.website")} locale={fields.lang}>
              <Input name="vendorWebsite" type="url" inputMode="url" defaultValue={newDefaults.website} maxLength={300} spellCheck={false} />
            </Field>
            <Field label={w.contactEmail} hint={w.contactHint} optional id="vendorEmail" error={fieldError(state, "vendor.contactEmail")} locale={fields.lang}>
              <Input name="vendorEmail" type="email" inputMode="email" maxLength={254} spellCheck={false} />
            </Field>
          </div>
        ) : null}
      </section>
      <SubmitButton name="intent" value="continue" pending={pending} pendingText={t.wizard.saving} size="lg" fullWidth>
        {t.wizard.continue}
      </SubmitButton>
    </Form>
  );
}

/** `prefill` carries a deep link's details through the action, so a family that must add its first student keeps them. */
export function AddStudentForm({ fields, prefill = "" }: { fields: WizardFields; prefill?: string }) {
  const t = requestCopy(fields.lang);
  const [state, action, pending] = useActionState(addStudentAction, null);
  return (
    <Form action={action} noValidate className="space-y-4">
      <HiddenFields values={{ ...fields, prefill }} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} fieldLabels={{ firstName: t.who.firstName, lastName: t.who.lastName }} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.who.firstName} id="firstName" error={fieldError(state, "firstName")} locale={fields.lang}>
          <Input name="firstName" autoComplete="off" maxLength={80} />
        </Field>
        <Field label={t.who.lastName} id="lastName" error={fieldError(state, "lastName")} locale={fields.lang}>
          <Input name="lastName" autoComplete="off" maxLength={80} />
        </Field>
      </div>
      <SubmitButton variant="secondary" pending={pending} pendingText={t.who.adding}>
        {t.who.addStudent}
      </SubmitButton>
    </Form>
  );
}

/* ------------------------------------------------------------------------------------------ step 2 */

export interface ExpenseDefaults {
  category: RequestCategory | null;
  description: string;
  amountCents: number | null;
  servicePeriodStart: string | null;
  servicePeriodEnd: string | null;
  vendorReference: string;
  alreadyPaid: boolean;
  chargedByStudentSchool: boolean;
}

/** One expense category as the family sees it: its plain label and whether the "not settled" note applies. */
export interface CategoryChoice {
  value: RequestCategory;
  label: string;
  notSettled: boolean;
}

export function ExpenseForm({ fields, defaults, categories: choices, prefill }: { fields: WizardFields; defaults: ExpenseDefaults; categories: CategoryChoice[]; prefill: string }) {
  const t = requestCopy(fields.lang);
  const e = t.expense;
  const [state, action, pending] = useActionState(expenseAction, null);
  const categories: RadioOption[] = choices.map((c) => ({ value: c.value, label: c.label, description: c.notSettled ? e.notSettled : undefined }));
  const labels = { category: e.categoryLegend, description: e.description, amountCents: e.amount, servicePeriodStart: e.periodStart, servicePeriodEnd: e.periodEnd, vendorReference: e.reference };
  return (
    <Form action={action} noValidate className="space-y-6">
      <HiddenFields values={{ ...fields, prefill }} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} fieldLabels={labels} />
      <Field label={e.amount} hint={e.amountHint} id="amountCents" error={fieldError(state, "amountCents")} locale={fields.lang}>
        <MoneyInput name="amountCents" defaultValueCents={defaults.amountCents} size="lg" />
      </Field>
      <Field label={e.description} hint={e.descriptionHint} id="description" error={fieldError(state, "description")} locale={fields.lang}>
        <Textarea name="description" rows={3} maxLength={1000} defaultValue={defaults.description} />
      </Field>
      <Field label={e.categoryLegend} as="group" id="category" error={fieldError(state, "category")} locale={fields.lang}>
        <RadioGroup name="category" defaultValue={defaults.category ?? undefined} options={categories} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={e.periodStart} as="group" optional id="servicePeriodStart" error={fieldError(state, "servicePeriodStart")} locale={fields.lang}>
          <DateInput name="servicePeriodStart" defaultValue={defaults.servicePeriodStart} locale={fields.lang} />
        </Field>
        <Field label={e.periodEnd} as="group" optional id="servicePeriodEnd" error={fieldError(state, "servicePeriodEnd")} locale={fields.lang}>
          <DateInput name="servicePeriodEnd" defaultValue={defaults.servicePeriodEnd} locale={fields.lang} />
        </Field>
      </div>
      <Field label={e.reference} optional id="vendorReference" error={fieldError(state, "vendorReference")} locale={fields.lang}>
        <Input name="vendorReference" defaultValue={defaults.vendorReference} maxLength={100} autoComplete="off" spellCheck={false} />
      </Field>
      <div className="space-y-3">
        <Checkbox name="alreadyPaid" value="1" variant="card" defaultChecked={defaults.alreadyPaid} label={e.alreadyPaid} description={e.alreadyPaidHint} />
        <Checkbox name="chargedByStudentSchool" value="1" variant="card" defaultChecked={defaults.chargedByStudentSchool} label={e.schoolCharge} description={e.schoolChargeHint} />
      </div>
      <SubmitButton pending={pending} pendingText={t.wizard.saving} size="lg" fullWidth>
        {t.wizard.continue}
      </SubmitButton>
    </Form>
  );
}

/* ------------------------------------------------------------------------------------------ step 3 */

export interface OrganizationOption {
  orgId: string;
  name: string;
  note: string | null;
  takesCategory: boolean;
  badges: string[];
  suggested: boolean;
}

export function OrganizationForm({ fields, options }: { fields: WizardFields; options: OrganizationOption[] }) {
  const t = requestCopy(fields.lang);
  const o = t.organization;
  const [state, action, pending] = useActionState(organizationAction, null);
  const usable = options.filter((x) => x.takesCategory);
  const preselect = usable.find((x) => x.suggested)?.orgId ?? (usable.length === 1 ? usable[0]!.orgId : undefined);
  return (
    <Form action={action} noValidate className="space-y-6">
      <HiddenFields values={fields} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} fieldLabels={{ sgoOrgId: o.title }} />
      <Field label={o.title} hideLabel as="group" id="sgoOrgId" error={fieldError(state, "sgoOrgId")} locale={fields.lang}>
        <RadioGroup
          name="sgoOrgId"
          variant="cards"
          defaultValue={preselect}
          options={options.map((x) => ({
            value: x.orgId,
            label: x.name,
            disabled: !x.takesCategory,
            description: [x.note, x.takesCategory ? null : o.notThisCategory].filter(Boolean).join(" · ") || undefined,
            badge: (
              <>
                {x.badges.map((b) => (
                  <Badge key={b} tone="success">
                    {b}
                  </Badge>
                ))}
                {x.suggested ? <Badge tone="brand">{o.suggested}</Badge> : null}
              </>
            ),
          }))}
        />
      </Field>
      <SubmitButton pending={pending} pendingText={t.wizard.saving} size="lg" fullWidth disabled={usable.length === 0}>
        {o.create}
      </SubmitButton>
    </Form>
  );
}

export function HouseholdAddressForm({ fields }: { fields: WizardFields }) {
  const d = getDictionary(fields.lang);
  const a = d.address;
  const t = requestCopy(fields.lang);
  const [state, action, pending] = useActionState(addressAction, null);
  const err = (n: string) => fieldError(state, n);
  return (
    <Form action={action} noValidate className="space-y-4">
      <HiddenFields values={fields} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} fieldLabels={{ line1: a.line1, city: a.city, zip: a.zip, state: a.state }} />
      <Field label={a.line1} id="line1" error={err("line1")} locale={fields.lang}>
        <Input name="line1" autoComplete="address-line1" maxLength={200} />
      </Field>
      <Field label={a.line2} optional id="line2" locale={fields.lang}>
        <Input name="line2" autoComplete="address-line2" maxLength={200} />
      </Field>
      <Field label={a.city} id="city" error={err("city")} locale={fields.lang}>
        <Input name="city" autoComplete="address-level2" maxLength={100} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={a.state} hint={a.texasOnly} id="state" error={err("state")} locale={fields.lang}>
          <Input name="stateDisplay" value={a.stateValue} readOnly aria-readonly="true" />
        </Field>
        <Field label={a.zip} id="zip" error={err("zip")} locale={fields.lang}>
          <Input name="zip" autoComplete="postal-code" inputMode="numeric" maxLength={10} />
        </Field>
      </div>
      <SubmitButton pending={pending} pendingText={d.common.saving}>
        {a.save}
      </SubmitButton>
    </Form>
  );
}

/* ------------------------------------------------------------------------------------------ step 5 */

export function StartIncomeForm({ fields, label, back }: { fields: WizardFields; label: string; back?: "request" }) {
  const t = requestCopy(fields.lang);
  const [state, action, pending] = useActionState(incomeAction, null);
  return (
    <Form action={action} className="space-y-4">
      <HiddenFields values={{ ...fields, back }} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} />
      <SubmitButton pending={pending} pendingText={t.wizard.saving} size="lg" fullWidth>
        {label}
      </SubmitButton>
    </Form>
  );
}

export function PassportReuseForm({ fields, sourceId, sha, consentLabel }: { fields: WizardFields; sourceId: string; sha: string; consentLabel: string }) {
  const d = getDictionary(fields.lang);
  const t = requestCopy(fields.lang);
  const [state, action, pending] = useActionState(reuseAction, null);
  return (
    <Form action={action} className="space-y-4">
      <HiddenFields values={{ ...fields, source: sourceId, sha }} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} fieldIds={{ agree: "reuse-agree", attest: "reuse-attest" }} />
      {/* Neither box is pre-ticked: the first is the fresh permission, the second the nothing-changed statement. */}
      <Checkbox id="reuse-agree" name="agree" value="1" variant="card" label={consentLabel} error={fieldError(state, "agree")} />
      <Checkbox id="reuse-attest" name="attest" value="1" variant="card" label={d.reuse.attestLabel} description={d.reuse.attestHint} error={fieldError(state, "attest")} />
      <SubmitButton pending={pending} pendingText={d.reuse.using} size="lg" fullWidth>
        {d.reuse.useButton}
      </SubmitButton>
    </Form>
  );
}

/* ------------------------------------------------------------------------------------------ step 6 */

export function SendForm({ fields, sha, checkboxLabel }: { fields: WizardFields; sha: string; checkboxLabel: string }) {
  const t = requestCopy(fields.lang);
  const [state, action, pending] = useActionState(sendAction, null);
  return (
    <Form action={action} className="space-y-4">
      <HiddenFields values={{ ...fields, sha }} />
      <FormError state={state} message={fieldsOnly(state)} locale={fields.lang} title={t.errors.title} fieldIds={{ agree: "statement-agree" }} />
      {/* Never pre-ticked: ticking it signs the statement above. */}
      <Checkbox id="statement-agree" name="agree" value="1" variant="card" label={checkboxLabel} error={fieldError(state, "agree")} />
      <SubmitButton pending={pending} pendingText={t.send.sending} size="lg" fullWidth>
        {t.send.send}
      </SubmitButton>
      <p className="text-center text-sm text-fg-muted">{t.send.notAPromise}</p>
    </Form>
  );
}
