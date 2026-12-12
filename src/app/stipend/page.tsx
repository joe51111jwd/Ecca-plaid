import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { Bloom } from "@/components/stipend/bloom";
import { Arrow, MAIN_CONTENT_ID, StipendFooter, StipendHeader, WAITLIST_HREF } from "@/components/stipend/chrome";
import { StipendMark } from "@/components/stipend/logo";

export const metadata: Metadata = {
  title: { absolute: "Stipend — Free money for education, at your checkout. Join the waitlist." },
};

/** Staggers a reveal: `delay(2)` starts the third item a little after the first. */
const delay = (i: number) => ({ "--d": `${i * 90}ms` }) as CSSProperties;

const COVERS = ["Tuition", "Tutoring", "Online learning", "Curriculum", "Books", "Educational therapies", "Test fees", "Microschools"];

const TILES = [
  { n: "01", tag: "Schools", word: "Tuition", title: "Tuition and fees", body: "Private schools and microschools take scholarship dollars without a second billing system.", seed: 3, seat: [0.42, 0.25] as [number, number] },
  { n: "02", tag: "Tutors", word: "Tutoring", title: "Booked and paid at once", body: "Families book a session and pay with their scholarship in the same checkout.", seed: 7, seat: [0.6, 0.3] as [number, number] },
  { n: "03", tag: "Learning companies", word: "Online", title: "Apps, courses, programs", body: "Subscriptions and courses, paid from a family's scholarship instead of out of pocket.", seed: 11, seat: [0.45, 0.35] as [number, number] },
  { n: "04", tag: "Materials", word: "Curriculum", title: "Books and materials", body: "Every line is checked against what the scholarship covers before anyone is charged.", seed: 5, seat: [0.55, 0.28] as [number, number] },
];

const STEPS = [
  { n: "01", title: "Add the button", body: "Stipend sits inside the checkout you already have. No new billing system, nothing for families to download." },
  { n: "02", title: "We check the family", body: "The family signs in and picks their scholarship organization. We check they qualify in minutes, not weeks." },
  { n: "03", title: "You get paid", body: "The scholarship organization pays you directly, and the purchase is recorded against the family's scholarship." },
];

const LEDGER_ROWS = [
  { who: "Okafor", what: "Algebra I", fund: "Northgate", amount: "$1,200.00", status: "paid" as const },
  { who: "Lindqvist", what: "Tutoring", fund: "Harbor", amount: "$450.00", status: "paid" as const },
  { who: "Castillo", what: "Tuition", fund: "Cedar", amount: "$4,800.00", status: "verified" as const },
  { who: "Haddad", what: "Reading", fund: "Northgate", amount: "$380.00", status: "checking" as const },
  { who: "Nakamura", what: "Algebra I", fund: "Harbor", amount: "$1,200.00", status: "verified" as const },
  { who: "Brennan", what: "Test fees", fund: "Cedar", amount: "$140.00", status: "paid" as const },
];

const STATUS_LABEL = { paid: "Paid", verified: "Verified", checking: "Checking" };

const LEDGER_POINTS = [
  { n: "01", title: "Paid by the fund", body: "Money moves from the scholarship organization to you. Nobody fronts cash and waits for a reimbursement." },
  { n: "02", title: "Checked before it is charged", body: "Every purchase is matched to what the family's scholarship covers, so nothing comes back later." },
  { n: "03", title: "One ledger for every fund", body: "However many scholarship organizations your families use, you reconcile one ledger." },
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

/** A looping demo of the Stipend button at a checkout: pressed, family checked, scholarship applied, paid. */
function CheckoutDemo() {
  return (
    <div className="stp-checkout" aria-hidden="true">
      <div className="stp-checkout__top">
        <span className="stp-checkout__brand">Kestrel Math</span>
        <span className="stp-label">Checkout</span>
      </div>
      <div className="stp-checkout__line">
        <span>
          Algebra I
          <small>Full year · grade 8</small>
        </span>
        <span className="stp-num">$1,200.00</span>
      </div>
      <div className="stp-checkout__line">
        <span>
          Live tutoring
          <small>10 hours</small>
        </span>
        <span className="stp-num">$450.00</span>
      </div>
      <div className="stp-checkout__check">
        <span className="stp-checkout__dot" />
        Family verified · Northgate Fund
      </div>
      <div className="stp-checkout__line stp-checkout__grant">
        <span>
          ECCA scholarship
          <small>Paid by Northgate Fund</small>
        </span>
        <span className="stp-num">−$1,650.00</span>
      </div>
      <div className="stp-checkout__total">
        <span>Due today</span>
        <span className="stp-checkout__swap stp-num">
          <span>$1,650.00</span>
          <span>$0.00</span>
        </span>
      </div>
      <div className="stp-checkout__btn">
        <span className="stp-checkout__btn-a">
          Pay with scholarship <StipendMark height={18} />
        </span>
        <span className="stp-checkout__btn-b">Checking eligibility…</span>
        <span className="stp-checkout__btn-c">Paid by scholarship ✓</span>
      </div>
      <p className="stp-checkout__fine">Example checkout · Kestrel Math and Northgate Fund are made up</p>
    </div>
  );
}

/** Stipend home: a centered page that puts education businesses on the waitlist. */
export default function StipendHomePage() {
  return (
    <>
      <StipendHeader />
      <main id={MAIN_CONTENT_ID}>
        {/* ------------------------------------------------------------------ hero */}
        <section className="stp-hero" aria-labelledby="stp-hero-title">
          <div className="stp-hero__art">
            <Bloom seed={3} seat={[0.5, 0.16]} size={0.66} time={14} speed={2.6} follow={0.08} />
          </div>
          <div className="stp-hero__veil" aria-hidden="true" />
          <div className="stp-wrap stp-hero__inner">
            <p className="stp-kicker stp-label stp-in" style={delay(1)}>
              Waitlist open · ECCA begins 2027
            </p>
            <h1 id="stp-hero-title" className="stp-display stp-hero__title">
              <span className="stp-mask">
                <span style={delay(2)}>Free</span>
              </span>{" "}
              <span className="stp-mask">
                <em style={delay(4)}>money.</em>
              </span>
            </h1>
            <p className="stp-hero__sub stp-in" style={delay(7)}>
              For every family you teach.
            </p>
            <p className="stp-hero__lede stp-in" style={delay(8)}>
              Federal ECCA scholarships pay for tuition, tutoring and learning. Stipend puts them at your checkout: families pay with the scholarship, and the scholarship organization pays you.
            </p>
            <div className="stp-in" style={{ ...delay(9), width: "100%", display: "flex", justifyContent: "center" }}>
              <WaitlistCapture id="stp-hero-email" />
            </div>
            <p className="stp-hero__fine stp-label stp-in" style={delay(10)}>
              For schools, tutors and learning companies · Free to join
            </p>
          </div>
          <div className="stp-marquee stp-in" style={delay(11)} aria-label={`What ECCA scholarships can pay for: ${COVERS.join(", ")}`}>
            <div className="stp-marquee__track" aria-hidden="true">
              {[0, 1].map((k) => (
                <span key={k}>
                  {COVERS.map((c) => (
                    <span key={c} className="stp-label">
                      {c}
                      <i />
                    </span>
                  ))}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ statement */}
        <section className="stp-statement" aria-label="What Stipend is">
          <div className="stp-wrap">
            <p data-reveal>
              Congress set aside scholarship money for children&apos;s education. <span>Getting it to the school, tutor or app a family actually chooses still takes forms, emails and weeks of waiting.</span> Stipend makes it one button.
            </p>
            <div className="stp-facts">
              <div data-reveal style={delay(0)}>
                <strong>1 button</strong>
                <span>added to the checkout you already have</span>
              </div>
              <div data-reveal style={delay(1)}>
                <strong>Minutes</strong>
                <span>to check a family, instead of weeks</span>
              </div>
              <div data-reveal style={delay(2)}>
                <strong>New families</strong>
                <span>who could not pay you before, now can</span>
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ how it works */}
        <section className="stp-section" id="how" aria-labelledby="stp-how-title">
          <div className="stp-wrap">
            <div className="stp-head" data-reveal>
              <p className="stp-kicker stp-label">How it works</p>
              <h2 id="stp-how-title" className="stp-display">
                This is the whole <em>integration.</em>
              </h2>
              <p>One button at your checkout. The family picks their scholarship, we check they qualify, and the scholarship organization pays you.</p>
            </div>
            <div className="stp-stage" data-reveal>
              <div className="stp-stage__art">
                <Bloom seed={7} seat={[0.5, 0.12]} size={0.85} time={6} speed={1.6} />
              </div>
              <CheckoutDemo />
            </div>
            <ol className="stp-points">
              {STEPS.map((s, i) => (
                <li key={s.n} data-reveal style={delay(i)}>
                  <span className="stp-label">{s.n}</span>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------------ ledger */}
        <section className="stp-section stp-dark" id="ledger" aria-labelledby="stp-ledger-title">
          <div className="stp-wrap">
            <div className="stp-head" data-reveal>
              <p className="stp-kicker stp-label">Behind the button</p>
              <h2 id="stp-ledger-title" className="stp-display">
                <em>Every</em> dollar, accounted for.
              </h2>
              <p>Each purchase is checked against the family&apos;s scholarship before it is charged, then paid by the fund. You see one ledger, whatever fund a family uses.</p>
            </div>
            <div className="stp-panel" data-reveal role="img" aria-label="Example Stipend ledger: this month's scholarship purchases by family, the fund paying, the amount and its status, with three months of totals.">
              <div className="stp-panel__bar">
                <i />
                <i />
                <i />
                <span className="stp-label">Ledger · January 2027 · Example</span>
              </div>
              <div className="stp-panel__grid">
                <div className="stp-table-scroll">
                  <table className="stp-table">
                    <thead>
                      <tr>
                        <th>Family</th>
                        <th>Purchase</th>
                        <th>Fund</th>
                        <th className="stp-num">Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {LEDGER_ROWS.map((r) => (
                        <tr key={r.who}>
                          <td>{r.who}</td>
                          <td>{r.what}</td>
                          <td>{r.fund}</td>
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
                  <span className="stp-label">Paid to you this month</span>
                  <p className="stp-panel__metric" data-count="18420" data-prefix="$">
                    $18,420
                  </p>
                  <p className="stp-panel__sub">from three scholarship organizations</p>
                  <div className="stp-chart">
                    <div style={{ height: "38%" }} />
                    <div style={{ height: "64%" }} />
                    <div style={{ height: "100%" }} />
                  </div>
                  <div className="stp-chart-labels stp-label">
                    <span>Jan</span>
                    <span>Feb</span>
                    <span>Mar</span>
                  </div>
                </div>
              </div>
            </div>
            <ol className="stp-points">
              {LEDGER_POINTS.map((p, i) => (
                <li key={p.n} data-reveal style={delay(i)}>
                  <span className="stp-label">{p.n}</span>
                  <h3>{p.title}</h3>
                  <p>{p.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------------ what it pays for */}
        <section className="stp-section" id="covers" aria-labelledby="stp-covers-title">
          <div className="stp-wrap">
            <div className="stp-head" data-reveal>
              <p className="stp-kicker stp-label">What it pays for</p>
              <h2 id="stp-covers-title" className="stp-display">
                Money that was already <em>set aside.</em>
              </h2>
              <p>What counts is set by the law and by each scholarship organization. Stipend checks every purchase against it before any money moves.</p>
            </div>
            <div className="stp-tiles">
              {TILES.map((t, i) => (
                <article key={t.tag} className="stp-tile" data-reveal style={delay(i)}>
                  <div className="stp-tile__art" aria-hidden="true">
                    <Bloom seed={t.seed} seat={t.seat} size={1.6} time={t.seed * 3} speed={1.4} />
                    <span className="stp-tile__word">{t.word}</span>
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

        {/* ------------------------------------------------------------------ the mark */}
        <section className="stp-section stp-dark" id="monogram" aria-labelledby="stp-mono-title">
          <div className="stp-wrap">
            <div className="stp-head" data-reveal>
              <p className="stp-kicker stp-label">The st ligature</p>
              <h2 id="stp-mono-title" className="stp-display">
                Two letters, <em>one gesture.</em>
              </h2>
            </div>
            <div className="stp-monogram" data-reveal>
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
            <div className="stp-cta" data-reveal>
              <div className="stp-cta__art">
                <Bloom seed={9} seat={[0.5, 0.05]} size={0.62} time={22} speed={2} follow={0.05} />
              </div>
              <div className="stp-cta__veil" aria-hidden="true" />
              <p className="stp-kicker stp-label">Join the waitlist</p>
              <h2 id="stp-cta-title" className="stp-display">
                Free money, at your <em>checkout.</em>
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
