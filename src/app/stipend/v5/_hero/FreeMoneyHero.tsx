"use client";

import "@fontsource-variable/schibsted-grotesk";
import "./hero.css";
import { useEffectEvent, useId, useLayoutEffect, useRef, type CSSProperties } from "react";
import { FIRST_BY_KIND } from "./cycle";
import { HeroEngine } from "./engine";
import { DEFAULT_FINAL, DEFAULT_FONT, FONT_IDS, FONT_SWITCHING, FONTS, fontInfo, type FontKind } from "./fonts";
import type { Geometry } from "./hero-data";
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
const DEFAULT_KIND = fontInfo(DEFAULT_FONT).kind;
/**
 * The first variant(s) rendered on the server. Where the end font can be chosen, both kinds' first faces are there and
 * hero.css shows the one for the stage's data-first (the pre-paint script sets it from the saved choice); otherwise
 * only the default's.
 */
const FIRST_KINDS: FontKind[] = FONT_SWITCHING ? [DEFAULT_KIND, DEFAULT_KIND === "serif" ? "sans" : "serif"] : [DEFAULT_KIND];
/** End fonts whose first face is the "sans" one (for the pre-paint script). */
const SANS_FONTS = FONTS.filter((f) => f.kind === "sans").map((f) => f.id);

/**
 * Sections 1 and 2 of the Stipend v5 page, as one pinned stage: "Free money." is on screen from the first paint, holds,
 * spins through ~100 typefaces and letterings and lands on the end font (Instrument Serif italic by default, solid);
 * scrolling warps it into "For everyone." in the same font. The end font, the warp and the face style can be changed
 * with the colour tuner (fonts.ts, prefs.ts).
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
      <div
        id={stageId}
        className="v5h-stage"
        data-face={DEFAULT_HERO.face}
        data-font={DEFAULT_FONT}
        data-first={DEFAULT_KIND}
        data-cycle=""
        suppressHydrationWarning
      >
        {/* First thing in the stage, before any of its layers is parsed, so no frame can show a layer the saved choices
            would hide: pick the saved face style and end font (URL first) and note the time, so the engine's opening
            hold counts from the first paint. Another end font than the default marks the stage data-font-wait, which
            keeps the final face hidden until the engine has its outlines (never a flash of the default), and shows that
            font's first cycle face. With reduced motion the final face shows at once (hero.css does the same without
            JavaScript); if the engine has not started 6 s later (the script bundle failed), fall back to the final
            face, unless another end font was chosen and the first face is still up: then that stays (the default
            font would be a flash of the wrong end font if the engine is only slow, not failed). */}
        <InlineScript html={prePaint(stageId)} />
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
              <g
                className="v5h-cycle"
                dangerouslySetInnerHTML={{
                  __html: FIRST_KINDS.map(
                    (kind) => `<g data-first="${kind}">${variantMarkup(FIRST_BY_KIND[kind], mode, `${uid}${kind}`)}</g>`,
                  ).join(""),
                }}
              />
              <Phrase g={DEFAULT_FINAL.free} mode={mode} className="v5h-free" />
              <Phrase g={DEFAULT_FINAL.free} mode={mode} className="v5h-fill" />
              <Phrase g={DEFAULT_FINAL.every} mode={mode} className="v5h-every" />
            </g>
          </svg>
        ))}
        <canvas className="v5h-canvas" aria-hidden="true" />
        <span className="v5h-hint" aria-hidden="true">
          <span />
        </span>
      </div>
    </section>
  );
}

function prePaint(stageId: string) {
  const fonts = FONT_SWITCHING
    ? `var N=${JSON.stringify(FONT_IDS)},S=${JSON.stringify(SANS_FONTS)},n=p.get("font"),o=N.indexOf(n)>=0?n:s&&N.indexOf(s.font)>=0?s.font:null;if(o){e.setAttribute("data-first",S.indexOf(o)>=0?"sans":"serif");if(o!==${JSON.stringify(DEFAULT_FONT)})e.setAttribute("data-font-wait","")}`
    : "";
  return (
    `(function(){var e=document.getElementById(${JSON.stringify(stageId)});if(!e)return;var F=${JSON.stringify(FACE_IDS)};` +
    `try{var p=new URLSearchParams(location.search),u=p.get("face"),s=JSON.parse(localStorage.getItem(${JSON.stringify(HERO_STORE)})||"null"),` +
    `f=F.indexOf(u)>=0?u:s&&F.indexOf(s.face)>=0?s.face:null;if(f)e.setAttribute("data-face",f);${fonts}}catch(x){}` +
    `if(matchMedia("(prefers-reduced-motion: reduce)").matches)e.removeAttribute("data-cycle");else e.setAttribute("data-t0",String(performance.now()));` +
    `setTimeout(function(){if(!e.hasAttribute("data-engine")&&!(e.hasAttribute("data-font-wait")&&e.hasAttribute("data-cycle"))){e.removeAttribute("data-cycle");e.removeAttribute("data-font-wait")}},6000)})()`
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
