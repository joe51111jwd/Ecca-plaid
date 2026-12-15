/**
 * Runs the hero in the browser: the font cycle on load, then the scroll-driven warp.
 *
 * It works directly on the DOM the component rendered (data attributes on the stage switch the layers; see hero.css)
 * and never touches React state, so React re-renders nothing while it runs.
 *
 *   data-cycle      the cycle layer is showing (set before first paint by an inline script, removed on landing)
 *   data-t0         when the inline script ran (performance.now()), so the opening hold counts from the first paint
 *   data-phase      "free" | "morph" | "every" | "fade" (crossfade fallback: reduced motion or no WebGL)
 *   data-face       "outline" | "solid" | "outline-solid": how the final face is drawn
 *   data-filled     "outline-solid" only: the outline has filled in
 *   data-hint       the scroll hint line is showing
 *
 * The warp and the face style come from prefs.ts and change live when the colour tuner sends an event; the tuner's
 * "Replay intro" scrolls to the top and plays the cycle again.
 */

import { FINAL_EVERYONE, FINAL_FREE, type Geometry } from "./hero-data";
import { buildSequence, CYCLE_MS, HOLD_MS, settle, startTimes } from "./cycle";
import { FINAL_CAP, metricsOf, place, STACK_QUERY, VIEWBOX, type Mode, type Place } from "./layout";
import { MorphGL } from "./morph";
import { HERO_PREFS_EVENT, HERO_REPLAY_EVENT, readHeroPrefs, type HeroPrefs } from "./prefs";
import { variantMarkup } from "./variants";

export type HeroElements = {
  section: HTMLElement;
  stage: HTMLElement;
  svgs: Record<Mode, SVGSVGElement>;
  cycles: Record<Mode, SVGGElement>;
  wraps: Record<Mode, SVGGElement>;
  canvas: HTMLCanvasElement;
};

export type HeroOptions = {
  /** Prefix for ids inside generated SVG markup. */
  uid: string;
  /** Called with the pinned scroll progress (0..1) and the morph progress (0..1) whenever they change. */
  onProgress?: (scroll: number, morph: number) => void;
};

/** Morph progress as a function of pinned scroll progress: a short dead zone, the morph, then a hold. */
const MORPH_FROM = 0.02;
const MORPH_TO = 0.68;
/** Display progress follows scroll with this time constant (s), so wheel steps glide instead of jumping. */
const SMOOTH = 0.085;
/** "Outline -> solid": the outline fills this long (ms) after it lands. */
const FILL_DELAY = 650;
/** Outline stroke as a share of the final face's cap height on screen, and its limits (CSS px). */
const STROKE = { share: 0.015, min: 2, max: 8 };

const SVGNS = "http://www.w3.org/2000/svg";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

type RGB = readonly [number, number, number];

export class HeroEngine {
  private el: HeroElements;
  private opts: HeroOptions;
  private mode: Mode;
  private mq: MediaQueryList;
  private reduced: boolean;
  private prefs: HeroPrefs;
  private raf = 0;
  private disposed = false;

  // cycle
  private cycling = false;
  private seq: number[] = [];
  private times: number[] = [];
  private t = 0;
  private shown = -1;
  private nodes = new Map<string, SVGGElement>();
  private landed = false;
  private landedAt = -Infinity; // time of landing while the settle plays
  private clock = 0;
  private fillTimer = 0;

  // morph
  private target = 0;
  private p = 0;
  private scroll = 0;
  private gl: MorphGL | null | undefined; // undefined = not tried yet
  private glDirty = true;
  private ro: ResizeObserver | null = null;
  private idle = 0;
  private stroke = 3;

  constructor(el: HeroElements, opts: HeroOptions) {
    this.el = el;
    this.opts = opts;
    this.mq = window.matchMedia(STACK_QUERY);
    this.mode = this.mq.matches ? "stack" : "line";
    this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.prefs = readHeroPrefs();
  }

  start() {
    const { stage } = this.el;
    // Tells the inline pre-paint script the engine is running, so its no-JavaScript fallback stands down.
    stage.setAttribute("data-engine", "");
    stage.dataset.face = this.prefs.face;
    this.measure();
    this.readScroll();
    // The inline script's fallback already put the final face up (the scripts took over 6 s): never replay the cycle
    // over it.
    const fellBack = !stage.hasAttribute("data-cycle");
    if (this.reduced || this.scroll > 0.001 || fellBack) {
      stage.removeAttribute("data-cycle");
      this.landed = true;
      stage.toggleAttribute("data-filled", true);
    } else {
      // the first face has been on screen since the inline script ran: that time counts towards the hold
      const t0 = Number(stage.dataset.t0);
      const shown = Number.isFinite(t0) && t0 > 0 ? performance.now() - t0 : 0;
      this.startCycle(Math.min(HOLD_MS, Math.max(0, shown)));
    }
    this.p = this.target;
    this.applyPhase();

    window.addEventListener("scroll", this.onScroll, { passive: true });
    window.addEventListener("resize", this.onResize);
    window.addEventListener(HERO_PREFS_EVENT, this.onPrefs);
    window.addEventListener(HERO_REPLAY_EVENT, this.onReplay);
    this.mq.addEventListener("change", this.onMode);
    this.ro = new ResizeObserver(this.onResize);
    this.ro.observe(stage);
    this.kick();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.idle) clearTimeout(this.idle);
    if (this.fillTimer) clearTimeout(this.fillTimer);
    window.removeEventListener("scroll", this.onScroll);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener(HERO_PREFS_EVENT, this.onPrefs);
    window.removeEventListener(HERO_REPLAY_EVENT, this.onReplay);
    this.mq.removeEventListener("change", this.onMode);
    this.ro?.disconnect();
    this.gl?.dispose();
    this.nodes.clear();
  }

  /* ---------------------------------------------------------------------------------------------------------- */

  private kick() {
    if (!this.raf && !this.disposed) {
      this.clock = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  private frame = () => {
    this.raf = 0;
    const now = performance.now();
    // a hidden tab gets no frames; clamp the step so the cycle resumes where it was instead of jumping to the end
    const dt = Math.min(50, Math.max(0, now - this.clock));
    this.clock = now;
    let more = false;

    if (this.cycling) {
      if (this.scroll > 0.001) this.t = CYCLE_MS;
      else this.t += dt;
      if (this.t >= CYCLE_MS) this.land();
      else {
        this.showVariant(this.indexAt(this.t));
        more = true;
      }
    }
    if (this.landedAt > -Infinity) {
      const since = now - this.landedAt;
      const y = settle(since) * FINAL_CAP[this.mode];
      this.setWrapOffset(y);
      if (since < 600) more = true;
      else this.landedAt = -Infinity;
    }

    if (!this.cycling) {
      const k = 1 - Math.exp(-dt / 1000 / SMOOTH);
      const prev = this.p;
      this.p += (this.target - this.p) * k;
      if (Math.abs(this.target - this.p) < 0.0004) this.p = this.target;
      if (this.p !== prev || this.glDirty) this.drawMorph();
      if (this.p !== this.target) more = true;
    }
    if (more) this.raf = requestAnimationFrame(this.frame);
  };

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Cycle */

  private startCycle(t: number) {
    const { stage } = this.el;
    stage.setAttribute("data-cycle", "");
    stage.removeAttribute("data-filled");
    this.seq = buildSequence();
    this.times = startTimes(this.seq.length);
    this.t = t;
    this.shown = -1;
    this.cycling = true;
    this.landed = false;
    this.landedAt = -Infinity;
    this.setWrapOffset(0);
    this.showVariant(this.indexAt(t));
  }

  private indexAt(t: number) {
    let k = Math.max(0, this.shown);
    while (k + 1 < this.times.length && this.times[k + 1] <= t) k++;
    return k;
  }

  private node(index: number, mode: Mode) {
    const key = `${mode}${index}`;
    let g = this.nodes.get(key);
    if (!g) {
      g = document.createElementNS(SVGNS, "g");
      g.innerHTML = variantMarkup(index, mode, this.opts.uid);
      this.nodes.set(key, g);
    }
    return g;
  }

  private showVariant(k: number) {
    if (k === this.shown) return;
    this.shown = k;
    this.el.cycles[this.mode].replaceChildren(this.node(this.seq[k], this.mode));
  }

  private land() {
    this.cycling = false;
    this.landed = true;
    this.el.stage.removeAttribute("data-cycle");
    this.landedAt = this.scroll > 0.001 ? -Infinity : performance.now();
    this.nodes.clear();
    this.el.cycles.line.replaceChildren();
    this.el.cycles.stack.replaceChildren();
    this.applyPhase();
    this.scheduleFill(this.scroll > 0.001 ? 0 : FILL_DELAY);
    // build the morph renderer while nothing else is happening
    this.idle = window.setTimeout(() => this.ensureGL(), 400);
  }

  /** "Outline -> solid": fill the outline after `delay` ms (the other styles ignore data-filled). */
  private scheduleFill(delay: number) {
    if (this.fillTimer) clearTimeout(this.fillTimer);
    this.fillTimer = 0;
    const fill = () => {
      this.fillTimer = 0;
      this.el.stage.toggleAttribute("data-filled", true);
    };
    if (delay > 0) this.fillTimer = window.setTimeout(fill, delay);
    else fill();
  }

  private setWrapOffset(y: number) {
    const v = y ? `translate(0 ${Math.round(y * 100) / 100})` : "";
    for (const m of ["line", "stack"] as const) {
      if (v) this.el.wraps[m].setAttribute("transform", v);
      else this.el.wraps[m].removeAttribute("transform");
    }
  }

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Choices from the tuner */

  private onPrefs = (e: Event) => {
    const next = (e as CustomEvent<HeroPrefs>).detail ?? readHeroPrefs();
    const prev = this.prefs;
    this.prefs = next;
    const { stage } = this.el;
    if (next.face !== prev.face) {
      stage.dataset.face = next.face;
      this.glDirty = true;
      // show the fill happen when switching to "outline -> solid" on the landed face
      if (next.face === "outline-solid" && this.landed && this.p <= 0) {
        stage.removeAttribute("data-filled");
        this.scheduleFill(FILL_DELAY);
      }
    }
    if (next.warp !== prev.warp && this.gl) {
      if (!this.gl.setWarp(next.warp)) this.prefs = { ...next, warp: this.gl.warp };
      this.glDirty = true;
    }
    this.kick();
  };

  private onReplay = () => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    this.readScroll();
    this.p = this.target;
    if (this.reduced) {
      this.applyPhase();
      return;
    }
    this.startCycle(0);
    this.applyPhase();
    this.kick();
  };

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Scroll and morph */

  private readScroll() {
    const { section, stage } = this.el;
    const r = section.getBoundingClientRect();
    const range = r.height - stage.clientHeight;
    this.scroll = range > 0 ? clamp01(-r.top / range) : 0;
    this.target = clamp01((this.scroll - MORPH_FROM) / (MORPH_TO - MORPH_FROM));
  }

  private onScroll = () => {
    const before = this.target;
    this.readScroll();
    this.opts.onProgress?.(this.scroll, this.target);
    this.el.stage.toggleAttribute("data-hint", this.landed && this.scroll < 0.004);
    if (this.target > 0 && this.landed && !this.el.stage.hasAttribute("data-filled")) this.scheduleFill(0);
    if (this.target !== before || this.cycling) this.kick();
  };

  private onResize = () => {
    this.glDirty = true;
    this.measure();
    this.readScroll();
    this.kick();
  };

  private onMode = () => {
    const mode: Mode = this.mq.matches ? "stack" : "line";
    if (mode === this.mode) return;
    this.el.cycles[this.mode].replaceChildren();
    this.mode = mode;
    if (this.cycling && this.shown >= 0) {
      const k = this.shown;
      this.shown = -1;
      this.showVariant(k);
    }
    this.onResize();
  };

  /** The outline's stroke width follows the final face's size on screen. */
  private measure() {
    const vr = this.el.svgs[this.mode].getBoundingClientRect();
    if (!vr.width) return;
    const capPx = (FINAL_CAP[this.mode] * vr.width) / VIEWBOX[this.mode][2];
    this.stroke = Math.round(Math.min(STROKE.max, Math.max(STROKE.min, capPx * STROKE.share)) * 100) / 100;
    this.el.stage.style.setProperty("--hero-stroke", `${this.stroke}px`);
  }

  private ensureGL() {
    if (this.gl !== undefined || this.disposed || this.reduced) return;
    this.gl = MorphGL.create(this.el.canvas, this.prefs.warp);
    this.glDirty = true;
  }

  private applyPhase() {
    const { stage } = this.el;
    let phase: string;
    if (this.cycling) phase = "free";
    else if (this.reduced || this.gl === null) phase = this.p <= 0 ? "free" : this.p >= 1 ? "every" : "fade";
    else phase = this.p <= 0 ? "free" : this.p >= 1 ? "every" : "morph";
    if (stage.dataset.phase !== phase) {
      // colours can change while the page runs (the tuner): re-read them as the warp starts
      if (phase === "morph" && this.gl) this.glDirty = true;
      stage.dataset.phase = phase;
    }
    if (phase === "fade") {
      // dip, not a crossfade: the two phrases never overlap (an overlap of two different words reads as a smudge)
      stage.style.setProperty("--hero-out", String(1 - smooth(0.28, 0.48, this.p)));
      stage.style.setProperty("--hero-in", String(smooth(0.52, 0.72, this.p)));
    }
    stage.toggleAttribute("data-hint", this.landed && this.scroll < 0.004);
  }

  private drawMorph() {
    if (this.p > 0 && this.p < 1 && !this.reduced) this.ensureGL();
    this.applyPhase();
    const gl = this.gl;
    if (!gl || this.p <= 0 || this.p >= 1) return;
    if (this.glDirty) {
      this.configure(gl);
      this.glDirty = false;
    }
    gl.render(this.p);
  }

  /** Lays the canvas over the text band and rasterises both phrases exactly where the SVG draws them. */
  private configure(gl: MorphGL) {
    const { stage, svgs, canvas } = this.el;
    const mode = this.mode;
    const sr = stage.getBoundingClientRect();
    const vr = svgs[mode].getBoundingClientRect();
    const vb = VIEWBOX[mode];
    const k = vr.width / vb[2];
    const ox = vr.left - sr.left - vb[0] * k;
    const oy = vr.top - sr.top - vb[1] * k;

    const words = (g: Geometry) => {
      const pl = place(metricsOf(g), mode, true);
      return [
        { d: g[0], p: pl.a, y0: g[3], y1: g[5], x0: g[2], x1: g[4] },
        { d: g[1], p: pl.b, y0: g[7], y1: g[9], x0: g[6], x1: g[8] },
      ];
    };
    const phrases = [words(FINAL_FREE), words(FINAL_EVERYONE)];
    const map = (p: Place, x: number, y: number) => [ox + (p[0] * x + p[1]) * k, oy + (p[0] * y + p[2]) * k];
    let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
    for (const ph of phrases)
      for (const w of ph) {
        const [x0, y0] = map(w.p, w.x0, w.y0);
        const [x1, y1] = map(w.p, w.x1, w.y1);
        top = Math.min(top, y0);
        bottom = Math.max(bottom, y1);
        left = Math.min(left, x0);
        right = Math.max(right, x1);
      }
    const blockH = bottom - top;
    const margin = Math.ceil(blockH * 0.5 + 8);
    const cTop = Math.floor(top - margin);
    const cH = Math.ceil(bottom + margin) - cTop;
    canvas.style.top = `${cTop}px`;
    canvas.style.height = `${cH}px`;

    const width = sr.width;
    const dprWanted = Math.min(2, window.devicePixelRatio || 1);
    const dpr = Math.min(dprWanted, gl.maxTextureSize / Math.max(width, cH));
    const paths = phrases.map((ph) => ph.map((w) => ({ path: new Path2D(w.d), p: w.p })));
    const capPx = FINAL_CAP[mode] * k;
    const outline = this.prefs.face === "outline";
    const stroke = this.stroke;
    gl.configure({
      width,
      height: cH,
      dpr,
      top: top - cTop,
      bottom: bottom - cTop,
      cx: (left + right) / 2,
      halfWidth: (right - left) / 2,
      pitch: Math.max(4.5, capPx / 45),
      rows: mode === "stack" ? 2 : 1,
      thin: outline,
      color: rgbOf(getComputedStyle(stage).color, [1, 1, 1]),
      accent: rgbOf(getComputedStyle(stage).getPropertyValue("--hero-accent"), [0x91 / 255, 0xfc / 255, 0x53 / 255]),
      paint: (ctx, which) => {
        for (const w of paths[which]) {
          ctx.save();
          ctx.translate(ox + w.p[1] * k, oy + w.p[2] * k - cTop);
          const s = w.p[0] * k;
          ctx.scale(s, s);
          if (outline) {
            // the SVG draws a non-scaling stroke of `stroke` CSS px
            ctx.lineWidth = stroke / s;
            ctx.lineJoin = "miter";
            ctx.miterLimit = 4;
            ctx.stroke(w.path);
          } else ctx.fill(w.path);
          ctx.restore();
        }
      },
    });
  }
}

let probe: CanvasRenderingContext2D | null = null;

/** Any CSS colour as 0..1 RGB (via a 1 x 1 canvas), or `fallback` if it does not parse. */
function rgbOf(css: string, fallback: RGB): RGB {
  const v = css.trim();
  if (!v) return fallback;
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!probe) return fallback;
  probe.canvas.width = probe.canvas.height = 1;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = v;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a ? [r / 255, g / 255, b / 255] : fallback;
}

function smooth(a: number, b: number, x: number) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
