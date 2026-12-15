import { describe, expect, it } from "vitest";
import { quadToCss } from "./homography";
import { BEATS, closeness, displayPoint, SCREEN, trackAt, TRACK_FRAMES } from "./track";
import { frameAt, PAID_FRAME, PUSH, UI, UI_KEYS, uiTime } from "./timeline";

describe("display track", () => {
  it("has a valid screen placement whenever the display faces the camera", () => {
    for (let f = 0; f < TRACK_FRAMES; f++) {
      const r = trackAt(f);
      if (r.facing > 0.05) expect(quadToCss(1206, 2622, r.quad), `frame ${f}`).not.toBeNull();
    }
  });

  it("blends between frames", () => {
    const a = trackAt(60);
    const b = trackAt(61);
    const m = trackAt(60.5);
    expect(m.quad[0][1]).toBeCloseTo((a.quad[0][1] + b.quad[0][1]) / 2, 9);
    expect(trackAt(-5)).toEqual(trackAt(0));
    expect(trackAt(1e6)).toEqual(trackAt(TRACK_FRAMES - 1));
  });

  it("puts Confirm inside the phone's box at the confirm beat", () => {
    const [x, y] = displayPoint(BEATS.confirm, SCREEN.confirm.cx, SCREEN.confirm.cy)!;
    const [x0, y0, x1, y1] = trackAt(BEATS.confirm).box;
    expect(x).toBeGreaterThan(x0);
    expect(x).toBeLessThan(x1);
    expect(y).toBeGreaterThan(y0);
    expect(y).toBeLessThan(y1);
    expect(x).toBeCloseTo(0.5, 2);
  });

  it("reads the wide shots as far and the button close-up as close", () => {
    expect(closeness(0)).toBe(0);
    expect(closeness(BEATS.backFull)).toBe(0);
    expect(closeness(BEATS.atButton)).toBe(1);
  });
});

describe("UI clock", () => {
  it("rises with the film and holds where the keys hold", () => {
    for (let i = 1; i < UI_KEYS.length; i++) {
      expect(UI_KEYS[i][0]).toBeGreaterThanOrEqual(UI_KEYS[i - 1][0]);
      expect(UI_KEYS[i][1]).toBeGreaterThanOrEqual(UI_KEYS[i - 1][1]);
    }
    expect(uiTime(0)).toBe(0);
    expect(uiTime(BEATS.atButton - 10)).toBe(0);
    expect(uiTime(BEATS.backFull)).toBe(uiTime(BEATS.spinStart));
    expect(uiTime(BEATS.end)).toBe(UI.end);
  });

  it("presses Pay at the button close-up and Confirm at the confirm beat", () => {
    const pay = frameAt(UI.pay.down);
    expect(pay).toBeGreaterThanOrEqual(BEATS.atButton);
    expect(pay).toBeLessThan(BEATS.atButton + 4);
    expect(uiTime(BEATS.confirm)).toBeGreaterThan(UI.confirm.bottom);
    expect(uiTime(BEATS.confirm)).toBeLessThan(UI.confirm.release);
  });

  it("turns the page green on the release, inside the push-in", () => {
    expect(uiTime(PAID_FRAME)).toBeCloseTo(UI.burst, 6);
    expect(PAID_FRAME).toBeGreaterThan(BEATS.confirm);
    expect(PAID_FRAME).toBeGreaterThan(PUSH.in[1]);
    expect(PAID_FRAME).toBeLessThan(PUSH.out[0]);
    expect(frameAt(uiTime(150))).toBeLessThanOrEqual(150);
  });
});
