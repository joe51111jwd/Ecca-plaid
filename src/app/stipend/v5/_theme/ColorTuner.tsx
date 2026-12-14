"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { DEFAULT_COLORS, PALETTE, mergeColors, normalizeHex, toCss, type Colors, type PaletteKey } from "./palette";

/*
 * A testing tool: change the page colours live. Choices are kept in this browser's localStorage only.
 * Hidden on the production deployment.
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

export function ColorTuner() {
  const colors = useSyncExternalStore(subscribe, read, serverColors);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<PaletteKey, string>>>({});
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  // Apply to the page.
  useEffect(() => {
    const page = rootRef.current?.closest<HTMLElement>(".v5");
    if (!page) return;
    for (const { key } of PALETTE) page.style.setProperty(key, colors[key]);
  }, [colors]);

  // Escape closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (process.env.NEXT_PUBLIC_VERCEL_ENV === "production") return null;

  const set = (key: PaletteKey, value: string) => write({ ...colors, [key]: value });
  const changed = PALETTE.some(({ key }) => colors[key] !== DEFAULT_COLORS[key]);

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
        <div className="v5-tuner-panel" id={panelId} role="dialog" aria-label="Page colours">
          <div className="v5-tuner-head">
            <span>Colours</span>
            <span className="v5-tuner-note">Testing only</span>
          </div>
          {PALETTE.map(({ key, label }) => {
            const text = draft[key] ?? colors[key];
            return (
              <div className="v5-tuner-row" key={key}>
                <input
                  type="color"
                  aria-label={`${label} picker`}
                  value={colors[key]}
                  onChange={(e) => set(key, e.target.value)}
                />
                <label className="v5-tuner-label" htmlFor={`${panelId}-${key}`}>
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
            );
          })}
          <p className="v5-tuner-small">The phone and laptop screens are rendered, so they keep the default colours.</p>
          <div className="v5-tuner-actions">
            <button type="button" onClick={() => write({ ...DEFAULT_COLORS })} disabled={!changed}>
              Reset
            </button>
            <button type="button" onClick={copy}>
              {copied ? "Copied" : "Copy CSS"}
            </button>
          </div>
        </div>
      )}
      <button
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
        <span className="v5-tuner-sr">{open ? "Close colours" : "Change colours"}</span>
      </button>
    </div>
  );
}
