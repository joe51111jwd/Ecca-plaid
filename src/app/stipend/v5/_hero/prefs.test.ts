import { describe, expect, it } from "vitest";
import { DEFAULT_HERO, FACE_IDS, parseHeroPrefs, WARP_IDS, WARPS } from "./prefs";

describe("parseHeroPrefs", () => {
  it("falls back to the defaults (Bend, outline)", () => {
    expect(DEFAULT_HERO).toEqual({ warp: "bend", face: "outline" });
    expect(parseHeroPrefs(null)).toEqual(DEFAULT_HERO);
    expect(parseHeroPrefs("nope", "?x=1")).toEqual(DEFAULT_HERO);
  });

  it("keeps valid saved choices and drops invalid ones", () => {
    expect(parseHeroPrefs({ warp: "glitch", face: "solid" })).toEqual({ warp: "glitch", face: "solid" });
    expect(parseHeroPrefs({ warp: "wobble", face: "solid" })).toEqual({ warp: "bend", face: "solid" });
  });

  it("lets the URL win over saved choices, ignoring invalid URL values", () => {
    const saved = { warp: "glitch", face: "solid" };
    expect(parseHeroPrefs(saved, "?warp=flap&face=outline-solid")).toEqual({ warp: "flap", face: "outline-solid" });
    expect(parseHeroPrefs(saved, "?warp=nope")).toEqual(saved);
  });

  it("offers every warp and at least four besides Bend", () => {
    expect(WARPS.map((w) => w.id)).toEqual([...WARP_IDS]);
    expect(WARP_IDS.length).toBeGreaterThanOrEqual(5);
    expect(FACE_IDS).toEqual(["outline", "solid", "outline-solid"]);
  });
});
