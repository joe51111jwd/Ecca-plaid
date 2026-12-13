"use client";

import { useEffect, useRef } from "react";
import { BLOOM_ACCENT, BLOOM_FRAGMENT, BLOOM_PALETTE, BLOOM_VERTEX } from "./bloom-shader";

export interface BloomProps {
  /** Picks the shape of the bloom. Same seed, same flower. */
  seed?: number;
  /** Where the bloom sits, as fractions of the box (x from the left, y from the bottom). */
  seat?: [number, number];
  /** Bloom radius as a fraction of the box height. */
  size?: number;
  /** Animate slowly (default) or draw one frame. Reduced-motion users always get one frame. */
  animate?: boolean;
  /** Where in time the still frame (and the animation) starts. */
  time?: number;
  /** How fast the petals move, 1 being the slow default. */
  speed?: number;
  /** How far the bloom leans toward the pointer, as a fraction of the box (0 to switch it off). */
  follow?: number;
  /** A different fragment shader to draw with the same uniforms (default: the bloom). */
  fragment?: string;
  /** Canvas pixels per CSS pixel, before the device ratio (default 0.6: the bloom is soft). */
  resolution?: number;
  className?: string;
}

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/**
 * A canvas that fills its positioned parent with the Stipend bloom. Decorative: hidden from assistive tech.
 * Renders below device resolution (the field is soft; grain hides the upscale) and pauses when off screen.
 */
export function Bloom({ seed = 3, seat = [0.7, 0.5], size = 0.6, animate = true, time = 10, speed = 1, follow = 0, fragment = BLOOM_FRAGMENT, resolution = 0.6, className }: BloomProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [sx, sy] = seat;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    delete canvas.dataset.ready;
    delete canvas.dataset.fallback;
    // The same context comes back for the same canvas (e.g. when React re-runs this effect), so it is never thrown
    // away here; only the program and buffer are, in the cleanup.
    const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl || gl.isContextLost()) {
      canvas.dataset.fallback = "true";
      return;
    }

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    let program: WebGLProgram;
    try {
      program = gl.createProgram()!;
      gl.attachShader(program, compile(gl.VERTEX_SHADER, BLOOM_VERTEX));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("link");
    } catch {
      canvas.dataset.fallback = "true";
      return;
    }
    gl.useProgram(program);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const u = (n: string) => gl.getUniformLocation(program, n);
    const uRes = u("uRes");
    const uTime = u("uTime");
    const uSeat = u("uSeat");
    gl.uniform1f(u("uSeed"), seed);
    gl.uniform2f(uSeat, sx, sy);
    gl.uniform1f(u("uSize"), size);
    gl.uniform3fv(u("uPal"), new Float32Array(BLOOM_PALETTE.flatMap(hex)));
    gl.uniform3fv(u("uAccent"), new Float32Array(hex(BLOOM_ACCENT)));

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const moving = animate && !reduced;
    let raf = 0;
    let visible = true;
    let start = performance.now();
    let elapsed = time;
    // Pointer lean: the target offset follows the pointer, the drawn offset eases toward it each frame.
    const lean = { x: 0, y: 0, tx: 0, ty: 0 };
    const onPointer = (e: PointerEvent) => {
      lean.tx = (e.clientX / window.innerWidth - 0.5) * follow;
      lean.ty = -(e.clientY / window.innerHeight - 0.5) * follow;
    };

    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 2) * resolution;
      const w = Math.max(1, Math.round(canvas.clientWidth * scale));
      const h = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      // Always: a re-run of this effect gets a fresh program on a canvas that is already the right size.
      gl.viewport(0, 0, w, h);
      gl.uniform2f(uRes, w, h);
    };
    const draw = (t: number) => {
      gl.uniform1f(uTime, t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const frame = (now: number) => {
      raf = 0;
      if (!visible) return;
      elapsed = time + ((now - start) / 1000) * speed;
      if (follow) {
        lean.x += (lean.tx - lean.x) * 0.04;
        lean.y += (lean.ty - lean.y) * 0.04;
        gl.uniform2f(uSeat, sx + lean.x, sy + lean.y);
      }
      draw(elapsed);
      if (moving) raf = requestAnimationFrame(frame);
    };

    resize();
    draw(time);
    canvas.dataset.ready = "true";

    const ro = new ResizeObserver(() => {
      resize();
      draw(elapsed);
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible && moving && !raf) {
        start = performance.now() - ((elapsed - time) * 1000) / speed;
        raf = requestAnimationFrame(frame);
      }
    });
    io.observe(canvas);
    if (moving) raf = requestAnimationFrame(frame);
    if (moving && follow) window.addEventListener("pointermove", onPointer, { passive: true });

    return () => {
      window.removeEventListener("pointermove", onPointer);
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      gl.deleteBuffer(buf);
      gl.deleteProgram(program);
    };
  }, [seed, sx, sy, size, animate, time, speed, follow, fragment, resolution]);

  return <canvas ref={ref} className={className ? `stp-bloom-canvas ${className}` : "stp-bloom-canvas"} aria-hidden="true" />;
}
