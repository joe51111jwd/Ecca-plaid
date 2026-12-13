import type { Metadata } from "next";
import Link from "next/link";
import { MAIN_CONTENT_ID, WAITLIST_HREF } from "@/components/stipend/chrome";
import { StipendWordmark } from "@/components/stipend/logo";
import { EligibilityQueue, HeroDesk, LiveWall, OneButton, Reconcile } from "./live";
import "./v3.css";

export const metadata: Metadata = {
  title: { absolute: "Stipend — Free money for every family you teach" },
  robots: { index: false, follow: false },
};

const NAV = [
  { href: "#product", label: "Product" },
  { href: "#live", label: "Ledger" },
  { href: "#who", label: "Who it's for" },
];

function Arrow() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M1.5 6h8.5M7 2.5 10.5 6 7 9.5" />
    </svg>
  );
}

const FEATURES = [
  {
    id: "button",
    title: "One button in your checkout.",
    body: "Families choose Pay with scholarship in the checkout you already run. No new billing system, nothing to download, no card in the mail.",
    art: "lilies",
    demo: <OneButton />,
  },
  {
    id: "eligibility",
    title: "Eligibility, checked for you.",
    body: "We confirm each family’s ECCA scholarship with their scholarship organization while they’re still at checkout. You never chase a form.",
    art: null,
    demo: <EligibilityQueue />,
  },
  {
    id: "payouts",
    title: "The fund pays you. Every dollar matched.",
    body: "Scholarship organizations pay you directly. Each deposit is matched to the family, the purchase and the fund, so reconciling takes a glance.",
    art: "irises",
    demo: <Reconcile />,
  },
] as const;

export default function StipendV3Page() {
  return (
    <div className="v3">
      <header className="v3-nav">
        <div className="v3-wrap v3-nav__bar">
          <Link href="/stipend/v3" aria-label="Stipend home" className="v3-nav__logo">
            <StipendWordmark height={24} title="" />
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
          <div className="v3-nav__cta">
            <a href="#product" className="v3-btn v3-btn--line v3-btn--sm v3-hide-sm">
              How it works
            </a>
            <Link href={WAITLIST_HREF} className="v3-btn v3-btn--ink v3-btn--sm">
              Join the waitlist
            </Link>
          </div>
        </div>
      </header>

      <main id={MAIN_CONTENT_ID}>
        {/* ------------------------------------------------------------ hero */}
        <section className="v3-hero">
          <div className="v3-wrap v3-hero__copy">
            <p className="v3-eyebrow v3-rise" style={{ animationDelay: "0ms" }}>
              ECCA scholarships begin January 2027
            </p>
            <h1 className="v3-h1 v3-rise" style={{ animationDelay: "90ms" }}>
              Free money for every family you teach.
            </h1>
            <p className="v3-sub v3-rise" style={{ animationDelay: "180ms" }}>
              Stipend puts federal scholarships in your checkout. The family pays $0.00 and the scholarship fund pays you.
            </p>
            <div className="v3-ctas v3-rise" style={{ animationDelay: "270ms" }}>
              <Link href={WAITLIST_HREF} className="v3-btn v3-btn--ink">
                Join the waitlist
              </Link>
              <a href="#product" className="v3-btn v3-btn--soft">
                See how it works <Arrow />
              </a>
            </div>
          </div>

          <div className="v3-wrap v3-wrap--wide v3-rise" style={{ animationDelay: "380ms" }}>
            <div className="v3-canvas v3-canvas--poppies">
              <HeroDesk />
            </div>
          </div>
        </section>

        <section className="v3-strip">
          <div className="v3-wrap">
            <p>For the education businesses families already pay</p>
            <ul>
              {["Private schools", "Microschools", "Tutors", "Test prep", "Online courses", "Curriculum", "Therapies"].map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          </div>
        </section>

        {/* ------------------------------------------------------------ features */}
        <section id="product" className="v3-features">
          <div className="v3-wrap v3-wrap--wide">
            {FEATURES.map((f, i) => (
              <article key={f.id} className={`v3-feature ${i % 2 ? "v3-feature--flip" : ""}`} data-reveal>
                <div className="v3-feature__copy">
                  <span className="v3-feature__n">0{i + 1}</span>
                  <h2 className="v3-h2">{f.title}</h2>
                  <p className="v3-muted">{f.body}</p>
                  <Link href={WAITLIST_HREF} className="v3-link">
                    Join the waitlist <Arrow />
                  </Link>
                </div>
                <div className={`v3-feature__demo ${f.art ? `v3-canvas v3-canvas--${f.art}` : "v3-feature__demo--plain"}`}>{f.demo}</div>
              </article>
            ))}
          </div>
        </section>

        {/* ------------------------------------------------------------ live wall */}
        <section id="live" className="v3-live-sec">
          <div className="v3-wrap v3-center" data-reveal>
            <p className="v3-eyebrow">Ledger</p>
            <h2 className="v3-h2">Every scholarship dollar, live.</h2>
            <p className="v3-muted v3-narrow">However many scholarship organizations your families use, you see one ledger: who paid, for what, from which fund.</p>
          </div>
          <div className="v3-wrap v3-wrap--wide">
            <div className="v3-wall-frame">
              <LiveWall />
              <span className="v3-tag">Example data</span>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ who */}
        <section id="who" className="v3-who">
          <div className="v3-wrap">
            <div className="v3-center" data-reveal>
              <p className="v3-eyebrow">Who it&rsquo;s for</p>
              <h2 className="v3-h2">If families pay you for learning, scholarships can too.</h2>
            </div>
            <div className="v3-cols">
              {[
                { t: "Schools and microschools", b: "Take tuition and fees from scholarships without a second billing system.", k: "Tuition · fees · uniforms" },
                { t: "Tutors and test prep", b: "Families book a session and pay with their scholarship in the same checkout.", k: "Sessions · packages · exams" },
                { t: "Learning companies", b: "Courses, apps and curriculum, paid from a family’s scholarship instead of their pocket.", k: "Courses · apps · materials" },
              ].map((c, i) => (
                <div key={c.t} className="v3-col" data-reveal style={{ transitionDelay: `${i * 90}ms` }}>
                  <h3>{c.t}</h3>
                  <p className="v3-muted">{c.b}</p>
                  <span className="v3-eyebrow">{c.k}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ cta */}
        <section className="v3-cta">
          <div className="v3-wrap v3-wrap--wide">
            <div className="v3-canvas v3-canvas--poppies v3-canvas--cta" data-reveal>
              <div className="v3-win v3-cta__win">
                <div className="v3-win__bar">
                  <span className="v3-lights" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="v3-win__title">Stipend — Waitlist</span>
                </div>
                <div className="v3-cta__body">
                  <h2 className="v3-h2">Free money, at your checkout.</h2>
                  <p className="v3-muted">Join the waitlist and you&rsquo;ll be set up before the first scholarships are paid in 2027.</p>
                  <form className="v3-capture" action={WAITLIST_HREF} method="get">
                    <label htmlFor="v3-email" className="sr-only">
                      Work email
                    </label>
                    <input id="v3-email" name="email" type="email" placeholder="you@school.org" autoComplete="email" />
                    <button type="submit" className="v3-btn v3-btn--ink">
                      Join the waitlist
                    </button>
                  </form>
                  <small className="v3-fine">For schools, tutors and learning companies · free to join</small>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="v3-foot">
        <div className="v3-wrap v3-foot__bar">
          <StipendWordmark height={20} title="Stipend" />
          <span className="v3-muted">Free money for every family you teach.</span>
          <small className="v3-foot__credit">
            Paintings: Claude Monet, <i>Poppy Field</i> (1873) and <i>Water Lilies</i> (1906); Vincent van Gogh, <i>Irises</i> (1889). Public domain.
          </small>
        </div>
      </footer>
    </div>
  );
}
