import { describe, expect, it } from "vitest";
import { frameUrl, loadOrder, PHONE, toPortrait } from "./film-spec";

describe("loadOrder", () => {
  it("lists every frame exactly once, coarse frames first", () => {
    const order = loadOrder(269);
    expect(order).toHaveLength(269);
    expect(new Set(order).size).toBe(269);
    expect(order.slice(0, 3)).toEqual([0, 268, 16]);
    // all of the every-16th frames come before any odd frame
    const firstOdd = order.findIndex((i) => i % 2 === 1);
    const lastCoarse = Math.max(...order.filter((i) => i % 16 === 0).map((i) => order.indexOf(i)));
    expect(lastCoarse).toBeLessThan(firstOdd);
  });

  it("handles a film shorter than the coarsest stride", () => {
    expect(loadOrder(3).sort()).toEqual([0, 1, 2]);
  });
});

describe("PHONE", () => {
  it("matches the display track and the frames on disk", async () => {
    const { default: track } = await import("./phone-track.json");
    expect(PHONE.count).toBe(track.frames);
    expect(PHONE.width / PHONE.height).toBeCloseTo(track.w / track.h, 6);
    expect(PHONE.portrait).toBeUndefined();
  });
});

describe("frameUrl", () => {
  it("pads frame numbers to four digits", () => {
    expect(frameUrl(PHONE, 7)).toBe("/stipend/v5/phone/0007.webp");
  });
});

describe("toPortrait", () => {
  it("keeps the centre and y, and spreads x by the width ratio", () => {
    const cut = { name: "phone-m", count: 320, width: 900, height: 1600, base: "/stipend/v5" };
    expect(toPortrait(PHONE, cut, [0.5, 0.8])).toEqual([0.5, 0.8]);
    const [x] = toPortrait(PHONE, cut, [0.6, 0.5]);
    // 16:9 against 9:16 -> 0.1 of the landscape width is 0.316 of the portrait width
    expect(x).toBeCloseTo(0.5 + 0.1 * (16 / 9) / (9 / 16), 6);
  });
});
