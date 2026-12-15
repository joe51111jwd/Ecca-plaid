/**
 * The end fonts: the face "Free money." lands on after the cycle, and "For everyone." is drawn in (always the same
 * one for both). Their outlines are built at build time by scripts/stipend-v5/build-hero-data.py (FINAL_FACES in
 * hero_fonts.py, same ids) from self-hosted @fontsource packages, all SIL OFL; no font is fetched at runtime.
 *
 * Only the default's outlines ship in the main hero bundle (hero-data.ts). The others are in hero-finals.ts, which
 * loadFinal() imports on demand. The colour tuner is the only way to choose one and it is hidden in production, so
 * there font choices are ignored altogether (FONT_SWITCHING) and the alternates are never downloaded.
 */

import { FINAL_DEFAULT_FONT, FINAL_EVERYONE, FINAL_FREE, type Geometry } from "./hero-data";

export const FONT_IDS = ["instrument", "bodoni-italic", "bodoni-caps", "fraunces", "archivo-expanded", "anton"] as const;
export type FontId = (typeof FONT_IDS)[number];

/** "serif" end fonts get a bold sans just before they land (and as the held first face); "sans" ones a serif. */
export type FontKind = "serif" | "sans";

export type FontInfo = {
  id: FontId;
  /** Name in the tuner. */
  label: string;
  kind: FontKind;
  /**
   * Outline stroke as a share of the face's cap height on screen. Light and hairline faces take a thinner line so
   * their counters stay open; the short, wide caps a heavier one so the outline still reads.
   */
  stroke: number;
  /** Its thinnest stroke (the hairline) as a share of its cap height: measured from the outlines at the chosen axes. */
  hair: number;
  /**
   * Cycle variants (VARIANT_KEYS) that look like this face. None of them plays in the run that leads into the
   * landing, so the final face never reads as "one more variant".
   */
  lookalikes: readonly string[];
};

export const FONTS: readonly FontInfo[] = [
  {
    id: "instrument",
    label: "Instrument Serif",
    kind: "serif",
    stroke: 0.011,
    hair: 0.009,
    lookalikes: ["instrument-serif", "dm-serif-italic", "cormorant-light", "playfair-black-italic", "xanh-mono", "hatch-playfair-black-italic", "wire"],
  },
  {
    id: "bodoni-italic",
    label: "Bodoni italic",
    kind: "serif",
    stroke: 0.012,
    hair: 0.0048,
    lookalikes: ["bodoni-moda", "rows-bodoni-moda", "playfair-black-italic", "hatch-playfair-black-italic", "wire", "dm-serif-italic", "abril-fatface", "vstripes-abril-fatface", "tone-abril-fatface"],
  },
  {
    id: "bodoni-caps",
    label: "Bodoni caps",
    kind: "serif",
    stroke: 0.012,
    hair: 0.0028,
    lookalikes: ["bodoni-moda", "rows-bodoni-moda", "abril-fatface", "vstripes-abril-fatface", "tone-abril-fatface", "gloock", "cinzel-decorative", "noto-serif-display-cond", "gravitas-one", "slice-gravitas-one", "diplomata"],
  },
  {
    id: "fraunces",
    label: "Fraunces",
    kind: "serif",
    stroke: 0.013,
    hair: 0.0073,
    lookalikes: ["fraunces-soft", "line-fraunces-soft", "wave", "playfair-black-italic", "hatch-playfair-black-italic", "wire", "dm-serif-italic", "shrikhand", "shadow-shrikhand", "lobster-two-italic"],
  },
  {
    id: "archivo-expanded",
    label: "Archivo Expanded",
    kind: "sans",
    stroke: 0.02,
    hair: 0.23,
    lookalikes: ["archivo-expanded-black", "cut-archivo-expanded-black", "tall", "archivo-black", "dots-archivo-black", "extrude-archivo-black", "pixel-archivo-black", "flat", "unbounded-black", "scan-unbounded-black", "squares-unbounded-black", "syne-extrabold", "michroma", "syncopate-bold"],
  },
  {
    id: "anton",
    label: "Anton",
    kind: "sans",
    stroke: 0.013,
    hair: 0.19,
    lookalikes: ["anton", "echo-anton", "bars-anton", "bebas-neue", "crescendo", "league-gothic", "tall", "oswald-light", "big-shoulders-stencil", "bricolage-condensed", "noto-serif-display-cond"],
  },
];

export const DEFAULT_FONT = FINAL_DEFAULT_FONT as FontId;

/** The tuner (and so the end font choice) exists everywhere but on the production deployment. */
export const FONT_SWITCHING = process.env.NEXT_PUBLIC_VERCEL_ENV !== "production";

export const isFont = (v: unknown): v is FontId => typeof v === "string" && (FONT_IDS as readonly string[]).includes(v);

export const fontInfo = (id: FontId): FontInfo => FONTS.find((f) => f.id === id) ?? FONTS[0];

/** An end font's outlines: "Free money." and "For everyone.". */
export type FinalFace = { id: FontId; free: Geometry; every: Geometry };

export const DEFAULT_FINAL: FinalFace = { id: DEFAULT_FONT, free: FINAL_FREE, every: FINAL_EVERYONE };

let alternates: Promise<typeof import("./hero-finals")> | null = null;

/** The outlines of end font `id`: the default at once, the others from hero-finals.ts (one download, then cached). */
export function loadFinal(id: FontId): Promise<FinalFace> {
  if (id === DEFAULT_FONT || !FONT_SWITCHING) return Promise.resolve(DEFAULT_FINAL);
  alternates ??= import("./hero-finals").catch((err) => {
    alternates = null; // let a later choice try again
    throw err;
  });
  return alternates.then(({ FINALS }) => {
    const pair = FINALS[id];
    if (!pair) throw new Error(`no outlines for end font ${id}`);
    return { id, free: pair[0], every: pair[1] };
  });
}
