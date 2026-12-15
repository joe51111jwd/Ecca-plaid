import data from "../_film/phone-track.json";
import { apply, mixQuad, squareToQuad, type Pt, type Quad } from "./homography";

/**
 * The iPhone film's display track, exported from Blender with the frames: for every frame, where the display's
 * corners land (fractions of the landscape frame, y down; top-left, top-right, bottom-right, bottom-left of the
 * upright UI), how squarely the display faces the camera (1 = head on, 0 = edge on, < 0 = facing away) and the
 * whole phone's bounding box.
 */
export type TrackRow = { quad: Quad; facing: number; box: readonly [number, number, number, number] };

type Rect = { cx: number; cy: number; w: number; h: number };
export type ScreenSpec = { aspect: number; radius: number; island: Rect; pay: Rect; confirm: Rect };
export type Beats = {
  tiltStart: number;
  tiltEnd: number;
  swoopStart: number;
  atButton: number;
  pullBackEnd: number;
  spinStart: number;
  backFull: number;
  faceAgain: number;
  confirm: number;
  end: number;
};

export const SCREEN: ScreenSpec = data.screen;
export const BEATS: Beats = data.beats;
export const TRACK_FRAMES: number = data.frames;

const ROWS: TrackRow[] = data.track.map((r) => ({
  quad: [
    [r[0], r[1]],
    [r[2], r[3]],
    [r[4], r[5]],
    [r[6], r[7]],
  ],
  facing: r[8],
  box: [r[9], r[10], r[11], r[12]],
}));

/** The track at a (fractional) frame, blending the neighbouring rows. */
export function trackAt(f: number): TrackRow {
  const n = ROWS.length;
  const c = Math.min(n - 1, Math.max(0, f));
  const i = Math.floor(c);
  const t = c - i;
  const a = ROWS[i];
  if (t < 1e-4 || i >= n - 1) return a;
  const b = ROWS[i + 1];
  const l = (x: number, y: number) => x + (y - x) * t;
  return {
    quad: mixQuad(a.quad, b.quad, t),
    facing: l(a.facing, b.facing),
    box: [l(a.box[0], b.box[0]), l(a.box[1], b.box[1]), l(a.box[2], b.box[2]), l(a.box[3], b.box[3])],
  };
}

/** Where a point of the display (u right, v down, 0..1) lands in the frame at frame f, as a fraction of the frame. */
export function displayPoint(f: number, u: number, v: number): Pt | null {
  const m = squareToQuad(trackAt(f).quad);
  return m ? apply(m, u, v) : null;
}

/**
 * How close the camera is, 0 (the wide shot) to 1 (the display fills the frame), from the phone's width in frame.
 * Portrait screens use it to pull the frame back so the close-ups keep the whole width of the display in view.
 */
export function closeness(f: number): number {
  const [x0, , x1] = trackAt(f).box;
  const t = Math.min(1, Math.max(0, (x1 - x0 - 0.2) / 0.45));
  return t * t * (3 - 2 * t);
}
