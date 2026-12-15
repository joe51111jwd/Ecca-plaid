/**
 * Timing of the "Free money." cycle: which variants play, in what order, and when each one lands.
 *
 * Every variant in the pool plays once per load (106 of the 108 drawn; see SKIP). The first variant is already on
 * screen at first paint and holds still for HOLD_MS. Then the reel runs for RUN_MS: the index of the variant on screen
 * follows an S-curve, i(t) = N s(t / RUN_MS) with s(u) = 10u^3 - 15u^4 + 6u^5, so it picks up speed gradually (the
 * first faces hold ~340, 90, 60 ms), runs at about one display frame per variant through the middle, and slows down
 * again the same way, the last face holding ~340 ms before the final face ticks in at CYCLE_MS.
 *
 * The order is shuffled every time and always ends on a short, legible run so the landing reads clearly.
 */

import { variantIndex, VARIANT_COUNT } from "./variants";

/** The first variant holds this long (ms) before the reel starts. */
export const HOLD_MS = 600;
/** The reel itself (ms). */
export const RUN_MS = 3500;
/** When the final face lands (ms after the engine starts). */
export const CYCLE_MS = HOLD_MS + RUN_MS;

/** The reel's progress: an S-curve (smootherstep), 0 at u = 0 and 1 at u = 1, flat at both ends. */
const reel = (u: number) => u * u * u * (10 + u * (6 * u - 15));

/** Shown before hydration and as the first variant of every run: a fat-face serif, as far from the final as it gets. */
export const FIRST_VARIANT = Math.max(0, variantIndex("abril-fatface"));

/**
 * Drawn but never played: a ransom-note lettering next to the words "Free money." reads as a scam, and Stipend's
 * whole pitch rests on trust.
 */
const SKIP = ["ransom-3", "ransom-11"];

/**
 * Candidates for the slow run just before the landing: distinct, legible, unmistakable, and none of them tall and
 * condensed like the final face.
 */
const FINALE = [
  "led-final", "bungee", "extrude-archivo-black", "cinzel-decorative", "monofett", "silkscreen", "shrikhand",
  "wire", "faster-one", "stripes-ultra", "rings-bagel-fat-one", "press-start-2p", "bodoni-moda",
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

/**
 * Start time (ms) of each entry of a sequence of length n: the first at 0, the second after the hold, the rest on
 * the reel's S-curve; the final face lands at CYCLE_MS.
 */
export function startTimes(n: number): number[] {
  return Array.from({ length: n }, (_, k) => (k === 0 ? 0 : HOLD_MS + RUN_MS * inverse(reel, k / n)));
}

/** u in [0, 1] with f(u) = y, for an increasing f with f(0) = 0 and f(1) = 1 (bisection). */
function inverse(f: (u: number) => number, y: number) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Vertical offset (in cap heights, negative = up) of the final face t ms after it lands: drops in and settles. */
export function settle(t: number) {
  if (t >= 520) return 0;
  const s = t / 1000;
  return -0.05 * Math.exp(-s / 0.075) * Math.cos((s * 2 * Math.PI) / 0.24);
}
