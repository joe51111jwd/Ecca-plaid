/**
 * The page colours, as CSS custom properties on `.v5`. v5.css holds the same defaults; the colour tuner overrides
 * them at runtime for testing (saved in localStorage, never sent anywhere).
 */
export const PALETTE = [
  { key: "--v5-blue", label: "Hero blue", value: "#3a7bff" },
  { key: "--v5-black", label: "Device black", value: "#000000" },
  { key: "--v5-green", label: "Paid green", value: "#91fc53" },
  { key: "--v5-light", label: "Text on dark", value: "#ffffff" },
  { key: "--v5-dark", label: "Text on green", value: "#000000" },
] as const;

export type PaletteKey = (typeof PALETTE)[number]["key"];
export type Colors = Record<PaletteKey, string>;

export const DEFAULT_COLORS = Object.fromEntries(PALETTE.map((p) => [p.key, p.value])) as Colors;

/** Quick picks shown under a colour's row in the tuner. */
export const SWATCHES: Partial<Record<PaletteKey, readonly { value: string; label: string }[]>> = {
  "--v5-blue": [
    { value: "#2164ff", label: "previous" },
    { value: "#2f6eff", label: "a touch brighter" },
    { value: "#3a7bff", label: "default" },
    { value: "#4d8aff", label: "brighter" },
    { value: "#0a84ff", label: "system blue" },
  ],
};

const HEX = /^#?([0-9a-f]{6})$/i;

/** "#ABCDEF", "abcdef" -> "#abcdef"; anything else -> null. */
export function normalizeHex(input: string): string | null {
  const m = HEX.exec(input.trim());
  return m ? `#${m[1].toLowerCase()}` : null;
}

/** Saved colours over the defaults, ignoring unknown keys and invalid values. */
export function mergeColors(saved: unknown): Colors {
  const out = { ...DEFAULT_COLORS };
  if (!saved || typeof saved !== "object") return out;
  for (const { key } of PALETTE) {
    const v = (saved as Record<string, unknown>)[key];
    const hex = typeof v === "string" ? normalizeHex(v) : null;
    if (hex) out[key] = hex;
  }
  return out;
}

/** The colours as a CSS block, for pasting back into v5.css. */
export function toCss(colors: Colors): string {
  return PALETTE.map(({ key }) => `${key}: ${colors[key]};`).join("\n");
}
