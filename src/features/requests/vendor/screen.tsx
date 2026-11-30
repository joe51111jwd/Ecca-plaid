/**
 * /pay/{token} — the vendor's page: public, no account, never indexed. Who wants to pay, how much, for which student
 * and reference; the statements; the payout choice; "something is wrong". Unknown, used and expired links all show
 * the same page.
 */
import { LinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import { FocusShell } from "@/components/layout";
import { Banner, LanguageToggle } from "@/components/ui";
import { familyDate } from "@/server/requests";
import { firstParam, type SearchParams } from "@/features/intake/server/context";
import { parseLocale, type Locale } from "@/i18n";
import { formatUsd } from "@/lib/money";
import { getRequestInfo } from "@/server/auth";
import { requestCopy } from "../family/copy";
import { SummaryList } from "../family/screens/shell";
import { PayPanel } from "./components/pay-panel";
import { loadPayPage } from "./server/pay";

function hrefs(token: string): Record<Locale, string> {
  const base = `/pay/${encodeURIComponent(token)}`;
  return { en: base, es: `${base}?lang=es` };
}

export async function renderPayPage(token: string, query: SearchParams): Promise<ReactNode> {
  const locale: Locale = parseLocale(firstParam(query.lang)) ?? "en";
  const t = requestCopy(locale).pay;
  const page = await loadPayPage(token, locale, await getRequestInfo());
  const toggle = <LanguageToggle current={locale} hrefs={hrefs(token)} />;
  if (page.kind === "unavailable") {
    return (
      <FocusShell locale={locale} width="sm" homeHref={null} languageToggle={toggle}>
        <div className="space-y-3 text-center">
          <LinkIcon aria-hidden="true" className="mx-auto size-8 text-fg-muted" />
          <h1 className="text-2xl font-semibold text-fg">{t.unknownTitle}</h1>
          <p className="text-fg-muted">{t.unknownBody}</p>
        </div>
      </FocusShell>
    );
  }
  const v = page.view;
  const instant = v.payoutOptions.instant;
  return (
    <FocusShell locale={locale} width="md" homeHref={null} languageToggle={toggle} banner={v.simulated ? <Banner tone="sandbox">{t.simulated}</Banner> : null} footer={<p className="text-center text-sm text-fg-muted">{t.proposed}</p>}>
      <header className="mb-6 space-y-2">
        <h1 className="text-2xl leading-tight font-semibold text-balance break-words text-fg sm:text-3xl">{t.title(v.sgoName)}</h1>
        <p className="text-fg-muted">{t.lead(v.studentName)}</p>
      </header>
      <div className="mb-8 space-y-3">
        <p className="text-4xl font-semibold text-fg nums">{formatUsd(v.amountCents, { cents: true })}</p>
        <SummaryList rows={[{ label: t.reference, value: v.vendorReference ?? t.noReference }]} />
        <p className="text-sm text-fg-muted">{t.expires(familyDate(v.expiresAt, locale))}</p>
      </div>
      <PayPanel
        token={token}
        locale={locale}
        vendorName={v.vendorName}
        amountCents={v.amountCents}
        statements={{ title: v.statements.title, intro: page.split.intro, items: page.split.statements, outro: page.split.outro, checkboxLabel: v.statements.checkboxLabel, sha256: v.statements.sha256 }}
        instant={instant ? { feeCents: instant.feeCents, payoutCents: instant.payoutCents, title: instant.statement.title, paragraphs: instant.statement.paragraphs, checkboxLabel: instant.statement.checkboxLabel, sha256: instant.statement.sha256 } : null}
      />
    </FocusShell>
  );
}
