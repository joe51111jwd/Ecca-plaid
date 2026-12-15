import { BEATS } from "./track";

/**
 * The phone screen runs on its own clock (seconds of UI time); the film's playhead drives it through these keys.
 * Between keys the clock runs linearly, so scrolling scrubs the UI exactly like the frames, both ways.
 *
 * UI time:
 *   0.45-0.74  "Pay with scholarship" goes down hard and holds; 0.74 it springs back
 *   0.78       the Stipend sheet rises; 1.0-1.75 it searches, 1.8-2.05 Northgate is found
 *   2.2-2.75   the breakdown fills in, Confirm wakes up
 *   3.0-3.42   Confirm goes all the way down and holds; 3.42 release
 *   3.46       green bursts out of Confirm and floods the screen (and the page)
 *   3.6-4.3    left to pay counts down to $0.00; 4.45-5.2 "You paid nothing."
 */
export const UI = {
  pay: { down: 0.45, bottom: 0.6, release: 0.74 },
  sheet: 0.78,
  search: { start: 1.0, lost: 1.72, found: 1.82 },
  rows: [2.2, 2.3, 2.4, 2.46],
  enabled: 2.5,
  confirm: { down: 3.0, bottom: 3.2, release: 3.42 },
  burst: 3.46,
  burstFull: 3.74,
  count: 3.7,
  paid: 4.45,
  end: 5.4,
} as const;

/** [film frame, UI time] pairs, in film order. */
export const UI_KEYS: readonly (readonly [number, number])[] = [
  [0, 0],
  [BEATS.atButton - 4, 0],
  [BEATS.atButton, 0.42],
  [BEATS.atButton + 6, 0.8],
  [BEATS.atButton + 12, 1.2],
  [BEATS.atButton + 20, 1.72],
  [BEATS.atButton + 27, 2.1],
  [BEATS.atButton + 30, 2.2],
  [BEATS.atButton + 38, 2.55],
  [BEATS.atButton + 46, 2.8],
  [BEATS.confirm - 8, 2.8],
  [BEATS.confirm - 6, 3.0],
  [BEATS.confirm, 3.3],
  [BEATS.confirm + 4, 3.44],
  [BEATS.confirm + 6, 3.62],
  [BEATS.confirm + 12, 3.95],
  [BEATS.confirm + 28, 4.6],
  [BEATS.end, UI.end],
];

/** UI time at a (fractional) film frame. */
export function uiTime(frame: number, keys: readonly (readonly [number, number])[] = UI_KEYS): number {
  if (frame <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [f1, t1] = keys[i];
    if (frame <= f1) {
      const [f0, t0] = keys[i - 1];
      return f1 === f0 ? t1 : t0 + ((frame - f0) / (f1 - f0)) * (t1 - t0);
    }
  }
  return keys[keys.length - 1][1];
}

/** The first film frame at which the UI clock reaches t (keys rise monotonically). */
export function frameAt(t: number, keys: readonly (readonly [number, number])[] = UI_KEYS): number {
  if (t <= keys[0][1]) return keys[0][0];
  for (let i = 1; i < keys.length; i++) {
    const [f1, t1] = keys[i];
    if (t <= t1) {
      const [f0, t0] = keys[i - 1];
      return t1 === t0 ? f0 : f0 + ((t - t0) / (t1 - t0)) * (f1 - f0);
    }
  }
  return keys[keys.length - 1][0];
}

/** The film frame at which the page turns green: the moment the burst leaves the Confirm button. */
export const PAID_FRAME = frameAt(UI.burst);

/**
 * Confirm is small in the wide shot, so the stage pushes in on it (on top of the film's own slow push) before the
 * press, holds through the press and the burst, and eases back out before the copy returns. Frames.
 */
export const PUSH = {
  in: [BEATS.confirm - 12, BEATS.confirm - 3],
  out: [PAID_FRAME + 3, PAID_FRAME + 13],
  scale: 2.2,
} as const;
