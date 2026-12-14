"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { StipendMark } from "@/components/stipend/logo";
import { type Band, bandPaths } from "./rosette";

/*
 * The moving parts of /stipend/v4. Everything here is example data on timers; nothing is fetched or sent.
 */

const noop = () => () => {};
/** True only in the browser, after hydration: the engraving is drawn client-side so the server HTML stays small. */
const useMounted = () => useSyncExternalStore(noop, () => true, () => false);

function subscribeMotion(cb: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const useStill = () =>
  useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );

const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd2 = (n: number) => `$${cents.format(n)}`;

/** Visibility of an element, kept live so the hero only plays while it is on screen. */
function useInView<T extends Element>(threshold = 0.2) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, seen] as const;
}

/* ------------------------------------------------------------------ engraving */

/** A guilloché rosette. Each band is its own layer so it can turn slowly without repainting the others. */
export function Rosette({ bands, size = 1000, className = "" }: { bands: readonly Band[]; size?: number; className?: string }) {
  const mounted = useMounted();
  const layers = useMemo(() => (mounted ? bands.map((b) => bandPaths(b, size / 2)) : []), [mounted, bands, size]);
  return (
    <div className={`v4-rosette ${className}`} aria-hidden="true">
      {layers.map((paths, i) => (
        <svg key={i} viewBox={`0 0 ${size} ${size}`} className={`v4-rosette__band v4-rosette__band--${i}`}>
          {paths.map((d, j) => (
            <path key={j} d={d} pathLength={1} />
          ))}
        </svg>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ seal */

const SEAL_TEXT = "STIPEND · PAID BY SCHOLARSHIP · ECCA 2027 · ";

/** The Stipend seal: the st monogram inside an engraved ring, like a notary's stamp. */
export function Seal({ id, className = "", text = SEAL_TEXT }: { id: string; className?: string; text?: string }) {
  const mounted = useMounted();
  const ring = useMemo(() => (mounted ? bandPaths({ kind: "weave", r: 61, amp: 3.2, freq: 40, lines: 7 }, 100) : []), [mounted]);
  return (
    <span className={`v4-seal ${className}`} aria-hidden="true">
      <svg viewBox="0 0 200 200">
        <defs>
          <path id={`v4-arc-${id}`} d="M100 100 m-80 0 a80 80 0 1 1 160 0 a80 80 0 1 1 -160 0" />
        </defs>
        <circle cx="100" cy="100" r="96" className="v4-seal__rule" />
        <circle cx="100" cy="100" r="93" className="v4-seal__rule v4-seal__rule--thin" />
        <g className="v4-seal__text">
          <text>
            <textPath href={`#v4-arc-${id}`} textLength={2 * Math.PI * 80 - 2} lengthAdjust="spacing">
              {text}
            </textPath>
          </text>
        </g>
        <circle cx="100" cy="100" r="70" className="v4-seal__rule v4-seal__rule--thin" />
        <g className="v4-seal__ring">
          {ring.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
        <circle cx="100" cy="100" r="53" className="v4-seal__rule v4-seal__rule--thin" />
      </svg>
      <StipendMark className="v4-seal__mark" height={40} />
    </span>
  );
}

/* ------------------------------------------------------------------ rolling figures */

/** A dollar figure whose digits roll like a mechanical counter when the value changes. */
export function RollNum({ value, className = "" }: { value: number; className?: string }) {
  const s = usd2(value);
  const chars = s.split("");
  return (
    <span className={`v4-roll ${className}`}>
      <span className="sr-only">{s}</span>
      {chars.map((c, i) => {
        const key = chars.length - i;
        if (!/\d/.test(c))
          return (
            <span key={`c${key}${c}`} className="v4-roll__c" aria-hidden="true">
              {c}
            </span>
          );
        return (
          <span key={`d${key}`} className="v4-roll__d" aria-hidden="true">
            <span className="v4-roll__strip" style={{ transform: `translateY(${-Number(c) * 10}%)` }}>
              {"0123456789".split("").map((n) => (
                <span key={n}>{n}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/* ------------------------------------------------------------------ hero: three documents */

const CASES = [
  {
    family: "Okafor",
    business: "Kestrel Learning",
    invoice: "0417",
    date: "Jan 12, 2027",
    items: [
      ["Maths tutoring · 12 sessions", 1440],
      ["Workbooks and materials", 210],
    ],
    fund: "Northgate Fund",
    award: 2400,
  },
  {
    family: "Lindqvist",
    business: "Alder Music School",
    invoice: "1182",
    date: "Feb 3, 2027",
    items: [
      ["Piano lessons · spring term", 960],
      ["Recital fee", 85],
    ],
    fund: "Juniper Scholars",
    award: 1800,
  },
  {
    family: "Castillo",
    business: "Harbor Microschool",
    invoice: "0093",
    date: "Mar 1, 2027",
    items: [
      ["Tuition · March", 1200],
      ["Field science lab", 140],
    ],
    fund: "Bellweather Fund",
    award: 3000,
  },
] as const;

/** enter, scholarship applied, total rolls to zero, seal, fund remits, leave */
const PHASE_MS = [1300, 1400, 1300, 1000, 3000, 700];
const STEPS = ["Checkout", "Scholarship applied", "Paid in full", "The fund pays you"];

export function HeroDocuments() {
  const [ref, inView] = useInView<HTMLDivElement>(0.15);
  const still = useStill();
  const [n, setN] = useState(0);
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    if (still || !inView) return;
    const id = window.setTimeout(() => {
      if (phase === PHASE_MS.length - 1) {
        setN((x) => (x + 1) % CASES.length);
        setPhase(0);
      } else setPhase(phase + 1);
    }, PHASE_MS[phase]);
    return () => window.clearTimeout(id);
  }, [phase, inView, still]);

  const p = still ? 4 : phase;
  const c = CASES[n];
  const total = c.items.reduce((s, [, v]) => s + v, 0);
  const applied = p >= 1;
  const paid = p >= 2;
  const sealed = p >= 3;
  const remitted = p >= 4;
  const leaving = p === 5;
  const step = [0, 1, 2, 2, 3, 3][p];

  return (
    <div ref={ref} className="v4-docs" data-leaving={leaving || undefined}>
      <div className="v4-docs__row" key={n}>
        {/* award letter */}
        <article className="v4-doc v4-letter" aria-label={`Example award letter from ${c.fund}`}>
          <p className="v4-doc__kicker">{c.fund}</p>
          <p className="v4-letter__dear">Dear {c.family} family,</p>
          <p className="v4-letter__body">Your ECCA scholarship for the 2027 school year has been approved.</p>
          <div className="v4-letter__figures">
            <div>
              <span className="v4-doc__label">Award</span>
              <span className="v4-letter__fig">{usd2(c.award)}</span>
            </div>
            <div>
              <span className="v4-doc__label">Available</span>
              <RollNum value={paid ? c.award - total : c.award} className="v4-letter__fig" />
            </div>
          </div>
          <p className="v4-letter__sign">The {c.fund}</p>
        </article>

        {/* invoice */}
        <article className="v4-doc v4-receipt" data-paid={paid || undefined} aria-label={`Example invoice from ${c.business}`}>
          <div className="v4-receipt__paper">
            <header className="v4-receipt__head">
              <span className="v4-receipt__biz">{c.business}</span>
              <span className="v4-doc__label">Invoice № {c.invoice}</span>
            </header>
            <p className="v4-receipt__meta">
              <span>Billed to the {c.family} family</span>
              <span>{c.date}</span>
            </p>
            <ul className="v4-receipt__lines">
              {c.items.map(([label, v]) => (
                <li key={label}>
                  <span>{label}</span>
                  <span>{usd2(v)}</span>
                </li>
              ))}
              <li className="v4-receipt__aid" data-on={applied || undefined}>
                <span>
                  <StipendMark height={11} /> ECCA scholarship · {c.fund}
                </span>
                <span>−{usd2(total)}</span>
              </li>
            </ul>
            <div className="v4-receipt__total">
              <span>Due from the family</span>
              <RollNum value={paid ? 0 : total} />
            </div>
            <div className="v4-receipt__pay" data-on={applied || undefined}>
              <span className="v4-receipt__pay-label">{paid ? "Paid by scholarship" : applied ? "Paying with scholarship" : "Pay with scholarship"}</span>
            </div>
          </div>
          <Seal id="hero" className="v4-receipt__seal" />
          <span className="v4-receipt__stamp" data-on={sealed || undefined} aria-hidden="true">
            <Seal id="stamp" text="PAID IN FULL · BY SCHOLARSHIP · STIPEND · " />
          </span>
        </article>

        {/* remittance */}
        <article className="v4-doc v4-remit" data-on={remitted || undefined} aria-label="Example remittance advice">
          <p className="v4-doc__kicker">Remittance advice</p>
          <p className="v4-remit__route">
            {c.fund} <span aria-hidden="true">→</span> {c.business}
          </p>
          <p className="v4-remit__amt">{usd2(total)}</p>
          <dl className="v4-remit__rows">
            <div>
              <dt>Family</dt>
              <dd>{c.family}</dd>
            </div>
            <div>
              <dt>Invoice</dt>
              <dd>№ {c.invoice}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd className="v4-remit__status">Deposited</dd>
            </div>
          </dl>
        </article>
      </div>

      <ol className="v4-docs__steps" aria-label="What happens">
        {STEPS.map((s, i) => (
          <li key={s} data-on={i <= step || undefined} data-current={i === step || undefined}>
            <span className="v4-docs__num">{["i", "ii", "iii", "iv"][i]}.</span> {s}
          </li>
        ))}
      </ol>
      <p className="v4-docs__note">Example documents</p>
    </div>
  );
}
