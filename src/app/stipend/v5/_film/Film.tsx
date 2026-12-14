"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { frameUrl, loadOrder, toPortrait, type FilmSpec } from "./film-spec";

export type FilmProps = {
  film: FilmSpec;
  /** Scroll distance (vh) the stage stays pinned while the film plays. */
  pin: number;
  /**
   * The moment the page turns green: from this frame on, `data-paid="on"` is set on the closest `.v5` ancestor, and
   * the wash grows out of `point` (a fraction of the frame, e.g. where the finger lands). Once the film scrolls
   * away it becomes `data-paid="past"`, and the page goes back to its own ground.
   */
  paid?: { frame: number; point: [number, number] };
  /** How much wider than the screen the frame is drawn on portrait screens (1 = fit the width). Default: cover. */
  portraitZoom?: number;
  /**
   * On portrait screens, draw the frame this fraction of the screen height tall, resting on the bottom edge, which
   * leaves the top of the screen for the copy. Ignored when portraitZoom applies.
   */
  portraitFit?: number;
  /**
   * Copy beats: elements with data-from / data-to frame numbers, faded in and out as the film passes them.
   * `children` sit behind the device (and get cut off by it); `front` sits over it.
   */
  children?: ReactNode;
  front?: ReactNode;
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
  children,
  front,
  label,
  className,
  ground,
}: FilmProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    if (!section || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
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
    let raf = 0;

    // Portrait screens get the film's portrait cut when it has one (chosen at mount). If its first frame will not
    // load (say the cut is not shipped yet), fall back to the landscape frames.
    const cutFor = (cut: FilmSpec) => ({
      src: cut,
      point: paid && (cut === film ? paid.point : toPortrait(film, cut, paid.point)),
      zoom: cut === film ? portraitZoom : undefined,
    });
    let { src, point, zoom } = cutFor(
      film.portrait && window.innerWidth / window.innerHeight < 0.8 ? film.portrait : film,
    );
    let n = src.count;
    let frames: (HTMLImageElement | null)[] = new Array(n).fill(null);
    let alive = true;
    let started = false;

    // Load coarse-to-fine so the whole film is scrubbable early and fills in.
    let queue = loadOrder(n);
    let gen = 0; // bumped on fallback, so late answers for the old cut are dropped
    let inFlight = 0;
    const fallBack = () => {
      ({ src, point, zoom } = cutFor(film));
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
        const a = frames[i - d] ?? null;
        if (a) return a;
        const b = frames[i + d] ?? null;
        if (b) return b;
      }
      return null;
    };

    let W = 0;
    let H = 0;
    let dpr = 1;
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    // Where the frame lands on screen.
    const fit = () => {
      // Same test as the CSS (max-aspect-ratio: 4/5) that moves the copy to the top.
      const portrait = W / H < 0.8;
      if (portrait && !zoom && portraitFit) {
        const h = H * portraitFit;
        const w = (h * src.width) / src.height;
        return { x: (W - w) / 2, y: H - h, w, h };
      }
      const s = portrait && zoom ? (W / src.width) * zoom : Math.max(W / src.width, H / src.height);
      const w = src.width * s;
      const h = src.height * s;
      return { x: (W - w) / 2, y: (H - h) / 2, w, h };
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
      const a = frames[i] ?? nearest(i);
      const b = t > 0.02 ? frames[Math.min(n - 1, i + 1)] : null;
      const { x, y, w, h } = fit();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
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
      if (!paid || !point || !root) return;
      const past = section.getBoundingClientRect().bottom < H * 0.55;
      const now = f < paid.frame ? "" : past ? "past" : "on";
      if (now === wasPaid) return;
      if (!wasPaid) {
        const { x, y, w, h } = fit();
        root.style.setProperty("--wash-x", `${(x + point[0] * w).toFixed(0)}px`);
        root.style.setProperty("--wash-y", `${(y + point[1] * h).toFixed(0)}px`);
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
      head = reduce ? target : head + (target - head) * 0.18;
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
      if (onScreen && !raf) raf = requestAnimationFrame(tick);
    });
    seen.observe(section);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      near.disconnect();
      seen.disconnect();
      ro.disconnect();
    };
  }, [film, paid, portraitZoom, portraitFit]);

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
        <canvas ref={canvasRef} className="v5-film-canvas" aria-hidden="true" />
        {front ? <div className="v5-film-front">{front}</div> : null}
      </div>
    </section>
  );
}
