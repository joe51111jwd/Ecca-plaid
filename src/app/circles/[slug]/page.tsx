import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import { PublicShell } from "@/components/layout";
import { Badge, Button, Card, KeyValue, KeyValueList, LegalNote, Money } from "@/components/ui";
import { getPublicGivingCircle } from "@/server/circles";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const circle = await getPublicGivingCircle(slug);
  if (!circle) return { title: "Giving Circle" };
  return {
    title: `${circle.name} — Giving Circle`,
    description: circle.description ?? `Support ${circle.sgo.displayName} via ${circle.name}.`,
  };
}

export default async function GivingCircleDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const circle = await getPublicGivingCircle(slug);
  if (!circle) notFound();

  const pct = circle.goalCents && circle.goalCents > 0 ? Math.min(100, Math.round((circle.stats.raisedCents / circle.goalCents) * 100)) : null;

  return (
    <PublicShell>
      <div className="mx-auto max-w-3xl space-y-6 py-10 px-4">
        <div>
          <Button href="/circles" variant="ghost" size="sm">
            <ArrowLeft className="mr-1.5 size-4" aria-hidden="true" /> All giving circles
          </Button>
        </div>

        <header className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">{circle.sgo.displayName}</Badge>
            <Badge tone="neutral">{circle.sgo.state}</Badge>
            {circle.mode === "test" ? <Badge tone="caution">Sandbox mode</Badge> : null}
          </div>
          <h1 className="font-display text-display-sm text-fg sm:text-display-md">{circle.name}</h1>
          {circle.description ? <p className="text-base text-fg-muted">{circle.description}</p> : null}
        </header>

        <Card className="space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-fg-muted">Designated contributions</p>
              <p className="font-display text-3xl font-semibold text-fg">
                <Money cents={circle.stats.raisedCents} />
              </p>
            </div>
            {circle.goalCents ? (
              <div className="text-right">
                <p className="text-xs font-medium uppercase tracking-wide text-fg-muted">Circle goal</p>
                <p className="text-lg font-semibold text-fg">
                  <Money cents={circle.goalCents} />
                </p>
              </div>
            ) : null}
          </div>

          {pct !== null ? (
            <div className="space-y-1">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-sunken">
                <div className="h-full rounded-full bg-brand-700" style={{ width: `${pct}%` }} />
              </div>
              <p className="text-xs text-fg-muted">
                {pct}% of goal across {circle.stats.giftCount} contributor{circle.stats.giftCount === 1 ? "" : "s"}
              </p>
            </div>
          ) : null}

          <KeyValueList dense>
            <KeyValue label="Receiving SGO">{circle.sgo.displayName}</KeyValue>
            <KeyValue label="Community focus">{circle.beneficiaryName}</KeyValue>
            <KeyValue label="Federal tax credit">Up to $1,700 per individual taxpayer (IRC §25F; subject to tax liability, state-credit offset, and statutory conditions)</KeyValue>
          </KeyValueList>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button href={`/give/${encodeURIComponent(circle.sgo.slug)}?circle=${encodeURIComponent(circle.slug)}`} variant="primary">
              Give through {circle.sgo.displayName} <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />
            </Button>
          </div>
        </Card>

        <div className="flex items-start gap-3 rounded-card border border-line bg-sunken p-4 text-sm text-fg-muted">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand-700" aria-hidden="true" />
          <p>{circle.nonEarmarkNotice}</p>
        </div>

        <LegalNote>
          Individual federal tax credit eligibility under IRC §25F depends on your federal income tax liability, any offsetting state scholarship tax credit, timely state SGO listing, and IRS regulations (proposed rules REG-117199-25 are not final). Consult your tax advisor.
        </LegalNote>
      </div>
    </PublicShell>
  );
}
