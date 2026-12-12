"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { Arrow } from "@/components/stipend/chrome";
import { StipendMark } from "@/components/stipend/logo";
import { STEP_ONE_FIELDS, STIPEND_FAMILIES, STIPEND_OFFERINGS, STIPEND_STATES } from "@/features/stipend/options";
import { stipendSignupAction } from "./actions";
import type { StipendSignupState } from "./state";

const OFFERING_LABEL = Object.fromEntries(STIPEND_OFFERINGS.map((o) => [o.value, o.label]));
const familiesLabel = (band: string) => `${band.replace("-", "–")} families a year`;

export function StipendSignupForm({ initialEmail, source }: { initialEmail: string; source: string }) {
  const [state, formAction, pending] = useActionState<StipendSignupState, FormData>(stipendSignupAction, {
    status: "idle",
    attempt: 0,
    values: { email: initialEmail, source },
  });

  if (state.status === "done") return <Done state={state} />;
  // Remount on every attempt so the uncontrolled fields show what was submitted (React resets forms after an action).
  return <FormBody key={state.attempt} state={state} formAction={formAction} pending={pending} />;
}

function FormBody({ state, formAction, pending }: { state: Exclude<StipendSignupState, { status: "done" }>; formAction: (fd: FormData) => void; pending: boolean }) {
  const values = state.values ?? {};
  const errors = state.status === "error" ? state.fieldErrors : {};
  const str = (k: string, fallback = "") => (typeof values[k] === "string" ? (values[k] as string) : fallback);
  const errorOnStepOne = STEP_ONE_FIELDS.some((f) => errors[f]);
  const [step, setStep] = useState<1 | 2>(state.status === "error" && !errorOnStepOne ? 2 : 1);
  const stepOneRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const checked = new Set(Array.isArray(values.offerings) ? values.offerings : []);

  function next() {
    // Use the browser's own validation for the first step before moving on.
    const inputs = stepOneRef.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select") ?? [];
    for (const el of inputs) {
      if (!el.checkValidity()) {
        el.reportValidity();
        return;
      }
    }
    setStep(2);
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>("input[name=offerings]")?.focus());
  }

  const fieldError = (name: string) =>
    errors[name] ? (
      <p className="stp-error" id={`${name}-error`}>
        {errors[name]}
      </p>
    ) : null;
  const invalid = (name: string) => (errors[name] ? { "aria-invalid": true as const, "aria-describedby": `${name}-error` } : {});

  return (
    <form ref={formRef} action={formAction} noValidate={false}>
      <div className="stp-progress" aria-hidden="true">
        <span data-on="true" />
        <span data-on={step === 2} />
      </div>
      <h2>{step === 1 ? "Tell us about your business" : "What do families buy from you?"}</h2>
      <p className="stp-formcard__sub" aria-live="polite">{step === 1 ? "Step 1 of 2 · Who you are" : "Step 2 of 2 · So we can check what the scholarship covers"}</p>

      {errors.form ? (
        <div className="stp-banner" role="alert">
          {errors.form}
        </div>
      ) : null}

      <input type="hidden" name="source" value={str("source")} />

      <div className="stp-fields" ref={stepOneRef} hidden={step !== 1}>
        <div className="stp-field">
          <label htmlFor="email">Work email</label>
          <input className="stp-input" id="email" name="email" type="email" required autoComplete="email" defaultValue={str("email")} {...invalid("email")} />
          {fieldError("email")}
        </div>
        <div className="stp-field">
          <label htmlFor="fullName">Full name</label>
          <input className="stp-input" id="fullName" name="fullName" required minLength={2} autoComplete="name" defaultValue={str("fullName")} {...invalid("fullName")} />
          {fieldError("fullName")}
        </div>
        <div className="stp-field">
          <label htmlFor="company">Business name</label>
          <input className="stp-input" id="company" name="company" required autoComplete="organization" defaultValue={str("company")} {...invalid("company")} />
          {fieldError("company")}
        </div>
        <div className="stp-field">
          <label htmlFor="website">
            Website <span className="stp-optional">Optional</span>
          </label>
          <input className="stp-input" id="website" name="website" type="text" inputMode="url" autoComplete="url" placeholder="example.com" defaultValue={str("website")} {...invalid("website")} />
          {fieldError("website")}
        </div>
        <div className="stp-form-actions">
          <button type="button" className="stp-btn stp-btn--primary" onClick={next}>
            Continue <Arrow />
          </button>
        </div>
      </div>

      <div className="stp-fields" hidden={step !== 2}>
        <div className="stp-field">
          <fieldset aria-describedby={errors.offerings ? "offerings-error" : undefined}>
            <legend>What you sell</legend>
            <div className="stp-chips">
              {STIPEND_OFFERINGS.map((o) => (
                <label key={o.value} className="stp-chip">
                  <input type="checkbox" name="offerings" value={o.value} defaultChecked={checked.has(o.value)} />
                  <span>
                    {o.label}
                    <small>{o.hint}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {fieldError("offerings")}
        </div>
        <div className="stp-row">
          <div className="stp-field">
            <label htmlFor="families">Families a year</label>
            <select className="stp-input" id="families" name="families" required defaultValue={str("families", "51-250")} {...invalid("families")}>
              {STIPEND_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {f.replace("-", "–")}
                </option>
              ))}
            </select>
            {fieldError("families")}
          </div>
          <div className="stp-field">
            <label htmlFor="state">Where you teach</label>
            <select className="stp-input" id="state" name="state" required defaultValue={str("state", "Nationwide")} {...invalid("state")}>
              {STIPEND_STATES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            {fieldError("state")}
          </div>
        </div>
        <p className="stp-hint">What a scholarship covers is set by the law and by each scholarship organization. We check it for you.</p>
        <div className="stp-form-actions">
          <button type="button" className="stp-btn stp-btn--ghost" onClick={() => setStep(1)} disabled={pending}>
            Back
          </button>
          <button type="submit" className="stp-btn stp-btn--primary" disabled={pending}>
            {pending ? "Joining…" : "Join the waitlist"} {pending ? null : <Arrow />}
          </button>
        </div>
      </div>

      <p className="stp-legal">By joining you agree to be contacted about Stipend at the email above. Joining is free.</p>
    </form>
  );
}

function Done({ state }: { state: Extract<StipendSignupState, { status: "done" }> }) {
  const s = state.summary;
  const first = s.fullName.split(/\s+/)[0];
  return (
    <div className="stp-done" role="status">
      <div className="stp-done__seal">
        <StipendMark height={36} />
      </div>
      <p className="stp-label" style={{ color: "var(--stp-orange)", margin: 0 }}>
        You&apos;re on the list
      </p>
      <p className="stp-done__place" aria-label={`Number ${state.position} on the waitlist`}>
        <small>No.</small>
        {state.position.toLocaleString("en-US")}
      </p>
      <h2>Thank you, {first}.</h2>
      <p className="stp-formcard__sub" style={{ marginBottom: 0 }}>
        {s.company} is on the Stipend waitlist. We bring businesses on in the order they joined and will write to {s.email} when it&apos;s your turn.
      </p>
      <dl className="stp-receipt">
        <div>
          <dt>Business</dt>
          <dd>{s.company}</dd>
        </div>
        {s.website ? (
          <div>
            <dt>Website</dt>
            <dd>{s.website.replace(/^https?:\/\//, "")}</dd>
          </div>
        ) : null}
        <div>
          <dt>Sells</dt>
          <dd>{s.offerings.map((o) => OFFERING_LABEL[o]).join(", ")}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{familiesLabel(s.families)}</dd>
        </div>
        <div>
          <dt>Where</dt>
          <dd>{s.state}</dd>
        </div>
      </dl>
      <Link href="/stipend" className="stp-btn stp-btn--dark">
        Back to Stipend <Arrow />
      </Link>
    </div>
  );
}
