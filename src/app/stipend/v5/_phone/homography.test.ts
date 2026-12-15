import { describe, expect, it } from "vitest";
import { apply, convex, mixQuad, quadToCss, squareToQuad, type Quad } from "./homography";

/** Applies a CSS matrix3d (as written by quadToCss) to a point of the element's box, with the perspective divide. */
function applyCss(css: string, x: number, y: number): [number, number] {
  const m = css.slice(9, -1).split(",").map(Number); // column-major
  const X = m[0] * x + m[4] * y + m[12];
  const Y = m[1] * x + m[5] * y + m[13];
  const W = m[3] * x + m[7] * y + m[15];
  return [X / W, Y / W];
}

const close = (a: readonly number[], b: readonly number[], d = 6) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], d));

describe("squareToQuad", () => {
  it("maps the unit square's corners onto a perspective quad, in order", () => {
    const q: Quad = [
      [120, 40],
      [610, 70],
      [560, 900],
      [180, 860],
    ];
    const m = squareToQuad(q)!;
    expect(m).not.toBeNull();
    close(apply(m, 0, 0), q[0]);
    close(apply(m, 1, 0), q[1]);
    close(apply(m, 1, 1), q[2]);
    close(apply(m, 0, 1), q[3]);
  });

  it("keeps straight lines straight and is projective, not bilinear, inside", () => {
    // A trapezoid, as the swoop gives (top much wider than bottom): the middle of the square is not the average of
    // the corners, it is where the diagonals cross.
    const q: Quad = [
      [-400, -3000],
      [1800, -3000],
      [1200, 1000],
      [200, 1000],
    ];
    const m = squareToQuad(q)!;
    const c = apply(m, 0.5, 0.5);
    // diagonals: TL->BR and TR->BL
    const cross = (p: readonly number[], r: readonly number[], s: readonly number[], t: readonly number[]) => {
      const d = (r[0] - p[0]) * (t[1] - s[1]) - (r[1] - p[1]) * (t[0] - s[0]);
      const u = ((s[0] - p[0]) * (t[1] - s[1]) - (s[1] - p[1]) * (t[0] - s[0])) / d;
      return [p[0] + u * (r[0] - p[0]), p[1] + u * (r[1] - p[1])];
    };
    close(c, cross(q[0], q[2], q[1], q[3]), 4);
    // an interior point stays on the line between two edge points
    const a = apply(m, 0.2, 0);
    const b = apply(m, 0.2, 1);
    const mid = apply(m, 0.2, 0.37);
    const side = (b[0] - a[0]) * (mid[1] - a[1]) - (b[1] - a[1]) * (mid[0] - a[0]);
    expect(Math.abs(side) / Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(1e-6);
  });

  it("is plain affine for a parallelogram", () => {
    const m = squareToQuad([
      [10, 20],
      [110, 30],
      [130, 230],
      [30, 220],
    ])!;
    expect(m[6]).toBe(0);
    expect(m[7]).toBe(0);
  });

  it("refuses degenerate quads: collinear, self-crossing, or folded past the horizon", () => {
    expect(
      squareToQuad([
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
      ]),
    ).toBeNull();
    // bow-tie (BR and BL swapped)
    expect(
      squareToQuad([
        [0, 0],
        [100, 0],
        [0, 100],
        [100, 100],
      ]),
    ).toBeNull();
    // a sliver: edge-on
    expect(
      squareToQuad([
        [50, 0],
        [50, 0],
        [50, 100],
        [50, 100],
      ]),
    ).toBeNull();
  });
});

describe("convex", () => {
  it("accepts either winding and rejects a reflex corner", () => {
    const sq: Quad = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    expect(convex(sq)).toBe(true);
    expect(convex([sq[3], sq[2], sq[1], sq[0]])).toBe(true);
    expect(
      convex([
        [0, 0],
        [10, 0],
        [2, 2],
        [0, 10],
      ]),
    ).toBe(false);
  });
});

describe("quadToCss", () => {
  it("takes the element's box corners exactly onto the quad, through the perspective divide", () => {
    const q: Quad = [
      [-411, -3124],
      [1891, -3124],
      [1304, 1026],
      [136, 1026],
    ];
    const w = 1206;
    const h = 2622;
    const css = quadToCss(w, h, q)!;
    expect(css.startsWith("matrix3d(")).toBe(true);
    close(applyCss(css, 0, 0), q[0], 3);
    close(applyCss(css, w, 0), q[1], 3);
    close(applyCss(css, w, h), q[2], 3);
    close(applyCss(css, 0, h), q[3], 3);
    // and agrees with squareToQuad inside
    close(applyCss(css, w * 0.5, h * 0.871), apply(squareToQuad(q)!, 0.5, 0.871), 3);
  });

  it("is null for a degenerate quad", () => {
    expect(
      quadToCss(100, 100, [
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      ]),
    ).toBeNull();
  });
});

describe("mixQuad", () => {
  it("blends corner by corner", () => {
    const a: Quad = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    const b: Quad = [
      [2, 2],
      [12, 2],
      [12, 12],
      [2, 12],
    ];
    expect(mixQuad(a, b, 0.5)[2]).toEqual([11, 11]);
  });
});
