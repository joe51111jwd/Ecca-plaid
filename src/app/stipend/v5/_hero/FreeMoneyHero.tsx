"use client";

import "@fontsource-variable/schibsted-grotesk";
import "./hero.css";
import { useEffectEvent, useId, useLayoutEffect, useRef, type CSSProperties } from "react";
import { FIRST_VARIANT } from "./cycle";
import { HeroEngine } from "./engine";
import { FINAL_EVERYONE, FINAL_FREE, type Geometry } from "./hero-data";
import { matrix, metricsOf, place, svgWidth, viewBoxAttr, type Mode } from "./layout";
import { DEFAULT_HERO, FACE_IDS, HERO_STORE } from "./prefs";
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
/** Share of the screen's width each frame's SVG may take (hero.css keeps the same as a fallback). */
const WIDTH_VW: Record<Mode, number> = { line: 88, stack: 88 };

/**
 * Sections 1 and 2 of the Stipend v5 page, as one pinned stage: "Free money." is on screen from the first paint, holds,
 * spins through ~100 typefaces and letterings and lands on tall, stretched capitals ("FREE MONEY.", in outline by
 * default); scrolling warps it into "FOR EVERYONE." (the warp and the face style can be changed with the colour tuner).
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
      {/* data-cycle is on from the server, so even a paint mid-stream shows the first variant, never the final face. */}
      <div id={stageId} className="v5h-stage" data-face={DEFAULT_HERO.face} data-cycle="" suppressHydrationWarning>
        <Heading className="v5h-title">Free money. For everyone.</Heading>
        {MODES.map((mode) => (
          <svg
            key={mode}
            className="v5h-svg"
            data-mode={mode}
            viewBox={viewBoxAttr(mode)}
            style={{ width: svgWidth(mode, WIDTH_VW[mode]) }}
            aria-hidden="true"
            focusable="false"
          >
            <g className="v5h-wrap">
              <g className="v5h-cycle" dangerouslySetInnerHTML={{ __html: variantMarkup(FIRST_VARIANT, mode, uid) }} />
              <Phrase g={FINAL_FREE} mode={mode} className="v5h-free" />
              <Phrase g={FINAL_FREE} mode={mode} className="v5h-fill" />
              <Phrase g={FINAL_EVERYONE} mode={mode} className="v5h-every" />
            </g>
          </svg>
        ))}
        <canvas className="v5h-canvas" aria-hidden="true" />
        <span className="v5h-hint" aria-hidden="true">
          <span />
        </span>
      </div>
      {/* Right after the stage is parsed: pick the saved face style (URL first) and note the time, so the engine's opening
          hold counts from the first paint. With reduced motion the final face shows at once (hero.css does the same
          before this runs, and without JavaScript); if the engine has not started 6 s later (the script bundle failed),
          fall back to the final face. */}
      <InlineScript
        html={`(function(){var e=document.getElementById(${JSON.stringify(stageId)});if(!e)return;var F=${JSON.stringify(FACE_IDS)};try{var u=new URLSearchParams(location.search).get("face"),s=JSON.parse(localStorage.getItem(${JSON.stringify(HERO_STORE)})||"null"),f=F.indexOf(u)>=0?u:s&&F.indexOf(s.face)>=0?s.face:null;if(f)e.setAttribute("data-face",f)}catch(x){}if(matchMedia("(prefers-reduced-motion: reduce)").matches){e.removeAttribute("data-cycle");return}e.setAttribute("data-t0",String(performance.now()));setTimeout(function(){if(!e.hasAttribute("data-engine"))e.removeAttribute("data-cycle")},6000)})()`}
      />
    </section>
  );
}

function Phrase({ g, mode, className }: { g: Geometry; mode: Mode; className: string }) {
  const p = place(metricsOf(g), mode, true);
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
