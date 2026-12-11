"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Clock, FileCheck2, Landmark, Lock, ShieldCheck, Sparkles, Upload, Zap } from "lucide-react";
import { Badge, Button, Field, Input, Select } from "@/components/ui";

export interface InstantCheckoutProps {
  token: string;
  handoffId: string;
  mode: "test" | "live";
  businessName: string;
  bookingDescription: string | null;
  bookingAmountCents: number | null;
  sgoName: string | null;
  initialStatus: string;
  initialAwardCents: number | null;
  parentOrigin: string | null;
  fullHandoffUrl: string;
  configuredRailName: string;
  instantCapable: boolean;
  defaultEmail?: string | null;
  defaultStudentFirst?: string | null;
  defaultStudentLast?: string | null;
}

interface PreviewResponse {
  state: string;
  stateName: string;
  participating2027: boolean;
  countyName: string | null;
  countyFips: string | null;
  areaName: string | null;
  familySize: number;
  limitCents: number | null;
  limitRangeCents: { min: number; max: number } | null;
  provisional: boolean;
  disclaimer: string;
}

interface VerifyResponse {
  ok: true;
  handoffId: string;
  status: string;
  instantApproved: boolean;
  reusedPassport: boolean;
  verification: {
    id: string;
    status: string;
    provisional: boolean;
    countyName: string | null;
    areaName: string | null;
    thresholdCents: number | null;
    evidenceReady: boolean;
    evidenceSha256: string | null;
  } | null;
  award: {
    id: string;
    amountCents: number;
    paymentMethod: string;
    autoApproved: boolean;
    sgoName: string | null;
  } | null;
  sgo: { id: string; name: string } | null;
  holdExpiresAt: string | null;
  elapsedMs: number;
}

function fmtUsd(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "$0.00";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function fmtWholeUsd(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "$0";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
}

export function InstantCheckoutModal(props: InstantCheckoutProps) {
  const [step, setStep] = useState<1 | 2 | 3>(props.initialStatus === "awarded" || props.initialStatus === "completed" ? 3 : 1);
  const [zip, setZip] = useState("78701");
  const [householdSize, setHouseholdSize] = useState(4);
  const [parentFirstName, setParentFirstName] = useState("Elena");
  const [parentLastName, setParentLastName] = useState("Ramos");
  const [studentFirstName, setStudentFirstName] = useState(props.defaultStudentFirst ?? "Maya");
  const [studentLastName, setStudentLastName] = useState(props.defaultStudentLast ?? "Ramos");
  const [email, setEmail] = useState(props.defaultEmail ?? "elena.ramos@example.org");
  const [personaId, setPersonaId] = useState("eligible_w2");
  const [consentAccepted, setConsentAccepted] = useState(true);

  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResponse | null>(
    props.initialStatus === "awarded" || props.initialStatus === "completed"
      ? {
          ok: true,
          handoffId: props.handoffId,
          status: props.initialStatus,
          instantApproved: true,
          reusedPassport: false,
          verification: null,
          award: props.initialAwardCents
            ? { id: "awd_existing", amountCents: props.initialAwardCents, paymentMethod: "direct_to_vendor", autoApproved: true, sgoName: props.sgoName }
            : null,
          sgo: props.sgoName ? { id: "sgo", name: props.sgoName } : null,
          holdExpiresAt: null,
          elapsedMs: 0,
        }
      : null,
  );

  // Live mode 6-digit inline code flow
  const [codeSent, setCodeSent] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [liveAuthed, setLiveAuthed] = useState(props.mode === "test");

  const rootRef = useRef<HTMLDivElement>(null);

  const postToParent = (type: string, payload: Record<string, unknown>) => {
    if (!props.parentOrigin || typeof window === "undefined" || window.parent === window) return;
    window.parent.postMessage({ source: "passport-checkout", type, ...payload }, props.parentOrigin);
  };

  // Report iframe height cleanly for responsive modal sizing
  useEffect(() => {
    if (!props.parentOrigin || typeof window === "undefined" || window.parent === window) return;
    const notifyHeight = () => {
      const h = rootRef.current?.scrollHeight ?? document.body.scrollHeight;
      if (h > 0) postToParent("checkout.resize", { height: h });
    };
    notifyHeight();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(notifyHeight) : null;
    if (ro && rootRef.current) ro.observe(rootRef.current);
    return () => ro?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, preview, result, error]);

  // Live ZIP + household size eligibility preview (<10ms)
  const zipValid = /^\d{5}$/.test(zip);
  useEffect(() => {
    if (!zipValid) return;
    let cancelled = false;
    fetch(`/api/embed/eligibility-preview?zip=${encodeURIComponent(zip)}&size=${householdSize}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PreviewResponse | null) => {
        if (!cancelled) {
          setPreview(data);
          setPreviewLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreview(null);
          setPreviewLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [zip, zipValid, householdSize]);

  const activePreview = zipValid ? preview : null;

  // Real-time SSE listener when waiting for async SGO decision
  useEffect(() => {
    if (step !== 3 || !result || result.status === "awarded" || result.status === "completed") return;
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/realtime/handoff/${encodeURIComponent(props.token)}`);
    es.addEventListener("handoff.updated", (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as { status?: string; award?: { amountUsd?: string } | null };
        if (data.status === "awarded") {
          setResult((prev) => (prev ? { ...prev, status: "awarded", instantApproved: true } : prev));
          postToParent("checkout.approved", {
            handoff_id: props.handoffId,
            status: "awarded",
            award_amount_cents: props.bookingAmountCents,
            instant_approved: true,
          });
        }
      } catch {
        // Ignore parse errors
      }
    });
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, result?.status]);

  async function sendLiveCode() {
    setError(null);
    const res = await fetch(`/api/embed/checkout/${encodeURIComponent(props.token)}/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "send", email }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not send sign-in code.");
      return;
    }
    setCodeSent(true);
  }

  async function verifyLiveCode() {
    setError(null);
    const res = await fetch(`/api/embed/checkout/${encodeURIComponent(props.token)}/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "verify", email, code: codeInput }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body?.error?.message ?? "Invalid 6-digit code.");
      return;
    }
    setLiveAuthed(true);
  }

  async function runInstantVerification(verifyMode: "instant_payroll" | "passport_reuse") {
    setError(null);
    if (!consentAccepted) {
      setError("Please check the authorization box before verifying.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/embed/checkout/${encodeURIComponent(props.token)}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          parentFirstName,
          parentLastName,
          studentFirstName,
          studentLastName,
          zip,
          countyFips: preview?.countyFips ?? undefined,
          householdSize,
          mode: verifyMode,
          personaId,
          consentAccepted: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body?.error?.message ?? "Verification could not be completed. Try again or upload a document.");
        setSubmitting(false);
        return;
      }
      const data = body as VerifyResponse;
      setResult(data);
      setStep(3);
      postToParent("checkout.status", {
        handoff_id: data.handoffId,
        status: data.status,
        award_amount_cents: data.award?.amountCents ?? null,
        instant_approved: data.instantApproved,
      });
      if (data.status === "awarded" || data.status === "completed") {
        postToParent("checkout.approved", {
          handoff_id: data.handoffId,
          status: data.status,
          award_amount_cents: data.award?.amountCents ?? props.bookingAmountCents,
          award_id: data.award?.id ?? null,
          sgo_name: data.award?.sgoName ?? data.sgo?.name ?? props.sgoName,
          evidence_sha256: data.verification?.evidenceSha256 ?? null,
          instant_approved: data.instantApproved,
          elapsed_ms: data.elapsedMs,
        });
      }
    } catch {
      setError("Network error while verifying. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const amountDueCents =
    result?.award && props.bookingAmountCents ? Math.max(0, props.bookingAmountCents - result.award.amountCents) : props.bookingAmountCents ?? 0;

  return (
    <div ref={rootRef} className="mx-auto max-w-xl bg-surface p-5 text-fg sm:p-6" data-testid="instant-checkout-modal">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-brand-700">
              <ShieldCheck className="size-4" aria-hidden="true" /> Passport Scholarship Checkout
            </span>
            {props.mode === "test" ? (
              <Badge tone="caution" size="sm">
                Sandbox
              </Badge>
            ) : null}
            {props.instantCapable ? (
              <Badge tone="success" size="sm">
                Instant SGO approval ready
              </Badge>
            ) : null}
          </div>
          <h1 className="font-display text-xl font-semibold text-fg">{props.businessName}</h1>
          <p className="text-sm text-fg-muted">
            {props.bookingDescription ?? "Qualified K-12 education expense"}
            {props.bookingAmountCents ? ` · ${fmtUsd(props.bookingAmountCents)}` : ""}
          </p>
        </div>
        {props.parentOrigin ? (
          <button
            type="button"
            onClick={() => postToParent("checkout.closed", { handoff_id: props.handoffId, status: result?.status ?? props.initialStatus })}
            className="rounded-control border border-line px-2.5 py-1 text-xs font-medium text-fg-muted hover:bg-sunken hover:text-fg"
            aria-label="Close scholarship checkout"
          >
            Close
          </button>
        ) : null}
      </div>

      {/* Stepper */}
      <ol className="my-4 grid grid-cols-3 gap-2 text-xs" aria-label="Checkout steps">
        {[
          { num: 1, label: "1. Eligibility" },
          { num: 2, label: "2. Verify once" },
          { num: 3, label: "3. Approval" },
        ].map((s) => (
          <li
            key={s.num}
            className={`rounded-control border px-2.5 py-1.5 text-center font-medium ${
              step === s.num
                ? "border-brand-700 bg-brand-surface text-brand-fg"
                : step > s.num
                  ? "border-success-line bg-success-surface text-success-fg"
                  : "border-line text-fg-muted"
            }`}
          >
            {s.label}
          </li>
        ))}
      </ol>

      {error ? (
        <div role="alert" className="mb-4 rounded-control border border-danger-line bg-danger-surface px-3.5 py-2.5 text-sm text-danger-fg">
          {error}
        </div>
      ) : null}

      {/* STEP 1: Instant Eligibility Check */}
      {step === 1 ? (
        <div className="space-y-4" data-testid="checkout-step-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Home ZIP code">
              <Input value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, "").slice(0, 5))} inputMode="numeric" placeholder="78701" data-testid="checkout-zip" />
            </Field>
            <Field label="Household size">
              <Select value={String(householdSize)} onChange={(e) => setHouseholdSize(Number(e.target.value))} data-testid="checkout-size">
                {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} people
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {activePreview ? (
            <div
              className={`rounded-card border p-3.5 text-sm ${
                activePreview.participating2027 ? "border-success-line bg-success-surface/60" : "border-caution-line bg-caution-surface/60"
              }`}
              data-testid="eligibility-preview-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-fg">
                  {activePreview.countyName ? `${activePreview.countyName}, ${activePreview.state}` : activePreview.stateName}
                </span>
                <Badge tone={activePreview.participating2027 ? "success" : "caution"} size="sm">
                  {activePreview.participating2027 ? "2027 participating state" : "Pending state opt-in"}
                </Badge>
              </div>
              {activePreview.limitCents ? (
                <p className="mt-1.5 text-fg">
                  Provisional 300% AMI ceiling for a family of {activePreview.familySize}:{" "}
                  <strong className="font-semibold text-brand-700">{fmtWholeUsd(activePreview.limitCents)}/yr</strong>
                </p>
              ) : null}
              <p className="mt-1 text-xs text-fg-muted">
                Provisional HUD FY26 estimate (official IRS §25F income limits not yet published).
              </p>
            </div>
          ) : previewLoading ? (
            <p className="text-xs text-fg-muted">Checking county income ceiling…</p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Parent first name">
              <Input value={parentFirstName} onChange={(e) => setParentFirstName(e.target.value)} data-testid="checkout-parent-first" />
            </Field>
            <Field label="Parent last name">
              <Input value={parentLastName} onChange={(e) => setParentLastName(e.target.value)} data-testid="checkout-parent-last" />
            </Field>
            <Field label="Student first name">
              <Input value={studentFirstName} onChange={(e) => setStudentFirstName(e.target.value)} data-testid="checkout-student-first" />
            </Field>
            <Field label="Student last name">
              <Input value={studentLastName} onChange={(e) => setStudentLastName(e.target.value)} data-testid="checkout-student-last" />
            </Field>
          </div>

          <Field label="Parent email" hint="Used for your reusable Scholarship Passport receipt. Never shared with third-party marketers.">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="checkout-email" />
          </Field>

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="flex items-center gap-1.5 text-xs text-fg-muted">
              <Lock className="size-3.5" aria-hidden="true" /> Free for families · No SSN stored
            </span>
            <Button
              type="button"
              onClick={() => {
                if (!/^\d{5}$/.test(zip)) return setError("Enter a valid 5-digit ZIP code.");
                if (!email.includes("@")) return setError("Enter a valid parent email.");
                setError(null);
                setStep(2);
              }}
              data-testid="checkout-continue-step2"
            >
              Continue <ArrowRight className="ml-1.5 size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* STEP 2: Instant Payroll Verification / Passport Reuse */}
      {step === 2 ? (
        <div className="space-y-4" data-testid="checkout-step-2">
          {props.mode === "live" && !liveAuthed ? (
            <div className="space-y-3 rounded-card border border-line bg-sunken p-4">
              <p className="text-sm font-medium text-fg">Confirm your email with a 6-digit code</p>
              {!codeSent ? (
                <Button type="button" size="sm" onClick={sendLiveCode}>
                  Send 6-digit code to {email}
                </Button>
              ) : (
                <div className="flex items-end gap-2">
                  <Field label="6-digit code">
                    <Input value={codeInput} onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="123456" />
                  </Field>
                  <Button type="button" size="sm" onClick={verifyLiveCode}>
                    Verify code
                  </Button>
                </div>
              )}
            </div>
          ) : null}

          <div className="rounded-card border border-brand-line bg-brand-surface/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="size-4 text-brand-700" aria-hidden="true" />
                <span className="font-semibold text-fg">Instant Payroll Verification</span>
              </div>
              <Badge tone="brand" size="sm">
                {props.configuredRailName}
              </Badge>
            </div>
            <p className="text-sm text-fg-muted">
              Verify prior-year W-2 wages directly with your payroll provider in seconds. Passport signs a verifiable Ed25519 eligibility record for{" "}
              <strong>{props.sgoName ?? "the partner SGO"}</strong> and never exposes your income to {props.businessName}.
            </p>

            {props.mode === "test" ? (
              <Field label="Sandbox payroll test profile">
                <Select value={personaId} onChange={(e) => setPersonaId(e.target.value)} data-testid="checkout-persona">
                  <option value="eligible_w2">Eligible household (W-2 wages $68,500 — under 300% AMI)</option>
                  <option value="ineligible_w2">Over-income household (W-2 wages $420,000 — over 300% AMI)</option>
                </Select>
              </Field>
            ) : null}

            <label className="flex items-start gap-2.5 text-xs text-fg-muted">
              <input
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
                className="mt-0.5 rounded border-line"
                data-testid="checkout-consent"
              />
              <span>
                I authorize Passport to verify my prior-year household income and share the signed eligibility record with{" "}
                <strong>{props.sgoName ?? "the selected Scholarship Granting Organization"}</strong> solely to determine scholarship eligibility.{" "}
                {props.businessName} receives only the scholarship approval status — never my income or tax details.
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                disabled={submitting || (props.mode === "live" && !liveAuthed)}
                onClick={() => runInstantVerification("instant_payroll")}
                data-testid="checkout-verify-instant"
              >
                {submitting ? "Verifying & checking SGO approval…" : "Verify & apply scholarship instantly"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting || (props.mode === "live" && !liveAuthed)}
                onClick={() => runInstantVerification("passport_reuse")}
              >
                <Sparkles className="mr-1 size-3.5" aria-hidden="true" /> Reuse existing Passport
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-fg-muted">
            <button type="button" onClick={() => setStep(1)} className="underline hover:text-fg">
              ← Edit household details
            </button>
            <a href={props.fullHandoffUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline hover:text-fg">
              <Upload className="size-3.5" aria-hidden="true" /> Upload W-2 or SNAP letter instead
            </a>
          </div>
        </div>
      ) : null}

      {/* STEP 3: Instant Decision & SGO Award Confirmation */}
      {step === 3 && result ? (
        <div className="space-y-4" data-testid="checkout-step-3" data-checkout-status={result.status}>
          {result.status === "awarded" || result.status === "completed" ? (
            <div className="rounded-card border border-success-line bg-success-surface p-5 space-y-3" data-testid="checkout-approved-banner">
              <div className="flex items-center gap-2.5 text-success-fg">
                <CheckCircle2 className="size-6 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-lg font-semibold">Scholarship approved — {fmtUsd(amountDueCents)} due today</h2>
                  <p className="text-xs">
                    Approved by <strong>{result.award?.sgoName ?? result.sgo?.name ?? props.sgoName ?? "Partner SGO"}</strong>
                    {result.elapsedMs > 0 ? ` in ${(result.elapsedMs / 1000).toFixed(2)}s` : ""}
                  </p>
                </div>
              </div>

              <div className="rounded-control border border-success-line/60 bg-surface p-3.5 text-sm space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-fg-muted">{props.bookingDescription ?? props.businessName}</span>
                  <span className="line-through text-fg-muted">{fmtUsd(props.bookingAmountCents)}</span>
                </div>
                <div className="flex justify-between text-success-fg font-medium">
                  <span>K-12 Scholarship Award ({result.award?.autoApproved ? "Instant standing approval" : "SGO award"})</span>
                  <span>-{fmtUsd(result.award?.amountCents ?? props.bookingAmountCents)}</span>
                </div>
                <div className="flex justify-between border-t border-line pt-1.5 text-base font-semibold text-fg">
                  <span>Due today from family</span>
                  <span data-testid="checkout-due-today">{fmtUsd(amountDueCents)}</span>
                </div>
              </div>

              <ul className="space-y-1.5 text-xs text-fg-muted">
                <li className="flex items-center gap-2">
                  <FileCheck2 className="size-3.5 text-success-fg shrink-0" aria-hidden="true" />
                  <span>
                    Ed25519 signed evidence pack created
                    {result.verification?.evidenceSha256 ? (
                      <code className="ml-1 rounded bg-surface px-1 py-0.5 font-mono text-[11px]">
                        {result.verification.evidenceSha256.slice(0, 14)}…
                      </code>
                    ) : null}
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <Landmark className="size-3.5 text-success-fg shrink-0" aria-hidden="true" />
                  <span>Paid directly from SGO scholarship funds to {props.businessName} (zero cost to families).</span>
                </li>
              </ul>

              {props.parentOrigin ? (
                <Button
                  type="button"
                  onClick={() =>
                    postToParent("checkout.closed", {
                      handoff_id: result.handoffId,
                      status: result.status,
                      award_amount_cents: result.award?.amountCents ?? props.bookingAmountCents,
                    })
                  }
                  data-testid="checkout-done-btn"
                >
                  Return to {props.businessName}
                </Button>
              ) : null}
            </div>
          ) : result.status === "eligible" || result.status === "held" ? (
            <div className="rounded-card border border-brand-line bg-brand-surface p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-brand-fg">
                <Clock className="size-5 shrink-0" aria-hidden="true" />
                <h2 className="font-display text-lg font-semibold">
                  {result.status === "eligible" ? "Income verified — SGO reviewing award" : "Spot held while reviewing"}
                </h2>
              </div>
              <p className="text-sm text-fg-muted">
                Your household eligibility is verified and {props.businessName} is holding your spot.{" "}
                <strong>{result.sgo?.name ?? props.sgoName ?? "The SGO"}</strong> will finalize your scholarship award — this screen updates live automatically.
              </p>
            </div>
          ) : (
            <div className="rounded-card border border-caution-line bg-caution-surface p-5 space-y-2.5">
              <h2 className="font-display text-lg font-semibold text-fg">Did not qualify for this scholarship</h2>
              <p className="text-sm text-fg-muted">
                Based on the income record checked against the provisional 300% county area median income ceiling, this household did not meet the limit. You can close this window and check out directly with {props.businessName}.
              </p>
            </div>
          )}
        </div>
      ) : null}

      <p className="mt-5 border-t border-line pt-3 text-[11px] leading-relaxed text-fg-muted">
        Powered by Passport · IRC §25F proposed rules (REG-117199-25) are not final and HUD FY26 county thresholds are provisional until official IRS tables publish. Families never pay a platform fee.
      </p>
    </div>
  );
}
