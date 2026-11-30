/** The household's purchase requests on /family: each with where it stands, plus "New request". */
import { ArrowRight, ReceiptText } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, Button } from "@/components/ui";
import { getDictionary, type Locale } from "@/i18n";
import { formatUsd } from "@/lib/money";
import { listFamilyRequests } from "@/server/requests";
import { requestCopy } from "../copy";
import { familyRequestHref } from "../wizard";
import { STATUS_TONE } from "./request";

export async function renderRequestsPanel({ householdId, userId, locale }: { householdId: string; userId: string; locale: Locale }): Promise<ReactNode> {
  const t = requestCopy(locale);
  const items = await listFamilyRequests(householdId, { userId });
  const lang = locale === "es" ? "?lang=es" : "";
  return (
    <section aria-labelledby="fam-requests" className="rounded-panel border border-line bg-surface p-5 shadow-xs sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="fam-requests" className="flex items-center gap-2 text-lg font-semibold text-fg">
          <span aria-hidden="true" className="inline-flex size-9 items-center justify-center rounded-full bg-brand-surface text-brand-700 [&>svg]:size-5">
            <ReceiptText />
          </span>
          {t.list.title}
        </h2>
        <Button href={`/apply${lang}`} variant="primary" className="min-h-11" trailingIcon={<ArrowRight aria-hidden="true" className="size-4" />}>
          {t.list.new}
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="text-fg-muted">
          {t.list.empty} {t.list.lead}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line">
          {items.map((r) => {
            const href = r.status === "draft" ? `/apply/${encodeURIComponent(r.id)}${lang}` : familyRequestHref(r.id, locale);
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium break-words text-fg">
                    {r.vendorName} <span className="font-normal text-fg-muted nums">· {formatUsd(r.amountCents, { cents: true })}</span>
                  </p>
                  <p className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                    <Badge tone={STATUS_TONE[r.status]}>{t.status[r.status]}</Badge>
                    <span>
                      {r.studentFirstName} · {r.sgoName}
                    </span>
                    {r.mode === "test" ? <Badge tone="caution">{getDictionary(locale).family.sandboxLabel}</Badge> : null}
                  </p>
                </div>
                <Button href={href} variant={r.status === "draft" || r.status === "more_info" ? "primary" : "secondary"} className="min-h-11">
                  {r.status === "draft" ? t.list.continue : t.list.open}
                  <span className="sr-only"> {r.vendorName}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
