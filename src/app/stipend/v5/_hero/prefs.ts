/**
 * Testing choices for the hero: the end font "Free money." lands on (and "For everyone." is drawn in), which warp plays
 * between the two, and how the final face is drawn. The colour tuner changes them; the engine listens and applies them
 * live. Saved in this browser's localStorage only; `?font=<id>&warp=<id>&face=<style>` in the URL wins, so a specific
 * combination can be linked. On the production deployment (no tuner) the end font is always the default.
 */

import { DEFAULT_FONT, FONT_IDS, FONT_SWITCHING, FONTS, isFont, type FontId } from "./fonts";
import { WARP_IDS, type WarpId } from "./morph";

export { FONT_IDS, FONTS, WARP_IDS, type FontId, type WarpId };

export const WARPS: readonly { id: WarpId; label: string }[] = [
  { id: "bend", label: "Bend" },
  { id: "glitch", label: "Glitch" },
  { id: "liquid", label: "Liquid" },
  { id: "smear", label: "Smear" },
  { id: "flap", label: "Split-flap" },
  { id: "ripple", label: "Ripple" },
];

export const FACE_IDS = ["outline", "solid", "outline-solid"] as const;
export type FaceId = (typeof FACE_IDS)[number];

export const FACES: readonly { id: FaceId; label: string }[] = [
  { id: "outline", label: "Outline" },
  { id: "solid", label: "Solid" },
  { id: "outline-solid", label: "Outline → solid" },
];

export type HeroPrefs = { font: FontId; warp: WarpId; face: FaceId };

export const DEFAULT_HERO: HeroPrefs = { font: DEFAULT_FONT, warp: "bend", face: "solid" };

/** localStorage key. The pre-paint script in FreeMoneyHero.tsx reads it too. */
export const HERO_STORE = "stipend-v5-hero";
/** Window events: the choices changed (detail: HeroPrefs), and "play the intro again". */
export const HERO_PREFS_EVENT = "stipend-v5-hero";
export const HERO_REPLAY_EVENT = "stipend-v5-hero-replay";

const isWarp = (v: unknown): v is WarpId => typeof v === "string" && (WARP_IDS as readonly string[]).includes(v);
const isFace = (v: unknown): v is FaceId => typeof v === "string" && (FACE_IDS as readonly string[]).includes(v);

/**
 * Saved choices over the defaults, then URL parameters over both. Unknown or invalid values are ignored, and so is any
 * end font when `fonts` is off (the production deployment).
 */
export function parseHeroPrefs(saved: unknown, search = "", fonts = FONT_SWITCHING): HeroPrefs {
  const out = { ...DEFAULT_HERO };
  if (saved && typeof saved === "object") {
    const s = saved as Record<string, unknown>;
    if (fonts && isFont(s.font)) out.font = s.font;
    if (isWarp(s.warp)) out.warp = s.warp;
    if (isFace(s.face)) out.face = s.face;
  }
  const params = new URLSearchParams(search);
  const font = params.get("font");
  const warp = params.get("warp");
  const face = params.get("face");
  if (fonts && isFont(font)) out.font = font;
  if (isWarp(warp)) out.warp = warp;
  if (isFace(face)) out.face = face;
  return out;
}

export function readHeroPrefs(): HeroPrefs {
  let saved: unknown = null;
  try {
    const raw = window.localStorage.getItem(HERO_STORE);
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    saved = null;
  }
  return parseHeroPrefs(saved, window.location.search);
}

/**
 * Saves the choices and tells the hero. URL parameters that name a choice are rewritten to match, so a reload keeps
 * what was picked and the address stays a link to it.
 */
export function writeHeroPrefs(next: HeroPrefs) {
  try {
    window.localStorage.setItem(HERO_STORE, JSON.stringify(next));
  } catch {
    // Private mode or storage full: the change still applies for this visit.
  }
  const url = new URL(window.location.href);
  let touched = false;
  for (const key of ["font", "warp", "face"] as const) {
    if (url.searchParams.has(key) && url.searchParams.get(key) !== next[key]) {
      url.searchParams.set(key, next[key]);
      touched = true;
    }
  }
  if (touched) window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new CustomEvent<HeroPrefs>(HERO_PREFS_EVENT, { detail: next }));
}

/** Scrolls to the top and plays the font cycle again from the start. */
export function replayHero() {
  window.dispatchEvent(new Event(HERO_REPLAY_EVENT));
}
