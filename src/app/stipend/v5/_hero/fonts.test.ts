import { describe, expect, it } from "vitest";
import { DEFAULT_FINAL, DEFAULT_FONT, FONT_IDS, loadFinal } from "./fonts";
import { FINALS } from "./hero-finals";
import type { Geometry } from "./hero-data";
import { finalCap, metricsOf, place, VIEWBOX, type Mode } from "./layout";

const MODES: Mode[] = ["line", "stack"];

function checkGeometry(g: Geometry) {
  expect(g).toHaveLength(11);
  expect(typeof g[0]).toBe("string");
  expect(typeof g[1]).toBe("string");
  expect(g[0]).toMatch(/^m/);
  expect(g[1]).toMatch(/^m/);
  // one line, ink 2000 wide, centred on x = 0; baseline at y = 0 (caps above, descenders below)
  expect(Math.min(g[2], g[6])).toBeCloseTo(-1000, 0);
  expect(Math.max(g[4], g[8])).toBeCloseTo(1000, 0);
  expect(g[3]).toBeLessThan(0);
  expect(g[10]).toBeGreaterThan(100);
  expect(g[10]).toBeLessThan(500);
}

describe("end font data", () => {
  it("ships the default in the main data and every other end font in hero-finals", () => {
    expect(DEFAULT_FONT).toBe("instrument");
    expect(Object.keys(FINALS).sort()).toEqual(FONT_IDS.filter((id) => id !== DEFAULT_FONT).sort());
    checkGeometry(DEFAULT_FINAL.free);
    checkGeometry(DEFAULT_FINAL.every);
    for (const [free, every] of Object.values(FINALS)) {
      checkGeometry(free);
      checkGeometry(every);
    }
  });

  it("loads any end font, the default without a download", async () => {
    await expect(loadFinal(DEFAULT_FONT)).resolves.toBe(DEFAULT_FINAL);
    for (const id of FONT_IDS) {
      const face = await loadFinal(id);
      expect(face.id).toBe(id);
    }
  });

  it("fits every end font inside each frame, centred", () => {
    for (const id of FONT_IDS) {
      const pair = id === DEFAULT_FONT ? [DEFAULT_FINAL.free, DEFAULT_FINAL.every] : FINALS[id];
      for (const mode of MODES) {
        const vb = VIEWBOX[mode];
        expect(finalCap(pair, mode)).toBeGreaterThan(0);
        for (const g of pair) {
          const m = metricsOf(g);
          const p = place(m, mode, true);
          const xs = [p.a[0] * m.ax0 + p.a[1], p.a[0] * m.ax1 + p.a[1], p.b[0] * m.bx0 + p.b[1], p.b[0] * m.bx1 + p.b[1]];
          const ys = [p.a[0] * m.ay0 + p.a[2], p.a[0] * m.ay1 + p.a[2], p.b[0] * m.by0 + p.b[2], p.b[0] * m.by1 + p.b[2]];
          const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
          // as wide as the frame (to rounding), never wider; inside the view box; ink roughly centred
          expect(x1 - x0, `${id} ${mode}`).toBeLessThanOrEqual(2000.5);
          expect(x1 - x0, `${id} ${mode}`).toBeGreaterThan(1990);
          expect(Math.abs(x0 + x1), `${id} ${mode}`).toBeLessThan(2);
          expect(y0).toBeGreaterThan(vb[1]);
          expect(y1).toBeLessThan(vb[1] + vb[3]);
          expect(Math.abs(y0 + y1) / (y1 - y0), `${id} ${mode} centred`).toBeLessThan(0.25);
          // the two lines of the stack never touch
          if (mode === "stack") expect(p.b[0] * m.by0 + p.b[2]).toBeGreaterThan(p.a[0] * m.ay1 + p.a[2]);
        }
      }
    }
  });
});
