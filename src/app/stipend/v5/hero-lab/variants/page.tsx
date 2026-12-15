import type { Metadata } from "next";
import { DEFAULT_FINAL, FONTS } from "../../_hero/fonts";
import { VARIANTS, VARIANT_KEYS, type Geometry } from "../../_hero/hero-data";
import { FINALS } from "../../_hero/hero-finals";
import { matrix, metricsOf, place, viewBoxAttr } from "../../_hero/layout";
import { variantMarkup } from "../../_hero/variants";

export const metadata: Metadata = {
  title: { absolute: "Stipend v5 hero lab: every variant" },
  robots: { index: false, follow: false },
};

/** An end font's phrase laid out as the hero lays it out on landscape screens. */
function Final({ g }: { g: Geometry }) {
  const p = place(metricsOf(g), "line", true);
  return (
    <svg viewBox={viewBoxAttr("line")} style={{ width: "100%", overflow: "visible", fill: "currentColor" }} aria-hidden="true">
      <path d={g[0]} transform={matrix(p.a)} />
      <path d={g[1]} transform={matrix(p.b)} />
    </svg>
  );
}

/**
 * Every variant of the "Free money." cycle, rendered exactly as the hero draws it, then every end font (both phrases),
 * for review. A lab page, so it may load all the end fonts at once; the hero itself loads only the chosen one.
 */
export default function HeroVariantsPage() {
  return (
    <main
      style={{
        background: "#3a7bff",
        color: "#ffffff",
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
        gap: 12,
        padding: 12,
        ["--hero-ground" as string]: "#3a7bff",
      }}
    >
      {VARIANTS.map(([kind, , label], i) => (
        <figure key={i} style={{ margin: 0, padding: "28px 18px 10px", outline: "1px solid rgba(243,239,230,.12)" }}>
          <svg viewBox={viewBoxAttr("line")} style={{ width: "100%", overflow: "visible", fill: "currentColor" }} aria-hidden="true">
            <g dangerouslySetInnerHTML={{ __html: variantMarkup(i, "line", `v${i}`) }} />
          </svg>
          <figcaption style={{ font: "11px/1.4 ui-monospace, monospace", opacity: 0.7, marginTop: 14 }}>
            {i} · {kind} · {VARIANT_KEYS[i]} · {label}
          </figcaption>
        </figure>
      ))}
      {FONTS.map(({ id, label }) => {
        const [free, every] = id === DEFAULT_FINAL.id ? [DEFAULT_FINAL.free, DEFAULT_FINAL.every] : FINALS[id];
        return [free, every].map((g, k) => (
          <figure key={`${id}${k}`} style={{ margin: 0, padding: "28px 18px 10px", outline: "1px solid rgba(243,239,230,.35)" }}>
            <Final g={g} />
            <figcaption style={{ font: "11px/1.4 ui-monospace, monospace", opacity: 0.7, marginTop: 14 }}>
              end font · {id} · {label}
              {id === DEFAULT_FINAL.id ? " (default)" : ""}
            </figcaption>
          </figure>
        ));
      })}
    </main>
  );
}
