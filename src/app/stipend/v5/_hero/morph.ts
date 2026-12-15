/**
 * The "Free money." -> "For everyone." warps (in whichever end font is chosen), each one WebGL fragment shader.
 *
 * Both phrases are rasterised once (per resize or style change) into alpha textures at device resolution, exactly
 * where the SVG draws them. Every warp is a pure function of the progress p in [0, 1] (scroll), so scrolling back plays
 * it exactly in reverse, and every warp shows exactly the old phrase at p = 0 and exactly the new one at p = 1, so the
 * hand-over to and from the SVG never jumps. The warps:
 *
 *   bend    the block is cut into fine lines that open, bend along travelling waves and turn over like slats
 *   glitch  horizontal slices jump sideways and swap words one by one, with a colour split and scanline bursts
 *   liquid  the letters soften into a gooey liquid, sag and drip, and set again as the new words
 *   smear   every thin column of the letters stretches out into long streaks, swaps, and snaps back with a bounce
 *   flap    a split-flap board: tall tiles turn over one by one, left to right, and slap down as the new words
 *   ripple  a ring spreads from the centre like a drop in water and leaves the new words behind it
 */

export const WARP_IDS = ["bend", "glitch", "liquid", "smear", "flap", "ripple"] as const;
export type WarpId = (typeof WARP_IDS)[number];

export type MorphSetup = {
  /** Canvas size in CSS px. */
  width: number;
  height: number;
  dpr: number;
  /** Paints phrase `which` (0 old, 1 new) in white; the context is already scaled to CSS px of the canvas. */
  paint: (ctx: CanvasRenderingContext2D, which: 0 | 1) => void;
  /** Ink band of both phrases (CSS px, canvas coordinates): top, bottom. */
  top: number;
  bottom: number;
  /** Horizontal centre and half width of the text (CSS px). */
  cx: number;
  halfWidth: number;
  /** Line pitch for "bend" (CSS px). */
  pitch: number;
  /** Lines of text in the block: 1 (one line) or 2 (stacked). */
  rows: number;
  /** True when the words are drawn as outlines (thin strokes need gentler thresholds). */
  thin: boolean;
  /** Text colour and accent colour, 0..1. */
  color: readonly [number, number, number];
  accent: readonly [number, number, number];
};

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

/** Shared by every warp. Coordinates are device px with y down; the ink band is uBand.x .. uBand.x + uText.z. */
const HEAD = `
precision highp float;
uniform vec2 uRes;
uniform float uP;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec4 uBand;   // top, bend pitch, bend lines, dpr
uniform vec4 uText;   // cx, half width, block height, rows
uniform vec3 uColor;
uniform vec3 uAccent;
uniform float uThin;

const float TAU = 6.2831853;
const float PI = 3.14159265;

float hash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
float hash2(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 v) {
  vec2 i = floor(v);
  vec2 f = fract(v);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float inkA(vec2 q) { return texture2D(uA, q / uRes).a; }
float inkB(vec2 q) { return texture2D(uB, q / uRes).a; }
vec2 here() { return vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y); }
void ink(float a) { gl_FragColor = vec4(uColor * a, a); }
`;

/*
 * bend: opens gaps between N horizontal lines and draws a faint hairline along each, bends every line along two
 * travelling sine waves, turns each line over like a slat at a staggered moment (top to bottom with jitter), then
 * straightens the lines and closes the gaps.
 */
const BEND = `
const float FLIP = 0.07;  // progress over which one line turns over from the old words to the new
void main() {
  vec2 q = here();
  float x = q.x, y = q.y;
  float p = uP;
  float y0 = uBand.x, pitch = uBand.y, lines = uBand.z, dpr = uBand.w;
  float cx = uText.x, W = uText.y * 2.0, H = uText.z;

  float gap  = smoothstep(0.0, 0.2, p) * (1.0 - smoothstep(0.8, 1.0, p));
  float bend = smoothstep(0.05, 0.45, p) * (1.0 - smoothstep(0.55, 0.95, p));
  float hair = smoothstep(0.02, 0.18, p) * (1.0 - smoothstep(0.82, 0.98, p));
  float amp = bend * min(H * 0.34, W * 0.075);
  float phase = p * TAU * 1.15;
  float u = (x - cx) / W;
  float duty = mix(1.0, 0.42, gap);

  float jf = (y - y0) / pitch - 0.5;
  for (int it = 0; it < 2; it++) {
    float d = amp * (0.8 * sin(u * TAU * 0.85 - phase + jf * 0.05) + 0.2 * sin(u * TAU * 2.2 + phase * 1.7 - jf * 0.12));
    jf = (y - y0 - d) / pitch - 0.5;
  }
  float jc = floor(jf + 0.5);

  float a = 0.0;
  float line = 0.0;
  for (int k = -1; k <= 1; k++) {
    float j = jc + float(k);
    if (j < 0.0 || j > lines - 1.0) continue;
    float rest = y0 + (j + 0.5) * pitch;
    float disp = amp * (0.8 * sin(u * TAU * 0.85 - phase + j * 0.05) + 0.2 * sin(u * TAU * 2.2 + phase * 1.7 - j * 0.12));
    float dy = y - (rest + disp);
    line = max(line, clamp(0.5 * dpr - abs(dy) + 0.5, 0.0, 1.0));

    float h = hash(j + 1.0);
    float swap = 0.36 + 0.21 * (j / max(1.0, lines - 1.0)) + 0.07 * h;
    float turn = clamp((p - swap) / FLIP + 0.5, 0.0, 1.0);
    float open = abs(cos(turn * PI));
    float cov = clamp(0.5 * pitch * duty * open - abs(dy) + 0.5, 0.0, 1.0);
    if (cov <= 0.0) continue;

    float slide = bend * W * 0.008 * sin(j * 0.23 + phase * 1.3);
    float glitch = 0.0;
    if (h > 0.62 && abs(p - swap) < FLIP * 0.45) glitch = (hash(j * 7.0 + floor(p * 600.0)) - 0.5) * W * 0.05;
    float stretch = 1.0 + 0.06 * bend;
    vec2 s = vec2(cx + (x - slide - glitch - cx) / stretch, rest + dy / max(open, 0.08));
    a += cov * (p < swap ? inkA(s) : inkB(s));
  }
  float edge = smoothstep(0.0, 0.12, x / uRes.x) * smoothstep(0.0, 0.12, 1.0 - x / uRes.x);
  ink(max(clamp(a, 0.0, 1.0), line * hair * 0.26 * edge));
}
`;

/*
 * glitch: the block is cut into three to nine horizontal slices whose layout re-rolls 30 times over the scroll; slices
 * jump sideways (a few far), each switches words at its own moment around the middle, the colour splits into an accent
 * and a hot pink fringe, stray hairline rows tear off, and in the strongest bursts scanlines darken.
 */
const GLITCH = `
void main() {
  vec2 q = here();
  float p = uP;
  float y0 = uBand.x, dpr = uBand.w;
  float W = uText.y * 2.0, H = uText.z;
  float env = smoothstep(0.0, 0.24, p) * (1.0 - smoothstep(0.76, 1.0, p));
  float k = floor(p * 30.0);
  float burst = step(0.55, hash(k * 3.1 + 1.0)) * (0.5 + 0.5 * hash(k + 7.0));
  float e = env * (0.3 + 0.8 * burst);

  float sh = H / (3.0 + floor(hash(k + 2.0) * 7.0));
  float si = floor((q.y - y0) / sh + hash(k + 5.0));
  float big = step(0.72, hash(si * 17.0 + k * 1.7));
  float dx = (hash(si * 5.3 + k * 2.9) - 0.5) * W * (0.03 + 0.16 * big) * e;
  float row = floor(q.y / (4.0 * dpr));
  dx += step(0.975, hash(row + k * 11.0)) * (hash(row * 3.0 + k) - 0.5) * W * 0.22 * env;

  float swap = 0.5 + (hash(si * 9.7 + k * 0.37) - 0.5) * 0.36 * env;
  vec2 s = vec2(q.x - dx, q.y);
  float split = W * 0.01 * e;
  vec2 o = vec2(split, split * 0.18);
  float a0, a1, a2;
  if (p < swap) { a0 = inkA(s - o); a1 = inkA(s); a2 = inkA(s + o); }
  else { a0 = inkB(s - o); a1 = inkB(s); a2 = inkB(s + o); }

  vec3 pink = vec3(1.0, 0.26, 0.58);
  float rest = 1.0 - a1;
  vec3 col = uColor * a1 + rest * (uAccent * a0 * (1.0 - a2) + pink * a2 * (1.0 - a0) + uColor * a0 * a2);
  float alpha = a1 + rest * max(a0, a2);
  float scan = 1.0 - 0.22 * step(0.75, burst) * env * step(0.5, fract(q.y / (3.0 * dpr)));
  gl_FragColor = vec4(col, alpha) * scan;
}
`;

/*
 * liquid: a two-octave flow field pushes the letters around, columns sag and drip, and the letters are blurred and
 * re-thresholded so neighbouring strokes merge like liquid; a noisy front turns the old words into the new ones.
 */
const LIQUID = `
void main() {
  vec2 q = here();
  float p = uP;
  float y0 = uBand.x, H = uText.z, dpr = uBand.w;
  float L = H / uText.w;  // one line of text: the liquid's scale
  float env = sin(PI * p);
  float g = smoothstep(0.0, 0.14, p) * (1.0 - smoothstep(0.86, 1.0, p));
  vec2 nq = q / (L * 0.6);
  float t = p * 2.6;
  vec2 flow = vec2(noise(nq + vec2(t, 0.0)), noise(nq + vec2(5.2, t * 1.3))) - 0.5;
  flow += 0.5 * (vec2(noise(nq * 2.3 + vec2(1.7, -t)), noise(nq * 2.3 + vec2(-t, 9.1))) - 0.5);
  float drip = pow(noise(vec2(q.x / (L * 0.07), 3.0)), 2.5);
  float sag = smoothstep(0.05, 0.5, p) * (1.0 - smoothstep(0.5, 0.95, p));
  vec2 s = q + flow * L * 0.22 * env;
  s.y -= (drip * 0.9 + 0.1) * L * 0.36 * sag * smoothstep(y0 - H * 0.2, y0 + H * 1.2, q.y + H * 0.3);

  float m = smoothstep(0.0, 1.0, (p - 0.5) * 3.4 + 0.5 + (noise(q / (L * 0.35) + 3.0) - 0.5) * 1.1);
  float r = L * 0.055 * env * mix(1.0, 0.45, uThin) + 0.5 * dpr;
  float fa = 2.0 * inkA(s), fb = 2.0 * inkB(s);
  for (int i = 0; i < 8; i++) {
    float ang = float(i) * 0.785398 + 0.39;
    vec2 o = vec2(cos(ang), sin(ang)) * r * (mod(float(i), 2.0) < 0.5 ? 1.0 : 0.55);
    fa += inkA(s + o);
    fb += inkB(s + o);
  }
  float field = mix(fa, fb, m) / 10.0;
  float th = mix(0.5, 0.2, uThin);
  float w = clamp(0.7 / (r / dpr + 1.0), 0.02, 0.45);
  float goo = smoothstep(th - w, th + w, field);
  float raw = mix(inkA(s), inkB(s), m);
  ink(mix(raw, goo, g));
}
`;

/*
 * smear: the letters stretch vertically about an anchor that wanders along the line, by an amount that varies along
 * it too (with a fine grain column to column), so the words smear into streaks; mid-way each stretch of the line
 * swaps to the new words, which snap back with a small bounce. The streaks fade out before the canvas edge.
 */
const SMEAR = `
void main() {
  vec2 q = here();
  float p = uP;
  float y0 = uBand.x, H = uText.z, dpr = uBand.w;
  float L = H / uText.w;  // one line of text
  float colW = max(1.5 * dpr, L * 0.008);
  float c = floor(q.x / colW);
  float grain = hash(c * 1.37 + 2.0);
  // stretch and anchor vary smoothly along the line, so strokes bend into streaks instead of breaking up
  float h = noise(vec2(q.x / (L * 0.16), 1.7));
  float h2 = noise(vec2(q.x / (L * 0.45), 7.3));
  float swap = 0.5 + (noise(vec2(q.x / (L * 0.3), 4.1)) - 0.5) * 0.1;
  float len = (2.5 + 11.0 * h * h) / uText.w * (0.94 + 0.12 * grain);
  bool newer = p >= swap;
  float S;
  if (!newer) {
    S = 1.0 + len * pow(p / swap, 2.4);
  } else {
    float t = (1.0 - p) / (1.0 - swap);
    S = 1.0 + len * pow(t, 3.2) - 0.08 * sin(PI * clamp(t / 0.24, 0.0, 1.0));
  }
  float anchor = y0 + H * (0.15 + 0.7 * h2);
  vec2 s = vec2(q.x, anchor + (q.y - anchor) / S);
  float a = newer ? inkB(s) : inkA(s);
  float stretched = clamp((S - 1.0) / 2.0, 0.0, 1.0);
  float edge = smoothstep(0.0, L * 0.3, q.y) * smoothstep(0.0, L * 0.3, uRes.y - q.y);
  a *= mix(1.0, edge * (0.8 + 0.2 * grain), stretched);
  ink(a);
}
`;

/*
 * flap: the block is a board of tall tiles (one row per line of text) that turn over once each, in a cascade from left
 * to right with a little jitter: the top half of a tile falls over the hinge, showing the new words' top behind it,
 * and lands as the bottom half of the new words. The falling flap fades as it turns edge-on and the tile's back half
 * dims while it is covered, so the turn reads in depth. Hairline seams between the tiles fade in and out with the
 * effect.
 */
const FLAP = `
const float DUR = 0.26;  // progress over which one tile turns over
void main() {
  vec2 q = here();
  float p = uP;
  float y0 = uBand.x, dpr = uBand.w;
  float cx = uText.x, W = uText.y * 2.0, H = uText.z, rows = uText.w;
  float rowH = H / rows;
  float cw = rowH * 0.2;
  float cells = ceil(W / cw + 0.001);
  float x0 = cx - cells * cw * 0.5;
  float c = floor((q.x - x0) / cw);
  float r = clamp(floor((q.y - y0) / rowH), 0.0, rows - 1.0);
  float hinge = y0 + (r + 0.5) * rowH;
  float half_ = rowH * 0.5 + 2.0 * dpr;
  float env = smoothstep(0.0, 0.08, p) * (1.0 - smoothstep(0.92, 1.0, p));

  float order = clamp(c / max(1.0, cells - 1.0), 0.0, 1.0) * 0.86 + r * 0.06 + hash(c * 3.3 + r * 17.0) * 0.08;
  float start = 0.06 + (0.94 - DUR - 0.06) * order;
  float u = clamp((p - start) / DUR, 0.0, 1.0);
  // tips off slowly, falls faster and faster, slaps down at u = 0.8 and bounces once
  float f = clamp(u / 0.8, 0.0, 1.0);
  float th = PI * (f * f - 0.07 * sin(PI * clamp((u - 0.8) / 0.2, 0.0, 1.0)));
  float ct = cos(th);

  float a;
  float lit = 1.0;
  float dy = q.y - hinge;
  bool turning = u > 0.0 && u < 1.0 && abs(dy) <= half_;
  if (!turning) {
    a = u >= 1.0 ? inkB(q) : inkA(q);
  } else if (dy < 0.0) {
    // top half: the old top until the flap lifts off it, then the new top behind it
    if (ct > 0.0 && -dy <= half_ * ct) {
      a = inkA(vec2(q.x, hinge + dy / ct));
      lit = 0.55 + 0.45 * ct;
    } else {
      a = inkB(q);
      lit = 0.7 + 0.3 * smoothstep(0.5, 1.0, u);
    }
  } else {
    // bottom half: the old bottom until the flap (now showing the new bottom) comes down over it
    if (ct < 0.0 && dy <= half_ * -ct) {
      a = inkB(vec2(q.x, hinge + dy / -ct));
      lit = 0.55 + 0.45 * -ct;
    } else {
      a = inkA(q);
      lit = 1.0 - 0.3 * smoothstep(0.0, 0.5, u);
    }
  }
  float fx = fract((q.x - x0) / cw) * cw;
  float seamX = smoothstep(0.0, 1.6 * dpr, min(fx, cw - fx));
  float seamY = smoothstep(0.0, 1.2 * dpr, abs(dy));
  a *= mix(1.0, seamX * seamY, env) * lit;
  ink(a);
}
`;

/*
 * ripple: a ring spreads from the centre of the block like a drop in water; the letters ahead of it are lifted by a
 * leading swell, the new words are left behind it, rocking on a decaying wake.
 */
const RIPPLE = `
void main() {
  vec2 q = here();
  float p = uP;
  float y0 = uBand.x, dpr = uBand.w;
  float cx = uText.x, H = uText.z;
  vec2 c = vec2(cx, y0 + H * 0.5);
  vec2 d = q - c;
  float rad = length(d);
  float maxR = length(vec2(uText.y, H * 0.5)) + H * 0.6;
  float R = maxR * smoothstep(0.04, 0.94, p);
  float env = smoothstep(0.0, 0.1, p) * (1.0 - smoothstep(0.88, 1.0, p));
  float x = rad - R;
  float lam = H / uText.w * 0.34;
  float ahead = exp(-max(x, 0.0) / (lam * 0.4));
  float behind = exp(min(x, 0.0) / (lam * 1.3));
  float wave = cos(x / lam * TAU) * ahead * behind;
  vec2 dir = rad > 0.001 ? d / rad : vec2(0.0);
  // amplitude x 2 pi / wavelength stays under ~0.6, so the letters refract but never fold over
  vec2 s = q - dir * wave * lam * 0.095 * env * smoothstep(0.0, lam, rad);
  float m = clamp((R - rad) / (1.5 * dpr) + 0.5, 0.0, 1.0);
  float a = mix(inkA(s), inkB(s), m);
  float lift = 1.0 + 0.12 * env * max(wave, 0.0);
  gl_FragColor = vec4(min(uColor * lift, vec3(1.0)) * a, a);
}
`;

const FRAGS: Record<WarpId, string> = {
  bend: BEND,
  glitch: GLITCH,
  liquid: LIQUID,
  smear: SMEAR,
  flap: FLAP,
  ripple: RIPPLE,
};

const UNIFORMS = ["uRes", "uP", "uA", "uB", "uBand", "uText", "uColor", "uAccent", "uThin"] as const;
type Program = { prog: WebGLProgram; loc: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> };

export class MorphGL {
  private gl: WebGLRenderingContext;
  private vert: WebGLShader;
  private buf: WebGLBuffer;
  private progs = new Map<WarpId, Program>();
  private cur: Program;
  private warpId: WarpId;
  private tex: [WebGLTexture, WebGLTexture];
  private setup: MorphSetup | null = null;
  private scratch: HTMLCanvasElement;
  private lines = 0;

  private constructor(
    private canvas: HTMLCanvasElement,
    gl: WebGLRenderingContext,
    warp: WarpId,
  ) {
    this.gl = gl;
    this.vert = this.shader(gl.VERTEX_SHADER, VERT);
    this.buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const mk = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.tex = [mk(), mk()];
    this.warpId = warp;
    this.cur = this.program(warp);
    this.scratch = document.createElement("canvas");
  }

  /** A renderer, or null where WebGL is unavailable (the caller falls back to a crossfade). */
  static create(canvas: HTMLCanvasElement, warp: WarpId): MorphGL | null {
    try {
      const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
      if (!gl) return null;
      return new MorphGL(canvas, gl, warp);
    } catch {
      return null;
    }
  }

  get maxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  get warp(): WarpId {
    return this.warpId;
  }

  private shader(type: number, src: string) {
    const gl = this.gl;
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    return s;
  }

  /** The compiled program of a warp (compiled on first use). */
  private program(id: WarpId): Program {
    let p = this.progs.get(id);
    if (p) return p;
    const gl = this.gl;
    const prog = gl.createProgram()!;
    const frag = this.shader(gl.FRAGMENT_SHADER, HEAD + FRAGS[id]);
    gl.attachShader(prog, this.vert);
    gl.attachShader(prog, frag);
    gl.linkProgram(prog);
    gl.deleteShader(frag);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
    const loc = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(prog, n)])) as Program["loc"];
    p = { prog, loc };
    this.progs.set(id, p);
    return p;
  }

  /** Switches to another warp; returns false (and keeps the current one) if it does not compile here. */
  setWarp(id: WarpId): boolean {
    if (id === this.warpId) return true;
    try {
      this.cur = this.program(id);
    } catch {
      return false;
    }
    this.warpId = id;
    this.uniforms();
    return true;
  }

  configure(setup: MorphSetup) {
    const { gl, canvas } = this;
    this.setup = setup;
    const w = Math.max(1, Math.round(setup.width * setup.dpr));
    const h = Math.max(1, Math.round(setup.height * setup.dpr));
    canvas.width = w;
    canvas.height = h;
    gl.viewport(0, 0, w, h);
    const sc = this.scratch;
    sc.width = w;
    sc.height = h;
    const ctx = sc.getContext("2d")!;
    for (const which of [0, 1] as const) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(setup.dpr, 0, 0, setup.dpr, 0, 0);
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = "#fff";
      setup.paint(ctx, which);
      gl.activeTexture(which ? gl.TEXTURE1 : gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex[which]);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.ALPHA, gl.ALPHA, gl.UNSIGNED_BYTE, sc);
    }
    sc.width = sc.height = 1; // release the scratch bitmap
    this.lines = Math.max(4, Math.round((setup.bottom - setup.top) / setup.pitch));
    this.uniforms();
  }

  /** Sets the current program's uniforms from the setup (each program keeps its own). */
  private uniforms() {
    const { gl, setup } = this;
    const { prog, loc } = this.cur;
    gl.useProgram(prog);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(loc.uA, 0);
    gl.uniform1i(loc.uB, 1);
    if (!setup) return;
    const w = Math.max(1, Math.round(setup.width * setup.dpr));
    const h = Math.max(1, Math.round(setup.height * setup.dpr));
    const band = setup.bottom - setup.top;
    const pitch = band / this.lines;
    gl.uniform2f(loc.uRes, w, h);
    gl.uniform4f(loc.uBand, setup.top * setup.dpr, pitch * setup.dpr, this.lines, setup.dpr);
    gl.uniform4f(loc.uText, setup.cx * setup.dpr, setup.halfWidth * setup.dpr, band * setup.dpr, setup.rows);
    gl.uniform3f(loc.uColor, ...setup.color);
    gl.uniform3f(loc.uAccent, ...setup.accent);
    gl.uniform1f(loc.uThin, setup.thin ? 1 : 0);
  }

  render(p: number) {
    if (!this.setup) return;
    const { gl } = this;
    gl.uniform1f(this.cur.loc.uP, p);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    const { gl } = this;
    gl.deleteTexture(this.tex[0]);
    gl.deleteTexture(this.tex[1]);
    for (const p of this.progs.values()) gl.deleteProgram(p.prog);
    gl.deleteShader(this.vert);
    gl.deleteBuffer(this.buf);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
