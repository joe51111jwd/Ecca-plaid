import { describe, expect, it } from "vitest";
import { buildSequence, CYCLE_MS, FIRST_VARIANT, startTimes } from "./cycle";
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
});

describe("startTimes", () => {
  it("starts at 0, rises, and stays inside the cycle", () => {
    const t = startTimes(106);
    expect(t[0]).toBe(0);
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
    expect(t[t.length - 1]).toBeLessThan(CYCLE_MS);
    // slows down like a reel running out: late gaps are several times the first, and the last face holds longest
    const first = t[1] - t[0];
    expect(t[t.length - 1] - t[t.length - 2]).toBeGreaterThan(5 * first);
    expect(CYCLE_MS - t[t.length - 1]).toBeGreaterThan(15 * first);
  });
});
