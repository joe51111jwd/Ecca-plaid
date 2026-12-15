"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { frameUrl, loadOrder, toPortrait, type FilmSpec } from "./film-spec";

type Pt = readonly [number, number];
export type Rect = { x: number; y: number; w: number; h: number };

/** What a film layer needs each time the film draws: where things are on the stage right now. */
export type FilmView = {
  /** The eased playhead, in (fractional) frames. */
  head: number;
  /**
   * The frames actually on the canvas: `a`, with `b` cross-faded over it at alpha `t` (b === a when there is no
   * blend). While frames are still loading, `a` can be a neighbour of the playhead.
   */
  shown: { a: number; b: number; t: number };
  /** A point given as a fraction of the film's (landscape) frame, in stage CSS px, exactly where it is drawn. */
  toStage: (p: Pt) => [number, number];
  /** The stage size in CSS px. */
  width: number;
  height: number;
};

type Listener = (view: FilmView) => void;
type Bus = { listeners: Set<Listener> };

const FilmBus = createContext<Bus | null>(null);

/** For a layer inside a Film's `screen` slot: add a listener to `listeners` and it is called every time the film draws. */
export function useFilmBus() {
  return useContext(FilmBus);
}

export type FilmProps = {
  film: FilmSpec;
  /** Scroll distance (vh) the stage stays pinned while the film plays. */
  pin: number;
  /**
   * The moment the page turns green: from this frame on, `data-paid="on"` is set on the closest `.v5` ancestor, and
   * the wash bursts out of `point` (a fraction of the landscape frame, e.g. the button that was pressed). Once the
   * film scrolls away it becomes `data-paid="past"`, and the page goes back to its own ground.
   */
  paid?: { frame: number; point: Pt };
  /** How much wider than the screen the frame is drawn on portrait screens (1 = fit the width). Default: cover. */
  portraitZoom?: number;
  /**
   * On portrait screens, draw the frame this fraction of the screen height tall, resting on the bottom edge, which
   * leaves the top of the screen for the copy. Ignored when portraitZoom applies.
   */
  portraitFit?: number;
  /**
   * With portraitFit: how close the camera is at a frame (0 wide, 1 close-up). Close-ups are pulled back to show
   * the frame `portraitCloseWidth` times the screen width, centred, so the subject keeps its whole width.
   */
  portraitClose?: (frame: number) => number;
  portraitCloseWidth?: number;
  /**
   * A push-in on top of the film's own camera: at a frame, scale the drawn frame by `scale` about `at` (a fraction of
   * the landscape frame) while moving that point `mix` of the way to `to` (a fraction of the stage). Everything that
   * follows the frame (the screen layer, the burst point) follows the push.
   */
  push?: (frame: number) => { scale: number; at: Pt; to: Pt; mix: number } | null;
  /**
   * Where the device's top edge sits in the wide shots, as a fraction of the frame height. The stage gets
   * `--film-band` (px): the free band above the device, where the big words go.
   */
  band?: number;
  /**
   * Copy beats: elements with data-from / data-to frame numbers, faded in and out as the film passes them.
   * `children` sit behind the device (and get cut off by it); `front` sits over it.
   */
  children?: ReactNode;
  front?: ReactNode;
  /** A layer drawn right over the frames (e.g. the live phone screen); it follows the film through useFilmBus. */
  screen?: ReactNode;
  label: string;
  className?: string;
  /** Marks where the page turns from the hero blue to black (see _theme/Ground.tsx). */
  ground?: "dark";
};

type Beat = { el: HTMLElement; from: number; to: number; fade: number };

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * A pinned, scroll-scrubbed film: Blender frames (transparent WebP) drawn to a canvas over the page colour, with
 * copy beats layered behind and in front of the device. The playhead eases toward the scroll position and
 * neighbouring frames cross-fade, so it stays smooth between frames and while frames are still arriving.
 */
export function Film({
  film,
  pin,
  paid,
  portraitZoom,
  portraitFit,
  portraitClose,
  portraitCloseWidth = 1.3,
  push,
  band,
  children,
  front,
  screen,
  label,
  className,
  ground,
}: FilmProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [bus] = useState<Bus>(() => ({ listeners: new Set() }));

  useLayoutEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    if (!section || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const stage = canvas.closest<HTMLElement>(".v5-film-stage") ?? section;
    const root = section.closest<HTMLElement>(".v5");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const beats: Beat[] = Array.from(section.querySelectorAll<HTMLElement>("[data-from]")).map((el) => ({
      el,
      from: Number(el.dataset.from),
      to: Number(el.dataset.to),
      fade: Number(el.dataset.fade ?? 8),
    }));

    let head = 0;
    let target = 0;
    let dirty = true;
    let wasPaid = "";
    let lastTop = NaN;
    let raf = 0;

    // Portrait screens get the film's portrait cut when it has one (chosen at mount). If its first frame will not
    // load (say the cut is not shipped yet), fall back to the landscape frames.
    const cutFor = (cut: FilmSpec) => ({ src: cut, zoom: cut === film ? portraitZoom : undefined });
    let { src, zoom } = cutFor(film.portrait && window.innerWidth / window.innerHeight < 0.8 ? film.portrait : film);
    let n = src.count;
    let frames: (HTMLImageElement | null)[] = new Array(n).fill(null);
    let alive = true;
    let started = false;

    // Load coarse-to-fine so the whole film is scrubbable early and fills in.
    let queue = loadOrder(n);
    let gen = 0; // bumped on fallback, so late answers for the old cut are dropped
    let inFlight = 0;
    const fallBack = () => {
      ({ src, zoom } = cutFor(film));
      n = src.count;
      frames = new Array(n).fill(null);
      queue = loadOrder(n);
      gen++;
      dirty = true;
    };
    const pump = () => {
      while (alive && inFlight < 6 && queue.length) {
        const i = queue.shift()!;
        const g = gen;
        const img = new Image();
        img.decoding = "async";
        inFlight++;
        img.src = frameUrl(src, i);
        // decode() resolves once the frame is loaded and decoded off the main thread, so drawing it never stalls.
        img.decode().then(
          () => {
            inFlight--;
            if (g === gen) {
              frames[i] = img;
              dirty = true;
            }
            pump();
          },
          () => {
            inFlight--;
            if (g === gen && i === 0 && src !== film) fallBack();
            pump();
          },
        );
      }
    };
    const start = () => {
      if (started) return;
      started = true;
      pump();
    };
    const near = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && start(), { rootMargin: "150% 0px" });
    near.observe(section);

    const nearest = (i: number) => {
      for (let d = 0; d < n; d++) {
        if (frames[i - d]) return i - d;
        if (frames[i + d]) return i + d;
      }
      return -1;
    };

    let W = 0;
    let H = 0;
    let dpr = 1;

    // Where the frame lands on screen at frame f: the film's fit, then any push-in.
    const fit = (f: number): Rect => {
      const r = baseFit(f);
      const p = push?.(f);
      if (!p || (p.scale === 1 && p.mix === 0)) return r;
      const q = src === film ? p.at : toPortrait(film, src, [p.at[0], p.at[1]]);
      const ax = r.x + q[0] * r.w;
      const ay = r.y + q[1] * r.h;
      const k = clamp(p.mix);
      const tx = ax + (p.to[0] * W - ax) * k;
      const ty = ay + (p.to[1] * H - ay) * k;
      return { x: tx - (ax - r.x) * p.scale, y: ty - (ay - r.y) * p.scale, w: r.w * p.scale, h: r.h * p.scale };
    };
    const baseFit = (f: number): Rect => {
      // Same test as the CSS (max-aspect-ratio: 4/5) that moves the copy to the top.
      const portrait = W / H < 0.8;
      if (portrait && !zoom && portraitFit) {
        const hw = H * portraitFit;
        const sWide = hw / src.height;
        const c = src === film && portraitClose ? clamp(portraitClose(f)) : 0;
        if (c <= 0) {
          const w = src.width * sWide;
          return { x: (W - w) / 2, y: H - hw, w, h: hw };
        }
        const sClose = Math.min(sWide, (W * portraitCloseWidth) / src.width);
        const s = Math.exp(Math.log(sWide) + (Math.log(sClose) - Math.log(sWide)) * c);
        const w = src.width * s;
        const h = src.height * s;
        const y = H - h + ((H - h) / 2 - (H - h)) * c;
        return { x: (W - w) / 2, y, w, h };
      }
      const s = portrait && zoom ? (W / src.width) * zoom : Math.max(W / src.width, H / src.height);
      const w = src.width * s;
      const h = src.height * s;
      return { x: (W - w) / 2, y: (H - h) / 2, w, h };
    };

    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      // The backing store matches the device pixels (capped at 2x), so the frames are never upscaled twice.
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      if (band !== undefined) {
        const r = baseFit(0);
        stage.style.setProperty("--film-band", `${Math.max(0, r.y + band * r.h).toFixed(1)}px`);
      }
      dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    /** A landscape-frame point, mapped to the drawn cut and then to the stage, at frame f. */
    const toStageAt =
      (f: number) =>
      (p: Pt): [number, number] => {
        const q = src === film ? p : toPortrait(film, src, [p[0], p[1]]);
        const r = fit(f);
        return [r.x + q[0] * r.w, r.y + q[1] * r.h];
      };

    const progress = () => {
      const r = section.getBoundingClientRect();
      const span = section.offsetHeight - window.innerHeight;
      return span > 0 ? clamp(-r.top / span) : 0;
    };

    const draw = () => {
      const f = clamp(head, 0, n - 1);
      const i = Math.floor(f);
      const t = f - i;
      const ia = frames[i] ? i : nearest(i);
      const a = ia >= 0 ? frames[ia] : null;
      const ib = Math.min(n - 1, i + 1);
      const b = t > 0.02 && ia === i ? frames[ib] : null;
      const { x, y, w, h } = fit(f);
      // Where the frame's top edge is: layers that reach above it (the live screen) fade out there (see v5.css).
      const top = Math.round(y);
      if (top !== lastTop) stage.style.setProperty("--film-top", `${(lastTop = top)}px`);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (a) {
        ctx.globalAlpha = 1;
        ctx.drawImage(a, x, y, w, h);
      }
      if (b && b !== a) {
        ctx.globalAlpha = t;
        ctx.drawImage(b, x, y, w, h);
      }
      ctx.globalAlpha = 1;
      section.dataset.ready = a ? "true" : "false";
      if (bus.listeners.size) {
        const view: FilmView = {
          head: f,
          shown: ia < 0 ? { a: i, b: i, t: 0 } : b ? { a: i, b: ib, t } : { a: ia, b: ia, t: 0 },
          toStage: toStageAt(f),
          width: W,
          height: H,
        };
        bus.listeners.forEach((fn) => fn(view));
      }
    };

    const beatsAt = (f: number) => {
      for (const bt of beats) {
        const inT = smooth(clamp((f - bt.from) / bt.fade));
        const outT = smooth(clamp((bt.to - f) / bt.fade));
        const v = Math.min(inT, outT);
        bt.el.style.opacity = v.toFixed(3);
        bt.el.style.transform = `translate3d(0, ${((1 - inT) * 24 - (1 - outT) * 24).toFixed(1)}px, 0)`;
        bt.el.style.visibility = v > 0.001 ? "visible" : "hidden";
      }
    };

    const paidAt = (f: number) => {
      if (!paid || !root) return;
      const past = section.getBoundingClientRect().bottom < H * 0.55;
      const now = f < paid.frame ? "" : past ? "past" : "on";
      if (now === wasPaid) return;
      if (now === "on" && !wasPaid) {
        // The burst starts where the button is on screen right now.
        const [px, py] = toStageAt(paid.frame)(paid.point);
        const sr = stage.getBoundingClientRect();
        root.style.setProperty("--wash-x", `${(sr.left + px).toFixed(0)}px`);
        root.style.setProperty("--wash-y", `${(sr.top + py).toFixed(0)}px`);
      }
      wasPaid = now;
      if (now) root.dataset.paid = now;
      else delete root.dataset.paid;
    };

    // Only run the frame loop while the section is on screen.
    let onScreen = false;
    const tick = () => {
      raf = onScreen ? requestAnimationFrame(tick) : 0;
      target = progress() * (n - 1);
      const prev = head;
      head = reduce ? target : head + (target - head) * 0.2;
      if (Math.abs(target - head) < 0.01) head = target;
      if (head !== prev || dirty) {
        dirty = false;
        draw();
        beatsAt(head);
      }
      paidAt(target);
    };
    beatsAt(0);
    tick();
    const seen = new IntersectionObserver((es) => {
      onScreen = es[es.length - 1].isIntersecting;
      if (onScreen && !raf) {
        // Coming back on screen (after a fling or a jump past it): start where the scroll is, so the film does not
        // visibly rewind or fast-forward from wherever it was left.
        head = target = progress() * (n - 1);
        dirty = true;
        raf = requestAnimationFrame(tick);
      }
    });
    seen.observe(section);
    // A layer that subscribes later (or remounts) asks for a redraw.
    const redraw = () => {
      dirty = true;
      if (!raf) tick();
    };
    section.addEventListener("filmredraw", redraw);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      near.disconnect();
      seen.disconnect();
      ro.disconnect();
      section.removeEventListener("filmredraw", redraw);
    };
  }, [film, paid, portraitZoom, portraitFit, portraitClose, portraitCloseWidth, push, band, bus]);

  return (
    <section
      ref={sectionRef}
      className={className ? `v5-film ${className}` : "v5-film"}
      data-ground={ground}
      style={{ "--film-pin": `${pin}vh` } as CSSProperties}
      aria-label={label}
    >
      <div className="v5-film-stage">
        <div className="v5-film-back">{children}</div>
        <div className="v5-film-device">
          <canvas ref={canvasRef} className="v5-film-canvas" aria-hidden="true" />
          {screen ? <FilmBus.Provider value={bus}>{screen}</FilmBus.Provider> : null}
        </div>
        {front ? <div className="v5-film-front">{front}</div> : null}
      </div>
    </section>
  );
}
