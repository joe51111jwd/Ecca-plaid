/**
 * Shared layout for the hero's words, used by the SVG cycle, the final face and the morph canvas, so all three put
 * every glyph on exactly the same pixels.
 *
 * Data units (see hero-data.ts): one-line ink width 2000, centred on x = 0, baseline y = 0, y down. Every variant is
 * laid out into one of two frames:
 *   "line"  one line, the cap band centred on (0, 0). Used on landscape screens.
 *   "stack" two lines ("Free" over "money."), the widest line 2000 wide, the block centred on (0, 0). Used on
 *           portrait screens, where a single line would be only ~11% of the width tall.
 */

import type { Geometry } from "./hero-data";
import { FINAL_FREE } from "./hero-data";

export type Mode = "line" | "stack";

/** Portrait screens stack the words. Kept in sync with the CSS in hero.css. */
export const STACK_QUERY = "(max-aspect-ratio: 4/5)";

/** Width of the frame in data units (= the final face's ink width). */
export const FRAME_W = 2000;
/** Baseline-to-baseline distance of the stack, in cap heights. */
const STACK_PITCH = 1.12;
/**
 * Least clear space between the ink of line 1 and the ink of line 2, in cap heights. Faces whose lowercase are as tall
 * as their caps (Syncopate, Bungee, Monofett) or whose letters grow along the word (crescendo) would otherwise touch
 * or overlap at STACK_PITCH; the final face is far from this limit, so its stack is unchanged.
 */
const STACK_MIN_GAP = 0.2;
/** A variant's cap height may be at most this many times the final face's in the stack (as in the generator). */
const STACK_CAP_MAX = 1.6;

/** A word's placement: x' = s * x + tx, y' = s * y + ty. */
export type Place = readonly [s: number, tx: number, ty: number];
export type Placement = { a: Place; b: Place };

/** The parts of a geometry the layout needs: the horizontal ink extents, the ink bottom of word 1, the ink top of word 2
 * and the cap height. */
export type Metrics = {
  ax0: number;
  ax1: number;
  ay1: number;
  bx0: number;
  bx1: number;
  by0: number;
  cap: number;
};

export function metricsOf(g: Geometry): Metrics {
  return { ax0: g[2], ax1: g[4], ay1: g[5], bx0: g[6], bx1: g[8], by0: g[7], cap: g[10] };
}

function stackScale(m: Metrics, capLimit: number) {
  const w = Math.max(m.ax1 - m.ax0, m.bx1 - m.bx0);
  return Math.min(FRAME_W / w, capLimit / m.cap);
}

const FINAL_M = metricsOf(FINAL_FREE);
/** The final face's cap height in each frame. */
export const FINAL_CAP: Record<Mode, number> = {
  line: FINAL_M.cap,
  stack: FINAL_M.cap * stackScale(FINAL_M, Infinity),
};

export function place(m: Metrics, mode: Mode): Placement {
  if (mode === "line") {
    const t: Place = [1, 0, m.cap / 2];
    return { a: t, b: t };
  }
  const s = stackScale(m, FINAL_CAP.stack * STACK_CAP_MAX);
  const pitch = Math.max(m.cap * STACK_PITCH, m.ay1 - m.by0 + m.cap * STACK_MIN_GAP);
  const y1 = (m.cap - pitch) / 2; // baseline of line 1, block centred on the caps of line 1 .. baseline of line 2
  return {
    a: [s, (-s * (m.ax0 + m.ax1)) / 2, s * y1],
    b: [s, (-s * (m.bx0 + m.bx1)) / 2, s * (y1 + pitch)],
  };
}

/** The SVG viewBox of each frame: the frame's width, and a height that holds the final face with room around it. */
export const VIEWBOX: Record<Mode, readonly [number, number, number, number]> = {
  line: [-FRAME_W / 2, -FINAL_CAP.line, FRAME_W, FINAL_CAP.line * 2],
  stack: [-FRAME_W / 2, -FINAL_CAP.stack * (1 + STACK_PITCH) * 0.75, FRAME_W, FINAL_CAP.stack * (1 + STACK_PITCH) * 1.5],
};

export const viewBoxAttr = (mode: Mode) => VIEWBOX[mode].map((v) => Math.round(v * 10) / 10).join(" ");

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const matrix = (p: Place) => `matrix(${r3(p[0])} 0 0 ${r3(p[0])} ${r3(p[1])} ${r3(p[2])})`;
