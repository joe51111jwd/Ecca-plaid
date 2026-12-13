"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { StipendMark } from "@/components/stipend/logo";

/*
 * The moving parts of /stipend/v3: product windows that play like a screen recording.
 * Everything here is example data, scripted on timers; nothing is fetched or sent.
 */

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = (n: number) => `$${money.format(Math.round(n))}`;
const usd2 = (n: number) => `$${cents.format(n)}`;

/** Visibility of an element: `once` latches the first time it is seen. */
function useInView<T extends Element>(threshold = 0.3, once = true) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setSeen(true);
          if (once) io.disconnect();
        } else if (!once) setSeen(false);
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold, once]);
  return [ref, seen] as const;
}

/** Eases a number towards its target, like a counter in a motion graphic. */
function useTween(target: number, ms = 900) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    let id = 0;
    const start = performance.now();
    const a = from.current;
    const still = reduced();
    const step = (t: number) => {
      const p = still ? 1 : Math.min(1, (t - start) / ms);
      const val = a + (target - a) * (1 - Math.pow(1 - p, 3));
      from.current = val;
      setV(val);
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [target, ms]);
  return v;
}

/* ------------------------------------------------------------------ stage */

/** Lays out a fixed-size composition and scales it to fit its column, as a video would. */
export function Stage({ width, height, children, className = "" }: { width: number; height: number; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setK(Math.min(1, e.contentRect.width / width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={ref} className={`v3-stage ${className}`} style={{ height: height * k }}>
      <div className="v3-stage__inner" style={{ width, height, transform: `translateX(-50%) scale(${k})` }}>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ dot-matrix numerals */

const GLYPHS: Record<string, string[]> = {
  "0": [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "],
  "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  "2": [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"],
  "3": ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
  "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
  "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  "6": ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "],
  "7": ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
  "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
  "9": [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
  $: ["  #  ", " ####", "# #  ", " ### ", "  # #", "#### ", "  #  "],
  ",": ["  ", "  ", "  ", "  ", "  ", " #", "# "],
  ".": [" ", " ", " ", " ", " ", " ", "#"],
  ":": [" ", " ", "#", " ", " ", "#", " "],
  "+": ["     ", "  #  ", "  #  ", "#####", "  #  ", "  #  ", "     "],
  "%": ["##   ", "##  #", "   # ", "  #  ", " #   ", "#  ##", "   ##"],
  k: ["#    ", "#    ", "#  # ", "# #  ", "##   ", "# #  ", "#  # "],
  " ": ["  ", "  ", "  ", "  ", "  ", "  ", "  "],
};

/** Numbers drawn in a 5×7 dot grid, the way the dashboards in the reference reels set them. */
export function DotNum({ value, className = "" }: { value: string; className?: string }) {
  const dots: { x: number; y: number }[] = [];
  let x = 0;
  for (const ch of value) {
    const g = GLYPHS[ch] ?? GLYPHS[" "];
    g.forEach((row, y) => [...row].forEach((c, cx) => c === "#" && dots.push({ x: x + cx, y })));
    x += g[0].length + 1;
  }
  const w = Math.max(1, x - 1);
  return (
    <svg className={`v3-dot ${className}`} viewBox={`0 0 ${w} 7`} style={{ width: `${(w / 7) * 1}em` }} role="img" aria-label={value}>
      {dots.map((d, i) => (
        <circle key={i} cx={d.x + 0.5} cy={d.y + 0.5} r={0.4} />
      ))}
    </svg>
  );
}

/* ------------------------------------------------------------------ small parts */

function Lights() {
  return (
    <span className="v3-lights" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export function Win({ title, children, className = "", url }: { title?: string; children: ReactNode; className?: string; url?: string }) {
  return (
    <div className={`v3-win ${className}`}>
      <div className="v3-win__bar">
        <Lights />
        {url ? (
          <span className="v3-win__url">
            <svg width="9" height="11" viewBox="0 0 9 11" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
              <rect x="0.6" y="4.6" width="7.8" height="5.8" rx="1.4" />
              <path d="M2.3 4.6V3.2a2.2 2.2 0 0 1 4.4 0v1.4" />
            </svg>
            {url}
          </span>
        ) : (
          <span className="v3-win__title">{title}</span>
        )}
      </div>
      {children}
    </div>
  );
}

function Spin() {
  return <span className="v3-spin" aria-hidden="true" />;
}

function Tick() {
  return (
    <svg className="v3-tick" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="6.2" />
      <path d="M4.3 7.2 6.2 9 9.8 5.2" />
    </svg>
  );
}

/* ------------------------------------------------------------------ hero desk */

type Line = { name: string; note: string; amount: number };
type Family = { name: string; initials: string; fund: string; purchase: string; lines: Line[] };

const FAMILIES: Family[] = [
  { name: "Okafor", initials: "MO", fund: "Northgate", purchase: "Algebra I + tutoring", lines: [{ name: "Algebra I", note: "Full year · grade 8", amount: 1200 }, { name: "Live tutoring", note: "10 hours", amount: 450 }] },
  { name: "Lindqvist", initials: "EL", fund: "Harbor", purchase: "Reading program", lines: [{ name: "Reading program", note: "Spring term · grade 3", amount: 780 }, { name: "Workbooks", note: "3 titles", amount: 96 }] },
  { name: "Castillo", initials: "AC", fund: "Cedar", purchase: "Geometry + lab kit", lines: [{ name: "Geometry", note: "Full year · grade 10", amount: 1200 }, { name: "Lab kit", note: "Ships in 2 days", amount: 185 }] },
];

const total = (f: Family) => f.lines.reduce((s, l) => s + l.amount, 0);

type Payout = { id: number; family: string; purchase: string; fund: string; amount: number; status: "Paid" | "Scheduled" };

const SEED: Payout[] = [
  { id: -1, family: "Haddad", purchase: "Tutoring, 8 h", fund: "Northgate", amount: 360, status: "Paid" },
  { id: -2, family: "Nguyen", purchase: "Spring tuition", fund: "Harbor", amount: 4800, status: "Paid" },
  { id: -3, family: "Brennan", purchase: "Coding course", fund: "Cedar", amount: 640, status: "Paid" },
  { id: -4, family: "Petrov", purchase: "Chemistry", fund: "Northgate", amount: 1200, status: "Paid" },
];

const WEEKS = [9.2, 11.4, 10.1, 13.5, 12.2, 14.8, 15.6, 17.1];
const FORECAST = [21.5, 23, 24.5];
const PHASE_MS = [1500, 1700, 1500, 3000, 450];

/** The hero: Stipend's dashboard and a business's checkout, playing one loop together. */
export function HeroDesk() {
  const [n, setN] = useState(0);
  const [phase, setPhase] = useState(0);
  const [paid, setPaid] = useState<Payout[]>(SEED);
  const [month, setMonth] = useState(18420);
  const [ref, visible] = useInView<HTMLDivElement>(0.15, false);
  const fam = FAMILIES[n % FAMILIES.length];

  useEffect(() => {
    if (!visible) return;
    const pay = () => {
      setPaid((p) => [{ id: n, family: fam.name, purchase: fam.purchase, fund: fam.fund, amount: total(fam), status: "Scheduled" as const }, ...p.map((x) => ({ ...x, status: "Paid" as const }))].slice(0, 4));
      setMonth((m) => m + total(fam));
    };
    if (reduced()) {
      if (phase === 3) return;
      const t = setTimeout(() => {
        pay();
        setPhase(3);
      }, 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      if (phase === 2) pay();
      if (phase === 4) {
        setN((x) => x + 1);
        setPhase(0);
      } else setPhase(phase + 1);
    }, PHASE_MS[phase]);
    return () => clearTimeout(t);
  }, [phase, visible, n, fam]);

  const shownMonth = useTween(month, 1100);
  const week = (WEEKS[WEEKS.length - 1] * 1000 + (month - 18420)) / 1000;
  const max = 26;
  const inProgress = phase < 3 ? [{ who: fam.name, what: ["At checkout", "Checking eligibility", "Applying scholarship"][phase] }] : [];

  return (
    <div ref={ref} className="v3-hero-desk" data-phase={phase}>
      <Stage width={1180} height={700} className="v3-only-wide">
        <div className="v3-desk">
          <Win title="Stipend — Kestrel Learning" className="v3-desk__app">
            <div className="v3-app">
              <aside className="v3-side">
                <div className="v3-side__org">
                  <span className="v3-org">K</span>
                  <span>
                    <strong>Kestrel Learning</strong>
                    <small>Stipend · business</small>
                  </span>
                </div>
                <nav className="v3-side__nav" aria-hidden="true">
                  <span className="is-on">Overview</span>
                  <span>Families</span>
                  <span>Payouts</span>
                  <span>Funds</span>
                </nav>
                <p className="v3-side__h">In progress {inProgress.length + 1}</p>
                {inProgress.map((r) => (
                  <div key={`${r.who}-${n}`} className="v3-side__row is-live">
                    <Spin />
                    <span>
                      <strong>{r.who} family</strong>
                      <small>{r.what}</small>
                    </span>
                  </div>
                ))}
                <div className="v3-side__row">
                  <Spin />
                  <span>
                    <strong>Haddad family</strong>
                    <small>Verifying with Cedar Fund</small>
                  </span>
                </div>
                <p className="v3-side__h">Paid today {paid.length + 9}</p>
                {paid.slice(0, 3).map((p) => (
                  <div key={p.id} className="v3-side__row v3-side__row--done">
                    <Tick />
                    <span>
                      <strong>{p.family} family</strong>
                      <small>
                        <em>+{usd(p.amount)}</em> · {p.fund} Fund
                      </small>
                    </span>
                  </div>
                ))}
              </aside>

              <section className="v3-main">
                <header className="v3-main__head">
                  <div>
                    <small>Friday, January 15</small>
                    <h3>Overview</h3>
                  </div>
                  <span className="v3-seg" aria-hidden="true">
                    <i>1W</i>
                    <i className="is-on">1M</i>
                    <i>1Y</i>
                  </span>
                  <span className="v3-btn-ink">Export</span>
                </header>

                <div className="v3-cards">
                  <div className="v3-card v3-card--art">
                    <small>Paid by scholarship · January</small>
                    <DotNum value={usd(shownMonth)} className="v3-card__big" />
                    <span className="v3-card__bar">
                      <i style={{ width: `${Math.min(100, (shownMonth / 32000) * 100)}%` }} />
                    </span>
                  </div>
                  <div className="v3-card">
                    <small>Families paying by scholarship</small>
                    <strong className="v3-card__num">{64 + paid.filter((p) => p.id >= 0).length}</strong>
                    <span className="v3-dots-row" aria-hidden="true">
                      {Array.from({ length: 22 }, (_, i) => (
                        <i key={i} className={i < 15 + (paid.filter((p) => p.id >= 0).length % 7) ? "is-on" : ""} />
                      ))}
                    </span>
                  </div>
                  <div className="v3-card">
                    <small>Next payout · Northgate Fund</small>
                    <strong className="v3-card__num">$3,240</strong>
                    <small className="v3-card__sub">Arrives Monday · ACH</small>
                  </div>
                </div>

                <div className="v3-chart">
                  <div className="v3-chart__head">
                    <span>
                      <strong>Scholarship revenue</strong>
                      <small>Weekly, paid by the fund</small>
                    </span>
                    <span className="v3-legend">
                      <i className="a" /> Paid <i className="b" /> This week <i className="c" /> Expected
                    </span>
                  </div>
                  <div className="v3-bars">
                    {WEEKS.slice(0, -1).map((h, i) => (
                      <span key={i} className="v3-bar" style={{ height: `${(h / max) * 100}%` }} />
                    ))}
                    <span className="v3-bar v3-bar--now" style={{ height: `${(week / max) * 100}%` }}>
                      <b className="v3-bar__tip">${week.toFixed(1)}k</b>
                    </span>
                    {FORECAST.map((h, i) => (
                      <span key={i} className="v3-bar v3-bar--next" style={{ height: `${(h / max) * 100}%` }} />
                    ))}
                  </div>
                </div>

                <div className="v3-rows">
                  {paid.map((p) => (
                    <div key={p.id} className="v3-rows__r">
                      <span className="v3-av">{p.family.slice(0, 1)}</span>
                      <span className="v3-rows__who">{p.family} family</span>
                      <span className="v3-rows__what">{p.purchase}</span>
                      <span className="v3-rows__fund">{p.fund} Fund</span>
                      <span className="v3-rows__amt">{usd2(p.amount)}</span>
                      <span className={`v3-pill ${p.status === "Paid" ? "" : "v3-pill--hot"}`}>{p.status}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
            <div className="v3-toast" aria-hidden="true">
              <Tick /> {fam.fund} Fund is paying you {usd2(total(fam))}
            </div>
          </Win>

          <Checkout fam={fam} phase={phase} className="v3-desk__checkout" />
        </div>
      </Stage>

      <div className="v3-only-narrow">
        <Checkout fam={fam} phase={phase} />
      </div>
    </div>
  );
}

function Checkout({ fam, phase, className = "" }: { fam: Family; phase: number; className?: string }) {
  const sum = total(fam);
  return (
    <Win url="kestrellearning.com/checkout" className={`v3-checkout ${className}`}>
      <div className="v3-co">
        <div className="v3-co__top">
          <span className="v3-co__brand">
            <span className="v3-org v3-org--sm">K</span> Kestrel Learning
          </span>
          <span className="v3-co__for">
            {fam.name} family · <span className="v3-av v3-av--sm">{fam.initials}</span>
          </span>
        </div>
        {fam.lines.map((l) => (
          <div key={l.name} className="v3-co__line">
            <span>
              {l.name}
              <small>{l.note}</small>
            </span>
            <span>{usd2(l.amount)}</span>
          </div>
        ))}
        <div className={`v3-co__grant ${phase >= 2 ? "is-on" : ""}`}>
          <div>
            <span>
              ECCA scholarship
              <small>{fam.fund} Fund · approved</small>
            </span>
            <span>−{usd2(sum)}</span>
          </div>
        </div>
        <div className="v3-co__total">
          <span>Due today</span>
          <span className={`v3-swap ${phase >= 2 ? "is-on" : ""}`}>
            <span>{usd2(sum)}</span>
            <span>$0.00</span>
          </span>
        </div>
        <div className={`v3-pay v3-pay--${Math.min(phase, 3)}`}>
          <span className="v3-pay__s v3-pay__s0">
            <StipendMark height={14} /> Pay with scholarship
          </span>
          <span className="v3-pay__s v3-pay__s1">
            <Spin /> Checking eligibility
          </span>
          <span className="v3-pay__s v3-pay__s2">
            <Spin /> Applying scholarship
          </span>
          <span className="v3-pay__s v3-pay__s3">
            <Tick /> Paid by scholarship
          </span>
          <svg className="v3-cursor" width="20" height="20" viewBox="0 0 22 22" aria-hidden="true">
            <path d="M3 2 18 10.5 11 12 8 19z" fill="#1c1b17" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
          </svg>
        </div>
        <p className="v3-co__fine">The family pays nothing. The scholarship fund pays Kestrel Learning.</p>
      </div>
    </Win>
  );
}

/* ------------------------------------------------------------------ feature 1: one button */

type Tok = [cls: string, text: string];
const CODE: Tok[][] = [
  [["c", "<!-- your checkout page -->"]],
  [["t", "<script "], ["a", "src"], ["p", "="], ["s", '"stipend.js"'], ["a", " defer"], ["t", "></script>"]],
  [],
  [["t", "<stipend-button"]],
  [["a", "  amount"], ["p", "="], ["s", '"1650.00"']],
  [["a", "  for"], ["p", "="], ["s", '"Algebra I + tutoring"'], ["t", ">"]],
  [["t", "</stipend-button>"]],
];
const CODE_LEN = CODE.reduce((s, l) => s + l.reduce((a, [, t]) => a + t.length, 0) + 1, 0);

/** The code as typed so far: each line's visible tokens, and whether the caret sits on it. */
function sliceCode(typed: number) {
  let left = typed;
  return CODE.map((line) => {
    const toks: Tok[] = [];
    for (const [cls, text] of line) {
      if (left <= 0) break;
      const part = text.slice(0, left);
      left -= part.length;
      toks.push([cls, part]);
    }
    left -= 1;
    return { toks, caret: left === -1 };
  });
}

/** A code window types the embed while the checkout behind it grows the button. */
export function OneButton() {
  const [ref, seen] = useInView<HTMLDivElement>(0.45);
  const [typed, setTyped] = useState(0);
  useEffect(() => {
    if (!seen) return;
    if (reduced()) {
      const t = setTimeout(() => setTyped(CODE_LEN), 0);
      return () => clearTimeout(t);
    }
    let i = 0;
    const id = setInterval(() => {
      i += 2;
      setTyped(Math.min(i, CODE_LEN));
      if (i >= CODE_LEN) clearInterval(id);
    }, 22);
    return () => clearInterval(id);
  }, [seen]);

  const done = typed >= CODE_LEN;
  const lines = sliceCode(typed);

  return (
    <div ref={ref}>
      <Stage width={640} height={440}>
        <div className="v3-comp">
          <Win url="kestrellearning.com/checkout" className="v3-comp__back">
            <div className="v3-mini">
              <span className="v3-mini__h">Checkout</span>
              <span className="v3-skel" style={{ width: "70%" }} />
              <span className="v3-skel" style={{ width: "48%" }} />
              <div className="v3-mini__row">
                <span>Due today</span>
                <strong>$1,650.00</strong>
              </div>
              <span className="v3-mini__card">Pay by card</span>
              <span className={`v3-mini__btn ${done ? "is-on" : ""}`}>
                <StipendMark height={13} /> Pay with scholarship
              </span>
            </div>
          </Win>
          <Win title="checkout.html" className="v3-comp__code">
            <pre className="v3-code" aria-label="Example embed code">
              {lines.map((line, li) => (
                <span key={li} className="v3-code__l">
                  <i>{li + 1}</i>
                  {line.toks.map(([cls, text], ti) => (
                    <span key={ti} className={`k-${cls}`}>
                      {text}
                    </span>
                  ))}
                  {line.caret && !done ? <b className="v3-caret" /> : null}
                  {"\n"}
                </span>
              ))}
            </pre>
          </Win>
        </div>
      </Stage>
    </div>
  );
}

/* ------------------------------------------------------------------ feature 2: eligibility queue */

const QUEUE = [
  { who: "Okafor family", note: "2 students · grade 8, 10", fund: "Northgate Fund", amt: "$4,000", secs: "9s" },
  { who: "Lindqvist family", note: "1 student · grade 3", fund: "Harbor Fund", amt: "$2,500", secs: "12s" },
  { who: "Castillo family", note: "3 students · grade 2, 5, 10", fund: "Cedar Fund", amt: "$6,000", secs: "8s" },
  { who: "Haddad family", note: "1 student · grade 6", fund: "Northgate Fund", amt: "$1,800", secs: "14s" },
  { who: "Nguyen family", note: "2 students · grade 4, 7", fund: "Harbor Fund", amt: "$3,200", secs: "10s" },
];

/** Families checked one after another, like agents finishing in a queue. */
export function EligibilityQueue() {
  const [ref, visible] = useInView<HTMLDivElement>(0.4, false);
  const [tick, setTick] = useState(0);
  const loop = QUEUE.length * 2 + 6;
  useEffect(() => {
    if (!visible) return;
    if (reduced()) {
      const t = setTimeout(() => setTick(loop - 1), 0);
      return () => clearTimeout(t);
    }
    const id = setInterval(() => setTick((t) => (t + 1) % loop), 650);
    return () => clearInterval(id);
  }, [visible, loop]);

  const state = (i: number) => (tick >= 2 * i + 3 ? "done" : tick >= 2 * i + 1 ? "live" : "wait");
  const counts = QUEUE.reduce((c, _, i) => ({ ...c, [state(i)]: c[state(i)] + 1 }), { done: 0, live: 0, wait: 0 } as Record<string, number>);

  return (
    <div ref={ref}>
      <Stage width={640} height={440}>
        <div className="v3-comp">
          <Win title="Stipend — Eligibility" className="v3-comp__solo">
            <div className="v3-queue">
              <div className="v3-queue__head">
                <strong>Today</strong>
                <span>
                  <em>{counts.done} eligible</em> · {counts.live} checking · {counts.wait} waiting
                </span>
              </div>
              {QUEUE.map((q, i) => {
                const s = state(i);
                return (
                  <div key={q.who} className={`v3-queue__r is-${s}`}>
                    <span className="v3-queue__icon">{s === "done" ? <Tick /> : s === "live" ? <Spin /> : <i className="v3-queue__dot" />}</span>
                    <span className="v3-queue__who">
                      <strong>{q.who}</strong>
                      <small>{s === "live" ? `Checking with ${q.fund}…` : q.note}</small>
                    </span>
                    <span className="v3-queue__res">
                      {s === "done" ? (
                        <>
                          <strong>Up to {q.amt}</strong>
                          <small>
                            {q.fund} · {q.secs}
                          </small>
                        </>
                      ) : s === "live" ? (
                        <small>Checking</small>
                      ) : (
                        <small>Waiting at checkout</small>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </Win>
        </div>
      </Stage>
    </div>
  );
}

/* ------------------------------------------------------------------ feature 3: reconciled payouts */

const DEPOSITS = [
  {
    fund: "Northgate Fund",
    date: "Jan 12",
    amount: "$5,610.00",
    rows: [
      ["Okafor family", "Algebra I + tutoring", "$1,650.00"],
      ["Petrov family", "Chemistry", "$1,200.00"],
      ["Haddad family", "Tutoring, 8 h", "$360.00"],
      ["Mbeki family", "Spring tuition", "$2,400.00"],
    ],
  },
  {
    fund: "Harbor Fund",
    date: "Jan 11",
    amount: "$5,676.00",
    rows: [
      ["Nguyen family", "Spring tuition", "$4,800.00"],
      ["Lindqvist family", "Reading program", "$876.00"],
    ],
  },
];

/** Each deposit from a fund, matched line by line to the families it paid for. */
export function Reconcile() {
  const [ref, seen] = useInView<HTMLDivElement>(0.45);
  return (
    <div ref={ref} className={seen ? "is-in" : ""}>
      <Stage width={640} height={440}>
        <div className="v3-comp">
          <Win title="Stipend — Payouts" className="v3-comp__solo">
            <div className="v3-rec">
              {DEPOSITS.map((d, di) => (
                <div key={d.fund} className="v3-rec__dep">
                  <div className="v3-rec__head">
                    <span className="v3-rec__fund">{d.fund.slice(0, 1)}</span>
                    <span>
                      <strong>{d.fund}</strong>
                      <small>Deposit · {d.date} · ACH</small>
                    </span>
                    <strong className="v3-rec__amt">{d.amount}</strong>
                    <span className="v3-pill">Matched</span>
                  </div>
                  {d.rows.map(([who, what, amt], ri) => (
                    <div key={who} className="v3-rec__r" style={{ transitionDelay: `${(di * 4 + ri) * 160 + 200}ms` }}>
                      <Tick />
                      <span>{who}</span>
                      <span>{what}</span>
                      <span>{amt}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Win>
        </div>
      </Stage>
    </div>
  );
}

/* ------------------------------------------------------------------ the widget wall */

const FEED = [
  ["Okafor family", "Algebra I + tutoring", 1650],
  ["Lindqvist family", "Reading program", 876],
  ["Castillo family", "Geometry + lab kit", 1385],
  ["Haddad family", "Tutoring, 8 h", 360],
  ["Nguyen family", "Spring tuition", 4800],
  ["Petrov family", "Chemistry", 1200],
] as const;

// Rounded so the server and the browser draw identical coordinates.
const RING = Array.from({ length: 40 }, (_, i) => {
  const a = (i / 40) * Math.PI * 2 - Math.PI / 2;
  return [Math.round((40 + Math.cos(a) * 32) * 100) / 100, Math.round((40 + Math.sin(a) * 32) * 100) / 100] as const;
});

/** A wall of live widgets; the camera starts pushed in on one and pulls back as you scroll. */
export function LiveWall() {
  const wrap = useRef<HTMLDivElement>(null);
  const [ref, visible] = useInView<HTMLDivElement>(0.2, false);
  const [t, setT] = useState(0);

  useEffect(() => {
    if (!visible || reduced()) return;
    const id = setInterval(() => setT((x) => x + 1), 2400);
    return () => clearInterval(id);
  }, [visible]);

  useEffect(() => {
    const el = wrap.current;
    if (!el || reduced()) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight;
        const p = Math.max(0, Math.min(1, (vh - r.top) / (vh * 0.95)));
        el.style.setProperty("--p", p.toFixed(3));
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  const today = 12480 + FEED.slice(0, t % (FEED.length + 1)).reduce((s, f) => s + f[2], 0) + Math.floor(t / (FEED.length + 1)) * 2000;
  const shown = useTween(today, 900);
  const checks = 34 + (t % 7);
  const mins = 5 - (t % 5);
  const feed = Array.from({ length: 2 }, (_, i) => FEED[(t + FEED.length * 4 - i) % FEED.length]);

  return (
    <div ref={ref}>
      <div ref={wrap} className="v3-wall-cam">
        <Stage width={1120} height={620}>
          <div className="v3-wall">
            <div className="v3-w v3-w--2 v3-w--hero">
              <span className="v3-w__label">
                <i className="v3-live" /> Paid by scholarship today
              </span>
              <DotNum value={usd(shown)} className="v3-w__dot" />
              <span className="v3-w__track" aria-hidden="true">
                {Array.from({ length: 48 }, (_, i) => (
                  <i key={i} className={i < Math.min(48, Math.round((shown / 26000) * 48)) ? "is-on" : ""} />
                ))}
              </span>
              <small>Kestrel Learning · 4 funds · all matched</small>
            </div>

            <div className="v3-w">
              <span className="v3-w__label">Eligibility checks</span>
              <span className="v3-ring">
                <svg viewBox="0 0 80 80" aria-hidden="true">
                  {RING.map(([cx, cy], i) => (
                    <circle key={i} cx={cx} cy={cy} r={1.9} className={i < checks ? "is-on" : ""} />
                  ))}
                </svg>
                <strong>{checks}</strong>
              </span>
              <small>of 40 today · 0 declined</small>
            </div>

            <div className="v3-w v3-w--ink">
              <span className="v3-w__label">Auto-payouts</span>
              <strong className="v3-w__big">On</strong>
              <span className="v3-toggle is-on" aria-hidden="true">
                <i />
              </span>
              <small>Funds pay you as soon as a family checks out</small>
            </div>

            <div className="v3-w">
              <span className="v3-w__label">Families</span>
              <strong className="v3-w__big">{64 + (t % 9)}</strong>
              <span className="v3-week" aria-hidden="true">
                {[5, 7, 6, 9, 8, 4, 3].map((h, i) => (
                  <span key={i}>
                    {Array.from({ length: 9 }, (_, j) => (
                      <i key={j} className={j < h + (i === (t % 7) ? 1 : 0) ? "is-on" : ""} />
                    ))}
                    <b>{"MTWTFSS"[i]}</b>
                  </span>
                ))}
              </span>
            </div>

            <div className="v3-w v3-w--2 v3-w--feed">
              <span className="v3-w__label">Just now</span>
              <div className="v3-feed">
                {feed.map(([who, what, amt], i) => (
                  <div key={`${t}-${i}`} className={`v3-feed__r ${i === 0 ? "is-new" : ""}`}>
                    <span className="v3-feed__icon">
                      <StipendMark height={12} />
                    </span>
                    <span>
                      <strong>{who} paid by scholarship</strong>
                      <small>{what}</small>
                    </span>
                    <span className="v3-feed__amt">+{usd2(amt)}</span>
                    <small className="v3-feed__when">{i === 0 ? "now" : `${i * 3}m`}</small>
                  </div>
                ))}
              </div>
            </div>

            <div className="v3-w">
              <span className="v3-w__label">Next payout</span>
              <strong className="v3-w__big">
                {mins} <small>min</small>
              </strong>
              <span className="v3-route" aria-hidden="true">
                <i className="is-on" />
                <i className="is-on" />
                <i className={mins <= 3 ? "is-on" : ""} />
                <i className={mins <= 2 ? "is-on" : ""} />
                <i className={mins <= 1 ? "is-on" : ""} />
              </span>
              <small>Harbor Fund → your bank</small>
            </div>

            <div className="v3-w">
              <span className="v3-w__label">Funds connected</span>
              <span className="v3-funds" aria-hidden="true">
                <i>N</i>
                <i>H</i>
                <i>C</i>
                <i>S</i>
              </span>
              <strong className="v3-w__big">4</strong>
            </div>

            <div className="v3-w v3-w--2">
              <span className="v3-w__label">What scholarships paid for</span>
              {[
                ["Tuition", 58],
                ["Tutoring", 24],
                ["Curriculum", 12],
                ["Tests & fees", 6],
              ].map(([k, v]) => (
                <div key={k} className="v3-split">
                  <span>{k}</span>
                  <span className="v3-split__bar">
                    <i style={{ width: `${v}%` }} />
                  </span>
                  <span>{v}%</span>
                </div>
              ))}
            </div>

            <div className="v3-w">
              <span className="v3-w__label">Okafor family</span>
              <strong className="v3-w__big">$2,350</strong>
              <span className="v3-card__bar">
                <i style={{ width: "41%" }} />
              </span>
              <small>Scholarship left this year</small>
            </div>
          </div>
        </Stage>
      </div>
    </div>
  );
}
