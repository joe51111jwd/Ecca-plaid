/**
 * /apply — the public door for families: one line on what this is, three steps, the ground rules, and Start (sign-in
 * by emailed code, then the wizard). A deep link may carry the provider, website, amount, reference and organization;
 * they are shown here to confirm, as plain text, and never fetched.
 */
import { ArrowRight, Check, ListChecks } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, Button, Disclosure } from "@/components/ui";
import { getFamilyUser } from "@/features/intake/server/session";
import { resolveLocale, type SearchParams } from "@/features/intake/server/context";
import { formatUsd } from "@/lib/money";
import { defaultRequestMode } from "@/server/requests";
import { requestCopy } from "../copy";
import { hasPrefill, parsePrefill, prefillQuery } from "../prefill";
import { signInHref } from "../server/context";
import { stepHref } from "../wizard";
import { RequestShell, SummaryList } from "./shell";

export async function renderApplyLanding(query: SearchParams): Promise<ReactNode> {
  const locale = await resolveLocale(query);
  const t = requestCopy(locale);
  const a = t.apply;
  const user = await getFamilyUser("page");
  const { values, dropped } = parsePrefill(query);
  const qs = prefillQuery(values);
  const firstStep = stepHref(null, "who", locale);
  const startHref = `${firstStep}${qs ? `${firstStep.includes("?") ? "&" : "?"}${qs}` : ""}`;
  const href = user ? startHref : signInHref(startHref, locale);
  const rows = [
    values.vendor ? { label: a.prefillLabels.vendor, value: values.vendor } : null,
    values.host ? { label: a.prefillLabels.url, value: values.host } : null,
    values.amountCents !== undefined ? { label: a.prefillLabels.amount, value: formatUsd(values.amountCents, { cents: true }) } : null,
    values.ref ? { label: a.prefillLabels.ref, value: values.ref } : null,
    values.sgo ? { label: a.prefillLabels.sgo, value: a.prefillSgo } : null,
  ].filter((r): r is { label: string; value: string } => r !== null);

  return (
    <RequestShell locale={locale} currentPath={`/apply${qs ? `?${qs}` : ""}`} sandbox={defaultRequestMode() === "test"} showExit={false} width="lg">
      <div className="space-y-8">
        <header className="space-y-3">
          <h1 className="text-3xl leading-tight font-semibold text-balance text-fg sm:text-4xl">{a.title}</h1>
          <p className="text-lg leading-relaxed text-fg-muted">{a.lead}</p>
        </header>

        {hasPrefill(values) || dropped.length > 0 ? (
          <section aria-labelledby="prefill-title" className="space-y-3">
            <h2 id="prefill-title" className="text-lg font-semibold text-fg">
              {a.prefillTitle}
            </h2>
            {rows.length > 0 ? (
              <>
                <p className="text-sm text-fg-muted">{a.prefillLead}</p>
                <SummaryList rows={rows} />
                {values.host ? <p className="text-sm text-fg-muted">{a.prefillNeverOpened}</p> : null}
              </>
            ) : null}
            {dropped.length > 0 ? (
              <Alert tone="warning" role="status">
                {a.prefillDropped}
              </Alert>
            ) : null}
          </section>
        ) : null}

        <section aria-labelledby="steps-title" className="space-y-3">
          <h2 id="steps-title" className="flex items-center gap-2 text-lg font-semibold text-fg">
            <ListChecks aria-hidden="true" className="size-5 text-brand-700" />
            {a.stepsTitle}
          </h2>
          <ol className="space-y-3">
            {a.steps.map((s, i) => (
              <li key={s} className="flex items-start gap-3">
                <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-surface text-sm font-semibold text-brand-700">
                  {i + 1}
                </span>
                <span className="pt-0.5 text-fg">{s}</span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="rules-title" className="space-y-3 rounded-card border border-line bg-sunken p-4 sm:p-5">
          <h2 id="rules-title" className="text-lg font-semibold text-fg">
            {a.rulesTitle}
          </h2>
          <ul className="space-y-2">
            {a.rules.map((r) => (
              <li key={r} className="flex items-start gap-2 text-fg">
                <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success-600" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
          <Disclosure summary={a.proposed}>
            <p className="text-sm leading-relaxed text-fg-muted">{a.proposedMore}</p>
          </Disclosure>
        </section>

        <div className="space-y-3">
          <Button href={href} size="lg" fullWidth trailingIcon={<ArrowRight aria-hidden="true" className="size-5" />}>
            {user ? a.startSignedIn : a.start}
          </Button>
          {user ? (
            <p className="text-center text-sm">
              <a className="font-medium text-fg-muted underline underline-offset-4 hover:text-fg" href={locale === "es" ? "/family?lang=es" : "/family"}>
                {a.yourRequests}
              </a>
            </p>
          ) : (
            <p className="text-center text-sm text-fg-muted">{a.signInNote}</p>
          )}
        </div>
      </div>
    </RequestShell>
  );
}
