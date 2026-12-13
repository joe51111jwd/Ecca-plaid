import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { MAIN_CONTENT_ID, WAITLIST_HREF } from "@/components/stipend/chrome";
import { StipendMark, StipendWordmark } from "@/components/stipend/logo";
import "./v2.css";

export const metadata: Metadata = {
  title: { absolute: "Stipend — Free money for every family you teach" },
  robots: { index: false, follow: false },
};

const d = (i: number) => ({ "--d": `${i * 80}ms` }) as CSSProperties;

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#ledger", label: "Ledger" },
  { href: "#who", label: "Who it's for" },
];

const COVERS = ["Tuition", "Tutoring", "Online courses", "Curriculum", "Books", "Educational therapies", "Test fees", "Microschools"];

const ROWS = [
  { who: "Okafor", what: "Algebra I", fund: "Northgate", amount: "$1,200.00", status: "paid" as const },
  { who: "Lindqvist", what: "Tutoring, 10 h", fund: "Harbor", amount: "$450.00", status: "paid" as const },
  { who: "Castillo", what: "Tuition, spring", fund: "Cedar", amount: "$4,800.00", status: "verified" as const },
  { who: "Haddad", what: "Reading program", fund: "Northgate", amount: "$380.00", status: "checking" as const },
];

const STATUS = { paid: "Paid", verified: "Verified", checking: "Checking" };

const BARS = [34, 42, 38, 51, 47, 58, 55, 63, 60, 72, 68, 84];

function Arrow() {
  return (
    <svg className="sv-arrow" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M1 6h9M6.5 2.5 10 6l-3.5 3.5" />
    </svg>
  );
}

function Check({ className }: { className?: string }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M3 7.2 5.8 10 11 4" pathLength={1} />
    </svg>
  );
}

function Capture({ id }: { id: string }) {
  return (
    <form className="sv-capture" action={WAITLIST_HREF} method="get">
      <label htmlFor={id} className="sr-only">
        Work email
      </label>
      <input id={id} name="email" type="email" placeholder="you@school.org" autoComplete="email" />
      <button type="submit" className="sv-btn sv-btn--blue">
        Join the waitlist <Arrow />
      </button>
    </form>
  );
}

/** The hero scene: a checkout, pressed, the family checked, the scholarship applied, paid. Loops like a clip. */
function CheckoutScene() {
  return (
    <div className="sv-scene" aria-hidden="true">
      <div className="sv-scene__grid" />

      <div className="sv-toast">
        <span className="sv-toast__dot">
          <Check />
        </span>
        Payment complete · $0.00 charged to the family
      </div>

      <div className="sv-float sv-float--family">
        <div className="sv-float__row">
          <span className="sv-avatar">MO</span>
          <span>
            <strong>Okafor family</strong>
            <small>2 students · Ohio</small>
          </span>
        </div>
        <div className="sv-float__status">
          <span className="sv-ring">
            <Check className="sv-ring__check" />
          </span>
          Eligible · ECCA scholarship
        </div>
      </div>

      <div className="sv-float sv-float--fund">
        <span className="sv-label">Scholarship</span>
        <strong className="sv-float__amount">$1,650.00</strong>
        <small>Northgate Fund · approved</small>
        <span className="sv-meter">
          <span />
        </span>
      </div>

      <div className="sv-float sv-float--payout">
        <span className="sv-payout__icon">$</span>
        <span>
          <strong>Northgate Fund paid you</strong>
          <small>$1,650.00 · to Kestrel Math</small>
        </span>
      </div>

      <div className="sv-checkout">
        <div className="sv-checkout__top">
          <span className="sv-checkout__brand">
            <span className="sv-checkout__logo">K</span>
            Kestrel Math
          </span>
          <span className="sv-label">Checkout</span>
        </div>
        <div className="sv-line">
          <span>
            Algebra I<small>Full year · grade 8</small>
          </span>
          <span className="sv-num">$1,200.00</span>
        </div>
        <div className="sv-line">
          <span>
            Live tutoring<small>10 hours</small>
          </span>
          <span className="sv-num">$450.00</span>
        </div>
        <div className="sv-line sv-line--grant">
          <span>
            ECCA scholarship<small>Paid by Northgate Fund</small>
          </span>
          <span className="sv-num">−$1,650.00</span>
        </div>
        <div className="sv-total">
          <span>Due today</span>
          <span className="sv-swap sv-num">
            <span>$1,650.00</span>
            <span>$0.00</span>
          </span>
        </div>
        <div className="sv-pay">
          <span className="sv-pay__a">
            <StipendMark height={15} /> Pay with scholarship
          </span>
          <span className="sv-pay__b">
            <span className="sv-spin" /> Checking eligibility
          </span>
          <span className="sv-pay__c">
            <Check /> Paid by scholarship
          </span>
          <svg className="sv-cursor" width="22" height="22" viewBox="0 0 22 22">
            <path d="M3 2 18 10.5 11 12 8 19z" fill="#0e0e0c" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
        </div>
      </div>
    </div>
  );
}

export default function StipendV2Page() {
  return (
    <div className="sv">
      <header className="sv-nav">
        <div className="sv-wrap sv-nav__bar">
          <Link href="/stipend/v2" aria-label="Stipend home" className="sv-nav__logo">
            <StipendWordmark height={26} title="" />
          </Link>
          <nav aria-label="Main">
            <ul>
              {NAV.map((n) => (
                <li key={n.href}>
                  <a href={n.href}>{n.label}</a>
                </li>
              ))}
            </ul>
          </nav>
          <Link href={WAITLIST_HREF} className="sv-btn sv-btn--ink sv-btn--sm">
            Join the waitlist
          </Link>
        </div>
      </header>

      <main id={MAIN_CONTENT_ID}>
        {/* ------------------------------------------------------------------ hero */}
        <section className="sv-hero">
          <div className="sv-wrap sv-hero__copy">
            <p className="sv-pill sv-in" style={d(0)}>
              <span className="sv-pill__dot" />
              ECCA scholarships · waitlist open
            </p>
            <h1 className="sv-h1">
              <span className="sv-in" style={d(1)}>
                Free money
              </span>{" "}
              <span className="sv-in sv-h1__soft" style={d(2)}>
                for every family you teach.
              </span>
            </h1>
            <p className="sv-lede sv-in" style={d(4)}>
              Federal ECCA scholarships begin in 2027. Stipend puts them in your checkout, so families pay with their scholarship and the fund pays you.
            </p>
            <div className="sv-in" style={d(5)}>
              <Capture id="sv-email-hero" />
            </div>
            <p className="sv-fine sv-in" style={d(6)}>
              For schools, tutors and learning companies · free to join
            </p>
          </div>
          <div className="sv-wrap sv-in" style={d(7)}>
            <CheckoutScene />
          </div>
          <div className="sv-covers" aria-label="What scholarships cover">
            <div className="sv-covers__track">
              {[...COVERS, ...COVERS].map((c, i) => (
                <span key={i} aria-hidden={i >= COVERS.length || undefined}>
                  {c}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ how */}
        <section id="how" className="sv-section">
          <div className="sv-wrap">
            <div className="sv-head" data-reveal>
              <p className="sv-label">How it works</p>
              <h2 className="sv-h2">
                One button. <span className="sv-h2__soft">Three steps, and you are paid.</span>
              </h2>
            </div>
            <ol className="sv-steps">
              <li className="sv-step" data-reveal style={d(0)}>
                <div className="sv-step__art sv-art-button">
                  <span className="sv-mini-line" />
                  <span className="sv-mini-line sv-mini-line--short" />
                  <span className="sv-mini-btn">
                    <StipendMark height={10} /> Pay with scholarship
                  </span>
                </div>
                <span className="sv-step__n">01</span>
                <h3>Add the button</h3>
                <p>Stipend sits inside the checkout you already have. No new billing system, nothing for families to download.</p>
              </li>
              <li className="sv-step" data-reveal style={d(1)}>
                <div className="sv-step__art sv-art-check">
                  <span className="sv-big-ring">
                    <svg viewBox="0 0 64 64" aria-hidden="true">
                      <circle className="sv-big-ring__track" cx="32" cy="32" r="26" />
                      <circle className="sv-big-ring__arc" cx="32" cy="32" r="26" pathLength={1} />
                    </svg>
                    <Check className="sv-big-ring__check" />
                  </span>
                  <span className="sv-art-check__label">Eligible</span>
                </div>
                <span className="sv-step__n">02</span>
                <h3>We check the family</h3>
                <p>The family signs in and picks their scholarship organization. We check they qualify in minutes, not weeks.</p>
              </li>
              <li className="sv-step" data-reveal style={d(2)}>
                <div className="sv-step__art sv-art-paid">
                  <span className="sv-coin">$</span>
                  <span className="sv-wallet">
                    <span className="sv-wallet__amount">+$1,650</span>
                  </span>
                </div>
                <span className="sv-step__n">03</span>
                <h3>You get paid</h3>
                <p>The scholarship organization pays you directly, and the purchase is recorded against the family&rsquo;s scholarship.</p>
              </li>
            </ol>
          </div>
        </section>

        {/* ------------------------------------------------------------------ ledger */}
        <section id="ledger" className="sv-section sv-section--grey">
          <div className="sv-wrap">
            <div className="sv-head" data-reveal>
              <p className="sv-label">Ledger</p>
              <h2 className="sv-h2">
                Every dollar, <span className="sv-h2__soft">accounted for.</span>
              </h2>
              <p className="sv-lede">However many scholarship organizations your families use, you reconcile one ledger.</p>
            </div>
            <div className="sv-app" data-reveal>
              <div className="sv-app__bar">
                <span className="sv-app__dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="sv-label">Stipend · Ledger · January 2027</span>
                <span className="sv-tag">Example</span>
              </div>
              <div className="sv-app__body">
                <div className="sv-metrics">
                  <div className="sv-metric sv-metric--lead">
                    <span className="sv-label">Paid to you this month</span>
                    <strong className="sv-num" data-count="18420" data-prefix="$">
                      $18,420
                    </strong>
                    <span className="sv-delta">+24% on December</span>
                  </div>
                  <div className="sv-metric">
                    <span className="sv-label">Families paying by scholarship</span>
                    <strong className="sv-num" data-count="64">
                      64
                    </strong>
                    <span className="sv-progress">
                      <span style={{ width: "64%" }} />
                    </span>
                  </div>
                  <div className="sv-metric">
                    <span className="sv-label">Scholarship funds</span>
                    <strong className="sv-num" data-count="3">
                      3
                    </strong>
                    <span className="sv-funds">
                      <i>Northgate</i>
                      <i>Harbor</i>
                      <i>Cedar</i>
                    </span>
                  </div>
                </div>
                <div className="sv-chart">
                  <div className="sv-chart__head">
                    <span className="sv-label">Scholarship revenue · weekly</span>
                    <span className="sv-chart__legend">
                      <i /> Paid by fund
                    </span>
                  </div>
                  <div className="sv-bars">
                    {BARS.map((h, i) => (
                      <span key={i} className={i === BARS.length - 1 ? "sv-bar sv-bar--now" : "sv-bar"} style={{ height: `${h}%`, ...d(i) }} />
                    ))}
                  </div>
                </div>
                <table className="sv-table">
                  <thead>
                    <tr>
                      <th>Family</th>
                      <th>Purchase</th>
                      <th>Fund</th>
                      <th className="sv-r">Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ROWS.map((r, i) => (
                      <tr key={r.who} style={d(i)}>
                        <td>{r.who}</td>
                        <td>{r.what}</td>
                        <td>{r.fund}</td>
                        <td className="sv-r sv-num">{r.amount}</td>
                        <td>
                          <span className={`sv-status sv-status--${r.status}`}>{STATUS[r.status]}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ who */}
        <section id="who" className="sv-section">
          <div className="sv-wrap">
            <div className="sv-head" data-reveal>
              <p className="sv-label">Who it&rsquo;s for</p>
              <h2 className="sv-h2">
                If families pay you for learning, <span className="sv-h2__soft">scholarships can too.</span>
              </h2>
            </div>
            <div className="sv-who">
              {[
                { n: "01", t: "Schools", b: "Private schools and microschools take scholarship dollars without a second billing system.", k: "Tuition · fees · uniforms" },
                { n: "02", t: "Tutors", b: "Families book a session and pay with their scholarship in the same checkout.", k: "Sessions · packages · tests" },
                { n: "03", t: "Learning companies", b: "Apps, courses and curriculum, paid from a family's scholarship instead of out of pocket.", k: "Courses · apps · materials" },
              ].map((w, i) => (
                <article key={w.n} className="sv-who__card" data-reveal style={d(i)}>
                  <span className="sv-who__n">{w.n}</span>
                  <h3>{w.t}</h3>
                  <p>{w.b}</p>
                  <span className="sv-label">{w.k}</span>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------------ cta */}
        <section className="sv-cta">
          <div className="sv-wrap sv-cta__panel" data-reveal>
            <h2 className="sv-h2">
              Free money, <span className="sv-h2__soft">at your checkout.</span>
            </h2>
            <p className="sv-lede">Join the waitlist and we&rsquo;ll set you up before scholarships begin in 2027.</p>
            <Capture id="sv-email-cta" />
          </div>
        </section>
      </main>

      <footer className="sv-foot">
        <div className="sv-wrap sv-foot__bar">
          <StipendWordmark height={22} title="Stipend" />
          <span className="sv-label">Free money · at your checkout</span>
          <span className="sv-foot__muted">© Stipend</span>
        </div>
      </footer>
    </div>
  );
}
