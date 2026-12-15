import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, mergeColors, normalizeHex, SWATCHES, toCss } from "./palette";

describe("normalizeHex", () => {
  it("accepts six-digit hex with or without #, any case", () => {
    expect(normalizeHex("#2164FF")).toBe("#2164ff");
    expect(normalizeHex(" 91fc53 ")).toBe("#91fc53");
  });

  it("rejects anything else", () => {
    expect(normalizeHex("#fff")).toBeNull();
    expect(normalizeHex("blue")).toBeNull();
    expect(normalizeHex("#2164ffaa")).toBeNull();
  });
});

describe("mergeColors", () => {
  it("falls back to the defaults", () => {
    expect(mergeColors(null)).toEqual(DEFAULT_COLORS);
    expect(mergeColors("nope")).toEqual(DEFAULT_COLORS);
  });

  it("keeps valid saved colours and drops invalid or unknown ones", () => {
    const merged = mergeColors({ "--v5-blue": "#123456", "--v5-green": "green", "--other": "#ffffff" });
    expect(merged["--v5-blue"]).toBe("#123456");
    expect(merged["--v5-green"]).toBe(DEFAULT_COLORS["--v5-green"]);
    expect(Object.keys(merged)).toEqual(Object.keys(DEFAULT_COLORS));
  });
});

describe("toCss", () => {
  it("writes one declaration per colour", () => {
    const css = toCss(DEFAULT_COLORS);
    expect(css.split("\n")).toHaveLength(5);
    expect(css).toContain("--v5-blue: #3a7bff;");
    expect(css).toContain("--v5-green: #91fc53;");
  });
});

describe("SWATCHES", () => {
  it("offers the brighter blues, the previous blue and the default, all valid", () => {
    const blues = (SWATCHES["--v5-blue"] ?? []).map((s) => s.value);
    expect(blues).toEqual(["#2164ff", "#2f6eff", "#3a7bff", "#4d8aff", "#0a84ff"]);
    expect(blues).toContain(DEFAULT_COLORS["--v5-blue"]);
    for (const b of blues) expect(normalizeHex(b)).toBe(b);
  });
});
