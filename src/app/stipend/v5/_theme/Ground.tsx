"use client";

import { useEffect, useRef } from "react";

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * Turns the page from the hero blue to black as the first `[data-ground="dark"]` section rises into view: sets
 * `--v5-t` (0 = blue, 1 = black) on the closest `.v5`, which v5.css mixes into `--v5-bg`.
 */
export function Ground() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const root = ref.current?.closest<HTMLElement>(".v5");
    const edge = root?.querySelector<HTMLElement>('[data-ground="dark"]');
    if (!root || !edge) return;
    let raf = 0;
    let last = -1;
    const update = () => {
      raf = 0;
      const h = window.innerHeight;
      // Starts as the section's top enters the screen, done when it is a fifth of the way from the top.
      const t = smooth(clamp((h - edge.getBoundingClientRect().top) / (h * 0.8)));
      const v = Math.round(t * 1000) / 1000;
      if (v === last) return;
      last = v;
      root.style.setProperty("--v5-t", String(v));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  return <span ref={ref} hidden />;
}
