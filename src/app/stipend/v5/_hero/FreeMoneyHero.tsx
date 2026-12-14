"use client";

import "@fontsource-variable/schibsted-grotesk";
import "./hero.css";
import { useEffectEvent, useId, useLayoutEffect, useRef, type CSSProperties } from "react";
import { FIRST_VARIANT } from "./cycle";
import { HeroEngine } from "./engine";
import { FINAL_EVERYONE, FINAL_FREE, type Geometry } from "./hero-data";
import { matrix, metricsOf, place, viewBoxAttr, type Mode } from "./layout";
import { variantMarkup } from "./variants";

export type FreeMoneyHeroProps = {
  /** Scroll distance (vh) the stage stays pinned for: the morph plays over the first ~2/3, then "For everyone." holds. */
  pin?: number;
  /** Element for the (visually hidden) headline. Default "h1". */
  heading?: "h1" | "h2" | "p";
  /** Pinned scroll progress and morph progress, both 0..1, as the visitor scrolls. */
  onProgress?: (scroll: number, morph: number) => void;
  className?: string;
};

const MODES: Mode[] = ["line", "stack"];

/**
 * Sections 1 and 2 of the Stipend v5 page, as one pinned stage: "Free money." spins through ~100 typefaces and
 * letterings on load and lands on Schibsted Grotesk Black; scrolling bends it, line by line, into "For everyone.".
 * It renders its own tall <section> (100svh + `pin` vh) with a sticky 100svh stage, so place it first on the page.
 */
export function FreeMoneyHero({ pin = 200, heading = "h1", onProgress, className }: FreeMoneyHeroProps) {
  const uid = `h${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const sectionRef = useRef<HTMLElement>(null);
  const report = useEffectEvent((scroll: number, morph: number) => onProgress?.(scroll, morph));

  // A layout effect, so on client-side navigation the cycle layer is up before the first paint too.
  useLayoutEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const q = <T extends Element>(sel: string) => section.querySelector<T>(sel)!;
    const engine = new HeroEngine(
      {
        section,
        stage: q<HTMLElement>(".v5h-stage"),
        svgs: { line: q('svg[data-mode="line"]'), stack: q('svg[data-mode="stack"]') },
        cycles: { line: q('svg[data-mode="line"] .v5h-cycle'), stack: q('svg[data-mode="stack"] .v5h-cycle') },
        wraps: { line: q('svg[data-mode="line"] .v5h-wrap'), stack: q('svg[data-mode="stack"] .v5h-wrap') },
        canvas: q<HTMLCanvasElement>(".v5h-canvas"),
      },
      { uid, onProgress: (scroll, morph) => report(scroll, morph) },
    );
    engine.start();
    return () => engine.dispose();
  }, [uid]);

  const Heading = heading;
  const stageId = `${uid}-stage`;
  return (
    <section ref={sectionRef} className={className ? `v5h ${className}` : "v5h"} style={{ "--hero-pin": `${pin}vh` } as CSSProperties}>
      <div id={stageId} className="v5h-stage" suppressHydrationWarning>
        <Heading className="v5h-title">Free money. For everyone.</Heading>
        {MODES.map((mode) => (
          <svg key={mode} className="v5h-svg" data-mode={mode} viewBox={viewBoxAttr(mode)} aria-hidden="true" focusable="false">
            <g className="v5h-wrap">
              <g className="v5h-cycle" dangerouslySetInnerHTML={{ __html: variantMarkup(FIRST_VARIANT, mode, uid) }} />
              <Phrase g={FINAL_FREE} mode={mode} className="v5h-free" />
              <Phrase g={FINAL_EVERYONE} mode={mode} className="v5h-every" />
            </g>
          </svg>
        ))}
        <canvas className="v5h-canvas" aria-hidden="true" />
        <span className="v5h-hint" aria-hidden="true">
          <span />
        </span>
      </div>
      {/* Before first paint: show the cycle layer (the final face stays for no-JS and reduced motion). If the engine
          has not started 6 s later (the script bundle failed), fall back to the final face. */}
      <InlineScript
        html={`(function(){var e=document.getElementById(${JSON.stringify(stageId)});if(e&&!matchMedia("(prefers-reduced-motion: reduce)").matches){e.setAttribute("data-cycle","");setTimeout(function(){if(!e.hasAttribute("data-engine"))e.removeAttribute("data-cycle")},6000)}})()`}
      />
    </section>
  );
}

function Phrase({ g, mode, className }: { g: Geometry; mode: Mode; className: string }) {
  const p = place(metricsOf(g), mode);
  return (
    <g className={className}>
      <path d={g[0]} transform={matrix(p.a)} />
      <path d={g[1]} transform={matrix(p.b)} />
    </g>
  );
}

/** Runs during HTML parsing on a full page load; inert on the client (see Next's "preventing flash" guide). */
function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
