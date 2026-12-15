/**
 * Shared layout for the hero's words, used by the SVG cycle, the final face and the morph canvas, so all three put
 * every glyph on exactly the same pixels.
 *
 * Data units (see hero-data.ts): one-line ink width 2000, centred on x = 0, baseline y = 0, y down. Every variant is
 * laid out into one of two frames:
 *   "line"  one line, the cap band centred on (0, 0). Used on landscape screens.
 *   "stack" two lines ("Free" over "money."), the widest line 2000 wide, the block centred on (0, 0). Used on
 *           portrait screens, where a single line would be only ~11% of the width tall.
 *
 * The cycle's variants are sized against a reference face (CYCLE_REF). The end font (fonts.ts) can be switched, so
 * the frames are fixed (INK_H) and every end font is fitted into them: each phrase as wide as the frame (or less if
 * it would be taller than the frame allows) and its ink centred, so the cycle never changes size with the end font.
 */

import type { Geometry } from "./hero-data";
import { CYCLE_REF } from "./hero-data";

export type Mode = "line" | "stack";

/** Portrait screens stack the words. Kept in sync with the CSS in hero.css. */
export const STACK_QUERY = "(max-aspect-ratio: 4/5)";

/** Width of the frame in data units (= the final face's ink width). */
export const FRAME_W = 2000;
/**
 * Height of the ink block each frame is built around, in data units. Fixed (it was the tall condensed capitals the
 * hero first landed on), so the frames, the screen share and the cycle's size stay put whichever end font is chosen;
 * the end fonts are all shorter than this at full width.
 */
const INK_H: Record<Mode, number> = { line: 779.3, stack: 2894.9 };
/** Baseline-to-baseline distance of the stack, in cap heights. */
const STACK_PITCH = 1.1;
/**
 * Least clear space between the ink of line 1 and the ink of line 2, in cap heights. Faces whose lowercase are as tall
 * as their caps (Syncopate, Bungee, Monofett) or whose letters grow along the word (crescendo) would otherwise touch
 * or overlap at STACK_PITCH. The end fonts keep STACK_PITCH - 1 cap heights of clear space at least.
 */
const STACK_MIN_GAP = 0.2;
/** A variant's cap height may be at most this many times the reference face's in the stack (as in the generator). */
const STACK_CAP_MAX = 1.6;

/** A word's placement: x' = s * x + tx, y' = s * y + ty. */
export type Place = readonly [s: number, tx: number, ty: number];
export type Placement = { a: Place; b: Place };

/** The parts of a geometry the layout needs: each word's ink box and the cap height. */
export type Metrics = {
  ax0: number;
  ax1: number;
  ay0: number;
  ay1: number;
  bx0: number;
  bx1: number;
  by0: number;
  by1: number;
  cap: number;
};

export function metricsOf(g: Geometry): Metrics {
  return { ax0: g[2], ax1: g[4], ay0: g[3], ay1: g[5], bx0: g[6], bx1: g[8], by0: g[7], by1: g[9], cap: g[10] };
}

function stackScale(m: Metrics, capLimit: number) {
  const w = Math.max(m.ax1 - m.ax0, m.bx1 - m.bx0);
  return Math.min(FRAME_W / w, capLimit / m.cap);
}

/**
 * Vertical centre of an ink block from `top` to `bottom` (baseline at 0 in between): descenders (the y of "money" and
 * "everyone") count half, so the letters sit where the eye puts the centre instead of riding up over their tails.
 */
const opticalMid = (top: number, bottom: number) => (top + (bottom > 0 ? bottom / 2 : bottom)) / 2;

/**
 * Lays out a phrase in `mode`. Cycle variants (the default) keep the reference face's cap band centred and are held to
 * a cap height relative to it in the stack; the end font's phrases (`final`) fill the frame's width (at most INK_H
 * tall) with their ink centred.
 */
export function place(m: Metrics, mode: Mode, final = false): Placement {
  if (mode === "line") {
    if (!final) {
      const t: Place = [1, 0, m.cap / 2];
      return { a: t, b: t };
    }
    const top = Math.min(m.ay0, m.by0);
    const bottom = Math.max(m.ay1, m.by1);
    const s = Math.min(FRAME_W / (Math.max(m.ax1, m.bx1) - Math.min(m.ax0, m.bx0)), INK_H.line / (bottom - top));
    const t: Place = [s, 0, -s * opticalMid(top, bottom)];
    return { a: t, b: t };
  }
  if (!final) {
    const s = stackScale(m, CYCLE_REF[1] * STACK_CAP_MAX);
    const pitch = Math.max(m.cap * STACK_PITCH, m.ay1 - m.by0 + m.cap * STACK_MIN_GAP);
    const y1 = (m.cap - pitch) / 2; // baseline of line 1, block centred on the caps of line 1 .. baseline of line 2
    return {
      a: [s, (-s * (m.ax0 + m.ax1)) / 2, s * y1],
      b: [s, (-s * (m.bx0 + m.bx1)) / 2, s * (y1 + pitch)],
    };
  }
  const pitch = Math.max(m.cap * STACK_PITCH, m.ay1 - m.by0 + m.cap * (STACK_PITCH - 1));
  const top = Math.min(m.ay0, m.by0 + pitch);
  const bottom = Math.max(m.ay1, m.by1 + pitch);
  const s = Math.min(stackScale(m, Infinity), INK_H.stack / (bottom - top));
  const y1 = -opticalMid(top - pitch, bottom - pitch) - pitch; // baseline of line 1 (opticalMid works about line 2's)
  return {
    a: [s, (-s * (m.ax0 + m.ax1)) / 2, s * y1],
    b: [s, (-s * (m.bx0 + m.bx1)) / 2, s * (y1 + pitch)],
  };
}

/** An end font's tallest cap height in `mode` (data units): sets its outline stroke, the landing bounce and the warp. */
export const finalCap = (phrases: readonly Geometry[], mode: Mode) =>
  Math.max(...phrases.map((g) => place(metricsOf(g), mode, true).a[0] * g[10]));

/** The SVG viewBox of each frame: the frame's width, and a height that holds the final face with room around it. */
export const VIEWBOX: Record<Mode, readonly [number, number, number, number]> = {
  line: [-FRAME_W / 2, -INK_H.line, FRAME_W, INK_H.line * 2],
  stack: [-FRAME_W / 2, -INK_H.stack * 0.75, FRAME_W, INK_H.stack * 1.5],
};

/**
 * Most of the screen's height the final face's ink may take, per frame. With the width share in hero.css this sets the
 * SVG's width: min(share of the width, this share of the height turned into a width).
 */
const MAX_INK_SVH: Record<Mode, number> = { line: 0.6, stack: 0.66 };

/** CSS width of each frame's SVG: as wide as hero.css allows, but never taller than MAX_INK_SVH of the screen. */
export const svgWidth = (mode: Mode, vw: number) =>
  `min(${vw}vw, ${Math.round(((MAX_INK_SVH[mode] * FRAME_W) / INK_H[mode]) * 10000) / 100}svh)`;

export const viewBoxAttr = (mode: Mode) => VIEWBOX[mode].map((v) => Math.round(v * 10) / 10).join(" ");

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const matrix = (p: Place) => `matrix(${r3(p[0])} 0 0 ${r3(p[0])} ${r3(p[1])} ${r3(p[2])})`;
