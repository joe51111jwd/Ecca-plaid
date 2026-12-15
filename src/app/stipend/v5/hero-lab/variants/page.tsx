import type { Metadata } from "next";
import { VARIANTS, VARIANT_KEYS } from "../../_hero/hero-data";
import { viewBoxAttr } from "../../_hero/layout";
import { variantMarkup } from "../../_hero/variants";

export const metadata: Metadata = {
  title: { absolute: "Stipend v5 hero lab: every variant" },
  robots: { index: false, follow: false },
};

/** Every variant of the "Free money." cycle, rendered exactly as the hero draws it, for review. */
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
    </main>
  );
}
