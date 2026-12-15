/**
 * Projective maps between a flat rectangle and the quad it lands on in a rendered frame. Used to lay the live phone
 * screen onto the rendered display with a CSS matrix3d, so it sits on the glass at any camera angle.
 */

export type Pt = readonly [number, number];
export type Quad = readonly [Pt, Pt, Pt, Pt];

/** Row-major 3x3: [a, b, c, d, e, f, g, h, 1]. Maps (u, v, 1) to (x·w, y·w, w). */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

const EPS = 1e-9;

/**
 * The projective map that takes the unit square's corners (0,0), (1,0), (1,1), (0,1) to the quad's corners, in that
 * order (top-left, top-right, bottom-right, bottom-left). Null when the quad is degenerate: collinear, self-crossing
 * or folded over the horizon (any corner with w <= 0).
 */
export function squareToQuad(q: Quad): Mat3 | null {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  let g = 0;
  let h = 0;
  if (Math.abs(dx3) > EPS || Math.abs(dy3) > EPS) {
    const det = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(det) < EPS) return null;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    h = (dx1 * dy3 - dx3 * dy1) / det;
  }
  const m: Mat3 = [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
  // w at the four corners: 1, 1+g, 1+g+h, 1+h. All must be positive or part of the quad is behind the eye.
  if (1 + g <= 0.02 || 1 + h <= 0.02 || 1 + g + h <= 0.02) return null;
  if (!convex(q)) return null;
  return m;
}

/** True when the quad's corners turn the same way all round (a proper, non-crossing, non-degenerate quad). */
export function convex(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i];
    const [bx, by] = q[(i + 1) % 4];
    const [cx, cy] = q[(i + 2) % 4];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(cross) < EPS) return false;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/** Applies a map to a point (u, v). */
export function apply(m: Mat3, u: number, v: number): [number, number] {
  const w = m[6] * u + m[7] * v + m[8];
  return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w];
}

/**
 * CSS `matrix3d()` that takes an element's own box (w x h px, transform-origin 0 0) onto the quad. Z passes through,
 * so the result stays a flat layer. Null when the quad is degenerate.
 */
export function quadToCss(w: number, h: number, q: Quad): string | null {
  const m = squareToQuad(q);
  if (!m) return null;
  const [a, b, c, d, e, f, g, hh] = m;
  // Box px -> unit square, then the map. As a 4x4 (row-major):
  //   [a/w  b/h  0  c]
  //   [d/w  e/h  0  f]
  //   [0    0    1  0]
  //   [g/w  hh/h 0  1]
  // matrix3d() lists it column by column.
  const n = (x: number) => (Math.abs(x) < 1e-12 ? "0" : x.toPrecision(10));
  return `matrix3d(${n(a / w)},${n(d / w)},0,${n(g / w)},${n(b / h)},${n(e / h)},0,${n(hh / h)},0,0,1,0,${n(c)},${n(f)},0,1)`;
}

/** Linear blend of two quads (a cross-fade between neighbouring frames lands between them). */
export function mixQuad(a: Quad, b: Quad, t: number): Quad {
  const m = (p: Pt, r: Pt): Pt => [p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t];
  return [m(a[0], b[0]), m(a[1], b[1]), m(a[2], b[2]), m(a[3], b[3])];
}
