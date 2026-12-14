/**
 * Timing of the "Free money." cycle: which variants play, in what order, and when each one lands.
 *
 * Every variant in the pool plays once per load (106 of the 108 drawn; see SKIP). The index of the variant on screen follows an ease-out curve,
 * i(t) = N (1 - (1 - t / T)^P): about one display frame (~16 ms) per variant at the start, then slower and slower, so
 * the last few hold visibly (≈ 90, 107, 140, 337 ms) before the final face lands at T, like a slot reel running down.
 * With N = 106, T = 3500 and P = 2, half the variants have flashed by within the first second.
 *
 * The order is shuffled every time and always ends on a short, legible run so the landing reads clearly.
 */

import { variantIndex, VARIANT_COUNT } from "./variants";

export const CYCLE_MS = 3500;
const POWER = 2;

/** Shown before hydration and as the first variant of every run: a fat-face serif, as far from the final as it gets. */
export const FIRST_VARIANT = Math.max(0, variantIndex("abril-fatface"));

/**
 * Drawn but never played: a ransom-note lettering next to the words "Free money." reads as a scam, and Stipend's
 * whole pitch rests on trust.
 */
const SKIP = ["ransom-3", "ransom-11"];

/** Candidates for the slow run just before the landing: distinct, legible, unmistakable. */
const FINALE = [
  "led-final", "bungee", "extrude-archivo-black", "cinzel-decorative", "monofett", "silkscreen", "shrikhand",
  "anton", "wire", "faster-one", "stripes-ultra", "rings-bagel-fat-one", "press-start-2p", "bodoni-moda",
  "pixel-archivo-black", "sonsie-one",
];
/** The very last variant before the final face: a serif, script or blackletter, so the grotesk lands with contrast. */
const LAST = ["playfair-black-italic", "unifraktur-maguntia", "great-vibes", "pacifico", "dm-serif-italic", "fraunces-soft"];

function shuffle<T>(a: T[], rnd: () => number) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Variant indices to play, starting with FIRST_VARIANT. */
export function buildSequence(rnd: () => number = Math.random): number[] {
  const idx = (keys: string[]) => keys.map(variantIndex).filter((i) => i >= 0 && i !== FIRST_VARIANT);
  const last = shuffle(idx(LAST), rnd)[0];
  const finale = shuffle(idx(FINALE).filter((i) => i !== last), rnd).slice(0, 4);
  const reserved = new Set([FIRST_VARIANT, last, ...finale, ...SKIP.map(variantIndex)]);
  const rest = shuffle(
    Array.from({ length: VARIANT_COUNT }, (_, i) => i).filter((i) => !reserved.has(i)),
    rnd,
  );
  return [FIRST_VARIANT, ...rest, ...finale, last];
}

/** Start time (ms) of each entry of a sequence of length n; the final face lands at CYCLE_MS. */
export function startTimes(n: number): number[] {
  return Array.from({ length: n }, (_, k) => CYCLE_MS * (1 - Math.pow(1 - k / n, 1 / POWER)));
}

/** Vertical offset (in cap heights, negative = up) of the final face t ms after it lands: drops in and settles. */
export function settle(t: number) {
  if (t >= 520) return 0;
  const s = t / 1000;
  return -0.05 * Math.exp(-s / 0.075) * Math.cos((s * 2 * Math.PI) / 0.24);
}
