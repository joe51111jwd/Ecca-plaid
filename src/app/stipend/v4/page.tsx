import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { MAIN_CONTENT_ID, WAITLIST_HREF } from "@/components/stipend/chrome";
import { StipendMark, StipendWordmark } from "@/components/stipend/logo";
import { HeroDocuments, Rosette, Seal } from "./live";
import { HERO_ROSETTE } from "./rosette";
import "./v4.css";

export const metadata: Metadata = {
  title: { absolute: "Stipend — Free money for every family you teach" },
  robots: { index: false, follow: false },
};

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#statement", label: "The statement" },
  { href: "#who", label: "Who it’s for" },
  { href: "#questions", label: "Questions" },
];

/** A headline whose words rise out of a mask, one after another. */
function Words({ text, from = 0, step = 70 }: { text: string; from?: number; step?: number }) {
  return text.split(" ").map((w, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="v4-word">
        <span style={{ animationDelay: `${from + i * step}ms` }}>{w}</span>
      </span>
    </Fragment>
  ));
}

function Arrow() {
  return (
    <svg width="14" height="10" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
      <path d="M0 5h12.5M8.5 1l4 4-4 4" />
    </svg>
  );
}

function Check() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M2.5 7.4 5.6 10.4 11.6 3.6" pathLength={1} />
    </svg>
  );
}

function Capture({ id, tone }: { id: string; tone: "dark" | "light" }) {
  return (
    <form className={`v4-capture v4-capture--${tone}`} action={WAITLIST_HREF} method="get">
      <label htmlFor={id} className="sr-only">
        Work email
      </label>
      <input id={id} name="email" type="email" placeholder="you@yourschool.org" autoComplete="email" />
      <button type="submit" className="v4-btn">
        Join the waitlist
      </button>
    </form>
  );
}

/* ------------------------------------------------------------------ the example statement */

const DAILY = [0, 640, 1200, 980, 0, 0, 2210, 1830, 1650, 2400, 1120, 0, 0, 2980, 2150, 1740, 2560, 1900, 0, 0, 3120, 2240, 1980, 2600, 1460, 0, 0, 2890, 2330, 2100, 3160];
const SCALE = 48210 / DAILY.reduce((a, b) => a + b, 0);
const CUM = DAILY.reduce<number[]>((acc, v) => [...acc, (acc.at(-1) ?? 0) + v * SCALE], []);
const CHART_W = 840;
const CHART_H = 180;
const CHART_LINE = CUM.map((v, i) => `${i ? "L" : "M"}${Math.round((i / (CUM.length - 1)) * CHART_W)} ${Math.round(CHART_H - (v / 50000) * CHART_H)}`).join("");

const LEDGER = [
  ["Jan 29", "Okafor", "Northgate Fund", "Maths tutoring, 12 sessions", "$1,650.00", "Settled"],
  ["Jan 28", "Park", "Juniper Scholars", "SAT preparation course", "$1,200.00", "Settled"],
  ["Jan 28", "Lindqvist", "Juniper Scholars", "Reading assessment", "$380.00", "Settled"],
  ["Jan 27", "Castillo", "Bellweather Fund", "Science tutoring, 8 sessions", "$960.00", "In transit"],
  ["Jan 26", "Abernathy", "Northgate Fund", "Writing workshop", "$540.00", "Settled"],
  ["Jan 24", "Nguyen", "Cardinal Trust", "Maths tutoring, 6 sessions", "$720.00", "Settled"],
] as const;

const WHO = [
  ["Private schools and microschools", "Tuition · fees · books"],
  ["Tutors and learning centers", "Sessions · packages · assessments"],
  ["Test preparation", "Courses · practice · exam fees"],
  ["Curriculum and online courses", "Courses · apps · materials"],
  ["Educational therapies", "For students with disabilities"],
] as const;

const FAQ = [
  [
    "What is ECCA?",
    "The Educational Choice for Children Act is a federal tax credit for donations to scholarship-granting organizations. Those organizations award scholarships that K–12 families spend on education. It begins January 1, 2027, in states that opt in.",
  ],
  [
    "Who pays my business?",
    "The scholarship-granting organization that awarded the family’s scholarship. Stipend sends the request, confirms the award and matches every payment to the family and the invoice.",
  ],
  [
    "Do families need a card or an app?",
    "No. Families choose Pay with scholarship in the checkout you already run. There is no card to carry and nothing to download.",
  ],
  ["What does joining the waitlist cost?", "Nothing. Join now and we’ll have you set up before the first scholarships are paid in 2027."],
] as const;

export default function StipendV4Page() {
  return (
    <div className="v4">
      <a href={`#${MAIN_CONTENT_ID}`} className="v4-skip">
        Skip to content
      </a>

      {/* ------------------------------------------------------------ hero */}
      <div className="v4-dark v4-top">
        <header className="v4-nav">
          <div className="v4-wrap v4-nav__bar">
            <Link href="/stipend/v4" aria-label="Stipend home" className="v4-nav__logo">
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
            <Link href={WAITLIST_HREF} className="v4-btn v4-btn--ghost v4-btn--sm">
              Join the waitlist
            </Link>
          </div>
        </header>

        <main id={MAIN_CONTENT_ID}>
          <section className="v4-hero">
            <Rosette bands={HERO_ROSETTE} className="v4-hero__rosette" />
            <div className="v4-wrap v4-hero__copy">
              <p className="v4-kicker v4-fade" style={{ animationDelay: "100ms" }}>
                <span className="v4-kicker__rule" aria-hidden="true" />
                ECCA scholarships · from January 2027
                <span className="v4-kicker__rule" aria-hidden="true" />
              </p>
              <h1 className="v4-h1">
                <span className="v4-h1__big">
                  <Words text="Free money" from={220} step={110} />
                </span>
                <span className="v4-h1__sub">
                  <Words text="for every family you teach." from={520} step={60} />
                </span>
              </h1>
              <p className="v4-lede v4-fade" style={{ animationDelay: "1000ms" }}>
                Stipend lets schools, tutors and learning companies accept federal scholarships at checkout. The family pays nothing. The scholarship fund pays you.
              </p>
              <div className="v4-fade" style={{ animationDelay: "1150ms" }}>
                <Capture id="v4-email-top" tone="dark" />
                <p className="v4-fine">Free to join · for education businesses</p>
              </div>
            </div>

            <div className="v4-wrap v4-wrap--wide v4-fade v4-hero__docs" style={{ animationDelay: "1300ms" }}>
              <HeroDocuments />
            </div>
          </section>

          <section className="v4-sentence" aria-label="Who uses Stipend">
            <p className="v4-wrap" data-reveal>
              For the <em>tutor</em> with a waiting list, the <em>microschool</em> in a church hall, the <em>piano teacher</em>, the{" "}
              <em>reading specialist</em> and anyone families already pay to teach their children.
            </p>
          </section>
        </main>
      </div>

      {/* ------------------------------------------------------------ how it works */}
      <section id="how" className="v4-paper v4-sec">
        <div className="v4-wrap">
          <header className="v4-head" data-reveal>
            <p className="v4-kicker">How it works</p>
            <h2 className="v4-h2">
              Three moments. <em>No paperwork.</em>
            </h2>
          </header>

          <ol className="v4-moments">
            <li data-reveal>
              <span className="v4-numeral">i.</span>
              <h3>The family chooses scholarship.</h3>
              <p>At your checkout, families pick Pay with scholarship. No card to carry, nothing to download.</p>
              <div className="v4-art v4-art--choose" aria-hidden="true">
                <span className="v4-art__label">Payment method</span>
                <span className="v4-art__opt">Card</span>
                <span className="v4-art__opt v4-art__opt--sch">
                  <StipendMark height={12} /> ECCA scholarship <small>Northgate Fund</small>
                </span>
                <span className="v4-art__pay">Pay $1,650.00</span>
              </div>
            </li>
            <li data-reveal style={{ transitionDelay: "120ms" }}>
              <span className="v4-numeral">ii.</span>
              <h3>We confirm the award.</h3>
              <p>Stipend checks the scholarship with the family’s scholarship organization while they’re still at checkout.</p>
              <div className="v4-art v4-art--confirm" aria-hidden="true">
                <span className="v4-art__label">Okafor family</span>
                {[
                  ["Scholarship organization", "Northgate Fund"],
                  ["Award on file", "$2,400.00"],
                  ["Eligible expense", "Tutoring"],
                ].map(([k, v]) => (
                  <span key={k} className="v4-art__check">
                    <Check />
                    <span>{k}</span>
                    <b>{v}</b>
                  </span>
                ))}
              </div>
            </li>
            <li data-reveal style={{ transitionDelay: "240ms" }}>
              <span className="v4-numeral">iii.</span>
              <h3>You are paid in full.</h3>
              <p>The scholarship organization pays you directly. Every deposit arrives matched to the family and the invoice.</p>
              <div className="v4-art v4-art--deposit" aria-hidden="true">
                <span className="v4-art__label">Deposit received</span>
                <span className="v4-art__amt">+$1,650.00</span>
                <span className="v4-art__route">Northgate Fund → Kestrel Learning</span>
                <span className="v4-art__match">Matched · Invoice № 0417 · Okafor</span>
              </div>
            </li>
          </ol>
        </div>
      </section>

      {/* ------------------------------------------------------------ statement */}
      <section id="statement" className="v4-bone v4-sec">
        <div className="v4-wrap">
          <header className="v4-head" data-reveal>
            <p className="v4-kicker">The statement</p>
            <h2 className="v4-h2">
              Every scholarship dollar, <em>accounted for.</em>
            </h2>
            <p className="v4-lede v4-lede--ink">
              However many scholarship organizations your families use, you get one statement, reconciled to the cent.
            </p>
          </header>

          <article className="v4-stmt" data-reveal aria-label="Example scholarship statement">
            <header className="v4-stmt__head">
              <div>
                <StipendWordmark height={22} title="Stipend" />
                <p className="v4-stmt__title">Scholarship statement</p>
              </div>
              <dl className="v4-stmt__acct">
                <div>
                  <dt>Account</dt>
                  <dd>Kestrel Learning</dd>
                </div>
                <div>
                  <dt>Period</dt>
                  <dd>January 1–31, 2027</dd>
                </div>
              </dl>
            </header>

            <div className="v4-stmt__figs">
              <div>
                <span className="v4-doc__label">Received from scholarships</span>
                <span className="v4-stmt__fig">
                  <span data-count="48210" data-prefix="$">
                    $48,210
                  </span>
                  <small>.00</small>
                </span>
              </div>
              <div>
                <span className="v4-doc__label">Families paid with scholarship</span>
                <span className="v4-stmt__fig">
                  <span data-count="37">37</span>
                </span>
              </div>
              <div>
                <span className="v4-doc__label">Due from families</span>
                <span className="v4-stmt__fig">
                  $0<small>.00</small>
                </span>
              </div>
            </div>

            <figure className="v4-stmt__chart">
              <figcaption className="v4-doc__label">Received this month, cumulative</figcaption>
              <svg viewBox={`-60 -12 ${CHART_W + 72} ${CHART_H + 40}`} role="img" aria-label="Scholarship receipts rising through January to $48,210">
                {[0, 25000, 50000].map((v) => {
                  const y = Math.round(CHART_H - (v / 50000) * CHART_H);
                  return (
                    <g key={v} className="v4-stmt__grid">
                      <line x1="0" x2={CHART_W} y1={y} y2={y} />
                      <text x="-14" y={y + 4} textAnchor="end">
                        {v ? `$${v / 1000}k` : "$0"}
                      </text>
                    </g>
                  );
                })}
                {[
                  [0, "Jan 1"],
                  [14, "Jan 15"],
                  [30, "Jan 31"],
                ].map(([d, l]) => (
                  <text key={l} className="v4-stmt__x" x={Math.round(((d as number) / 30) * CHART_W)} y={CHART_H + 24} textAnchor={d === 0 ? "start" : d === 30 ? "end" : "middle"}>
                    {l}
                  </text>
                ))}
                <path d={`${CHART_LINE}L${CHART_W} ${CHART_H}L0 ${CHART_H}Z`} className="v4-stmt__area" />
                <path d={CHART_LINE} className="v4-stmt__line" pathLength={1} />
              </svg>
            </figure>

            <div className="v4-stmt__ledger" role="table" aria-label="Recent scholarship payments">
              <div role="row" className="v4-stmt__row v4-stmt__row--head">
                {["Date", "Family", "Scholarship organization", "For", "Amount", "Status"].map((h) => (
                  <span key={h} role="columnheader">
                    {h}
                  </span>
                ))}
              </div>
              {LEDGER.map((r, i) => (
                <div role="row" key={r[1]} className="v4-stmt__row" style={{ transitionDelay: `${300 + i * 90}ms` }}>
                  {r.map((c, j) => (
                    <span role="cell" key={j} className={j === 5 ? (c === "Settled" ? "v4-status" : "v4-status v4-status--transit") : undefined}>
                      {c}
                    </span>
                  ))}
                </div>
              ))}
            </div>

            <footer className="v4-stmt__foot">
              <span>Example statement · figures are illustrative</span>
              <Seal id="stmt" className="v4-stmt__seal" text="RECONCILED · TO THE CENT · STIPEND · " />
            </footer>
          </article>
        </div>
      </section>

      {/* ------------------------------------------------------------ belief */}
      <section className="v4-dark v4-belief">
        <div className="v4-wrap" data-reveal>
          <StipendMark height={34} className="v4-belief__mark" />
          <blockquote>
            <p>
              Congress created the scholarship.
              <br />
              <em>We make it spendable.</em>
            </p>
          </blockquote>
          <p className="v4-lede">
            From 2027, ECCA puts scholarship dollars within reach of families across the country. Stipend makes them work wherever those families already pay
            for learning: at the front desk, in the online checkout, on the invoice.
          </p>
        </div>
      </section>

      {/* ------------------------------------------------------------ who */}
      <section id="who" className="v4-paper v4-sec">
        <div className="v4-wrap">
          <header className="v4-head" data-reveal>
            <p className="v4-kicker">Who it’s for</p>
            <h2 className="v4-h2">
              If families pay you to teach, <em>scholarships can too.</em>
            </h2>
          </header>
          <ul className="v4-who">
            {WHO.map(([t, k], i) => (
              <li key={t} data-reveal style={{ transitionDelay: `${i * 70}ms` }}>
                <span className="v4-numeral">{["i", "ii", "iii", "iv", "v"][i]}.</span>
                <span className="v4-who__t">{t}</span>
                <span className="v4-who__k">{k}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ------------------------------------------------------------ questions */}
      <section id="questions" className="v4-paper v4-sec v4-sec--tight">
        <div className="v4-wrap v4-wrap--narrow">
          <header className="v4-head" data-reveal>
            <p className="v4-kicker">Questions</p>
            <h2 className="v4-h2">Asked and answered.</h2>
          </header>
          <div className="v4-faq" data-reveal>
            {FAQ.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <span className="v4-faq__plus" aria-hidden="true" />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------ cta */}
      <section className="v4-dark v4-cta">
        <Rosette bands={HERO_ROSETTE} className="v4-cta__rosette" />
        <div className="v4-wrap v4-cta__inner" data-reveal>
          <Seal id="cta" className="v4-cta__seal" />
          <h2 className="v4-h2 v4-h2--big">
            Free money, <em>at your checkout.</em>
          </h2>
          <p className="v4-lede">Join the waitlist and you’ll be set up before the first scholarships are paid in January 2027.</p>
          <Capture id="v4-email-end" tone="dark" />
          <p className="v4-fine">Free to join · for schools, tutors and learning companies</p>
        </div>
      </section>

      <footer className="v4-dark v4-foot">
        <div className="v4-wrap v4-foot__bar">
          <StipendWordmark height={20} title="Stipend" />
          <span>Free money for every family you teach.</span>
          <a href="#how">
            How it works <Arrow />
          </a>
        </div>
      </footer>
    </div>
  );
}
