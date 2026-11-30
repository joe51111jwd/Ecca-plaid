"use client";

/**
 * The vendor's side of /pay/{token}: the statements with their checkboxes (exact words), the contact, the payout
 * choice, and "something is wrong". After accepting, a confirmation that states the timing honestly (simulated in
 * test mode) and, set apart and optional, the invitation to open a business account.
 */
import { CircleCheck, Store } from "lucide-react";
import { useActionState, useState } from "react";
import { Alert, Button, Checkbox, Disclosure, Field, Form, FormError, Input, RadioGroup, SubmitButton, Textarea, fieldError } from "@/components/ui";
import { HiddenFields } from "@/features/intake/components/hidden-fields";
import type { Locale } from "@/i18n";
import { formatUsd } from "@/lib/money";
import { requestCopy } from "../../family/copy";
import { payAcceptAction, payDisputeAction } from "../server/actions";
import type { StatementKey } from "../statements";

export interface PayPanelProps {
  token: string;
  locale: Locale;
  vendorName: string;
  amountCents: number;
  statements: { title: string; intro: string[]; items: Array<{ key: StatementKey; text: string }>; outro: string[]; checkboxLabel: string; sha256: string };
  instant: { feeCents: number; payoutCents: number; title: string; paragraphs: string[]; checkboxLabel: string; sha256: string } | null;
}

const money = (c: number) => formatUsd(c, { cents: true });

export function PayPanel({ token, locale, vendorName, amountCents, statements, instant }: PayPanelProps) {
  const t = requestCopy(locale).pay;
  const errorsTitle = requestCopy(locale).errors.title;
  const [accept, acceptAction, accepting] = useActionState(payAcceptAction, null);
  const [dispute, disputeAction, disputing] = useActionState(payDisputeAction, null);
  const [speed, setSpeed] = useState<"standard" | "instant">("standard");

  if (dispute?.ok) {
    return (
      <Alert tone="info" role="status" title={t.disputeSend}>
        {t.disputed}
      </Alert>
    );
  }

  if (accept?.ok) {
    const r = accept.data;
    return (
      <div className="space-y-8">
        <section aria-labelledby="accepted" className="space-y-3 rounded-panel border border-success-line bg-success-surface p-5">
          <h2 id="accepted" className="flex items-center gap-2 text-xl font-semibold text-fg">
            <CircleCheck aria-hidden="true" className="size-6 text-success-600" />
            {t.acceptedTitle}
          </h2>
          <p className="text-fg">{t.acceptedBody(r.sgoName, money(r.amountCents))}</p>
          {r.feeCents > 0 ? <p className="text-fg">{t.feeLine(money(r.feeCents), money(r.payoutCents))}</p> : null}
          <p className="text-fg">{r.simulated ? t.simulated : r.speed === "instant" ? t.timingInstant : t.timingStandard}</p>
        </section>
        <section aria-labelledby="invite" className="space-y-3 rounded-panel border border-dashed border-line-strong bg-surface p-5">
          <h2 id="invite" className="flex items-center gap-2 text-lg font-semibold text-fg">
            <Store aria-hidden="true" className="size-5 shrink-0 text-brand-700" />
            {t.inviteTitle}
          </h2>
          <p className="text-fg-muted">{t.inviteBody}</p>
          <Button href={r.signupPath} variant="secondary">
            {t.inviteCta}
          </Button>
        </section>
      </div>
    );
  }

  const payoutOptions = [
    { value: "standard", label: t.standard, description: t.standardHint(money(amountCents)) },
    ...(instant ? [{ value: "instant", label: t.instant(money(instant.feeCents)), description: t.instantHint(money(instant.payoutCents)) }] : []),
  ];
  const labels: Record<string, string> = { legalName: t.legalName, contactName: t.contactName, contactEmail: t.contactEmail, contactPhone: t.contactPhone, licenceNote: t.licenceNote, authority: statements.checkboxLabel, instantAgree: t.instant(instant ? money(instant.feeCents) : "") };
  for (const s of statements.items) labels[s.key] = s.text;

  return (
    <div className="space-y-8">
      <Form action={acceptAction} noValidate className="space-y-6">
        <HiddenFields values={{ token, lang: locale, sha: statements.sha256, instantFeeCents: instant ? String(instant.feeCents) : undefined, instantSha: instant?.sha256 }} />
        <h2 className="text-xl font-semibold text-fg">{t.formTitle}</h2>
        <FormError state={accept} locale={locale} title={errorsTitle} fieldLabels={labels} />
        <section aria-labelledby="statements" className="space-y-3 rounded-card border border-line bg-sunken p-4 sm:p-5">
          <h3 id="statements" className="font-semibold text-fg">
            {statements.title}
          </h3>
          {statements.intro.map((p) => (
            <p key={p} className="leading-relaxed text-fg">
              {p}
            </p>
          ))}
          <div className="space-y-3">
            {statements.items.map((s, i) => (
              <Checkbox key={s.key} id={s.key} name={s.key} value="1" variant="card" label={`${i + 1}. ${s.text}`} error={fieldError(accept, s.key)} />
            ))}
          </div>
          {statements.outro.map((p) => (
            <p key={p} className="text-sm leading-relaxed text-fg-muted">
              {p}
            </p>
          ))}
          <Checkbox id="authority" name="authority" value="1" variant="card" label={statements.checkboxLabel} error={fieldError(accept, "authority")} />
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t.legalName} id="legalName" error={fieldError(accept, "legalName")} locale={locale} className="sm:col-span-2">
            <Input name="legalName" defaultValue={vendorName} autoComplete="organization" maxLength={200} />
          </Field>
          <Field label={t.contactName} id="contactName" error={fieldError(accept, "contactName")} locale={locale}>
            <Input name="contactName" autoComplete="name" maxLength={200} />
          </Field>
          <Field label={t.contactEmail} id="contactEmail" error={fieldError(accept, "contactEmail")} locale={locale}>
            <Input name="contactEmail" type="email" inputMode="email" autoComplete="email" maxLength={254} spellCheck={false} />
          </Field>
          <Field label={t.contactPhone} optional id="contactPhone" error={fieldError(accept, "contactPhone")} locale={locale}>
            <Input name="contactPhone" type="tel" inputMode="tel" autoComplete="tel" maxLength={30} />
          </Field>
          <Field label={t.licenceNote} hint={t.licenceHint} optional id="licenceNote" error={fieldError(accept, "licenceNote")} locale={locale}>
            <Input name="licenceNote" maxLength={500} />
          </Field>
        </div>

        <Field label={t.payoutLegend} as="group" id="speed" locale={locale}>
          <RadioGroup name="speed" variant="cards" value={speed} onChange={(v) => setSpeed(v === "instant" ? "instant" : "standard")} options={payoutOptions} />
        </Field>
        {speed === "instant" && instant ? (
          <section aria-labelledby="instant-terms" className="space-y-3 rounded-card border border-line bg-sunken p-4">
            <h3 id="instant-terms" className="font-semibold text-fg">
              {instant.title}
            </h3>
            {instant.paragraphs.map((p) => (
              <p key={p} className="text-sm text-fg">
                {p}
              </p>
            ))}
            <Checkbox id="instantAgree" name="instantAgree" value="1" variant="card" label={instant.checkboxLabel} error={fieldError(accept, "instantAgree")} />
          </section>
        ) : null}
        <SubmitButton pending={accepting} pendingText={t.accepting} size="lg" fullWidth>
          {t.accept}
        </SubmitButton>
      </Form>

      <section aria-labelledby="wrong" className="space-y-3 border-t border-line pt-6">
        <h2 id="wrong" className="text-lg font-semibold text-fg">
          {t.wrongTitle}
        </h2>
        <p className="text-fg-muted">{t.wrongLead}</p>
        <Form action={disputeAction} className="space-y-4">
          <HiddenFields values={{ token, lang: locale }} />
          <FormError state={dispute} locale={locale} title={errorsTitle} />
          <Disclosure summary={t.noteLabel}>
            <Field label={t.noteLabel} hideLabel optional id="note" locale={locale}>
              <Textarea name="note" rows={3} maxLength={1000} />
            </Field>
          </Disclosure>
          <div className="flex flex-wrap gap-3">
            <SubmitButton name="code" value="not_ours" variant="secondary" pending={disputing} pendingText={t.disputeSending}>
              {t.notOurs}
            </SubmitButton>
            <SubmitButton name="code" value="amount_wrong" variant="secondary" pending={disputing} pendingText={t.disputeSending}>
              {t.amountWrong}
            </SubmitButton>
          </div>
        </Form>
      </section>
    </div>
  );
}
