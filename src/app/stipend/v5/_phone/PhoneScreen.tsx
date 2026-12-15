"use client";

import "@fontsource-variable/schibsted-grotesk";
import "./phone.css";
import { useLayoutEffect, useRef } from "react";
import { useFilmBus, type FilmView } from "../_film/Film";
import { quadToCss, type Pt, type Quad } from "./homography";
import { ScreenUI } from "./ScreenUI";
import { trackAt } from "./track";
import { uiTime } from "./timeline";
import { bindScreen } from "./ui";

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (t: number) => t * t * (3 - 2 * t);
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const SVG = "http://www.w3.org/2000/svg";

/**
 * The phone's live screen, laid onto the rendered (black) display every frame with a matrix3d built from the film's
 * display track, so it is sharp at any distance and sits on the glass at any angle. Lives in Film's `screen` slot.
 * Add `?debug=track` to the URL to outline the tracked display and the phone's box.
 */
export function PhoneScreen() {
  const ref = useRef<HTMLDivElement>(null);
  const bus = useFilmBus();

  useLayoutEffect(() => {
    const host = ref.current;
    const quadEl = host?.querySelector<HTMLElement>(".ps-quad");
    const ui = host?.querySelector<HTMLElement>(".ps-ui");
    if (!bus || !host || !quadEl || !ui) return;
    const screen = bindScreen(ui);
    const zoom = parseFloat(getComputedStyle(quadEl).getPropertyValue("--ps-zoom")) || 3;
    const boxW = 402 * zoom;
    const boxH = 874 * zoom;

    let lastTf = "";
    let lastVis = "";
    let lastOp = "";
    let lastT = -1;
    let lastGlare = "";

    const debug = new URLSearchParams(window.location.search).get("debug") === "track" ? makeDebug(host) : null;

    const onFrame = (view: FilmView) => {
      const { a, t } = view.shown;
      const row = trackAt(view.shown.b !== a ? a + t : a);
      const q = row.quad.map((p) => view.toStage(p)) as unknown as Quad;
      const tf = row.facing > 0.05 ? quadToCss(boxW, boxH, q) : null;
      // display, not visibility: the layers inside set their own visibility, which would show through a hidden parent.
      const vis = tf ? "block" : "none";
      if (vis !== lastVis) quadEl.style.display = lastVis = vis;
      if (tf) {
        if (tf !== lastTf) quadEl.style.transform = lastTf = tf;
        const o = smooth(clamp((row.facing - 0.05) / 0.12)).toFixed(3);
        if (o !== lastOp) quadEl.style.opacity = lastOp = o;
        // Glass: the sheen slides with the tilt (top vs bottom width) and the turn (left vs right height).
        const pitch = Math.log(dist(q[0], q[1]) / Math.max(1e-6, dist(q[3], q[2])));
        const yaw = Math.log(dist(q[1], q[2]) / Math.max(1e-6, dist(q[0], q[3])));
        const gx = clamp(50 - 70 * pitch + 160 * yaw, -40, 140);
        const ga = clamp(0.1 + 0.55 * (1 - row.facing) + 0.25 * Math.abs(pitch), 0, 0.5);
        const g = `${gx.toFixed(1)}%|${ga.toFixed(3)}`;
        if (g !== lastGlare) {
          lastGlare = g;
          ui.style.setProperty("--ps-glare-x", `${gx.toFixed(1)}%`);
          ui.style.setProperty("--ps-glare-a", ga.toFixed(3));
        }
        const ut = Math.round(uiTime(view.head) * 1000) / 1000;
        if (ut !== lastT) {
          lastT = ut;
          screen.render(ut);
        }
      }
      debug?.(view, q, row.box, row.facing, tf !== null);
    };

    bus.listeners.add(onFrame);
    const section = host.closest("section");
    const redraw = () => section?.dispatchEvent(new Event("filmredraw"));
    redraw();
    // The amount's digit widths depend on the face: measure once it is in, then draw again.
    let live = true;
    document.fonts.ready.then(() => {
      if (!live) return;
      screen.measure();
      lastT = -1;
      redraw();
    });
    return () => {
      live = false;
      bus.listeners.delete(onFrame);
      debug?.remove();
    };
  }, [bus]);

  return (
    <div className="ps" ref={ref} aria-hidden="true">
      <div className="ps-quad">
        <ScreenUI />
      </div>
    </div>
  );
}

/** ?debug=track: the tracked display (green), the phone's box (red) and the frame / facing, over the film. */
function makeDebug(host: HTMLElement) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "ps-debug");
  svg.setAttribute("data-debug", "track");
  const poly = document.createElementNS(SVG, "polygon");
  poly.setAttribute("fill", "none");
  poly.setAttribute("stroke", "#3dff6e");
  poly.setAttribute("stroke-width", "1.5");
  const box = document.createElementNS(SVG, "rect");
  box.setAttribute("fill", "none");
  box.setAttribute("stroke", "#ff3b3b");
  box.setAttribute("stroke-width", "1");
  box.setAttribute("stroke-dasharray", "6 4");
  const label = document.createElementNS(SVG, "text");
  label.setAttribute("x", "12");
  label.setAttribute("y", "24");
  label.setAttribute("fill", "#3dff6e");
  svg.append(poly, box, label);
  host.appendChild(svg);
  const draw = (view: FilmView, q: Quad, b: readonly number[], facing: number, shown: boolean) => {
    poly.setAttribute("points", q.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "));
    const [x0, y0] = view.toStage([b[0], b[1]]);
    const [x1, y1] = view.toStage([b[2], b[3]]);
    box.setAttribute("x", x0.toFixed(1));
    box.setAttribute("y", y0.toFixed(1));
    box.setAttribute("width", Math.max(0, x1 - x0).toFixed(1));
    box.setAttribute("height", Math.max(0, y1 - y0).toFixed(1));
    label.textContent = `frame ${view.head.toFixed(2)}  facing ${facing.toFixed(2)}  ${shown ? "screen on" : "screen off"}`;
    svg.dataset.frame = view.head.toFixed(2);
    svg.dataset.box = [x0, y0, x1, y1].map((v) => v.toFixed(1)).join(",");
  };
  return Object.assign(draw, { remove: () => svg.remove() });
}
