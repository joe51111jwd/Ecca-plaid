/**
 * SVG markup for each variant of the "Free money." cycle.
 *
 * Real typefaces are plain fills of their outlines. The abstract letterings either restyle a typeface's outline
 * (hairline, dotted, double line, inline rings, stepped extrusion, echo, stripes, hatching, a stencil slit, slices,
 * an offset shadow, a wireframe of the points) or draw a coarse bitmap of the words as LED dots, pixels, halftone,
 * squares, plus signs, bars or scanlines. Everything is one colour (currentColor) on the hero ground; the "ground"
 * fills knock shapes out in the background colour, which is safe because the stage is a flat colour.
 *
 * The functions here are pure, so the same markup renders on the server (first paint) and in the browser.
 */

import { BITMAPS, GEOMETRY, VARIANTS, VARIANT_KEYS, WIRE, type Bitmap, type Grid } from "./hero-data";
import { matrix, metricsOf, place, type Metrics, type Mode } from "./layout";

const GROUND = 'style="fill:var(--hero-ground)"';
const GROUND_STROKE = 'style="stroke:var(--hero-ground)"';
const r1 = (v: number) => Math.round(v * 10) / 10;

type Word = { d: string; x0: number; y0: number; x1: number; y1: number };
type Source = { a: Word; b: Word; m: Metrics };

/* ------------------------------------------------------------------------------------------------------------ */
/* Path-based kinds                                                                                              */

type Styler = (w: Word, id: string, cap: number) => string;

/** Lines across a word's box: horizontal (angle 0), vertical, or 45 degrees, `pitch` apart, clipped to the box. */
function lines(w: Word, pitch: number, dir: "h" | "v" | "d") {
  const pad = 2;
  const x0 = w.x0 - pad, x1 = w.x1 + pad, y0 = w.y0 - pad, y1 = w.y1 + pad;
  let d = "";
  if (dir === "h") for (let y = Math.ceil(y0 / pitch) * pitch; y <= y1; y += pitch) d += `M${r1(x0)} ${r1(y)}H${r1(x1)}`;
  else if (dir === "v") for (let x = Math.ceil(x0 / pitch) * pitch; x <= x1; x += pitch) d += `M${r1(x)} ${r1(y0)}V${r1(y1)}`;
  else {
    // x - y = c, clipped to the box
    for (let c = Math.ceil((x0 - y1) / pitch) * pitch; c <= x1 - y0; c += pitch) {
      const ax = Math.max(x0, y0 + c), bx = Math.min(x1, y1 + c);
      if (bx <= ax) continue;
      d += `M${r1(ax)} ${r1(ax - c)}L${r1(bx)} ${r1(bx - c)}`;
    }
  }
  return d;
}

const STYLERS: Record<string, Styler> = {
  fill: (w) => `<path d="${w.d}"/>`,
  line: (w) => `<path d="${w.d}" fill="none" stroke="currentColor" stroke-width="1.4" vector-effect="non-scaling-stroke"/>`,
  dots: (w) =>
    `<path d="${w.d}" fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-dasharray="0 23"/>`,
  double: (w, id) =>
    `<defs><path id="${id}" d="${w.d}"/></defs><g fill="none" stroke-linejoin="round">` +
    `<use href="#${id}" stroke="currentColor" stroke-width="26"/><use href="#${id}" ${GROUND_STROKE} stroke-width="16"/></g>`,
  rings: (w, id) =>
    `<defs><path id="${id}" d="${w.d}"/><clipPath id="${id}c"><use href="#${id}"/></clipPath></defs>` +
    `<g clip-path="url(#${id}c)" fill="none" stroke-linejoin="round">` +
    [44, 34, 24, 14, 4].map((sw, i) => `<use href="#${id}" ${i % 2 ? GROUND_STROKE : 'stroke="currentColor"'} stroke-width="${sw}"/>`).join("") +
    `</g>`,
  extrude: (w, id) => {
    // a stack of plates, each edged in the ground colour so the steps read as steps
    let s = `<defs><path id="${id}" d="${w.d}"/></defs><g ${GROUND_STROKE} stroke-width="2.4" stroke-linejoin="round">`;
    for (let k = 6; k >= 1; k--) s += `<use href="#${id}" x="${k * 8}" y="${k * 8}"/>`;
    return s + `</g><path d="${w.d}" ${GROUND} stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
  },
  echo: (w, id) => {
    let s = `<defs><path id="${id}" d="${w.d}"/></defs><g fill="none" stroke="currentColor" stroke-width="1.2" vector-effect="non-scaling-stroke">`;
    for (let k = 4; k >= 1; k--) s += `<use href="#${id}" y="${-k * 30}" opacity="${r1(1 - k * 0.2)}"/>`;
    return s + `</g><use href="#${id}"/>`;
  },
  stripes: (w) => `<path d="${w.d}"/><path d="${lines(w, 24, "h")}" ${GROUND_STROKE} stroke-width="10"/>`,
  vstripes: (w) => `<path d="${w.d}"/><path d="${lines(w, 15, "v")}" ${GROUND_STROKE} stroke-width="6"/>`,
  hatch: (w) => `<path d="${w.d}"/><path d="${lines(w, 19, "d")}" ${GROUND_STROKE} stroke-width="7"/>`,
  scan: (w) => `<path d="${w.d}"/><path d="${lines(w, 17, "h")}" ${GROUND_STROKE} stroke-width="12"/>`,
  cut: (w, _id, cap) => {
    const y = -cap * 0.37, h = cap * 0.065;
    return `<path d="${w.d}"/><path d="M${r1(w.x0 - 4)} ${r1(y - h / 2)}H${r1(w.x1 + 4)}v${r1(h)}H${r1(w.x0 - 4)}z" ${GROUND}/>`;
  },
  slice: (w, id) => {
    // the word cut into horizontal bands with thin gaps, alternate bands slid left and right
    const bands = 4, gap = 5;
    const top = w.y0 - 1, bh = (w.y1 + 1 - top) / bands;
    let s = `<defs><path id="${id}" d="${w.d}"/>`;
    for (let i = 0; i < bands; i++)
      s += `<clipPath id="${id}b${i}"><rect x="${r1(w.x0 - 80)}" y="${r1(top + i * bh + (i ? gap / 2 : 0))}" width="${r1(w.x1 - w.x0 + 160)}" height="${r1(bh - gap)}"/></clipPath>`;
    s += `</defs>`;
    for (let i = 0; i < bands; i++) s += `<g clip-path="url(#${id}b${i})"><use href="#${id}" x="${(i % 2 ? -1 : 1) * 22}"/></g>`;
    return s;
  },
  shadow: (w, id) =>
    `<defs><path id="${id}" d="${w.d}"/></defs><use href="#${id}" x="24" y="20" fill="none" stroke="currentColor" stroke-width="1.3" vector-effect="non-scaling-stroke"/><use href="#${id}"/>`,
};

/* ------------------------------------------------------------------------------------------------------------ */
/* Bitmap-based kinds                                                                                            */

type Cells = { cell: number; levels: number; gx0: number; gy0: number; cols: number; rows: number; v: Uint8Array };

function decode(grid: Grid, cell: number, levels: number): Cells {
  const [gx0, gy0, cols, rows, data] = grid;
  const v = new Uint8Array(cols * rows);
  if (levels === 1) {
    for (let i = 0; i < v.length; i++) v[i] = (parseInt(data[i >> 2], 16) >> (3 - (i & 3))) & 1;
  } else {
    for (let i = 0; i < v.length; i++) v[i] = data.charCodeAt(i) - 48;
  }
  return { cell, levels, gx0, gy0, cols, rows, v };
}

/** Horizontal (or vertical) runs of lit cells: [col, row, length]. */
function runs(c: Cells, vertical: boolean) {
  const out: [number, number, number][] = [];
  const [outer, inner] = vertical ? [c.cols, c.rows] : [c.rows, c.cols];
  for (let o = 0; o < outer; o++) {
    let start = -1;
    for (let i = 0; i <= inner; i++) {
      const on = i < inner && (vertical ? c.v[i * c.cols + o] : c.v[o * c.cols + i]) > 0;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        out.push(vertical ? [o, start, i - start] : [start, o, i - start]);
        start = -1;
      }
    }
  }
  return out;
}

function each(c: Cells, fn: (cx: number, cy: number, level: number) => string) {
  let d = "";
  for (let j = 0; j < c.rows; j++)
    for (let i = 0; i < c.cols; i++) {
      const lv = c.v[j * c.cols + i];
      if (lv) d += fn((c.gx0 + i + 0.5) * c.cell, (c.gy0 + j + 0.5) * c.cell, lv / c.levels);
    }
  return d;
}

const circle = (cx: number, cy: number, r: number) =>
  `M${r1(cx - r)} ${r1(cy)}a${r1(r)} ${r1(r)} 0 1 0 ${r1(2 * r)} 0a${r1(r)} ${r1(r)} 0 1 0 ${r1(-2 * r)} 0z`;
const rect = (x: number, y: number, w: number, h: number) => `M${r1(x)} ${r1(y)}h${r1(w)}v${r1(h)}h${r1(-w)}z`;

type Painter = (c: Cells) => string;
const PAINTERS: Record<string, Painter> = {
  led: (c) => `<path d="${each(c, (x, y) => circle(x, y, c.cell * 0.38))}"/>`,
  hollow: (c) =>
    `<path d="${each(c, (x, y) => circle(x, y, c.cell * 0.3))}" fill="none" stroke="currentColor" stroke-width="${r1(c.cell * 0.13)}"/>`,
  pixel: (c) => `<path d="${runs(c, false).map(([i, j, n]) => rect((c.gx0 + i) * c.cell, (c.gy0 + j) * c.cell, n * c.cell, c.cell)).join("")}"/>`,
  tone: (c) => `<path d="${each(c, (x, y, t) => circle(x, y, c.cell * 0.6 * Math.sqrt(t)))}"/>`,
  squares: (c) =>
    `<path d="${each(c, (x, y, t) => {
      const s = c.cell * 0.95 * Math.sqrt(t);
      return rect(x - s / 2, y - s / 2, s, s);
    })}"/>`,
  plus: (c) =>
    `<path d="${each(c, (x, y) => {
      const a = c.cell * 0.4, t = c.cell * 0.11;
      return rect(x - a, y - t, 2 * a, 2 * t) + rect(x - t, y - a, 2 * t, a - t) + rect(x - t, y + t, 2 * t, a - t);
    })}"/>`,
  bars: (c) =>
    `<path d="${runs(c, true).map(([i, j, n]) => rect((c.gx0 + i + 0.33) * c.cell, (c.gy0 + j) * c.cell, c.cell * 0.34, n * c.cell)).join("")}"/>`,
  rows: (c) =>
    `<path d="${runs(c, false).map(([i, j, n]) => rect((c.gx0 + i) * c.cell, (c.gy0 + j + 0.32) * c.cell, n * c.cell, c.cell * 0.36)).join("")}"/>`,
};

function inkBox(c: Cells) {
  let i0 = c.cols, i1 = -1, j0 = c.rows, j1 = -1;
  for (let j = 0; j < c.rows; j++)
    for (let i = 0; i < c.cols; i++)
      if (c.v[j * c.cols + i]) {
        i0 = Math.min(i0, i);
        i1 = Math.max(i1, i);
        j0 = Math.min(j0, j);
        j1 = Math.max(j1, j);
      }
  return { x0: (c.gx0 + i0) * c.cell, x1: (c.gx0 + i1 + 1) * c.cell, y0: (c.gy0 + j0) * c.cell, y1: (c.gy0 + j1 + 1) * c.cell };
}

/* ------------------------------------------------------------------------------------------------------------ */

export const VARIANT_COUNT = VARIANTS.length;
export const variantIndex = (key: string) => VARIANT_KEYS.indexOf(key);

function wordsOf(index: number): { src: Source; inner: (w: Word, which: 0 | 1, id: string) => string } {
  const [kind, ref] = VARIANTS[index];
  const painter = PAINTERS[kind];
  if (painter) {
    const bm: Bitmap = BITMAPS[ref];
    const cells = [decode(bm[2], bm[0], bm[1]), decode(bm[3], bm[0], bm[1])] as const;
    const ba = inkBox(cells[0]), bb = inkBox(cells[1]);
    return {
      src: {
        a: { d: "", ...ba },
        b: { d: "", ...bb },
        m: { ax0: ba.x0, ax1: ba.x1, ay0: ba.y0, ay1: ba.y1, bx0: bb.x0, bx1: bb.x1, by0: bb.y0, by1: bb.y1, cap: bm[4] },
      },
      inner: (_w, which) => painter(cells[which]),
    };
  }
  const g = GEOMETRY[ref];
  const src: Source = {
    a: { d: g[0], x0: g[2], y0: g[3], x1: g[4], y1: g[5] },
    b: { d: g[1], x0: g[6], y0: g[7], x1: g[8], y1: g[9] },
    m: metricsOf(g),
  };
  if (kind === "wire") {
    return {
      src,
      inner: (w, which) =>
        `<path d="${w.d}" fill="none" stroke="currentColor" stroke-width="1.3" vector-effect="non-scaling-stroke"/>` +
        `<path d="${WIRE[which * 2]}" fill="none" stroke="currentColor" stroke-width="0.8" opacity="0.6" vector-effect="non-scaling-stroke"/>` +
        `<path d="${WIRE[which * 2 + 1]}"/>`,
    };
  }
  const styler = STYLERS[kind] ?? STYLERS.fill;
  return { src, inner: (w, _which, id) => styler(w, id, g[10]) };
}

/** Markup of one variant laid out in `mode`. `prefix` keeps ids unique on the page. */
export function variantMarkup(index: number, mode: Mode, prefix: string): string {
  const { src, inner } = wordsOf(index);
  const p = place(src.m, mode);
  const id = `${prefix}${mode[0]}${index}`;
  return (
    `<g transform="${matrix(p.a)}">${inner(src.a, 0, `${id}a`)}</g>` +
    `<g transform="${matrix(p.b)}">${inner(src.b, 1, `${id}b`)}</g>`
  );
}
