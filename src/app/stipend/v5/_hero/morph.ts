/**
 * The "Free money." -> "For everyone." morph, drawn with one WebGL fragment shader.
 *
 * Both phrases are rasterised once (per resize) into alpha textures at device resolution. The shader cuts the text
 * block into N horizontal lines and, for progress p in [0, 1]:
 *   - opens gaps between the lines (each line thins to ~30% of its pitch) and draws a faint hairline along each one
 *     across the whole width, so the letters read as thickenings of a field of engraved lines;
 *   - bends every line along two travelling sine waves (with a slight phase lag line to line), slides lines sideways
 *     a little and stretches them a touch;
 *   - turns each line over like a slat at a staggered moment, top to bottom with jitter: the line closes onto its
 *     hairline and opens again on the new phrase, some lines jittering sideways as they turn;
 *   - straightens the lines and closes the gaps, leaving solid "For everyone.".
 * Everything is a pure function of p, so scrolling back plays it exactly in reverse.
 */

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
  /** Line pitch (CSS px). */
  pitch: number;
  /** Text colour, 0..1. */
  color: readonly [number, number, number];
};

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uP;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec4 uBand;   // y0, pitch, lines, dpr   (device px, y down)
uniform vec4 uText;   // cx, half width, block height, unused
uniform vec3 uColor;

const float TAU = 6.2831853;
const float FLIP = 0.07;  // progress over which one line turns over from the old words to the new

float hash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }

void main() {
  float x = gl_FragCoord.x;
  float y = uRes.y - gl_FragCoord.y;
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

  // find the line this pixel sits on (lines are displaced, so solve y = rest(j) + disp(j) by iteration)
  float jf = (y - y0) / pitch - 0.5;
  for (int it = 0; it < 2; it++) {
    float d = amp * (0.8 * sin(u * TAU * 0.85 - phase + jf * 0.05) + 0.2 * sin(u * TAU * 2.2 + phase * 1.7 - jf * 0.12));
    jf = (y - y0 - d) / pitch - 0.5;
  }
  float jc = floor(jf + 0.5);

  float ink = 0.0;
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
    // the line turns over like a slat as it swaps: it closes onto its hairline, then opens on the new words
    float turn = clamp((p - swap) / FLIP + 0.5, 0.0, 1.0);
    float open = abs(cos(turn * 3.14159265));
    float cov = clamp(0.5 * pitch * duty * open - abs(dy) + 0.5, 0.0, 1.0);
    if (cov <= 0.0) continue;

    float slide = bend * W * 0.008 * sin(j * 0.23 + phase * 1.3);
    float glitch = 0.0;
    if (h > 0.62 && abs(p - swap) < FLIP * 0.45) glitch = (hash(j * 7.0 + floor(p * 600.0)) - 0.5) * W * 0.05;
    float stretch = 1.0 + 0.06 * bend;
    // a turning slat shows its whole face foreshortened, not a cropped sliver of it
    vec2 uv = vec2(cx + (x - slide - glitch - cx) / stretch, rest + dy / max(open, 0.08)) / uRes;
    float a = p < swap ? texture2D(uA, uv).a : texture2D(uB, uv).a;
    ink += cov * a;
  }
  float edge = smoothstep(0.0, 0.12, x / uRes.x) * smoothstep(0.0, 0.12, 1.0 - x / uRes.x);
  float alpha = max(clamp(ink, 0.0, 1.0), line * hair * 0.26 * edge);
  gl_FragColor = vec4(uColor * alpha, alpha);
}
`;

export class MorphGL {
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private tex: [WebGLTexture, WebGLTexture];
  private loc: Record<string, WebGLUniformLocation | null>;
  private setup: MorphSetup | null = null;
  private scratch: HTMLCanvasElement;
  private lines = 0;

  private constructor(
    private canvas: HTMLCanvasElement,
    gl: WebGLRenderingContext,
  ) {
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    this.loc = Object.fromEntries(
      ["uRes", "uP", "uA", "uB", "uBand", "uText", "uColor"].map((n) => [n, gl.getUniformLocation(prog, n)]),
    );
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
    gl.uniform1i(this.loc.uA, 0);
    gl.uniform1i(this.loc.uB, 1);
    this.scratch = document.createElement("canvas");
  }

  /** A renderer, or null where WebGL is unavailable (the caller falls back to a crossfade). */
  static create(canvas: HTMLCanvasElement): MorphGL | null {
    try {
      const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
      if (!gl) return null;
      return new MorphGL(canvas, gl);
    } catch {
      return null;
    }
  }

  get maxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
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
      setup.paint(ctx, which);
      gl.activeTexture(which ? gl.TEXTURE1 : gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex[which]);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.ALPHA, gl.ALPHA, gl.UNSIGNED_BYTE, sc);
    }
    sc.width = sc.height = 1; // release the scratch bitmap
    const band = setup.bottom - setup.top;
    this.lines = Math.max(4, Math.round(band / setup.pitch));
    const pitch = band / this.lines;
    gl.uniform2f(this.loc.uRes, w, h);
    gl.uniform4f(this.loc.uBand, setup.top * setup.dpr, pitch * setup.dpr, this.lines, setup.dpr);
    gl.uniform4f(this.loc.uText, setup.cx * setup.dpr, setup.halfWidth * setup.dpr, band * setup.dpr, 0);
    gl.uniform3f(this.loc.uColor, ...setup.color);
  }

  render(p: number) {
    if (!this.setup) return;
    const { gl } = this;
    gl.uniform1f(this.loc.uP, p);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    const { gl } = this;
    gl.deleteTexture(this.tex[0]);
    gl.deleteTexture(this.tex[1]);
    gl.deleteProgram(this.prog);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
