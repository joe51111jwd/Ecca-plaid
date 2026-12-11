import type { Metadata } from "next";
import { ArrowRight, CheckCircle2, Code2, Globe2, ShieldCheck, Zap } from "lucide-react";
import { PublicShell } from "@/components/layout";
import { Badge, Button, Card, LegalNote } from "@/components/ui";
import { getNationalDatasetStats } from "@/engine/ami";
import { PARTICIPATING_STATES_2027 } from "@/server/sgos";

export const metadata: Metadata = {
  title: "Passport for K-12 EdTech — Drop-In Federal Scholarship Checkout",
  description: "Add one line of HTML to let eligible K-12 families unlock federal IRC §25F scholarship funding directly inside your checkout in under 60 seconds.",
};

export default function EdTechLandingPage() {
  const national = getNationalDatasetStats();

  return (
    <PublicShell>
      <div className="mx-auto max-w-5xl space-y-12 px-4 py-12">
        {/* Hero */}
        <section className="space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-brand-line bg-brand-surface px-3 py-1 text-xs font-medium text-brand-fg">
            <Zap className="size-3.5" aria-hidden="true" />
            <span>Drop-in scholarship checkout for K-12 EdTech, tutoring & learning apps</span>
          </div>
          <h1 className="max-w-3xl font-display text-display-md text-fg sm:text-5xl sm:leading-tight">
            Turn federal K-12 scholarships into a 1-click checkout button.
          </h1>
          <p className="max-w-2xl text-lg text-fg-muted">
            Starting January 1, 2027, IRC §25F unlocks federal tax-credit scholarship funds for K-12 families earning up to 300% of county median income. Drop <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-sm">&lt;passport-button&gt;</code> into your checkout so eligible families verify once and get instant SGO approval without leaving your site.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button href="/demo/edtech" variant="primary">
              Try live NovaMath checkout demo <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />
            </Button>
            <Button href="/partner/signup" variant="secondary">
              Create partner account
            </Button>
          </div>
        </section>

        {/* How it works — 3 steps */}
        <section className="grid gap-5 md:grid-cols-3">
          <Card className="space-y-2.5 p-5">
            <Badge tone="brand" size="sm">Step 1 · 10 seconds</Badge>
            <h2 className="font-display text-lg font-semibold text-fg">Instant ZIP & state check</h2>
            <p className="text-sm text-fg-muted">
              Families stay in an on-page modal. Passport checks all {national.countyCount.toLocaleString()} US counties against provisional HUD FY26 300% AMI ceilings and the {PARTICIPATING_STATES_2027.length} advance-election states for 2027.
            </p>
          </Card>
          <Card className="space-y-2.5 p-5">
            <Badge tone="brand" size="sm">Step 2 · 30 seconds</Badge>
            <h2 className="font-display text-lg font-semibold text-fg">Verify once via payroll or W-2</h2>
            <p className="text-sm text-fg-muted">
              Multi-rail payroll verification (Plaid, Argyle, Pinwheel, Truv) or W-2/SNAP upload produces an Ed25519 cryptographically signed evidence pack. Returning families reuse their Passport in 1 click.
            </p>
          </Card>
          <Card className="space-y-2.5 p-5">
            <Badge tone="success" size="sm">Step 3 · Instant</Badge>
            <h2 className="font-display text-lg font-semibold text-fg">Real-time SGO award & unlock</h2>
            <p className="text-sm text-fg-muted">
              Smart multi-SGO routing matches partnered SGOs with standing auto-approval policies or external SGO bridges (SFT, ClassWallet). Your checkout receives <code className="font-mono text-xs">handoff.awarded</code> in real time.
            </p>
          </Card>
        </section>

        {/* 1-line install */}
        <section className="grid gap-6 lg:grid-cols-12 items-start">
          <Card className="lg:col-span-7 space-y-4 p-6">
            <div className="flex items-center gap-2 font-display text-lg font-semibold text-fg">
              <Code2 className="size-5 text-brand-700" aria-hidden="true" />
              <span>Integrate in 5 minutes</span>
            </div>
            <p className="text-sm text-fg-muted">
              Works alongside Stripe Checkout, Shopify, Chargebee, or custom React/Next.js checkouts. Zero SDK bloat, zero PCI scope, zero family income data ever touches your servers.
            </p>
            <pre className="overflow-x-auto rounded-control border border-line bg-sunken p-4 text-xs leading-relaxed text-fg">
{`<script src="https://passport.example/embed/button.js" async></script>

<passport-button
  publishable-key="pk_live_your_key"
  booking-ref="ORDER-2027-001"
  description="Annual K-12 Math Mastery Plan"
  amount-cents="39900"
  category="academic_tutoring"
></passport-button>`}
            </pre>
            <ul className="grid gap-2 text-sm text-fg-muted sm:grid-cols-2">
              <li className="flex items-center gap-2"><CheckCircle2 className="size-4 text-success-fg shrink-0" /> In-modal checkout (no redirect)</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="size-4 text-success-fg shrink-0" /> Real-time SSE + Standard Webhooks</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="size-4 text-success-fg shrink-0" /> Direct vendor payout or single-use card</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="size-4 text-success-fg shrink-0" /> Zero PII / income leaked to merchants</li>
            </ul>
          </Card>

          {/* Transparent Pricing */}
          <Card className="lg:col-span-5 space-y-4 border-brand-line bg-brand-surface/30 p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-fg">Partner pricing</h2>
              <Badge tone="brand" size="sm">Founding EdTech cohort</Badge>
            </div>
            <div className="space-y-1">
              <p className="font-display text-3xl font-bold text-fg">$500<span className="text-base font-normal text-fg-muted">/mo</span></p>
              <p className="text-sm font-medium text-brand-700">+ 10% of incremental scholarship-funded revenue</p>
            </div>
            <ul className="space-y-2 text-sm text-fg-muted">
              <li className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 size-4 text-brand-700 shrink-0" aria-hidden="true" />
                <span>Invoiced monthly directly to your business — <strong>never charged to families</strong> and <strong>never netted from scholarship funds</strong>.</span>
              </li>
              <li className="flex items-start gap-2">
                <Globe2 className="mt-0.5 size-4 text-brand-700 shrink-0" aria-hidden="true" />
                <span>Covers {PARTICIPATING_STATES_2027.length} participating 2027 states, multi-rail payroll verification, Ed25519 audit packs, and SGO routing.</span>
              </li>
            </ul>
            <div className="pt-2">
              <Button href="/demo/edtech" variant="primary" className="w-full justify-center">
                Launch interactive demo
              </Button>
            </div>
          </Card>
        </section>

        {/* Participating States */}
        <section className="space-y-3">
          <h2 className="font-display text-xl font-semibold text-fg">2027 advance-election states ({PARTICIPATING_STATES_2027.length})</h2>
          <p className="text-sm text-fg-muted">
            States on the IRS participating-states advance-election list as of Nov. 13, 2026 (final 2027 perfection requires each state to submit its State SGO list by Feb. 15, 2027):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {PARTICIPATING_STATES_2027.map((code) => (
              <span key={code} className="rounded-control border border-line bg-surface px-2.5 py-1 font-mono text-xs font-medium text-fg">
                {code}
              </span>
            ))}
          </div>
        </section>

        <LegalNote>
          IRC §25F proposed regulations (REG-117199-25) are not yet final, official IRS SGO lists and income limitation tables are pending publication, and HUD FY26 county income thresholds are provisional. Qualified K-12 expense coverage (including academic tutoring and educational technology under 26 U.S.C. §530(b)(3)(A)) is determined by each participating SGO.
        </LegalNote>
      </div>
    </PublicShell>
  );
}
