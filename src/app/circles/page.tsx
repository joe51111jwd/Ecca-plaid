import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Users } from "lucide-react";
import { PublicShell } from "@/components/layout";
import { Badge, Button, Card, LegalNote, Money } from "@/components/ui";
import { GIVING_CIRCLE_NON_EARMARK_NOTICE, listPublicGivingCircles } from "@/server/circles";

export const metadata: Metadata = {
  title: "Giving Circles — Community K-12 Scholarship Giving",
  description: "Community and alumni giving circles channeling IRC §25F tax-credit contributions to participating Scholarship Granting Organizations.",
};

export const dynamic = "force-dynamic";

export default async function GivingCirclesDirectoryPage() {
  const circles = await listPublicGivingCircles();

  return (
    <PublicShell>
      <div className="mx-auto max-w-4xl space-y-8 py-10 px-4">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-brand-line bg-brand-surface px-3 py-1 text-xs font-medium text-brand-fg">
            <Users className="size-3.5" aria-hidden="true" />
            <span>Community Giving Circles</span>
          </div>
          <h1 className="font-display text-display-sm text-fg sm:text-display-md">Pool tax-credit giving for K-12 scholarships</h1>
          <p className="max-w-2xl text-base text-fg-muted">
            Join an alumni or community circle supporting a listed Scholarship Granting Organization (SGO). Every contribution goes directly to the SGO&apos;s segregated IRC §25F account with full written acknowledgment and tax-credit documentation.
          </p>
        </header>

        {circles.length === 0 ? (
          <Card>
            <p className="text-sm text-fg-muted">No active giving circles yet. Browse participating SGOs directly to make a §25F contribution.</p>
            <div className="mt-4">
              <Button href="/give">Browse SGOs</Button>
            </div>
          </Card>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2">
            {circles.map((c) => {
              const pct = c.goalCents && c.goalCents > 0 ? Math.min(100, Math.round((c.stats.raisedCents / c.goalCents) * 100)) : null;
              return (
                <Card key={c.id} className="flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone="brand" size="sm">
                        {c.sgo.displayName} ({c.sgo.state})
                      </Badge>
                      {c.mode === "test" ? (
                        <Badge tone="caution" size="sm">
                          Sandbox
                        </Badge>
                      ) : null}
                    </div>
                    <div>
                      <h2 className="font-display text-lg font-semibold text-fg">
                        <Link href={`/circles/${c.slug}`} className="hover:underline">
                          {c.name}
                        </Link>
                      </h2>
                      <p className="mt-0.5 text-xs text-fg-muted">Community focus: {c.beneficiaryName}</p>
                    </div>
                    {c.description ? <p className="text-sm text-fg-muted">{c.description}</p> : null}

                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="font-semibold text-fg">
                          <Money cents={c.stats.raisedCents} /> raised
                        </span>
                        {c.goalCents ? (
                          <span className="text-xs text-fg-muted">
                            Goal <Money cents={c.goalCents} />
                          </span>
                        ) : null}
                      </div>
                      {pct !== null ? (
                        <div className="h-2 w-full overflow-hidden rounded-full bg-sunken">
                          <div className="h-full rounded-full bg-brand-700" style={{ width: `${pct}%` }} />
                        </div>
                      ) : null}
                      <p className="text-xs text-fg-muted">{c.stats.giftCount} contributor{c.stats.giftCount === 1 ? "" : "s"}</p>
                    </div>
                  </div>

                  <div className="pt-2">
                    <Button href={`/circles/${c.slug}`} variant="primary" size="sm">
                      View circle <ArrowRight className="ml-1.5 size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        <LegalNote>{GIVING_CIRCLE_NON_EARMARK_NOTICE}</LegalNote>
      </div>
    </PublicShell>
  );
}
