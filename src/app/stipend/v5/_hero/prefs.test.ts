import { describe, expect, it } from "vitest";
import { DEFAULT_HERO, FACE_IDS, FONT_IDS, FONTS, parseHeroPrefs, WARP_IDS, WARPS } from "./prefs";

describe("parseHeroPrefs", () => {
  it("falls back to the defaults (Instrument Serif, Bend, solid)", () => {
    expect(DEFAULT_HERO).toEqual({ font: "instrument", warp: "bend", face: "solid" });
    expect(parseHeroPrefs(null)).toEqual(DEFAULT_HERO);
    expect(parseHeroPrefs("nope", "?x=1")).toEqual(DEFAULT_HERO);
  });

  it("keeps valid saved choices and drops invalid ones", () => {
    expect(parseHeroPrefs({ font: "anton", warp: "glitch", face: "outline" })).toEqual({ font: "anton", warp: "glitch", face: "outline" });
    expect(parseHeroPrefs({ font: "comic-sans", warp: "wobble", face: "solid" })).toEqual({ ...DEFAULT_HERO, face: "solid" });
  });

  it("lets the URL win over saved choices, ignoring invalid URL values", () => {
    const saved = { font: "fraunces", warp: "glitch", face: "outline" };
    expect(parseHeroPrefs(saved, "?font=bodoni-caps&warp=flap&face=outline-solid")).toEqual({
      font: "bodoni-caps",
      warp: "flap",
      face: "outline-solid",
    });
    expect(parseHeroPrefs(saved, "?font=nope&warp=nope")).toEqual(saved);
    expect(parseHeroPrefs(null, "?font=archivo-expanded")).toEqual({ ...DEFAULT_HERO, font: "archivo-expanded" });
  });

  it("ignores any end font where switching is off (production)", () => {
    expect(parseHeroPrefs({ font: "anton", warp: "glitch" }, "?font=fraunces", false)).toEqual({ ...DEFAULT_HERO, warp: "glitch" });
  });

  it("offers every warp, end font and face style", () => {
    expect(WARPS.map((w) => w.id)).toEqual([...WARP_IDS]);
    expect(WARP_IDS.length).toBeGreaterThanOrEqual(5);
    expect(FACE_IDS).toEqual(["outline", "solid", "outline-solid"]);
    expect(FONTS.map((f) => f.id)).toEqual([...FONT_IDS]);
    expect(FONTS.map((f) => f.label)).toEqual(["Instrument Serif", "Bodoni italic", "Bodoni caps", "Fraunces", "Archivo Expanded", "Anton"]);
  });
});
