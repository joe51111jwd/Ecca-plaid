"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Code2, CreditCard, ShieldCheck, Sparkles, Terminal } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";

export interface NovaMathCheckoutDemoProps {
  publishableKey: string;
  businessName: string;
  sgoName: string;
  bookingAmountCents: number;
}

interface EventLogEntry {
  at: string;
  type: string;
  detail: Record<string, unknown>;
}

interface ApprovedState {
  handoffId: string;
  awardAmountCents: number;
  sgoName: string;
  evidenceSha256: string | null;
  elapsedMs: number | null;
}

function fmtUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function NovaMathCheckoutDemo({ publishableKey, businessName, sgoName, bookingAmountCents }: NovaMathCheckoutDemoProps) {
  const [bookingRef] = useState(() => `NM-2027-${Math.floor(1000 + Math.random() * 9000)}`);
  const [events, setEvents] = useState<EventLogEntry[]>([]);
  const [approved, setApproved] = useState<ApprovedState | null>(null);
  const slotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const append = (type: string, detail: Record<string, unknown>) => {
      setEvents((prev) => [{ at: new Date().toLocaleTimeString(), type, detail }, ...prev.slice(0, 14)]);
    };

    const onCreated = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as Record<string, unknown>;
      append("passport:checkout:created", d);
    };
    const onStatus = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as Record<string, unknown>;
      append("passport:checkout:status", d);
    };
    const onApproved = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as Record<string, unknown>;
      append("passport:checkout:approved", d);
      setApproved({
        handoffId: String(d.handoff_id ?? ""),
        awardAmountCents: Number(d.award_amount_cents ?? bookingAmountCents),
        sgoName: String(d.sgo_name ?? sgoName),
        evidenceSha256: typeof d.evidence_sha256 === "string" ? d.evidence_sha256 : null,
        elapsedMs: typeof d.elapsed_ms === "number" ? d.elapsed_ms : null,
      });
    };
    const onClosed = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as Record<string, unknown>;
      append("passport:checkout:closed", d);
    };
    const onError = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as Record<string, unknown>;
      append("passport:checkout:error", d);
    };

    window.addEventListener("passport:checkout:created", onCreated);
    window.addEventListener("passport:checkout:status", onStatus);
    window.addEventListener("passport:checkout:approved", onApproved);
    window.addEventListener("passport:checkout:closed", onClosed);
    window.addEventListener("passport:checkout:error", onError);
    return () => {
      window.removeEventListener("passport:checkout:created", onCreated);
      window.removeEventListener("passport:checkout:status", onStatus);
      window.removeEventListener("passport:checkout:approved", onApproved);
      window.removeEventListener("passport:checkout:closed", onClosed);
      window.removeEventListener("passport:checkout:error", onError);
    };
  }, [bookingAmountCents, sgoName]);

  // Mount the real <passport-button> custom element inside slotRef so React doesn't strip custom element attrs
  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;
    slot.innerHTML = "";
    const btn = document.createElement("passport-button");
    btn.setAttribute("publishable-key", publishableKey);
    btn.setAttribute("booking-ref", bookingRef);
    btn.setAttribute("description", "NovaMath AI Tutor — Annual K-12 Mastery Plan");
    btn.setAttribute("amount-cents", String(bookingAmountCents));
    btn.setAttribute("category", "academic_tutoring");
    btn.setAttribute("label", "Pay with Scholarship");
    slot.appendChild(btn);
  }, [publishableKey, bookingRef, bookingAmountCents]);

  const dueTodayCents = approved ? Math.max(0, bookingAmountCents - approved.awardAmountCents) : bookingAmountCents;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <Script src="/embed/button.js" strategy="afterInteractive" />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-caution-line bg-caution-surface px-4 py-3 text-sm">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-caution-fg" aria-hidden="true" />
          <span className="font-medium text-fg">
            Live Interactive EdTech Checkout Demo ({businessName} · Sandbox Mode)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button href="/edtech" variant="secondary" size="sm">
            For EdTech founders
          </Button>
          <Button href="/admin/connections" variant="ghost" size="sm">
            Connections hub
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Authentic EdTech SaaS Checkout */}
        <div className="lg:col-span-7 space-y-5">
          <Card className="space-y-6 p-6 sm:p-8">
            <div className="flex items-center justify-between border-b border-line pb-4">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-xl bg-brand-700 font-display text-lg font-bold text-white">
                  N
                </div>
                <div>
                  <p className="font-display text-lg font-semibold text-fg">NovaMath AI Tutor</p>
                  <p className="text-xs text-fg-muted">Adaptive K-12 Math Mastery · Order {bookingRef}</p>
                </div>
              </div>
              <Badge tone="brand" size="sm">
                Qualified §530 Tutoring
              </Badge>
            </div>

            {/* Line item summary */}
            <div className="space-y-3 rounded-card border border-line bg-sunken/60 p-4 text-sm">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-fg">Annual K-12 Mastery Plan (12 months)</p>
                  <p className="text-xs text-fg-muted">1-on-1 AI math tutoring, diagnostic mastery reports, parent progress weekly digest</p>
                </div>
                <span className={approved ? "font-medium text-fg-muted line-through" : "font-semibold text-fg"}>
                  {fmtUsd(bookingAmountCents)}
                </span>
              </div>

              {approved ? (
                <div className="flex items-center justify-between text-success-fg font-medium border-t border-line pt-2.5">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    Scholarship Award ({approved.sgoName})
                  </span>
                  <span>-{fmtUsd(approved.awardAmountCents)}</span>
                </div>
              ) : null}

              <div className="flex items-baseline justify-between border-t border-line pt-2.5 text-base font-semibold text-fg">
                <span>Total due today</span>
                <span data-testid="novamath-due-today" className={approved ? "text-success-fg" : "text-fg"}>
                  {fmtUsd(dueTodayCents)}
                </span>
              </div>
            </div>

            {approved ? (
              <div className="rounded-card border border-success-line bg-success-surface p-5 space-y-2.5" data-testid="novamath-enrollment-unlocked">
                <div className="flex items-center gap-2 text-success-fg">
                  <CheckCircle2 className="size-5" aria-hidden="true" />
                  <h2 className="font-display text-lg font-semibold">Enrollment unlocked — $0.00 due today!</h2>
                </div>
                <p className="text-sm text-fg-muted">
                  <strong>{approved.sgoName}</strong> approved a {fmtUsd(approved.awardAmountCents)} scholarship directly inside checkout
                  {approved.elapsedMs ? ` in ${(approved.elapsedMs / 1000).toFixed(2)}s` : ""}. NovaMath received the real-time{" "}
                  <code className="rounded bg-surface px-1 py-0.5 text-xs">handoff.awarded</code> signal and activated the student&apos;s annual seat immediately.
                </p>
                <div className="flex flex-wrap gap-2 pt-1 text-xs text-fg-muted">
                  <span>Handoff: <code className="font-mono">{approved.handoffId}</code></span>
                  {approved.evidenceSha256 ? (
                    <span>· Evidence SHA-256: <code className="font-mono">{approved.evidenceSha256.slice(0, 14)}…</code></span>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-fg-muted">Pay with federal K-12 scholarship funds</p>
                  <div ref={slotRef} data-testid="passport-button-slot" />
                </div>

                <div className="relative py-1">
                  <div className="absolute inset-0 flex items-center" aria-hidden="true">
                    <div className="w-full border-t border-line" />
                  </div>
                  <div className="relative flex justify-center">
                    <span className="bg-surface px-3 text-xs text-fg-muted">or pay out of pocket</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled
                  className="flex w-full items-center justify-center gap-2 rounded-control border border-line bg-sunken px-4 py-3 text-sm font-medium text-fg-muted opacity-75"
                >
                  <CreditCard className="size-4" aria-hidden="true" />
                  Pay {fmtUsd(bookingAmountCents)} with credit card (demo disabled)
                </button>
              </div>
            )}
          </Card>
        </div>

        {/* Right: Live Integration & Event Inspector */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="space-y-3 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-fg">
              <Code2 className="size-4 text-brand-700" aria-hidden="true" />
              <span>1-Line Drop-In Snippet Running on This Page</span>
            </div>
            <pre className="overflow-x-auto rounded-control border border-line bg-sunken p-3 text-xs leading-relaxed text-fg">
{`<script src="/embed/button.js" async></script>
<passport-button
  publishable-key="${publishableKey}"
  booking-ref="${bookingRef}"
  description="NovaMath AI Tutor — Annual Plan"
  amount-cents="${bookingAmountCents}"
  category="academic_tutoring"
></passport-button>`}
            </pre>
            <div className="flex items-center gap-2 text-xs text-fg-muted">
              <ShieldCheck className="size-4 text-brand-700 shrink-0" aria-hidden="true" />
              <span>Partner SGO: <strong>{sgoName}</strong> (standing instant auto-approval enabled in sandbox).</span>
            </div>
          </Card>

          <Card className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-fg">
                <Terminal className="size-4 text-brand-700" aria-hidden="true" />
                <span>Live Checkout Events ({events.length})</span>
              </div>
              <Badge tone={approved ? "success" : "neutral"} size="sm">
                {approved ? "handoff.awarded" : "listening"}
              </Badge>
            </div>
            {events.length === 0 ? (
              <p className="text-xs text-fg-muted">
                Click <strong>Pay with Scholarship</strong> to watch the real in-modal verification, Ed25519 evidence signing, and instant SGO approval events stream live.
              </p>
            ) : (
              <ul className="max-h-80 space-y-2 overflow-y-auto text-xs" data-testid="novamath-event-log">
                {events.map((ev, idx) => (
                  <li key={`${ev.at}-${idx}`} className="rounded-control border border-line bg-sunken p-2.5">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="font-semibold text-brand-700">{ev.type}</span>
                      <span className="text-fg-muted">{ev.at}</span>
                    </div>
                    <pre className="mt-1 overflow-x-auto text-[11px] text-fg-muted">{JSON.stringify(ev.detail, null, 2)}</pre>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
