/**
 * The frame of the family's request screens: the same focus shell as the income check (logo, language switch, the
 * test-mode banner, progress, back link and "save and finish later"), with the wizard's six steps.
 */
import type { ReactNode } from "react";
import { FocusShell } from "@/components/layout";
import { Alert, Banner, LanguageToggle, Stepper, TextLink } from "@/components/ui";
import { languageHrefs } from "@/features/intake/components/flow-shell";
import { getDictionary, type Locale } from "@/i18n";
import { requestCopy } from "../copy";
import { WIZARD_STEPS, type WizardStep } from "../wizard";

export interface RequestShellProps {
  locale: Locale;
  /** This page's path without `lang` (the language switch comes back here). */
  currentPath: string;
  sandbox: boolean;
  step?: WizardStep | null;
  back?: string | null;
  /** The organization the request goes to, once chosen. */
  orgName?: string | null;
  showExit?: boolean;
  width?: "sm" | "md" | "lg";
  children: ReactNode;
}

export function RequestShell({ locale, currentPath, sandbox, step, back, orgName, showExit = true, width = "md", children }: RequestShellProps) {
  const t = requestCopy(locale);
  const d = getDictionary(locale);
  return (
    <FocusShell
      locale={locale}
      width={width}
      partner={orgName ? { name: orgName } : undefined}
      languageToggle={<LanguageToggle current={locale} hrefs={languageHrefs("page", currentPath)} />}
      banner={sandbox ? <Banner tone="sandbox">{t.sandbox}</Banner> : null}
      progress={step ? <Stepper locale={locale} current={step} steps={WIZARD_STEPS.map((id) => ({ id, label: t.steps[id] }))} /> : null}
      back={back ? { href: back, label: d.common.back } : undefined}
      exit={
        showExit ? (
          <TextLink href={locale === "es" ? "/family?lang=es" : "/family"} tone="quiet" standalone>
            {d.common.saveForLater}
          </TextLink>
        ) : undefined
      }
      secureNote="family"
    >
      {children}
    </FocusShell>
  );
}

/** Title and one-sentence lead at the top of a screen. The only h1 on the page. */
export function ScreenTitle({ title, lead }: { title: ReactNode; lead?: ReactNode }) {
  return (
    <header className="mb-6 space-y-2">
      <h1 className="text-2xl leading-tight font-semibold text-balance text-fg sm:text-3xl">{title}</h1>
      {lead ? <p className="text-base leading-relaxed text-fg-muted">{lead}</p> : null}
    </header>
  );
}

export function Notice({ tone = "success", children }: { tone?: "success" | "info" | "warning" | "danger"; children: ReactNode }) {
  return (
    <Alert tone={tone} role={tone === "danger" ? "alert" : "status"} className="mb-5">
      {children}
    </Alert>
  );
}

/** "Label · value" rows for a short summary. */
export function SummaryList({ rows }: { rows: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="divide-y divide-line rounded-card border border-line bg-surface">
      {rows.map((r) => (
        <div key={r.label} className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr] sm:gap-4">
          <dt className="text-sm text-fg-muted">{r.label}</dt>
          <dd className="min-w-0 font-medium break-words text-fg">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
