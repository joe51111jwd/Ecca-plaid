import { describe, expect, it } from "vitest";
import { buildSequence, CYCLE_MS, FIRST_VARIANT, HOLD_MS, startTimes } from "./cycle";
import { VARIANT_COUNT, variantIndex } from "./variants";

/** A small deterministic generator so the shuffle is repeatable. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("buildSequence", () => {
  it("plays every variant once, except the skipped ransom letterings", () => {
    for (const seed of [1, 7, 42]) {
      const seq = buildSequence(seeded(seed));
      expect(seq[0]).toBe(FIRST_VARIANT);
      expect(new Set(seq).size).toBe(seq.length);
      expect(seq).not.toContain(variantIndex("ransom-3"));
      expect(seq).not.toContain(variantIndex("ransom-11"));
      expect(seq).toHaveLength(VARIANT_COUNT - 2);
    }
  });

  it("never plays a tall condensed face just before the tall condensed final", () => {
    for (const seed of [1, 7, 42, 99]) {
      const tail = buildSequence(seeded(seed)).slice(-5);
      for (const key of ["anton", "bebas-neue", "league-gothic", "tall"]) expect(tail).not.toContain(variantIndex(key));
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
