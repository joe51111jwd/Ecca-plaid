import { describe, expect, it } from "vitest";
import { buildSequence, CYCLE_MS, FIRST_BY_KIND, FIRST_VARIANT, firstVariant, HOLD_MS, LAST_BY_KIND, startTimes } from "./cycle";
import { DEFAULT_FONT, FONT_IDS, FONTS, fontInfo } from "./fonts";
import { VARIANT_KEYS } from "./hero-data";
import { VARIANT_COUNT, variantIndex } from "./variants";

/** A small deterministic generator so the shuffle is repeatable. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const SEEDS = [1, 7, 42, 99, 1234];
const SANS_LIKE = ["archivo-black", "unbounded-black", "syne-extrabold", "bungee", "montserrat-alternates", "space-mono-bold"];
const SERIF_LIKE = ["abril-fatface", "playfair-black-italic", "unifraktur-maguntia", "great-vibes", "pacifico", "dm-serif-italic", "fraunces-soft"];

describe("buildSequence", () => {
  it("plays every variant once, except the skipped ransom letterings, for every end font", () => {
    for (const font of FONT_IDS)
      for (const seed of SEEDS) {
        const seq = buildSequence(font, seeded(seed));
        expect(seq[0]).toBe(firstVariant(font));
        expect(new Set(seq).size).toBe(seq.length);
        expect(seq).not.toContain(variantIndex("ransom-3"));
        expect(seq).not.toContain(variantIndex("ransom-11"));
        expect(seq).toHaveLength(VARIANT_COUNT - 2);
      }
  });

  it("holds a first face and plays a last face that contrast with the end font", () => {
    expect(FIRST_VARIANT).toBe(firstVariant(DEFAULT_FONT));
    expect(VARIANT_KEYS[FIRST_BY_KIND.serif]).toBe("archivo-black");
    expect(VARIANT_KEYS[FIRST_BY_KIND.sans]).toBe("abril-fatface");
    for (const font of FONT_IDS) {
      const { kind } = fontInfo(font);
      const opposite = kind === "serif" ? SANS_LIKE : SERIF_LIKE;
      expect(opposite).toContain(VARIANT_KEYS[firstVariant(font)]);
      for (const seed of SEEDS) {
        const seq = buildSequence(font, seeded(seed));
        const last = VARIANT_KEYS[seq[seq.length - 1]];
        expect(LAST_BY_KIND[kind]).toContain(last);
        expect(opposite).toContain(last);
      }
    }
  });

  it("never plays the end font's look-alikes near the landing", () => {
    for (const { id, lookalikes } of FONTS) {
      const alike = lookalikes.map(variantIndex).filter((i) => i >= 0);
      expect(alike.length).toBeGreaterThan(0);
      for (const seed of SEEDS) {
        const tail = buildSequence(id, seeded(seed)).slice(-12);
        for (const i of alike) expect(tail, `${id}: ${VARIANT_KEYS[i]}`).not.toContain(i);
      }
    }
  });

  it("names only look-alikes that exist in the cycle", () => {
    for (const { lookalikes } of FONTS) for (const key of lookalikes) expect(VARIANT_KEYS).toContain(key);
  });

  it("never plays a tall condensed face just before Anton", () => {
    for (const seed of SEEDS) {
      const tail = buildSequence("anton", seeded(seed)).slice(-5);
      for (const key of ["anton", "bebas-neue", "league-gothic", "tall"]) expect(tail).not.toContain(variantIndex(key));
    }
  });

  it("never plays a Didone just before Bodoni", () => {
    for (const font of ["bodoni-italic", "bodoni-caps"] as const)
      for (const seed of SEEDS) {
        const tail = buildSequence(font, seeded(seed)).slice(-5);
        for (const key of ["bodoni-moda", "abril-fatface", "playfair-black-italic"]) expect(tail).not.toContain(variantIndex(key));
      }
  });
});

describe("startTimes", () => {
  const t = startTimes(106);
  const gaps = t.slice(1).map((v, i) => v - t[i]);

  it("holds the first face, then rises monotonically and lands at the end", () => {
    expect(t[0]).toBe(0);
    expect(t[1]).toBeGreaterThanOrEqual(HOLD_MS);
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
    expect(t[t.length - 1]).toBeLessThan(CYCLE_MS);
  });

  it("speeds up gradually, runs fast through the middle, and slows down again before landing", () => {
    const fastest = Math.min(...gaps.slice(1));
    const at = gaps.indexOf(fastest);
    // the fastest stretch is in the middle and about one display frame per face
    expect(at).toBeGreaterThan(gaps.length * 0.3);
    expect(at).toBeLessThan(gaps.length * 0.7);
    expect(fastest).toBeLessThan(25);
    // gaps shrink up to the middle and grow after it
    for (let i = 2; i < gaps.length * 0.4; i++) expect(gaps[i]).toBeLessThanOrEqual(gaps[i - 1] + 1e-6);
    for (let i = Math.ceil(gaps.length * 0.6); i < gaps.length; i++) expect(gaps[i]).toBeGreaterThanOrEqual(gaps[i - 1] - 1e-6);
    // the first moves and the last face before landing hold visibly
    expect(gaps[1]).toBeGreaterThan(5 * fastest);
    expect(CYCLE_MS - t[t.length - 1]).toBeGreaterThan(10 * fastest);
  });
});
