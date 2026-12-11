import type { Metadata } from "next";
import Link from "next/link";
import { Bloom } from "@/components/stipend/bloom";
import { Arrow, MAIN_CONTENT_ID, StipendFooter, StipendHeader, WAITLIST_HREF } from "@/components/stipend/chrome";
import { StipendMark } from "@/components/stipend/logo";

export const metadata: Metadata = {
  title: { absolute: "Stipend — Allowances for teams who care. Join the waitlist." },
};

const TILES = [
  { n: "01", tag: "Home office", title: "A desk worth sitting at", body: "A yearly or one-off budget for chairs, desks, screens and the internet bill.", amount: "$500", unit: "per year", seed: 3, seat: [0.42, 0.25] as [number, number] },
  { n: "02", tag: "Learning", title: "Get better at the work", body: "Courses, books and conferences, approved against your policy as people spend.", amount: "$150", unit: "per month", seed: 7, seat: [0.6, 0.3] as [number, number] },
  { n: "03", tag: "Wellness", title: "Rest is part of the job", body: "Gym, therapy, sleep. Private by default: managers see totals, never receipts.", amount: "$80", unit: "per month", seed: 11, seat: [0.45, 0.35] as [number, number] },
  { n: "04", tag: "Travel", title: "Get the team in one room", body: "Offsites and commuting, with per-trip limits and receipts matched for you.", amount: "$1,200", unit: "per trip", seed: 5, seat: [0.55, 0.28] as [number, number] },
];

const LEDGER_ROWS = [
  { who: "M. Okafor", what: "Learning", amount: "$150.00", status: "settled" as const },
  { who: "J. Lindqvist", what: "Home office", amount: "$500.00", status: "settled" as const },
  { who: "R. Castillo", what: "Wellness", amount: "$80.00", status: "scheduled" as const },
  { who: "A. Haddad", what: "Travel", amount: "$1,184.20", status: "review" as const },
  { who: "S. Nakamura", what: "Learning", amount: "$150.00", status: "scheduled" as const },
  { who: "D. Brennan", what: "Home office", amount: "$212.40", status: "settled" as const },
];

const STATUS_LABEL = { settled: "Settled", scheduled: "Scheduled", review: "Checking" };

const LEDGER_POINTS = [
  { n: "01", title: "Scheduled, not reimbursed", body: "Money arrives before people need it. Nobody fronts their own cash and waits for payroll." },
  { n: "02", title: "Checked as it is spent", body: "Each purchase is matched to its allowance and its policy at the moment the card is used." },
  { n: "03", title: "Closed without a spreadsheet", body: "Export the month to your accounting system with every receipt already attached." },
];

const STEPS = [
  { n: "01", title: "Write the promise", body: "Set each allowance once: who gets it, how much, how often and what it can be spent on." },
  { n: "02", title: "Hand out one card", body: "Everyone gets a single Stipend card. Every allowance they hold lives on it, each with its own balance." },
  { n: "03", title: "Settle on the day", body: "Amounts arrive on schedule, spending is checked as it happens, and the ledger closes itself." },
];

function WaitlistCapture({ id }: { id: string }) {
  return (
    <form className="stp-capture" action={WAITLIST_HREF} method="get">
      <label htmlFor={id} className="sr-only">
        Work email
      </label>
      <input id={id} name="email" type="email" placeholder="Work email" autoComplete="email" />
      <button type="submit" className="stp-btn stp-btn--primary">
        Join the waitlist <Arrow />
      </button>
    </form>
  );
}

/** Stipend home: a centered, Stripe-style page that collects businesses for the waitlist. */
export default function StipendHomePage() {
  return (
    <>
      <StipendHeader />
      <main id={MAIN_CONTENT_ID}>
        {/* ------------------------------------------------------------------ hero */}
        <section className="stp-hero" aria-labelledby="stp-hero-title">
          <div className="stp-hero__art">
            <Bloom seed={3} seat={[0.5, 0.2]} size={0.5} time={14} />
          </div>
          <div className="stp-hero__veil" aria-hidden="true" />
          <div className="stp-wrap stp-hero__inner">
            <p className="stp-kicker stp-label">Waitlist open · Winter 2026</p>
            <h1 id="stp-hero-title" className="stp-display">
              Some money is a <em>promise.</em>
            </h1>
            <p className="stp-hero__lede">
              Stipend runs home office, learning, wellness and travel allowances on one card, with every amount scheduled, checked against policy and settled on the day it is due.
            </p>
            <WaitlistCapture id="stp-hero-email" />
            <p className="stp-hero__fine stp-label">Free to join · We onboard teams in the order they sign up</p>
            <div className="stp-hero__stage" aria-hidden="true">
              <div className="stp-card">
                <div className="stp-card__row">
                  <StipendMark height={36} />
                  <span className="stp-label" style={{ opacity: 0.75 }}>
                    Team allowance
                  </span>
                </div>
                <div className="stp-card__chip" />
                <div>
                  <div className="stp-card__rule" />
                  <div className="stp-card__row" style={{ marginTop: 12 }}>
                    <span className="stp-label">•••• 2027</span>
                    <span className="stp-label" style={{ opacity: 0.75 }}>
                      Paid on the day
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <p className="stp-hero__caption stp-label" aria-hidden="true">
            Paid in full, to every person who earned it, on the day it was promised.
          </p>
        </section>

        {/* ------------------------------------------------------------------ statement */}
        <section className="stp-statement" aria-label="What Stipend is">
          <div className="stp-wrap">
            <p>
              Allowances are promises a company makes to its people. <span>Most are kept late, through expense reports, reimbursements and spreadsheets.</span> Stipend keeps them on
              time.
            </p>
            <div className="stp-facts">
              <div>
                <strong>1 card</strong>
                <span>for every allowance a person holds</span>
              </div>
              <div>
                <strong>On the day</strong>
                <span>every amount arrives when it was promised</span>
              </div>
              <div>
                <strong>0 reports</strong>
                <span>spending is checked as it happens</span>
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ allowances */}
        <section className="stp-section" id="allowances" aria-labelledby="stp-allowances-title">
          <div className="stp-wrap">
            <div className="stp-head">
              <p className="stp-kicker stp-label">One card, every allowance</p>
              <h2 id="stp-allowances-title" className="stp-display">
                Give your people what they were <em>promised.</em>
              </h2>
              <p>Pick the allowances you run today and add the rest later. Each keeps its own budget, schedule and policy.</p>
            </div>
            <div className="stp-tiles">
              {TILES.map((t) => (
                <article key={t.tag} className="stp-tile">
                  <div className="stp-tile__art" aria-hidden="true">
                    <Bloom seed={t.seed} seat={t.seat} size={1.6} animate={false} time={t.seed * 3} />
                    <span className="stp-tile__amount">
                      {t.amount}
                      <small>{t.unit}</small>
                    </span>
                  </div>
                  <div className="stp-tile__body">
                    <p className="stp-label">
                      {t.n} · {t.tag}
                    </p>
                    <h3>{t.title}</h3>
                    <p>{t.body}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ ledger */}
        <section className="stp-section stp-dark" id="ledger" aria-labelledby="stp-ledger-title">
          <div className="stp-wrap">
            <div className="stp-head">
              <p className="stp-kicker stp-label">Behind the ledger</p>
              <h2 id="stp-ledger-title" className="stp-display">
                <em>Every</em> allowance, weighed and accounted for.
              </h2>
              <p>Every allowance is scheduled, checked against its policy and settled on the day it is due. Finance sees one ledger instead of a pile of expense reports.</p>
            </div>
            <div className="stp-panel" role="img" aria-label="Example of the Stipend ledger: this month's allowances by person, their status, and three years of allowance totals.">
              <div className="stp-panel__bar">
                <i />
                <i />
                <i />
                <span className="stp-label">Ledger · December</span>
              </div>
              <div className="stp-panel__grid">
                <div className="stp-table-scroll">
                  <table className="stp-table">
                    <thead>
                      <tr>
                        <th>Person</th>
                        <th>Allowance</th>
                        <th className="stp-num">Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {LEDGER_ROWS.map((r) => (
                        <tr key={r.who}>
                          <td>{r.who}</td>
                          <td>{r.what}</td>
                          <td className="stp-num">{r.amount}</td>
                          <td>
                            <span className={`stp-pill stp-pill--${r.status}`}>{STATUS_LABEL[r.status]}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="stp-panel__side">
                  <span className="stp-label">Paid on time</span>
                  <p className="stp-panel__metric">100%</p>
                  <p className="stp-panel__sub">of this month&apos;s allowances, on the day promised</p>
                  <div className="stp-chart">
                    <div style={{ height: "44%" }} />
                    <div style={{ height: "66%" }} />
                    <div style={{ height: "100%" }} />
                  </div>
                  <div className="stp-chart-labels stp-label">
                    <span>2025</span>
                    <span>2026</span>
                    <span>2027</span>
                  </div>
                </div>
              </div>
            </div>
            <ol className="stp-points">
              {LEDGER_POINTS.map((p) => (
                <li key={p.n}>
                  <span className="stp-label">{p.n}</span>
                  <h3>{p.title}</h3>
                  <p>{p.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------------ how it works */}
        <section className="stp-section" id="how" aria-labelledby="stp-how-title">
          <div className="stp-wrap">
            <div className="stp-head" style={{ marginBottom: 0 }}>
              <p className="stp-kicker stp-label">How it works</p>
              <h2 id="stp-how-title" className="stp-display">
                How does a <em>stipend</em> change the <em>way</em> you work?
              </h2>
            </div>
            <ol className="stp-points">
              {STEPS.map((s) => (
                <li key={s.n}>
                  <span className="stp-label">{s.n}</span>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------------ the mark */}
        <section className="stp-section stp-dark" id="monogram" aria-labelledby="stp-mono-title">
          <div className="stp-wrap">
            <div className="stp-head">
              <p className="stp-kicker stp-label">The st ligature</p>
              <h2 id="stp-mono-title" className="stp-display">
                Two letters, <em>one gesture.</em>
              </h2>
            </div>
            <div className="stp-monogram">
              <span className="stp-monogram__glyph">
                <StipendMark height={240} title="The Stipend st monogram" />
                <span className="stp-monogram__baseline" aria-hidden="true" />
              </span>
            </div>
            <p className="stp-monogram__note">Borrowed from the ledgers and letters of the 1700s, when s and t were joined by a single arch. Two letters, one gesture: given and received.</p>
            <div className="stp-faces" aria-label="Typefaces">
              <span style={{ fontFamily: "var(--stp-serif)", fontSize: 16 }}>EB Garamond</span>
              <span>Geist</span>
              <span style={{ fontFamily: "var(--stp-mono)" }}>Geist Mono</span>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ closing call to action */}
        <section className="stp-section" aria-labelledby="stp-cta-title">
          <div className="stp-wrap">
            <div className="stp-cta">
              <div className="stp-cta__art">
                <Bloom seed={9} seat={[0.5, 0.05]} size={0.62} time={22} />
              </div>
              <div className="stp-cta__veil" aria-hidden="true" />
              <p className="stp-kicker stp-label">Join the waitlist</p>
              <h2 id="stp-cta-title" className="stp-display">
                What was promised, <em>delivered.</em>
              </h2>
              <WaitlistCapture id="stp-cta-email" />
              <Link href="#how" className="stp-btn stp-btn--ghost" style={{ marginTop: 14 }}>
                See how it works <Arrow />
              </Link>
            </div>
          </div>
        </section>
      </main>
      <StipendFooter />
    </>
  );
}
