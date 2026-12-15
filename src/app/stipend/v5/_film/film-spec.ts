/** A Blender frame sequence served from /public: `${base}/${name}/0000.webp` and on. */
export type FilmSpec = {
  name: string;
  count: number;
  width: number;
  height: number;
  base: string;
  /**
   * A cut for portrait screens: the centre of the same shot (same vertical field of view), rendered with more
   * pixels across the device than a cover-fitted 16:9 frame would give.
   */
  portrait?: FilmSpec;
};

/**
 * The iPhone film: 320 frames, with a display track (phone-track.json) for the live screen. The frames on disk are
 * the 1280 x 720 preview; full-quality frames of the same count and aspect can replace them by changing the size
 * here. No portrait cut yet: the old one belongs to a different camera move, so portrait screens use these frames.
 */
export const PHONE: FilmSpec = { name: "phone", count: 320, width: 1280, height: 720, base: "/stipend/v5" };
export const LAPTOP: FilmSpec = { name: "laptop", count: 205, width: 1600, height: 900, base: "/stipend/v5" };

export function frameUrl(f: FilmSpec, i: number) {
  return `${f.base}/${f.name}/${String(i).padStart(4, "0")}.webp`;
}

/**
 * A point given as a fraction of a film's frame, moved to the same spot in its portrait cut. Both share the
 * vertical field of view, so y is unchanged and x scales about the centre by the ratio of the frame widths
 * (measured in frame heights).
 */
export function toPortrait(film: FilmSpec, cut: FilmSpec, [x, y]: [number, number]): [number, number] {
  const k = film.width / film.height / (cut.width / cut.height);
  return [0.5 + (x - 0.5) * k, y];
}

/** The first and last frames, then every 16th, 8th, 4th, 2nd and the rest: scrubbable early, filling in. */
export function loadOrder(n: number) {
  const seen = new Set<number>([0, n - 1]);
  const out: number[] = n > 1 ? [0, n - 1] : [0];
  for (const step of [16, 8, 4, 2, 1]) {
    for (let i = 0; i < n; i += step) {
      if (!seen.has(i)) {
        seen.add(i);
        out.push(i);
      }
    }
  }
  return out;
}
