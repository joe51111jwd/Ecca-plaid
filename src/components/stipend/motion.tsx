"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Scroll motion for the Stipend pages: `[data-reveal]` elements rise in as they enter the screen, and
 * `[data-count]` numbers count up to their value. Content is only hidden once this has run, so nothing is
 * lost without JavaScript, and nothing moves for people who ask for reduced motion.
 */
export function StipendMotion() {
  const pathname = usePathname();

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.querySelector<HTMLElement>(".stp");
    if (!root) return;
    root.classList.add("stp-motion");

    const reveal = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          (e.target as HTMLElement).dataset.in = "true";
          reveal.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    root.querySelectorAll("[data-reveal]:not([data-in])").forEach((el) => reveal.observe(el));

    const frames = new Set<number>();
    const count = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          count.unobserve(e.target);
          const el = e.target as HTMLElement;
          const target = Number(el.dataset.count);
          const prefix = el.dataset.prefix ?? "";
          const start = performance.now();
          const tick = (now: number) => {
            const t = Math.min(1, (now - start) / 1600);
            el.textContent = prefix + Math.round(target * easeOut(t)).toLocaleString("en-US");
            if (t < 1) frames.add(requestAnimationFrame(tick));
          };
          frames.add(requestAnimationFrame(tick));
        }
      },
      { threshold: 0.6 },
    );
    root.querySelectorAll("[data-count]").forEach((el) => count.observe(el));

    return () => {
      reveal.disconnect();
      count.disconnect();
      frames.forEach(cancelAnimationFrame);
    };
  }, [pathname]);

  return null;
}
