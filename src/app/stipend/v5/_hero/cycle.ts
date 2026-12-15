/**
 * Timing of the "Free money." cycle: which variants play, in what order, and when each one lands.
 *
 * Every variant in the pool plays once per load (106 of the 108 drawn; see SKIP). The first variant is already on
 * screen at first paint and holds still for HOLD_MS. Then the reel runs for RUN_MS: the index of the variant on screen
 * follows an S-curve, i(t) = N s(t / RUN_MS) with s(u) = 10u^3 - 15u^4 + 6u^5, so it picks up speed gradually (the
 * first faces hold ~340, 90, 60 ms), runs at about one display frame per variant through the middle, and slows down
 * again the same way, the last face holding ~340 ms before the final face ticks in at CYCLE_MS.
 *
 * The order is shuffled every time and always ends on a short, legible run so the landing reads clearly. Both ends
 * depend on the end font (fonts.ts): the held first face and the last face before the landing are its opposite (a bold
 * sans before a serif end font, a serif or script before a sans one), and nothing that looks like it plays in the run
 * that leads into the landing.
 */

import { DEFAULT_FONT, fontInfo, type FontId, type FontKind } from "./fonts";
import { variantIndex, VARIANT_COUNT } from "./variants";

/** The first variant holds this long (ms) before the reel starts. */
export const HOLD_MS = 600;
/** The reel itself (ms). */
export const RUN_MS = 3500;
/** When the final face lands (ms after the engine starts). */
export const CYCLE_MS = HOLD_MS + RUN_MS;

/** The reel's progress: an S-curve (smootherstep), 0 at u = 0 and 1 at u = 1, flat at both ends. */
const reel = (u: number) => u * u * u * (10 + u * (6 * u - 15));

/**
 * Shown before hydration and as the first variant of every run, by the end font's kind, as far from it as it gets: a
 * heavy grotesk before a serif end font, a fat-face serif before a sans one.
 */
export const FIRST_BY_KIND: Readonly<Record<FontKind, number>> = {
  serif: Math.max(0, variantIndex("archivo-black")),
  sans: Math.max(0, variantIndex("abril-fatface")),
};
export const firstVariant = (font: FontId) => FIRST_BY_KIND[fontInfo(font).kind];
/** The first variant with the default end font. */
export const FIRST_VARIANT = firstVariant(DEFAULT_FONT);

/**
 * Drawn but never played: a ransom-note lettering next to the words "Free money." reads as a scam, and Stipend's
 * whole pitch rests on trust.
 */
const SKIP = ["ransom-3", "ransom-11"];

/**
 * Candidates for the slow run just before the landing: distinct, legible, unmistakable. The end font's look-alikes are
 * taken out (fonts.ts), so none of them is tall and condensed before Anton, a Didone before Bodoni, and so on.
 */
const FINALE = [
  "led-final", "bungee", "extrude-archivo-black", "cinzel-decorative", "monofett", "silkscreen", "shrikhand",
  "wire", "faster-one", "stripes-ultra", "rings-bagel-fat-one", "press-start-2p", "bodoni-moda",
  "pixel-archivo-black", "sonsie-one",
];
/** The very last variant before the final face: the end font's opposite, so it lands with contrast. */
export const LAST_BY_KIND: Readonly<Record<FontKind, readonly string[]>> = {
  // a bold sans before a serif
  serif: ["unbounded-black", "syne-extrabold", "archivo-black", "bungee", "montserrat-alternates", "space-mono-bold"],
  // a serif, script or blackletter before a sans
  sans: ["playfair-black-italic", "unifraktur-maguntia", "great-vibes", "pacifico", "dm-serif-italic", "fraunces-soft"],
};
/** The end font's look-alikes play only in the first LOOKALIKE_SPAN of the shuffled middle, never near the landing. */
const LOOKALIKE_SPAN = 0.6;

function shuffle<T>(a: T[], rnd: () => number) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Variant indices to play for end font `font`, starting with firstVariant(font). */
export function buildSequence(font: FontId = DEFAULT_FONT, rnd: () => number = Math.random): number[] {
  const first = firstVariant(font);
  const alike = new Set(fontInfo(font).lookalikes.map(variantIndex));
  const idx = (keys: readonly string[]) => keys.map(variantIndex).filter((i) => i >= 0 && i !== first && !alike.has(i));
  const last = shuffle(idx(LAST_BY_KIND[fontInfo(font).kind]), rnd)[0];
  const finale = shuffle(idx(FINALE).filter((i) => i !== last), rnd).slice(0, 4);
  const reserved = new Set([first, last, ...finale, ...SKIP.map(variantIndex)]);
  const pool = Array.from({ length: VARIANT_COUNT }, (_, i) => i).filter((i) => !reserved.has(i));
  // the look-alikes go in at random places in the first part of the shuffled middle
  const rest = shuffle(pool.filter((i) => !alike.has(i)), rnd);
  for (const i of shuffle(pool.filter((i) => alike.has(i)), rnd)) {
    rest.splice(Math.floor(rnd() * rest.length * LOOKALIKE_SPAN), 0, i);
  }
  return [first, ...rest, ...finale, last];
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
