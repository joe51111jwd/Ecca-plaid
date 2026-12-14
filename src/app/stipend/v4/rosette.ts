/*
 * Stipend's engraving: guilloché bands like the rosettes on a banknote or a share certificate.
 * Each band is a set of closed curves around one centre; offsetting the phase of each curve weaves them
 * into a lattice. Pure functions, so the same spec always draws the same lines.
 */

export type Band =
  /** A woven ring: sine waves around a circle, each line a little out of phase with the last. */
  | { kind: "weave"; r: number; amp: number; freq: number; lines: number; wobble?: readonly [number, number] }
  /** Lens shapes: a woven ring whose amplitude swells and pinches around the circle. */
  | { kind: "lens"; r: number; amp: number; freq: number; env: number; lines: number }
  /** Petals: scalloped curves nested inside each other with a slight twist. */
  | { kind: "petal"; r: number; amp: number; petals: number; lines: number };

const TAU = Math.PI * 2;

/** SVG path data for each line of a band, centred on (c, c). */
export function bandPaths(b: Band, c: number): string[] {
  const freq = b.kind === "petal" ? b.petals : b.freq;
  const steps = Math.max(720, freq * 22);
  const out: string[] = [];
  for (let k = 0; k < b.lines; k++) {
    const phase = (k * TAU) / b.lines;
    let d = "";
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * TAU;
      let r: number;
      let a = t;
      if (b.kind === "weave") {
        r = b.r + b.amp * Math.sin(b.freq * t + phase) + (b.wobble ? b.wobble[0] * Math.sin(b.wobble[1] * t) : 0);
      } else if (b.kind === "lens") {
        r = b.r + b.amp * Math.sin(b.freq * t + phase) * Math.cos(b.env * t);
      } else {
        const s = 1 - k * 0.028;
        r = s * (b.r + b.amp * Math.pow(Math.abs(Math.cos((b.petals * t) / 2)), 0.75));
        a = t + k * 0.018;
      }
      d += `${i ? "L" : "M"}${(c + r * Math.cos(a)).toFixed(1)} ${(c + r * Math.sin(a)).toFixed(1)}`;
    }
    out.push(`${d}Z`);
  }
  return out;
}

/** The large rosette behind the hero, on a 1000 × 1000 field. */
export const HERO_ROSETTE: readonly Band[] = [
  { kind: "weave", r: 452, amp: 20, freq: 48, lines: 18, wobble: [6, 16] },
  { kind: "lens", r: 372, amp: 34, freq: 24, env: 8, lines: 16 },
  { kind: "petal", r: 214, amp: 78, petals: 12, lines: 12 },
  { kind: "weave", r: 150, amp: 8, freq: 60, lines: 10 },
];

/** The woven ring inside the seal, on a 200 × 200 field. */
export const SEAL_ROSETTE: readonly Band[] = [{ kind: "weave", r: 61, amp: 3.2, freq: 40, lines: 8 }];
