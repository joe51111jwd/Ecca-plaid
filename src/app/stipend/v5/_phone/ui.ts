import { UI } from "./timeline";

/**
 * Moves the phone screen (ScreenUI's markup) to its state at UI time t. A pure function of t: no timers, no
 * transitions, so scrubbing backwards and forwards always lands on the same picture.
 */

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const prog = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const eOutCubic = (u: number) => 1 - Math.pow(1 - u, 3);
const eOutQuart = (u: number) => 1 - Math.pow(1 - u, 4);
const eInOutCubic = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const eInOutSine = (u: number) => -(Math.cos(Math.PI * u) - 1) / 2;
const eOutBack = (u: number, s = 1.6) => 1 + (s + 1) * Math.pow(u - 1, 3) + s * Math.pow(u - 1, 2);

/** A damped spring from 0 to 1 (overshoots), settled exactly by `settle` seconds. */
export function spring(tau: number, w = 12, z = 0.74, settle = 0.7) {
  if (tau <= 0) return 0;
  const wd = w * Math.sqrt(1 - z * z);
  const v = 1 - Math.exp(-z * w * tau) * (Math.cos(wd * tau) + ((z * w) / wd) * Math.sin(wd * tau));
  return lerp(v, 1, prog(tau, settle * 0.7, settle));
}

/**
 * How far a button is pushed in at time t: 0 at rest, 1 all the way down. It goes down over [down, bottom], holds,
 * and from `release` springs back past rest (negative: the button pops up bigger) before settling.
 */
export function press(t: number, p: { down: number; bottom: number; release: number }, ease = eOutCubic) {
  if (t < p.down) return 0;
  if (t < p.release) return ease(prog(t, p.down, p.bottom));
  return 1 - spring(t - p.release, 16, 0.42, 0.9);
}

export function money(v: number) {
  const c = Math.round(Math.abs(v) * 100);
  const d = Math.floor(c / 100);
  const cents = c % 100;
  return `${v < 0 ? "−" : ""}$${String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(cents).padStart(2, "0")}`;
}

/* The amount counts down in a few readable steps (as iOS numeric text does): each changed digit rolls out as the
   new one drops in, then holds crisp. Leading digits and the comma fold away below 1,000 / 100 / 10. */
const AMT0 = 1440;
const STEPS: readonly (readonly [number, number])[] = [
  [UI.count, 1086.4],
  [UI.count + 0.2, 418.9],
  [UI.count + 0.4, 0],
];
const STEP_DUR = (i: number) => (i === STEPS.length - 1 ? 0.12 : 0.08);
const CENTS_PLACE = [100000, 10000, 1000, 100, 10, 1];
const digitOf = (v: number, k: number) => Math.floor(Math.round(v * 100) / CENTS_PLACE[k]) % 10;
const sigOf = (v: number, k: number) => k > 2 || v >= [1000, 100, 10][k];

function stepFor(t: number, k = 0) {
  const s = 0.005 * k;
  let i = -1;
  for (let j = 0; j < STEPS.length; j++) if (t >= STEPS[j][0] + s) i = j;
  if (i < 0) return { from: AMT0, to: AMT0, u: 1, i };
  const from = i === 0 ? AMT0 : STEPS[i - 1][1];
  return { from, to: STEPS[i][1], i, u: prog(t, STEPS[i][0] + s, STEPS[i][0] + s + STEP_DUR(i)) };
}

function shownValue(t: number) {
  let v = AMT0;
  STEPS.forEach(([t0, val], i) => {
    if (t >= t0 + STEP_DUR(i) * 0.35) v = val;
  });
  return v;
}

type El = HTMLElement | SVGElement;
type SheetEls = {
  root: HTMLElement;
  search: HTMLElement;
  found: HTMLElement;
  scan: HTMLElement;
  bal: HTMLElement;
  rows: HTMLElement[];
  btn: HTMLElement;
  btnBg: HTMLElement;
  labConfirm: HTMLElement;
  labPaid: HTMLElement | null;
  labDone: HTMLElement | null;
  labelPay: HTMLElement;
  labelLeft: HTMLElement;
  amount: HTMLElement;
  slots: { el: HTMLElement; k: number; a: HTMLElement; b: HTMLElement }[];
  comma: HTMLElement;
  fade: [El, number, boolean][];
};

export type ScreenController = { render: (t: number) => void; measure: () => void };

/** Binds to a rendered ScreenUI and returns its renderer. Writes only what changed since the last call. */
export function bindScreen(ui: HTMLElement): ScreenController {
  const q = <T extends Element = HTMLElement>(s: string, r: ParentNode = ui) => r.querySelector(s) as T;
  const qa = (s: string, r: ParentNode = ui) => Array.from(r.querySelectorAll<HTMLElement>(s));

  const pay = q("[data-pay]");
  const page = q(".ps-page");
  const dim = q("[data-dim]");
  const layerA = q('[data-layer="a"]');
  const layerB = q('[data-layer="b"]');
  const sheet = (root: HTMLElement): SheetEls => ({
    root,
    search: q(".ps-f-search", root),
    found: q(".ps-f-found", root),
    scan: q(".ps-f-scan", root),
    bal: q("[data-bal]", root),
    rows: [0, 1, 2, 3].map((i) => q(`[data-b="${i}"]`, root)),
    btn: q("[data-btn]", root),
    btnBg: q(".ps-btn-bg", root),
    labConfirm: q('[data-lab="confirm"]', root),
    labPaid: root.querySelector<HTMLElement>('[data-lab="paid"]'),
    labDone: root.querySelector<HTMLElement>('[data-lab="done"]'),
    labelPay: q('[data-l="pay"]', root),
    labelLeft: q('[data-l="left"]', root),
    amount: q(".ps-amount", root),
    slots: qa(".ps-slot", root).map((el) => ({
      el,
      k: Number(el.dataset.s),
      a: q('[data-d="a"]', el),
      b: q('[data-d="b"]', el),
    })),
    comma: q('[data-c="comma"]', root),
    fade: [],
  });
  const A = sheet(q('[data-sheet="a"]'));
  const B = sheet(q('[data-sheet="b"]'));
  B.fade = (
    [
      [".ps-fund", 1, true],
      [".ps-item", 1, true],
      [".ps-fine", 1, true],
      [".ps-close", 1, false],
      [".ps-grab", 0.32, false],
    ] as const
  ).map(([s, base, lift]) => [q(s, B.root), base, lift]);
  const check = q<SVGSVGElement>(".ps-p-check", B.root);
  const checkPath = q<SVGPathElement>(".ps-p-check path", B.root);
  const paidCopy = ([".ps-p-head", ".ps-p-sub", ".ps-p-rec", ".ps-p-biz"] as const).map((s, i) => ({
    el: q(s, B.root),
    at: UI.paid + 0.1 * i,
  }));

  // Only touch the DOM when a value changes: most frames change a handful of properties.
  const cache = new Map<El, Map<string, string>>();
  const set = (el: El | null, prop: string, value: string) => {
    if (!el) return;
    let m = cache.get(el);
    if (!m) cache.set(el, (m = new Map()));
    if (m.get(prop) === value) return;
    m.set(prop, value);
    el.style.setProperty(prop, value);
  };
  const op = (el: El | null, v: number) => set(el, "opacity", clamp(v).toFixed(3));
  const tf = (el: El | null, v: string) => set(el, "transform", v);
  const text = new Map<El, string>();
  const setText = (el: HTMLElement, s: string) => {
    if (text.get(el) === s) return;
    text.set(el, s);
    el.textContent = s;
  };

  // Digit widths of the amount's face (measured once the font is in).
  let DW = Array(10).fill(0.62) as number[];
  let COMMA = 0.27;
  // Measured on a canvas, so neither the screen's zoom nor its 3D transform (nor it being hidden) gets in the way.
  const measure = () => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    ctx.font = `900 100px ${getComputedStyle(ui).fontFamily}`;
    ctx.letterSpacing = "-2px";
    const em = (s: string) => ctx.measureText(s).width / 1000;
    DW = DW.map((_, d) => em(String(d).repeat(10)));
    COMMA = em(",".repeat(10));
    cache.clear();
    text.clear();
  };

  const render = (tIn: number) => {
    const t = Math.max(0, tIn);

    /* "Pay with scholarship": down hard, held, springs back up past rest. */
    const p1 = press(t, UI.pay);
    const down1 = Math.max(0, p1);
    tf(pay, `translate3d(0, ${(9 * down1).toFixed(2)}px, 0) scale(${(1 - 0.13 * p1).toFixed(4)})`);
    set(
      pay,
      "box-shadow",
      `0 ${(14 * (1 - down1)).toFixed(2)}px ${(28 * (1 - down1)).toFixed(2)}px -10px color-mix(in oklab, var(--ps-blue) ${(70 * (1 - down1)).toFixed(1)}%, transparent), 0 ${(4 * (1 - down1)).toFixed(2)}px 0 0 color-mix(in oklab, var(--ps-blue), #000 28%)`,
    );
    set(pay, "background", `color-mix(in oklab, var(--ps-blue), #000 ${(26 * down1).toFixed(1)}%)`);
    // The page around it takes the hit too: a small thud toward the button.
    tf(page, `scale(${(1 - 0.018 * p1).toFixed(4)})`);

    /* The Stipend sheet springs up over the dimmed page. */
    const sp = spring(t - UI.sheet);
    const sheetY = (1 - sp) * 800;
    tf(A.root, `translate3d(0, ${sheetY.toFixed(2)}px, 0)`);
    tf(B.root, `translate3d(0, ${sheetY.toFixed(2)}px, 0)`);
    op(dim, 0.42 * eOutCubic(prog(t, UI.sheet, UI.sheet + 0.45)));

    /* Searching, then Northgate found. */
    const lost = eInOutCubic(prog(t, UI.search.lost, UI.search.lost + 0.13));
    const found = eOutCubic(prog(t, UI.search.found, UI.search.found + 0.25));
    const bal = 7500 * eOutQuart(prog(t, UI.search.found + 0.03, UI.search.found + 0.6)) - (AMT0 - shownValue(t));
    for (const sh of [A, B]) {
      op(sh.search, 1 - lost);
      tf(sh.search, `translate3d(0, ${(-8 * lost).toFixed(2)}px, 0)`);
      op(sh.found, found);
      tf(sh.found, `translate3d(0, ${(10 * (1 - found)).toFixed(2)}px, 0)`);
      const ph = clamp(((t - UI.search.start) / 0.62) % 1);
      tf(sh.scan, `translate3d(${lerp(-120, 354, eInOutSine(ph)).toFixed(1)}px, 0, 0)`);
      op(sh.scan, t < UI.search.start ? 0 : 0.75 * (1 - prog(t, UI.search.lost - 0.05, UI.search.lost + 0.1)));
      setText(sh.bal, money(bal));
    }

    /* The breakdown fills in; Confirm wakes up. */
    const rowsU = UI.rows.map((r0) => eOutCubic(prog(t, r0, r0 + 0.28)));
    for (const sh of [A, B]) {
      sh.rows.forEach((el, i) => {
        op(el, rowsU[i]);
        tf(el, i === 2 ? `scaleX(${rowsU[i].toFixed(4)})` : `translate3d(0, ${(10 * (1 - rowsU[i])).toFixed(2)}px, 0)`);
      });
    }
    const enabled = eOutCubic(prog(t, UI.enabled, UI.enabled + 0.25));

    /* Confirm: all the way down, held, released; the green bursts out of it. */
    const p2 = press(t, UI.confirm, eInOutCubic);
    const down2 = Math.max(0, p2);
    // A physical key: at rest it stands on a solid lip with a long shadow under it; pressed, it sinks the whole lip
    // (and more) into the sheet and the shadow turns inward.
    const lip = 8 * (1 - down2) * enabled;
    for (const sh of [A, B]) {
      op(sh.btn, lerp(0.4, 1, enabled));
      tf(sh.btn, `translate3d(0, ${(-8 * enabled + 22 * down2).toFixed(2)}px, 0) scale(${(1 - 0.12 * p2).toFixed(4)})`);
      set(
        sh.btn,
        "box-shadow",
        `0 ${lip.toFixed(2)}px 0 0 color-mix(in oklab, ${sh === A ? "var(--ps-blue)" : "var(--ps-green)"}, #000 42%), 0 ${(26 * (1 - down2) * enabled).toFixed(2)}px ${(40 * (1 - down2)).toFixed(2)}px -12px rgba(0,0,0,${(0.55 * (1 - down2) * enabled).toFixed(3)})`,
      );
      set(
        sh.btnBg,
        "box-shadow",
        `inset 0 ${(7 * down2).toFixed(2)}px ${(16 * down2).toFixed(2)}px rgba(8,20,52,${(0.55 * down2).toFixed(3)})`,
      );
    }
    set(A.btnBg, "background", `color-mix(in oklab, #fff, var(--ps-blue) ${(30 * down2).toFixed(1)}%)`);
    set(A.labConfirm, "color", `color-mix(in oklab, var(--ps-blue), #000 ${(35 * down2).toFixed(1)}%)`);
    const burst = eOutQuart(prog(t, UI.burst, UI.burstFull));
    op(A.labConfirm, 1);
    op(B.labConfirm, 0);
    const paidLab = eOutCubic(prog(t, UI.burst, UI.burst + 0.16));
    const dn = eInOutCubic(prog(t, UI.paid + 0.1, UI.paid + 0.4));
    op(B.labPaid, paidLab * (1 - dn));
    tf(B.labPaid, `translate3d(0, ${(6 * (1 - paidLab)).toFixed(2)}px, 0)`);
    op(B.labDone, dn);
    set(
      B.btnBg,
      "background",
      `color-mix(in oklab, color-mix(in oklab, var(--ps-green), #000 9%), var(--ps-ink) ${(100 * dn).toFixed(1)}%)`,
    );

    /* The green: layer B revealed by a circle bursting from the Confirm button (centre 201, 84 + 644 + 33). */
    if (burst <= 0) {
      set(layerB, "visibility", "hidden");
    } else {
      set(layerB, "visibility", "visible");
      set(layerB, "clip-path", burst >= 1 ? "none" : `circle(${(burst * 860).toFixed(1)}px at 201px 761px)`);
    }
    set(layerA, "visibility", burst >= 1 ? "hidden" : "visible");

    /* Labels over the amount. */
    const payOut = eInOutCubic(prog(t, UI.count - 0.12, UI.count - 0.02));
    const leftL = eOutCubic(prog(t, UI.count - 0.06, UI.count + 0.12));
    for (const sh of [A, B]) {
      op(sh.labelPay, 1 - payOut);
      tf(sh.labelPay, `translate3d(0, ${(-5 * payOut).toFixed(2)}px, 0)`);
      op(sh.labelLeft, leftL * (1 - eOutCubic(prog(t, UI.paid - 0.05, UI.paid + 0.1))));
      tf(sh.labelLeft, `translate3d(0, ${(5 * (1 - leftL)).toFixed(2)}px, 0)`);
    }

    /* The amount grows in the paid layout. */
    const grow = eInOutCubic(prog(t, UI.paid - 0.02, UI.paid + 0.5));
    set(B.amount, "font-size", `${lerp(72, 128, grow).toFixed(2)}px`);
    set(B.amount, "top", `${lerp(116, 138, grow).toFixed(2)}px`);
    set(B.amount, "left", `${lerp(24, 20, grow).toFixed(2)}px`);

    /* Counter: a stepped roll. */
    const ROLL = 0.82;
    for (const sh of [A, B]) {
      for (const { el, k, a, b } of sh.slots) {
        const st = stepFor(t, k);
        const dOld = digitOf(st.from, k);
        const dNew = digitOf(st.to, k);
        const sOld = sigOf(st.from, k);
        const sNew = sigOf(st.to, k);
        const p = st.i < 0 ? 1 : eOutCubic(st.u);
        const wOld = sOld ? DW[dOld] : 0;
        const wNew = sNew ? DW[dNew] : 0;
        const w = wOld + (wNew - wOld) * p;
        set(el, "width", `${w.toFixed(4)}em`);
        set(el, "overflow-x", sOld && !sNew && p < 1 ? "clip" : "visible");
        set(a, "width", `${DW[dOld]}em`);
        set(a, "left", `${((w - DW[dOld]) / 2).toFixed(4)}em`);
        set(b, "width", `${DW[dNew]}em`);
        set(b, "left", `${((w - DW[dNew]) / 2).toFixed(4)}em`);
        setText(a, String(dOld));
        setText(b, String(dNew));
        const rolling = st.i >= 0 && p < 1 && (dOld !== dNew || sOld !== sNew);
        if (!sOld) {
          op(el, 0);
          continue;
        }
        op(el, 1);
        if (!rolling) {
          op(a, 0);
          tf(a, "none");
          op(b, sNew ? 1 : 0);
          tf(b, "none");
          continue;
        }
        op(a, 1 - p);
        tf(a, `translate3d(0, ${(p * ROLL).toFixed(4)}em, 0)`);
        op(b, sNew ? p : 0);
        tf(b, `translate3d(0, ${(-(1 - p) * ROLL).toFixed(4)}em, 0)`);
      }
      const cs = stepFor(t, 0);
      const cw =
        (cs.from >= 1000 ? 1 : 0) +
        ((cs.to >= 1000 ? 1 : 0) - (cs.from >= 1000 ? 1 : 0)) * (cs.i < 0 ? 1 : eOutCubic(cs.u));
      set(sh.comma, "width", `${(COMMA * cw).toFixed(4)}em`);
      op(sh.comma, cw);
      set(sh.comma, "overflow-x", cw < 0.999 ? "clip" : "visible");
    }

    /* The paid layout. */
    const out = eInOutCubic(prog(t, UI.paid - 0.05, UI.paid + 0.17));
    B.fade.forEach(([el, base, lift]) => {
      op(el, base * (1 - out));
      if (lift) tf(el, `translate3d(0, ${(-14 * out).toFixed(2)}px, 0)`);
    });
    B.rows.forEach((el, i) => op(el, rowsU[i] * (1 - out)));
    const cu = prog(t, UI.paid + 0.25, UI.paid + 0.53);
    op(check, eOutCubic(prog(t, UI.paid + 0.25, UI.paid + 0.35)));
    tf(check, `scale(${lerp(0.6, 1, eOutBack(cu)).toFixed(4)})`);
    checkPath.setAttribute("stroke-dashoffset", (1 - eOutCubic(prog(t, UI.paid + 0.29, UI.paid + 0.59))).toFixed(4));
    for (const { el, at } of paidCopy) {
      const u = eOutCubic(prog(t, at, at + 0.4));
      op(el, u);
      tf(el, `translate3d(0, ${(16 * (1 - u)).toFixed(2)}px, 0)`);
    }
  };

  return { render, measure };
}
