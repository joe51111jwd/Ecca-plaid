"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  DEFAULT_HERO,
  FACES,
  FONTS,
  HERO_PREFS_EVENT,
  readHeroPrefs,
  replayHero,
  WARPS,
  writeHeroPrefs,
  type FaceId,
  type FontId,
  type HeroPrefs,
  type WarpId,
} from "../_hero/prefs";
import {
  DEFAULT_COLORS,
  PALETTE,
  SWATCHES,
  mergeColors,
  normalizeHex,
  toCss,
  type Colors,
  type PaletteKey,
} from "./palette";

/*
 * A testing tool: change the page colours live, and the hero's end font, warp and face style. Choices are kept in
 * this browser's localStorage only (the hero also takes ?font=, ?warp= and ?face= from the URL). Hidden on the
 * production deployment.
 */

const STORE = "stipend-v5-colors";
const listeners = new Set<() => void>();
let cache: Colors | null = null;

function read(): Colors {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(STORE);
    cache = mergeColors(raw ? JSON.parse(raw) : null);
  } catch {
    cache = { ...DEFAULT_COLORS };
  }
  return cache;
}

function write(next: Colors) {
  cache = next;
  try {
    window.localStorage.setItem(STORE, JSON.stringify(next));
  } catch {
    // Private mode or storage full: the change still applies for this visit.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const serverColors = () => DEFAULT_COLORS;

/* The hero's choices live in prefs.ts (the hero engine listens for the same event); this only mirrors them. */
let heroCache: HeroPrefs | null = null;
const readHero = () => (heroCache ??= readHeroPrefs());
const serverHero = () => DEFAULT_HERO;
function subscribeHero(l: () => void) {
  const on = (e: Event) => {
    heroCache = (e as CustomEvent<HeroPrefs>).detail ?? readHeroPrefs();
    l();
  };
  window.addEventListener(HERO_PREFS_EVENT, on);
  return () => window.removeEventListener(HERO_PREFS_EVENT, on);
}

export function ColorTuner() {
  const colors = useSyncExternalStore(subscribe, read, serverColors);
  const hero = useSyncExternalStore(subscribeHero, readHero, serverHero);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<PaletteKey, string>>>({});
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  // Apply to the page.
  useEffect(() => {
    const page = rootRef.current?.closest<HTMLElement>(".v5");
    if (!page) return;
    for (const { key } of PALETTE) page.style.setProperty(key, colors[key]);
  }, [colors]);

  // Escape closes, and hands focus back to the toggle (the focused control inside the panel goes away).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      if (rootRef.current?.contains(document.activeElement)) toggleRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (process.env.NEXT_PUBLIC_VERCEL_ENV === "production") return null;

  const set = (key: PaletteKey, value: string) =>
    write({ ...colors, [key]: value });
  const setHero = (next: Partial<HeroPrefs>) =>
    writeHeroPrefs({ ...hero, ...next });
  const changed =
    PALETTE.some(({ key }) => colors[key] !== DEFAULT_COLORS[key]) ||
    hero.font !== DEFAULT_HERO.font ||
    hero.warp !== DEFAULT_HERO.warp ||
    hero.face !== DEFAULT_HERO.face;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toCss(colors));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="v5-tuner" ref={rootRef} data-open={open || undefined}>
      {open && (
        <div
          className="v5-tuner-panel"
          id={panelId}
          role="dialog"
          aria-label="Page colours and hero"
        >
          <div className="v5-tuner-head">
            <span>Colours</span>
            <span className="v5-tuner-note">Testing only</span>
          </div>
          {PALETTE.map(({ key, label }) => {
            const text = draft[key] ?? colors[key];
            const swatches = SWATCHES[key];
            return (
              <div className="v5-tuner-colour" key={key}>
                <div className="v5-tuner-row">
                  <input
                    type="color"
                    aria-label={`${label} picker`}
                    value={colors[key]}
                    onChange={(e) => set(key, e.target.value)}
                  />
                  <label
                    className="v5-tuner-label"
                    htmlFor={`${panelId}-${key}`}
                  >
                    {label}
                  </label>
                  <input
                    id={`${panelId}-${key}`}
                    className="v5-tuner-hex"
                    type="text"
                    inputMode="text"
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={7}
                    value={text}
                    aria-invalid={normalizeHex(text) ? undefined : true}
                    onChange={(e) => {
                      const v = e.target.value;
                      const hex = normalizeHex(v);
                      if (hex) {
                        set(key, hex);
                        setDraft((d) => ({ ...d, [key]: undefined }));
                      } else {
                        setDraft((d) => ({ ...d, [key]: v }));
                      }
                    }}
                    onBlur={() => setDraft((d) => ({ ...d, [key]: undefined }))}
                  />
                </div>
                {swatches && (
                  <div
                    className="v5-tuner-swatches"
                    role="group"
                    aria-label={`${label} presets`}
                  >
                    {swatches.map((sw) => (
                      <button
                        key={sw.value}
                        type="button"
                        className="v5-tuner-swatch"
                        style={{ background: sw.value }}
                        aria-label={`${sw.value} (${sw.label})`}
                        aria-pressed={colors[key] === sw.value}
                        title={`${sw.value} · ${sw.label}`}
                        onClick={() => {
                          set(key, sw.value);
                          setDraft((d) => ({ ...d, [key]: undefined }));
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <p className="v5-tuner-small">
            The phone and laptop screens are rendered, so they keep the default
            colours.
          </p>
          <div className="v5-tuner-head v5-tuner-head--sub">
            <span>Hero</span>
          </div>
          <div className="v5-tuner-field">
            <label className="v5-tuner-label" htmlFor={`${panelId}-font`}>
              End font
            </label>
            <select
              id={`${panelId}-font`}
              className="v5-tuner-select"
              value={hero.font}
              onChange={(e) => setHero({ font: e.target.value as FontId })}
            >
              {FONTS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="v5-tuner-field">
            <label className="v5-tuner-label" htmlFor={`${panelId}-warp`}>
              Warp
            </label>
            <select
              id={`${panelId}-warp`}
              className="v5-tuner-select"
              value={hero.warp}
              onChange={(e) => setHero({ warp: e.target.value as WarpId })}
            >
              {WARPS.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
          <fieldset className="v5-tuner-field v5-tuner-seg">
            <legend className="v5-tuner-label">Final face</legend>
            <div className="v5-tuner-seg-row">
              {FACES.map((f) => (
                <label key={f.id} className="v5-tuner-seg-opt">
                  <input
                    type="radio"
                    name={`${panelId}-face`}
                    value={f.id}
                    checked={hero.face === f.id}
                    onChange={() => setHero({ face: f.id as FaceId })}
                  />
                  <span>{f.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button
            type="button"
            className="v5-tuner-replay"
            onClick={replayHero}
          >
            Replay intro
          </button>
          <div className="v5-tuner-actions">
            <button
              type="button"
              onClick={() => {
                write({ ...DEFAULT_COLORS });
                writeHeroPrefs({ ...DEFAULT_HERO });
              }}
              disabled={!changed}
            >
              Reset
            </button>
            <button type="button" onClick={copy}>
              {copied ? "Copied" : "Copy CSS"}
            </button>
          </div>
        </div>
      )}
      <button
        ref={toggleRef}
        type="button"
        className="v5-tuner-toggle"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="v5-tuner-dots" aria-hidden="true">
          <i style={{ background: colors["--v5-blue"] }} />
          <i style={{ background: colors["--v5-black"] }} />
          <i style={{ background: colors["--v5-green"] }} />
        </span>
        <span className="v5-tuner-sr">
          {open ? "Close the tuner" : "Change colours and hero"}
        </span>
      </button>
    </div>
  );
}
