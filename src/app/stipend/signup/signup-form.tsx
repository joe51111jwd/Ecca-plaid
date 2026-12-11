"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { Arrow } from "@/components/stipend/chrome";
import { StipendMark } from "@/components/stipend/logo";
import { estimateMonthlyTotal, STEP_ONE_FIELDS, STIPEND_ALLOWANCES, STIPEND_COUNTRIES, STIPEND_TEAM_SIZES, type StipendTeamSize } from "@/features/stipend/options";
import { stipendSignupAction } from "./actions";
import type { StipendSignupState } from "./state";

const usd = (n: number, digits = 0) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: digits, minimumFractionDigits: digits });

const ALLOWANCE_LABEL = Object.fromEntries(STIPEND_ALLOWANCES.map((a) => [a.value, a.label]));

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
  const [teamSize, setTeamSize] = useState<StipendTeamSize>((str("teamSize") as StipendTeamSize) || "11-50");
  const [monthly, setMonthly] = useState(str("monthlyPerPerson", "150"));
  const stepOneRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const checked = new Set(Array.isArray(values.allowances) ? values.allowances : ["home_office", "learning"]);
  const perPerson = Number(monthly) || 0;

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
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>("input[name=allowances]")?.focus());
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
      <h2>{step === 1 ? "Tell us about your company" : "What would you run on Stipend?"}</h2>
      <p className="stp-formcard__sub" aria-live="polite">{step === 1 ? "Step 1 of 2 · Who you are" : "Step 2 of 2 · Helps us set you up first"}</p>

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
          <label htmlFor="company">Company</label>
          <input className="stp-input" id="company" name="company" required autoComplete="organization" defaultValue={str("company")} {...invalid("company")} />
          {fieldError("company")}
        </div>
        <div className="stp-row">
          <div className="stp-field">
            <label htmlFor="teamSize">Team size</label>
            <select className="stp-input" id="teamSize" name="teamSize" required value={teamSize} onChange={(e) => setTeamSize(e.target.value as StipendTeamSize)} {...invalid("teamSize")}>
              {STIPEND_TEAM_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s} people
                </option>
              ))}
            </select>
            {fieldError("teamSize")}
          </div>
          <div className="stp-field">
            <label htmlFor="country">Country</label>
            <select className="stp-input" id="country" name="country" required defaultValue={str("country", "United States")} {...invalid("country")}>
              {STIPEND_COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            {fieldError("country")}
          </div>
        </div>
        <div className="stp-form-actions">
          <button type="button" className="stp-btn stp-btn--primary" onClick={next}>
            Continue <Arrow />
          </button>
        </div>
      </div>

      <div className="stp-fields" hidden={step !== 2}>
        <div className="stp-field">
          <fieldset aria-describedby={errors.allowances ? "allowances-error" : undefined}>
            <legend>Allowances</legend>
            <div className="stp-chips">
              {STIPEND_ALLOWANCES.map((a) => (
                <label key={a.value} className="stp-chip">
                  <input type="checkbox" name="allowances" value={a.value} defaultChecked={checked.has(a.value)} />
                  <span>
                    {a.label}
                    <small>{a.hint}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {fieldError("allowances")}
        </div>
        <div className="stp-field">
          <label htmlFor="monthlyPerPerson">Monthly budget per person</label>
          <div className="stp-money">
            <span>$</span>
            <input
              className="stp-input"
              id="monthlyPerPerson"
              name="monthlyPerPerson"
              type="number"
              inputMode="decimal"
              min={10}
              max={10000}
              step="any"
              required
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              {...invalid("monthlyPerPerson")}
            />
            <span>Per person / mo</span>
          </div>
          {fieldError("monthlyPerPerson")}
        </div>
        <div className="stp-summary" aria-live="polite">
          <span className="stp-mono">Estimated monthly total</span>
          <strong>{usd(estimateMonthlyTotal(teamSize, perPerson))}</strong>
        </div>
        <p className="stp-hint">An estimate from the middle of your team-size band. You only fund what people are given.</p>
        <div className="stp-form-actions">
          <button type="button" className="stp-btn stp-btn--ghost" onClick={() => setStep(1)} disabled={pending}>
            Back
          </button>
          <button type="submit" className="stp-btn stp-btn--primary" disabled={pending}>
            {pending ? "Joining…" : "Join the waitlist"} {pending ? null : <Arrow />}
          </button>
        </div>
      </div>

      <p className="stp-legal">By joining you agree to be contacted about Stipend at the email above. No card needed.</p>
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
        {s.company} is on the Stipend waitlist. We onboard teams in the order they joined and will write to {s.email} when it&apos;s your turn.
      </p>
      <dl className="stp-receipt">
        <div>
          <dt>Company</dt>
          <dd>{s.company}</dd>
        </div>
        <div>
          <dt>Team size</dt>
          <dd>{s.teamSize} people</dd>
        </div>
        <div>
          <dt>Allowances</dt>
          <dd>{s.allowances.map((a) => ALLOWANCE_LABEL[a]).join(", ")}</dd>
        </div>
        <div>
          <dt>Per person</dt>
          <dd>{usd(s.monthlyPerPerson, s.monthlyPerPerson % 1 ? 2 : 0)} / month</dd>
        </div>
        <div>
          <dt>Estimated monthly total</dt>
          <dd>{usd(estimateMonthlyTotal(s.teamSize, s.monthlyPerPerson))}</dd>
        </div>
      </dl>
      <Link href="/stipend" className="stp-btn stp-btn--dark">
        Back to Stipend <Arrow />
      </Link>
    </div>
  );
}
